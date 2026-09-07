import { browser } from 'wxt/browser';
import { analyzePage } from '@/utils/agent';
import { complete, testConnection, type AiConfig } from '@/utils/ai';
import { respondWith, type Message, type MessageResponse, type MessageResults } from '@/utils/messages';
import { settingsItem, validateSettings } from '@/utils/settings';

/** 读取已保存的 AI 配置；缺项时拒绝，云端/考场是否配置不影响 AI 能力。 */
async function loadAiConfig(): Promise<AiConfig> {
  const settings = await settingsItem.getValue();
  const issues = validateSettings(settings);
  if (issues['ai.baseUrl'] || issues['ai.apiKey'] || issues['ai.model'] || issues['ai.maxTokens']) {
    throw new Error('AI 尚未配置完整，请先在设置页填写');
  }
  return settings.ai;
}

async function handle<M extends Message>(
  message: M,
): Promise<MessageResults[M['type']]>;
async function handle(message: Message): Promise<unknown> {
  switch (message.type) {
    case 'ai:test':
      return testConnection(message.config);
    case 'ai:complete':
      return complete(await loadAiConfig(), message.request);
    case 'agent:analyze': {
      const analysis = await analyzePage(await loadAiConfig(), message.snapshot);
      console.log('[GetTopic] 页面分析', message.snapshot.url, analysis);
      return analysis;
    }
    case 'settings:open':
      await browser.runtime.openOptionsPage();
      return;
  }
}

export default defineBackground(() => {
  browser.runtime.onMessage.addListener(
    (message: Message, _sender, sendResponse: (r: MessageResponse<unknown>) => void) =>
      respondWith(handle(message), sendResponse),
  );
});
