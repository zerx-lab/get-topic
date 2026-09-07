import { anthropicProvider } from './anthropic';
import { openaiChatProvider } from './openai-chat';
import { openaiResponsesProvider } from './openai-responses';
import {
  AiError,
  extractErrorMessage,
  type AiApiFormat,
  type AiConfig,
  type AiProvider,
  type AiRequest,
  type AiResult,
} from './types';

export * from './types';

export const AI_PROVIDERS: Record<AiApiFormat, AiProvider> = {
  anthropic: anthropicProvider,
  'openai-chat': openaiChatProvider,
  'openai-responses': openaiResponsesProvider,
};

export interface AiTestResult extends AiResult {
  latencyMs: number;
}

const DEFAULT_TIMEOUT_MS = 60_000;

/** 单次非流式补全；网络错误、非 2xx、响应形状错误统一抛 AiError。 */
export async function complete(
  config: AiConfig,
  request: AiRequest,
  signal?: AbortSignal,
): Promise<AiResult> {
  const provider = AI_PROVIDERS[config.format];
  const prepared = provider.prepare(config, request);

  const timeout = AbortSignal.timeout(DEFAULT_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(prepared.url, {
      method: 'POST',
      headers: prepared.headers,
      body: prepared.body,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (error) {
    if (timeout.aborted) throw new AiError('请求超时');
    if (signal?.aborted) throw new AiError('请求已取消');
    throw new AiError(
      `无法连接到 ${prepared.url}：${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const raw = await response.text();
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    if (!response.ok) throw new AiError(`HTTP ${response.status}`, response.status);
    throw new AiError('响应不是合法 JSON');
  }
  if (!response.ok) {
    throw new AiError(extractErrorMessage(payload, response.status), response.status);
  }
  return provider.parse(payload);
}

/** 发送最小请求验证地址、密钥与模型是否可用。 */
export async function testConnection(config: AiConfig): Promise<AiTestResult> {
  const started = performance.now();
  const result = await complete(
    { ...config, maxTokens: Math.min(config.maxTokens, 32) },
    { messages: [{ role: 'user', content: '只回复 OK' }], temperature: 0 },
  );
  return { ...result, latencyMs: Math.round(performance.now() - started) };
}
