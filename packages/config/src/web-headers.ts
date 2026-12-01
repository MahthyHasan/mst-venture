/**
 * Security headers for the Next.js apps. A full script policy is not set yet:
 * Next.js needs per-request values for it (task P8-08).
 */
export function webSecurityHeaders(options: {
  production: boolean;
  /** Only the driver app may read the phone's location. */
  geolocation?: boolean;
}): { key: string; value: string }[] {
  return [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
    {
      key: 'Permissions-Policy',
      value: `camera=(), microphone=(), geolocation=${options.geolocation ? '(self)' : '()'}`,
    },
    {
      key: 'Content-Security-Policy',
      value:
        "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
    },
    ...(options.production
      ? [
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains',
          },
        ]
      : []),
  ];
}
