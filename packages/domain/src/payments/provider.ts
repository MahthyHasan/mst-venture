import { createHmac, timingSafeEqual } from 'node:crypto';
import type { CountryCode, CurrencyCode } from '@mst/contracts';
import type { Models } from '@mst/db';
import { DomainError } from '../errors.js';

/** What a provider says about a payment. */
export type ProviderStatus = 'pending' | 'succeeded' | 'failed';

export interface ProviderEvent {
  /** Unique per provider. A repeat of the same event does nothing. */
  eventId: string;
  type: 'payment.succeeded' | 'payment.failed' | 'other';
  providerRef: string;
  amount: number;
  currency: CurrencyCode;
}

export interface ProviderTransaction {
  providerRef: string;
  amount: number;
  currency: CurrencyCode;
  status: ProviderStatus;
  /** Total the provider has refunded. */
  refunded: number;
}

/**
 * What every card payment provider must do, so one provider can replace
 * another without touching orders. Amounts are minor units; the provider
 * returns them as sent, never as a decimal number.
 */
export interface PaymentProvider {
  readonly name: string;

  /**
   * Starts a payment and returns where the buyer enters card details (a page
   * the provider hosts, so card numbers never reach us). Calling it again with
   * the same key returns the same payment.
   */
  createPayment(input: {
    idempotencyKey: string;
    countryCode: CountryCode;
    amount: number;
    currency: CurrencyCode;
    /** Shown to the buyer and kept by the provider, such as the order number. */
    reference: string;
    returnUrl: string;
  }): Promise<{ providerRef: string; checkoutUrl: string }>;

  /** The provider's own record of a payment, or nothing if it has none. */
  getPayment(providerRef: string): Promise<ProviderTransaction | undefined>;

  /** Gives money back. The same key never refunds twice. */
  refund(input: {
    providerRef: string;
    amount: number;
    currency: CurrencyCode;
    idempotencyKey: string;
  }): Promise<{ refundRef: string }>;

  /**
   * Checks that a report really comes from the provider and reads it. Throws
   * `DomainError('UNAUTHENTICATED')` when the signature is wrong. The body
   * must be the exact bytes received, not a re-written copy.
   */
  verifyWebhook(
    rawBody: string,
    headers: Record<string, string | undefined>,
  ): ProviderEvent;

  /** Every payment made in a period, for the daily comparison. */
  listTransactions(input: {
    countryCode: CountryCode;
    from: Date;
    to: Date;
  }): Promise<ProviderTransaction[]>;
}

/** The provider to use in each country. Absent means cards are not offered. */
export class ProviderRegistry {
  constructor(
    private readonly byCountry: Partial<Record<CountryCode, PaymentProvider>>,
  ) {}

  forCountry(country: CountryCode): PaymentProvider | undefined {
    return this.byCountry[country];
  }

  byName(name: string): PaymentProvider | undefined {
    return Object.values(this.byCountry).find((p) => p?.name === name);
  }

  get all(): PaymentProvider[] {
    return [...new Set(Object.values(this.byCountry))].filter(
      (p): p is PaymentProvider => Boolean(p),
    );
  }
}

// ---- The stand-in provider ---------------------------------------------------

type MockModels = Pick<Models, 'MockTransaction'>;

const MOCK_SIGNATURE_HEADER = 'x-mock-signature';

/** Signs a report the way the stand-in provider does. */
export const signMockBody = (secret: string, rawBody: string) =>
  `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;

export const MOCK_SIGNATURE = MOCK_SIGNATURE_HEADER;

/**
 * A provider that keeps its books in the database and reports with signed
 * webhooks, like a real one. It is for development, tests and demonstrations;
 * it must never be used in production.
 */
export class MockProvider implements PaymentProvider {
  readonly name = 'mock';

  constructor(
    private readonly models: MockModels,
    private readonly options: { webhookSecret: string; webUrl: string },
  ) {}

  async createPayment(input: Parameters<PaymentProvider['createPayment']>[0]) {
    const providerRef = `mock_${input.idempotencyKey}`;
    try {
      await this.models.MockTransaction.create({
        providerRef,
        countryCode: input.countryCode,
        currency: input.currency,
        amount: input.amount,
        status: 'created',
        returnUrl: input.returnUrl,
        reference: input.reference,
      });
    } catch (error) {
      // The same key again is the same payment.
      if ((error as { code?: unknown }).code !== 11000) throw error;
    }
    return {
      providerRef,
      checkoutUrl: `${this.options.webUrl}/pay/mock/${providerRef}`,
    };
  }

  async getPayment(providerRef: string) {
    const found = await this.models.MockTransaction.findOne({
      providerRef,
    }).lean();
    return found ? this.toTransaction(found) : undefined;
  }

  async refund(input: Parameters<PaymentProvider['refund']>[0]) {
    const found = await this.models.MockTransaction.findOne({
      providerRef: input.providerRef,
    }).lean();
    const earlier = found?.refunds.find((r) => r.key === input.idempotencyKey);
    if (earlier) return { refundRef: earlier.ref! };
    const refundRef = `mock_refund_${input.idempotencyKey}`;
    const done = await this.models.MockTransaction.updateOne(
      {
        providerRef: input.providerRef,
        status: 'succeeded',
        // The provider itself never refunds more than it took.
        $expr: {
          $lte: [{ $add: ['$refunded', input.amount] }, '$amount'],
        },
        'refunds.key': { $ne: input.idempotencyKey },
      },
      {
        $inc: { refunded: input.amount },
        $push: {
          refunds: {
            ref: refundRef,
            key: input.idempotencyKey,
            amount: input.amount,
          },
        },
      },
    );
    if (done.modifiedCount !== 1) {
      throw new Error('The provider refused the refund.');
    }
    return { refundRef };
  }

  verifyWebhook(
    rawBody: string,
    headers: Record<string, string | undefined>,
  ): ProviderEvent {
    const given = headers[MOCK_SIGNATURE_HEADER] ?? '';
    const expected = signMockBody(this.options.webhookSecret, rawBody);
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new DomainError('UNAUTHENTICATED', 'The signature is not valid.');
    }
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      throw new DomainError('INVALID', 'The report is not readable.');
    }
    const { id, type, ref, amount, currency } = body;
    if (
      typeof id !== 'string' ||
      typeof type !== 'string' ||
      typeof ref !== 'string' ||
      typeof amount !== 'number' ||
      !Number.isSafeInteger(amount) ||
      (currency !== 'LKR' && currency !== 'QAR')
    ) {
      throw new DomainError('INVALID', 'The report is not complete.');
    }
    return {
      eventId: id,
      type:
        type === 'payment.succeeded' || type === 'payment.failed'
          ? type
          : 'other',
      providerRef: ref,
      amount,
      currency,
    };
  }

  async listTransactions(input: {
    countryCode: CountryCode;
    from: Date;
    to: Date;
  }) {
    const found = await this.models.MockTransaction.find({
      countryCode: input.countryCode,
      createdAt: { $gte: input.from, $lt: input.to },
    }).lean();
    return found.map((t) => this.toTransaction(t));
  }

  // ---- Only the stand-in has these: they play the provider's side ----------

  /**
   * Decides how a payment ends, as the hosted page would, and gives back the
   * signed report the provider would send. The caller delivers it to the
   * webhook like any other.
   */
  async complete(
    providerRef: string,
    outcome: 'success' | 'failure',
  ): Promise<{ rawBody: string; headers: Record<string, string> } | undefined> {
    const status = outcome === 'success' ? 'succeeded' : 'failed';
    const found = await this.models.MockTransaction.findOneAndUpdate(
      { providerRef, status: 'created' },
      { $set: { status } },
      { returnDocument: 'after' },
    ).lean();
    if (!found) return undefined;
    return this.report(found, `evt_${providerRef}_${status}`);
  }

  /** A signed report for a payment, with a chosen event ID (to play repeats). */
  report(
    transaction: { providerRef: string; amount: number; currency: string },
    eventId: string,
    overrides: Partial<{ amount: number; currency: string; type: string }> = {},
  ) {
    const status = overrides.type ?? undefined;
    const rawBody = JSON.stringify({
      id: eventId,
      type:
        status ??
        (eventId.endsWith('failed') ? 'payment.failed' : 'payment.succeeded'),
      ref: transaction.providerRef,
      amount: overrides.amount ?? transaction.amount,
      currency: overrides.currency ?? transaction.currency,
    });
    return {
      rawBody,
      headers: {
        [MOCK_SIGNATURE_HEADER]: signMockBody(
          this.options.webhookSecret,
          rawBody,
        ),
      },
    };
  }

  private toTransaction(t: {
    providerRef: string;
    amount: number;
    currency: string;
    status: string;
    refunded?: number | null;
  }): ProviderTransaction {
    return {
      providerRef: t.providerRef,
      amount: t.amount,
      currency: t.currency as CurrencyCode,
      status:
        t.status === 'succeeded'
          ? 'succeeded'
          : t.status === 'failed'
            ? 'failed'
            : 'pending',
      refunded: t.refunded ?? 0,
    };
  }
}

/**
 * Builds the registry from the settings. `mock` is the development stand-in;
 * `none` means no card payment in that country.
 */
export function createProviderRegistry(
  models: MockModels,
  choice: Partial<Record<CountryCode, 'none' | 'mock'>>,
  options: { webhookSecret: string; webUrl: string },
): ProviderRegistry {
  const mock = new MockProvider(models, options);
  return new ProviderRegistry({
    ...(choice.LK === 'mock' && { LK: mock }),
    ...(choice.QA === 'mock' && { QA: mock }),
  });
}
