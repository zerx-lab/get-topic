import { toJson } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';
import type { Question } from './agent/types';
import { toSubmitReportRequest } from './cloud';
import { SubmitReportRequestSchema } from './gen/zerx/v1/exam_pb';
import type { PageReport } from './messages';

const fullQuestion: Question = {
  index: 3,
  type: 'single',
  stem: '1 + 1 = ?',
  options: [
    { label: 'A', text: '1', ref: '10' },
    { label: 'B', text: '2', ref: '11' },
  ],
  score: 5,
  answer: 'B',
  extra: {
    title: '算术',
    difficulty: 2,
    isBonus: true,
    hint: null,
    tags: ['加法', '基础'],
  },
  ref: null,
};

const emptyQuestion: Question = {
  index: null,
  type: 'unknown',
  stem: '未知题干',
  options: [],
  score: null,
  answer: null,
  extra: {},
  ref: null,
};

function makeReport(overrides: Partial<PageReport> = {}): PageReport {
  return {
    url: 'https://example.com/quiz',
    title: '示例测验',
    analysis: {
      isQuizPage: true,
      reason: '包含选择题',
      title: '期中测验',
      questions: [fullQuestion],
      navigation: { next: '5', prev: null, jumps: [{ index: 2, ref: '6' }] },
    },
    screenshot: {
      dataUrl:
        'data:image/jpeg;base64,aGVsbG8gd29ybGQsIHRoaXMgaXMgYSBmYWtlIGpwZWcgcGF5bG9hZCBmb3IgdGVzdGluZyBwdXJwb3NlcyBvbmx5',
      mimeType: 'image/jpeg',
      width: 1280,
      height: 720,
      capturedAt: '2026-09-07T00:00:00.000Z',
    },
    ...overrides,
  };
}

describe('toSubmitReportRequest', () => {
  it('maps a fully populated question 1:1', () => {
    const report = makeReport();
    const request = toSubmitReportRequest('ROOM-1', report);

    expect(request.examCode).toBe('ROOM-1');
    expect(request.url).toBe(report.url);
    expect(request.title).toBe(report.title);
    expect(request.analysis?.isQuizPage).toBe(true);
    expect(request.analysis?.reason).toBe(report.analysis.reason);
    expect(request.analysis?.title).toBe('期中测验');
    expect(request.analysis?.navigation?.hasNext).toBe(true);
    expect(request.analysis?.navigation?.hasPrev).toBe(false);
    expect(request.analysis?.navigation?.jumpIndexes).toEqual([2]);

    const question = request.analysis?.questions[0];
    expect(question?.index).toBe(3);
    expect(question?.type).toBe('single');
    expect(question?.stem).toBe('1 + 1 = ?');
    expect(question?.options.map((o) => ({ label: o.label, text: o.text }))).toEqual([
      { label: 'A', text: '1' },
      { label: 'B', text: '2' },
    ]);
    expect(question?.score).toBe(5);
    expect(question?.answer).toBe('B');
    // ref 只用于插件本地 DOM 定位，QuestionInput/QuestionOption 没有该字段，不会上云。
    expect(Object.keys(question ?? {})).not.toContain('ref');
    expect(Object.keys(question?.options[0] ?? {})).not.toContain('ref');

    // extra 经整条消息 toJson 往返（真正走 google.protobuf.Struct 序列化路径）后应与原对象一致；
    // toJson 对普通消息只返回宽泛 JsonValue，这里按已知形状收窄以断言。
    const json = toJson(SubmitReportRequestSchema, request) as unknown as {
      analysis?: { questions?: Array<{ extra?: unknown }> };
    };
    const jsonQuestion = json.analysis?.questions?.[0];
    expect(jsonQuestion?.extra).toEqual(fullQuestion.extra);

    expect(request.screenshot).toBeDefined();
    expect(request.screenshot?.mimeType).toBe('image/jpeg');
    expect(request.screenshot?.width).toBe(1280);
    expect(request.screenshot?.height).toBe(720);
    expect(request.screenshot?.capturedAt).toBe('2026-09-07T00:00:00.000Z');
    const payloadLength = report.screenshot!.dataUrl.slice(
      report.screenshot!.dataUrl.indexOf(',') + 1,
    ).length;
    const expectedBytes = Math.floor((payloadLength * 3) / 4);
    // atob 解码长度与 base64 载荷理论字节数一致（允许 padding 造成的 0-2 字节差）。
    expect(Math.abs((request.screenshot?.data.length ?? 0) - expectedBytes)).toBeLessThanOrEqual(2);
  });

  it('leaves optional fields unset for an all-null question and missing title/screenshot', () => {
    const report = makeReport({
      analysis: {
        isQuizPage: false,
        reason: '未检测到题目',
        title: null,
        questions: [emptyQuestion],
        navigation: { next: null, prev: null, jumps: [] },
      },
      screenshot: null,
    });
    const request = toSubmitReportRequest('ROOM-1', report);

    expect(request.analysis?.title).toBeUndefined();
    expect(request.screenshot).toBeUndefined();

    const question = request.analysis?.questions[0];
    expect(question?.index).toBeUndefined();
    expect(question?.score).toBeUndefined();
    expect(question?.answer).toBeUndefined();
    expect(question?.extra).toEqual({});
    expect(request.analysis?.navigation?.hasNext).toBe(false);
    expect(request.analysis?.navigation?.hasPrev).toBe(false);
    expect(request.analysis?.navigation?.jumpIndexes).toEqual([]);
  });
});
