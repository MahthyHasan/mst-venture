import { Schema, type SchemaOptions } from 'mongoose';
import { COUNTRY_CODES } from './countries.js';

/**
 * Options every schema uses. Unknown fields are rejected, and collections and
 * indexes are created by migrations only.
 */
export const baseSchemaOptions = {
  strict: 'throw',
  timestamps: true,
  autoIndex: false,
  autoCreate: false,
} as const satisfies SchemaOptions;

/** Fields carried by every operational record so that queries can be scoped. */
export const tenantFields = {
  organizationId: {
    type: Schema.Types.ObjectId,
    required: true,
    immutable: true,
  },
  countryCode: {
    type: String,
    enum: COUNTRY_CODES,
    required: true,
    immutable: true,
  },
} as const;
