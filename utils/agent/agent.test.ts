import { describe, expect, it } from 'vitest';
import { AiError } from '../ai';
import { extractJsonObject, parsePageAnalysis } from './index';

describe('parsePageAnalysis', () => {
  it('accepts fenced JSON and fills defaults', () => {
    const text = '```json\n{"isQuizPage": true, "questions": [{"stem": "1+1=?", "type": "single", "options": [{"label":"A","text":"2"}], "extra": {"title": "算术", "tags": ["加法"], "difficulty": 1}}]}\n```';
    const analysis = parsePageAnalysis(text);
    expect(analysis.isQuizPage).toBe(true);
    expect(analysis.title).toBeNull();
    expect(analysis.questions[0]).toEqual({
      index: null,
      type: 'single',
      stem: '1+1=?',
      options: [{ label: 'A', text: '2' }],
      score: null,
      answer: null,
      extra: { title: '算术', tags: ['加法'], difficulty: 1 },
    });
  });

  it('defaults extra to an empty object', () => {
    const analysis = parsePageAnalysis('{"isQuizPage": true, "questions": [{"stem": "x"}]}');
    expect(analysis.questions[0]?.extra).toEqual({});
  });

  it('tolerates prose around the object and unknown question types', () => {
    const analysis = parsePageAnalysis(
      '结果如下：{"isQuizPage": false, "reason": "商品页", "questions": [{"stem":"x","type":"essay"}]} 完毕',
    );
    expect(analysis.isQuizPage).toBe(false);
    expect(analysis.questions[0]?.type).toBe('unknown');
  });

  it('rejects output without a JSON object or with missing required fields', () => {
    expect(() => parsePageAnalysis('抱歉，无法分析')).toThrow(AiError);
    expect(() => parsePageAnalysis('{"questions": []}')).toThrow(AiError);
    expect(() => parsePageAnalysis('{"isQuizPage": true, "questions": [{"stem": ""}]}')).toThrow(
      AiError,
    );
  });

  it('extractJsonObject picks the outermost braces', () => {
    expect(extractJsonObject('a {"x": {"y": 1}} b')).toBe('{"x": {"y": 1}}');
  });
});
