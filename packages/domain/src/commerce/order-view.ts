import type { CountryCode, Order, OrderStatus } from '@mst/contracts';
import type { Models } from '@mst/db';

export type OrderDocument = NonNullable<
  Awaited<ReturnType<Models['Order']['findOne']>>
>;

/** What staff and drivers are shown of an order (never the delivery code). */
export function toOrder(record: OrderDocument): Order {
  const o = record.toObject();
  return {
    id: record._id.toString(),
    orderNumber: o.orderNumber,
    countryCode: o.countryCode as CountryCode,
    currency: o.currency as Order['currency'],
    timeZone: o.timeZone,
    status: o.status as OrderStatus,
    paymentMethod: o.paymentMethod as Order['paymentMethod'],
    paymentStatus: o.paymentStatus as Order['paymentStatus'],
    refundStatus: (o.refundStatus ?? 'none') as Order['refundStatus'],
    refundedAmount: o.refundedAmount ?? 0,
    ...(o.deliverySlot?.date && {
      slot: {
        date: o.deliverySlot.date,
        label: o.deliverySlot.label ?? '',
        start: o.deliverySlot.start ?? '',
        end: o.deliverySlot.end ?? '',
        startsAt: o.deliverySlot.startsAt!.toISOString(),
      },
    }),
    recipient: {
      name: o.recipient!.name,
      phone: o.recipient!.phone,
      instructions: o.recipient!.instructions ?? undefined,
    },
    address: { line: o.address!.line, areaName: o.address!.areaName },
    lines: o.lines.map((line) => ({
      productId: line.productId.toString(),
      sku: line.sku,
      name: line.name,
      unit: line.unit,
      unitPrice: line.unitPrice,
      quantity: line.quantity,
      lineTotal: line.lineTotal,
      tax: line.tax ?? 0,
    })),
    totals: {
      subtotal: o.totals!.subtotal,
      deliveryFee: o.totals!.deliveryFee,
      discount: o.totals!.discount ?? 0,
      tax: o.totals!.tax ?? 0,
      grandTotal: o.totals!.grandTotal,
    },
    couponCode: o.couponCode ?? undefined,
    history: o.history.map((event) => ({
      status: event.status as OrderStatus,
      at: event.at.toISOString(),
      note: event.note ?? undefined,
    })),
    driver: o.driverUserId
      ? { id: o.driverUserId.toString(), name: o.driverName ?? '' }
      : undefined,
    ...(o.delivery &&
      (o.driverUserId || o.delivery.failedAttempts || o.cash?.status) && {
        delivery: {
          ...(o.delivery.stage && { stage: o.delivery.stage }),
          failedAttempts: o.delivery.failedAttempts ?? 0,
          ...(o.delivery.failure?.code && {
            failure: {
              code: o.delivery.failure.code,
              ...(o.delivery.failure.note && { note: o.delivery.failure.note }),
              at: o.delivery.failure.at!.toISOString(),
            },
          }),
          ...(o.delivery.fallback?.status && {
            fallback: {
              status: o.delivery.fallback.status,
              reason: o.delivery.fallback.reason ?? '',
              ...(o.delivery.fallback.note && {
                note: o.delivery.fallback.note,
              }),
            },
          }),
          ...(o.delivery.returnInspection?.status && {
            returnStatus: o.delivery.returnInspection.status,
          }),
          ...(o.cash?.status && { cashStatus: o.cash.status }),
        },
      }),
    createdAt: o.createdAt.toISOString(),
  };
}
