import { COUNTRY_CODES } from '@mst/contracts';
import { Schema } from 'mongoose';
import { baseSchemaOptions } from './schema.js';

/**
 * A record of something that happened. Entries are only ever added: no code
 * updates or deletes them, and `updatedAt` is not kept.
 */
export const auditLogSchema = new Schema(
  {
    organizationId: {
      type: Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    countryCode: { type: String, enum: COUNTRY_CODES, immutable: true },
    actorUserId: { type: Schema.Types.ObjectId, immutable: true },
    /** Dotted name such as order.cancelled or stock.updated. */
    action: { type: String, required: true, immutable: true },
    targetType: { type: String, required: true, immutable: true },
    targetId: { type: String, required: true, immutable: true },
    summary: { type: String, required: true, immutable: true },
    before: { type: Schema.Types.Mixed, immutable: true },
    after: { type: Schema.Types.Mixed, immutable: true },
  },
  { ...baseSchemaOptions, timestamps: { createdAt: true, updatedAt: false } },
);
