import { browser } from 'wxt/browser';
import type { Account } from './account';
import type { PageAnalysis } from './analysis';
import type { PageSnapshot } from './page-snapshot';
import type { Screenshot } from './screenshot';
import type { StoredTemplate } from './template/types';

/** 一次检测的完整产物：云端解析结果 + 截图；popup 展示用。 */
export interface PageReport {
  url: string;
  title: string;
  analysis: PageAnalysis;
  /** 截图失败（如页面不在前台）时为 null，不阻断题目抽取。 */
  screenshot: Screenshot | null;
}

/** 云端 AnalyzePage 的结果：解析 + 入库 id + 本次扣费与余额（分）。`reportId === '0'` = 未入库。 */
export interface AnalyzeResult {
  analysis: PageAnalysis;
  reportId: string;
  questionIds: string[];
  chargedCents: number;
  balanceCents: number;
}

/** 操作员为一道题设置的远程答案；编码同 user_answer（"," 连接选项 label / 原始文本）。 */
export interface LiveAnswerDto {
  questionId: string;
  answer: string;
  note: string;
  updatedAt: string;
}

/** 插件本地观测到的题目作答；同步请求里的增量单位。 */
export interface LiveAnswerStateDto {
  questionId: string;
  userAnswer: string;
}

/** 一次导航命令：kind 为 next/prev/jump；jump 时 index 为目标题号。 */
export interface LiveNavDto {
  seq: string;
  kind: 'next' | 'prev' | 'jump';
  index: number;
}

/** SyncLiveSession 的结果；session_token 失效时云端返回 NotFound，background 转成 notFound 标记而非抛错，
 * 便于 content script 区分“需要清空本地会话”与“网络/其他错误”。 */
export type LiveSyncResult =
  | { notFound: true }
  | { notFound?: false; assisting: boolean; answers: LiveAnswerDto[]; nav?: LiveNavDto };

/** 发往 background 的消息；`type` 为判别字段。 */
export type Message =
  | {
      type: 'cloud:analyze';
      snapshot: PageSnapshot;
      screenshot: Screenshot | null;
      sessionToken?: string;
      requestId?: string;
    }
  | {
      type: 'cloud:submit';
      url: string;
      title: string;
      analysis: PageAnalysis;
      screenshot: Screenshot | null;
      sessionToken?: string;
      templateId: string;
      requestId?: string;
    }
  | { type: 'cloud:cancel'; requestId: string }
  | { type: 'tab:capture' }
  | { type: 'settings:open' }
  | { type: 'cloud:live-open'; clientLabel: string; pageUrl: string; pageTitle: string }
  /** 取发送方标签页上次打开的会话（同 tab 刷新 / 跳转复用）；没有则 null，不会新建。 */
  | { type: 'cloud:live-restore' }
  | {
      type: 'cloud:live-sync';
      sessionToken: string;
      pageUrl: string;
      pageTitle: string;
      reportId: string;
      answers: LiveAnswerStateDto[];
      navAckSeq: string;
    }
  | {
      type: 'auth:login';
      baseUrl: string;
      email: string;
      password: string;
      captchaId?: string;
      captchaCode?: string;
      totpCode?: string;
    }
  | { type: 'auth:register'; baseUrl: string; email: string; name: string; password: string }
  | { type: 'auth:verify-email'; baseUrl: string; email: string; code: string }
  | { type: 'auth:resend-verification'; baseUrl: string; email: string }
  | { type: 'auth:captcha'; baseUrl: string }
  | { type: 'auth:logout' }
  | { type: 'rooms:list' }
  | { type: 'rooms:create'; name: string }
  | { type: 'billing:wallet' }
  | { type: 'billing:redeem'; code: string }
  | { type: 'templates:list'; host: string }
  | { type: 'templates:save'; host: string; signature: string; body: string }
  | { type: 'templates:report-failure'; templateId: string };

/** 邮箱验证码时效（秒）与重新发送冷却（秒）。 */
export interface VerificationTicket {
  expiresIn: number;
  resendAfter: number;
}

export interface MessageResults {
  'cloud:analyze': AnalyzeResult;
  'cloud:submit': AnalyzeResult;
  'cloud:cancel': void;
  /** 发送方所在标签页的可视区域截图 data URL。 */
  'tab:capture': string;
  'settings:open': void;
  'cloud:live-open': { sessionId: string; sessionToken: string };
  'cloud:live-restore': { sessionId: string; sessionToken: string } | null;
  'cloud:live-sync': LiveSyncResult;
  'auth:login': { totpRequired: true } | { totpRequired: false; account: Account };
  /** 注册只创建待验证申请并发送邮箱验证码；账户在 `auth:verify-email` 成功后才存在。 */
  'auth:register': VerificationTicket;
  'auth:verify-email': Account;
  'auth:resend-verification': VerificationTicket;
  'auth:captcha': { captchaId: string; imageBase64: string };
  'auth:logout': void;
  'rooms:list': { id: string; name: string; status: boolean }[];
  'rooms:create': { id: string; name: string };
  'billing:wallet': { balanceCents: number; priceCents: number };
  'billing:redeem': { amountCents: number; balanceCents: number };
  /** background 已 JSON.parse body;解析失败的条目已丢弃。 */
  'templates:list': StoredTemplate[];
  'templates:save': { id: string; version: number };
  'templates:report-failure': void;
}

/** 发往页面 content script 的消息。 */
export type TabMessage = { type: 'page:analyze' };

export interface TabMessageResults {
  'page:analyze': PageReport;
}

export type MessageResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

/** 向 background 发送消息并解包响应；失败时抛出带原始错误文本的 Error。 */
export async function sendMessage<M extends Message>(
  message: M,
): Promise<MessageResults[M['type']]> {
  const response: MessageResponse<MessageResults[M['type']]> =
    await browser.runtime.sendMessage(message);
  if (!response.ok) throw new Error(response.error);
  return response.data;
}

/** 向指定标签页的 content script 发送消息；未注入时 sendMessage 会直接 reject。 */
export async function sendTabMessage<M extends TabMessage>(
  tabId: number,
  message: M,
): Promise<TabMessageResults[M['type']]> {
  const response: MessageResponse<TabMessageResults[M['type']]> =
    await browser.tabs.sendMessage(tabId, message);
  if (!response.ok) throw new Error(response.error);
  return response.data;
}

/** 把 handler 的 Promise 结果包装成 MessageResponse 并回传；供 onMessage 监听器复用。 */
export function respondWith<T>(
  work: Promise<T>,
  sendResponse: (response: MessageResponse<T>) => void,
): true {
  work.then(
    (data) => sendResponse({ ok: true, data }),
    (error: unknown) =>
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }),
  );
  // 异步响应必须返回 true 保持通道打开。
  return true;
}
