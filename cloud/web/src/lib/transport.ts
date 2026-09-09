import { Code, ConnectError, createClient, type Interceptor } from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-web";

import { AuthService } from "@/gen/zerx/v1/auth_pb";
import { clearTokens, getAccessToken, getRefreshToken, isTokenExpired, setTokens } from "@/lib/auth";

const baseUrl = "/api";

// A transport WITHOUT the auth interceptor, used only to refresh tokens so the
// refresh call itself can never recurse into the refresh logic.
const bareTransport = createConnectTransport({ baseUrl });

// Single-flight refresh: concurrent 401s share one in-flight refresh.
let refreshPromise: Promise<boolean> | null = null;

async function refreshTokens(): Promise<boolean> {
  const refreshToken = getRefreshToken();
  if (!refreshToken) {
    return false;
  }
  try {
    const client = createClient(AuthService, bareTransport);
    const res = await client.refresh({ refreshToken });
    // The server returns only a new access token; keep the existing refresh token.
    setTokens(res.accessToken, refreshToken);
    return true;
  } catch {
    return false;
  }
}

function failAuth(): void {
  clearTokens();
  if (window.location.pathname !== "/login") {
    window.location.href = "/login";
  }
}

// AuthService methods that run without a token (login, sign-up, refresh,
// password reset). A 401 from these is the real answer and must never trigger
// a refresh; every other AuthService method (Me, Logout, ChangePassword, …)
// is an ordinary authenticated call.
const TOKENLESS_AUTH_METHODS: Record<string, true> = {
  Login: true,
  Register: true,
  VerifyEmail: true,
  ResendVerification: true,
  Refresh: true,
  GetCaptcha: true,
  RequestPasswordReset: true,
  ConfirmPasswordReset: true,
};

function startRefresh(): Promise<boolean> {
  refreshPromise ??= refreshTokens().finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}

const authInterceptor: Interceptor = (next) => async (req) => {
  const applyToken = () => {
    const token = getAccessToken();
    if (token) {
      req.header.set("Authorization", `Bearer ${token}`);
    }
  };

  const tokenless =
    req.service.typeName === AuthService.typeName && TOKENLESS_AUTH_METHODS[req.method.name] === true;

  // A token we already know is expired would only produce a 401 round trip
  // (visible as a failed request in the browser console). Refresh first; if
  // that fails, let the request go out and take the normal 401 path below.
  if (!tokenless && isTokenExpired(getAccessToken()) && getRefreshToken()) {
    await startRefresh();
  }

  applyToken();

  try {
    return await next(req);
  } catch (err) {
    if (tokenless || !(err instanceof ConnectError) || err.code !== Code.Unauthenticated) {
      throw err;
    }

    const refreshed = await startRefresh();

    if (refreshed) {
      applyToken();
      try {
        // Retry the original request exactly once.
        return await next(req);
      } catch (retryErr) {
        if (retryErr instanceof ConnectError && retryErr.code === Code.Unauthenticated) {
          failAuth();
        }
        throw retryErr;
      }
    }

    failAuth();
    throw err;
  }
};

export const transport = createConnectTransport({
  baseUrl,
  interceptors: [authInterceptor],
});

// authedFetch is a fetch wrapper that injects the access token and shares the
// same single-flight 401 refresh logic as the connect transport. Used for the
// multipart upload endpoint which is not a connectRPC method.
export async function authedFetch(input: string, init?: RequestInit): Promise<Response> {
  const withAuth = (): RequestInit => {
    const headers = new Headers(init?.headers);
    const token = getAccessToken();
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
    return { ...init, headers };
  };

  let res = await fetch(input, withAuth());
  if (res.status !== 401) {
    return res;
  }

  const refreshed = await startRefresh();
  if (!refreshed) {
    failAuth();
    return res;
  }

  res = await fetch(input, withAuth());
  if (res.status === 401) {
    failAuth();
  }
  return res;
}
