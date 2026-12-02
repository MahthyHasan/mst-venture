import type { CountryCode, CurrencyCode, PaymentMethod } from '@mst/contracts';
import type { Models } from '@mst/db';
import type { ClientSession, Connection, Model, Types } from 'mongoose';
import { DomainError } from '../errors.js';
import { addEvent } from '../inventory/outbox.service.js';
import { inTransaction } from '../transaction.js';
import type { ProviderRegistry } from './provider.js';

type PaymentModels = Pick<
  Models,
  'Payment' | 'Refund' | 'Order' | 'Market' | 'OutboxEvent'
>;

export interface PaymentSettings {
  /** Public address of the website, for the page a provider sends buyers back to. */
  webUrl: string;
  /** Minutes a buyer has to pay by card before the order is cancelled. */
  cardWindowMinutes: number;
  /** Hours a buyer has to send a bank transfer. */
  bankWindowHours: number;
  /** The development stand-in card, paid at once. Never in production. */
  allowTestPayments: boolean;
}

export const DEFAULT_PAYMENT_SETTINGS: PaymentSettings = {
  webUrl: 'http://localhost:3000',
  cardWindowMinutes: 30,
  bankWindowHours: 48,
  allowTestPayments: false,
};

export interface PaymentOption {
  method: PaymentMethod;
  available: boolean;
  reason?: string;
}

/** The part of a market that decides how its buyers may pay. */
export interface MarketPayment {
  countryCode: CountryCode;
  payment?: {
    codEnabled?: boolean | null;
    codMaxTotal?: number | null;
    bankTransferEnabled?: boolean | null;
    bankDetails?: string | null;
  } | null;
}

/** The part of an order that payments need. */
export interface PayableOrder {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId | string;
  countryCode: string;
  currency: string;
  buyerUserId: Types.ObjectId | string;
  orderNumber: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  paymentDueAt?: Date | null;
  refundStatus?: string | null;
  totals: { grandTotal: number };
}

export interface PaymentRecord {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  countryCode: CountryCode;
  orderId: Types.ObjectId;
  buyerUserId: Types.ObjectId;
  method: PaymentMethod;
  provider: string;
  currency: CurrencyCode;
  amount: number;
  status: 'pending' | 'under_review' | 'succeeded' | 'failed' | 'cancelled';
  providerRef?: string | null;
  checkoutUrl?: string | null;
  failureReason?: string | null;
  paidAt?: Date | null;
  refundedAmount: number;
  needsReview: boolean;
  reviewNote?: string | null;
  bankReference?: string | null;
  proof?: { path?: string | null; uploadedAt?: Date | null } | null;
  decisionNote?: string | null;
  createdAt: Date;
}

export interface RefundRecord {
  _id: Types.ObjectId;
  organizationId: Types.ObjectId;
  countryCode: CountryCode;
  orderId: Types.ObjectId;
  paymentId: Types.ObjectId;
  amount: number;
  currency: CurrencyCode;
  kind: 'staff' | 'cancellation' | 'late_payment' | 'adjustment';
  status: 'requested' | 'approved' | 'rejected' | 'processed' | 'failed';
  reason: string;
  requestedByUserId?: Types.ObjectId | null;
  decidedByUserId?: Types.ObjectId | null;
  failureReason?: string | null;
  createdAt: Date;
}

/**
 * The records of money: payment attempts and refunds, and what a provider is
 * asked to do. Changing orders after a payment is done by `PaymentFlow`.
 */
export class PaymentService {
  constructor(
    private readonly connection: Connection,
    private readonly models: PaymentModels,
    readonly providers: ProviderRegistry,
    readonly settings: PaymentSettings = DEFAULT_PAYMENT_SETTINGS,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** How an order of this total may be paid in this market. */
  optionsFor(market: MarketPayment, total: number): PaymentOption[] {
    const rules = market.payment ?? {};
    const cod = rules.codEnabled !== false;
    const tooBig = rules.codMaxTotal != null && total > rules.codMaxTotal;
    const card = this.providers.forCountry(market.countryCode) !== undefined;
    const bank =
      rules.bankTransferEnabled === true && Boolean(rules.bankDetails);
    const options: PaymentOption[] = [
      {
        method: 'cash_on_delivery',
        available: cod && !tooBig,
        ...(!cod && { reason: 'Cash on delivery is not offered here.' }),
        ...(cod &&
          tooBig && {
            reason:
              'This order is too large to pay in cash. Pay by card or bank transfer.',
          }),
      },
      {
        method: 'card',
        available: card,
        ...(!card && { reason: 'Card payment is not available yet.' }),
      },
      {
        method: 'bank_transfer',
        available: bank,
        ...(!bank && { reason: 'Bank transfer is not offered here.' }),
      },
    ];
    if (this.settings.allowTestPayments) {
      options.push({ method: 'test_card', available: true });
    }
    return options;
  }

  /** When an unpaid order of this method is cancelled. */
  dueAt(method: PaymentMethod): Date | undefined {
    const at = this.now().getTime();
    if (method === 'card')
      return new Date(at + this.settings.cardWindowMinutes * 60_000);
    if (method === 'bank_transfer') {
      return new Date(at + this.settings.bankWindowHours * 3_600_000);
    }
    return undefined;
  }

  /** Records a payment attempt in the order's transaction. */
  async create(
    session: ClientSession,
    order: PayableOrder,
    method: Exclude<PaymentMethod, 'cash_on_delivery'> | 'cash_on_delivery',
    options: { succeeded?: boolean } = {},
  ): Promise<PaymentRecord> {
    const provider =
      method === 'card'
        ? (this.providers.forCountry(order.countryCode as CountryCode)?.name ??
          'none')
        : method === 'bank_transfer'
          ? 'bank'
          : method === 'test_card'
            ? 'test'
            : 'cash';
    const model = this.models.Payment as unknown as Model<object>;
    const [created] = await model.insertMany(
      [
        {
          organizationId: order.organizationId,
          countryCode: order.countryCode,
          orderId: order._id,
          buyerUserId: order.buyerUserId,
          method,
          provider,
          currency: order.currency,
          amount: order.totals.grandTotal,
          status: options.succeeded ? 'succeeded' : 'pending',
          ...(options.succeeded && { paidAt: this.now() }),
          refundedAmount: 0,
          needsReview: false,
          ...(method === 'bank_transfer' && {
            bankReference: `BT-${order.orderNumber}`,
          }),
        } as never,
      ],
      { session },
    );
    return created!.toObject() as unknown as PaymentRecord;
  }

  /**
   * Asks the provider to start a card payment and keeps where the buyer pays.
   * Safe to repeat: the provider returns the same payment for the same key.
   */
  async start(paymentId: string): Promise<PaymentRecord> {
    const payment = (await this.models.Payment.findById(
      paymentId,
    ).lean()) as unknown as PaymentRecord | null;
    if (!payment) throw new DomainError('NOT_FOUND', 'Payment not found.');
    if (payment.method !== 'card' || payment.status !== 'pending')
      return payment;
    if (payment.checkoutUrl && payment.providerRef) return payment;

    const provider = this.providers.byName(payment.provider);
    if (!provider) {
      throw new DomainError(
        'UNAVAILABLE',
        'Card payment is not available yet.',
      );
    }
    const order = await this.models.Order.findById(payment.orderId)
      .select('orderNumber')
      .lean();
    const made = await provider.createPayment({
      idempotencyKey: String(payment._id),
      countryCode: payment.countryCode,
      amount: payment.amount,
      currency: payment.currency,
      reference: order?.orderNumber ?? String(payment.orderId),
      returnUrl: `${this.settings.webUrl}/order-success/${String(payment.orderId)}`,
    });
    await this.models.Payment.updateOne(
      { _id: payment._id, status: 'pending' },
      {
        $set: { providerRef: made.providerRef, checkoutUrl: made.checkoutUrl },
      },
    );
    return {
      ...payment,
      providerRef: made.providerRef,
      checkoutUrl: made.checkoutUrl,
    };
  }

  // ---- Refunds ---------------------------------------------------------------

  /**
   * Sets aside part of a payment for a refund. Succeeds only while the total
   * set aside stays within what was paid, even for simultaneous requests.
   */
  async reserveRefund(
    session: ClientSession,
    payment: { _id: Types.ObjectId | string },
    amount: number,
  ): Promise<void> {
    const taken = await this.models.Payment.updateOne(
      {
        _id: payment._id,
        status: 'succeeded',
        $expr: { $lte: [{ $add: ['$refundedAmount', amount] }, '$amount'] },
      },
      { $inc: { refundedAmount: amount } },
      { session },
    );
    if (taken.modifiedCount !== 1) {
      throw new DomainError(
        'CONFLICT',
        'Refunds cannot be more than the payment.',
      );
    }
  }

  /** Gives back what a rejected or failed refund had set aside. */
  async releaseRefund(
    session: ClientSession | undefined,
    paymentId: Types.ObjectId | string,
    amount: number,
  ): Promise<void> {
    await this.models.Payment.updateOne(
      { _id: paymentId, refundedAmount: { $gte: amount } },
      { $inc: { refundedAmount: -amount } },
      session ? { session } : {},
    );
  }

  /** Writes a refund request in a transaction, with the order's refund state. */
  async createRefund(
    session: ClientSession,
    input: {
      order: PayableOrder;
      payment: PaymentRecord;
      amount: number;
      kind: RefundRecord['kind'];
      status: 'requested' | 'approved';
      reason: string;
      requestedByUserId?: string;
    },
  ): Promise<RefundRecord> {
    await this.reserveRefund(session, input.payment, input.amount);
    const model = this.models.Refund as unknown as Model<object>;
    const [created] = await model.insertMany(
      [
        {
          organizationId: input.order.organizationId,
          countryCode: input.order.countryCode,
          orderId: input.order._id,
          paymentId: input.payment._id,
          amount: input.amount,
          currency: input.payment.currency,
          kind: input.kind,
          status: input.status,
          reason: input.reason,
          ...(input.requestedByUserId && {
            requestedByUserId: input.requestedByUserId,
          }),
        } as never,
      ],
      { session },
    );
    await this.syncOrder(session, input.order._id);
    return created!.toObject() as unknown as RefundRecord;
  }

  /** Works out the order's refund state from its refunds. */
  async syncOrder(
    session: ClientSession | undefined,
    orderId: Types.ObjectId | string,
  ): Promise<void> {
    const refunds = (await this.models.Refund.find({ orderId })
      .session(session ?? null)
      .lean()) as unknown as RefundRecord[];
    const paid = await this.models.Payment.findOne({
      orderId,
      status: 'succeeded',
    })
      .session(session ?? null)
      .lean();
    const done = refunds
      .filter((r) => r.status === 'processed')
      .reduce((sum, r) => sum + r.amount, 0);
    const waiting = refunds.some(
      (r) => r.status === 'requested' || r.status === 'approved',
    );
    const refundStatus =
      paid && done >= paid.amount
        ? 'full'
        : waiting
          ? 'pending'
          : done > 0
            ? 'partial'
            : 'none';
    await this.models.Order.updateOne(
      { _id: orderId },
      { $set: { refundStatus, refundedAmount: done } },
      session ? { session } : {},
    );
  }

  /**
   * Sends an approved refund to the provider and records the result. Safe to
   * repeat: the provider is given the refund's own ID as its key, and the
   * refund moves to "processed" only once.
   */
  async processRefund(refundId: string): Promise<RefundRecord> {
    const refund = (await this.models.Refund.findById(
      refundId,
    ).lean()) as unknown as RefundRecord | null;
    if (!refund) throw new DomainError('NOT_FOUND', 'Refund not found.');
    if (refund.status !== 'approved') return refund;
    const payment = (await this.models.Payment.findById(
      refund.paymentId,
    ).lean()) as unknown as PaymentRecord | null;
    if (!payment) throw new DomainError('NOT_FOUND', 'Payment not found.');

    let providerRef: string | undefined;
    try {
      if (payment.method === 'card') {
        const provider = this.providers.byName(payment.provider);
        if (!provider || !payment.providerRef) {
          throw new Error('The payment provider is not available.');
        }
        providerRef = (
          await provider.refund({
            providerRef: payment.providerRef,
            amount: refund.amount,
            currency: refund.currency,
            idempotencyKey: String(refund._id),
          })
        ).refundRef;
      }
      // Bank transfers and cash are paid back by a person, who approved this
      // after sending the money.
    } catch (error) {
      await this.models.Refund.updateOne(
        { _id: refund._id, status: 'approved' },
        {
          $set: {
            failureReason:
              error instanceof Error
                ? error.message.slice(0, 200)
                : 'The provider refused.',
          },
        },
      );
      throw error;
    }

    const orderId = refund.orderId;
    const processed = await inTransaction(this.connection, async (session) => {
      const done = await this.models.Refund.findOneAndUpdate(
        { _id: refund._id, status: 'approved' },
        {
          $set: {
            status: 'processed',
            processedAt: this.now(),
            ...(providerRef && { providerRef }),
          },
          $unset: { failureReason: 1 },
        },
        { session, returnDocument: 'after' },
      );
      if (!done) return undefined;
      await this.syncOrder(session, orderId);
      const order = await this.models.Order.findById(orderId)
        .session(session)
        .lean();
      if (order) {
        await addEvent(this.models, session, {
          organizationId: String(order.organizationId),
          countryCode: order.countryCode,
          type: 'refund.processed',
          payload: { orderId: String(orderId), refundId: String(refund._id) },
          now: this.now(),
        });
      }
      return done;
    });
    return (processed ?? refund) as unknown as RefundRecord;
  }

  /** Retries refunds that were approved but could not be sent. */
  async processApprovedRefunds(limit = 20): Promise<number> {
    const waiting = await this.models.Refund.find({ status: 'approved' })
      .sort({ createdAt: 1 })
      .limit(limit)
      .select('_id')
      .lean();
    let done = 0;
    for (const refund of waiting) {
      try {
        await this.processRefund(String(refund._id));
        done += 1;
      } catch {
        // Recorded on the refund; tried again next time.
      }
    }
    return done;
  }
}
