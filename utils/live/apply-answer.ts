import type { QuestionType } from '../agent/types';
import { isChoiceQuestionType, type LiveQuestion, type ResolveRef } from './types';

export interface OptionState {
  label: string;
  ref: string | null;
  checked: boolean;
}

export type ApplyAction = { kind: 'click'; ref: string } | { kind: 'setValue'; ref: string; value: string };

/**
 * 纯决策：给定题目当前状态与目标答案，计算需要执行的 DOM 操作；不接触 DOM。
 * - single/judge：只点击目标 label 对应的元素，且仅当它当前未选中（单选/判断具有互斥语义，点一下即可）。
 * - multiple：逐项比较期望选中状态与当前 checked，不一致才点击（checkbox 点击是切换而非置位）。
 * - fill/short：目标文本与当前值不同才写入；ref 缺失不产生操作。
 */
export function planApplyAnswer(params: {
  type: QuestionType;
  ref: string | null;
  options: OptionState[];
  value: string | null;
  answer: string;
}): ApplyAction[] {
  const { type, ref, options, value, answer } = params;

  if (isChoiceQuestionType(type)) {
    const expected = new Set(answer === '' ? [] : answer.split(','));

    if (type === 'multiple') {
      const actions: ApplyAction[] = [];
      for (const option of options) {
        if (!option.ref) continue;
        if (expected.has(option.label) !== option.checked) actions.push({ kind: 'click', ref: option.ref });
      }
      return actions;
    }

    const target = options.find((option) => expected.has(option.label));
    if (target?.ref && !target.checked) return [{ kind: 'click', ref: target.ref }];
    return [];
  }

  if ((type === 'fill' || type === 'short') && ref && value !== answer) {
    return [{ kind: 'setValue', ref, value: answer }];
  }

  return [];
}

/** 结合 resolveRef 读取题目当前 DOM 状态，再交给 planApplyAnswer 决策；本身仍不直接操作 DOM。 */
export function buildApplyPlan(question: LiveQuestion, answer: string, resolveRef: ResolveRef): ApplyAction[] {
  const options: OptionState[] = question.options.map((option) => ({
    label: option.label,
    ref: option.ref,
    checked: option.ref ? (resolveRef(option.ref)?.checked ?? false) : false,
  }));
  const value = question.ref ? (resolveRef(question.ref)?.value ?? null) : null;
  return planApplyAnswer({ type: question.type, ref: question.ref, options, value, answer });
}
