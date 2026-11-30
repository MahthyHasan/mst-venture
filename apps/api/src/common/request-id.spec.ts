import { resolveRequestId } from './request-id.js';

describe('resolveRequestId', () => {
  it('keeps a well-formed ID', () => {
    expect(resolveRequestId('order-123.a_b')).toBe('order-123.a_b');
  });

  it.each([undefined, '', 'has space', 'line\nbreak', 'x'.repeat(129)])(
    'replaces %j',
    (value) => {
      expect(resolveRequestId(value)).toMatch(/^[0-9a-f-]{36}$/);
    },
  );
});
