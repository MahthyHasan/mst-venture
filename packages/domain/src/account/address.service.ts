import {
  MAX_ADDRESSES,
  type AddressInput,
  type AddressList,
  type CountryCode,
  type SavedAddress,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import type { Connection } from 'mongoose';
import { DomainError } from '../errors.js';
import type { Principal } from '../identity/session.service.js';
import { inTransaction } from '../transaction.js';

type AddressModels = Pick<Models, 'Address' | 'DeliveryArea'>;

const notFound = () => new DomainError('NOT_FOUND', 'Address not found.');

export class AddressService {
  constructor(
    private readonly connection: Connection,
    private readonly models: AddressModels,
  ) {}

  async list(principal: Principal): Promise<AddressList> {
    // Filtering by owner is what keeps other people's addresses out of reach.
    const addresses = await this.models.Address.find({
      userId: principal.userId,
    })
      .sort({ isDefault: -1, createdAt: 1 })
      .lean();
    const names = await this.areaNames(addresses);
    return {
      addresses: addresses.map((a) => this.toAddress(a, names)),
    };
  }

  async create(
    principal: Principal,
    input: AddressInput,
  ): Promise<SavedAddress> {
    await this.assertServes(input.countryCode, input.areaCode);
    const saved = await inTransaction(this.connection, async (session) => {
      const count = await this.models.Address.countDocuments({
        userId: principal.userId,
      }).session(session);
      if (count >= MAX_ADDRESSES) {
        throw new DomainError(
          'CONFLICT',
          `You can save up to ${MAX_ADDRESSES} addresses.`,
        );
      }
      // The first address is the default; so is any the customer marks.
      const isDefault = input.isDefault || count === 0;
      if (isDefault) await this.clearDefault(principal.userId, session);
      const [created] = await this.models.Address.create(
        [
          {
            organizationId: principal.organizationId,
            userId: principal.userId,
            ...input,
            isDefault,
          },
        ],
        { session },
      );
      return created!.toObject();
    });
    return this.toAddress(saved, await this.areaNames([saved]));
  }

  async update(
    principal: Principal,
    id: string,
    input: AddressInput,
  ): Promise<SavedAddress> {
    await this.assertServes(input.countryCode, input.areaCode);
    const saved = await inTransaction(this.connection, async (session) => {
      if (input.isDefault) await this.clearDefault(principal.userId, session);
      const updated = await this.models.Address.findOneAndUpdate(
        { _id: id, userId: principal.userId },
        { $set: input },
        { session, returnDocument: 'after' },
      ).lean();
      if (!updated) throw notFound();
      return updated;
    });
    return this.toAddress(saved, await this.areaNames([saved]));
  }

  async remove(principal: Principal, id: string): Promise<void> {
    await inTransaction(this.connection, async (session) => {
      const removed = await this.models.Address.findOneAndDelete(
        { _id: id, userId: principal.userId },
        { session },
      ).lean();
      if (!removed) throw notFound();
      if (removed.isDefault) {
        // Another address takes over as the default.
        await this.models.Address.findOneAndUpdate(
          { userId: principal.userId },
          { $set: { isDefault: true } },
          { session, sort: { createdAt: 1 } },
        );
      }
    });
  }

  private clearDefault(
    userId: string,
    session: import('mongoose').ClientSession,
  ) {
    return this.models.Address.updateMany(
      { userId, isDefault: true },
      { $set: { isDefault: false } },
      { session },
    );
  }

  private async assertServes(countryCode: CountryCode, areaCode: string) {
    const area = await this.models.DeliveryArea.exists({
      countryCode,
      code: areaCode,
    });
    if (!area) {
      throw new DomainError('INVALID', 'We do not deliver to this area.');
    }
  }

  private async areaNames(
    addresses: { countryCode: string; areaCode: string }[],
  ): Promise<Map<string, string>> {
    if (addresses.length === 0) return new Map();
    const areas = await this.models.DeliveryArea.find({
      $or: addresses.map(({ countryCode, areaCode }) => ({
        countryCode: countryCode as CountryCode,
        code: areaCode,
      })),
    })
      .select('countryCode code name')
      .lean();
    return new Map(areas.map((a) => [`${a.countryCode}:${a.code}`, a.name]));
  }

  private toAddress(
    a: {
      _id: { toString(): string };
      label: string;
      recipientName: string;
      recipientPhone: string;
      countryCode: string;
      areaCode: string;
      line: string;
      postalCode?: string | null;
      zone?: string | null;
      street?: string | null;
      building?: string | null;
      unit?: string | null;
      coordinates?: { lat?: number | null; lng?: number | null } | null;
      instructions?: string | null;
      isDefault: boolean;
    },
    names: Map<string, string>,
  ): SavedAddress {
    return {
      id: a._id.toString(),
      label: a.label as SavedAddress['label'],
      recipientName: a.recipientName,
      recipientPhone: a.recipientPhone,
      countryCode: a.countryCode as CountryCode,
      areaCode: a.areaCode,
      areaName: names.get(`${a.countryCode}:${a.areaCode}`) ?? a.areaCode,
      line: a.line,
      ...(a.postalCode && { postalCode: a.postalCode }),
      ...(a.zone && { zone: a.zone }),
      ...(a.street && { street: a.street }),
      ...(a.building && { building: a.building }),
      ...(a.unit && { unit: a.unit }),
      ...(a.coordinates?.lat != null &&
        a.coordinates.lng != null && {
          coordinates: { lat: a.coordinates.lat, lng: a.coordinates.lng },
        }),
      instructions: a.instructions ?? undefined,
      isDefault: a.isDefault,
    };
  }
}
