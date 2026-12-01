import { z } from 'zod';
import { emailSchema, phoneSchema } from './auth.js';
import { countryCodeSchema } from './markets.js';
import { coordinatesSchema, isInsideCountry } from './geo.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');

export const ADDRESS_LABELS = ['Home', 'Office', 'Other'] as const;
export const MAX_ADDRESSES = 10;

/**
 * The parts of an address that differ by country. Sri Lanka has an optional
 * 5-digit postal code. Qatar uses its national address: a zone (1 to 90), a
 * building number, and optionally a street number and a unit.
 */
const countryParts = {
  postalCode: z.string().trim().optional(),
  zone: z.string().trim().optional(),
  street: z.string().trim().optional(),
  building: z.string().trim().optional(),
  unit: z.string().trim().max(10).optional(),
};

/** What a customer enters to save a delivery address. */
export const addressInputSchema = z
  .strictObject({
    label: z.enum(ADDRESS_LABELS),
    recipientName: z.string().trim().min(1).max(100),
    recipientPhone: phoneSchema,
    countryCode: countryCodeSchema,
    areaCode: z.string().min(1).max(40),
    line: z.string().trim().min(3).max(200),
    ...countryParts,
    /** Where the address is, chosen from a place search or a map pin. */
    coordinates: coordinatesSchema,
    instructions: z.string().trim().max(300).optional(),
    isDefault: z.boolean().default(false),
  })
  .superRefine((a, ctx) => {
    const problem = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });

    if (!isInsideCountry(a.countryCode, a.coordinates)) {
      problem('coordinates', 'The location is not in this country');
    }
    if (a.countryCode === 'LK') {
      if (a.postalCode && !/^\d{5}$/.test(a.postalCode)) {
        problem('postalCode', 'A Sri Lankan postal code has 5 digits');
      }
      for (const field of ['zone', 'street', 'building', 'unit'] as const) {
        if (a[field]) problem(field, 'This is only used for Qatar addresses');
      }
    } else {
      if (a.postalCode)
        problem('postalCode', 'Qatar addresses have no postal code');
      const zone = Number(a.zone);
      if (!a.zone) problem('zone', 'Enter the zone number');
      else if (!/^\d{1,2}$/.test(a.zone) || zone < 1 || zone > 90) {
        problem('zone', 'The zone is a number from 1 to 90');
      }
      if (!a.building) problem('building', 'Enter the building number');
      else if (!/^\d{1,4}$/.test(a.building)) {
        problem('building', 'The building is a number of up to 4 digits');
      }
      if (a.street && !/^\d{1,4}$/.test(a.street)) {
        problem('street', 'The street is a number of up to 4 digits');
      }
    }
  });

export const addressSchema = z.object({
  id,
  label: z.enum(ADDRESS_LABELS),
  recipientName: z.string(),
  recipientPhone: z.string(),
  countryCode: countryCodeSchema,
  areaCode: z.string(),
  areaName: z.string(),
  line: z.string(),
  postalCode: z.string().optional(),
  zone: z.string().optional(),
  street: z.string().optional(),
  building: z.string().optional(),
  unit: z.string().optional(),
  /** Missing on addresses saved before locations were collected. */
  coordinates: coordinatesSchema.optional(),
  instructions: z.string().optional(),
  isDefault: z.boolean(),
});

export const addressListSchema = z.object({
  addresses: z.array(addressSchema),
});

export const contactRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  email: emailSchema,
  phone: phoneSchema.optional(),
  message: z.string().trim().min(10).max(2000),
});

export const receivedSchema = z.object({ received: z.literal(true) });

export const contactMessageSchema = z.object({
  id,
  name: z.string(),
  email: z.string(),
  phone: z.string().optional(),
  message: z.string(),
  createdAt: z.iso.datetime(),
});
export const contactMessageListSchema = z.object({
  messages: z.array(contactMessageSchema),
});

const newPassword = z.string().min(10, 'Use at least 10 characters').max(128);

export const forgotPasswordRequestSchema = z.strictObject({
  /** An email address or a phone number. */
  identifier: z.string().trim().min(1).max(254),
});

export const forgotPasswordResultSchema = z.object({
  /** The same answer whether or not the account exists. */
  sent: z.literal(true),
  /** Only in development, where nothing is really sent. Never in production. */
  devCode: z.string().optional(),
});

export const verifyResetCodeRequestSchema = z.strictObject({
  identifier: z.string().trim().min(1).max(254),
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
});
export const verifyResetCodeResultSchema = z.object({
  resetToken: z.string(),
});

export const resetPasswordRequestSchema = z.strictObject({
  resetToken: z.string().min(20).max(200),
  newPassword,
});

export type AddressInput = z.infer<typeof addressInputSchema>;
export type SavedAddress = z.infer<typeof addressSchema>;
export type AddressList = z.infer<typeof addressListSchema>;
export type ContactRequest = z.infer<typeof contactRequestSchema>;
export type ContactMessage = z.infer<typeof contactMessageSchema>;
export type ContactMessageList = z.infer<typeof contactMessageListSchema>;
export type ForgotPasswordRequest = z.infer<typeof forgotPasswordRequestSchema>;
export type VerifyResetCodeRequest = z.infer<
  typeof verifyResetCodeRequestSchema
>;
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;
