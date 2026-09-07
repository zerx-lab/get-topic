import { storage } from 'wxt/utils/storage';
import { AI_API_FORMATS, type AiApiFormat, type AiConfig } from './ai/types';

export interface CloudConfig {
  /** 云端服务根地址，如 `https://gettopic.example.com`。 */
  baseUrl: string;
  /** 考场标识；未填时插件不可用。 */
  examRoomId: string;
}

export interface Settings {
  cloud: CloudConfig;
  ai: AiConfig;
}

export const DEFAULT_SETTINGS: Settings = {
  cloud: { baseUrl: '', examRoomId: '' },
  ai: {
    format: 'openai-chat',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    model: 'gpt-4.1-mini',
    maxTokens: 4096,
  },
};

export const settingsItem = storage.defineItem<Settings>('local:gettopic:settings', {
  fallback: DEFAULT_SETTINGS,
  version: 1,
});

export const SETTINGS_FIELDS = [
  'cloud.baseUrl',
  'cloud.examRoomId',
  'ai.format',
  'ai.baseUrl',
  'ai.apiKey',
  'ai.model',
  'ai.maxTokens',
] as const;

export type SettingsField = (typeof SETTINGS_FIELDS)[number];

export type SettingsIssues = Partial<Record<SettingsField, string>>;

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 返回字段级校验信息；空对象表示可用。 */
export function validateSettings(settings: Settings): SettingsIssues {
  const issues: SettingsIssues = {};
  const { cloud, ai } = settings;

  if (!cloud.baseUrl.trim()) issues['cloud.baseUrl'] = '请填写云端服务地址';
  else if (!isHttpUrl(cloud.baseUrl)) issues['cloud.baseUrl'] = '必须是 http(s) 地址';

  if (!cloud.examRoomId.trim()) issues['cloud.examRoomId'] = '考场标识为必填项';

  if (!AI_API_FORMATS.includes(ai.format)) issues['ai.format'] = '未知的 API 格式';
  if (!ai.baseUrl.trim()) issues['ai.baseUrl'] = '请填写 API 地址';
  else if (!isHttpUrl(ai.baseUrl)) issues['ai.baseUrl'] = '必须是 http(s) 地址';
  if (!ai.apiKey.trim()) issues['ai.apiKey'] = '请填写 API Key';
  if (!ai.model.trim()) issues['ai.model'] = '请填写模型名称';
  if (!Number.isInteger(ai.maxTokens) || ai.maxTokens < 1) {
    issues['ai.maxTokens'] = '必须是正整数';
  }

  return issues;
}

/** 去除首尾空白并保证类型完整，落库前调用。 */
export function normalizeSettings(settings: Settings): Settings {
  const format: AiApiFormat = AI_API_FORMATS.includes(settings.ai.format)
    ? settings.ai.format
    : DEFAULT_SETTINGS.ai.format;
  return {
    cloud: {
      baseUrl: settings.cloud.baseUrl.trim().replace(/\/+$/, ''),
      examRoomId: settings.cloud.examRoomId.trim(),
    },
    ai: {
      format,
      baseUrl: settings.ai.baseUrl.trim().replace(/\/+$/, ''),
      apiKey: settings.ai.apiKey.trim(),
      model: settings.ai.model.trim(),
      maxTokens: Math.max(1, Math.floor(settings.ai.maxTokens) || 0),
    },
  };
}
