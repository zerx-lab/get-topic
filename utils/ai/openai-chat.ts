import { z } from 'zod';
import {
  AiError,
  joinUrl,
  promptCompletionUsage,
  type AiProvider,
  type AiResult,
} from './types';

const Response = z.object({
  model: z.string().default(''),
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullable().optional() }).optional(),
      }),
    )
    .default([]),
  usage: promptCompletionUsage,
});

/** OpenAI Chat Completions：`POST /chat/completions`，绝大多数第三方兼容服务采用此格式。 */
export const openaiChatProvider: AiProvider = {
  format: 'openai-chat',
  label: 'OpenAI Chat',
  description: '/chat/completions，兼容 DeepSeek、Qwen、OpenRouter 等第三方服务',
  defaultBaseUrl: 'https://api.openai.com/v1',
  defaultModel: 'gpt-4.1-mini',
  modelSuggestions: ['gpt-4.1', 'gpt-4.1-mini', 'gpt-4o-mini', 'deepseek-chat'],

  prepare(config, request) {
    return {
      url: joinUrl(config.baseUrl, '/chat/completions'),
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: config.maxTokens,
        ...(request.temperature !== undefined
          ? { temperature: request.temperature }
          : {}),
        ...(request.json ? { response_format: { type: 'json_object' } } : {}),
        messages: [
          ...(request.system
            ? [{ role: 'system' as const, content: request.system }]
            : []),
          ...request.messages.map((m) => ({ role: m.role, content: m.content })),
        ],
      }),
    };
  },

  parse(payload): AiResult {
    const parsed = Response.safeParse(payload);
    if (!parsed.success) throw new AiError('响应格式不符合 Chat Completions API');
    const { model, choices, usage } = parsed.data;
    const text = choices[0]?.message?.content ?? '';
    if (!text) throw new AiError('响应中没有文本内容');
    return { text, model, usage };
  },
};
