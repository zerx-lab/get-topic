import { describe, expect, it } from 'vitest';
import { clientLabel } from './client-label';

describe('clientLabel', () => {
  it('parses Chrome on macOS', () => {
    const ua =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
    expect(clientLabel(ua)).toBe('Chrome · macOS');
  });

  it('parses Firefox on Windows', () => {
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:130.0) Gecko/20100101 Firefox/130.0';
    expect(clientLabel(ua)).toBe('Firefox · Windows');
  });

  it('parses Edge on Windows before falling back to Chrome', () => {
    const ua =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36 Edg/128.0.0.0';
    expect(clientLabel(ua)).toBe('Edge · Windows');
  });

  it('falls back to generic labels for unrecognised UAs', () => {
    expect(clientLabel('some-weird-agent')).toBe('Browser · Unknown OS');
  });
});
