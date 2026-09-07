import { browser } from 'wxt/browser';
import type { PageAnalysis } from './agent';
import type { AiConfig, AiRequest, AiResult, AiTestResult } from './ai';
import type { PageSnapshot } from './page-snapshot';
import type { Screenshot } from './screenshot';
import type { CloudConfig } from './settings';

/** 一次检测的完整产物：AI 分析结果 + 截图；后续提交云端的单位。 */
export interface PageReport {
  url: string;
  title: string;
  analysis: PageAnalysis;
  /** 截图失败（如页面不在前台）时为 null，不阻断题目抽取。 */
  screenshot: Screenshot | null;
}

/** 发往 background 的消息；`type` 为判别字段。 */
export type Message =
  | { type: 'ai:test'; config: AiConfig }
  | { type: 'ai:complete'; request: AiRequest }
  | { type: 'agent:analyze'; snapshot: PageSnapshot }
  | { type: 'tab:capture' }
  | { type: 'settings:open' }
  | { type: 'cloud:submit'; report: PageReport }
  | { type: 'cloud:check'; cloud: CloudConfig };

export interface MessageResults {
  'ai:test': AiTestResult;
  'ai:complete': AiResult;
  'agent:analyze': PageAnalysis;
  /** 发送方所在标签页的可视区域截图 data URL。 */
  'tab:capture': string;
  'settings:open': void;
  'cloud:submit': { reportId: string; questionIds: string[] };
  'cloud:check': { name: string };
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
