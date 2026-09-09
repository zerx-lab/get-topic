import { create } from '@bufbuild/protobuf';
import { Code, ConnectError, createClient, type Interceptor, type Transport } from '@connectrpc/connect';
import { createConnectTransport } from '@connectrpc/connect-web';
import { accountItem, type Account } from './account';
import type { PageAnalysis, Question, QuestionExtra, QuestionType } from './analysis';
import { AuthService } from './gen/zerx/v1/auth_pb';
import { BillingService } from './gen/zerx/v1/billing_pb';
import {
  AnalyzePageRequestSchema,
  ExamRoomService,
  PageAnalysisSchema,
  QuestionService,
  ScreenshotInputSchema,
  SubmitPageRequestSchema,
  type AnalyzePageRequest,
  type AnalyzePageResponse,
  type QuestionInput,
  type ScreenshotInput,
  type SubmitPageRequest,
  type SubmitPageResponse,
} from './gen/zerx/v1/exam_pb';
import {
  LiveAnswerStateSchema,
  LiveService,
  OpenLiveSessionRequestSchema,
  SyncLiveSessionRequestSchema,
} from './gen/zerx/v1/live_pb';
import { PageTemplateService } from './gen/zerx/v1/template_pb';
import type { AnalyzeResult, LiveAnswerDto, LiveAnswerStateDto, LiveNavDto, VerificationTicket } from './messages';
import type { PageSnapshot } from './page-snapshot';
import type { Screenshot } from './screenshot';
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
      case Code.Unauthenticated:
        return '未登录或登录已失效，请在设置页登录';
      case Code.ResourceExhausted:
        return '余额不足，请充值';
      case Code.PermissionDenied:
        return '无权访问';
      case Code.NotFound:
        return '考场或会话不存在';
      case Code.FailedPrecondition:
        // 云端已返回中文：考场已禁用 / 云端未配置 AI / 兑换码已使用 …
        return error.rawMessage || error.message;
      case Code.Unavailable:
        return error.rawMessage || '无法连接云端';
      default:
        return error.rawMessage || error.message || '无法连接云端';
    }
  }
}

/** 插件请求都挂在云端 `/api` 前缀下。 */
function apiBase(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/api`;
}
/** 单飞刷新：并发的 401 共用一次 refresh。 */
let refreshPromise: Promise<boolean> | null = null;

async function refreshTokens(baseUrl: string, account: Account): Promise<boolean> {
  try {
    const client = createClient(AuthService, createConnectTransport({ baseUrl: apiBase(baseUrl), useBinaryFormat: true }));
    const res = await client.refresh({ refreshToken: account.refreshToken });
    // 云端只返回新的 access token；refresh token 沿用。
    await accountItem.setValue({ ...account, accessToken: res.accessToken });
    return true;
  } catch {
    return false;
  }
}

/** 请求前附带当前账户的 access token；401 时单飞刷新并重试一次，刷新失败即清除账户。 */
function authInterceptor(baseUrl: string): Interceptor {
  return (next) => async (req) => {
    const account = await accountItem.getValue();
    const ours = account && account.baseUrl === baseUrl ? account : null;
    if (ours) req.header.set('Authorization', `Bearer ${ours.accessToken}`);

    // 登录/注册/刷新本身失败必须原样抛出，不触发刷新。
    if (req.service.typeName === AuthService.typeName) return next(req);

    try {
      return await next(req);
    } catch (err) {
      if (!ours || !(err instanceof ConnectError) || err.code !== Code.Unauthenticated) throw err;

      refreshPromise ??= refreshTokens(baseUrl, ours).finally(() => {
        refreshPromise = null;
      });
      if (await refreshPromise) {
        const refreshed = await accountItem.getValue();
        if (refreshed) req.header.set('Authorization', `Bearer ${refreshed.accessToken}`);
        return next(req);
      }
      await accountItem.setValue(null);
      throw err;
    }
  };
}

/** 二进制格式的 connect-web transport，带账户鉴权；插件请求都挂在云端 `/api` 前缀下。 */
export function createTransport(baseUrl: string): Transport {
  return createConnectTransport({
    baseUrl: apiBase(baseUrl),
    useBinaryFormat: true,
    interceptors: [authInterceptor(baseUrl)],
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

async function call<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw new CloudError(error);
  }
}

// ---------------------------------------------------------------------------
// 账户
// ---------------------------------------------------------------------------

export interface LoginParams {
  email: string;
  password: string;
  captchaId?: string;
  captchaCode?: string;
  totpCode?: string;
}

export type LoginResult = { totpRequired: true } | { totpRequired: false; account: Account };

function toAccount(
  baseUrl: string,
  res: { accessToken: string; refreshToken: string; sessionId: string; user?: { id: bigint; email: string; name: string } },
): Account {
  return {
    baseUrl,
    accessToken: res.accessToken,
    refreshToken: res.refreshToken,
    sessionId: res.sessionId,
    user: { id: (res.user?.id ?? 0n).toString(), email: res.user?.email ?? '', name: res.user?.name ?? '' },
  };
}

export function login(baseUrl: string, params: LoginParams): Promise<LoginResult> {
  return call(async () => {
    const client = createClient(AuthService, createTransport(baseUrl));
    const res = await client.login({
      email: params.email,
      password: params.password,
      captchaId: params.captchaId ?? '',
      captchaCode: params.captchaCode ?? '',
      totpCode: params.totpCode ?? '',
    });
    if (res.totpRequired) return { totpRequired: true };
    return { totpRequired: false, account: toAccount(baseUrl, res) };
  });
}

function toTicket(res: { expiresIn: bigint; resendAfter: bigint }): VerificationTicket {
  return { expiresIn: Number(res.expiresIn), resendAfter: Number(res.resendAfter) };
}

/** 提交注册申请并向邮箱发送验证码；账户在 `verifyEmail` 成功后才创建。 */
export function register(baseUrl: string, params: { email: string; name: string; password: string }): Promise<VerificationTicket> {
  return call(async () => {
    const client = createClient(AuthService, createTransport(baseUrl));
    return toTicket(await client.register(params));
  });
}

export function verifyEmail(baseUrl: string, params: { email: string; code: string }): Promise<Account> {
  return call(async () => {
    const client = createClient(AuthService, createTransport(baseUrl));
    return toAccount(baseUrl, await client.verifyEmail(params));
  });
}

export function resendVerification(baseUrl: string, email: string): Promise<VerificationTicket> {
  return call(async () => {
    const client = createClient(AuthService, createTransport(baseUrl));
    return toTicket(await client.resendVerification({ email }));
  });
}

export function getCaptcha(baseUrl: string): Promise<{ captchaId: string; imageBase64: string }> {
  return call(async () => {
    const res = await createClient(AuthService, createTransport(baseUrl)).getCaptcha({});
    return { captchaId: res.captchaId, imageBase64: res.imageBase64 };
  });
}

/** 注销云端会话；尽力而为，失败不抛出（本地账户由调用方清除）。 */
export async function logout(baseUrl: string): Promise<void> {
  try {
    await createClient(AuthService, createTransport(baseUrl)).logout({});
  } catch {
    // 本地清除即可
  }
}

// ---------------------------------------------------------------------------
// 考场与钱包
// ---------------------------------------------------------------------------

export interface ExamRoomDto {
  id: string;
  name: string;
  status: boolean;
}

export function listExamRooms(cloud: CloudConfig): Promise<ExamRoomDto[]> {
  return call(async () => {
    const res = await createClient(ExamRoomService, createTransport(cloud.baseUrl)).listExamRooms({
      page: { page: 1, pageSize: 100 },
    });
    return res.examRooms.map((r) => ({ id: r.id.toString(), name: r.name, status: r.status }));
  });
}

export function createExamRoom(cloud: CloudConfig, name: string): Promise<{ id: string; name: string }> {
  return call(async () => {
    const r = await createClient(ExamRoomService, createTransport(cloud.baseUrl)).createExamRoom({
      name,
      description: '',
      status: true,
    });
    return { id: r.id.toString(), name: r.name };
  });
}

export interface WalletDto {
  balanceCents: number;
  priceCents: number;
}

export function getMyWallet(cloud: CloudConfig): Promise<WalletDto> {
  return call(async () => {
    const res = await createClient(BillingService, createTransport(cloud.baseUrl)).getMyWallet({});
    return { balanceCents: Number(res.balanceCents), priceCents: Number(res.questionPriceCents) };
  });
}

export function redeemCode(cloud: CloudConfig, code: string): Promise<{ amountCents: number; balanceCents: number }> {
  return call(async () => {
    const res = await createClient(BillingService, createTransport(cloud.baseUrl)).redeemCode({ code });
    return { amountCents: Number(res.amountCents), balanceCents: Number(res.balanceCents) };
  });
}

// ---------------------------------------------------------------------------
// 页面解析
// ---------------------------------------------------------------------------

export interface AnalyzeInput {
  snapshot: PageSnapshot;
  screenshot: Screenshot | null;
  sessionToken?: string;
}

function toScreenshotInput(screenshot: Screenshot): ScreenshotInput {
  return create(ScreenshotInputSchema, {
    data: decodeDataUrl(screenshot.dataUrl),
    mimeType: screenshot.mimeType,
    width: screenshot.width,
    height: screenshot.height,
    capturedAt: screenshot.capturedAt,
  });
}

/** 页面快照 → AnalyzePageRequest 的纯函数映射；insulates proto 生成物细节。 */
export function toAnalyzePageRequest(examRoomId: string, input: AnalyzeInput): AnalyzePageRequest {
  const { snapshot, screenshot } = input;
  return create(AnalyzePageRequestSchema, {
    examRoomId: BigInt(examRoomId),
    url: snapshot.url,
    title: snapshot.title,
    html: snapshot.html,
    truncated: snapshot.truncated,
    sessionToken: input.sessionToken ?? '',
    ...(screenshot ? { screenshot: toScreenshotInput(screenshot) } : {}),
  });
}

function fromQuestionInput(q: QuestionInput, position: number): Question {
  return {
    index: q.index ?? position + 1,
    type: q.type as QuestionType,
    stem: q.stem,
    options: q.options.map((o) => ({ label: o.label, text: o.text, ref: o.ref ?? null })),
    score: q.score ?? null,
    answer: q.answer ?? null,
    // google.protobuf.Struct 在 protobuf-es 里就是 JsonObject；云端已限定值域为 string | number | bool | null | string[]。
    extra: (q.extra ?? {}) as QuestionExtra,
    ref: q.ref ?? null,
  };
}

/** AnalyzePageResponse → AnalyzeResult 的纯函数映射（`bigint → string`，`optional → null`）。 */
export function fromAnalyzePageResponse(res: AnalyzePageResponse): AnalyzeResult {
  const a = res.analysis;
  const analysis: PageAnalysis = {
    isQuizPage: a?.isQuizPage ?? false,
    reason: a?.reason ?? '',
    title: a?.title ?? null,
    questions: (a?.questions ?? []).map(fromQuestionInput),
    navigation: {
      next: a?.navigation?.next ?? null,
      prev: a?.navigation?.prev ?? null,
      jumps: (a?.navigation?.jumps ?? []).map((j) => ({ index: j.index, ref: j.ref })),
    },
  };
  return {
    analysis,
    reportId: res.reportId.toString(),
    questionIds: res.questionIds.map((id) => id.toString()),
    chargedCents: Number(res.chargedCents),
    balanceCents: Number(res.balanceCents),
  };
}

/** 云端解析当前页面（AI 判定 + 抽题 + 入库 + 扣费合一）。抛出 CloudError（中文可读）。 */
export function analyzePage(cloud: CloudConfig, input: AnalyzeInput, signal?: AbortSignal): Promise<AnalyzeResult> {
  return call(async () => {
    const client = createClient(QuestionService, createTransport(cloud.baseUrl));
    return fromAnalyzePageResponse(await client.analyzePage(toAnalyzePageRequest(cloud.examRoomId, input), { signal }));
  });
}

export interface SubmitInput {
  url: string;
  title: string;
  analysis: PageAnalysis;
  screenshot: Screenshot | null;
  sessionToken?: string;
  templateId: string;
}

/** 本地模板抽取结果 → SubmitPageRequest 的纯函数映射(`null → undefined`,`extra` 直接作为 Struct JSON)。 */
export function toSubmitPageRequest(examRoomId: string, input: SubmitInput): SubmitPageRequest {
  const { analysis, screenshot } = input;
  return create(SubmitPageRequestSchema, {
    examRoomId: BigInt(examRoomId),
    url: input.url,
    title: input.title,
    sessionToken: input.sessionToken ?? '',
    templateId: BigInt(input.templateId),
    analysis: create(PageAnalysisSchema, {
      isQuizPage: analysis.isQuizPage,
      reason: analysis.reason,
      ...(analysis.title === null ? {} : { title: analysis.title }),
      questions: analysis.questions.map((q) => ({
        index: q.index,
        type: q.type,
        stem: q.stem,
        options: q.options.map((o) => ({ label: o.label, text: o.text, ...(o.ref === null ? {} : { ref: o.ref }) })),
        ...(q.score === null ? {} : { score: q.score }),
        ...(q.answer === null ? {} : { answer: q.answer }),
        extra: q.extra,
        ...(q.ref === null ? {} : { ref: q.ref }),
      })),
      navigation: {
        ...(analysis.navigation.next === null ? {} : { next: analysis.navigation.next }),
        ...(analysis.navigation.prev === null ? {} : { prev: analysis.navigation.prev }),
        jumps: analysis.navigation.jumps.map((j) => ({ index: j.index, ref: j.ref })),
      },
    }),
    ...(screenshot ? { screenshot: toScreenshotInput(screenshot) } : {}),
  });
}

/** SubmitPageResponse → AnalyzeResult;`analysis` 原样回填(云端不返回解析)。 */
export function fromSubmitPageResponse(res: SubmitPageResponse, analysis: PageAnalysis): AnalyzeResult {
  return {
    analysis,
    reportId: res.reportId.toString(),
    questionIds: res.questionIds.map((id) => id.toString()),
    chargedCents: Number(res.chargedCents),
    balanceCents: Number(res.balanceCents),
  };
}

/** 提交本地模板抽取结果(入库 + 扣费,不经 AI)。抛出 CloudError。 */
export function submitPage(cloud: CloudConfig, input: SubmitInput, signal?: AbortSignal): Promise<AnalyzeResult> {
  return call(async () => {
    const client = createClient(QuestionService, createTransport(cloud.baseUrl));
    return fromSubmitPageResponse(await client.submitPage(toSubmitPageRequest(cloud.examRoomId, input), { signal }), input.analysis);
  });
}

// ---------------------------------------------------------------------------
// 页面模板
// ---------------------------------------------------------------------------

export interface PageTemplateDto {
  id: string;
  signature: string;
  body: string;
}

/** 该站点可用的模板(云端已过滤禁用项,按命中数降序)。 */
export function listPageTemplates(cloud: CloudConfig, host: string): Promise<PageTemplateDto[]> {
  return call(async () => {
    const res = await createClient(PageTemplateService, createTransport(cloud.baseUrl)).listPageTemplates({ host });
    return res.templates.map((t) => ({ id: t.id.toString(), signature: t.signature, body: t.body }));
  });
}

export function savePageTemplate(
  cloud: CloudConfig,
  params: { host: string; signature: string; body: string },
): Promise<{ id: string; version: number }> {
  return call(async () => {
    const res = await createClient(PageTemplateService, createTransport(cloud.baseUrl)).savePageTemplate(params);
    return { id: res.template?.id.toString() ?? '0', version: res.template?.version ?? 0 };
  });
}

export function reportPageTemplateFailure(cloud: CloudConfig, templateId: string): Promise<{ disabled: boolean }> {
  return call(async () => {
    const res = await createClient(PageTemplateService, createTransport(cloud.baseUrl)).reportPageTemplateFailure({
      templateId: BigInt(templateId),
    });
    return { disabled: res.disabled };
  });
}

// ---------------------------------------------------------------------------
// 实时答题
// ---------------------------------------------------------------------------

/** 打开一个实时答题会话；返回的 sessionToken 用于后续 SyncLiveSession/AnalyzePage。抛出 CloudError。 */
export function openLiveSession(
  cloud: CloudConfig,
  params: { clientLabel: string; pageUrl: string; pageTitle: string },
): Promise<{ sessionId: string; sessionToken: string }> {
  return call(async () => {
    const client = createClient(LiveService, createTransport(cloud.baseUrl));
    const response = await client.openLiveSession(
      create(OpenLiveSessionRequestSchema, {
        examRoomId: BigInt(cloud.examRoomId),
        clientLabel: params.clientLabel,
        pageUrl: params.pageUrl,
        pageTitle: params.pageTitle,
      }),
    );
    return { sessionId: response.sessionId.toString(), sessionToken: response.sessionToken };
  });
}

/**
 * 心跳 + 页面/报告指针更新 + 用户作答增量上传 + 远程答案下载 + 导航命令下发/确认，合一的轮询调用。
 * `reportId` 传 "0" 表示当前页无报告；`answers` 只需带变化的题目；`navAckSeq` 为插件已执行的最高导航命令 seq（未执行过传 "0"）。
 * 抛出 CloudError（NotFound 等由调用方按 `error.code` 处理）。
 */
export function syncLiveSession(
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
  return call(async () => {
    const client = createClient(LiveService, createTransport(cloud.baseUrl));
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
  });
}
