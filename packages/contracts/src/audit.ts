import { z } from 'zod';
import { countryCodeSchema } from './markets.js';

export const auditEntrySchema = z.object({
  id: z.string(),
  at: z.iso.datetime(),
  countryCode: countryCodeSchema.optional(),
  /** The person who did it. Empty when nobody was signed in. */
  actorName: z.string().optional(),
  action: z.string(),
  targetType: z.string(),
  targetId: z.string(),
  summary: z.string(),
  before: z.record(z.string(), z.unknown()).optional(),
  after: z.record(z.string(), z.unknown()).optional(),
});

export const auditListSchema = z.object({
  entries: z.array(auditEntrySchema),
});

export type AuditEntry = z.infer<typeof auditEntrySchema>;
export type AuditList = z.infer<typeof auditListSchema>;
