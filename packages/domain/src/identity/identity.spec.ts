import { SignJWT, UnsecuredJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './passwords.js';
import {
  ACCESS_TOKEN_SECONDS,
  AccessTokens,
  createRefreshToken,
  parseRefreshToken,
} from './tokens.js';

describe('passwords', () => {
  it('stores a salted Argon2id hash', async () => {
    const [first, second] = await Promise.all([
      hashPassword('correct horse battery'),
      hashPassword('correct horse battery'),
    ]);

    expect(first).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(first).not.toBe(second);
    expect(first).not.toContain('correct horse');
  });

  it('accepts only the right password', async () => {
    const stored = await hashPassword('correct horse battery');

    expect(await verifyPassword(stored, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(stored, 'correct horse batterY')).toBe(false);
  });

  it('fails when there is no account', async () => {
    expect(await verifyPassword(undefined, 'anything at all')).toBe(false);
    expect(
      await verifyPassword(undefined, 'placeholder for unknown accounts'),
    ).toBe(false);
  });

  it('treats two encodings of the same text as equal', async () => {
    const stored = await hashPassword('café password');

    expect(await verifyPassword(stored, 'café password')).toBe(true);
  });
});

describe('access tokens', () => {
  const secret = 'test-secret-test-secret-test-secret';
  const tokens = new AccessTokens(secret);
  const claims = { userId: 'a'.repeat(24), sessionId: 'b'.repeat(24) };
  const now = new Date('2026-12-01T00:00:00Z');
  const later = (seconds: number) => new Date(now.getTime() + seconds * 1000);

  it('round-trips until it expires', async () => {
    const { token } = await tokens.issue(claims, now);

    await expect(
      tokens.verify(token, later(ACCESS_TOKEN_SECONDS - 1)),
    ).resolves.toEqual(claims);
    await expect(
      tokens.verify(token, later(ACCESS_TOKEN_SECONDS + 1)),
    ).resolves.toBeUndefined();
  });

  it('refuses a token signed with another secret', async () => {
    const other = new AccessTokens('another-secret-another-secret-123');
    const { token } = await other.issue(claims, now);

    await expect(tokens.verify(token, now)).resolves.toBeUndefined();
  });

  it('refuses a changed token', async () => {
    const { token } = await tokens.issue(claims, now);
    const [header, , signature] = token.split('.');
    const forged = Buffer.from(
      JSON.stringify({ sub: 'c'.repeat(24), sid: claims.sessionId }),
    ).toString('base64url');

    await expect(
      tokens.verify(`${header}.${forged}.${signature}`, now),
    ).resolves.toBeUndefined();
  });

  it('refuses an unsigned token', async () => {
    const token = new UnsecuredJWT({ sid: claims.sessionId })
      .setSubject(claims.userId)
      .setIssuer('mst-api')
      .setAudience('mst')
      .setExpirationTime(later(60))
      .encode();

    await expect(tokens.verify(token, now)).resolves.toBeUndefined();
  });

  it('refuses a token made for another audience', async () => {
    const token = await new SignJWT({ sid: claims.sessionId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(claims.userId)
      .setIssuer('mst-api')
      .setAudience('tracking-link')
      .setExpirationTime(later(60))
      .sign(new TextEncoder().encode(secret));

    await expect(tokens.verify(token, now)).resolves.toBeUndefined();
  });
});

describe('refresh tokens', () => {
  const sessionId = 'd'.repeat(24);

  it('is random and keeps only a hash', () => {
    const first = createRefreshToken(sessionId);
    const second = createRefreshToken(sessionId);

    expect(first.token).not.toBe(second.token);
    expect(first.token).not.toContain(first.hash);
    expect(parseRefreshToken(first.token)).toEqual({
      sessionId,
      hash: first.hash,
    });
  });

  it.each(['', 'abc', `${sessionId}.short`, `nope.${'a'.repeat(43)}`])(
    'refuses %j',
    (value) => {
      expect(parseRefreshToken(value)).toBeUndefined();
    },
  );
});
