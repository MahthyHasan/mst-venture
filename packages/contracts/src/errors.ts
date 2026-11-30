import { z } from 'zod';

/** The response shape of every failed API request. */
export const apiErrorSchema = z.object({
  error: z.object({
    /** Stable value for clients to branch on. */
    code: z.string(),
    message: z.string(),
    details: z.array(z.string()).optional(),
    requestId: z.string().optional(),
  }),
});

export type ApiErrorBody = z.infer<typeof apiErrorSchema>;
