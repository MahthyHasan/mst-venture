import {
  marketPaymentSettingsSchema,
  marketPaymentUpdateSchema,
} from './payments.js';
import { z } from 'zod';
import { emailSchema } from './auth.js';
import { countryCodeSchema, currencyCodeSchema } from './markets.js';
import { roleAssignmentSchema, roleSchema } from './roles.js';

const id = z.string().regex(/^[0-9a-f]{24}$/, 'Not a valid ID');
const code6 = z.string().regex(/^\d{6}$/, 'Enter the 6-digit code');

// ---- Two-step sign-in (MFA) ------------------------------------------------

/** A code from the authenticator app, or one of the saved recovery codes. */
export const mfaCodeSchema = z
  .string()
  .trim()
  .regex(/^(\d{6}|[0-9a-f]{10})$/i, 'Enter the 6-digit code');

export const mfaSetupResultSchema = z.object({
  /** For typing into an authenticator app. */
  secret: z.string(),
  /** The same secret as an otpauth:// link, for apps and QR codes. */
  otpauthUri: z.string(),
});

export const mfaEnableRequestSchema = z.strictObject({ code: code6 });
export const mfaEnableResultSchema = z.object({
  /** Shown once. Each works one time if the phone is lost. */
  recoveryCodes: z.array(z.string()),
});
export const mfaDisableRequestSchema = z.strictObject({
  password: z.string().min(1).max(128),
  code: mfaCodeSchema,
});

// ---- Staff team ------------------------------------------------------------

export const STAFF_STATUSES = ['active', 'suspended'] as const;

export const staffMemberSchema = z.object({
  id,
  name: z.string(),
  email: z.string().optional(),
  phone: z.string().optional(),
  roles: z.array(roleAssignmentSchema),
  status: z.enum(STAFF_STATUSES),
  mfaEnabled: z.boolean(),
});

export const invitationSchema = z.object({
  id,
  email: z.string(),
  name: z.string(),
  roles: z.array(roleAssignmentSchema),
  invitedByName: z.string().optional(),
  expiresAt: z.iso.datetime(),
  status: z.enum(['pending', 'accepted', 'expired', 'revoked']),
});

export const teamSchema = z.object({
  members: z.array(staffMemberSchema),
  invitations: z.array(invitationSchema),
});

export const inviteStaffRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  email: emailSchema,
  role: roleSchema,
  /** Required for every role except the group admin. */
  countryCode: countryCodeSchema.optional(),
});

export const inviteStaffResultSchema = z.object({
  invitation: invitationSchema,
  /** Only in development, where nothing is really sent. Never in production. */
  devToken: z.string().optional(),
});

export const acceptInvitationRequestSchema = z.strictObject({
  token: z.string().min(20).max(200),
  password: z.string().min(10, 'Use at least 10 characters').max(128),
});

export const setRolesRequestSchema = z.strictObject({
  roles: z.array(roleAssignmentSchema).min(1).max(6),
});

// ---- Setup: organization, markets, branches, warehouses --------------------

export const setupMarketSchema = z.object({
  countryCode: countryCodeSchema,
  name: z.string(),
  currency: currencyCodeSchema,
  timeZone: z.string(),
  isEnabled: z.boolean(),
  payment: marketPaymentSettingsSchema,
});

const locationCode = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,30}$/, 'Use 2 to 31 letters, digits or dashes');

export const locationInputSchema = z.strictObject({
  countryCode: countryCodeSchema,
  code: locationCode,
  name: z.string().trim().min(2).max(100),
  address: z.string().trim().max(200).optional(),
  isEnabled: z.boolean().default(true),
});
export const warehouseInputSchema = locationInputSchema.extend({
  /** The branch this warehouse supplies, in the same country. */
  branchId: id.optional(),
});
export const locationUpdateSchema = z.strictObject({
  name: z.string().trim().min(2).max(100).optional(),
  address: z.string().trim().max(200).optional(),
  isEnabled: z.boolean().optional(),
});
export const warehouseUpdateSchema = locationUpdateSchema.extend({
  branchId: id.nullable().optional(),
});

export const branchSchema = z.object({
  id,
  countryCode: countryCodeSchema,
  code: z.string(),
  name: z.string(),
  address: z.string().optional(),
  isEnabled: z.boolean(),
});
export const warehouseSchema = branchSchema.extend({
  branchId: id.optional(),
});

export const setupSchema = z.object({
  organization: z.object({ name: z.string() }),
  markets: z.array(setupMarketSchema),
  branches: z.array(branchSchema),
  warehouses: z.array(warehouseSchema),
});

export const updateMarketRequestSchema = z.strictObject({
  name: z.string().trim().min(2).max(100).optional(),
  isEnabled: z.boolean().optional(),
  /** How buyers may pay in this market. */
  payment: marketPaymentUpdateSchema.optional(),
});
export const updateOrganizationRequestSchema = z.strictObject({
  name: z.string().trim().min(2).max(100),
});

// ---- Verifying an email address or phone number ----------------------------

export const verificationChannelSchema = z.enum(['email', 'phone']);
export const sendVerificationRequestSchema = z.strictObject({
  channel: verificationChannelSchema,
});
export const sendVerificationResultSchema = z.object({
  sent: z.literal(true),
  /** Only in development. Never in production. */
  devCode: z.string().optional(),
});
export const confirmVerificationRequestSchema = z.strictObject({
  channel: verificationChannelSchema,
  code: code6,
});

export type MfaSetupResult = z.infer<typeof mfaSetupResultSchema>;
export type MfaEnableRequest = z.infer<typeof mfaEnableRequestSchema>;
export type MfaEnableResult = z.infer<typeof mfaEnableResultSchema>;
export type MfaDisableRequest = z.infer<typeof mfaDisableRequestSchema>;
export type StaffMember = z.infer<typeof staffMemberSchema>;
export type Invitation = z.infer<typeof invitationSchema>;
export type Team = z.infer<typeof teamSchema>;
export type InviteStaffRequest = z.infer<typeof inviteStaffRequestSchema>;
export type InviteStaffResult = z.infer<typeof inviteStaffResultSchema>;
export type AcceptInvitationRequest = z.infer<
  typeof acceptInvitationRequestSchema
>;
export type SetRolesRequest = z.infer<typeof setRolesRequestSchema>;
export type Setup = z.infer<typeof setupSchema>;
export type SetupMarket = z.infer<typeof setupMarketSchema>;
export type Branch = z.infer<typeof branchSchema>;
export type Warehouse = z.infer<typeof warehouseSchema>;
export type LocationInput = z.infer<typeof locationInputSchema>;
export type WarehouseInput = z.infer<typeof warehouseInputSchema>;
export type LocationUpdate = z.infer<typeof locationUpdateSchema>;
export type WarehouseUpdate = z.infer<typeof warehouseUpdateSchema>;
export type UpdateMarketRequest = z.infer<typeof updateMarketRequestSchema>;
export type UpdateOrganizationRequest = z.infer<
  typeof updateOrganizationRequestSchema
>;
export type VerificationChannel = z.infer<typeof verificationChannelSchema>;
export type SendVerificationRequest = z.infer<
  typeof sendVerificationRequestSchema
>;
export type ConfirmVerificationRequest = z.infer<
  typeof confirmVerificationRequestSchema
>;
