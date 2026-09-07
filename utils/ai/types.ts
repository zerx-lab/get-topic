import { z } from 'zod';

/** 三种上游 API 格式；决定请求路径、鉴权头、请求体与响应解析。 */
export type AiApiFormat = 'anthropic' | 'openai-chat' | 'openai-responses';

export const AI_API_FORMATS: readonly AiApiFormat[] = [
  'anthropic',
  'openai-chat',
  'openai-responses',
];

export interface AiConfig {
  format: AiApiFormat;
  /** 形如 `https://api.openai.com/v1`，不含具体接口路径。 */
  baseUrl: string;
  apiKey: string;
  model: string;
  maxTokens: number;
}

export interface AiMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiRequest {
  system?: string;
  messages: AiMessage[];
  temperature?: number;
  /** 要求模型输出 JSON 对象；各格式映射到各自的 JSON 模式参数。 */
  json?: boolean;
}

export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface AiResult {
  text: string;
  model: string;
  usage?: AiUsage;
}

/** 已序列化、可直接交给 fetch 的请求。 */
export interface PreparedRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

export interface AiProvider {
  readonly format: AiApiFormat;
  readonly label: string;
  readonly description: string;
  readonly defaultBaseUrl: string;
  readonly defaultModel: string;
  readonly modelSuggestions: readonly string[];
  prepare(config: AiConfig, request: AiRequest): PreparedRequest;
  /** 解析上游成功响应；形状不符或无文本时抛 AiError。 */
  parse(payload: unknown): AiResult;
}

export class AiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'AiError';
  }
}

export function joinUrl(baseUrl: string, path: string): string {
  return baseUrl.replace(/\/+$/, '') + path;
}

const ErrorBody = z.object({
  error: z.union([z.object({ message: z.string().min(1) }), z.string().min(1)]),
});

/** OpenAI / Anthropic 错误体均为 `{ error: { message } }`；其余情况回退到状态码。 */
export function extractErrorMessage(payload: unknown, status: number): string {
  const parsed = ErrorBody.safeParse(payload);
  if (!parsed.success) return `HTTP ${status}`;
  const { error } = parsed.data;
  return typeof error === 'string' ? error : error.message;
}

/** usage 字段两个计数任一缺失即整体视为缺失，不影响主结果解析。 */
const usageOf = <T extends z.ZodRawShape>(shape: T, pick: (u: z.infer<z.ZodObject<T>>) => AiUsage) =>
  z.object(shape).transform(pick).optional().catch(undefined);

/** Anthropic Messages 与 OpenAI Responses 共用的 usage 形状。 */
export const inputOutputUsage = usageOf(
  { input_tokens: z.number(), output_tokens: z.number() },
  (u) => ({ inputTokens: u.input_tokens, outputTokens: u.output_tokens }),
);

/** OpenAI Chat Completions 的 usage 形状。 */
export const promptCompletionUsage = usageOf(
  { prompt_tokens: z.number(), completion_tokens: z.number() },
  (u) => ({ inputTokens: u.prompt_tokens, outputTokens: u.completion_tokens }),
);
