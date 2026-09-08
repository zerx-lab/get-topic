import { storage } from 'wxt/utils/storage';

export interface AccountUser {
  /** uint64 的十进制字符串。 */
  id: string;
  email: string;
  name: string;
}

/** 已登录的云端账户；`baseUrl` 记录登录时的云端地址，地址变更后视为未登录。 */
export interface Account {
  baseUrl: string;
  accessToken: string;
  refreshToken: string;
  sessionId: string;
  user: AccountUser;
}

export const accountItem = storage.defineItem<Account | null>('local:gettopic:account', {
  fallback: null,
  version: 1,
});
