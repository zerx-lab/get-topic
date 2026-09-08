import { browser } from 'wxt/browser';
import { SCREENSHOT_QUALITY } from './screenshot';

const DEVTOOLS_VERSION = '1.3';

/**
 * 对后台标签页截图：`tabs.captureVisibleTab` 只能截窗口里的激活标签页，
 * 远程操作时考生页面通常在后台，所以临时 attach DevTools 协议用 `Page.captureScreenshot`。
 * 代价是 Chrome 会在该标签页顶部短暂显示「GetTopic 已开始调试此浏览器」提示条，截完立即 detach。
 */
async function captureViaDebugger(tabId: number): Promise<string> {
  const target = { tabId };
  await browser.debugger.attach(target, DEVTOOLS_VERSION);
  try {
    const result = (await browser.debugger.sendCommand(target, 'Page.captureScreenshot', {
      format: 'jpeg',
      quality: SCREENSHOT_QUALITY,
    })) as { data?: string } | undefined;
    if (!result?.data) throw new Error('DevTools 未返回截图数据');
    return `data:image/jpeg;base64,${result.data}`;
  } finally {
    await browser.debugger.detach(target).catch(() => {});
  }
}

/**
 * 截取发起消息的标签页可视区域，返回 JPEG data URL。
 * 激活标签页走 `captureVisibleTab`（无提示条）；后台标签页走 DevTools 协议；
 * 不支持 debugger API 的浏览器（Firefox）只能截激活标签页。
 */
export async function captureTab(tab: Browser.tabs.Tab | undefined): Promise<string> {
  if (tab?.id === undefined || tab.windowId === undefined) throw new Error('只能从页面内发起截图');
  if (tab.active) {
    return browser.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: SCREENSHOT_QUALITY });
  }
  if (typeof browser.debugger?.attach !== 'function') {
    throw new Error('标签页在后台，当前浏览器无法对后台标签页截图');
  }
  return captureViaDebugger(tab.id);
}
