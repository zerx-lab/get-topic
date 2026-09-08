import type { QuestionType } from '../analysis';
import { JUDGE_WORDS, judgeKey, typeFromText } from './text';

export interface InferInput {
  typeText: string | null;
  optionTexts: string[];
  clickEls: Element[];
  inputEl: Element | null;
}

function controlOf(el: Element): Element | null {
  if (el.matches('input, [role]')) return el;
  return el.querySelector('input, [role]');
}

/**
 * 题型推断：题型文字 → 判断题词表 → 控件类型（checkbox/radio）→ 输入框类型；
 * 都判不出为 null，由模板的 fallbackType 兜底。
 */
export function inferType({ typeText, optionTexts, clickEls, inputEl }: InferInput): QuestionType | null {
  if (typeText !== null && typeText.length > 0) {
    const t = typeFromText(typeText);
    if (t !== null) return t;
  }

  if (optionTexts.length > 0) {
    if (optionTexts.length === 2 && optionTexts.every((t) => JUDGE_WORDS[judgeKey(t)])) return 'judge';
    let multiple = false;
    let single = false;
    for (const el of clickEls) {
      const ctl = controlOf(el);
      if (ctl === null) continue;
      const type = ctl.getAttribute('type')?.toLowerCase();
      const role = ctl.getAttribute('role')?.toLowerCase();
      if ((ctl.tagName === 'INPUT' && type === 'checkbox') || role === 'checkbox') multiple = true;
      else if ((ctl.tagName === 'INPUT' && type === 'radio') || role === 'radio' || role === 'option') single = true;
    }
    if (multiple) return 'multiple';
    if (single) return 'single';
    return null;
  }

  if (inputEl !== null) {
    if (inputEl.tagName === 'TEXTAREA' || inputEl.hasAttribute('contenteditable')) return 'short';
    if (inputEl.tagName === 'INPUT') return 'fill';
  }

  return null;
}
