import { create } from '@bufbuild/protobuf';
import { Code, ConnectError, createClient } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import {
  ExamRoomService,
  PageAnalysisInputSchema,
  QuestionInputSchema,
  QuestionService,
  ScreenshotInputSchema,
  SubmitReportRequestSchema,
  type SubmitReportRequest,
} from './gen/zerx/v1/exam_pb';
import type { PageReport } from './messages';
import type { CloudConfig } from './settings';

/** 把 ConnectError 转成用户可读的中文；未知错误保留原始 message。 */
export class CloudError extends Error {
  constructor(cause: unknown) {
    super(CloudError.describe(cause));
    this.name = 'CloudError';
  }

  private static describe(cause: unknown): string {
    const error = ConnectError.from(cause);
    switch (error.code) {
      case Code.NotFound:
        return '考场不存在';
      case Code.FailedPrecondition:
        return '考场已禁用';
      case Code.Unavailable:
        return '无法连接云端';
      default:
        return error.message || '无法连接云端';
    }
  }
}

/** 二进制格式、无凭据的 connect-web transport；插件请求都挂在云端 `/api` 前缀下。 */
export function createTransport(baseUrl: string) {
  return createConnectTransport({
    baseUrl: `${baseUrl.replace(/\/+$/, '')}/api`,
    useBinaryFormat: true,
  });
}

/** dataUrl 形如 `data:image/jpeg;base64,xxxx`；截图字段固定 JPEG。 */
function decodeDataUrl(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  const base64 = comma === -1 ? dataUrl : dataUrl.slice(comma + 1);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** PageReport → SubmitReportRequest 的纯函数映射；insulates proto 生成物细节。 */
export function toSubmitReportRequest(examCode: string, report: PageReport): SubmitReportRequest {
  const { analysis } = report;
  return create(SubmitReportRequestSchema, {
    examCode,
    url: report.url,
    title: report.title,
    analysis: create(PageAnalysisInputSchema, {
      isQuizPage: analysis.isQuizPage,
      reason: analysis.reason,
      title: analysis.title ?? undefined,
      questions: analysis.questions.map((q) =>
        create(QuestionInputSchema, {
          index: q.index ?? undefined,
          type: q.type,
          stem: q.stem,
          options: q.options.map((o) => ({ label: o.label, text: o.text })),
          score: q.score ?? undefined,
          answer: q.answer ?? undefined,
          extra: q.extra,
        }),
      ),
    }),
    screenshot: report.screenshot
      ? create(ScreenshotInputSchema, {
          data: decodeDataUrl(report.screenshot.dataUrl),
          mimeType: report.screenshot.mimeType,
          width: report.screenshot.width,
          height: report.screenshot.height,
          capturedAt: report.screenshot.capturedAt,
        })
      : undefined,
  });
}

/** 提交一次页面检测结果；抛出 CloudError（中文可读）。 */
export async function submitReport(
  cloud: CloudConfig,
  report: PageReport,
): Promise<{ reportId: string; questionIds: string[] }> {
  const client = createClient(QuestionService, createTransport(cloud.baseUrl));
  try {
    const response = await client.submitReport(toSubmitReportRequest(cloud.examRoomId, report));
    return {
      reportId: response.reportId.toString(),
      questionIds: response.questionIds.map((id) => id.toString()),
    };
  } catch (error) {
    throw new CloudError(error);
  }
}

/** 校验考场是否存在且启用；用于设置页「测试考场」按钮。 */
export async function checkExamRoom(cloud: CloudConfig): Promise<{ name: string }> {
  const client = createClient(ExamRoomService, createTransport(cloud.baseUrl));
  try {
    const response = await client.checkExamRoom({ code: cloud.examRoomId });
    return { name: response.name };
  } catch (error) {
    throw new CloudError(error);
  }
}
