import type {
  Branch,
  CountryCode,
  LocationInput,
  LocationUpdate,
  Setup,
  UpdateMarketRequest,
  UpdateOrganizationRequest,
  Warehouse,
  WarehouseInput,
  WarehouseUpdate,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import type { Connection, Model } from 'mongoose';
import type { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../errors.js';
import type { Principal } from '../identity/session.service.js';
import {
  ScopedRepository,
  scopeFor,
  type Scope,
} from '../scope/scoped-repository.js';
import { inTransaction } from '../transaction.js';

type SetupModels = Pick<
  Models,
  'Organization' | 'Market' | 'Branch' | 'Warehouse'
>;

const isDuplicateKey = (error: unknown) =>
  (error as { code?: unknown }).code === 11000;

const hex24 = /^[0-9a-f]{24}$/;

interface LocationRecord {
  _id: { toString(): string };
  countryCode: string;
  code: string;
  name: string;
  address?: string | null;
  isEnabled: boolean;
  branchId?: { toString(): string } | null;
}

const toBranch = (record: LocationRecord): Branch => ({
  id: record._id.toString(),
  countryCode: record.countryCode as CountryCode,
  code: record.code,
  name: record.name,
  address: record.address ?? undefined,
  isEnabled: record.isEnabled,
});

const toWarehouse = (record: LocationRecord): Warehouse => ({
  ...toBranch(record),
  branchId: record.branchId?.toString(),
});

/**
 * The organization, its markets, and the branches and warehouses of each
 * country. The group admin manages markets and the organization; country
 * admins manage the locations of their own country.
 */
export class SetupService {
  private readonly markets: ScopedRepository<object>;
  private readonly branches: ScopedRepository<object>;
  private readonly warehouses: ScopedRepository<object>;

  constructor(
    private readonly connection: Connection,
    private readonly models: SetupModels,
    private readonly audit?: AuditService,
  ) {
    this.markets = new ScopedRepository(models.Market as never);
    this.branches = new ScopedRepository(models.Branch as never);
    this.warehouses = new ScopedRepository(models.Warehouse as never);
  }

  async overview(principal: Principal): Promise<Setup> {
    const scope = scopeFor(principal, 'setup.location.manage');
    const [organization, markets, branches, warehouses] = await Promise.all([
      this.models.Organization.findById(principal.organizationId).lean(),
      this.markets.find(scope).sort({ countryCode: 1 }).lean(),
      this.branches.find(scope).sort({ countryCode: 1, name: 1 }).lean(),
      this.warehouses.find(scope).sort({ countryCode: 1, name: 1 }).lean(),
    ]);
    return {
      organization: { name: organization?.name ?? '' },
      markets: markets.map((m) => {
        const record = m as unknown as {
          countryCode: CountryCode;
          name: string;
          currency: 'LKR' | 'QAR';
          timeZone: string;
          isEnabled: boolean;
          payment?: {
            codEnabled?: boolean | null;
            codMaxTotal?: number | null;
            bankTransferEnabled?: boolean | null;
            bankDetails?: string | null;
          } | null;
        };
        const payment = record.payment ?? {};
        return {
          countryCode: record.countryCode,
          name: record.name,
          currency: record.currency,
          timeZone: record.timeZone,
          isEnabled: record.isEnabled,
          payment: {
            codEnabled: payment.codEnabled !== false,
            ...(payment.codMaxTotal && { codMaxTotal: payment.codMaxTotal }),
            bankTransferEnabled: payment.bankTransferEnabled === true,
            ...(payment.bankDetails && { bankDetails: payment.bankDetails }),
          },
        };
      }),
      branches: branches.map((b) => toBranch(b as unknown as LocationRecord)),
      warehouses: warehouses.map((w) =>
        toWarehouse(w as unknown as LocationRecord),
      ),
    };
  }

  /** Group admin only: renames the organization. */
  async updateOrganization(
    principal: Principal,
    input: UpdateOrganizationRequest,
  ): Promise<void> {
    scopeFor(principal, 'setup.market.manage');
    await inTransaction(this.connection, async (session) => {
      const before = await this.models.Organization.findOneAndUpdate(
        { _id: principal.organizationId },
        { $set: { name: input.name } },
        { session, returnDocument: 'before' },
      ).lean();
      if (!before)
        throw new DomainError('NOT_FOUND', 'Organization not found.');
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          actorUserId: principal.userId,
          action: 'organization.updated',
          targetType: 'organization',
          targetId: principal.organizationId,
          summary: 'Organization renamed',
          before: { name: before.name },
          after: { name: input.name },
        },
        session,
      );
    });
  }

  /** Group admin only: renames a market or opens or closes it for orders. */
  async updateMarket(
    principal: Principal,
    countryCode: CountryCode,
    input: UpdateMarketRequest,
  ): Promise<void> {
    const scope = scopeFor(principal, 'setup.market.manage');
    if (
      input.name === undefined &&
      input.isEnabled === undefined &&
      input.payment === undefined
    ) {
      return;
    }

    // Payment settings, written as dotted fields so the rest are left alone.
    const paymentSet: Record<string, unknown> = {};
    const paymentUnset: Record<string, 1> = {};
    for (const [key, value] of Object.entries(input.payment ?? {})) {
      if (value === null) paymentUnset[`payment.${key}`] = 1;
      else if (value !== undefined) paymentSet[`payment.${key}`] = value;
    }

    await inTransaction(this.connection, async (session) => {
      const found = (await this.markets
        .findOne(scope, { countryCode } as never)
        .session(session)
        .lean()) as unknown as { name: string; isEnabled: boolean } | null;
      if (!found) throw new DomainError('NOT_FOUND', 'Market not found.');

      await this.markets.updateOne(
        scope,
        { countryCode } as never,
        {
          $set: {
            ...(input.name !== undefined && { name: input.name }),
            ...(input.isEnabled !== undefined && {
              isEnabled: input.isEnabled,
            }),
            ...paymentSet,
          },
          ...(Object.keys(paymentUnset).length > 0 && { $unset: paymentUnset }),
        } as never,
        { session },
      );
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          countryCode,
          actorUserId: principal.userId,
          action: 'market.updated',
          targetType: 'market',
          targetId: countryCode,
          summary:
            input.name === undefined && input.isEnabled === undefined
              ? 'Market payment settings changed'
              : input.isEnabled === undefined
                ? 'Market renamed'
                : input.isEnabled
                  ? 'Market opened for orders'
                  : 'Market closed for orders',
          before: {
            ...(input.name !== undefined && { name: found.name }),
            ...(input.isEnabled !== undefined && {
              isEnabled: found.isEnabled,
            }),
          },
          after: {
            ...(input.name !== undefined && { name: input.name }),
            ...(input.isEnabled !== undefined && {
              isEnabled: input.isEnabled,
            }),
            ...(input.payment && { payment: input.payment }),
          },
        },
        session,
      );
    });
  }

  async createBranch(
    principal: Principal,
    input: LocationInput,
  ): Promise<Branch> {
    const scope = this.countryScope(principal, input.countryCode);
    const created = await this.insert(
      principal,
      'Branch',
      scope,
      input,
      undefined,
    );
    return toBranch(created);
  }

  async updateBranch(
    principal: Principal,
    id: string,
    input: LocationUpdate,
  ): Promise<Branch> {
    const updated = await this.change('Branch', principal, id, input);
    return toBranch(updated);
  }

  async createWarehouse(
    principal: Principal,
    input: WarehouseInput,
  ): Promise<Warehouse> {
    const scope = this.countryScope(principal, input.countryCode);
    await this.assertBranch(scope, input.countryCode, input.branchId);
    const created = await this.insert(
      principal,
      'Warehouse',
      scope,
      input,
      input.branchId,
    );
    return toWarehouse(created);
  }

  async updateWarehouse(
    principal: Principal,
    id: string,
    input: WarehouseUpdate,
  ): Promise<Warehouse> {
    if (input.branchId) {
      const scope = scopeFor(principal, 'setup.location.manage');
      const current = (await this.warehouses
        .findOne(scope, { _id: id } as never)
        .lean()) as unknown as LocationRecord | null;
      if (!current) throw new DomainError('NOT_FOUND', 'Warehouse not found.');
      await this.assertBranch(
        scope,
        current.countryCode as CountryCode,
        input.branchId,
      );
    }
    const updated = await this.change('Warehouse', principal, id, input);
    return toWarehouse(updated);
  }

  // ---- helpers ----

  /** The scope for one country, refused when the principal cannot manage it. */
  private countryScope(principal: Principal, countryCode: CountryCode): Scope {
    const scope = scopeFor(principal, 'setup.location.manage');
    if (!scope.countries.includes(countryCode)) {
      throw new DomainError('FORBIDDEN', 'You are not allowed to do this.');
    }
    return { ...scope, countries: [countryCode] };
  }

  private async assertBranch(
    scope: Scope,
    countryCode: CountryCode,
    branchId: string | null | undefined,
  ) {
    if (!branchId) return;
    if (!hex24.test(branchId)) {
      throw new DomainError('INVALID', 'Choose a branch from the list.');
    }
    const exists = await this.branches.exists(
      { ...scope, countries: [countryCode] },
      { _id: branchId } as never,
    );
    if (!exists) {
      throw new DomainError(
        'INVALID',
        'The branch must be in the same country.',
      );
    }
  }

  private async insert(
    principal: Principal,
    kind: 'Branch' | 'Warehouse',
    scope: Scope,
    input: LocationInput,
    branchId: string | undefined,
  ): Promise<LocationRecord> {
    try {
      return await inTransaction(this.connection, async (session) => {
        const model = this.models[kind] as unknown as Model<object>;
        const [created] = await model.insertMany(
          [
            {
              organizationId: scope.organizationId,
              countryCode: input.countryCode,
              code: input.code,
              name: input.name,
              ...(input.address && { address: input.address }),
              isEnabled: input.isEnabled,
              ...(kind === 'Warehouse' && branchId && { branchId }),
            } as never,
          ],
          { session },
        );
        const record = created!.toObject() as unknown as LocationRecord;
        await this.audit?.record(
          {
            organizationId: principal.organizationId,
            countryCode: input.countryCode,
            actorUserId: principal.userId,
            action: `${kind.toLowerCase()}.created`,
            targetType: kind.toLowerCase(),
            targetId: record._id.toString(),
            summary: `${kind} ${input.name} added`,
            after: { name: input.name, isEnabled: input.isEnabled },
          },
          session,
        );
        return record;
      });
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw new DomainError(
          'CONFLICT',
          'This code is already used in this country.',
        );
      }
      throw error;
    }
  }

  private async change(
    kind: 'Branch' | 'Warehouse',
    principal: Principal,
    id: string,
    input: LocationUpdate | WarehouseUpdate,
  ): Promise<LocationRecord> {
    const scope = scopeFor(principal, 'setup.location.manage');
    const repository = kind === 'Branch' ? this.branches : this.warehouses;
    const { branchId, ...rest } = input as WarehouseUpdate;
    const set = {
      ...(rest.name !== undefined && { name: rest.name }),
      ...(rest.address !== undefined && { address: rest.address }),
      ...(rest.isEnabled !== undefined && { isEnabled: rest.isEnabled }),
      ...(kind === 'Warehouse' && branchId && { branchId }),
    };
    const unset =
      kind === 'Warehouse' && branchId === null ? { branchId: '' } : {};
    if (Object.keys(set).length === 0 && Object.keys(unset).length === 0) {
      const current = (await repository
        .findOne(scope, { _id: id } as never)
        .lean()) as unknown as LocationRecord | null;
      if (!current) throw new DomainError('NOT_FOUND', 'Not found.');
      return current;
    }

    return inTransaction(this.connection, async (session) => {
      const before = (await repository
        .findOneAndUpdate(
          scope,
          { _id: id } as never,
          {
            ...(Object.keys(set).length > 0 && { $set: set }),
            ...(Object.keys(unset).length > 0 && { $unset: unset }),
          } as never,
          { session, returnDocument: 'before' },
        )
        .lean()) as unknown as LocationRecord | null;
      if (!before) {
        throw new DomainError('NOT_FOUND', 'Not found.');
      }
      const after = { ...before, ...set } as LocationRecord;
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          countryCode: before.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: `${kind.toLowerCase()}.updated`,
          targetType: kind.toLowerCase(),
          targetId: id,
          summary: `${kind === 'Branch' ? 'Branch' : 'Warehouse'} ${before.name} changed`,
          before: Object.fromEntries(
            Object.keys(set).map((k) => [k, (before as never)[k] ?? null]),
          ),
          after: Object.fromEntries(
            Object.keys(set).map((k) => [k, (after as never)[k] ?? null]),
          ),
        },
        session,
      );
      return after;
    });
  }
}
