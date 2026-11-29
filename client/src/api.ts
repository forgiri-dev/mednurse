/** Small fetch helpers shared by the elder app and the dashboard. */

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface ApiOptions {
  method?: string;
  body?: unknown;
  token?: string | null;
  /** Elder device code, sent as X-Device-Code. */
  code?: string | null;
  timeoutMs?: number;
}

export async function api<T>(path: string, opts: ApiOptions = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
    headers: {
      ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.code ? { 'X-Device-Code': opts.code } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 8000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? res.statusText);
  return data as T;
}

/** localStorage that never throws (private mode, blocked storage). */
export const store = {
  get<T>(key: string, fallback: T): T {
    try {
      const v = localStorage.getItem(key);
      return v ? (JSON.parse(v) as T) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
  },
};

const IST = 'Asia/Kolkata';
export const fmtTime = (ts: number) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: IST, hour: 'numeric', minute: '2-digit' }).format(ts);
export const fmtDate = (ts: number) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: 'numeric', month: 'short' }).format(ts);
export const fmtDateTime = (ts: number) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: IST, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(ts);
export const fmtWeekday = (ts: number) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: IST, weekday: 'short' }).format(ts);

export function ago(ts: number | null, now: number): string {
  if (!ts) return 'never';
  const m = Math.round((now - ts) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

/** The logged-in caregiver or admin for this browser tab. */
export interface SessionInfo {
  token: string;
  role: 'admin' | 'caregiver';
}

const SESSION_KEY = 'mednurse.session';

export const authSession = {
  get(): SessionInfo | null {
    try {
      const v = sessionStorage.getItem(SESSION_KEY);
      return v ? (JSON.parse(v) as SessionInfo) : null;
    } catch {
      return null;
    }
  },
  set(s: SessionInfo) {
    try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(s)); } catch { /* ignore */ }
  },
  clear() {
    try { sessionStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
  },
};

export interface Health {
  ok: boolean;
  llm: string;
  demoMode: boolean;
  defaultPin: boolean;
  defaultAdminPin: boolean;
}
