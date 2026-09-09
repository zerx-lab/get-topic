import { describe, expect, it } from 'vitest';
import { DEFAULT_CLOUD_BASE_URL, migrateSettingsV2, validateSettings } from './settings';

describe('settings', () => {
  it('migrates v1 settings keeping only the cloud base URL', () => {
    const v1 = {
      cloud: { baseUrl: 'https://cloud.example.com', examRoomId: 'old-exam-code' },
      ai: { format: 'openai-chat', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk', model: 'm', maxTokens: 1 },
    };
    expect(migrateSettingsV2(v1)).toEqual({
      cloud: { baseUrl: 'https://cloud.example.com', examRoomId: '', examRoomName: '' },
    });
    expect(migrateSettingsV2({})).toEqual({ cloud: { baseUrl: DEFAULT_CLOUD_BASE_URL, examRoomId: '', examRoomName: '' } });
  });

  it('requires a base URL and a selected room', () => {
    expect(validateSettings({ cloud: { baseUrl: 'ftp://x', examRoomId: '', examRoomName: '' } })).toEqual({
      'cloud.baseUrl': '必须是 http(s) 地址',
      'cloud.examRoomId': '请选择考场',
    });
    expect(validateSettings({ cloud: { baseUrl: 'http://localhost:8080', examRoomId: '3', examRoomName: 'R' } })).toEqual({});
  });
});
