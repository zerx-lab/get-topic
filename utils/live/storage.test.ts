import { describe, expect, it } from 'vitest';
import { clearStoredSession, readStoredSession, writeStoredSession } from './storage';

function fakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => map.clear(),
    key: () => null,
    get length() {
      return map.size;
    },
  } as Storage;
}

describe('live session storage', () => {
  it('round-trips a written session', () => {
    const storage = fakeStorage();
    writeStoredSession(storage, { sessionId: '1', sessionToken: 'tok' });
    expect(readStoredSession(storage)).toEqual({ sessionId: '1', sessionToken: 'tok' });
  });

  it('returns null when nothing is stored or the payload is corrupt/malformed', () => {
    const storage = fakeStorage();
    expect(readStoredSession(storage)).toBeNull();
    storage.setItem('gettopic:live', '{not json');
    expect(readStoredSession(storage)).toBeNull();
    storage.setItem('gettopic:live', JSON.stringify({ sessionId: 1 }));
    expect(readStoredSession(storage)).toBeNull();
  });

  it('clearStoredSession removes the entry', () => {
    const storage = fakeStorage();
    writeStoredSession(storage, { sessionId: '1', sessionToken: 'tok' });
    clearStoredSession(storage);
    expect(readStoredSession(storage)).toBeNull();
  });
});
