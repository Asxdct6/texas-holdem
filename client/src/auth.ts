/** Accounts: talks to /api/auth and /api/admin (the session lives in an HttpOnly cookie). */
import type { PlayerColor, SeasonOverview, SeasonView } from "@holdem/shared";

export interface AuthUser {
  id: string;
  name: string;
  isAdmin: boolean;
  /** A shared entrance: each device picks its own nickname and sits as a guest. */
  isShared?: boolean;
  /** Personal accounts' look at the table (shared entrances keep the default). */
  avatar?: string;
  color?: PlayerColor;
}

export interface InviteInfo {
  kind: "register" | "reset";
  admin: boolean;
  invitedBy?: string;
  userName?: string;
  expiresAt: number;
}

export interface MemberSummary extends AuthUser {
  disabled: boolean;
  createdAt: number;
  lastSeenAt?: number;
  invitedByName?: string;
  /** Devices signed in right now. */
  devices?: number;
}

export interface PendingInvite {
  id: string;
  admin: boolean;
  createdAt: number;
  expiresAt: number;
  createdByName?: string;
}

export interface AdminOverview {
  users: MemberSummary[];
  invites: PendingInvite[];
  certExpiresAt: number | null;
}

export interface MeInfo {
  user: AuthUser | null;
  authDisabled?: boolean;
}

export type ApiResult<T> = ({ ok: true } & T) | { ok: false; error: string; code?: string; status?: number };

async function api<T>(method: string, url: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => null)) as ApiResult<T> | null;
    if (!data) return { ok: false, error: `服务器返回了意外的内容（${res.status}）`, status: res.status };
    return res.ok ? data : { ...(data as object), ok: false, status: res.status } as ApiResult<T>;
  } catch {
    return { ok: false, error: "连不上服务器，请检查网络后重试", code: "NETWORK" };
  }
}

export const authApi = {
  me: () =>
    api<MeInfo>("GET", "/api/auth/me") as Promise<
      ApiResult<MeInfo> & { setupRequired?: boolean; sharedEntrance?: boolean }
    >,
  login: (name: string, password: string) => api<{ user: AuthUser }>("POST", "/api/auth/login", { name, password }),
  logout: () => api<object>("POST", "/api/auth/logout", {}),
  invite: (code: string) => api<{ invite: InviteInfo }>("GET", `/api/auth/invite/${encodeURIComponent(code)}`),
  register: (code: string, name: string, password: string) =>
    api<{ user: AuthUser }>("POST", "/api/auth/register", { code, name, password }),
  reset: (code: string, password: string) => api<{ user: AuthUser }>("POST", "/api/auth/reset", { code, password }),
  changePassword: (current: string, next: string) =>
    api<object>("POST", "/api/auth/password", { current, next }),
  overview: () => api<AdminOverview>("GET", "/api/admin/overview"),
  createInvite: (admin: boolean) =>
    api<{ code: string; expiresAt: number }>("POST", "/api/admin/invites", { admin }),
  revokeInvite: (id: string) => api<object>("DELETE", `/api/admin/invites/${encodeURIComponent(id)}`),
  updateUser: (id: string, patch: { disabled?: boolean; isAdmin?: boolean }) =>
    api<object>("PATCH", `/api/admin/users/${encodeURIComponent(id)}`, patch),
  createShared: (name: string, password: string) =>
    api<{ user: AuthUser }>("POST", "/api/admin/shared", { name, password }),
  setSharedPassword: (id: string, password: string) =>
    api<object>("POST", `/api/admin/users/${encodeURIComponent(id)}/password`, { password }),
  updateProfile: (patch: { avatar?: string | null; color?: PlayerColor | null }) =>
    api<{ user: AuthUser }>("PATCH", "/api/auth/profile", patch),
  season: () => api<SeasonOverview>("GET", "/api/season"),
  startSeason: (name: string) => api<{ season: SeasonView }>("POST", "/api/admin/season", { name }),
  resetLink: (id: string) =>
    api<{ code: string; expiresAt: number; userName: string }>(
      "POST",
      `/api/admin/users/${encodeURIComponent(id)}/reset-link`,
      {},
    ),
};

const ACCOUNT_KEY = "holdem_account_v1";

/**
 * The account this device was last signed in as. The next visit shows the lobby and opens the
 * game connection with it straight away, while /api/auth/me confirms it in the background: on a
 * far-away server that check is a whole round trip the player no longer waits for. Nothing secret
 * (the session itself stays in its HttpOnly cookie): the server still decides on every request.
 */
export function loadCachedUser(): AuthUser | null {
  try {
    const u = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? "null") as AuthUser | null;
    return u && typeof u.id === "string" && typeof u.name === "string" ? u : null;
  } catch {
    return null;
  }
}

export function cacheUser(user: AuthUser | null): void {
  try {
    if (user) localStorage.setItem(ACCOUNT_KEY, JSON.stringify(user));
    else localStorage.removeItem(ACCOUNT_KEY);
  } catch {
    // ignore (private mode, storage full): the page simply checks first next time
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    window.prompt("复制下面的内容：", text);
    return false;
  }
}

export function relativeTime(ts: number | undefined, now = Date.now()): string {
  if (!ts) return "从未";
  const diff = now - ts;
  const future = diff < 0;
  const abs = Math.abs(diff);
  const min = Math.round(abs / 60000);
  const text =
    min < 1
      ? "刚刚"
      : min < 60
        ? `${min} 分钟`
        : min < 60 * 24
          ? `${Math.round(min / 60)} 小时`
          : `${Math.round(min / 1440)} 天`;
  if (text === "刚刚") return text;
  return future ? `${text}后` : `${text}前`;
}
