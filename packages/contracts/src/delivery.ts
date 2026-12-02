import { z } from 'zod';
import { phoneSchema } from './auth.js';
import {
  clientIdSchema,
  failureCodeSchema,
  orderSchema,
  slotChoiceSchema,
} from './commerce.js';
import { countryCodeSchema, currencyCodeSchema } from './markets.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');
const amount = z.int().min(0).max(1_000_000_000);
const text = (max: number) => z.string().trim().min(3).max(max);

// ---- Vehicles ------------------------------------------------------------------

export const VEHICLE_KINDS = ['bike', 'car', 'van', 'truck'] as const;
export const vehicleSchema = z.object({
  id,
  countryCode: countryCodeSchema,
  plate: z.string(),
  kind: z.enum(VEHICLE_KINDS),
  capacityKg: z.number().optional(),
  status: z.enum(['active', 'maintenance', 'retired']),
});
export const vehicleInputSchema = z.strictObject({
  countryCode: countryCodeSchema,
  plate: z.string().trim().min(2).max(20),
  kind: z.enum(VEHICLE_KINDS),
  capacityKg: z.number().min(0).max(50_000).optional(),
});
export const vehicleUpdateSchema = z.strictObject({
  kind: z.enum(VEHICLE_KINDS).optional(),
  capacityKg: z.number().min(0).max(50_000).optional(),
  status: z.enum(['active', 'maintenance', 'retired']).optional(),
});

// ---- Shifts ---------------------------------------------------------------------

export const shiftSchema = z.object({
  id,
  driverUserId: id,
  countryCode: countryCodeSchema,
  vehicleId: id.optional(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  status: z.enum(['scheduled', 'active', 'ended', 'cancelled']),
  startedAt: z.iso.datetime().optional(),
  endedAt: z.iso.datetime().optional(),
});
export const shiftInputSchema = z
  .strictObject({
    driverUserId: id,
    countryCode: countryCodeSchema,
    vehicleId: id.optional(),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
  })
  .refine((s) => Date.parse(s.endsAt) > Date.parse(s.startsAt), {
    message: 'The shift must end after it starts.',
    path: ['endsAt'],
  })
  .refine(
    (s) => Date.parse(s.endsAt) - Date.parse(s.startsAt) <= 16 * 3600_000,
    {
      message: 'A shift is at most 16 hours.',
      path: ['endsAt'],
    },
  );

// ---- Drivers ---------------------------------------------------------------------

export const driverViewSchema = z.object({
  userId: id,
  name: z.string(),
  countryCode: countryCodeSchema,
  /** False until a manager adds the driver's phone and vehicle. */
  hasProfile: z.boolean(),
  phone: z.string().optional(),
  availability: z.enum(['available', 'unavailable']),
  unavailableReason: z.string().optional(),
  vehicle: vehicleSchema.optional(),
  /** The shift that is running, or the next one planned. */
  shift: shiftSchema.optional(),
  onShift: z.boolean(),
  /** Can be given a job now. */
  assignable: z.boolean(),
  /** Why not, when `assignable` is false. */
  whyNot: z.string().optional(),
  openJobs: z.int(),
  locationConsent: z.boolean(),
});
export const driverProfileInputSchema = z.strictObject({
  countryCode: countryCodeSchema,
  phone: phoneSchema,
  vehicleId: id.nullable().optional(),
  availability: z.enum(['available', 'unavailable']).optional(),
  unavailableReason: z.string().trim().max(200).optional(),
});

// ---- The dispatch board --------------------------------------------------------

export const dispatchBoardSchema = z.object({
  /** Ready for dispatch, out for delivery, or not delivered and waiting for a decision. */
  orders: z.array(orderSchema),
  drivers: z.array(driverViewSchema),
  vehicles: z.array(vehicleSchema),
  shifts: z.array(shiftSchema),
});

export const rescheduleRequestSchema = z.strictObject({
  slot: slotChoiceSchema,
});
export const returnRequestSchema = z.strictObject({
  note: z.string().trim().max(200).optional(),
});
export const inspectReturnSchema = z.strictObject({
  lines: z
    .array(
      z.strictObject({
        productId: id,
        /** Units that go back on the shelf. */
        resellable: z.int().min(0).max(1000),
        /** Units that are written off. */
        discarded: z.int().min(0).max(1000),
        note: z.string().trim().max(200).optional(),
      }),
    )
    .min(1),
});
export const fallbackRequestSchema = z.strictObject({ reason: text(200) });
export const fallbackDecisionSchema = z.strictObject({
  approve: z.boolean(),
  note: z.string().trim().max(200).optional(),
});

export const returnItemSchema = z.object({
  orderId: id,
  orderNumber: z.string(),
  countryCode: countryCodeSchema,
  status: z.enum(['pending', 'done']),
  reason: z.string().optional(),
  lines: z.array(
    z.object({
      productId: id,
      name: z.string(),
      unit: z.string(),
      quantity: z.int(),
      resellable: z.int().optional(),
      discarded: z.int().optional(),
    }),
  ),
});
export const returnListSchema = z.object({
  returns: z.array(returnItemSchema),
});

// ---- The driver's own view --------------------------------------------------------

export const driverMeSchema = z.object({
  userId: id,
  name: z.string(),
  countryCode: countryCodeSchema.optional(),
  hasProfile: z.boolean(),
  availability: z.enum(['available', 'unavailable']),
  unavailableReason: z.string().optional(),
  vehicle: vehicleSchema.optional(),
  /** The running shift, if any. */
  shift: shiftSchema.optional(),
  /** Planned shifts, soonest first. */
  upcoming: z.array(shiftSchema),
  locationConsent: z.boolean(),
  /** Cash collected and not yet counted by the warehouse. */
  cashOwed: z.object({
    amount,
    currency: currencyCodeSchema.optional(),
    orders: z.int(),
  }),
});
export const shiftStartSchema = z.strictObject({ shiftId: id.optional() });
export const availabilitySchema = z.strictObject({
  available: z.boolean(),
  reason: z.string().trim().max(200).optional(),
});
export const consentSchema = z.strictObject({ location: z.boolean() });

export const locationPointSchema = z.strictObject({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyMeters: z.number().min(0).max(100_000).optional(),
  recordedAt: z.iso.datetime(),
});
export const locationBatchSchema = z.strictObject({
  points: z.array(locationPointSchema).min(1).max(50),
});
export const locationAckSchema = z.object({
  stored: z.int(),
  /** False once the delivery is over: the phone must stop sharing. */
  keepSharing: z.boolean(),
});

export const clientOnlySchema = z.strictObject({
  clientId: clientIdSchema.optional(),
});

const syncBase = { clientId: clientIdSchema, orderId: id };
export const syncActionSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...syncBase, type: z.literal('accept') }),
  z.strictObject({ ...syncBase, type: z.literal('pickup') }),
  z.strictObject({ ...syncBase, type: z.literal('start') }),
  z.strictObject({
    ...syncBase,
    type: z.literal('complete'),
    code: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
    cashCollected: amount.optional(),
    photoId: clientIdSchema.optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  }),
  z.strictObject({
    ...syncBase,
    type: z.literal('fail'),
    code: failureCodeSchema.optional(),
    reason: z.string().trim().min(3).max(200),
  }),
  z.strictObject({
    ...syncBase,
    type: z.literal('location'),
    points: z.array(locationPointSchema).min(1).max(50),
  }),
]);
export const syncRequestSchema = z.strictObject({
  actions: z.array(syncActionSchema).min(1).max(50),
});
export const syncResultSchema = z.object({
  results: z.array(
    z.object({
      clientId: z.string(),
      /** `duplicate`: it had been done already, and nothing was done again. */
      outcome: z.enum(['applied', 'duplicate', 'rejected']),
      message: z.string().optional(),
    }),
  ),
});
export const photoAckSchema = z.object({
  photoId: z.string(),
  duplicate: z.boolean(),
});

// ---- Cash -------------------------------------------------------------------------

export const cashLineSchema = z.object({
  orderId: id,
  orderNumber: z.string(),
  amount,
  collectedAt: z.iso.datetime(),
  status: z.enum(['with_driver', 'handed_over', 'reconciled', 'flagged']),
});
export const cashDueSchema = z.object({
  currency: currencyCodeSchema.optional(),
  total: amount,
  orders: z.array(cashLineSchema),
});
export const handoverRequestSchema = z.strictObject({
  /** What the driver is handing over. Differences are recorded, not hidden. */
  declaredAmount: amount,
  note: z.string().trim().max(300).optional(),
  clientId: clientIdSchema.optional(),
});
export const receiveHandoverSchema = z.strictObject({
  receivedAmount: amount,
  note: z.string().trim().max(300).optional(),
});
export const handoverViewSchema = z.object({
  id,
  countryCode: countryCodeSchema,
  currency: currencyCodeSchema,
  driverId: id,
  driverName: z.string(),
  orderNumbers: z.array(z.string()),
  expectedAmount: amount,
  declaredAmount: amount,
  receivedAmount: amount.optional(),
  /** Received less expected: negative is cash missing. */
  difference: z.int().optional(),
  status: z.enum(['submitted', 'reconciled', 'flagged']),
  driverNote: z.string().optional(),
  receiverNote: z.string().optional(),
  createdAt: z.iso.datetime(),
  receivedAt: z.iso.datetime().optional(),
});
export const cashReportSchema = z.object({
  /** Cash still with drivers. `overdue` after a day without a handover. */
  outstanding: z.array(
    z.object({
      driverId: id,
      driverName: z.string(),
      countryCode: countryCodeSchema,
      currency: currencyCodeSchema,
      amount,
      orders: z.int(),
      oldestAt: z.iso.datetime(),
      overdue: z.boolean(),
    }),
  ),
  /** Handed over and waiting to be counted, or counted and different. */
  handovers: z.array(handoverViewSchema),
});

// ---- Tracking -----------------------------------------------------------------------

export const trackingLinkSchema = z.object({
  url: z.string(),
  expiresAt: z.iso.datetime(),
});
/** Everything a recipient link shows. Nothing about the buyer's account or payment. */
export const trackingViewSchema = z.object({
  orderNumber: z.string(),
  status: z.enum(['preparing', 'on_the_way', 'delivered', 'not_delivered']),
  recipientFirstName: z.string(),
  slot: z
    .object({ label: z.string(), start: z.string(), end: z.string() })
    .optional(),
  driver: z
    .object({
      firstName: z.string(),
      vehicle: z.enum(VEHICLE_KINDS).optional(),
    })
    .optional(),
  location: z
    .object({
      lat: z.number(),
      lng: z.number(),
      updatedAt: z.iso.datetime(),
      distanceMeters: z.int().optional(),
    })
    .optional(),
  updatedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});

// ---- Alerts ---------------------------------------------------------------------------

export const pushSubscriptionInputSchema = z.strictObject({
  endpoint: z.url().max(1000),
  keys: z.strictObject({
    p256dh: z.string().min(20).max(200),
    auth: z.string().min(8).max(100),
  }),
});
export const pushKeySchema = z.object({
  /** Empty until the server has keys for web push. */
  publicKey: z.string().optional(),
});

export type VehicleView = z.infer<typeof vehicleSchema>;
export type VehicleInput = z.infer<typeof vehicleInputSchema>;
export type VehicleUpdate = z.infer<typeof vehicleUpdateSchema>;
export type ShiftView = z.infer<typeof shiftSchema>;
export type ShiftInput = z.infer<typeof shiftInputSchema>;
export type DriverView = z.infer<typeof driverViewSchema>;
export type DriverProfileInput = z.infer<typeof driverProfileInputSchema>;
export type DispatchBoard = z.infer<typeof dispatchBoardSchema>;
export type RescheduleRequest = z.infer<typeof rescheduleRequestSchema>;
export type ReturnRequest = z.infer<typeof returnRequestSchema>;
export type InspectReturn = z.infer<typeof inspectReturnSchema>;
export type FallbackRequest = z.infer<typeof fallbackRequestSchema>;
export type FallbackDecision = z.infer<typeof fallbackDecisionSchema>;
export type ReturnItem = z.infer<typeof returnItemSchema>;
export type ReturnList = z.infer<typeof returnListSchema>;
export type DriverMe = z.infer<typeof driverMeSchema>;
export type ShiftStart = z.infer<typeof shiftStartSchema>;
export type AvailabilityRequest = z.infer<typeof availabilitySchema>;
export type ConsentRequest = z.infer<typeof consentSchema>;
export type LocationPoint = z.infer<typeof locationPointSchema>;
export type LocationBatch = z.infer<typeof locationBatchSchema>;
export type LocationAck = z.infer<typeof locationAckSchema>;
export type ClientOnly = z.infer<typeof clientOnlySchema>;
export type SyncAction = z.infer<typeof syncActionSchema>;
export type SyncRequest = z.infer<typeof syncRequestSchema>;
export type SyncResult = z.infer<typeof syncResultSchema>;
export type PhotoAck = z.infer<typeof photoAckSchema>;
export type CashDue = z.infer<typeof cashDueSchema>;
export type HandoverRequest = z.infer<typeof handoverRequestSchema>;
export type ReceiveHandover = z.infer<typeof receiveHandoverSchema>;
export type HandoverView = z.infer<typeof handoverViewSchema>;
export type CashReport = z.infer<typeof cashReportSchema>;
export type TrackingLink = z.infer<typeof trackingLinkSchema>;
export type TrackingView = z.infer<typeof trackingViewSchema>;
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionInputSchema>;
export type PushKey = z.infer<typeof pushKeySchema>;
