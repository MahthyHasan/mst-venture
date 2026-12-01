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
