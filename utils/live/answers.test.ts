import { describe, expect, it } from 'vitest';
import { diffAnswers, readAnswers } from './answers';
import type { LiveQuestion, ResolveRef } from './types';

function resolver(states: Record<string, { checked?: boolean; value?: string }>): ResolveRef {
  return (ref) => {
    const s = states[ref];
    if (!s) return null;
    return { checked: s.checked ?? false, value: s.value ?? '' };
  };
}

describe('readAnswers', () => {
  it('joins checked option labels with "," for choice types (single/multiple/judge)', () => {
    const questions: LiveQuestion[] = [
      {
        questionId: '1',
        index: 1,
        type: 'multiple',
        ref: null,
        options: [
          { label: 'A', ref: 'o1' },
          { label: 'B', ref: 'o2' },
          { label: 'C', ref: 'o3' },
        ],
      },
    ];
    const resolve = resolver({ o1: { checked: true }, o2: { checked: false }, o3: { checked: true } });
    expect(readAnswers(questions, resolve).get('1')).toBe('A,C');
  });

  it('reads raw text for fill/short from the question-level ref', () => {
    const questions: LiveQuestion[] = [{ questionId: '2', index: null, type: 'short', ref: 'i1', options: [] }];
    const resolve = resolver({ i1: { value: '  答案文本  ' } });
    expect(readAnswers(questions, resolve).get('2')).toBe('  答案文本  ');
  });

  it('is empty string when nothing selected, ref missing/unresolvable, or type unknown', () => {
    const questions: LiveQuestion[] = [
      { questionId: '3', index: null, type: 'single', ref: null, options: [{ label: 'A', ref: null }] },
      { questionId: '4', index: null, type: 'fill', ref: null, options: [] },
      { questionId: '5', index: null, type: 'unknown', ref: 'x', options: [] },
      { questionId: '6', index: null, type: 'fill', ref: 'missing', options: [] },
    ];
    const result = readAnswers(questions, resolver({}));
    expect(result.get('3')).toBe('');
    expect(result.get('4')).toBe('');
    expect(result.get('5')).toBe('');
    expect(result.get('6')).toBe('');
  });
});

describe('diffAnswers', () => {
  it('returns only changed entries, including newly-seen questions', () => {
    const prev = new Map([
      ['1', 'A'],
      ['2', 'x'],
    ]);
    const cur = new Map([
      ['1', 'A'],
      ['2', 'y'],
      ['3', 'z'],
    ]);
    expect(diffAnswers(prev, cur)).toEqual(
      new Map([
        ['2', 'y'],
        ['3', 'z'],
      ]),
    );
  });

  it('is empty when nothing changed', () => {
    const snap = new Map([['1', 'A']]);
    expect(diffAnswers(snap, snap).size).toBe(0);
  });
});
