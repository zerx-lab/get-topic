import type { PageAnalysis, Question, QuestionOption } from '../analysis';
import { defaultIsVisible } from '../page-snapshot';
import { applyTemplatesDetailed, stemImages } from './apply';
import { buildPath, generalizeAll, generalizeLast, pathKey, sameShape, stepOf } from './path';
import { skeletonSignature } from './skeleton';
import {
  INDEX_PREFIX,
  LABEL_PREFIX,
  PROGRESS,
  SCORE_ANY,
  SCORE_SUFFIX,
  locateBy,
  locateText,
  norm,
  typeFromText,
} from './text';
import type {
  ElementPath,
  NavigationTemplate,
  NumberRule,
  OptionTemplate,
  PageTemplate,
  QuestionTemplate,
  StoredTemplate,
  StripKind,
  TextRule,
} from './types';

type Visible = (el: Element) => boolean;

function byRef(doc: Document, ref: string | null): Element | null {
  if (ref === null || ref.length === 0) return null;
  return doc.querySelector(`[data-gt="${ref.replace(/["\\]/g, '\\$&')}"]`);
}

/** 最近公共祖先；任一为 null 或不同树返回 null。 */
function lca(elements: (Element | null)[]): Element | null {
  let acc: Element | null = null;
  for (const el of elements) {
    if (el === null) return null;
    if (acc === null) {
      acc = el;
      continue;
    }
    const chain = new Set<Element>();
    for (let cur: Element | null = acc; cur !== null; cur = cur.parentElement) chain.add(cur);
    let cur: Element | null = el;
    while (cur !== null && !chain.has(cur)) cur = cur.parentElement;
    if (cur === null) return null;
    acc = cur;
  }
  return acc;
}

function numberRule(
  container: Element,
  body: Element,
  re: RegExp,
  pattern: NumberRule['pattern'],
  want: number,
  isVisible: Visible,
): NumberRule | null {
  const pred = (text: string) => {
    const m = re.exec(text);
    return m !== null && Number(m[1]) === want;
  };
  const inContainer = locateBy(container, pred, isVisible);
  if (inContainer !== null) {
    const path = buildPath(container, inContainer);
    if (path !== null) return { path, scope: 'container', pattern };
  }
  if (pattern === 'prefix') return null;
  const inPage = locateBy(body, pred, isVisible);
  if (inPage === null) return null;
  const path = buildPath(body, inPage);
  return path === null ? null : { path, scope: 'page', pattern };
}

interface OptionHit {
  option: QuestionOption;
  item: Element;
  textEl: Element;
  clickEl: Element;
  strip: StripKind[];
}

function learnOptions(container: Element, q: Question, clickEls: Element[], isVisible: Visible): OptionTemplate | null {
  const hits: OptionHit[] = [];
  for (const [i, option] of q.options.entries()) {
    const clickEl = clickEls[i];
    if (clickEl === undefined) return null;
    const hit = locateText(container, option.text, ['label'], isVisible);
    if (hit === null) return null;
    const item = lca([clickEl, hit.el]);
    if (item === null || item === container) return null;
    hits.push({ option, item, textEl: hit.el, clickEl, strip: hit.strip });
  }
  const first = hits[0];
  if (first === undefined) return null;

  const parent = first.item.parentElement;
  const shape = stepOf(first.item);
  const textPath = buildPath(first.item, first.textEl);
  const clickPath = buildPath(first.item, first.clickEl);
  if (parent === null || textPath === null || clickPath === null) return null;
  const textKey = pathKey(textPath);
  const clickKey = pathKey(clickPath);
  const stripKey = first.strip.join(',');
  for (const [i, h] of hits.entries()) {
    if (i === 0) continue;
    if (h.item === hits[i - 1]?.item || h.item.parentElement !== parent || !sameShape(stepOf(h.item), shape)) return null;
    const tp = buildPath(h.item, h.textEl);
    const cp = buildPath(h.item, h.clickEl);
    if (tp === null || cp === null || pathKey(tp) !== textKey || pathKey(cp) !== clickKey) return null;
    if (h.strip.join(',') !== stripKey) return null;
  }

  let labelMode: OptionTemplate['labelMode'] | null = null;
  let labelPath: ElementPath | null = null;
  const prefixOk = hits.every((h) => {
    if (!h.strip.includes('label')) return false;
    const m = LABEL_PREFIX.exec(norm(h.textEl.textContent ?? ''));
    return m !== null && m[1] === h.option.label;
  });
  if (prefixOk) labelMode = 'prefix';
  else {
    let key: string | null = null;
    const elementOk = hits.every((h) => {
      const hit = locateText(h.item, h.option.label, [], isVisible);
      if (hit === null) return false;
      const p = buildPath(h.item, hit.el);
      if (p === null) return false;
      const k = pathKey(p);
      if (key === null) {
        key = k;
        labelPath = p;
      }
      return k === key;
    });
    if (elementOk) labelMode = 'element';
    else if (hits.every((h, i) => h.option.label === String.fromCharCode(65 + i))) labelMode = 'generated';
  }
  if (labelMode === null) return null;

  const itemPath = buildPath(container, first.item);
  if (itemPath === null) return null;

  return {
    item: generalizeLast(itemPath),
    text: { path: textPath, strip: first.strip },
    labelMode,
    label: labelMode === 'element' ? labelPath : null,
    click: clickPath,
  };
}

function learnNavigation(doc: Document, analysis: PageAnalysis, isVisible: Visible): NavigationTemplate {
  const body = doc.body;
  const single = (ref: string | null): ElementPath | null => {
    const el = byRef(doc, ref);
    return el === null ? null : buildPath(body, el);
  };
  const nav: NavigationTemplate = { next: single(analysis.navigation.next), prev: single(analysis.navigation.prev), jumps: null };

  const els: Element[] = [];
  for (const j of analysis.navigation.jumps) {
    const el = byRef(doc, j.ref);
    if (el === null || !isVisible(el) || Number.parseInt(norm(el.textContent ?? ''), 10) !== j.index) return nav;
    els.push(el);
  }
  const firstJump = els[0];
  if (firstJump === undefined) return nav;
  const parent = firstJump.parentElement;
  const shape = stepOf(firstJump);
  if (parent !== null && els.every((el) => el.parentElement === parent && sameShape(stepOf(el), shape))) {
    const p = buildPath(body, firstJump);
    if (p !== null) nav.jumps = generalizeLast(p);
  }
  return nav;
}

interface Candidate {
  q: Question;
  container: Element;
  template: PageTemplate;
}

function learnOne(doc: Document, q: Question, navigation: NavigationTemplate, isVisible: Visible): Candidate | null {
  const body = doc.body;
  const clickEls: Element[] = [];
  for (const o of q.options) {
    const el = byRef(doc, o.ref);
    if (el === null) return null;
    clickEls.push(el);
  }
  let inputEl: Element | null = null;
  if (q.options.length === 0) {
    inputEl = byRef(doc, q.ref);
    if (inputEl === null && (q.type === 'fill' || q.type === 'short')) return null;
  }

  const stemHit = locateText(body, q.stem, ['index', 'score'], isVisible);
  if (stemHit === null) return null;
  const stemEl = stemHit.el;
  const stemRaw = norm(stemEl.textContent ?? '');

  const container = lca([stemEl, ...clickEls, ...(inputEl === null ? [] : [inputEl])]);
  if (container === null || container === body) return null;

  let options: OptionTemplate | null = null;
  if (q.options.length > 0) {
    options = learnOptions(container, q, clickEls, isVisible);
    if (options === null) return null;
  }

  const stemPath = buildPath(container, stemEl);
  if (stemPath === null) return null;
  const inputPath = inputEl === null ? null : buildPath(container, inputEl);

  let typeText: ElementPath | null = null;
  const typeEl = locateBy(container, (t) => typeFromText(t) === q.type, isVisible);
  if (typeEl !== null) typeText = buildPath(container, typeEl);

  let index: QuestionTemplate['index'] = null;
  const indexMatch = INDEX_PREFIX.exec(stemRaw);
  if (stemHit.strip.includes('index') && indexMatch !== null && Number(indexMatch[1]) === q.index) index = { source: 'stem-prefix' };
  else {
    index =
      numberRule(container, body, INDEX_PREFIX, 'prefix', q.index, isVisible) ??
      numberRule(container, body, PROGRESS, 'progress', q.index, isVisible);
  }

  let score: QuestionTemplate['score'] = null;
  if (q.score !== null) {
    const scoreMatch = SCORE_SUFFIX.exec(stemRaw);
    if (stemHit.strip.includes('score') && scoreMatch !== null && Number(scoreMatch[1]) === q.score) score = { source: 'stem-suffix' };
    else score = numberRule(container, body, SCORE_ANY, 'score', q.score, isVisible);
  }

  let answer: TextRule | null = null;
  if (q.answer !== null) {
    const hit = locateText(container, q.answer, [], isVisible);
    const p = hit === null ? null : buildPath(container, hit.el);
    if (hit !== null && p !== null) answer = { path: p, strip: hit.strip };
  }

  const extra: Record<string, TextRule> = {};
  for (const [key, value] of Object.entries(q.extra)) {
    if (key === 'images' || typeof value !== 'string') continue;
    const hit = locateText(container, value, [], isVisible);
    const p = hit === null ? null : buildPath(container, hit.el);
    if (hit !== null && p !== null) extra[key] = { path: p, strip: hit.strip };
  }
  const wantImages = q.extra.images;
  const images =
    Array.isArray(wantImages) && wantImages.length > 0 && stemImages(stemEl).join('\n') === wantImages.join('\n');

  const containerPath = buildPath(body, container);
  if (containerPath === null) return null;

  return {
    q,
    container,
    template: {
      version: 1,
      container: generalizeAll(containerPath),
      signature: skeletonSignature(container, isVisible),
      question: {
        stem: { path: stemPath, strip: stemHit.strip },
        options,
        input: inputPath,
        typeText,
        fallbackType: q.type,
        index,
        score,
        answer,
        extra,
        images,
      },
      navigation,
    },
  };
}

/** 自检:模板抽出的题与 AI 结果在核心字段上全等。 */
function sameQuestion(got: Question, want: Question, learned: QuestionTemplate): boolean {
  if (got.type !== want.type || got.stem !== norm(want.stem) || got.index !== want.index || got.score !== want.score) return false;
  if ((got.answer ?? null) !== (want.answer === null ? null : norm(want.answer))) return false;
  if (got.ref !== want.ref || got.options.length !== want.options.length) return false;
  for (const [i, a] of got.options.entries()) {
    const b = want.options[i];
    if (b === undefined || a.label !== b.label || a.text !== norm(b.text) || a.ref !== b.ref) return false;
  }
  for (const key of Object.keys(learned.extra)) {
    const w = want.extra[key];
    if (typeof w !== 'string' || got.extra[key] !== norm(w)) return false;
  }
  if (learned.images) {
    const g = got.extra.images;
    const w = want.extra.images;
    if (!Array.isArray(g) || !Array.isArray(w) || g.join('\n') !== w.join('\n')) return false;
  }
  return true;
}

/**
 * 从 AI 解析结果归纳页面模板(按签名去重)。任一题失败只丢该题;最后用全部候选
 * 对本页做一次 `applyTemplates` 自检,抽不回原题的候选丢弃。
 */
export function learnTemplates(doc: Document, analysis: PageAnalysis, isVisible: Visible = defaultIsVisible): PageTemplate[] {
  if (analysis.questions.length === 0 || doc.body === null) return [];
  const navigation = learnNavigation(doc, analysis, isVisible);

  const candidates: Candidate[] = [];
  const seen: Record<string, true> = {};
  for (const q of analysis.questions) {
    const c = learnOne(doc, q, navigation, isVisible);
    if (c === null || seen[c.template.signature]) continue;
    seen[c.template.signature] = true;
    candidates.push(c);
  }
  if (candidates.length === 0) return [];

  const stored: StoredTemplate[] = candidates.map((c, i) => ({ id: String(i), signature: c.template.signature, body: c.template }));
  const { extraction, containers, matches } = applyTemplatesDetailed(doc, stored, isVisible);
  if (!extraction.ok) return [];

  // 只认「自己模板 + 签名命中」：被别的候选结构兜底匹配上的候选视为冗余不上传。
  const out: PageTemplate[] = [];
  for (const c of candidates) {
    const i = containers.indexOf(c.container);
    const m = matches[i];
    const got = extraction.analysis.questions[i];
    if (m === null || m === undefined || m.via !== 'signature' || m.template.body !== c.template) continue;
    if (got !== undefined && sameQuestion(got, c.q, c.template.question)) out.push(c.template);
  }
  return out;
}
