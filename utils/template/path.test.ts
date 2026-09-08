// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { buildPath, generalizeLast, resolvePath } from './path';

describe('buildPath / resolvePath', () => {
  it('round-trips to the same element and generalizes to all same-shape siblings', () => {
    document.body.innerHTML = `
      <div class="wrap">
        <section class="q q-1"><p>a</p><ul><li class="opt">1</li><li class="opt">2</li><li class="opt">3</li></ul></section>
        <section class="q q-2"><p>b</p><ul><li class="opt">4</li></ul></section>
      </div>`;
    const body = document.body;
    const target = body.querySelectorAll('li.opt')[1]!;
    const path = buildPath(body, target)!;
    expect(path.map((s) => `${s.tag}:${s.nth}`)).toEqual(['div:null', 'section:0', 'ul:null', 'li:1']);
    expect(path[1]?.cls).toEqual(['q', 'q-#']);
    expect(resolvePath(body, path)).toEqual([target]);

    const all = resolvePath(body, generalizeLast(path));
    expect(all.map((e) => e.textContent)).toEqual(['1', '2', '3']);

    expect(buildPath(target, body)).toBeNull();
    expect(resolvePath(body, [{ tag: 'nav', cls: [], nth: null }])).toEqual([]);
  });
});
