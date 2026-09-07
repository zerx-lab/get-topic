import { browser } from 'wxt/browser';
import { sendTabMessage, type PageReport } from './messages';

/** 对当前聚焦窗口的激活标签页触发分析；popup 与快捷键共用。 */
export async function analyzeActiveTab(): Promise<PageReport> {
  const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id) throw new Error('没有可分析的标签页');
  try {
    return await sendTabMessage(tab.id, { type: 'page:analyze' });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // 扩展安装/更新前已打开的页面没有 content script。
    if (/Receiving end does not exist/i.test(message)) {
      throw new Error('当前页面未注入脚本，请刷新页面后重试');
    }
    throw error;
  }
}
