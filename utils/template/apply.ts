import type { PageAnalysis, PageNavigation, Question, QuestionExtra, QuestionOption } from '../analysis';
import { defaultIsVisible } from '../page-snapshot';
import { inferType } from './infer';
import { resolvePath } from './path';
import { skeletonSignature } from './skeleton';
import { INDEX_PREFIX, LABEL_PREFIX, PROGRESS, SCORE_ANY, SCORE_SUFFIX, norm, stripText } from './text';
import type { ElementPath, Extraction, NumberRule, PageTemplate, StoredTemplate } from './types';

const NUMBER_PATTERNS: Record<NumberRule['pattern'], RegExp> = {
  prefix: INDEX_PREFIX,
  progress: PROGRESS,
  score: SCORE_ANY,
};

/** 题干元素内的图片地址（`extra.images` 用）；学习与应用共用。 */
export function stemImages(stemEl: Element): string[] {
  const out: string[] = [];
  for (const img of stemEl.querySelectorAll('img[src]')) {
    const src = img.getAttribute('src');
    if (src !== null && src.length > 0) out.push(src);
  }
  return out;
}

function firstText(root: Element, path: ElementPath): string | null {
  const el = resolvePath(root, path)[0];
  return el === undefined ? null : norm(el.textContent ?? '');
}

function numberByRule(container: Element, body: Element, rule: NumberRule): number | null {
  const text = firstText(rule.scope === 'container' ? container : body, rule.path);
  if (text === null) return null;
  const m = NUMBER_PATTERNS[rule.pattern].exec(text);
  if (m === null) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

/** 单个容器按模板抽题；结构不满足时返回 null（调用方视为模板失效）。 */
export function extractQuestion(container: Element, body: Element, tpl: PageTemplate, position: number): Question | null {
  const { question: qt } = tpl;
  const stemEl = resolvePath(container, qt.stem.path)[0];
  if (stemEl === undefined) return null;
  const stemRaw = norm(stemEl.textContent ?? '');
  const stem = stripText(stemRaw, qt.stem.strip);
  if (stem.length === 0) return null;

  const options: QuestionOption[] = [];
  const clickEls: Element[] = [];
  if (qt.options !== null) {
    const ot = qt.options;
    const items = resolvePath(container, ot.item);
    for (const [i, item] of items.entries()) {
      const textEl = resolvePath(item, ot.text.path)[0];
      const clickEl = resolvePath(item, ot.click)[0];
      if (textEl === undefined || clickEl === undefined) return null;
      const textRaw = norm(textEl.textContent ?? '');
      const text = stripText(textRaw, ot.text.strip);
      let label: string | null = null;
      if (ot.labelMode === 'prefix') label = LABEL_PREFIX.exec(textRaw)?.[1] ?? null;
      else if (ot.labelMode === 'element' && ot.label !== null) label = firstText(item, ot.label);
      if (label === null || label.length === 0) label = String.fromCharCode(65 + i);
      clickEls.push(clickEl);
      options.push({ label, text, ref: clickEl.getAttribute('data-gt') });
    }
  }

  let inputEl: Element | null = null;
  if (qt.input !== null) {
    inputEl = resolvePath(container, qt.input)[0] ?? null;
    if (inputEl === null) return null;
  }

  const typeText = qt.typeText === null ? null : firstText(container, qt.typeText);
  const type =
    inferType({ typeText, optionTexts: options.map((o) => o.text), clickEls, inputEl }) ?? qt.fallbackType;

  let index: number | null = null;
  if (qt.index !== null) {
    if ('source' in qt.index) {
      const m = INDEX_PREFIX.exec(stemRaw);
      index = m === null ? null : Number(m[1]);
    } else index = numberByRule(container, body, qt.index);
  }
  if (index === null || !Number.isFinite(index)) index = position + 1;

  let score: number | null = null;
  if (qt.score !== null) {
    if ('source' in qt.score) {
      const m = SCORE_SUFFIX.exec(stemRaw);
      score = m === null ? null : Number(m[1]);
    } else score = numberByRule(container, body, qt.score);
    if (score !== null && !Number.isFinite(score)) score = null;
  }

  let answer: string | null = null;
  if (qt.answer !== null) {
    const raw = firstText(container, qt.answer.path);
    if (raw !== null) {
      const stripped = stripText(raw, qt.answer.strip);
      answer = stripped.length > 0 ? stripped : null;
    }
  }

  const extra: QuestionExtra = {};
  for (const [key, rule] of Object.entries(qt.extra)) {
    const raw = firstText(container, rule.path);
    if (raw === null) continue;
    const value = stripText(raw, rule.strip);
    if (value.length > 0) extra[key] = value;
  }
  if (qt.images) {
    const images = stemImages(stemEl);
    if (images.length > 0) extra.images = images;
  }

  const ref = inputEl?.getAttribute('data-gt') ?? null;
  if (type === 'single' || type === 'multiple' || type === 'judge') {
    if (options.length < 2) return null;
    if (options.some((o) => o.text.length === 0 || o.ref === null)) return null;
  } else if ((type === 'fill' || type === 'short') && ref === null) return null;

  return { index, type, stem, options, score, answer, extra, ref };
}

function extractNavigation(body: Element, tpl: PageTemplate): PageNavigation {
  const { navigation: nt } = tpl;
  const single = (path: ElementPath | null): string | null => {
    if (path === null) return null;
    const [el, extra] = resolvePath(body, path);
    if (el === undefined || extra !== undefined) return null;
    return el.getAttribute('data-gt');
  };
  const nav: PageNavigation = { next: single(nt.next), prev: single(nt.prev), jumps: [] };
  if (nt.jumps !== null) {
    for (const el of resolvePath(body, nt.jumps)) {
      const ref = el.getAttribute('data-gt');
      const index = Number.parseInt(norm(el.textContent ?? ''), 10);
      if (ref !== null && Number.isFinite(index)) nav.jumps.push({ index, ref });
    }
  }
  return nav;
}

/** 候选题目容器：各模板容器路径解析结果的并集，去掉祖先也是候选的元素，按 DOM 序。 */
export function candidateContainers(body: Element, templates: StoredTemplate[]): Element[] {
  const set = new Set<Element>();
  for (const t of templates) {
    for (const el of resolvePath(body, t.body.container)) set.add(el);
  }
  const out: Element[] = [];
  for (const el of set) {
    let nested = false;
    let cur = el.parentElement;
    while (cur !== null && cur !== body) {
      if (set.has(cur)) {
        nested = true;
        break;
      }
      cur = cur.parentElement;
    }
    if (!nested) out.push(el);
  }
  out.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  return out;
}

export interface DetailedExtraction {
  extraction: Extraction;
  /** 参与抽取的容器（与 `analysis.questions` 一一对应；no-match 时为空）。 */
  containers: Element[];
}

/** `applyTemplates` 的带容器版本（学习自检用）。 */
export function applyTemplatesDetailed(
  doc: Document,
  templates: StoredTemplate[],
  isVisible: (el: Element) => boolean = defaultIsVisible,
): DetailedExtraction {
  const body = doc.body;
  if (templates.length === 0 || body === null) return { extraction: { ok: false, reason: 'no-match' }, containers: [] };
  const containers = candidateContainers(body, templates);
  if (containers.length === 0) return { extraction: { ok: false, reason: 'no-match' }, containers: [] };

  const matched: StoredTemplate[] = [];
  for (const container of containers) {
    const sig = skeletonSignature(container, isVisible);
    const tpl = templates.find((t) => t.signature === sig);
    if (tpl === undefined) return { extraction: { ok: false, reason: 'no-match' }, containers: [] };
    matched.push(tpl);
  }
  const first = matched[0];
  if (first === undefined) return { extraction: { ok: false, reason: 'no-match' }, containers: [] };

  const questions: Question[] = [];
  for (const [i, container] of containers.entries()) {
    const tpl = matched[i] ?? first;
    const q = extractQuestion(container, body, tpl.body, i);
    if (q === null) return { extraction: { ok: false, reason: 'invalid', templateId: tpl.id }, containers };
    questions.push(q);
  }

  return {
    extraction: {
      ok: true,
      templateId: first.id,
      analysis: {
        isQuizPage: true,
        reason: '命中页面模板',
        title: doc.title || null,
        questions,
        navigation: extractNavigation(body, first.body),
      } satisfies PageAnalysis,
    },
    containers,
  };
}

/**
 * 用云端下发的模板在本地抽题：容器骨架签名全部命中才算匹配；命中但结构校验失败
 * 返回 `invalid` 并带模板 id（调用方上报失败）。
 */
export function applyTemplates(
  doc: Document,
  templates: StoredTemplate[],
  isVisible: (el: Element) => boolean = defaultIsVisible,
): Extraction {
  return applyTemplatesDetailed(doc, templates, isVisible).extraction;
}
