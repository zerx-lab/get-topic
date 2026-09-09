// Token storage and a small auth surface shared with the router context.
const ACCESS_KEY = "gettopic.accessToken";
const REFRESH_KEY = "gettopic.refreshToken";
const SESSION_KEY = "gettopic.sessionId";

export function getAccessToken(): string | null {
  return localStorage.getItem(ACCESS_KEY);
}

export function getRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_KEY);
}

export function getSessionId(): string | null {
  return localStorage.getItem(SESSION_KEY);
}

export function setTokens(accessToken: string, refreshToken: string, sessionId?: string): void {
  localStorage.setItem(ACCESS_KEY, accessToken);
  localStorage.setItem(REFRESH_KEY, refreshToken);
  if (sessionId !== undefined) {
    localStorage.setItem(SESSION_KEY, sessionId);
  }
}

export function clearTokens(): void {
  localStorage.removeItem(ACCESS_KEY);
  localStorage.removeItem(REFRESH_KEY);
  localStorage.removeItem(SESSION_KEY);
}

export function isAuthenticated(): boolean {
  return getAccessToken() !== null;
}

// isTokenExpired decodes the JWT `exp` claim client-side (no signature check:
// this is only an optimisation to refresh before a round trip that would 401).
// Tokens without a readable `exp` are treated as live so the server decides.
// The 10 s margin absorbs clock skew and request latency.
export function isTokenExpired(token: string | null, nowMs = Date.now()): boolean {
  if (!token) return false;
  const payload = token.split(".")[1];
  if (!payload) return false;
  try {
    const claims: unknown = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    if (!claims || typeof claims !== "object" || !("exp" in claims) || typeof claims.exp !== "number") {
      return false;
    }
    return claims.exp * 1000 <= nowMs + 10_000;
  } catch {
    return false;
  }
}

// AuthApi is the subset injected into the router context (no React hooks, so it
// is usable from beforeLoad).
export type AuthApi = {
  isAuthenticated: () => boolean;
  clearTokens: () => void;
  setTokens: (accessToken: string, refreshToken: string, sessionId?: string) => void;
};

export const auth: AuthApi = {
  isAuthenticated,
  clearTokens,
  setTokens,
};
