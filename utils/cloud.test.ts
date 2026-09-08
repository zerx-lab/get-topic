import { create } from '@bufbuild/protobuf';
import { Code, ConnectError } from '@connectrpc/connect';
import { describe, expect, it } from 'vitest';
import { CloudError, fromAnalyzePageResponse, toAnalyzePageRequest } from './cloud';
import { AnalyzePageResponseSchema } from './gen/zerx/v1/exam_pb';
import type { PageSnapshot } from './page-snapshot';
import type { Screenshot } from './screenshot';

const snapshot: PageSnapshot = {
  url: 'https://example.com/quiz',
  title: '示例测验',
  html: '<main data-gt="1">题目</main>',
  truncated: false,
};

const screenshot: Screenshot = {
  dataUrl:
    'data:image/jpeg;base64,aGVsbG8gd29ybGQsIHRoaXMgaXMgYSBmYWtlIGpwZWcgcGF5bG9hZCBmb3IgdGVzdGluZyBwdXJwb3NlcyBvbmx5',
  mimeType: 'image/jpeg',
  width: 1280,
  height: 720,
  capturedAt: '2026-09-07T00:00:00.000Z',
};

describe('toAnalyzePageRequest', () => {
  it('maps the snapshot, decodes the screenshot and forwards the session token', () => {
    const request = toAnalyzePageRequest('42', { snapshot, screenshot, sessionToken: 'tok' });

    expect(request.examRoomId).toBe(42n);
    expect(request.url).toBe(snapshot.url);
    expect(request.title).toBe(snapshot.title);
    expect(request.html).toBe(snapshot.html);
    expect(request.truncated).toBe(false);
    expect(request.sessionToken).toBe('tok');

    expect(request.screenshot?.mimeType).toBe('image/jpeg');
    expect(request.screenshot?.width).toBe(1280);
    expect(request.screenshot?.height).toBe(720);
    expect(request.screenshot?.capturedAt).toBe('2026-09-07T00:00:00.000Z');
    const payloadLength = screenshot.dataUrl.slice(screenshot.dataUrl.indexOf(',') + 1).length;
    const expectedBytes = Math.floor((payloadLength * 3) / 4);
    // atob 解码长度与 base64 载荷理论字节数一致（允许 padding 造成的 0-2 字节差）。
    expect(Math.abs((request.screenshot?.data.length ?? 0) - expectedBytes)).toBeLessThanOrEqual(2);
  });

  it('leaves the screenshot unset and passes truncated through', () => {
    const request = toAnalyzePageRequest('7', { snapshot: { ...snapshot, truncated: true }, screenshot: null });
    expect(request.screenshot).toBeUndefined();
    expect(request.sessionToken).toBe('');
    expect(request.truncated).toBe(true);
  });
});

describe('fromAnalyzePageResponse', () => {
  it('converts bigints to strings and optional fields to null', () => {
    const res = create(AnalyzePageResponseSchema, {
      analysis: {
        isQuizPage: true,
        reason: '包含选择题',
        title: '期中测验',
        questions: [
          {
            index: 3,
            type: 'single',
            stem: '1 + 1 = ?',
            options: [
              { label: 'A', text: '1', ref: '10' },
              { label: 'B', text: '2' },
            ],
            score: 5,
            answer: 'B',
            extra: { title: '算术', difficulty: 2, isBonus: true, hint: null, tags: ['加法', '基础'] },
          },
          { type: 'short', stem: '简答', ref: '20' },
        ],
        navigation: { next: '5', jumps: [{ index: 2, ref: '6' }] },
      },
      reportId: 99n,
      questionIds: [1n, 2n],
      chargedCents: 20n,
      balanceCents: 80n,
    });

    const result = fromAnalyzePageResponse(res);
    expect(result.reportId).toBe('99');
    expect(result.questionIds).toEqual(['1', '2']);
    expect(result.chargedCents).toBe(20);
    expect(result.balanceCents).toBe(80);

    const { analysis } = result;
    expect(analysis.title).toBe('期中测验');
    expect(analysis.navigation).toEqual({ next: '5', prev: null, jumps: [{ index: 2, ref: '6' }] });
    expect(analysis.questions[0]).toEqual({
      index: 3,
      type: 'single',
      stem: '1 + 1 = ?',
      options: [
        { label: 'A', text: '1', ref: '10' },
        { label: 'B', text: '2', ref: null },
      ],
      score: 5,
      answer: 'B',
      extra: { title: '算术', difficulty: 2, isBonus: true, hint: null, tags: ['加法', '基础'] },
      ref: null,
    });
    expect(analysis.questions[1]).toEqual({
      index: 2,
      type: 'short',
      stem: '简答',
      options: [],
      score: null,
      answer: null,
      extra: {},
      ref: '20',
    });
  });

  it('tolerates a response without analysis', () => {
    const result = fromAnalyzePageResponse(create(AnalyzePageResponseSchema, {}));
    expect(result.reportId).toBe('0');
    expect(result.analysis).toEqual({
      isQuizPage: false,
      reason: '',
      title: null,
      questions: [],
      navigation: { next: null, prev: null, jumps: [] },
    });
  });
});

describe('CloudError', () => {
  it('maps connect codes to Chinese messages and keeps the code', () => {
    const cases: Array<[Code, string]> = [
      [Code.Unauthenticated, '未登录或登录已失效，请在设置页登录'],
      [Code.ResourceExhausted, '余额不足，请充值'],
      [Code.PermissionDenied, '无权访问'],
      [Code.NotFound, '考场或会话不存在'],
    ];
    for (const [code, message] of cases) {
      const err = new CloudError(new ConnectError('x', code));
      expect(err.code).toBe(code);
      expect(err.message).toBe(message);
    }
    expect(new CloudError(new ConnectError('考场已禁用', Code.FailedPrecondition)).message).toBe('考场已禁用');
    expect(new CloudError(new ConnectError('', Code.Unavailable)).message).toBe('无法连接云端');
    expect(new CloudError(new TypeError('Failed to fetch')).message).toBe('Failed to fetch');
  });
});
