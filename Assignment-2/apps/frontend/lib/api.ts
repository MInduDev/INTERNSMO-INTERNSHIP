const ACCESS_TOKEN_KEY = 'medcore.accessToken';
const CSRF_TOKEN_KEY = 'medcore.csrfToken';

export class ApiClientError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

interface ApiSuccessEnvelope<T> {
  success: true;
  data: T;
  message: string;
  meta?: { page: number; limit: number; total: number; totalPages: number };
  legacyData?: T;
}

interface ApiErrorEnvelope {
  success: false;
  error?: {
    code?: string;
    message?: string;
  };
}

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (configured) {
    return configured.replace(/\/$/, '');
  }
  return '/api/v1';
}

export function getAccessToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage.getItem(ACCESS_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAccessToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.sessionStorage.setItem(ACCESS_TOKEN_KEY, token);
    } else {
      window.sessionStorage.removeItem(ACCESS_TOKEN_KEY);
    }
  } catch {
    // Ignore storage quota or restricted-mode errors
  }
}

export function getCsrfToken(): string | null {
  if (typeof window === 'undefined') return null;
  let storedToken: string | null = null;
  try {
    storedToken = window.sessionStorage.getItem(CSRF_TOKEN_KEY);
  } catch {
    // Continue with the same-origin CSRF cookie when session storage is unavailable.
  }
  if (storedToken) return storedToken;
  const cookie = window.document.cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith('medcore_csrf='));
  return cookie ? cookie.slice('medcore_csrf='.length) : null;
}

export function setCsrfToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.sessionStorage.setItem(CSRF_TOKEN_KEY, token);
    } else {
      window.sessionStorage.removeItem(CSRF_TOKEN_KEY);
      window.document.cookie = `medcore_csrf=; Max-Age=0; Path=/; SameSite=Strict${window.location.protocol === 'https:' ? '; Secure' : ''}`;
    }
  } catch {
    // Ignore storage quota or restricted-mode errors
  }
}

function isTokenExpired(token: string): boolean {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = JSON.parse(atob(base64)) as { exp?: number };
    if (typeof json.exp !== 'number') return false;
    // Refresh 15 seconds early to avoid mid-flight expiration
    return json.exp * 1000 <= Date.now() + 15_000;
  } catch {
    return false;
  }
}

let activeRefreshPromise: Promise<string | null> | null = null;

export async function refreshAccessToken(): Promise<string | null> {
  if (activeRefreshPromise) {
    return activeRefreshPromise;
  }

  activeRefreshPromise = (async () => {
    try {
      const csrfToken = getCsrfToken();
      const response = await fetch(`${getApiBaseUrl()}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
        },
      });

      if (!response.ok) {
        setAccessToken(null);
        setCsrfToken(null);
        return null;
      }

      const body = (await response.json()) as ApiSuccessEnvelope<{ accessToken: string; csrfToken: string }>;
      const nextToken = body?.data?.accessToken ?? null;
      setAccessToken(nextToken);
      setCsrfToken(body?.data?.csrfToken ?? null);
      return nextToken;
    } catch {
      setAccessToken(null);
      setCsrfToken(null);
      return null;
    } finally {
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  skipAuthRefresh?: boolean;
  isFormData?: boolean;
  signal?: AbortSignal;
}

function notifySessionExpired(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('medcore:session-expired'));
  }
}

async function performFetch(
  path: string,
  options: ApiRequestOptions,
  token: string | null,
): Promise<Response> {
  const url = `${getApiBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`;
  const headers: Record<string, string> = {};

  if (!options.isFormData) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (options.method && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(options.method)) {
    const csrfToken = getCsrfToken();
    if (csrfToken) {
      headers['X-CSRF-Token'] = csrfToken;
    }
  }

  return fetch(url, {
    method: options.method ?? 'GET',
    cache: 'no-store',
    credentials: 'include',
    headers,
    body:
      options.body === undefined
        ? undefined
        : options.isFormData
          ? (options.body as FormData)
          : JSON.stringify(options.body),
    signal: options.signal,
  });
}

async function parseErrorResponse(response: Response): Promise<ApiClientError> {
  let code = `HTTP_${response.status}`;
  let message = response.statusText || 'Request failed';

  try {
    const body = (await response.json()) as ApiErrorEnvelope;
    if (body?.error?.code) code = body.error.code;
    if (body?.error?.message) message = body.error.message;
  } catch {
    // Response was not JSON
  }

  return new ApiClientError(response.status, code, message);
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  let token = getAccessToken();

  if (token && !options.skipAuthRefresh && isTokenExpired(token)) {
    token = await refreshAccessToken();
  }

  let response = await performFetch(path, options, token);

  if (response.status === 401 && !options.skipAuthRefresh) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      response = await performFetch(path, options, refreshed);
    } else {
      setAccessToken(null);
      notifySessionExpired();
    }
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const envelope = (await response.json()) as ApiSuccessEnvelope<T>;
  return (envelope.legacyData ?? envelope.data) as T;
}

export async function apiDownloadBlob(path: string): Promise<{ blob: Blob; fileName: string }> {
  let token = getAccessToken();
  if (token && isTokenExpired(token)) {
    token = await refreshAccessToken();
  }

  let response = await performFetch(path, { method: 'GET' }, token);

  if (response.status === 401) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      response = await performFetch(path, { method: 'GET' }, refreshed);
    } else {
      setAccessToken(null);
      notifySessionExpired();
    }
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const disposition = response.headers.get('Content-Disposition') ?? '';
  const match = disposition.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
  const rawName = match?.[1] ?? match?.[2] ?? 'download';
  let fileName = rawName;
  try {
    fileName = decodeURIComponent(rawName);
  } catch {
    fileName = rawName;
  }

  return { blob: await response.blob(), fileName };
}
