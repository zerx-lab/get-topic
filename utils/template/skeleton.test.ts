// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { skeleton, skeletonSignature } from './skeleton';

const visible = () => true;

function el(html: string): Element {
  document.body.innerHTML = html;
  return document.body.firstElementChild!;
}

const single = (n: number, cls = 'question-12', stemTag = 'p', extra = '') =>
  `<div class="${cls}">
    <${stemTag} class="stem">题干 ${n}</${stemTag}>
    <ul class="opts">${Array.from({ length: n }, (_, i) => `<li class="opt${i === 0 ? ' selected' : ''}"><label><input type="radio">选项${i}</label></li>`).join('')}</ul>
    ${extra}
  </div>`;

describe('skeletonSignature', () => {
  it('ignores text, digits in classes, option count and state classes', () => {
    const a = skeletonSignature(el(single(4)), visible);
    expect(skeletonSignature(el(single(5, 'question-13')), visible)).toBe(a);
    expect(skeletonSignature(el(single(2)), visible)).toBe(a);
  });

  it('changes when a block is added or the stem tag changes', () => {
    const a = skeletonSignature(el(single(4)), visible);
    expect(skeletonSignature(el(single(4, 'question-12', 'h3')), visible)).not.toBe(a);
    expect(skeletonSignature(el(single(4, 'question-12', 'p', '<div class="explain">解析</div>')), visible)).not.toBe(a);
  });

  it('folds consecutive identical children and honours visibility', () => {
    const root = el('<div><i class="a"></i><i class="a"></i><b hidden></b><i class="a"></i></div>');
    expect(skeleton(root, (e) => !e.hasAttribute('hidden'))).toBe('div(i.a*)');
    expect(skeleton(root, visible)).toBe('div(i.a*,b,i.a)');
  });
});
