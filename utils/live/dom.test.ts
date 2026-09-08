// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createDomAdapter, createDomResolver } from './dom';

function load(html: string): Document {
  document.body.innerHTML = html;
  return document;
}

describe('createDomResolver', () => {
  it('reads checked from radio/checkbox and aria-checked/aria-selected from role-based widgets', () => {
    const doc = load(`
      <input data-gt="1" type="checkbox">
      <div data-gt="2" role="radio" aria-checked="true"></div>
      <div data-gt="3" role="option" aria-selected="true"></div>
      <textarea data-gt="4">hello</textarea>
    `);
    (doc.querySelector('[data-gt="1"]') as HTMLInputElement).checked = true;
    const resolve = createDomResolver(doc);
    // checkbox 未设 value 属性时,浏览器默认值是 "on"(与 checked 状态无关,readAnswers 不会用到)。
    expect(resolve('1')).toEqual({ checked: true, value: 'on' });
    expect(resolve('2')).toEqual({ checked: true, value: '' });
    expect(resolve('3')).toEqual({ checked: true, value: '' });
    expect(resolve('4')).toEqual({ checked: false, value: 'hello' });
    expect(resolve('missing')).toBeNull();
  });
});

describe('createDomAdapter', () => {
  it('click() triggers a native click on the ref element', () => {
    const doc = load('<input data-gt="1" type="checkbox">');
    const el = doc.querySelector('[data-gt="1"]') as HTMLInputElement;
    let clicked = false;
    el.addEventListener('click', () => {
      clicked = true;
    });
    const wasClicked = createDomAdapter(doc).click('1');
    expect(wasClicked).toBe(true);
    expect(clicked).toBe(true);
    expect(el.checked).toBe(true);
  });

  it('click() returns false and is a no-op for a missing ref', () => {
    const doc = load('<div data-gt="1"></div>');
    expect(createDomAdapter(doc).click('missing')).toBe(false);
  });

  it('setValue() uses the native value setter and dispatches input + change', () => {
    const doc = load('<textarea data-gt="1"></textarea>');
    const el = doc.querySelector('[data-gt="1"]') as HTMLTextAreaElement;
    const events: string[] = [];
    el.addEventListener('input', () => events.push('input'));
    el.addEventListener('change', () => events.push('change'));
    createDomAdapter(doc).setValue('1', '新值');
    expect(el.value).toBe('新值');
    expect(events).toEqual(['input', 'change']);
  });

  it('setValue() is a no-op for a missing ref or a non-input element', () => {
    const doc = load('<div data-gt="1"></div>');
    expect(() => createDomAdapter(doc).setValue('1', 'x')).not.toThrow();
    expect(() => createDomAdapter(doc).setValue('missing', 'x')).not.toThrow();
  });
});
