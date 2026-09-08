// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { stampRefs } from './refs';

function load(html: string): Document {
  document.body.innerHTML = html;
  return document;
}

describe('stampRefs', () => {
  it('stamps every interactive element and keeps an existing data-gt as-is', () => {
    const doc = load(`
      <div>
        <input id="a" type="radio" data-gt="5">
        <label for="a">A</label>
        <textarea id="b"></textarea>
        <span>not interactive</span>
        <button>下一题</button>
        <a href="#q3">3</a>
        <a>no href</a>
      </div>
    `);
    const count = stampRefs(doc);
    expect(count).toBe(5); // input, label, textarea, button, a[href]
    expect(doc.querySelector('#a')?.getAttribute('data-gt')).toBe('5');
    const refs = Array.from(doc.querySelectorAll('[data-gt]')).map((el) => el.getAttribute('data-gt'));
    expect(new Set(refs).size).toBe(5);
    // 新分配的编号不与已有的 5 冲突。
    for (const ref of refs) expect(Number(ref)).not.toBeNaN();
    expect(Math.max(...refs.map(Number))).toBeGreaterThan(5);
  });

  it('is idempotent across repeated calls', () => {
    const doc = load('<input type="checkbox"><input type="checkbox">');
    stampRefs(doc);
    const first = Array.from(doc.querySelectorAll('input')).map((el) => el.getAttribute('data-gt'));
    stampRefs(doc);
    const second = Array.from(doc.querySelectorAll('input')).map((el) => el.getAttribute('data-gt'));
    expect(second).toEqual(first);
  });

  it('ignores non-interactive elements', () => {
    const doc = load('<div><p>题干</p><span>选项文本</span></div>');
    expect(stampRefs(doc)).toBe(0);
    expect(doc.querySelector('[data-gt]')).toBeNull();
  });

  it('stamps cursor:pointer region roots but not their descendants', () => {
    const doc = load(`
      <div id="sheet">
        <div id="q1" style="cursor: pointer"><span>1</span><i>x</i></div>
        <div id="q2" style="cursor: pointer">2</div>
        <p>plain</p>
      </div>
    `);
    expect(stampRefs(doc)).toBe(2);
    expect(doc.querySelector('#q1')?.hasAttribute('data-gt')).toBe(true);
    expect(doc.querySelector('#q2')?.hasAttribute('data-gt')).toBe(true);
    expect(doc.querySelector('#q1 span')?.hasAttribute('data-gt')).toBe(false);
    expect(doc.querySelector('#sheet')?.hasAttribute('data-gt')).toBe(false);
  });
});
