import { describe, expect, it } from 'vitest';
import { pageFingerprint } from './fingerprint';

describe('pageFingerprint', () => {
  it('is stable for identical input', () => {
    const html = '<div><p>1 + 1 = ?</p></div>';
    expect(pageFingerprint(html)).toBe(pageFingerprint(html));
  });

  it('ignores tags/attributes and collapses whitespace differences', () => {
    const a = '<div class="q" data-gt="1"><p>1 + 1 = ?</p></div>';
    const b = '<section><span>1 + 1 =  ?  </span></section>';
    expect(pageFingerprint(a)).toBe(pageFingerprint(b));
  });

  it('changes when the visible text changes', () => {
    const a = '<p>下列哪项属于生成式 AI？</p>';
    const b = '<p>精确率的含义</p>';
    expect(pageFingerprint(a)).not.toBe(pageFingerprint(b));
  });

  it('ignores digit-only changes such as countdowns and progress', () => {
    const a = '<span>101:38:07</span><p>Q 01 / 100</p><p>精确率的含义</p>';
    const b = '<span>101:38:06</span><p>Q 01 / 100</p><p>精确率的含义</p>';
    expect(pageFingerprint(a)).toBe(pageFingerprint(b));
  });

  it('changes when text is added even if tags stay the same', () => {
    const a = '<p>题目一</p>';
    const b = '<p>题目一 题目二</p>';
    expect(pageFingerprint(a)).not.toBe(pageFingerprint(b));
  });
});
