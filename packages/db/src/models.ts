import { CURRENCY_CODES } from '@mst/contracts';
import { Schema, type Connection } from 'mongoose';
import {
  addressSchema,
  contactMessageSchema,
  passwordResetSchema,
} from './account-models.js';
import { auditLogSchema } from './audit-model.js';
import { slotBookingSchema, zoneSchema } from './geo-models.js';
import {
  goodsReceiptSchema,
  outboxEventSchema,
  purchaseOrderSchema,
  stockAdjustmentSchema,
  stockAlertSchema,
  stockBatchSchema,
  stockHoldSchema,
  stockTransferSchema,
  supplierSchema,
} from './inventory-models.js';
import {
  cartSchema,
  couponSchema,
  couponUsageSchema,
} from './storefront-models.js';
import {
  idempotencyKeySchema,
  mockTransactionSchema,
  notificationLogSchema,
  paymentEventSchema,
  paymentSchema,
  reconciliationReportSchema,
  refundSchema,
} from './payment-models.js';
import { pickListSchema } from './fulfilment-models.js';
import {
  cashHandoverSchema,
  driverActionSchema,
  driverLocationSchema,
  driverProfileSchema,
  pushSubscriptionSchema,
  shiftSchema,
  vehicleSchema,
} from './delivery-models.js';
import {
  brandSchema,
  categorySchema,
  priceChangeSchema,
  taxCategorySchema,
  taxRateSchema,
} from './catalog-models.js';
import {
  counterSchema,
  deliveryAreaSchema,
  marketProductSchema,
  orderSchema,
  productSchema,
  stockMovementSchema,
} from './commerce-models.js';
import {
  invitationSchema,
  sessionSchema,
  userSchema,
  verificationCodeSchema,
} from './identity-models.js';
import { baseSchemaOptions, tenantFields } from './schema.js';

export const organizationSchema = new Schema(
  {
    slug: { type: String, required: true, immutable: true },
    name: { type: String, required: true },
  },
  baseSchemaOptions,
);

export const marketSchema = new Schema(
  {
    ...tenantFields,
    name: { type: String, required: true },
    currency: { type: String, enum: CURRENCY_CODES, required: true },
    currencyExponent: { type: Number, required: true, min: 0, max: 4 },
    timeZone: { type: String, required: true },
    isEnabled: { type: Boolean, required: true, default: false },
    /** How buyers in this market may pay. Card needs a payment provider. */
    payment: {
      codEnabled: { type: Boolean, default: true },
      /** Largest order total (minor units) that may be paid in cash. */
      codMaxTotal: { type: Number, min: 1 },
      bankTransferEnabled: { type: Boolean, default: false },
      /** Account details shown to buyers who pay by bank transfer. */
      bankDetails: { type: String },
    },
  },
  baseSchemaOptions,
);

const locationFields = {
  ...tenantFields,
  /** Short and unique within the country. */
  code: { type: String, required: true, immutable: true },
  name: { type: String, required: true },
  address: { type: String },
  isEnabled: { type: Boolean, required: true, default: true },
} as const;

export const branchSchema = new Schema(locationFields, baseSchemaOptions);

export const warehouseSchema = new Schema(
  {
    ...locationFields,
    branchId: { type: Schema.Types.ObjectId },
  },
  baseSchemaOptions,
);

/** Returns the models bound to one connection. */
export function getModels(connection: Connection) {
  return {
    Organization: connection.model(
      'Organization',
      organizationSchema,
      'organizations',
    ),
    Market: connection.model('Market', marketSchema, 'markets'),
    User: connection.model('User', userSchema, 'users'),
    Session: connection.model('Session', sessionSchema, 'sessions'),
    Invitation: connection.model('Invitation', invitationSchema, 'invitations'),
    VerificationCode: connection.model(
      'VerificationCode',
      verificationCodeSchema,
      'verificationCodes',
    ),
    Category: connection.model('Category', categorySchema, 'categories'),
    Brand: connection.model('Brand', brandSchema, 'brands'),
    TaxCategory: connection.model(
      'TaxCategory',
      taxCategorySchema,
      'taxCategories',
    ),
    TaxRate: connection.model('TaxRate', taxRateSchema, 'taxRates'),
    PriceChange: connection.model(
      'PriceChange',
      priceChangeSchema,
      'priceChanges',
    ),
    StockBatch: connection.model(
      'StockBatch',
      stockBatchSchema,
      'stockBatches',
    ),
    StockHold: connection.model('StockHold', stockHoldSchema, 'stockHolds'),
    StockAdjustment: connection.model(
      'StockAdjustment',
      stockAdjustmentSchema,
      'stockAdjustments',
    ),
    StockTransfer: connection.model(
      'StockTransfer',
      stockTransferSchema,
      'stockTransfers',
    ),
    Supplier: connection.model('Supplier', supplierSchema, 'suppliers'),
    PurchaseOrder: connection.model(
      'PurchaseOrder',
      purchaseOrderSchema,
      'purchaseOrders',
    ),
    GoodsReceipt: connection.model(
      'GoodsReceipt',
      goodsReceiptSchema,
      'goodsReceipts',
    ),
    StockAlert: connection.model('StockAlert', stockAlertSchema, 'stockAlerts'),
    OutboxEvent: connection.model(
      'OutboxEvent',
      outboxEventSchema,
      'outboxEvents',
    ),
    Coupon: connection.model('Coupon', couponSchema, 'coupons'),
    CouponUsage: connection.model(
      'CouponUsage',
      couponUsageSchema,
      'couponUsages',
    ),
    Cart: connection.model('Cart', cartSchema, 'carts'),
    PickList: connection.model('PickList', pickListSchema, 'pickLists'),
    Vehicle: connection.model('Vehicle', vehicleSchema, 'vehicles'),
    DriverProfile: connection.model(
      'DriverProfile',
      driverProfileSchema,
      'driverProfiles',
    ),
    Shift: connection.model('Shift', shiftSchema, 'shifts'),
    DriverLocation: connection.model(
      'DriverLocation',
      driverLocationSchema,
      'driverLocations',
    ),
    DriverAction: connection.model(
      'DriverAction',
      driverActionSchema,
      'driverActions',
    ),
    PushSubscription: connection.model(
      'PushSubscription',
      pushSubscriptionSchema,
      'pushSubscriptions',
    ),
    CashHandover: connection.model(
      'CashHandover',
      cashHandoverSchema,
      'cashHandovers',
    ),
    Payment: connection.model('Payment', paymentSchema, 'payments'),
    PaymentEvent: connection.model(
      'PaymentEvent',
      paymentEventSchema,
      'paymentEvents',
    ),
    Refund: connection.model('Refund', refundSchema, 'refunds'),
    IdempotencyKey: connection.model(
      'IdempotencyKey',
      idempotencyKeySchema,
      'idempotencyKeys',
    ),
    ReconciliationReport: connection.model(
      'ReconciliationReport',
      reconciliationReportSchema,
      'reconciliationReports',
    ),
    MockTransaction: connection.model(
      'MockTransaction',
      mockTransactionSchema,
      'mockTransactions',
    ),
    NotificationLog: connection.model(
      'NotificationLog',
      notificationLogSchema,
      'notificationLogs',
    ),
    Zone: connection.model('Zone', zoneSchema, 'zones'),
    SlotBooking: connection.model(
      'SlotBooking',
      slotBookingSchema,
      'slotBookings',
    ),
    Branch: connection.model('Branch', branchSchema, 'branches'),
    Warehouse: connection.model('Warehouse', warehouseSchema, 'warehouses'),
    DeliveryArea: connection.model(
      'DeliveryArea',
      deliveryAreaSchema,
      'deliveryAreas',
    ),
    Product: connection.model('Product', productSchema, 'products'),
    MarketProduct: connection.model(
      'MarketProduct',
      marketProductSchema,
      'marketProducts',
    ),
    StockMovement: connection.model(
      'StockMovement',
      stockMovementSchema,
      'stockMovements',
    ),
    Order: connection.model('Order', orderSchema, 'orders'),
    Counter: connection.model('Counter', counterSchema, 'counters'),
    AuditLog: connection.model('AuditLog', auditLogSchema, 'auditLogs'),
    Address: connection.model('Address', addressSchema, 'addresses'),
    ContactMessage: connection.model(
      'ContactMessage',
      contactMessageSchema,
      'contactMessages',
    ),
    PasswordReset: connection.model(
      'PasswordReset',
      passwordResetSchema,
      'passwordResets',
    ),
  };
}

export type Models = ReturnType<typeof getModels>;
