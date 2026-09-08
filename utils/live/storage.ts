import { storage } from 'wxt/utils/storage';

export interface LiveSessionRef {
  sessionId: string;
  sessionToken: string;
}

/**
 * 实时会话按标签页 id 存在 `storage.session`，只在 background 读写：
 * - 同一标签页刷新 / 同源跳转复用会话；复制标签页、从页面新开的标签页拿不到（不像 sessionStorage 会被复制）；
 * - 扩展重载 / 浏览器重启后清空，页面不会自动恢复连接，连接只由用户手动触发。
 */
function key(tabId: number): `session:${string}` {
  return `session:gettopic:live:${tabId}`;
}

export function readTabSession(tabId: number): Promise<LiveSessionRef | null> {
  return storage.getItem<LiveSessionRef>(key(tabId));
}

export function writeTabSession(tabId: number, ref: LiveSessionRef): Promise<void> {
  return storage.setItem(key(tabId), ref);
}

export function clearTabSession(tabId: number): Promise<void> {
  return storage.removeItem(key(tabId));
}
