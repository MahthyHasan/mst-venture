import type {
  Coupon,
  CouponInput,
  CouponList,
  CouponUpdate,
  CountryCode,
  CurrencyCode,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import type { ClientSession, Connection, Model } from 'mongoose';
import type { AuditService } from '../audit/audit.service.js';
import { DomainError } from '../errors.js';
import type { Principal } from '../identity/session.service.js';
import { couponDiscount } from '../pricing/pricing.js';
import { ScopedRepository, scopeFor } from '../scope/scoped-repository.js';
import { inTransaction } from '../transaction.js';

type CouponModels = Pick<Models, 'Coupon' | 'CouponUsage' | 'Market'>;

interface CouponRecord {
  _id: { toString(): string };
  organizationId: { toString(): string };
  countryCode: CountryCode;
  code: string;
  description?: string | null;
  kind: 'percent' | 'fixed';
  value: number;
  maxDiscount?: number | null;
  minSubtotal: number;
  startsAt?: Date | null;
  endsAt?: Date | null;
  usageLimit?: number | null;
  perUserLimit?: number | null;
  used: number;
  isActive: boolean;
}

/** A code that was found and is usable for these items. */
export interface AppliedCoupon {
  id: string;
  code: string;
  /** What it takes off a set of items; refuses when the items are too few. */
  discountOf: (subtotal: number) => number;
}

const invalid = () =>
  new DomainError('INVALID', 'This code is not valid for this country.');

const isDuplicateKey = (error: unknown) =>
  (error as { code?: unknown }).code === 11000;

function toCoupon(record: CouponRecord, currency: CurrencyCode): Coupon {
  return {
    id: record._id.toString(),
    countryCode: record.countryCode,
    currency,
    code: record.code,
    ...(record.description && { description: record.description }),
    kind: record.kind,
    value: record.value,
    ...(record.maxDiscount && { maxDiscount: record.maxDiscount }),
    minSubtotal: record.minSubtotal,
    ...(record.startsAt && { startsAt: record.startsAt.toISOString() }),
    ...(record.endsAt && { endsAt: record.endsAt.toISOString() }),
    ...(record.usageLimit && { usageLimit: record.usageLimit }),
    ...(record.perUserLimit && { perUserLimit: record.perUserLimit }),
    used: record.used,
    isActive: record.isActive,
  };
}

/**
 * Market-specific discount codes. A code is checked when it is typed (to show
 * the discount) and taken again, with a conditional update, when the order is
 * placed, so a limit holds however many orders arrive at once.
 */
export class CouponService {
  constructor(
    private readonly connection: Connection,
    private readonly models: CouponModels,
    private readonly audit?: AuditService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async currencies() {
    const markets = await this.models.Market.find().lean();
    return new Map(
      markets.map((m) => [m.countryCode as CountryCode, m.currency]),
    ) as Map<CountryCode, CurrencyCode>;
  }

  async list(principal: Principal): Promise<CouponList> {
    const scope = scopeFor(principal, 'catalog.coupon.manage');
    const coupons = await new ScopedRepository(this.models.Coupon)
      .find(scope)
      .sort({ createdAt: -1 })
      .lean();
    const currency = await this.currencies();
    return {
      coupons: coupons.map((c) =>
        toCoupon(c as unknown as CouponRecord, currency.get(c.countryCode)!),
      ),
    };
  }

  async create(principal: Principal, input: CouponInput): Promise<Coupon> {
    const scope = scopeFor(principal, 'catalog.coupon.manage');
    if (!scope.countries.includes(input.countryCode)) {
      throw new DomainError('FORBIDDEN', 'You are not allowed to do this.');
    }
    const currency = (await this.currencies()).get(input.countryCode);
    if (!currency) throw new DomainError('INVALID', 'Unknown country.');
    try {
      return await inTransaction(this.connection, async (session) => {
        const model = this.models.Coupon as unknown as Model<object>;
        const [created] = await model.insertMany(
          [
            {
              organizationId: principal.organizationId,
              countryCode: input.countryCode,
              code: input.code,
              kind: input.kind,
              value: input.value,
              minSubtotal: input.minSubtotal,
              used: 0,
              isActive: true,
              ...(input.description && { description: input.description }),
              ...(input.maxDiscount && { maxDiscount: input.maxDiscount }),
              ...(input.startsAt && { startsAt: new Date(input.startsAt) }),
              ...(input.endsAt && { endsAt: new Date(input.endsAt) }),
              ...(input.usageLimit && { usageLimit: input.usageLimit }),
              ...(input.perUserLimit && { perUserLimit: input.perUserLimit }),
            } as never,
          ],
          { session },
        );
        const saved = created!.toObject() as unknown as CouponRecord;
        await this.audit?.record(
          {
            organizationId: principal.organizationId,
            countryCode: input.countryCode,
            actorUserId: principal.userId,
            action: 'coupon.created',
            targetType: 'coupon',
            targetId: saved._id.toString(),
            summary: `Code ${input.code} added`,
          },
          session,
        );
        return toCoupon(saved, currency);
      });
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw new DomainError(
          'CONFLICT',
          'This code already exists in this country.',
        );
      }
      throw error;
    }
  }

  async update(
    principal: Principal,
    id: string,
    change: CouponUpdate,
  ): Promise<Coupon> {
    const scope = scopeFor(principal, 'catalog.coupon.manage');
    const repo = new ScopedRepository(this.models.Coupon);
    const set: Record<string, unknown> = {};
    const unset: Record<string, 1> = {};
    const put = (key: string, value: unknown) => {
      if (value === null) unset[key] = 1;
      else if (value !== undefined) set[key] = value;
    };
    put('description', change.description);
    put('usageLimit', change.usageLimit);
    put('perUserLimit', change.perUserLimit);
    put('endsAt', change.endsAt ? new Date(change.endsAt) : change.endsAt);
    put('isActive', change.isActive);

    const saved = await inTransaction(this.connection, async (session) => {
      const before = await repo.findOne(scope, { _id: id }).session(session);
      if (!before) throw new DomainError('NOT_FOUND', 'Code not found.');
      const updated = await repo.findOneAndUpdate(
        scope,
        { _id: id },
        {
          ...(Object.keys(set).length > 0 && { $set: set }),
          ...(Object.keys(unset).length > 0 && { $unset: unset }),
        },
        { session, returnDocument: 'after' },
      );
      await this.audit?.record(
        {
          organizationId: principal.organizationId,
          countryCode: before.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: 'coupon.updated',
          targetType: 'coupon',
          targetId: id,
          summary: `Code ${before.code} changed`,
          before: { isActive: before.isActive },
          after: { isActive: updated!.isActive },
        },
        session,
      );
      return updated!;
    });
    const currency = (await this.currencies()).get(
      saved.countryCode as CountryCode,
    )!;
    return toCoupon(saved.toObject() as unknown as CouponRecord, currency);
  }

  /**
   * Finds a code for a country and checks it can be used now. The answer can
   * go stale, so `take` repeats the checks that matter when an order is placed.
   */
  async prepare(
    countryCode: CountryCode,
    code: string,
    userId?: string,
  ): Promise<AppliedCoupon> {
    const coupon = (await this.models.Coupon.findOne({
      countryCode,
      code: code.toUpperCase(),
    }).lean()) as unknown as CouponRecord | null;
    if (!coupon || !coupon.isActive) throw invalid();
    const now = this.now();
    if (coupon.startsAt && coupon.startsAt > now) {
      throw new DomainError('INVALID', 'This code cannot be used yet.');
    }
    if (coupon.endsAt && coupon.endsAt <= now) {
      throw new DomainError('INVALID', 'This code has expired.');
    }
    if (coupon.usageLimit && coupon.used >= coupon.usageLimit) {
      throw new DomainError('INVALID', 'This code has been used up.');
    }
    if (userId && coupon.perUserLimit) {
      const usage = await this.models.CouponUsage.findOne({
        couponId: coupon._id.toString(),
        userId,
      }).lean();
      if ((usage?.count ?? 0) >= coupon.perUserLimit) {
        throw new DomainError('INVALID', 'You have already used this code.');
      }
    }
    return {
      id: coupon._id.toString(),
      code: coupon.code,
      discountOf: (subtotal) => {
        if (subtotal < coupon.minSubtotal) {
          throw new DomainError(
            'INVALID',
            `This code needs items worth at least ${(coupon.minSubtotal / 100).toFixed(2)}.`,
          );
        }
        return couponDiscount(coupon, subtotal);
      },
    };
  }

  /**
   * Counts one use, inside the order's transaction. The limits are conditions
   * of the update itself, so they hold under simultaneous orders; a refusal
   * rolls the whole order back.
   */
  async take(
    session: ClientSession,
    couponId: string,
    userId: string,
  ): Promise<void> {
    const now = this.now();
    const coupon = (await this.models.Coupon.findById(couponId)
      .session(session)
      .lean()) as unknown as CouponRecord | null;
    if (!coupon) throw invalid();
    const taken = await this.models.Coupon.updateOne(
      {
        _id: couponId,
        isActive: true,
        $and: [
          { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
          { $or: [{ endsAt: null }, { endsAt: { $gt: now } }] },
          ...(coupon.usageLimit ? [{ used: { $lt: coupon.usageLimit } }] : []),
        ],
      },
      { $inc: { used: 1 } },
      { session },
    );
    if (taken.modifiedCount !== 1) {
      throw new DomainError('CONFLICT', 'This code can no longer be used.');
    }
    // The row for this customer must exist before its count can be limited.
    await this.models.CouponUsage.updateOne(
      { couponId, userId },
      { $setOnInsert: { count: 0 } },
      { upsert: true, session },
    );
    const mine = await this.models.CouponUsage.updateOne(
      {
        couponId,
        userId,
        ...(coupon.perUserLimit && { count: { $lt: coupon.perUserLimit } }),
      },
      { $inc: { count: 1 } },
      { session },
    );
    if (mine.modifiedCount !== 1) {
      throw new DomainError('CONFLICT', 'You have already used this code.');
    }
  }

  /** Gives a use back, for an order that was cancelled. */
  async giveBack(
    session: ClientSession,
    couponId: string,
    userId: string,
  ): Promise<void> {
    await this.models.Coupon.updateOne(
      { _id: couponId, used: { $gt: 0 } },
      { $inc: { used: -1 } },
      { session },
    );
    await this.models.CouponUsage.updateOne(
      { couponId, userId, count: { $gt: 0 } },
      { $inc: { count: -1 } },
      { session },
    );
  }
}
