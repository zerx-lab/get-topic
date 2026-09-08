import { isChoiceQuestionType, type LiveQuestion, type ResolveRef } from './types';

/**
 * 按当前 DOM 状态（经 resolveRef 抽象）计算每题的 user_answer：
 * 选择类把选中项的 label 用 "," 连接，fill/short 取输入框原文；ref 缺失或找不到元素为空串。
 */
export function readAnswers(questions: LiveQuestion[], resolveRef: ResolveRef): Map<string, string> {
  const result = new Map<string, string>();
  for (const question of questions) {
    if (isChoiceQuestionType(question.type)) {
      const labels: string[] = [];
      for (const option of question.options) {
        if (!option.ref) continue;
        if (resolveRef(option.ref)?.checked) labels.push(option.label);
      }
      result.set(question.questionId, labels.join(','));
    } else if (question.type === 'fill' || question.type === 'short') {
      const state = question.ref ? resolveRef(question.ref) : null;
      result.set(question.questionId, state?.value ?? '');
    } else {
      result.set(question.questionId, '');
    }
  }
  return result;
}

/** 与上次快照比较，只返回发生变化的题目（新出现的题目也算变化）。 */
export function diffAnswers(previous: Map<string, string>, current: Map<string, string>): Map<string, string> {
  const changed = new Map<string, string>();
  for (const [questionId, value] of current) {
    if (previous.get(questionId) !== value) changed.set(questionId, value);
  }
  return changed;
}
