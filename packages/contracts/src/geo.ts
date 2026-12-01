import { z } from 'zod';
import {
  countryCodeSchema,
  currencyCodeSchema,
  type CountryCode,
} from './markets.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');
const amount = z.int().min(0).max(1_000_000_000);

// ---- Points ----------------------------------------------------------------

export const coordinatesSchema = z.strictObject({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
export type Coordinates = z.infer<typeof coordinatesSchema>;

/**
 * A box around each country, so a pin dropped in the wrong country, or at sea,
 * is refused. Generous on purpose: zones decide what is really served.
 */
export const COUNTRY_BOUNDS: Record<
  CountryCode,
  { south: number; north: number; west: number; east: number }
> = {
  LK: { south: 5.8, north: 9.95, west: 79.4, east: 82.0 },
  QA: { south: 24.4, north: 26.25, west: 50.7, east: 51.7 },
};

export const isInsideCountry = (
  country: CountryCode,
  { lat, lng }: Coordinates,
) => {
  const box = COUNTRY_BOUNDS[country];
  return (
    lat >= box.south && lat <= box.north && lng >= box.west && lng <= box.east
  );
};

// ---- Places (address search) -----------------------------------------------

export const placeSchema = z.object({
  id: z.string(),
  label: z.string(),
  labelAr: z.string().optional(),
  lat: z.number(),
  lng: z.number(),
});
export const placeListSchema = z.object({ places: z.array(placeSchema) });
export type Place = z.infer<typeof placeSchema>;
export type PlaceList = z.infer<typeof placeListSchema>;

// ---- Zones -----------------------------------------------------------------

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');

export const slotScheduleSchema = z
  .strictObject({
    label: z.string().trim().min(1).max(40),
    /** 0 is Sunday. */
    days: z
      .array(z.int().min(0).max(6))
      .min(1)
      .max(7)
      .refine((d) => new Set(d).size === d.length, 'List each day once'),
    start: time,
    end: time,
    capacity: z.int().min(1).max(10_000),
    /** Orders close this many minutes before the slot starts. */
    cutoffMinutes: z
      .int()
      .min(0)
      .max(24 * 60),
  })
  .refine((s) => s.start < s.end, {
    message: 'The slot must end after it starts',
    path: ['end'],
  });

export const feeRuleSchema = z.strictObject({
  baseFee: amount,
  /** No delivery fee when the items cost at least this much. */
  freeOverSubtotal: amount.optional(),
});

const position = z.tuple([
  z.number().min(-180).max(180),
  z.number().min(-90).max(90),
]);

/** One outer ring as [longitude, latitude] pairs; first and last are equal. */
export const polygonSchema = z.strictObject({
  type: z.literal('Polygon'),
  coordinates: z
    .array(z.array(position).min(4).max(500))
    .length(1, 'Draw one outline, without holes'),
});

const zoneCode = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,30}$/, 'Use 2 to 31 letters, digits or dashes');

export const zoneInputSchema = z
  .strictObject({
    countryCode: countryCodeSchema,
    code: zoneCode,
    name: z.string().trim().min(2).max(100),
    polygon: polygonSchema,
    warehouseId: id.optional(),
    feeRule: feeRuleSchema,
    slots: z.array(slotScheduleSchema).max(20).default([]),
    isEnabled: z.boolean().default(true),
  })
  .superRefine((zone, ctx) => {
    const ring = zone.polygon.coordinates[0]!;
    const first = ring[0]!;
    const last = ring[ring.length - 1]!;
    if (first[0] !== last[0] || first[1] !== last[1]) {
      ctx.addIssue({
        code: 'custom',
        path: ['polygon'],
        message: 'The outline must end where it starts',
      });
    }
    const outside = ring.some(
      ([lng, lat]) => !isInsideCountry(zone.countryCode, { lat, lng }),
    );
    if (outside) {
      ctx.addIssue({
        code: 'custom',
        path: ['polygon'],
        message: 'The outline must be inside the country',
      });
    }
  });

export const zoneUpdateSchema = z
  .strictObject({
    name: z.string().trim().min(2).max(100).optional(),
    polygon: polygonSchema.optional(),
    warehouseId: id.nullable().optional(),
    feeRule: feeRuleSchema.optional(),
    slots: z.array(slotScheduleSchema).max(20).optional(),
    isEnabled: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Change at least one detail',
  });

export const zoneSchema = z.object({
  id,
  countryCode: countryCodeSchema,
  code: z.string(),
  name: z.string(),
  polygon: polygonSchema,
  warehouseId: id.optional(),
  warehouseName: z.string().optional(),
  feeRule: feeRuleSchema,
  slots: z.array(slotScheduleSchema),
  isEnabled: z.boolean(),
});
export const zoneListSchema = z.object({ zones: z.array(zoneSchema) });

// ---- Slots a shopper can choose --------------------------------------------

export const slotRequestSchema = z.strictObject({
  location: coordinatesSchema,
});

export const availableSlotSchema = z.object({
  /** The local date, YYYY-MM-DD. */
  date: z.string(),
  label: z.string(),
  start: z.string(),
  end: z.string(),
  startsAt: z.iso.datetime(),
  /** Places left, including this one. */
  remaining: z.int().min(1),
});
export const slotListSchema = z.object({
  timeZone: z.string(),
  slots: z.array(availableSlotSchema),
});

// ---- Shopping context ------------------------------------------------------

export const contextRequestSchema = z
  .strictObject({
    /** Only used with an area; a location decides the country itself. */
    countryCode: countryCodeSchema.optional(),
    areaCode: z.string().min(1).max(40).optional(),
    location: coordinatesSchema.optional(),
  })
  .refine((v) => v.location ?? (v.countryCode && v.areaCode), {
    message: 'Give a location, or a country and an area',
  });

export const contextSchema = z.object({
  /** False when the destination is outside every delivery zone. */
  serviceable: z.boolean(),
  countryCode: countryCodeSchema.optional(),
  currency: currencyCodeSchema.optional(),
  timeZone: z.string().optional(),
  area: z.object({ code: z.string(), name: z.string() }).optional(),
  zone: z
    .object({ id, code: z.string(), name: z.string(), feeRule: feeRuleSchema })
    .optional(),
  /** Where the order is picked and packed. */
  warehouse: z.object({ id, name: z.string() }).optional(),
});

export type SlotSchedule = z.infer<typeof slotScheduleSchema>;
export type FeeRule = z.infer<typeof feeRuleSchema>;
export type ZoneInput = z.infer<typeof zoneInputSchema>;
export type ZoneUpdate = z.infer<typeof zoneUpdateSchema>;
export type Zone = z.infer<typeof zoneSchema>;
export type ZoneList = z.infer<typeof zoneListSchema>;
export type SlotRequest = z.infer<typeof slotRequestSchema>;
export type AvailableSlot = z.infer<typeof availableSlotSchema>;
export type SlotList = z.infer<typeof slotListSchema>;
export type ContextRequest = z.infer<typeof contextRequestSchema>;
export type ShoppingContext = z.infer<typeof contextSchema>;
