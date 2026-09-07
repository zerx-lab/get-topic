import { describe, expect, it } from 'vitest';
import { anthropicProvider } from './anthropic';
import { openaiChatProvider } from './openai-chat';
import { openaiResponsesProvider } from './openai-responses';
import { AiError, extractErrorMessage, type AiConfig, type AiRequest } from './types';

const config: AiConfig = {
  format: 'openai-chat',
  baseUrl: 'https://example.com/v1/',
  apiKey: 'sk-test',
  model: 'm',
  maxTokens: 128,
};

const request: AiRequest = {
  system: 'sys',
  messages: [{ role: 'user', content: 'hi' }],
  temperature: 0,
  json: true,
};

describe('anthropic', () => {
  it('builds Messages request with browser access header and JSON hint in system', () => {
    const prepared = anthropicProvider.prepare(config, request);
    expect(prepared.url).toBe('https://example.com/v1/messages');
    expect(prepared.headers['x-api-key']).toBe('sk-test');
    expect(prepared.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    const body = JSON.parse(prepared.body);
    expect(body.max_tokens).toBe(128);
    expect(body.system).toMatch(/^sys\n\n.*JSON/);
    expect(body.messages).toEqual([{ role: 'user', content: 'hi' }]);
    expect(body.response_format).toBeUndefined();
  });

  it('joins text blocks and maps usage', () => {
    const result = anthropicProvider.parse({
      model: 'claude',
      content: [
        { type: 'text', text: 'a' },
        { type: 'tool_use', id: 'x' },
        { type: 'text', text: 'b' },
      ],
      usage: { input_tokens: 3, output_tokens: 5 },
    });
    expect(result).toEqual({
      text: 'ab',
      model: 'claude',
      usage: { inputTokens: 3, outputTokens: 5 },
    });
  });

  it('rejects responses with no text', () => {
    expect(() => anthropicProvider.parse({ content: [] })).toThrow(AiError);
  });
});

describe('openai-chat', () => {
  it('puts system into messages and enables json_object', () => {
    const prepared = openaiChatProvider.prepare(config, request);
    expect(prepared.url).toBe('https://example.com/v1/chat/completions');
    expect(prepared.headers.authorization).toBe('Bearer sk-test');
    const body = JSON.parse(prepared.body);
    expect(body.messages[0]).toEqual({ role: 'system', content: 'sys' });
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.max_tokens).toBe(128);
  });

  it('parses first choice and usage; tolerates missing usage', () => {
    expect(
      openaiChatProvider.parse({
        model: 'gpt',
        choices: [{ message: { content: 'ok' } }],
        usage: { prompt_tokens: 1, completion_tokens: 2 },
      }),
    ).toEqual({ text: 'ok', model: 'gpt', usage: { inputTokens: 1, outputTokens: 2 } });
    expect(
      openaiChatProvider.parse({ choices: [{ message: { content: 'ok' } }] }).usage,
    ).toBeUndefined();
  });

  it('rejects null content', () => {
    expect(() =>
      openaiChatProvider.parse({ choices: [{ message: { content: null } }] }),
    ).toThrow(AiError);
  });
});

describe('openai-responses', () => {
  it('uses instructions, input and text.format', () => {
    const prepared = openaiResponsesProvider.prepare(config, request);
    expect(prepared.url).toBe('https://example.com/v1/responses');
    const body = JSON.parse(prepared.body);
    expect(body.instructions).toBe('sys');
    expect(body.input).toEqual([{ role: 'user', content: 'hi' }]);
    expect(body.max_output_tokens).toBe(128);
    expect(body.text).toEqual({ format: { type: 'json_object' } });
  });

  it('skips reasoning items and concatenates output_text parts', () => {
    const result = openaiResponsesProvider.parse({
      model: 'gpt-5',
      output: [
        { type: 'reasoning', summary: [] },
        {
          type: 'message',
          content: [
            { type: 'output_text', text: 'foo' },
            { type: 'refusal', refusal: 'no' },
            { type: 'output_text', text: 'bar' },
          ],
        },
      ],
      usage: { input_tokens: 10, output_tokens: 20 },
    });
    expect(result.text).toBe('foobar');
    expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 20 });
  });
});

describe('extractErrorMessage', () => {
  it('reads nested and string error bodies, falls back to status', () => {
    expect(extractErrorMessage({ error: { message: 'bad key' } }, 401)).toBe('bad key');
    expect(extractErrorMessage({ error: 'nope' }, 400)).toBe('nope');
    expect(extractErrorMessage({ error: { message: '' } }, 500)).toBe('HTTP 500');
    expect(extractErrorMessage('<html>', 502)).toBe('HTTP 502');
  });
});
