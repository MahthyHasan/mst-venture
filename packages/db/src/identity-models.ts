import { COUNTRY_CODES, ROLES } from '@mst/contracts';
import { Schema } from 'mongoose';
import { baseSchemaOptions } from './schema.js';

const organizationId = {
  type: Schema.Types.ObjectId,
  required: true,
  immutable: true,
} as const;

const roleAssignment = new Schema(
  {
    role: { type: String, enum: ROLES, required: true },
    countryCode: { type: String, enum: COUNTRY_CODES },
  },
  { _id: false, strict: 'throw' },
);

/**
 * One account covers both countries, so users carry no country code. Country
 * access for staff comes from their role assignments.
 */
export const userSchema = new Schema(
  {
    organizationId,
    name: { type: String, required: true },
    email: { type: String },
    phone: { type: String },
    /** Staff access. Empty for customers. */
    roles: { type: [roleAssignment], default: undefined },
    // Never loaded unless a query asks for it.
    passwordHash: { type: String, required: true, select: false },
    status: {
      type: String,
      enum: ['active', 'suspended'] as const,
      required: true,
      default: 'active' as const,
    },
    emailVerifiedAt: { type: Date },
    phoneVerifiedAt: { type: Date },
    /** Two-step sign-in with an authenticator app. */
    mfaEnabled: { type: Boolean },
    /** The secret, encrypted. Never loaded unless a query asks for it. */
    mfaSecretEnc: { type: String, select: false },
    /** A secret waiting for its first code. Replaced by every new setup. */
    mfaPendingSecretEnc: { type: String, select: false },
    /** Hashes of unused recovery codes. */
    mfaRecoveryHashes: { type: [String], select: false },
    /** The last time step accepted, so a code works only once. */
    mfaLastStep: { type: Number, select: false },
  },
  baseSchemaOptions,
);

/** One signed-in device. Holds only hashes of its refresh tokens. */
export const sessionSchema = new Schema(
  {
    organizationId,
    userId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    tokenHash: { type: String, required: true, select: false },
    /** Recently replaced tokens. Seeing one again means it was copied. */
    usedTokenHashes: { type: [String], select: false },
    userAgent: { type: String },
    lastUsedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    /** Refreshing never extends a session beyond this time. */
    absoluteExpiresAt: { type: Date, required: true, immutable: true },
    revokedAt: { type: Date },
    revokedReason: {
      type: String,
      enum: ['logout', 'reuse', 'account'] as const,
    },
  },
  baseSchemaOptions,
);

/** An offer of staff access, accepted with a one-time link. */
export const invitationSchema = new Schema(
  {
    organizationId,
    email: { type: String, required: true, immutable: true },
    name: { type: String, required: true },
    roles: { type: [roleAssignment], required: true },
    invitedByUserId: {
      type: Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    tokenHash: { type: String, required: true, select: false },
    expiresAt: { type: Date, required: true },
    acceptedAt: { type: Date },
    revokedAt: { type: Date },
  },
  baseSchemaOptions,
);

/** A code sent to confirm an email address or phone number. */
export const verificationCodeSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    channel: {
      type: String,
      enum: ['email', 'phone'] as const,
      required: true,
    },
    /** The address the code was sent to, so a later change cannot reuse it. */
    target: { type: String, required: true, immutable: true },
    codeHash: { type: String, required: true, select: false },
    expiresAt: { type: Date, required: true },
    attempts: { type: Number, required: true, default: 0, min: 0 },
    usedAt: { type: Date },
  },
  baseSchemaOptions,
);
