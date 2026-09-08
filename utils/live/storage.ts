export interface LiveSessionRef {
  sessionId: string;
  sessionToken: string;
}

const STORAGE_KEY = 'gettopic:live';

function isLiveSessionRef(value: unknown): value is LiveSessionRef {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as LiveSessionRef).sessionId === 'string' &&
    typeof (value as LiveSessionRef).sessionToken === 'string'
  );
}

/** 读取当前 tab 的 live 会话（同源跳转/刷新复用）；没有或数据损坏时返回 null。 */
export function readStoredSession(storage: Pick<Storage, 'getItem'>): LiveSessionRef | null {
  const raw = storage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isLiveSessionRef(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function writeStoredSession(storage: Pick<Storage, 'setItem'>, ref: LiveSessionRef): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(ref));
}

export function clearStoredSession(storage: Pick<Storage, 'removeItem'>): void {
  storage.removeItem(STORAGE_KEY);
}
