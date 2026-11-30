import { CURRENCY_CODES } from '@mst/contracts';
import { Schema, type Connection } from 'mongoose';
import { sessionSchema, userSchema } from './identity-models.js';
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
  };
}

export type Models = ReturnType<typeof getModels>;
