import { z } from 'zod';

export const checkStatusSchema = z.enum(['up', 'down']);

export const healthReportSchema = z.object({
  status: z.enum(['ok', 'error']),
  checks: z.record(z.string(), z.object({ status: checkStatusSchema })),
});

export const liveReportSchema = z.object({ status: z.literal('ok') });

export type CheckStatus = z.infer<typeof checkStatusSchema>;
export type HealthReport = z.infer<typeof healthReportSchema>;
export type LiveReport = z.infer<typeof liveReportSchema>;
