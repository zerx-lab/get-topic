// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { PageAnalysis } from '../analysis';
import { applyTemplates } from './apply';
import { learnTemplates } from './learn';
import type { StoredTemplate } from './types';

const visible = () => true;

interface PageSpec {
  index: number;
  stem: string;
  score: number;
  options: string[];
  /** data-gt 起始编号(模拟 stampRefs 重新编号)。 */
  refBase: number;
  optionTag?: 'ul' | 'table';
  emptyStem?: boolean;
  /** 插到 `</main>` 前、与 question 同级的额外 HTML。 */
  extraHtml?: string;
  /** 插到 `div.question` 内 stem 之后的额外 HTML。 */
  insideHtml?: string;
}

function page({
  index,
  stem,
  score,
  options,
  refBase,
  optionTag = 'ul',
  emptyStem = false,
  extraHtml = '',
  insideHtml = '',
}: PageSpec): Document {
  const items = options
    .map((text, i) => {
      const label = String.fromCharCode(65 + i);
      const ref = refBase + i;
      return optionTag === 'ul'
        ? `<li class="opt"><label data-gt="${ref}"><input type="radio" name="q">${label}. ${text}</label></li>`
        : `<tr class="opt"><td><label data-gt="${ref}"><input type="radio" name="q">${label}. ${text}</label></td></tr>`;
    })
    .join('');
  const list = optionTag === 'ul' ? `<ul class="opts">${items}</ul>` : `<table class="opts"><tbody>${items}</tbody></table>`;
  document.body.innerHTML = `
    <header><span class="progress">${index}/20</span></header>
    <main>
      <div class="question question-${index}">
        <div class="stem">${emptyStem ? '' : `${index}. ${stem}(${score}分)`}</div>
        ${insideHtml}
        ${list}
      </div>
      ${extraHtml}
    </main>
    <footer>
      <button class="nav prev" data-gt="${refBase + 50}">上一题</button>
      <button class="nav next" data-gt="${refBase + 51}">下一题</button>
    </footer>`;
  return document;
}

function analysisFor(spec: PageSpec, type: PageAnalysis['questions'][number]['type']): PageAnalysis {
  return {
    isQuizPage: true,
    reason: 'quiz',
    title: 'T',
    questions: [
      {
        index: spec.index,
        type,
        stem: spec.stem,
        options: spec.options.map((text, i) => ({ label: String.fromCharCode(65 + i), text, ref: String(spec.refBase + i) })),
        score: spec.score,
        answer: null,
        extra: {},
        ref: null,
      },
    ],
    navigation: { next: String(spec.refBase + 51), prev: String(spec.refBase + 50), jumps: [] },
  };
}

const specA: PageSpec = { index: 1, stem: '题干一', score: 2, options: ['甲', '乙', '丙', '丁'], refBase: 1 };

function learnFromA(): StoredTemplate[] {
  const templates = learnTemplates(page(specA), analysisFor(specA, 'single'), visible);
  expect(templates).toHaveLength(1);
  return templates.map((body, i) => ({ id: String(i + 1), signature: body.signature, body }));
}

describe('learnTemplates + applyTemplates', () => {
  it('learns from page A and extracts page B with different text, option count and refs', () => {
    const stored = learnFromA();
    const tpl = stored[0]!.body;
    expect(tpl.question.index).toEqual({ source: 'stem-prefix' });
    expect(tpl.question.score).toEqual({ source: 'stem-suffix' });
    expect(tpl.question.options?.labelMode).toBe('prefix');
    expect(tpl.navigation.next).not.toBeNull();

    const specB: PageSpec = { index: 2, stem: '另一题', score: 3, options: ['a', 'b', 'c', 'd', 'e'], refBase: 100 };
    const result = applyTemplates(page(specB), stored, visible);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.templateId).toBe('1');
    expect(result.analysis.questions).toHaveLength(1);
    const q = result.analysis.questions[0]!;
    expect(q.index).toBe(2);
    expect(q.score).toBe(3);
    expect(q.type).toBe('single');
    expect(q.stem).toBe('另一题');
    expect(q.options).toHaveLength(5);
    expect(q.options.map((o) => o.label)).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(q.options.map((o) => o.text)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(q.options.map((o) => o.ref)).toEqual(['100', '101', '102', '103', '104']);
    expect(result.analysis.navigation.next).toBe('151');
    expect(result.analysis.navigation.prev).toBe('150');
  });

  it('infers judge for a two-option 正确/错误 page with the same structure', () => {
    const stored = learnFromA();
    const specC: PageSpec = { index: 3, stem: '判断一下', score: 1, options: ['正确', '错误'], refBase: 200 };
    const result = applyTemplates(page(specC), stored, visible);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.analysis.questions[0]?.type).toBe('judge');
    expect(result.analysis.questions[0]?.options.map((o) => o.ref)).toEqual(['200', '201']);
  });

  it('does not match a page whose option container changed to a table', () => {
    const stored = learnFromA();
    const specD: PageSpec = { index: 4, stem: '表格题', score: 2, options: ['x', 'y'], refBase: 300, optionTag: 'table' };
    expect(applyTemplates(page(specD), stored, visible)).toEqual({ ok: false, reason: 'no-match' });
  });

  it('reports invalid with the template id when the stem is empty', () => {
    const stored = learnFromA();
    const specE: PageSpec = { index: 5, stem: '', score: 2, options: ['x', 'y', 'z'], refBase: 400, emptyStem: true };
    expect(applyTemplates(page(specE), stored, visible)).toEqual({ ok: false, reason: 'invalid', templateId: '1' });
  });

  const staleHtml = '<div class="question question-9 stale"><div class="stem">9. 旧题</div><ul class="opts"></ul></div>';
  const notStale = (el: Element) => el.closest('.stale') === null;

  it('ignores hidden stale containers when matching', () => {
    const stored = learnFromA();
    const specB: PageSpec = { index: 2, stem: '新题', score: 3, options: ['a', 'b', 'c'], refBase: 100, extraHtml: staleHtml };
    const result = applyTemplates(page(specB), stored, notStale);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.analysis.questions).toHaveLength(1);
    expect(result.analysis.questions[0]?.stem).toBe('新题');
  });

  it('ignores hidden stale containers when learning', () => {
    const specB: PageSpec = { index: 2, stem: '新题', score: 3, options: ['a', 'b', 'c'], refBase: 100, extraHtml: staleHtml };
    expect(learnTemplates(page(specB), analysisFor(specB, 'single'), notStale)).toHaveLength(1);
  });

  it('falls back to structural matching when the skeleton differs slightly', () => {
    const stored = learnFromA();
    const specB: PageSpec = {
      index: 2,
      stem: '带提示的题',
      score: 3,
      options: ['a', 'b', 'c'],
      refBase: 100,
      insideHtml: '<div class="tip">本题已作答</div>',
    };
    const result = applyTemplates(page(specB), stored, visible);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.templateId).toBe('1');
    const q = result.analysis.questions[0]!;
    expect(q.stem).toBe('带提示的题');
    expect(q.options.map((o) => o.text)).toEqual(['a', 'b', 'c']);
    expect(q.options.map((o) => o.ref)).toEqual(['100', '101', '102']);
  });

  it('rejects incoherent structural fallback results', () => {
    const stored = learnFromA();
    const specB: PageSpec = {
      index: 2,
      stem: '重复选项',
      score: 3,
      options: ['甲', '甲', '甲', '甲'],
      refBase: 100,
      insideHtml: '<div class="tip">本题已作答</div>',
    };
    expect(applyTemplates(page(specB), stored, visible)).toEqual({ ok: false, reason: 'no-match' });
  });

  it('returns nothing when the AI result cannot be located in the DOM', () => {
    const doc = page(specA);
    const analysis = analysisFor(specA, 'single');
    analysis.questions[0]!.stem = '页面上没有这句话';
    expect(learnTemplates(doc, analysis, visible)).toEqual([]);
    expect(applyTemplates(doc, [], visible)).toEqual({ ok: false, reason: 'no-match' });
  });
});
