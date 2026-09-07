// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { serializePage } from './page-snapshot';

function load(html: string): Document {
  document.body.innerHTML = html;
  return document;
}

describe('serializePage', () => {
  it('drops scripts/styles, unlisted attributes and hidden elements; keeps text and form state', () => {
    const doc = load(`
      <div class="q" data-id="9" style="color:red" onclick="x()">
        <script>alert(1)</script><style>.a{}</style>
        <p>  题干   文本 </p>
        <span hidden>隐藏</span>
        <label for="o1"><input id="o1" type="radio" name="q1"> A. 选项一</label>
        <a href="https://x.test">链接</a>
      </div>`);
    const radio = doc.querySelector<HTMLInputElement>('#o1')!;
    radio.checked = true;
    const { html, truncated } = serializePage(doc, {
      isVisible: (el) => !el.hasAttribute('hidden'),
    });
    expect(truncated).toBe(false);
    expect(html).toBe(
      '<body><div class="q"><p> 题干 文本 </p><label for="o1"><input id="o1" name="q1" type="radio" checked> A. 选项一</label><a>链接</a></div></body>',
    );
  });

  it('truncates at maxChars and flags it', () => {
    const doc = load(`<p>${'甲'.repeat(200)}</p>`);
    const { html, truncated } = serializePage(doc, { maxChars: 50, isVisible: () => true });
    expect(truncated).toBe(true);
    expect(html.length).toBeLessThanOrEqual(50);
    expect(html.startsWith('<body><p>')).toBe(true);
  });

  it('escapes markup characters in text and attributes', () => {
    const doc = load(`<p title="a" aria-label='x "y" <z>'>1 &lt; 2</p>`);
    const { html } = serializePage(doc, { isVisible: () => true });
    expect(html).toBe('<body><p aria-label="x &quot;y&quot; &lt;z>">1 &lt; 2</p></body>');
  });
});
