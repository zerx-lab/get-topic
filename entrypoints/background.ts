import { browser } from 'wxt/browser';
import { analyzePage } from '@/utils/agent';
import { analyzeActiveTab } from '@/utils/analyze-active-tab';
import { complete, testConnection, type AiConfig } from '@/utils/ai';
import { respondWith, type Message, type MessageResponse, type MessageResults } from '@/utils/messages';
import { SCREENSHOT_QUALITY } from '@/utils/screenshot';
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
  sender: Browser.runtime.MessageSender,
): Promise<MessageResults[M['type']]>;
async function handle(message: Message, sender: Browser.runtime.MessageSender): Promise<unknown> {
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
    case 'tab:capture': {
      // captureVisibleTab 只能截当前窗口的激活标签页；依赖 host_permissions <all_urls>。
      const windowId = sender.tab?.windowId;
      if (windowId === undefined) throw new Error('只能从页面内发起截图');
      return browser.tabs.captureVisibleTab(windowId, {
        format: 'jpeg',
        quality: SCREENSHOT_QUALITY,
      });
    }
    case 'settings:open':
      await browser.runtime.openOptionsPage();
      return;
  }
}

export default defineBackground(() => {
  browser.runtime.onMessage.addListener(
    (message: Message, sender, sendResponse: (r: MessageResponse<unknown>) => void) =>
      respondWith(handle(message, sender), sendResponse),
  );

  // 快捷键触发；结果与错误由 content script 的悬浮按钮和控制台呈现。
  browser.commands.onCommand.addListener((command) => {
    if (command !== 'analyze-page') return;
    analyzeActiveTab().catch((error: unknown) => {
      console.warn('[GetTopic] 快捷键检测失败：', error instanceof Error ? error.message : error);
    });
  });
});
