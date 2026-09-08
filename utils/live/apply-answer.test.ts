import { describe, expect, it } from 'vitest';
import { planApplyAnswer } from './apply-answer';

describe('planApplyAnswer', () => {
  it('single: clicks only the target option when it is not already checked', () => {
    const options = [
      { label: 'A', ref: 'a', checked: false },
      { label: 'B', ref: 'b', checked: true },
    ];
    expect(planApplyAnswer({ type: 'single', ref: null, options, value: null, answer: 'A' })).toEqual([
      { kind: 'click', ref: 'a' },
    ]);
  });

  it('single/judge: no-op when the target option is already checked', () => {
    const options = [{ label: 'A', ref: 'a', checked: true }];
    expect(planApplyAnswer({ type: 'judge', ref: null, options, value: null, answer: 'A' })).toEqual([]);
  });

  it('single: no-op when the target option has no ref', () => {
    const options = [{ label: 'A', ref: null, checked: false }];
    expect(planApplyAnswer({ type: 'single', ref: null, options, value: null, answer: 'A' })).toEqual([]);
  });

  it('single: no-op when the answer does not match any known option', () => {
    const options = [{ label: 'A', ref: 'a', checked: false }];
    expect(planApplyAnswer({ type: 'single', ref: null, options, value: null, answer: 'Z' })).toEqual([]);
  });

  it('multiple: toggles only the options whose checked state disagrees with the expectation', () => {
    const options = [
      { label: 'A', ref: 'a', checked: true }, // 期望选中，已选中 → 不动
      { label: 'B', ref: 'b', checked: true }, // 期望不选，已选中 → 点击取消
      { label: 'C', ref: 'c', checked: false }, // 期望选中，未选中 → 点击选中
    ];
    const actions = planApplyAnswer({ type: 'multiple', ref: null, options, value: null, answer: 'A,C' });
    expect(actions).toEqual([
      { kind: 'click', ref: 'b' },
      { kind: 'click', ref: 'c' },
    ]);
  });

  it('multiple: clearing the answer unchecks every currently-checked option', () => {
    const options = [
      { label: 'A', ref: 'a', checked: true },
      { label: 'B', ref: 'b', checked: false },
    ];
    expect(planApplyAnswer({ type: 'multiple', ref: null, options, value: null, answer: '' })).toEqual([
      { kind: 'click', ref: 'a' },
    ]);
  });

  it('fill/short: writes the value only when it differs from the current one', () => {
    expect(planApplyAnswer({ type: 'short', ref: 'i1', options: [], value: '旧答案', answer: '新答案' })).toEqual([
      { kind: 'setValue', ref: 'i1', value: '新答案' },
    ]);
    expect(planApplyAnswer({ type: 'fill', ref: 'i1', options: [], value: '一致', answer: '一致' })).toEqual([]);
  });

  it('fill/short: no-op without a ref', () => {
    expect(planApplyAnswer({ type: 'fill', ref: null, options: [], value: null, answer: 'x' })).toEqual([]);
  });
});
