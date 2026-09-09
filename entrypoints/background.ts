import { browser } from 'wxt/browser';
import { Code } from '@connectrpc/connect';
import { accountItem, type Account } from '@/utils/account';
import { analyzeActiveTab } from '@/utils/analyze-active-tab';
import {
  analyzePage,
  CloudError,
  createExamRoom,
  getCaptcha,
  getMyWallet,
  listExamRooms,
  listPageTemplates,
  login,
  logout,
  openLiveSession,
  redeemCode,
  register,
  resendVerification,
  reportPageTemplateFailure,
  savePageTemplate,
  submitPage,
  syncLiveSession,
  verifyEmail,
} from '@/utils/cloud';
import { captureTab } from '@/utils/capture';
import { clearTabSession, readTabSession, writeTabSession } from '@/utils/live/storage';
import type { PageTemplate, StoredTemplate } from '@/utils/template/types';
import { isHttpUrl, settingsItem, type CloudConfig } from '@/utils/settings';

/** 读取已保存的云端地址；缺失或非法时拒绝（账户 / 考场 / 钱包操作只需地址）。 */
async function loadCloudBase(): Promise<CloudConfig> {
  const { cloud } = await settingsItem.getValue();
  if (!cloud.baseUrl.trim() || !isHttpUrl(cloud.baseUrl)) throw new Error('云端地址未配置');
  return cloud;
}

/** 读取已保存的云端配置；解析与实时会话还必须已选择考场。 */
async function loadCloudConfig(): Promise<CloudConfig> {
  const cloud = await loadCloudBase();
  if (!cloud.examRoomId.trim()) throw new Error('未选择考场，请在设置页选择');
  return cloud;
}

/** 当前云端地址下的已登录账户；未登录或地址已变更时拒绝。 */
async function requireAccount(baseUrl: string): Promise<Account> {
  const account = await accountItem.getValue();
  if (!account || account.baseUrl !== baseUrl) throw new Error('未登录，请在设置页登录');
  return account;
}

/** 进行中的页面解析；content script 用 requestId 取消（切题/重新点击时放弃旧请求）。 */
const analyses = new Map<string, AbortController>();

/** 按站点缓存云端模板列表;保存 / 上报失败 / 提交失败后失效,避免反复拉取。 */
const TEMPLATE_CACHE_TTL_MS = 5 * 60_000;
const templateCache = new Map<string, { at: number; templates: StoredTemplate[] }>();

async function loadTemplates(host: string): Promise<StoredTemplate[]> {
  const hit = templateCache.get(host);
  if (hit && Date.now() - hit.at < TEMPLATE_CACHE_TTL_MS) return hit.templates;
  const cloud = await loadCloudConfig();
  await requireAccount(cloud.baseUrl);
  const templates: StoredTemplate[] = [];
  for (const t of await listPageTemplates(cloud, host)) {
    try {
      templates.push({ id: t.id, signature: t.signature, body: JSON.parse(t.body) as PageTemplate });
    } catch (error) {
      console.warn('[GetTopic] 页面模板 body 无法解析,已跳过', t.id, error);
    }
  }
  templateCache.set(host, { at: Date.now(), templates });
  return templates;
}

async function handle<M extends Message>(
  message: M,
  sender: Browser.runtime.MessageSender,
): Promise<MessageResults[M['type']]>;
async function handle(message: Message, sender: Browser.runtime.MessageSender): Promise<unknown> {
  switch (message.type) {
    case 'cloud:analyze': {
      const cloud = await loadCloudConfig();
      await requireAccount(cloud.baseUrl);
      const controller = new AbortController();
      if (message.requestId) analyses.set(message.requestId, controller);
      try {
        const result = await analyzePage(
          cloud,
          { snapshot: message.snapshot, screenshot: message.screenshot, sessionToken: message.sessionToken },
          controller.signal,
        );
        console.log('[GetTopic] 页面解析', message.snapshot.url, result);
        return result;
      } finally {
        if (message.requestId) analyses.delete(message.requestId);
      }
    }
    case 'cloud:submit': {
      const cloud = await loadCloudConfig();
      await requireAccount(cloud.baseUrl);
      const controller = new AbortController();
      if (message.requestId) analyses.set(message.requestId, controller);
      try {
        const result = await submitPage(
          cloud,
          {
            url: message.url,
            title: message.title,
            analysis: message.analysis,
            screenshot: message.screenshot,
            sessionToken: message.sessionToken,
            templateId: message.templateId,
          },
          controller.signal,
        );
        console.log('[GetTopic] 模板提交', message.url, result);
        return result;
      } catch (error) {
        // 模板不存在 / 站点不符等云端拒绝:让下一次检测重新拉取模板。
        if (error instanceof CloudError) templateCache.delete(new URL(message.url).hostname);
        throw error;
      } finally {
        if (message.requestId) analyses.delete(message.requestId);
      }
    }
    case 'cloud:cancel':
      analyses.get(message.requestId)?.abort();
      analyses.delete(message.requestId);
      return;
    case 'tab:capture':
      // 激活标签页用 captureVisibleTab，后台标签页走 DevTools 协议；依赖 host_permissions <all_urls> + debugger。
      return captureTab(sender.tab);
    case 'settings:open':
      await browser.runtime.openOptionsPage();
      return;
    case 'cloud:live-open': {
      const cloud = await loadCloudConfig();
      await requireAccount(cloud.baseUrl);
      const opened = await openLiveSession(cloud, {
        clientLabel: message.clientLabel,
        pageUrl: message.pageUrl,
        pageTitle: message.pageTitle,
      });
      const tabId = sender.tab?.id;
      if (tabId !== undefined) await writeTabSession(tabId, opened);
      return opened;
    }
    case 'cloud:live-restore': {
      const tabId = sender.tab?.id;
      return tabId === undefined ? null : readTabSession(tabId);
    }
    case 'cloud:live-sync': {
      const cloud = await loadCloudConfig();
      await requireAccount(cloud.baseUrl);
      try {
        return await syncLiveSession(cloud, {
          sessionToken: message.sessionToken,
          pageUrl: message.pageUrl,
          pageTitle: message.pageTitle,
          reportId: message.reportId,
          answers: message.answers,
          navAckSeq: message.navAckSeq,
        });
      } catch (error) {
        // session_token 失效（会话过期、云端删除连接）时不当作错误：忘掉这个标签页的会话，
        // content script 回到「未连接」，由用户决定是否重新连接。
        if (error instanceof CloudError && error.code === Code.NotFound) {
          const tabId = sender.tab?.id;
          if (tabId !== undefined) await clearTabSession(tabId);
          return { notFound: true };
        }
        throw error;
      }
    }
    case 'auth:login': {
      const result = await login(message.baseUrl, {
        email: message.email,
        password: message.password,
        captchaId: message.captchaId,
        captchaCode: message.captchaCode,
        totpCode: message.totpCode,
      });
      if (!result.totpRequired) await accountItem.setValue(result.account);
      return result;
    }
    case 'auth:register':
      return register(message.baseUrl, { email: message.email, name: message.name, password: message.password });
    case 'auth:verify-email': {
      const account = await verifyEmail(message.baseUrl, { email: message.email, code: message.code });
      await accountItem.setValue(account);
      return account;
    }
    case 'auth:resend-verification':
      return resendVerification(message.baseUrl, message.email);
    case 'auth:captcha':
      return getCaptcha(message.baseUrl);
    case 'auth:logout': {
      const account = await accountItem.getValue();
      if (account) await logout(account.baseUrl);
      await accountItem.setValue(null);
      return;
    }
    case 'rooms:list': {
      const cloud = await loadCloudBase();
      await requireAccount(cloud.baseUrl);
      return listExamRooms(cloud);
    }
    case 'rooms:create': {
      const cloud = await loadCloudBase();
      await requireAccount(cloud.baseUrl);
      return createExamRoom(cloud, message.name);
    }
    case 'billing:wallet': {
      const cloud = await loadCloudBase();
      await requireAccount(cloud.baseUrl);
      return getMyWallet(cloud);
    }
    case 'billing:redeem': {
      const cloud = await loadCloudBase();
      await requireAccount(cloud.baseUrl);
      return redeemCode(cloud, message.code);
    }
    case 'templates:list':
      return loadTemplates(message.host);
    case 'templates:save': {
      const cloud = await loadCloudBase();
      await requireAccount(cloud.baseUrl);
      const saved = await savePageTemplate(cloud, { host: message.host, signature: message.signature, body: message.body });
      templateCache.delete(message.host);
      return saved;
    }
    case 'templates:report-failure': {
      const cloud = await loadCloudBase();
      await requireAccount(cloud.baseUrl);
      await reportPageTemplateFailure(cloud, message.templateId);
      templateCache.clear();
      return;
    }
  }
}

export default defineBackground(() => {
  browser.runtime.onMessage.addListener(
    (message: Message, sender, sendResponse: (r: MessageResponse<unknown>) => void) =>
      respondWith(handle(message, sender), sendResponse),
  );

  // 标签页关闭即忘掉它的实时会话；云端靠心跳超时判定离线。
  browser.tabs.onRemoved.addListener((tabId) => {
    void clearTabSession(tabId);
  });

  // 快捷键触发；结果与错误由 content script 的悬浮按钮和控制台呈现。
  browser.commands.onCommand.addListener((command) => {
    if (command !== 'analyze-page') return;
    analyzeActiveTab().catch((error: unknown) => {
      console.warn('[GetTopic] 快捷键检测失败：', error instanceof Error ? error.message : error);
    });
  });
});
