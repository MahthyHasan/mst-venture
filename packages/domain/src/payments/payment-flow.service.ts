import type {
  CountryCode,
  PaymentFilter,
  PaymentList,
  PaymentView,
  ReconciliationList,
  ReconciliationReportView,
  ReconciliationRun,
  RefundDecision,
  RefundList,
  RefundRequest,
  RefundView,
  MockPayment,
  BuyerOrder,
} from '@mst/contracts';
import type { Models } from '@mst/db';
import type { Connection, Model, Types } from 'mongoose';
import type { AuditService } from '../audit/audit.service.js';
import type { OrderService } from '../commerce/order.service.js';
import { DomainError } from '../errors.js';
import { addDays, localDate, localToUtc } from '../geo/time.js';
import { addEvent } from '../inventory/outbox.service.js';
import type { Principal } from '../identity/session.service.js';
import { ScopedRepository, scopeFor } from '../scope/scoped-repository.js';
import { inTransaction } from '../transaction.js';
import type {
  PayableOrder,
  PaymentRecord,
  RefundRecord,
} from './payment.service.js';
import { MockProvider, type ProviderTransaction } from './provider.js';

type FlowModels = Pick<
  Models,
  | 'Payment'
  | 'PaymentEvent'
  | 'Refund'
  | 'Order'
  | 'User'
  | 'Market'
  | 'ReconciliationReport'
  | 'OutboxEvent'
>;

const isDuplicateKey = (error: unknown) =>
  (error as { code?: unknown }).code === 11000;

const OPEN: PaymentRecord['status'][] = [
  'pending',
  'under_review',
  'failed',
  'cancelled',
];

/**
 * What happens when money moves: provider reports, bank transfers, orders that
 * were not paid in time, refunds and the daily comparison. Nothing here is
 * decided by the buyer's browser: only a verified provider report, or a
 * person with permission, confirms a payment.
 */
export class PaymentFlow {
  constructor(
    private readonly connection: Connection,
    private readonly models: FlowModels,
    private readonly orders: OrderService,
    private readonly audit: AuditService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private get payments() {
    return this.orders.payments;
  }

  // ---- Provider reports -------------------------------------------------------

  /**
   * Handles one report from a provider. The signature is checked on the exact
   * bytes first; then the amount and currency must match the payment. Each
   * event counts once, however often it is sent.
   */
  async handleWebhook(
    providerName: string,
    rawBody: string,
    headers: Record<string, string | undefined>,
  ): Promise<{ outcome: string }> {
    const provider = this.payments.providers.byName(providerName);
    if (!provider) throw new DomainError('NOT_FOUND', 'Unknown provider.');
    const event = provider.verifyWebhook(rawBody, headers);

    if (
      await this.models.PaymentEvent.exists({
        provider: providerName,
        eventId: event.eventId,
      })
    ) {
      return { outcome: 'duplicate' };
    }
    const payment = (await this.models.Payment.findOne({
      provider: providerName,
      providerRef: event.providerRef,
    }).lean()) as unknown as PaymentRecord | null;

    const record = (
      outcome: 'processed' | 'ignored' | 'mismatch' | 'unknown_payment',
      note?: string,
    ) => ({
      provider: providerName,
      eventId: event.eventId,
      type: event.type,
      providerRef: event.providerRef,
      ...(payment && { paymentId: payment._id }),
      amount: event.amount,
      currency: event.currency,
      outcome,
      ...(note && { note }),
    });

    try {
      if (!payment) {
        await this.models.PaymentEvent.create(record('unknown_payment'));
        return { outcome: 'unknown_payment' };
      }
      if (event.type === 'other') {
        await this.models.PaymentEvent.create(record('ignored'));
        return { outcome: 'ignored' };
      }
      if (
        event.amount !== payment.amount ||
        event.currency !== payment.currency
      ) {
        // Never trust money that does not match what was asked for.
        await inTransaction(this.connection, async (session) => {
          const note = `The provider reported ${event.amount} ${event.currency}; expected ${payment.amount} ${payment.currency}.`;
          await this.models.Payment.updateOne(
            { _id: payment._id },
            { $set: { needsReview: true, reviewNote: note } },
            { session },
          );
          await this.audit.record(
            {
              organizationId: String(payment.organizationId),
              countryCode: payment.countryCode,
              action: 'payment.mismatch',
              targetType: 'payment',
              targetId: String(payment._id),
              summary: `Payment report did not match: ${note}`,
            },
            session,
          );
          await this.models.PaymentEvent.create([record('mismatch', note)], {
            session,
          });
        });
        return { outcome: 'mismatch' };
      }
      return event.type === 'payment.succeeded'
        ? await this.settle(payment, () => record('processed'))
        : await this.fail(payment, () => record('processed'));
    } catch (error) {
      // The same event arrived twice at once.
      if (isDuplicateKey(error)) return { outcome: 'duplicate' };
      throw error;
    }
  }

  /** Money arrived: the payment is paid and the order confirmed, or refunded if too late. */
  private async settle(
    payment: PaymentRecord,
    event?: () => Record<string, unknown>,
  ): Promise<{ outcome: string }> {
    const result = await inTransaction(this.connection, async (session) => {
      const claimed = await this.models.Payment.findOneAndUpdate(
        { _id: payment._id, status: { $in: OPEN } },
        {
          $set: { status: 'succeeded', paidAt: this.now(), needsReview: false },
          $unset: { failureReason: 1 },
        },
        { session, returnDocument: 'after' },
      );
      if (!claimed) {
        if (event)
          await this.models.PaymentEvent.create([event()], { session });
        return 'ignored' as const;
      }
      const confirmed = await this.orders.confirmPaid(
        session,
        String(payment.orderId),
        'payment received',
      );
      await this.audit.record(
        {
          organizationId: String(payment.organizationId),
          countryCode: payment.countryCode,
          action: 'payment.succeeded',
          targetType: 'payment',
          targetId: String(payment._id),
          summary: `Payment of ${payment.amount} ${payment.currency} received`,
        },
        session,
      );
      if (event) await this.models.PaymentEvent.create([event()], { session });
      return confirmed ? ('confirmed' as const) : ('late' as const);
    });
    if (result === 'late') await this.handleLatePayment(payment);
    return { outcome: result === 'ignored' ? 'ignored' : 'processed' };
  }

  /**
   * Money arrived for an order that is no longer waiting. If it was cancelled
   * only for being unpaid and its stock is still there, it is put back;
   * otherwise the whole payment is refunded.
   */
  private async handleLatePayment(payment: PaymentRecord): Promise<void> {
    const order = await this.models.Order.findById(payment.orderId).lean();
    if (!order) return;
    let reinstated = false;
    if (order.status === 'cancelled' && order.paymentStatus === 'failed') {
      try {
        reinstated = await this.orders.reinstate(
          String(order._id),
          'paid after the time limit; order put back',
        );
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
      }
    }
    if (reinstated) return;

    const refund = await inTransaction(this.connection, async (session) => {
      const fresh = (await this.models.Payment.findById(payment._id)
        .session(session)
        .lean()) as unknown as PaymentRecord;
      const left = fresh.amount - fresh.refundedAmount;
      if (left <= 0) return undefined;
      const created = await this.payments.createRefund(session, {
        order: order as unknown as PayableOrder,
        payment: fresh,
        amount: left,
        kind: 'late_payment',
        status: 'approved',
        reason: 'The order could not be kept, so the payment is returned',
      });
      await this.audit.record(
        {
          organizationId: String(order.organizationId),
          countryCode: order.countryCode as CountryCode,
          action: 'payment.refunded_late',
          targetType: 'payment',
          targetId: String(payment._id),
          summary: `${order.orderNumber}: payment arrived too late; refund started`,
        },
        session,
      );
      return created;
    });
    if (refund)
      await this.payments
        .processRefund(String(refund._id))
        .catch(() => undefined);
  }

  private async fail(
    payment: PaymentRecord,
    event: () => Record<string, unknown>,
  ): Promise<{ outcome: string }> {
    await inTransaction(this.connection, async (session) => {
      const failed = await this.models.Payment.findOneAndUpdate(
        { _id: payment._id, status: 'pending' },
        {
          $set: {
            status: 'failed',
            failureReason: 'The payment was not completed.',
          },
        },
        { session, returnDocument: 'after' },
      );
      if (failed) {
        await this.models.Order.updateOne(
          { _id: payment.orderId, status: 'pending_payment' },
          { $set: { paymentStatus: 'failed' } },
          { session },
        );
        await addEvent(this.models, session, {
          organizationId: String(payment.organizationId),
          countryCode: payment.countryCode,
          type: 'payment.failed',
          payload: { orderId: String(payment.orderId) },
          now: this.now(),
        });
        await this.audit.record(
          {
            organizationId: String(payment.organizationId),
            countryCode: payment.countryCode,
            action: 'payment.failed',
            targetType: 'payment',
            targetId: String(payment._id),
            summary: 'Payment failed',
          },
          session,
        );
      }
      await this.models.PaymentEvent.create([event()], { session });
    });
    return { outcome: 'processed' };
  }

  // ---- Orders that were not paid in time ----------------------------------------

  /**
   * Cancels unpaid online orders past their time limit. Before cancelling, the
   * provider is asked, so a lost report cannot cost a buyer their order.
   */
  async expireUnpaid(
    limit = 50,
  ): Promise<{ cancelled: number; recovered: number }> {
    const due = await this.models.Order.find({
      status: 'pending_payment',
      paymentDueAt: { $lte: this.now() },
    })
      .sort({ paymentDueAt: 1 })
      .limit(limit)
      .lean();
    let cancelled = 0;
    let recovered = 0;
    for (const order of due) {
      const payment = (await this.models.Payment.findOne({ orderId: order._id })
        .sort({ createdAt: -1 })
        .lean()) as unknown as PaymentRecord | null;
      // A transfer that is being checked by staff is not expired under them.
      if (payment?.status === 'under_review') continue;
      if (
        payment?.method === 'card' &&
        payment.providerRef &&
        payment.status === 'pending'
      ) {
        const found = await this.payments.providers
          .byName(payment.provider)
          ?.getPayment(payment.providerRef)
          .catch((): undefined => undefined);
        if (this.matches(found, payment) && found?.status === 'succeeded') {
          await this.settle(payment);
          recovered += 1;
          continue;
        }
      }
      if (
        await this.orders.cancelUnpaid(
          String(order._id),
          'payment not received in time',
        )
      ) {
        cancelled += 1;
      }
    }
    return { cancelled, recovered };
  }

  /** Sends approved refunds that an earlier try could not. */
  retryRefunds(): Promise<number> {
    return this.payments.processApprovedRefunds();
  }

  private matches(
    found: ProviderTransaction | undefined,
    payment: PaymentRecord,
  ) {
    return (
      found !== undefined &&
      found.amount === payment.amount &&
      found.currency === payment.currency
    );
  }

  // ---- Bank transfer -------------------------------------------------------------

  /**
   * The buyer uploads proof of a transfer. This never confirms the payment: it
   * only puts it in front of staff, who check the bank account.
   */
  async uploadProof(
    principal: Principal,
    orderId: string,
    file: { path: string; contentType: string },
  ): Promise<BuyerOrder> {
    const order = await this.models.Order.findOne({
      _id: orderId,
      buyerUserId: principal.userId,
    });
    if (!order) throw new DomainError('NOT_FOUND', 'Order not found.');
    if (
      order.paymentMethod !== 'bank_transfer' ||
      order.status !== 'pending_payment'
    ) {
      throw new DomainError(
        'CONFLICT',
        'This order is not waiting for a bank transfer.',
      );
    }
    await inTransaction(this.connection, async (session) => {
      const updated = await this.models.Payment.findOneAndUpdate(
        {
          orderId: order._id,
          method: 'bank_transfer',
          status: { $in: ['pending', 'under_review'] },
        },
        {
          $set: {
            status: 'under_review',
            proof: {
              path: file.path,
              contentType: file.contentType,
              uploadedAt: this.now(),
            },
          },
        },
        { session, returnDocument: 'after' },
      );
      if (!updated)
        throw new DomainError(
          'CONFLICT',
          'There is no transfer to attach this to.',
        );
      await this.models.Order.updateOne(
        { _id: order._id },
        { $set: { paymentStatus: 'under_review' } },
        { session },
      );
      await this.audit.record(
        {
          organizationId: String(order.organizationId),
          countryCode: order.countryCode as CountryCode,
          actorUserId: principal.userId,
          action: 'payment.proof_uploaded',
          targetType: 'payment',
          targetId: String(updated._id),
          summary: `${order.orderNumber}: proof of bank transfer uploaded`,
        },
        session,
      );
    });
    return this.orders.buyerView(
      (await this.models.Order.findById(order._id))!,
    );
  }

  /** Staff accept a transfer after finding the money in the bank account. */
  async verify(principal: Principal, id: string): Promise<PaymentView> {
    const scope = scopeFor(principal, 'payments.verify');
    await inTransaction(this.connection, async (session) => {
      const payment = await new ScopedRepository(
        this.models.Payment as unknown as Model<object>,
      ).findOneAndUpdate(
        scope,
        { _id: id, method: 'bank_transfer', status: 'under_review' },
        {
          $set: {
            status: 'succeeded',
            paidAt: this.now(),
            decidedByUserId: principal.userId,
            decidedAt: this.now(),
          },
        },
        { session, returnDocument: 'after' },
      );
      if (!payment) {
        throw new DomainError(
          'CONFLICT',
          'There is no transfer waiting for this check.',
        );
      }
      const confirmed = await this.orders.confirmPaid(
        session,
        String((payment as unknown as PaymentRecord).orderId),
        'bank transfer verified',
      );
      if (!confirmed) {
        throw new DomainError(
          'CONFLICT',
          'The order is no longer waiting for payment. Refund the transfer instead.',
        );
      }
      await this.audit.record(
        {
          organizationId: principal.organizationId,
          countryCode: (payment as unknown as PaymentRecord).countryCode,
          actorUserId: principal.userId,
          action: 'payment.verified',
          targetType: 'payment',
          targetId: id,
          summary: 'Bank transfer verified',
        },
        session,
      );
    });
    return (await this.viewsOf([id]))[0]!;
  }

  /** Staff turn down a proof; the buyer can send another until the time limit. */
  async reject(
    principal: Principal,
    id: string,
    note: string,
  ): Promise<PaymentView> {
    const scope = scopeFor(principal, 'payments.verify');
    await inTransaction(this.connection, async (session) => {
      const payment = (await new ScopedRepository(
        this.models.Payment as unknown as Model<object>,
      ).findOneAndUpdate(
        scope,
        { _id: id, method: 'bank_transfer', status: 'under_review' },
        {
          $set: {
            status: 'pending',
            decisionNote: note,
            decidedByUserId: principal.userId,
            decidedAt: this.now(),
          },
          $unset: { proof: 1 },
        },
        { session, returnDocument: 'after' },
      )) as unknown as PaymentRecord | null;
      if (!payment) {
        throw new DomainError(
          'CONFLICT',
          'There is no transfer waiting for this check.',
        );
      }
      await this.models.Order.updateOne(
        { _id: payment.orderId, status: 'pending_payment' },
        { $set: { paymentStatus: 'pending' } },
        { session },
      );
      await this.audit.record(
        {
          organizationId: principal.organizationId,
          countryCode: payment.countryCode,
          actorUserId: principal.userId,
          action: 'payment.proof_rejected',
          targetType: 'payment',
          targetId: id,
          summary: `Bank transfer proof rejected: ${note}`,
        },
        session,
      );
    });
    return (await this.viewsOf([id]))[0]!;
  }

  /** Where the proof of a transfer is kept, for staff who may see payments. */
  async proofPath(
    principal: Principal,
    id: string,
  ): Promise<{ path: string; contentType: string }> {
    const scope = scopeFor(principal, 'payments.read');
    const payment = (await new ScopedRepository(
      this.models.Payment as unknown as Model<object>,
    )
      .findOne(scope, { _id: id })
      .lean()) as unknown as
      | (PaymentRecord & { proof?: { path?: string; contentType?: string } })
      | null;
    if (!payment?.proof?.path)
      throw new DomainError('NOT_FOUND', 'There is no proof.');
    return {
      path: payment.proof.path,
      contentType: payment.proof.contentType ?? 'image/jpeg',
    };
  }

  async list(principal: Principal, input: PaymentFilter): Promise<PaymentList> {
    const scope = scopeFor(principal, 'payments.read');
    const filter =
      input.filter === 'all'
        ? {}
        : { $or: [{ status: 'under_review' }, { needsReview: true }] };
    const found = await new ScopedRepository(
      this.models.Payment as unknown as Model<object>,
    )
      .find(scope, filter as never)
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    return {
      payments: await this.viewsOf(
        (found as unknown as PaymentRecord[]).map((p) => String(p._id)),
      ),
    };
  }

  private async viewsOf(ids: string[]): Promise<PaymentView[]> {
    const payments = (await this.models.Payment.find({ _id: { $in: ids } })
      .sort({ createdAt: -1 })
      .lean()) as unknown as PaymentRecord[];
    const orders = await this.models.Order.find({
      _id: { $in: payments.map((p) => p.orderId) },
    })
      .select('orderNumber')
      .lean();
    const numbers = new Map(orders.map((o) => [String(o._id), o.orderNumber]));
    return payments.map((p) => ({
      id: String(p._id),
      orderId: String(p.orderId),
      orderNumber: numbers.get(String(p.orderId)) ?? '',
      countryCode: p.countryCode,
      method: p.method,
      provider: p.provider,
      currency: p.currency,
      amount: p.amount,
      status: p.status,
      refundedAmount: p.refundedAmount,
      needsReview: p.needsReview,
      ...(p.reviewNote && { reviewNote: p.reviewNote }),
      ...(p.bankReference && { bankReference: p.bankReference }),
      ...(p.proof?.path && { proofPath: p.proof.path }),
      ...(p.failureReason && { failureReason: p.failureReason }),
      ...(p.decisionNote && { decisionNote: p.decisionNote }),
      createdAt: p.createdAt.toISOString(),
      ...(p.paidAt && { paidAt: p.paidAt.toISOString() }),
    }));
  }

  // ---- Refunds ----------------------------------------------------------------------

  /** Asks for part or all of an order's payment to be returned. Someone else approves. */
  async requestRefund(
    principal: Principal,
    orderId: string,
    input: RefundRequest,
  ): Promise<RefundView> {
    const scope = scopeFor(principal, 'payments.refund.request');
    const order = await new ScopedRepository(
      this.models.Order as unknown as Model<object>,
    )
      .findOne(scope, { _id: orderId })
      .lean();
    if (!order) throw new DomainError('NOT_FOUND', 'Order not found.');
    const created = await inTransaction(this.connection, async (session) => {
      const payment = (await this.models.Payment.findOne({
        orderId,
        status: 'succeeded',
      })
        .session(session)
        .lean()) as unknown as PaymentRecord | null;
      if (!payment)
        throw new DomainError(
          'INVALID',
          'Nothing has been paid for this order.',
        );
      const refund = await this.payments.createRefund(session, {
        order: order as unknown as PayableOrder,
        payment,
        amount: input.amount,
        kind: 'staff',
        status: 'requested',
        reason: input.reason,
        requestedByUserId: principal.userId,
      });
      await this.audit.record(
        {
          organizationId: principal.organizationId,
          countryCode: payment.countryCode,
          actorUserId: principal.userId,
          action: 'refund.requested',
          targetType: 'refund',
          targetId: String(refund._id),
          summary: `Refund of ${input.amount} ${payment.currency} requested: ${input.reason}`,
        },
        session,
      );
      return refund;
    });
    return (await this.refundViews([String(created._id)]))[0]!;
  }

  /** A second person approves; the money is then sent back. */
  async approveRefund(
    principal: Principal,
    id: string,
    input: RefundDecision,
  ): Promise<RefundView> {
    const scope = scopeFor(principal, 'payments.refund.approve');
    await inTransaction(this.connection, async (session) => {
      const repo = new ScopedRepository(
        this.models.Refund as unknown as Model<object>,
      );
      const refund = (await repo
        .findOne(scope, { _id: id })
        .session(session)
        .lean()) as unknown as RefundRecord | null;
      if (!refund) throw new DomainError('NOT_FOUND', 'Refund not found.');
      if (String(refund.requestedByUserId) === principal.userId) {
        throw new DomainError(
          'FORBIDDEN',
          'Someone else must approve a refund you asked for.',
        );
      }
      const done = await repo.findOneAndUpdate(
        scope,
        { _id: id, status: 'requested' },
        {
          $set: {
            status: 'approved',
            decidedByUserId: principal.userId,
            decidedAt: this.now(),
          },
        },
        { session, returnDocument: 'after' },
      );
      if (!done)
        throw new DomainError(
          'CONFLICT',
          'This refund has already been decided.',
        );
      await this.payments.syncOrder(session, refund.orderId);
      await this.audit.record(
        {
          organizationId: principal.organizationId,
          countryCode: refund.countryCode,
          actorUserId: principal.userId,
          action: 'refund.approved',
          targetType: 'refund',
          targetId: id,
          summary: `Refund of ${refund.amount} ${refund.currency} approved${input.note ? `: ${input.note}` : ''}`,
        },
        session,
      );
    });
    // The provider is asked outside the transaction. A failure leaves the
    // refund approved, and the next try picks it up.
    await this.payments.processRefund(id).catch(() => undefined);
    return (await this.refundViews([id]))[0]!;
  }

  async rejectRefund(
    principal: Principal,
    id: string,
    input: RefundDecision,
  ): Promise<RefundView> {
    const scope = scopeFor(principal, 'payments.refund.approve');
    await inTransaction(this.connection, async (session) => {
      const repo = new ScopedRepository(
        this.models.Refund as unknown as Model<object>,
      );
      const refund = (await repo.findOneAndUpdate(
        scope,
        { _id: id, status: 'requested' },
        {
          $set: {
            status: 'rejected',
            decidedByUserId: principal.userId,
            decidedAt: this.now(),
          },
        },
        { session, returnDocument: 'before' },
      )) as unknown as RefundRecord | null;
      if (!refund)
        throw new DomainError(
          'CONFLICT',
          'This refund has already been decided.',
        );
      // What was set aside is free again.
      await this.payments.releaseRefund(
        session,
        refund.paymentId,
        refund.amount,
      );
      await this.payments.syncOrder(session, refund.orderId);
      await this.audit.record(
        {
          organizationId: principal.organizationId,
          countryCode: refund.countryCode,
          actorUserId: principal.userId,
          action: 'refund.rejected',
          targetType: 'refund',
          targetId: id,
          summary: `Refund rejected${input.note ? `: ${input.note}` : ''}`,
        },
        session,
      );
    });
    return (await this.refundViews([id]))[0]!;
  }

  async listRefunds(principal: Principal): Promise<RefundList> {
    const scope = scopeFor(principal, 'payments.read');
    const found = (await new ScopedRepository(
      this.models.Refund as unknown as Model<object>,
    )
      .find(scope)
      .sort({ createdAt: -1 })
      .limit(200)
      .lean()) as unknown as RefundRecord[];
    return { refunds: await this.refundViews(found.map((r) => String(r._id))) };
  }

  private async refundViews(ids: string[]): Promise<RefundView[]> {
    const refunds = (await this.models.Refund.find({ _id: { $in: ids } })
      .sort({ createdAt: -1 })
      .lean()) as unknown as RefundRecord[];
    const orders = await this.models.Order.find({
      _id: { $in: refunds.map((r) => r.orderId) },
    })
      .select('orderNumber')
      .lean();
    const people = await this.models.User.find({
      _id: {
        $in: refunds.flatMap(
          (r) =>
            [r.requestedByUserId, r.decidedByUserId].filter(
              Boolean,
            ) as Types.ObjectId[],
        ),
      },
    })
      .select('name')
      .lean();
    const numbers = new Map(orders.map((o) => [String(o._id), o.orderNumber]));
    const names = new Map(people.map((u) => [String(u._id), u.name]));
    return refunds.map((r) => ({
      id: String(r._id),
      orderId: String(r.orderId),
      orderNumber: numbers.get(String(r.orderId)) ?? '',
      countryCode: r.countryCode,
      currency: r.currency,
      amount: r.amount,
      kind: r.kind,
      status: r.status,
      reason: r.reason,
      ...(r.requestedByUserId &&
        names.get(String(r.requestedByUserId)) && {
          requestedByName: names.get(String(r.requestedByUserId))!,
        }),
      ...(r.decidedByUserId &&
        names.get(String(r.decidedByUserId)) && {
          decidedByName: names.get(String(r.decidedByUserId))!,
        }),
      ...(r.failureReason && { failureReason: r.failureReason }),
      createdAt: r.createdAt.toISOString(),
    }));
  }

  // ---- Daily reconciliation ----------------------------------------------------------

  async listReconciliation(principal: Principal): Promise<ReconciliationList> {
    const scope = scopeFor(principal, 'payments.reconcile');
    const reports = await new ScopedRepository(
      this.models.ReconciliationReport as unknown as Model<object>,
    )
      .find(scope)
      .sort({ date: -1, createdAt: -1 })
      .limit(60)
      .lean();
    return {
      reports: (reports as unknown as StoredReport[]).map(toReportView),
    };
  }

  async runReconciliation(
    principal: Principal,
    input: ReconciliationRun,
  ): Promise<ReconciliationReportView> {
    const scope = scopeFor(principal, 'payments.reconcile');
    if (!scope.countries.includes(input.countryCode)) {
      throw new DomainError('FORBIDDEN', 'You are not allowed to do this.');
    }
    return this.reconcile(input.countryCode, input.date);
  }

  /** Reconciles every country that has a card provider and no report for yesterday. */
  async reconcileYesterday(): Promise<number> {
    let made = 0;
    for (const country of ['LK', 'QA'] as const) {
      const provider = this.payments.providers.forCountry(country);
      if (!provider) continue;
      const market = await this.models.Market.findOne({
        countryCode: country,
      }).lean();
      if (!market) continue;
      const day = addDays(localDate(this.now(), market.timeZone), -1);
      if (
        await this.models.ReconciliationReport.exists({
          countryCode: country,
          provider: provider.name,
          date: day,
        })
      ) {
        continue;
      }
      await this.reconcile(country, day);
      made += 1;
    }
    return made;
  }

  /** Compares one local day of a provider's records with ours and keeps the result. */
  async reconcile(
    country: CountryCode,
    date?: string,
  ): Promise<ReconciliationReportView> {
    const provider = this.payments.providers.forCountry(country);
    const market = await this.models.Market.findOne({
      countryCode: country,
    }).lean();
    if (!provider || !market) {
      throw new DomainError(
        'INVALID',
        'There is no card provider to compare with here.',
      );
    }
    const day = date ?? addDays(localDate(this.now(), market.timeZone), -1);
    const from = localToUtc(day, '00:00', market.timeZone);
    const to = localToUtc(addDays(day, 1), '00:00', market.timeZone);

    const ours = (await this.models.Payment.find({
      provider: provider.name,
      countryCode: country,
      method: 'card',
      providerRef: { $type: 'string' },
      createdAt: { $gte: from, $lt: to },
    }).lean()) as unknown as PaymentRecord[];
    const theirs = await provider.listTransactions({
      countryCode: country,
      from,
      to,
    });
    const theirsByRef = new Map(theirs.map((t) => [t.providerRef, t]));
    const refunds = (await this.models.Refund.find({
      paymentId: { $in: ours.map((p) => p._id) },
      status: 'processed',
    }).lean()) as unknown as RefundRecord[];

    const mismatches: StoredReport['mismatches'] = [];
    for (const payment of ours) {
      const remote = theirsByRef.get(payment.providerRef!);
      const id = String(payment._id);
      if (!remote) {
        mismatches.push({
          kind: 'missing_at_provider',
          providerRef: payment.providerRef!,
          paymentId: id,
          detail: 'The provider has no record of this payment.',
        });
        continue;
      }
      if (
        remote.amount !== payment.amount ||
        remote.currency !== payment.currency
      ) {
        mismatches.push({
          kind: 'amount',
          providerRef: remote.providerRef,
          paymentId: id,
          detail: `We expected ${payment.amount} ${payment.currency}; the provider has ${remote.amount} ${remote.currency}.`,
        });
      }
      const weHave = payment.status === 'succeeded';
      if (weHave !== (remote.status === 'succeeded')) {
        mismatches.push({
          kind: 'status',
          providerRef: remote.providerRef,
          paymentId: id,
          detail: `We show it as ${payment.status}; the provider shows ${remote.status}.`,
        });
      }
      const refunded = refunds
        .filter((r) => String(r.paymentId) === id)
        .reduce((sum, r) => sum + r.amount, 0);
      if (refunded !== remote.refunded) {
        mismatches.push({
          kind: 'refunds',
          providerRef: remote.providerRef,
          paymentId: id,
          detail: `We refunded ${refunded}; the provider refunded ${remote.refunded}.`,
        });
      }
    }
    const known = new Set(ours.map((p) => p.providerRef));
    for (const remote of theirs) {
      if (!known.has(remote.providerRef)) {
        mismatches.push({
          kind: 'missing_here',
          providerRef: remote.providerRef,
          detail: 'The provider has a payment we do not have.',
        });
      }
    }

    const report = await this.models.ReconciliationReport.findOneAndUpdate(
      { countryCode: country, provider: provider.name, date: day },
      {
        $set: { checked: ours.length, mismatches },
        $setOnInsert: { organizationId: market.organizationId },
      },
      { upsert: true, returnDocument: 'after' },
    ).lean();
    if (mismatches.length > 0) {
      await this.audit.record({
        organizationId: String(market.organizationId),
        countryCode: country,
        action: 'reconciliation.mismatch',
        targetType: 'reconciliation',
        targetId: String(report!._id),
        summary: `${day}: ${mismatches.length} difference(s) between ${provider.name} and our records`,
      });
    }
    return toReportView(report as unknown as StoredReport);
  }

  // ---- The stand-in provider's page (development only) -----------------------------------

  private mock(): MockProvider {
    if (!this.payments.settings.allowTestPayments) {
      throw new DomainError('NOT_FOUND', 'Not found.');
    }
    const provider = this.payments.providers.byName('mock');
    if (!(provider instanceof MockProvider)) {
      throw new DomainError('NOT_FOUND', 'Not found.');
    }
    return provider;
  }

  async mockPage(ref: string): Promise<MockPayment> {
    const found = await this.mock().getPayment(ref);
    if (!found) throw new DomainError('NOT_FOUND', 'Payment not found.');
    const payment = await this.models.Payment.findOne({
      provider: 'mock',
      providerRef: ref,
    }).lean();
    const order = payment
      ? await this.models.Order.findById(payment.orderId)
          .select('orderNumber')
          .lean()
      : null;
    return {
      providerRef: ref,
      ...(order && { orderNumber: order.orderNumber }),
      amount: found.amount,
      currency: found.currency,
      status: found.status === 'pending' ? 'created' : found.status,
      ...(payment && {
        returnUrl: `${this.payments.settings.webUrl}/order-success/${String(payment.orderId)}`,
      }),
    };
  }

  /** What the hosted page's buttons do: the stand-in decides, then reports by webhook. */
  async completeMock(
    ref: string,
    outcome: 'success' | 'failure',
  ): Promise<MockPayment> {
    const report = await this.mock().complete(ref, outcome);
    if (report)
      await this.handleWebhook('mock', report.rawBody, report.headers);
    return this.mockPage(ref);
  }
}

interface StoredReport {
  _id: Types.ObjectId;
  countryCode: CountryCode;
  provider: string;
  date: string;
  checked: number;
  mismatches: {
    kind:
      'missing_at_provider' | 'missing_here' | 'amount' | 'status' | 'refunds';
    providerRef?: string;
    paymentId?: string;
    detail: string;
  }[];
  createdAt: Date;
}

const toReportView = (r: StoredReport): ReconciliationReportView => ({
  id: String(r._id),
  countryCode: r.countryCode,
  provider: r.provider,
  date: r.date,
  checked: r.checked,
  mismatches: r.mismatches.map((m) => ({
    kind: m.kind,
    ...(m.providerRef && { providerRef: m.providerRef }),
    ...(m.paymentId && { paymentId: m.paymentId }),
    detail: m.detail,
  })),
  createdAt: r.createdAt.toISOString(),
});

/** The scheduled work of payments, for the worker. */
export class PaymentJobs {
  constructor(private readonly flow: PaymentFlow) {}

  /** Orders not paid in time, and refunds that could not be sent. */
  async everyMinute() {
    return {
      unpaid: await this.flow.expireUnpaid(),
      refunds: await this.flow.retryRefunds(),
    };
  }

  /** The comparison with the provider, once a day per country. */
  async hourly() {
    return { reconciled: await this.flow.reconcileYesterday() };
  }
}
