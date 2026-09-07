import { z } from 'zod';
import {
  AiError,
  joinUrl,
  inputOutputUsage,
  type AiProvider,
  type AiResult,
} from './types';

const Response = z.object({
  model: z.string().default(''),
  content: z
    .array(z.object({ type: z.string(), text: z.string().optional() }))
    .default([]),
  usage: inputOutputUsage,
});

/** Anthropic Messages API：`POST /messages`，`x-api-key` 鉴权。 */
export const anthropicProvider: AiProvider = {
  format: 'anthropic',
  label: 'Claude Messages',
  description: 'Anthropic 官方 Messages API 及其兼容网关',
  defaultBaseUrl: 'https://api.anthropic.com/v1',
  defaultModel: 'claude-sonnet-4-5',
  modelSuggestions: ['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5'],

  prepare(config, request) {
    // Messages API 没有 JSON 模式参数，只能通过 system 约束。
    const system = request.json
      ? [request.system, '你必须只输出一个合法的 JSON 对象，不要输出其他任何文字。']
          .filter(Boolean)
          .join('\n\n')
      : request.system;
    return {
      url: joinUrl(config.baseUrl, '/messages'),
      headers: {
        'content-type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
        // 扩展 background 属于浏览器环境；官方端点要求显式声明。
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: config.maxTokens,
        ...(system ? { system } : {}),
        ...(request.temperature !== undefined
          ? { temperature: request.temperature }
          : {}),
        messages: request.messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
      }),
    };
  },

  parse(payload): AiResult {
    const parsed = Response.safeParse(payload);
    if (!parsed.success) throw new AiError('响应格式不符合 Messages API');
    const { model, content, usage } = parsed.data;
    const text = content
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('');
    if (!text) throw new AiError('响应中没有文本内容');
    return { text, model, usage };
  },
};
