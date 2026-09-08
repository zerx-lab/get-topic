/** 语义上就是交互控件的元素：不看样式，一律打标。 */
const SEMANTIC_SELECTOR =
  'input, textarea, select, button, a[href], label, summary, [contenteditable=""], [contenteditable="true"], [onclick], [tabindex], ' +
  '[role="radio"], [role="checkbox"], [role="option"], [role="button"], [role="tab"], [role="link"], [role="menuitem"], [role="switch"]';

/**
 * 页面用 div/span + 点击事件做出来的"按钮"没有任何语义标记，唯一线索是 `cursor: pointer`。
 * `cursor` 是继承属性，一个可点区域内所有后代都会是 pointer，所以只给区域根（父元素不是 pointer）打标，
 * 避免把按钮里的图标、文字全都变成候选。
 */
function isPointerRoot(el: Element, view: Window): boolean {
  if (view.getComputedStyle(el).cursor !== 'pointer') return false;
  const parent = el.parentElement;
  return parent === null || view.getComputedStyle(parent).cursor !== 'pointer';
}

/**
 * 给页面上可交互元素打稳定编号（data-gt），用于抽题结果与远程作答回填时定位 DOM。
 * 候选 = 语义交互元素 ∪ `cursor: pointer` 区域根元素。
 * 已有编号的元素保留原值，只给未编号的元素分配递增新编号（不与已有编号冲突）。
 * 返回当前带编号的交互元素总数。
 */
export function stampRefs(doc: Document): number {
  const view = doc.defaultView;
  const semantic = new Set<Element>(doc.querySelectorAll(SEMANTIC_SELECTOR));
  const elements: HTMLElement[] = [];
  for (const el of doc.body?.querySelectorAll<HTMLElement>('*') ?? []) {
    if (semantic.has(el) || (view !== null && isPointerRoot(el, view))) elements.push(el);
  }

  let next =
    elements.reduce((max, el) => {
      const raw = el.getAttribute('data-gt');
      const n = raw === null ? Number.NaN : Number(raw);
      return Number.isFinite(n) && n > max ? n : max;
    }, 0) + 1;

  for (const el of elements) {
    if (!el.hasAttribute('data-gt')) {
      el.setAttribute('data-gt', String(next));
      next += 1;
    }
  }

  return elements.length;
}
