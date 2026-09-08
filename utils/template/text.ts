import type { QuestionType } from '../analysis';
import { SKIP_TAGS, defaultIsVisible } from '../page-snapshot';
import type { StripKind } from './types';

/** 空白折叠 + 掐头去尾。 */
export function norm(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** 题干前缀题号：`1.` / `第1题` / `1、` / `1)`。 */
export const INDEX_PREFIX = /^\s*(?:第\s*)?(\d+)\s*(?:[.、．:：)）]|题[.、．:：]?)\s*/;
/** 选项前缀标签：`A.` / `B、` / `1)`。 */
export const LABEL_PREFIX = /^\s*([A-Za-z]|\d{1,2})\s*[.、．:：)）]\s*/;
/** 题干末尾分值：`(2分)` / `（2.5 分）`。 */
export const SCORE_SUFFIX = /\s*[（(]\s*(\d+(?:\.\d+)?)\s*分\s*[)）]\s*$/;
/** 任意位置分值。 */
export const SCORE_ANY = /(\d+(?:\.\d+)?)\s*分/;
/** 进度 `3/20`。 */
export const PROGRESS = /(\d+)\s*\/\s*\d+/;

export const TYPE_WORDS: [RegExp, QuestionType][] = [
  [/多选/, 'multiple'],
  [/单选/, 'single'],
  [/判断/, 'judge'],
  [/填空/, 'fill'],
  [/简答|问答|论述|主观/, 'short'],
];

/** 判断题选项文本（比较前 toLowerCase、去标点）。 */
export const JUDGE_WORDS: Record<string, true> = {
  对: true,
  错: true,
  正确: true,
  错误: true,
  是: true,
  否: true,
  '√': true,
  '×': true,
  true: true,
  false: true,
  yes: true,
  no: true,
  t: true,
  f: true,
};

/** 文本映射题型；无关键词为 null。 */
export function typeFromText(text: string): QuestionType | null {
  for (const [re, type] of TYPE_WORDS) {
    if (re.test(text)) return type;
  }
  return null;
}

const STRIP_ORDER: StripKind[] = ['index', 'label', 'score'];

/** 按 index → label → score 的顺序剥掉前后缀，再 norm。 */
export function stripText(text: string, strip: StripKind[]): string {
  let s = text;
  for (const kind of STRIP_ORDER) {
    if (!strip.includes(kind)) continue;
    if (kind === 'index') s = s.replace(INDEX_PREFIX, '');
    else if (kind === 'label') s = s.replace(LABEL_PREFIX, '');
    else s = s.replace(SCORE_SUFFIX, '');
  }
  return norm(s);
}

/** `allowStrip` 的幂集，从空集到全集（按 STRIP_ORDER 稳定排序）。 */
function stripSubsets(allow: StripKind[]): StripKind[][] {
  const kinds = STRIP_ORDER.filter((k) => allow.includes(k));
  const out: StripKind[][] = [];
  const total = 1 << kinds.length;
  for (let mask = 0; mask < total; mask += 1) {
    const subset: StripKind[] = [];
    for (const [i, kind] of kinds.entries()) {
      if (mask & (1 << i)) subset.push(kind);
    }
    out.push(subset);
  }
  return out.sort((a, b) => a.length - b.length);
}

export interface TextHit {
  el: Element;
  strip: StripKind[];
}

/** 深度优先遍历 root 及其后代（跳过 SKIP_TAGS 与不可见）。 */
export function walk(root: Element, isVisible: (el: Element) => boolean, visit: (el: Element) => void): void {
  if (SKIP_TAGS[root.tagName] || !isVisible(root)) return;
  visit(root);
  for (const child of root.children) walk(child, isVisible, visit);
}

/**
 * 在 root 内找 `norm(textContent)` 经 `allowStrip` 某个子集剥离后等于 `norm(value)` 的元素；
 * 取 textContent 最短者，等长取 DOM 序靠前者。找不到返回 null。
 */
export function locateText(
  root: Element,
  value: string,
  allowStrip: StripKind[],
  isVisible: (el: Element) => boolean = defaultIsVisible,
): TextHit | null {
  const target = norm(value);
  if (target.length === 0) return null;
  const subsets = stripSubsets(allowStrip);
  let best: TextHit | null = null;
  let bestLen = Number.POSITIVE_INFINITY;

  walk(root, isVisible, (el) => {
    const raw = el.textContent ?? '';
    if (raw.length >= bestLen) return;
    const normalized = norm(raw);
    if (normalized.length < target.length) return;
    for (const strip of subsets) {
      if (stripText(normalized, strip) !== target) continue;
      best = { el, strip };
      bestLen = raw.length;
      return;
    }
  });

  return best;
}

/**
 * 在 root 内找文本满足 `pred` 的最短元素（等长取 DOM 序靠前）；用于题号/分值/题型等
 * 非精确文本定位。
 */
export function locateBy(
  root: Element,
  pred: (text: string) => boolean,
  isVisible: (el: Element) => boolean = defaultIsVisible,
): Element | null {
  let best: Element | null = null;
  let bestLen = Number.POSITIVE_INFINITY;
  walk(root, isVisible, (el) => {
    const raw = el.textContent ?? '';
    if (raw.length >= bestLen) return;
    if (!pred(norm(raw))) return;
    best = el;
    bestLen = raw.length;
  });
  return best;
}

/** 去掉标点后小写；判断题选项比较用。 */
export function judgeKey(text: string): string {
  return norm(text)
    .toLowerCase()
    .replace(/[\s.。,，、!！?？:：;；()（）\[\]【】'"“”‘’]/g, '');
}
