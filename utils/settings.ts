import { storage } from 'wxt/utils/storage';

export interface CloudConfig {
  /** 云端服务根地址，如 `https://gettopic.example.com`。 */
  baseUrl: string;
  /** 已选考场的数字 id（uint64 十进制字符串）；'' = 未选，插件不可用。 */
  examRoomId: string;
  /** 已选考场名称，仅用于展示。 */
  examRoomName: string;
}

export interface Settings {
  cloud: CloudConfig;
}

/** 编译期注入的默认云端地址（`wxt.config.ts` `define`）：dev 为本地，build 为线上。 */
export const DEFAULT_CLOUD_BASE_URL: string = __CLOUD_BASE_URL__;

export const DEFAULT_SETTINGS: Settings = {
  cloud: { baseUrl: DEFAULT_CLOUD_BASE_URL, examRoomId: '', examRoomName: '' },
};

/** v1 设置形状：考场用云端生成的 code 字符串标识，并含本地 AI 配置；升级时只保留云端地址。 */
interface SettingsV1 {
  cloud?: { baseUrl?: string };
}

/** v1 → v2：考场改为按数字 id 选择、AI 迁到云端；旧考场码与 AI 配置丢弃。 */
export function migrateSettingsV2(old: SettingsV1): Settings {
  return { cloud: { baseUrl: old.cloud?.baseUrl || DEFAULT_CLOUD_BASE_URL, examRoomId: '', examRoomName: '' } };
}

export const settingsItem = storage.defineItem<Settings>('local:gettopic:settings', {
  fallback: DEFAULT_SETTINGS,
  version: 2,
  migrations: { 2: migrateSettingsV2 },
});

export const SETTINGS_FIELDS = ['cloud.baseUrl', 'cloud.examRoomId'] as const;

export type SettingsField = (typeof SETTINGS_FIELDS)[number];

export type SettingsIssues = Partial<Record<SettingsField, string>>;

export function isHttpUrl(value: string): boolean {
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
  const { cloud } = settings;

  if (!cloud.baseUrl.trim()) issues['cloud.baseUrl'] = '请填写云端服务地址';
  else if (!isHttpUrl(cloud.baseUrl)) issues['cloud.baseUrl'] = '必须是 http(s) 地址';

  if (!cloud.examRoomId.trim()) issues['cloud.examRoomId'] = '请选择考场';

  return issues;
}

/** 去除首尾空白并保证类型完整，落库前调用。 */
export function normalizeSettings(settings: Settings): Settings {
  return {
    cloud: {
      baseUrl: settings.cloud.baseUrl.trim().replace(/\/+$/, ''),
      examRoomId: settings.cloud.examRoomId.trim(),
      examRoomName: settings.cloud.examRoomName.trim(),
    },
  };
}
