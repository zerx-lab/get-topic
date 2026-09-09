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

export interface Candidate {
  el: Element;
  /** 其容器路径解析出该元素的模板下标（`templates` 数组序，升序）。 */
  owners: number[];
}

/** 候选题目容器：各模板容器路径解析结果中可见元素的并集，去掉祖先也是候选的元素，按 DOM 序。 */
export function candidateContainers(
  body: Element,
  templates: StoredTemplate[],
  isVisible: (el: Element) => boolean,
): Candidate[] {
  const owners = new Map<Element, number[]>();
  for (const [i, t] of templates.entries()) {
    for (const el of resolvePath(body, t.body.container)) {
      if (!isVisible(el)) continue;
      const list = owners.get(el);
      if (list === undefined) owners.set(el, [i]);
      else list.push(i);
    }
  }
  const out: Candidate[] = [];
  for (const [el, list] of owners) {
    let nested = false;
    let cur = el.parentElement;
    while (cur !== null && cur !== body) {
      if (owners.has(cur)) {
        nested = true;
        break;
      }
      cur = cur.parentElement;
    }
    if (!nested) out.push({ el, owners: list });
  }
  out.sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  return out;
}

export interface ContainerMatch {
  container: Element;
  template: StoredTemplate;
  /** signature = 骨架签名命中；structure = 签名不同但按模板路径仍能抽出连贯的题。 */
  via: 'signature' | 'structure';
}

export interface DetailedExtraction {
  extraction: Extraction;
  /** 可见候选容器，DOM 序（no-match 时可能非空：用于诊断）。 */
  containers: Element[];
  /** 与 `containers` 一一对应；未匹配位置为 null。 */
  matches: (ContainerMatch | null)[];
}

/** 结构兜底的连贯性门槛：选项文本两两不同，且题干不等于任一选项（防止错模板抽出垃圾）。 */
function coherent(q: Question): boolean {
  const seen = new Set<string>();
  for (const o of q.options) {
    const t = norm(o.text);
    if (t === q.stem || seen.has(t)) return false;
    seen.add(t);
  }
  return true;
}

/**
 * `applyTemplates` 的带容器版本（学习自检与诊断日志用）。每个可见候选容器先按骨架签名
 * 匹配最热模板；签名不命中或抽不出题时按「解析出它的模板 → 其余模板」顺序结构兜底。
 */
export function applyTemplatesDetailed(
  doc: Document,
  templates: StoredTemplate[],
  isVisible: (el: Element) => boolean = defaultIsVisible,
): DetailedExtraction {
  const body = doc.body;
  const empty: DetailedExtraction = { extraction: { ok: false, reason: 'no-match' }, containers: [], matches: [] };
  if (templates.length === 0 || body === null) return empty;
  const candidates = candidateContainers(body, templates, isVisible);
  if (candidates.length === 0) return empty;
  const containers = candidates.map((c) => c.el);

  const bySig = new Map<string, StoredTemplate>();
  for (const t of templates) if (!bySig.has(t.signature)) bySig.set(t.signature, t);

  const matches: (ContainerMatch | null)[] = [];
  const questions: Question[] = [];
  let invalidId: string | null = null;
  for (const [i, c] of candidates.entries()) {
    const tier1 = bySig.get(skeletonSignature(c.el, isVisible));
    let match: ContainerMatch | null = null;
    if (tier1 !== undefined) {
      const q = extractQuestion(c.el, body, tier1.body, i);
      if (q !== null) {
        match = { container: c.el, template: tier1, via: 'signature' };
        questions.push(q);
      }
    }
    if (match === null) {
      const tried = new Set<StoredTemplate>();
      if (tier1 !== undefined) tried.add(tier1);
      const order = c.owners.map((idx) => templates[idx]).concat(templates);
      for (const t of order) {
        if (t === undefined || tried.has(t)) continue;
        tried.add(t);
        const q = extractQuestion(c.el, body, t.body, i);
        if (q === null || !coherent(q)) continue;
        match = { container: c.el, template: t, via: 'structure' };
        questions.push(q);
        break;
      }
    }
    if (match === null && tier1 !== undefined && invalidId === null) invalidId = tier1.id;
    matches.push(match);
  }

  const first = matches[0];
  if (first === undefined || first === null || matches.some((m) => m === null)) {
    return {
      extraction: invalidId === null ? { ok: false, reason: 'no-match' } : { ok: false, reason: 'invalid', templateId: invalidId },
      containers,
      matches,
    };
  }

  return {
    extraction: {
      ok: true,
      templateId: first.template.id,
      analysis: {
        isQuizPage: true,
        reason: '命中页面模板',
        title: doc.title || null,
        questions,
        navigation: extractNavigation(body, first.template.body),
      } satisfies PageAnalysis,
    },
    containers,
    matches,
  };
}

/**
 * 用云端下发的模板在本地抽题：全部可见候选容器都匹配（签名命中或结构兜底）才算匹配；
 * 签名命中却抽不出题且无其他模板可救时返回 `invalid` 并带模板 id（调用方上报失败）。
 */
export function applyTemplates(
  doc: Document,
  templates: StoredTemplate[],
  isVisible: (el: Element) => boolean = defaultIsVisible,
): Extraction {
  return applyTemplatesDetailed(doc, templates, isVisible).extraction;
}
