import { create } from '@bufbuild/protobuf';
import { Code, ConnectError, createClient } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import {
  ExamRoomService,
  NavigationInputSchema,
  PageAnalysisInputSchema,
  QuestionInputSchema,
  QuestionService,
  ScreenshotInputSchema,
  SubmitReportRequestSchema,
  type SubmitReportRequest,
} from './gen/zerx/v1/exam_pb';
import {
  LiveAnswerStateSchema,
  LiveService,
  OpenLiveSessionRequestSchema,
  SyncLiveSessionRequestSchema,
} from './gen/zerx/v1/live_pb';
import type { LiveAnswerDto, LiveAnswerStateDto, LiveNavDto, PageReport } from './messages';
import type { CloudConfig } from './settings';

/** 把 ConnectError 转成用户可读的中文；未知错误保留原始 message。同时暴露 connect 的 Code，便于调用方区分 NotFound 等语义。 */
export class CloudError extends Error {
  readonly code: Code;

  constructor(cause: unknown) {
    const error = ConnectError.from(cause);
    super(CloudError.describe(error));
    this.name = 'CloudError';
    this.code = error.code;
  }

  private static describe(error: ConnectError): string {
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
export function toSubmitReportRequest(
  examCode: string,
  report: PageReport,
  sessionToken?: string,
): SubmitReportRequest {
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
      navigation: create(NavigationInputSchema, {
        hasNext: analysis.navigation.next !== null,
        hasPrev: analysis.navigation.prev !== null,
        jumpIndexes: analysis.navigation.jumps.map((j) => j.index),
      }),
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
    sessionToken: sessionToken ?? '',
  });
}

/** 提交一次页面检测结果；`sessionToken` 有值时关联到该 live 会话。抛出 CloudError（中文可读）。 */
export async function submitReport(
  cloud: CloudConfig,
  report: PageReport,
  sessionToken?: string,
): Promise<{ reportId: string; questionIds: string[] }> {
  const client = createClient(QuestionService, createTransport(cloud.baseUrl));
  try {
    const response = await client.submitReport(toSubmitReportRequest(cloud.examRoomId, report, sessionToken));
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

/** 打开一个实时答题会话（考场标识 = examCode）；返回的 sessionToken 用于后续 SyncLiveSession/SubmitReport。抛出 CloudError。 */
export async function openLiveSession(
  cloud: CloudConfig,
  params: { clientLabel: string; pageUrl: string; pageTitle: string },
): Promise<{ sessionId: string; sessionToken: string }> {
  const client = createClient(LiveService, createTransport(cloud.baseUrl));
  try {
    const response = await client.openLiveSession(
      create(OpenLiveSessionRequestSchema, {
        examCode: cloud.examRoomId,
        clientLabel: params.clientLabel,
        pageUrl: params.pageUrl,
        pageTitle: params.pageTitle,
      }),
    );
    return { sessionId: response.sessionId.toString(), sessionToken: response.sessionToken };
  } catch (error) {
    throw new CloudError(error);
  }
}

/**
 * 心跳 + 页面/报告指针更新 + 用户作答增量上传 + 远程答案下载 + 导航命令下发/确认，合一的轮询调用。
 * `reportId` 传 "0" 表示当前页无报告；`answers` 只需带变化的题目；`navAckSeq` 为插件已执行的最高导航命令 seq（未执行过传 "0"）。
 * 抛出 CloudError（NotFound 等由调用方按 `error.code` 处理）。
 */
export async function syncLiveSession(
  cloud: CloudConfig,
  params: {
    sessionToken: string;
    pageUrl: string;
    pageTitle: string;
    reportId: string;
    answers: LiveAnswerStateDto[];
    navAckSeq: string;
  },
): Promise<{ assisting: boolean; answers: LiveAnswerDto[]; nav?: LiveNavDto }> {
  const client = createClient(LiveService, createTransport(cloud.baseUrl));
  try {
    const response = await client.syncLiveSession(
      create(SyncLiveSessionRequestSchema, {
        sessionToken: params.sessionToken,
        pageUrl: params.pageUrl,
        pageTitle: params.pageTitle,
        reportId: BigInt(params.reportId),
        answers: params.answers.map((a) =>
          create(LiveAnswerStateSchema, { questionId: BigInt(a.questionId), userAnswer: a.userAnswer }),
        ),
        navAckSeq: BigInt(params.navAckSeq),
      }),
    );
    return {
      assisting: response.assisting,
      answers: response.answers.map((a) => ({
        questionId: a.questionId.toString(),
        answer: a.answer,
        note: a.note,
        updatedAt: a.updatedAt,
      })),
      nav: response.nav
        ? { seq: response.nav.seq.toString(), kind: response.nav.kind as LiveNavDto['kind'], index: response.nav.index }
        : undefined,
    };
  } catch (error) {
    throw new CloudError(error);
  }
}
