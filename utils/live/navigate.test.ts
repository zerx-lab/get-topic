import { describe, expect, it } from 'vitest';
import { planNavigate } from './navigate';

const navigation = {
  next: '10',
  prev: null,
  jumps: [
    { index: 2, ref: '20' },
    { index: 3, ref: '21' },
  ],
};

describe('planNavigate', () => {
  it('next maps to navigation.next', () => {
    expect(planNavigate({ kind: 'next', index: 0 }, navigation)).toBe('10');
  });

  it('prev maps to navigation.prev, including null when there is no prev button', () => {
    expect(planNavigate({ kind: 'prev', index: 0 }, navigation)).toBeNull();
  });

  it('jump finds the ref matching the target index', () => {
    expect(planNavigate({ kind: 'jump', index: 3 }, navigation)).toBe('21');
  });

  it('jump returns null when no jump matches the target index', () => {
    expect(planNavigate({ kind: 'jump', index: 99 }, navigation)).toBeNull();
  });
});
