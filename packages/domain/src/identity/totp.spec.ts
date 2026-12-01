import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  codeAt,
  decryptSecret,
  encryptSecret,
  generateSecret,
  matchStep,
  otpauthUri,
  stepOf,
} from './totp.js';

// RFC 6238 test vectors use the ASCII secret "12345678901234567890" and
// SHA-1. The RFC shows 8 digits; the last 6 are what an app shows.
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('one-time codes', () => {
  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
  ])('matches the RFC 6238 vector at %i seconds', (seconds, expected) => {
    expect(codeAt(RFC_SECRET, stepOf(new Date(seconds * 1000)))).toBe(expected);
  });

  it('round-trips base32', () => {
    const bytes = Buffer.from([1, 2, 3, 250, 251, 252, 0, 99]);
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
    expect(() => base32Decode('not base32!')).toThrow();
  });

  it('accepts the current code and one step either side', () => {
    const now = new Date('2026-12-01T10:00:15Z');
    const step = stepOf(now);
    for (const offset of [-1, 0, 1]) {
      expect(
        matchStep(RFC_SECRET, codeAt(RFC_SECRET, step + offset), now),
      ).toBe(step + offset);
    }
  });

  it('refuses a code from further away, and a wrong code', () => {
    const now = new Date('2026-12-01T10:00:15Z');
    const step = stepOf(now);
    expect(matchStep(RFC_SECRET, codeAt(RFC_SECRET, step + 3), now)).toBe(
      undefined,
    );
    expect(matchStep(RFC_SECRET, codeAt(RFC_SECRET, step - 3), now)).toBe(
      undefined,
    );
    expect(matchStep(RFC_SECRET, '000000', now)).toBe(undefined);
  });

  it('refuses a code whose step was already used', () => {
    const now = new Date('2026-12-01T10:00:15Z');
    const step = stepOf(now);
    const code = codeAt(RFC_SECRET, step);
    expect(matchStep(RFC_SECRET, code, now, step - 1)).toBe(step);
    expect(matchStep(RFC_SECRET, code, now, step)).toBe(undefined);
  });

  it('makes a link an authenticator app understands', () => {
    const uri = otpauthUri('ABCDEF', 'a@b.test', 'MST Venture');
    expect(uri).toContain('otpauth://totp/MST%20Venture%3Aa%40b.test');
    expect(uri).toContain('secret=ABCDEF');
    expect(uri).toContain('digits=6');
    expect(generateSecret()).toMatch(/^[A-Z2-7]{32}$/);
  });
});

describe('keeping the secret', () => {
  it('encrypts differently each time and decrypts with the right key only', () => {
    const secret = generateSecret();
    const one = encryptSecret(secret, 'key-one-key-one-key-one-key-one-0');
    const two = encryptSecret(secret, 'key-one-key-one-key-one-key-one-0');
    expect(one).not.toBe(two);
    expect(one).not.toContain(secret);
    expect(decryptSecret(one, 'key-one-key-one-key-one-key-one-0')).toBe(
      secret,
    );
    expect(() =>
      decryptSecret(one, 'key-two-key-two-key-two-key-two-0'),
    ).toThrow();
  });

  it('refuses data that was changed', () => {
    const stored = encryptSecret('SECRET', 'key-one-key-one-key-one-key-one-0');
    const tampered = `${stored.slice(0, -2)}${stored.endsWith('A') ? 'B' : 'A'}A`;
    expect(() =>
      decryptSecret(tampered, 'key-one-key-one-key-one-key-one-0'),
    ).toThrow();
  });
});
