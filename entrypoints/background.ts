import { browser } from 'wxt/browser';
import { Code } from '@connectrpc/connect';
import { analyzePage } from '@/utils/agent';
import { analyzeActiveTab } from '@/utils/analyze-active-tab';
import { complete, testConnection, type AiConfig } from '@/utils/ai';
import { checkExamRoom, CloudError, openLiveSession, submitReport, syncLiveSession } from '@/utils/cloud';
import { captureTab } from '@/utils/capture';
import { settingsItem, validateSettings, type CloudConfig } from '@/utils/settings';

/** 读取已保存的 AI 配置；缺项时拒绝，云端/考场是否配置不影响 AI 能力。 */
async function loadAiConfig(): Promise<AiConfig> {
  const settings = await settingsItem.getValue();
  const issues = validateSettings(settings);
  if (issues['ai.baseUrl'] || issues['ai.apiKey'] || issues['ai.model'] || issues['ai.maxTokens']) {
    throw new Error('AI 尚未配置完整，请先在设置页填写');
  }
  return settings.ai;
}

/** 读取已保存的云端配置；地址/考场缺失时拒绝，提交前必须两者齐备。 */
async function loadCloudConfig(): Promise<CloudConfig> {
  const { cloud } = await settingsItem.getValue();
  let validUrl = false;
  try {
    validUrl = ['http:', 'https:'].includes(new URL(cloud.baseUrl).protocol);
  } catch {
    validUrl = false;
  }
  if (!cloud.baseUrl.trim() || !validUrl) throw new Error('云端地址未配置');
  if (!cloud.examRoomId.trim()) throw new Error('考场标识未配置');
  return cloud;
}

/** 进行中的页面分析；content script 用 requestId 取消（切题/重新点击时放弃旧请求）。 */
const analyses = new Map<string, AbortController>();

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
      const controller = new AbortController();
      if (message.requestId) analyses.set(message.requestId, controller);
      try {
        const analysis = await analyzePage(await loadAiConfig(), message.snapshot, controller.signal);
        console.log('[GetTopic] 页面分析', message.snapshot.url, analysis);
        return analysis;
      } finally {
        if (message.requestId) analyses.delete(message.requestId);
      }
    }
    case 'agent:cancel':
      analyses.get(message.requestId)?.abort();
      analyses.delete(message.requestId);
      return;
    case 'tab:capture':
      // 激活标签页用 captureVisibleTab，后台标签页走 DevTools 协议；依赖 host_permissions <all_urls> + debugger。
      return captureTab(sender.tab);
    case 'settings:open':
      await browser.runtime.openOptionsPage();
      return;
    case 'cloud:submit':
      return submitReport(await loadCloudConfig(), message.report, message.sessionToken);
    case 'cloud:check':
      return checkExamRoom(message.cloud);
    case 'cloud:live-open':
      return openLiveSession(await loadCloudConfig(), {
        clientLabel: message.clientLabel,
        pageUrl: message.pageUrl,
        pageTitle: message.pageTitle,
      });
    case 'cloud:live-sync': {
      try {
        return await syncLiveSession(await loadCloudConfig(), {
          sessionToken: message.sessionToken,
          pageUrl: message.pageUrl,
          pageTitle: message.pageTitle,
          reportId: message.reportId,
          answers: message.answers,
          navAckSeq: message.navAckSeq,
        });
      } catch (error) {
        // session_token 失效（如插件重装、会话过期）时不当作错误，让 content script 清空本地会话后自愈。
        if (error instanceof CloudError && error.code === Code.NotFound) return { notFound: true };
        throw error;
      }
    }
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
