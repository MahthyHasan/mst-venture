import { describe, expect, it } from 'vitest';
import { emailSchema, phoneSchema, registerRequestSchema } from './auth.js';

describe('sign-in identifiers', () => {
  it('normalizes an email address', () => {
    expect(emailSchema.parse('  Nimal@Example.COM ')).toBe('nimal@example.com');
  });

  it.each([
    ['+94 77 123 4567', '+94771234567'],
    ['0094-77-123-4567', '+94771234567'],
    ['+974 (3312) 3456', '+97433123456'],
  ])('normalizes the phone number %s', (input, expected) => {
    expect(phoneSchema.parse(input)).toBe(expected);
  });

  it.each(['0771234567', '+0771234567', '+94abc', '+12', ''])(
    'refuses the phone number %j',
    (input) => {
      expect(phoneSchema.safeParse(input).success).toBe(false);
    },
  );
});

describe('registration', () => {
  const valid = {
    name: 'Nimal',
    email: 'nimal@example.com',
    password: 'a-long-password',
  };

  it('needs an email address or a phone number', () => {
    const { email: _email, ...rest } = valid;

    expect(registerRequestSchema.safeParse(rest).success).toBe(false);
    expect(
      registerRequestSchema.safeParse({ ...rest, phone: '+94771234567' })
        .success,
    ).toBe(true);
  });

  it('refuses a short password', () => {
    expect(
      registerRequestSchema.safeParse({ ...valid, password: 'short' }).success,
    ).toBe(false);
  });

  it('refuses extra fields such as a role', () => {
    expect(
      registerRequestSchema.safeParse({ ...valid, role: 'admin' }).success,
    ).toBe(false);
  });
});
