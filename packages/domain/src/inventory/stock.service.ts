import type { CountryCode } from '@mst/contracts';
import { DEFAULT_BATCH, type Models } from '@mst/db';
import type { ClientSession, Connection, Types } from 'mongoose';
import { DomainError } from '../errors.js';
import { inTransaction } from '../transaction.js';
import { addEvent } from './outbox.service.js';

export type StockKind =
  | 'opening'
  | 'receipt'
  | 'reserve'
  | 'release'
  | 'consume'
  | 'adjustment'
  | 'transfer_out'
  | 'transfer_in'
  | 'expiry';

type StockModels = Pick<
  Models,
  | 'StockBatch'
  | 'StockHold'
  | 'StockMovement'
  | 'MarketProduct'
  | 'Warehouse'
  | 'OutboxEvent'
>;

/** Who and why, written on every movement. */
export interface MoveMeta {
  organizationId: Types.ObjectId | string;
  countryCode: CountryCode;
  kind: StockKind;
  reason: string;
  actorUserId?: string;
  orderId?: Types.ObjectId | string;
  refType?: string;
  refId?: Types.ObjectId | string;
}

interface BatchRef {
  _id: Types.ObjectId;
  warehouseId: Types.ObjectId;
  productId: Types.ObjectId;
}

export interface HoldLineInput {
  productId: string;
  marketProductId: string;
  quantity: number;
  /** For the message when there is not enough. */
  name: string;
}

const notEnough = (name: string) =>
  new DomainError(
    'CONFLICT',
    `${name} is no longer available in that quantity.`,
  );

/** Earliest expiry first; stock that never expires goes last. */
const byExpiry = (
  a: { expiresAt?: Date | null; receivedAt: Date },
  b: { expiresAt?: Date | null; receivedAt: Date },
) =>
  (a.expiresAt?.getTime() ?? Infinity) - (b.expiresAt?.getTime() ?? Infinity) ||
  a.receivedAt.getTime() - b.receivedAt.getTime();

/**
 * Where stock is, and every change to it. Each unit sits in one batch of one
 * warehouse. Every change moves a batch, the totals of the market it counts
 * towards, and writes a line of the history, all in the caller's transaction,
 * so the three can never disagree.
 */
export class StockService {
  constructor(
    private readonly connection: Connection,
    private readonly models: StockModels,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The warehouse a country's orders are filled from unless a zone says otherwise. */
  async defaultWarehouse(
    countryCode: CountryCode,
    session?: ClientSession,
  ): Promise<{ _id: Types.ObjectId; name: string }> {
    const warehouse = await this.models.Warehouse.findOne({
      countryCode,
      isEnabled: true,
    })
      .sort({ code: 1 })
      .select('name')
      .session(session ?? null)
      .lean();
    if (!warehouse) {
      throw new DomainError(
        'UNAVAILABLE',
        'This country has no warehouse yet. Add one in Setup first.',
      );
    }
    return warehouse;
  }

  /**
   * The one place stock changes. Moves one batch and the market totals by the
   * same amounts, refusing to go below zero, and writes the history line.
   */
  async move(
    session: ClientSession,
    batch: BatchRef,
    delta: { available: number; reserved: number },
    meta: MoveMeta,
  ): Promise<void> {
    if (delta.available === 0 && delta.reserved === 0) return;

    const guard = {
      ...(delta.available < 0 && { quantity: { $gte: -delta.available } }),
      ...(delta.reserved < 0 && { reserved: { $gte: -delta.reserved } }),
    };
    const moved = await this.models.StockBatch.updateOne(
      { _id: batch._id, ...guard },
      { $inc: { quantity: delta.available, reserved: delta.reserved } },
      { session },
    );
    if (moved.modifiedCount !== 1) {
      throw new DomainError('CONFLICT', 'There is not that much stock.');
    }

    // The totals the shop reads. A product that is not offered in this country
    // has stock but no totals to keep.
    const offerGuard = {
      ...(delta.available < 0 && { available: { $gte: -delta.available } }),
      ...(delta.reserved < 0 && { reserved: { $gte: -delta.reserved } }),
    };
    const totals = await this.models.MarketProduct.updateOne(
      {
        productId: batch.productId,
        countryCode: meta.countryCode,
        ...offerGuard,
      },
      { $inc: { available: delta.available, reserved: delta.reserved } },
      { session },
    );
    if (totals.matchedCount !== 1) {
      const offered = await this.models.MarketProduct.exists({
        productId: batch.productId,
        countryCode: meta.countryCode,
      }).session(session);
      if (offered) {
        throw new Error('Stock totals are out of step with the batches.');
      }
    }

    await this.models.StockMovement.create(
      [
        {
          organizationId: meta.organizationId,
          countryCode: meta.countryCode,
          productId: batch.productId,
          warehouseId: batch.warehouseId,
          batchId: batch._id,
          kind: meta.kind,
          availableChange: delta.available,
          reservedChange: delta.reserved,
          reason: meta.reason,
          ...(meta.orderId && { orderId: meta.orderId }),
          ...(meta.actorUserId && { actorUserId: meta.actorUserId }),
          ...(meta.refType && { refType: meta.refType }),
          ...(meta.refId && { refId: meta.refId }),
        },
      ],
      { session },
    );
  }

  /** Puts stock into a batch, opening the batch if it is new. */
  async receive(
    session: ClientSession,
    input: {
      warehouseId: Types.ObjectId | string;
      productId: Types.ObjectId | string;
      quantity: number;
      batchNumber?: string;
      expiresAt?: Date;
    },
    meta: MoveMeta,
  ) {
    if (!Number.isSafeInteger(input.quantity) || input.quantity < 1) {
      throw new DomainError('INVALID', 'The quantity must be at least 1.');
    }
    const batchNumber = input.batchNumber ?? DEFAULT_BATCH;
    const batch = await this.models.StockBatch.findOneAndUpdate(
      {
        warehouseId: input.warehouseId,
        productId: input.productId,
        batchNumber,
      },
      {
        $setOnInsert: {
          organizationId: meta.organizationId,
          countryCode: meta.countryCode,
          quantity: 0,
          reserved: 0,
          receivedAt: this.now(),
          ...(input.expiresAt && { expiresAt: input.expiresAt }),
        },
      },
      { session, upsert: true, returnDocument: 'after' },
    ).lean();
    const sameExpiry =
      (batch!.expiresAt?.getTime() ?? null) ===
      (input.expiresAt?.getTime() ?? null);
    if (!sameExpiry) {
      throw new DomainError(
        'CONFLICT',
        `Batch ${batchNumber} already exists with another expiry date.`,
      );
    }
    await this.move(
      session,
      batch!,
      { available: input.quantity, reserved: 0 },
      meta,
    );
    return batch!;
  }

  /**
   * Sets stock aside for an order. Each line takes the batches that expire
   * first, never an expired one. Returns the hold, which later releases
   * the stock, or consumes it when the order is delivered.
   */
  async reserve(
    session: ClientSession,
    input: {
      organizationId: Types.ObjectId | string;
      countryCode: CountryCode;
      warehouseId: Types.ObjectId | string;
      orderId?: Types.ObjectId | string;
      actorUserId?: string;
      /** After this time an unclaimed hold is released by a job. */
      expiresAt?: Date;
      lines: HoldLineInput[];
    },
  ): Promise<Types.ObjectId> {
    const now = this.now();
    const lines = [];
    for (const line of input.lines) {
      const candidates = (
        await this.models.StockBatch.find({
          warehouseId: input.warehouseId,
          productId: line.productId,
          quantity: { $gt: 0 },
          $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
        })
          .session(session)
          .lean()
      ).sort(byExpiry);

      let remaining = line.quantity;
      const allocations: { batchId: Types.ObjectId; quantity: number }[] = [];
      for (const batch of candidates) {
        if (remaining === 0) break;
        const take = Math.min(batch.quantity, remaining);
        await this.move(
          session,
          batch,
          { available: -take, reserved: take },
          {
            organizationId: input.organizationId,
            countryCode: input.countryCode,
            kind: 'reserve',
            reason: 'order reserved',
            actorUserId: input.actorUserId,
            orderId: input.orderId,
          },
        );
        allocations.push({ batchId: batch._id, quantity: take });
        remaining -= take;
      }
      if (remaining > 0) throw notEnough(line.name);
      lines.push({
        productId: line.productId,
        marketProductId: line.marketProductId,
        quantity: line.quantity,
        allocations,
      });
    }

    const [hold] = await this.models.StockHold.create(
      [
        {
          organizationId: input.organizationId,
          countryCode: input.countryCode,
          warehouseId: input.warehouseId,
          ...(input.orderId && { orderId: input.orderId }),
          status: 'active',
          ...(input.expiresAt && { expiresAt: input.expiresAt }),
          lines,
        },
      ],
      { session },
    );
    return hold!._id;
  }

  /** Gives held stock back to sale: the order was cancelled or the hold ran out. */
  release(
    session: ClientSession,
    holdId: Types.ObjectId | string,
    meta: {
      actorUserId?: string;
      reason: string;
      status?: 'released' | 'expired';
    },
  ): Promise<boolean> {
    return this.close(session, holdId, meta.status ?? 'released', {
      actorUserId: meta.actorUserId,
      reason: meta.reason,
      kind: 'release',
      delta: (q) => ({ available: q, reserved: -q }),
    });
  }

  /**
   * Takes units out of a hold because they were not there when picked. The
   * units leave the reserved stock as a loss, recorded in the history with the
   * reason, so a later count can correct it. The hold keeps the rest.
   */
  async shorten(
    session: ClientSession,
    holdId: Types.ObjectId | string,
    productId: Types.ObjectId | string,
    quantity: number,
    meta: { actorUserId?: string; reason: string },
  ): Promise<void> {
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw new DomainError('INVALID', 'The quantity must be at least 1.');
    }
    const hold = await this.models.StockHold.findOne({
      _id: holdId,
      status: 'active',
    })
      .session(session)
      .lean();
    const line = hold?.lines.find(
      (l) => String(l.productId) === String(productId),
    );
    if (!hold || !line || line.quantity < quantity) {
      throw new DomainError(
        'CONFLICT',
        'That stock is no longer held for this order.',
      );
    }
    // Takes from the batches that expire last, since the earliest are picked first.
    let remaining = quantity;
    const allocations = [...line.allocations].reverse().map((a) => ({
      batchId: a.batchId,
      quantity: a.quantity,
    }));
    for (const allocation of allocations) {
      if (remaining === 0) break;
      const take = Math.min(allocation.quantity, remaining);
      const batch = await this.models.StockBatch.findById(allocation.batchId)
        .session(session)
        .lean();
      await this.move(
        session,
        batch!,
        { available: 0, reserved: -take },
        {
          organizationId: hold.organizationId,
          countryCode: hold.countryCode as CountryCode,
          kind: 'adjustment',
          reason: meta.reason,
          actorUserId: meta.actorUserId,
          orderId: hold.orderId ?? undefined,
        },
      );
      allocation.quantity -= take;
      remaining -= take;
    }
    const lines = hold.lines.map((l) =>
      String(l.productId) === String(productId)
        ? {
            productId: l.productId,
            marketProductId: l.marketProductId,
            quantity: l.quantity - quantity,
            allocations: allocations.filter((a) => a.quantity > 0).reverse(),
          }
        : l,
    );
    await this.models.StockHold.updateOne(
      { _id: holdId, status: 'active' },
      { $set: { lines } },
      { session },
    );
  }

  /** The held stock left with the delivery. */
  consume(
    session: ClientSession,
    holdId: Types.ObjectId | string,
    meta: { actorUserId?: string; reason: string },
  ): Promise<boolean> {
    return this.close(session, holdId, 'consumed', {
      actorUserId: meta.actorUserId,
      reason: meta.reason,
      kind: 'consume',
      delta: (q) => ({ available: 0, reserved: -q }),
    });
  }

  /**
   * Closes a hold exactly once: the first to change its status does the work;
   * a repeat finds it closed and does nothing. Returns whether it was this call.
   */
  private async close(
    session: ClientSession,
    holdId: Types.ObjectId | string,
    status: 'released' | 'consumed' | 'expired',
    how: {
      actorUserId?: string;
      reason: string;
      kind: 'release' | 'consume';
      delta: (quantity: number) => { available: number; reserved: number };
    },
  ): Promise<boolean> {
    const hold = await this.models.StockHold.findOneAndUpdate(
      { _id: holdId, status: 'active' },
      { $set: { status, closedAt: this.now() } },
      { session, returnDocument: 'after' },
    ).lean();
    if (!hold) {
      const exists = await this.models.StockHold.exists({
        _id: holdId,
      }).session(session);
      if (!exists) throw new DomainError('NOT_FOUND', 'Stock hold not found.');
      return false;
    }
    for (const line of hold.lines) {
      for (const allocation of line.allocations) {
        const batch = await this.models.StockBatch.findById(allocation.batchId)
          .session(session)
          .lean();
        await this.move(session, batch!, how.delta(allocation.quantity), {
          organizationId: hold.organizationId,
          countryCode: hold.countryCode as CountryCode,
          kind: how.kind,
          reason: how.reason,
          actorUserId: how.actorUserId,
          orderId: hold.orderId ?? undefined,
        });
      }
    }
    return true;
  }

  /**
   * Corrects stock by a number of units. A gain goes into a batch (the default
   * one unless named); a loss comes out of the named batch, or out of the
   * batches that expire first.
   */
  async adjust(
    session: ClientSession,
    input: {
      warehouseId: Types.ObjectId | string;
      productId: Types.ObjectId | string;
      quantityChange: number;
      batchNumber?: string;
      expiresAt?: Date;
    },
    meta: MoveMeta,
  ): Promise<void> {
    const change = input.quantityChange;
    if (!Number.isSafeInteger(change) || change === 0) {
      throw new DomainError('INVALID', 'The change cannot be zero.');
    }
    if (change > 0) {
      await this.receive(
        session,
        {
          warehouseId: input.warehouseId,
          productId: input.productId,
          quantity: change,
          batchNumber: input.batchNumber,
          expiresAt: input.expiresAt,
        },
        { ...meta, kind: 'adjustment' },
      );
      return;
    }

    const candidates = (
      await this.models.StockBatch.find({
        warehouseId: input.warehouseId,
        productId: input.productId,
        quantity: { $gt: 0 },
        ...(input.batchNumber && { batchNumber: input.batchNumber }),
      })
        .session(session)
        .lean()
    ).sort(byExpiry);
    let remaining = -change;
    for (const batch of candidates) {
      if (remaining === 0) break;
      const take = Math.min(batch.quantity, remaining);
      await this.move(
        session,
        batch,
        { available: -take, reserved: 0 },
        { ...meta, kind: 'adjustment' },
      );
      remaining -= take;
    }
    if (remaining > 0) {
      throw new DomainError('CONFLICT', 'There is not that much free stock.');
    }
  }

  // ---- jobs ----

  /** Releases holds that ran out, each exactly once. Returns how many. */
  async expireHolds(limit = 100): Promise<number> {
    const now = this.now();
    const due = await this.models.StockHold.find({
      status: 'active',
      expiresAt: { $lte: now },
    })
      .limit(limit)
      .select('_id')
      .lean();

    let released = 0;
    for (const { _id } of due) {
      await inTransaction(this.connection, async (session) => {
        const claimed = await this.release(session, _id, {
          reason: 'reservation expired',
          status: 'expired',
        });
        if (!claimed) return;
        released += 1;
        const hold = await this.models.StockHold.findById(_id)
          .session(session)
          .lean();
        await addEvent(this.models, session, {
          organizationId: String(hold!.organizationId),
          countryCode: hold!.countryCode,
          type: 'stock.hold_expired',
          payload: {
            holdId: String(_id),
            orderId: hold!.orderId ? String(hold!.orderId) : null,
          },
          now,
        });
      });
    }
    return released;
  }

  /** Takes expired stock out of sale. Returns how many batches. */
  async writeOffExpired(limit = 100): Promise<number> {
    const now = this.now();
    const due = await this.models.StockBatch.find({
      expiresAt: { $lte: now },
      quantity: { $gt: 0 },
    })
      .limit(limit)
      .lean();

    let count = 0;
    for (const batch of due) {
      try {
        await inTransaction(this.connection, async (session) => {
          await this.move(
            session,
            batch,
            { available: -batch.quantity, reserved: 0 },
            {
              organizationId: batch.organizationId,
              countryCode: batch.countryCode as CountryCode,
              kind: 'expiry',
              reason: `batch ${batch.batchNumber} expired`,
            },
          );
        });
        count += 1;
      } catch (error) {
        // Sold or moved in the meantime: the next run looks again.
        if (!(error instanceof DomainError)) throw error;
      }
    }
    return count;
  }

  // ---- checking the books ----

  /**
   * Compares each batch with the sum of its history, and each market's totals
   * with the sum of its batches. An empty list means the books balance.
   */
  async reconcile(countryCode?: CountryCode) {
    const scope = countryCode ? { countryCode } : {};
    const sums = await this.models.StockMovement.aggregate<{
      _id: Types.ObjectId;
      available: number;
      reserved: number;
    }>([
      { $match: { ...scope, batchId: { $exists: true } } },
      {
        $group: {
          _id: '$batchId',
          available: { $sum: '$availableChange' },
          reserved: { $sum: '$reservedChange' },
        },
      },
    ]);
    const history = new Map(sums.map((s) => [String(s._id), s]));
    const batches = await this.models.StockBatch.find(scope).lean();

    const mismatches: {
      kind: 'batch' | 'market';
      id: string;
      expected: { available: number; reserved: number };
      actual: { available: number; reserved: number };
    }[] = [];
    const totals = new Map<string, { available: number; reserved: number }>();
    for (const batch of batches) {
      const sum = history.get(String(batch._id)) ?? {
        available: 0,
        reserved: 0,
      };
      if (sum.available !== batch.quantity || sum.reserved !== batch.reserved) {
        mismatches.push({
          kind: 'batch',
          id: String(batch._id),
          expected: { available: sum.available, reserved: sum.reserved },
          actual: { available: batch.quantity, reserved: batch.reserved },
        });
      }
      const key = `${batch.countryCode}:${String(batch.productId)}`;
      const total = totals.get(key) ?? { available: 0, reserved: 0 };
      total.available += batch.quantity;
      total.reserved += batch.reserved;
      totals.set(key, total);
    }

    const offers = await this.models.MarketProduct.find(scope).lean();
    for (const offer of offers) {
      const total = totals.get(
        `${offer.countryCode}:${String(offer.productId)}`,
      );
      if (!total) continue;
      if (
        total.available !== offer.available ||
        total.reserved !== offer.reserved
      ) {
        mismatches.push({
          kind: 'market',
          id: String(offer._id),
          expected: total,
          actual: { available: offer.available, reserved: offer.reserved },
        });
      }
    }
    return { batches: batches.length, offers: offers.length, mismatches };
  }
}
