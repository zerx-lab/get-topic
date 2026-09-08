import type { ApplyAction } from './apply-answer';
import type { RefState, ResolveRef } from './types';

function findByRef(doc: Document, ref: string): HTMLElement | null {
  return doc.querySelector<HTMLElement>(`[data-gt="${ref}"]`);
}

/** 按 data-gt 读取元素当前状态：单选/复选看 checked，role=radio/checkbox/option 看 aria-checked/aria-selected，文本类看 value。 */
export function createDomResolver(doc: Document): ResolveRef {
  return (ref: string): RefState | null => {
    const el = findByRef(doc, ref);
    if (!el) return null;
    const checked =
      el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox')
        ? el.checked
        : el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true';
    const value = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : '';
    return { checked, value };
  };
}

export interface DomAdapter {
  /** 返回是否找到并点击了对应元素；找不到时返回 false，供调用方决定是否提示。 */
  click(ref: string): boolean;
  setValue(ref: string, value: string): void;
}

const INPUT_VALUE_SETTER = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
const TEXTAREA_VALUE_SETTER = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;

/** 执行 planApplyAnswer/buildApplyPlan 算出的操作：click 用原生 click()，写值用原生 setter + 派发 input/change。 */
export function createDomAdapter(doc: Document): DomAdapter {
  return {
    click(ref) {
      const el = findByRef(doc, ref);
      if (!el) return false;
      el.click();
      return true;
    },
    setValue(ref, value) {
      const el = findByRef(doc, ref);
      if (el instanceof HTMLInputElement) {
        INPUT_VALUE_SETTER?.call(el, value);
      } else if (el instanceof HTMLTextAreaElement) {
        TEXTAREA_VALUE_SETTER?.call(el, value);
      } else {
        return;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
  };
}

export function applyActions(actions: ApplyAction[], adapter: DomAdapter): void {
  for (const action of actions) {
    if (action.kind === 'click') adapter.click(action.ref);
    else adapter.setValue(action.ref, action.value);
  }
}
