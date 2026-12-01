import { z } from 'zod';
import { roleAssignmentSchema } from './roles.js';

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

/** Lower case, so that one address cannot create two accounts. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email('Enter a valid email address'));

/**
 * International format, stored as +<country code><number>. Buyers can be in any
 * country, so a local number without a country code is not accepted.
 */
export const phoneSchema = z
  .string()
  .trim()
  .max(32)
  .transform((value) => value.replace(/[\s().-]/g, '').replace(/^00/, '+'))
  .pipe(
    z
      .string()
      .regex(
        /^\+[1-9]\d{7,14}$/,
        'Enter the phone number with its country code, such as +94771234567',
      ),
  );

const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH);

export const registerRequestSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(100),
    email: emailSchema.optional(),
    phone: phoneSchema.optional(),
    password: newPasswordSchema,
  })
  .refine((value) => value.email ?? value.phone, {
    message: 'Give an email address or a phone number',
    path: ['email'],
  });

export const loginRequestSchema = z.strictObject({
  /** An email address or a phone number. */
  identifier: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  /** From the authenticator app (or a recovery code), when two-step sign-in is on. */
  mfaCode: z
    .string()
    .trim()
    .regex(/^(\d{6}|[0-9a-f]{10})$/i, 'Enter the 6-digit code')
    .optional(),
});

export const refreshRequestSchema = z.strictObject({
  refreshToken: z.string().min(1).max(200),
});

export const userSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().optional(),
  phone: z.string().optional(),
  /** Empty for customers. */
  roles: z.array(roleAssignmentSchema),
  emailVerified: z.boolean().optional(),
  phoneVerified: z.boolean().optional(),
  mfaEnabled: z.boolean().optional(),
  /** True when this staff role must set up two-step sign-in before working. */
  mfaSetupRequired: z.boolean().optional(),
});

export const tokenPairSchema = z.object({
  /** Short-lived. Send as `Authorization: Bearer <token>`. */
  accessToken: z.string(),
  accessTokenExpiresAt: z.iso.datetime(),
  /**
   * Works once: each refresh returns a new one. Using an old one signs the
   * session out, so a client must never run two refreshes at the same time.
   */
  refreshToken: z.string(),
  refreshTokenExpiresAt: z.iso.datetime(),
});

export const authResultSchema = z.object({
  user: userSchema,
  tokens: tokenPairSchema,
});

export const sessionSchema = z.object({
  id: z.string(),
  userAgent: z.string().optional(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime(),
  /** True for the session making this request. */
  current: z.boolean(),
});

export const sessionListSchema = z.object({
  sessions: z.array(sessionSchema),
});

export type RegisterRequest = z.infer<typeof registerRequestSchema>;
export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type RefreshRequest = z.infer<typeof refreshRequestSchema>;
export type User = z.infer<typeof userSchema>;
export type TokenPair = z.infer<typeof tokenPairSchema>;
export type AuthResult = z.infer<typeof authResultSchema>;
export type Session = z.infer<typeof sessionSchema>;
export type SessionList = z.infer<typeof sessionListSchema>;
