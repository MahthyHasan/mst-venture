import { createHmac, timingSafeEqual } from 'node:crypto';

/** How long a link the recipient follows a delivery with keeps working. */
export const TRACKING_LINK_HOURS = 24;

const sign = (secret: string, orderId: string, expires: number) =>
  createHmac('sha256', secret)
    .update(`track.${orderId}.${expires}`)
    .digest('base64url')
    .slice(0, 27);

/**
 * A link token is the order, an expiry time and a signature, so the server
 * keeps nothing for it and anyone who changes a character of it gets nothing.
 */
export function makeTrackingToken(
  secret: string,
  orderId: string,
  expiresAt: Date,
): string {
  const expires = Math.floor(expiresAt.getTime() / 1000);
  return `${orderId}.${expires.toString(36)}.${sign(secret, orderId, expires)}`;
}

/** The order a token is for, or nothing when it is forged or has expired. */
export function readTrackingToken(
  secret: string,
  token: string,
  now: Date,
): { orderId: string; expiresAt: Date } | undefined {
  const match = /^([0-9a-f]{24})\.([0-9a-z]{1,10})\.([A-Za-z0-9_-]{27})$/.exec(
    token,
  );
  if (!match) return undefined;
  const [, orderId, encoded, signature] = match as unknown as [
    string,
    string,
    string,
    string,
  ];
  const expires = parseInt(encoded, 36);
  const expected = Buffer.from(sign(secret, orderId, expires));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return undefined;
  }
  const expiresAt = new Date(expires * 1000);
  return expiresAt.getTime() > now.getTime()
    ? { orderId, expiresAt }
    : undefined;
}

/** Straight-line distance between two points, in metres. */
export function distanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * 6_371_000 * Math.asin(Math.sqrt(h)));
}
