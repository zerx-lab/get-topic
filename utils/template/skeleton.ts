import { djb2 } from '../live/fingerprint';
import { SKIP_TAGS, defaultIsVisible } from '../page-snapshot';

/** class 名里含这些词的视为交互状态（选中/悬停/错误…），不参与结构比较。 */
const STATE_WORDS = [
  'active',
  'selected',
  'checked',
  'current',
  'focus',
  'hover',
  'disabled',
  'answered',
  'correct',
  'wrong',
  'error',
  'open',
  'show',
  'hidden',
  'visible',
];

function isStateClass(cls: string): boolean {
  const lower = cls.toLowerCase();
  return STATE_WORDS.some((w) => lower.includes(w));
}

/**
 * 元素 class 的结构化形态：数字折成 `#`（`question-12` 与 `question-13` 相同）、
 * 丢掉状态类、排序去重。
 */
export function normalizeClasses(el: Element): string[] {
  const out = new Set<string>();
  for (const cls of el.classList) {
    if (isStateClass(cls)) continue;
    out.add(cls.replace(/\d+/g, '#'));
  }
  return [...out].sort();
}

/** 结构签名与路径匹配共用的子元素过滤：元素节点、非跳过标签、可见。 */
export function structuralChildren(el: Element, isVisible: (el: Element) => boolean): Element[] {
  const out: Element[] = [];
  for (const child of el.children) {
    if (SKIP_TAGS[child.tagName]) continue;
    if (!isVisible(child)) continue;
    out.push(child);
  }
  return out;
}

/**
 * 递归骨架串：`tag[.cls...](child,child,...)`；连续相同的子骨架折叠成一个并加 `*`
 * （4 个选项与 5 个选项同签名）。文本、id、属性一律不参与。
 */
export function skeleton(el: Element, isVisible: (el: Element) => boolean = defaultIsVisible): string {
  let s = el.tagName.toLowerCase();
  const cls = normalizeClasses(el);
  if (cls.length > 0) s += `.${cls.join('.')}`;
  const children = structuralChildren(el, isVisible);
  if (children.length === 0) return s;

  const parts: string[] = [];
  let prev: string | null = null;
  let repeated = false;
  for (const child of children) {
    const sk = skeleton(child, isVisible);
    if (sk === prev) {
      repeated = true;
      continue;
    }
    if (prev !== null) parts.push(repeated ? `${prev}*` : prev);
    prev = sk;
    repeated = false;
  }
  if (prev !== null) parts.push(repeated ? `${prev}*` : prev);

  return `${s}(${parts.join(',')})`;
}

/** 元素结构签名：骨架串的 djb2（`${len}:${hash36}`）。 */
export function skeletonSignature(el: Element, isVisible: (el: Element) => boolean = defaultIsVisible): string {
  return djb2(skeleton(el, isVisible));
}
