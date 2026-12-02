import type { Models } from '@mst/db';
import type { OutboxEventRecord } from '../inventory/outbox.service.js';
import type { MessageSender } from '../notify/order-messages.js';
import type { PushSender } from './webpush.js';

type AlertModels = Pick<
  Models,
  'Order' | 'DriverProfile' | 'PushSubscription' | 'NotificationLog'
>;

/**
 * Tells a driver's phone that a delivery was given to them. The alert goes to
 * the phone's browser when it can; if the driver has no phone subscribed, or
 * the push does not arrive, the same news goes by SMS. Each assignment is
 * announced once, however many times the event is tried.
 */
export class DriverAlerts {
  static readonly EVENTS = ['delivery.assigned'] as const;

  constructor(
    private readonly models: AlertModels,
    private readonly push: PushSender,
    private readonly sender: MessageSender,
  ) {}

  async handle(
    event: Pick<OutboxEventRecord, 'id' | 'payload'>,
  ): Promise<void> {
    const key = `${event.id}:driver`;
    if (await this.models.NotificationLog.exists({ key })) return;
    const order = await this.models.Order.findById(
      String(event.payload.orderId),
    ).lean();
    // The job may have moved on or to someone else since: nothing to say.
    if (
      !order ||
      order.status !== 'ready_for_dispatch' ||
      String(order.driverUserId ?? '') !== String(event.payload.driverUserId)
    ) {
      return;
    }
    const message = {
      title: 'New delivery',
      body: `${order.orderNumber} · ${order.address?.areaName ?? ''}`,
      url: '/',
    };

    let delivered = false;
    if (this.push.available) {
      const subscriptions = await this.models.PushSubscription.find({
        userId: order.driverUserId,
      }).lean();
      for (const subscription of subscriptions) {
        const result = await this.push.send(subscription, message);
        if (result === 'sent') delivered = true;
        // The phone has unsubscribed: forget it.
        if (result === 'gone') {
          await this.models.PushSubscription.deleteOne({
            _id: subscription._id,
          });
        }
      }
    }

    let channel: 'push' | 'sms' = 'push';
    let status: 'sent' | 'skipped' = 'sent';
    if (!delivered) {
      channel = 'sms';
      const profile = await this.models.DriverProfile.findOne({
        userId: order.driverUserId,
        countryCode: order.countryCode,
      }).lean();
      if (profile?.phone) {
        // A failing provider throws, so the event is tried again later.
        await this.sender.sendSms(
          profile.phone,
          `MST Venture: new delivery ${message.body}. Open the driver app.`,
        );
      } else {
        status = 'skipped';
      }
    }
    await this.models.NotificationLog.create({
      key,
      userId: order.driverUserId,
      orderId: order._id,
      template: 'driver_assigned',
      channel,
      locale: 'en',
      status,
    }).catch((error: { code?: number }) => {
      if (error.code !== 11000) throw error;
    });
  }
}
