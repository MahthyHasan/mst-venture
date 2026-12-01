import { ADDRESS_LABELS, COUNTRY_CODES } from '@mst/contracts';
import { Schema } from 'mongoose';
import { baseSchemaOptions } from './schema.js';

const text = { type: String, required: true } as const;
const organizationId = {
  type: Schema.Types.ObjectId,
  required: true,
  immutable: true,
} as const;

/** A delivery address a customer has saved. Belongs to one customer. */
export const addressSchema = new Schema(
  {
    organizationId,
    userId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    label: { type: String, enum: ADDRESS_LABELS, required: true },
    recipientName: text,
    recipientPhone: text,
    countryCode: { type: String, enum: COUNTRY_CODES, required: true },
    areaCode: text,
    line: text,
    postalCode: { type: String },
    zone: { type: String },
    street: { type: String },
    building: { type: String },
    unit: { type: String },
    coordinates: {
      lat: { type: Number, min: -90, max: 90 },
      lng: { type: Number, min: -180, max: 180 },
    },
    instructions: { type: String },
    isDefault: { type: Boolean, required: true, default: false },
  },
  baseSchemaOptions,
);

export const contactMessageSchema = new Schema(
  {
    organizationId,
    name: text,
    email: text,
    phone: { type: String },
    message: text,
  },
  { ...baseSchemaOptions, timestamps: { createdAt: true, updatedAt: false } },
);

/** One request to reset a password: a code, then a one-time token. */
export const passwordResetSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true, immutable: true },
    /** Hash of the 6-digit code. The code itself is never stored. */
    codeHash: { type: String, required: true, select: false },
    expiresAt: { type: Date, required: true },
    attempts: { type: Number, required: true, default: 0, min: 0 },
    usedAt: { type: Date },
    resetTokenHash: { type: String, select: false },
    resetTokenExpiresAt: { type: Date },
    consumedAt: { type: Date },
  },
  baseSchemaOptions,
);
