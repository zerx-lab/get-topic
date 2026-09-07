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
  output: z
    .array(
      z.object({
        type: z.string(),
        content: z
          .array(z.object({ type: z.string(), text: z.string().optional() }))
          .optional(),
      }),
    )
    .default([]),
  usage: inputOutputUsage,
});

/** OpenAI Responses API：`POST /responses`，OpenAI 新一代接口。 */
export const openaiResponsesProvider: AiProvider = {
  format: 'openai-responses',
  label: 'OpenAI Responses',
  description: '/responses，OpenAI 官方推荐的新接口',
  defaultBaseUrl: 'https://api.openai.com/v1',
  defaultModel: 'gpt-4.1-mini',
  modelSuggestions: ['gpt-5', 'gpt-5-mini', 'gpt-4.1', 'gpt-4.1-mini'],

  prepare(config, request) {
    return {
      url: joinUrl(config.baseUrl, '/responses'),
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        max_output_tokens: config.maxTokens,
        ...(request.system ? { instructions: request.system } : {}),
        ...(request.temperature !== undefined
          ? { temperature: request.temperature }
          : {}),
        ...(request.json ? { text: { format: { type: 'json_object' } } } : {}),
        input: request.messages.map((m) => ({
          role: m.role,
          content: m.content,
        })),
      }),
    };
  },

  parse(payload): AiResult {
    const parsed = Response.safeParse(payload);
    if (!parsed.success) throw new AiError('响应格式不符合 Responses API');
    const { model, output, usage } = parsed.data;
    const text = output
      .filter((item) => item.type === 'message')
      .flatMap((item) => item.content ?? [])
      .filter((part) => part.type === 'output_text')
      .map((part) => part.text ?? '')
      .join('');
    if (!text) throw new AiError('响应中没有文本内容');
    return { text, model, usage };
  },
};
