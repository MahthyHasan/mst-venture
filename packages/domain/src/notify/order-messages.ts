import type { Models } from '@mst/db';
import {
  makeTrackingToken,
  TRACKING_LINK_HOURS,
} from '../delivery/tracking.js';
import type { OutboxEventRecord } from '../inventory/outbox.service.js';

/** Sends email and SMS. A real provider implements this (P5-15, needs accounts). */
export interface MessageSender {
  sendEmail(to: string, subject: string, body: string): Promise<void>;
  sendSms(to: string, body: string): Promise<void>;
}

/** Keeps what it was asked to send, for tests. Nothing leaves the process. */
export class MemoryMessageSender implements MessageSender {
  readonly emails: { to: string; subject: string; body: string }[] = [];
  readonly texts: { to: string; body: string }[] = [];
  /** Set to make every send fail, to play a provider outage. */
  failing = false;

  sendEmail(to: string, subject: string, body: string): Promise<void> {
    if (this.failing) return Promise.reject(new Error('The provider is down.'));
    this.emails.push({ to, subject, body });
    return Promise.resolve();
  }

  sendSms(to: string, body: string): Promise<void> {
    if (this.failing) return Promise.reject(new Error('The provider is down.'));
    this.texts.push({ to, body });
    return Promise.resolve();
  }
}

type Locale = 'en' | 'ar';
interface Text {
  subject: string;
  body: string;
}

/**
 * The wording of each message in each language. NOTE: the Arabic has not been
 * reviewed by a native speaker (B-07). Text never includes delivery codes,
 * card details or bank account numbers.
 */
export const TEMPLATES: Record<string, Record<Locale, Text>> = {
  order_received: {
    en: {
      subject: 'We have your order {orderNumber}',
      body: 'Hello {name}, your order {orderNumber} ({total}) is confirmed. We will tell you when it is on its way.',
    },
    ar: {
      subject: 'استلمنا طلبك {orderNumber}',
      body: 'مرحباً {name}، تم تأكيد طلبك {orderNumber} ({total}). سنخبرك عندما يكون في الطريق.',
    },
  },
  payment_pending: {
    en: {
      subject: 'Order {orderNumber} is waiting for payment',
      body: 'Hello {name}, order {orderNumber} ({total}) will be kept for you until it is paid. Open your orders to pay.',
    },
    ar: {
      subject: 'الطلب {orderNumber} بانتظار الدفع',
      body: 'مرحباً {name}، سنحتفظ بالطلب {orderNumber} ({total}) لك حتى يتم الدفع. افتح طلباتك للدفع.',
    },
  },
  payment_received: {
    en: {
      subject: 'Payment received for {orderNumber}',
      body: 'Hello {name}, we received your payment and order {orderNumber} is confirmed.',
    },
    ar: {
      subject: 'تم استلام الدفع للطلب {orderNumber}',
      body: 'مرحباً {name}، استلمنا دفعتك وتم تأكيد الطلب {orderNumber}.',
    },
  },
  payment_failed: {
    en: {
      subject: 'Payment for {orderNumber} did not go through',
      body: 'Hello {name}, the payment for order {orderNumber} was not completed. You can try again from your orders.',
    },
    ar: {
      subject: 'لم تكتمل عملية الدفع للطلب {orderNumber}',
      body: 'مرحباً {name}، لم تكتمل عملية الدفع للطلب {orderNumber}. يمكنك المحاولة مرة أخرى من طلباتك.',
    },
  },
  out_for_delivery: {
    en: {
      subject: 'Order {orderNumber} is on its way',
      body: 'Hello {name}, order {orderNumber} is out for delivery. Keep your delivery code ready.{link}',
    },
    ar: {
      subject: 'الطلب {orderNumber} في الطريق إليك',
      body: 'مرحباً {name}، الطلب {orderNumber} خرج للتوصيل. جهّز رمز التسليم.{link}',
    },
  },
  delivered: {
    en: {
      subject: 'Order {orderNumber} was delivered',
      body: 'Hello {name}, order {orderNumber} has been delivered. Thank you for shopping with us.',
    },
    ar: {
      subject: 'تم توصيل الطلب {orderNumber}',
      body: 'مرحباً {name}، تم توصيل الطلب {orderNumber}. شكراً لتسوقك معنا.',
    },
  },
  delivery_failed: {
    en: {
      subject: 'We could not deliver {orderNumber}',
      body: 'Hello {name}, we could not deliver order {orderNumber}. We will try again.',
    },
    ar: {
      subject: 'تعذّر توصيل الطلب {orderNumber}',
      body: 'مرحباً {name}، تعذّر توصيل الطلب {orderNumber}. سنحاول مرة أخرى.',
    },
  },
  delivery_returned: {
    en: {
      subject: 'Order {orderNumber} could not be delivered',
      body: 'Hello {name}, we could not deliver order {orderNumber} and it is back with us. If you paid, the money will be returned to you.',
    },
    ar: {
      subject: 'تعذّر توصيل الطلب {orderNumber}',
      body: 'مرحباً {name}، تعذّر توصيل الطلب {orderNumber} وعاد إلينا. إذا كنت قد دفعت فسيُعاد المبلغ إليك.',
    },
  },
  order_cancelled: {
    en: {
      subject: 'Order {orderNumber} was cancelled',
      body: 'Hello {name}, order {orderNumber} was cancelled. If you paid, the money is returned to you.',
    },
    ar: {
      subject: 'تم إلغاء الطلب {orderNumber}',
      body: 'مرحباً {name}، تم إلغاء الطلب {orderNumber}. إذا كنت قد دفعت فسيُعاد المبلغ إليك.',
    },
  },
  substitution_proposed: {
    en: {
      subject: 'A replacement for an item in {orderNumber}',
      body: 'Hello {name}, we could not find an item in order {orderNumber}. Open your orders to accept or turn down our replacement. If you do not answer in time, we leave the item out and refund it.',
    },
    ar: {
      subject: 'بديل لأحد المنتجات في الطلب {orderNumber}',
      body: 'مرحباً {name}، لم نجد أحد المنتجات في الطلب {orderNumber}. افتح طلباتك لقبول البديل أو رفضه. إذا لم تجب في الوقت المحدد فسنستبعد المنتج ونعيد ثمنه.',
    },
  },
  order_adjusted: {
    en: {
      subject: 'Your order {orderNumber} changed',
      body: 'Hello {name}, some items in order {orderNumber} were not available or weighed differently. Your total is now {total}. Any amount you paid beyond it is refunded.',
    },
    ar: {
      subject: 'تغيّر طلبك {orderNumber}',
      body: 'مرحباً {name}، بعض المنتجات في الطلب {orderNumber} لم تكن متوفرة أو اختلف وزنها. إجمالي طلبك الآن {total}. وسيُعاد إليك أي مبلغ دفعته زيادة عنه.',
    },
  },
  refund_processed: {
    en: {
      subject: 'Refund for {orderNumber}',
      body: 'Hello {name}, we have sent a refund of {amount} for order {orderNumber}.',
    },
    ar: {
      subject: 'استرداد مبلغ الطلب {orderNumber}',
      body: 'مرحباً {name}، أرسلنا استرداداً بمبلغ {amount} للطلب {orderNumber}.',
    },
  },
};

const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '');

const money = (minor: number, currency: string) =>
  `${currency} ${(minor / 100).toFixed(2)}`;

type NotifyModels = Pick<
  Models,
  'Order' | 'User' | 'Refund' | 'NotificationLog'
>;

/** The template an event calls for, if any. */
export function templateFor(type: string, payload: Record<string, unknown>) {
  if (type === 'order.placed') {
    return payload.status === 'pending_payment'
      ? 'payment_pending'
      : 'order_received';
  }
  if (type === 'order.status_changed') {
    switch (payload.status) {
      case 'confirmed':
        return 'payment_received';
      case 'out_for_delivery':
        return 'out_for_delivery';
      case 'delivered':
        return 'delivered';
      case 'delivery_failed':
        return 'delivery_failed';
      case 'returned':
        return 'delivery_returned';
      case 'cancelled':
        return 'order_cancelled';
      default:
        return undefined;
    }
  }
  if (type === 'payment.failed') return 'payment_failed';
  if (type === 'substitution.proposed') return 'substitution_proposed';
  if (type === 'order.adjusted') return 'order_adjusted';
  if (type === 'refund.processed') return 'refund_processed';
  return undefined;
}

/**
 * Turns events from the outbox into messages. It runs in the worker, so a
 * provider outage never slows an order: the event is tried again later, and a
 * message that was already sent is not sent twice.
 */
export class OrderNotifications {
  constructor(
    private readonly models: NotifyModels,
    private readonly sender: MessageSender,
    /** With these, the message that an order is on its way carries a tracking link. */
    private readonly tracking?: {
      secret: string;
      webUrl: string;
      now?: () => Date;
    },
  ) {}

  /** The kinds of event this handles. */
  static readonly EVENTS = [
    'order.placed',
    'order.status_changed',
    'payment.failed',
    'refund.processed',
    'substitution.proposed',
    'order.adjusted',
  ] as const;

  async handle(
    type: string,
    event: Pick<OutboxEventRecord, 'id' | 'payload'>,
  ): Promise<void> {
    const template = templateFor(type, event.payload);
    if (!template) return;
    const order = await this.models.Order.findById(
      String(event.payload.orderId),
    ).lean();
    if (!order) return;
    const user = await this.models.User.findById(order.buyerUserId)
      .select('name email phone')
      .lean();
    if (!user) return;

    const locale: Locale = order.locale === 'ar' ? 'ar' : 'en';
    let amount = money(order.totals!.grandTotal, order.currency);
    if (type === 'refund.processed') {
      const refund = await this.models.Refund.findById(
        String(event.payload.refundId),
      ).lean();
      if (refund) amount = money(refund.amount, refund.currency);
    }
    let link = '';
    if (template === 'out_for_delivery' && this.tracking) {
      const expires = new Date(
        (this.tracking.now?.() ?? new Date()).getTime() +
          TRACKING_LINK_HOURS * 3600_000,
      );
      const url = `${this.tracking.webUrl.replace(/\/+$/, '')}/track/${makeTrackingToken(
        this.tracking.secret,
        String(order._id),
        expires,
      )}`;
      link = locale === 'ar' ? ` تابعه هنا: ${url}` : ` Follow it here: ${url}`;
    }
    const values = {
      link,
      name: user.name,
      orderNumber: order.orderNumber,
      total: money(order.totals!.grandTotal, order.currency),
      amount,
    };
    const text = TEMPLATES[template]![locale];
    const subject = fill(text.subject, values);
    const body = fill(text.body, values);

    const failures: unknown[] = [];
    const channels: ['email' | 'sms', string | null | undefined][] = [
      ['email', user.email],
      ['sms', user.phone],
    ];
    for (const [channel, address] of channels) {
      if (!address) continue;
      const key = `${event.id}:${channel}`;
      if (await this.models.NotificationLog.exists({ key })) continue;
      try {
        if (channel === 'email')
          await this.sender.sendEmail(address, subject, body);
        else await this.sender.sendSms(address, body);
        await this.models.NotificationLog.create({
          key,
          userId: user._id,
          orderId: order._id,
          template,
          channel,
          locale,
          status: 'sent',
        }).catch((error: { code?: number }) => {
          // Two workers sent it at once: the record already exists.
          if (error.code !== 11000) throw error;
        });
      } catch (error) {
        failures.push(error);
      }
    }
    // One channel failing does not stop the other, but the event is retried.
    if (failures.length > 0) {
      throw new Error('A message could not be sent.');
    }
  }
}
