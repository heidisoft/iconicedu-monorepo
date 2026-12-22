import { describe, expect, it } from 'vitest';
import { isEmailShape } from './email';

describe('isEmailShape', () => {
  it('accepts ordinary addresses', () => {
    for (const value of ['a@b.co', 'first.last+tag@mail.example.org'])
      expect(isEmailShape(value)).toBe(true);
  });

  it('refuses anything without one @ and a dotted domain', () => {
    for (const value of [
      '',
      'a',
      '@b.co',
      'a@',
      'a@b',
      'a@b.',
      'a@.co',
      'a@@b.co',
      'a@b@c.co',
      'a b@c.co',
    ])
      expect(isEmailShape(value)).toBe(false);
  });

  it('stays fast on a long hostile input', () => {
    const started = Date.now();
    expect(isEmailShape(`a@${'.'.repeat(250)}`)).toBe(false);
    expect(isEmailShape(`${'a@'.repeat(5000)}`)).toBe(false);
    expect(Date.now() - started).toBeLessThan(50);
  });
});
