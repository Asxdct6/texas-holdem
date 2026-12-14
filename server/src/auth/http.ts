import { consumeTicket } from "./hall.js";
import type { IncomingMessage } from "node:http";
import express, { type NextFunction, type Request, type Response } from "express";
import type { Server, Socket } from "socket.io";
import { AuthError, SESSION_TTL_MS, type AuthService, type PublicUser } from "./AuthService.js";
import type { SeasonStore } from "../storage/seasons.js";

export const SESSION_COOKIE = "holdem_sid";

export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function sessionCookie(req: Request, token: string | null): string {
  const attrs = [
    `${SESSION_COOKIE}=${token ?? ""}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${token ? Math.floor(SESSION_TTL_MS / 1000) : 0}`,
  ];
  if (req.secure) attrs.push("Secure");
  return attrs.join("; ");
}

/**
 * Requests that change something must be JSON (a form on another site cannot send that without
 * the browser asking us first) and, when the browser says where they come from, come from here.
 */
export function sameOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function guardWrites(req: Request, res: Response, next: NextFunction): void {
  if (req.method === "GET" || req.method === "HEAD") return next();
  if (!req.is("application/json") || !sameOrigin(req.get("origin"), req.get("host"))) {
    res.status(403).json({ ok: false, code: "FORBIDDEN", error: "请求被拒绝" });
    return;
  }
  next();
}

const param = (req: Request, name: string): string => {
  const v = (req.params as Record<string, string | string[] | undefined>)[name];
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
};

interface Authed {
  user: PublicUser;
  sessionId: string;
}

export interface AuthRoutesOptions {
  /** When the user's sessions end (disabled by an admin, logged out): close their connections. */
  onSessionsEnded(match: { userId?: string; sessionId?: string }): void;
  /** Extra fields for the admin overview (e.g. certificate expiry). */
  adminExtras?: () => Record<string, unknown>;
  /** A player changed their avatar or colour: show it at their seat. */
  onProfileChanged?(user: PublicUser): void;
  /** The season leaderboard (GET /season; admins start the next season). */
  seasons?: SeasonStore;
}

/** /api/auth/* and /api/admin/*. Without an AuthService, /api/auth/me says accounts are off. */
export function authRoutes(auth: AuthService | undefined, opts: AuthRoutesOptions): express.Router {
  const router = express.Router();
  router.use(guardWrites);

  if (!auth) {
    router.get("/auth/me", (_req, res) => res.json({ ok: true, authDisabled: true, user: null }));
    return router;
  }

  const current = (req: Request, res: Response): Authed | null => {
    const s = auth.authenticate(readCookie(req.headers.cookie, SESSION_COOKIE));
    if (!s) return null;
    // Keep the cookie's 180 days rolling along with the session.
    if (s.renewed) {
      const token = readCookie(req.headers.cookie, SESSION_COOKIE)!;
      res.append("Set-Cookie", sessionCookie(req, token));
    }
    return { user: s.user, sessionId: s.sessionId };
  };

  const wrap =
    (fn: (req: Request, res: Response) => Promise<unknown> | unknown) =>
    async (req: Request, res: Response) => {
      try {
        const body = await fn(req, res);
        if (!res.headersSent) res.json({ ok: true, ...(body as object) });
      } catch (err) {
        if (err instanceof AuthError) {
          res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        } else {
          console.error("[Auth] request failed:", err);
          res.status(500).json({ ok: false, code: "INTERNAL", error: "服务器出错了，请稍后再试" });
        }
      }
    };

  const signedIn = (req: Request, res: Response): Authed => {
    const a = current(req, res);
    if (!a) throw new AuthError("UNAUTHENTICATED", "请先登录", 401);
    return a;
  };
  const admin = (req: Request, res: Response): Authed => {
    const a = signedIn(req, res);
    if (!a.user.isAdmin) throw new AuthError("FORBIDDEN", "只有管理员可以这样做", 403);
    return a;
  };
  const signIn = (req: Request, res: Response, token: string) =>
    res.append("Set-Cookie", sessionCookie(req, token));

  router.post("/hall/exchange", wrap(async (req, res) => {
    res.set("Cache-Control", "no-store");
    const { subject, name } = consumeTicket(req.body?.ticket);
    const { user, token } = auth.hallLogin(subject, name);
    signIn(req, res, token);
    return { user };
  }));

  router.get("/auth/me", (req, res) => {
    const a = current(req, res);
    if (!a) {
      res.status(401).json({
        ok: false,
        code: "UNAUTHENTICATED",
        error: "请先登录",
        // No accounts yet: the first admin invite is waiting in the data directory.
        setupRequired: !auth.hasUsers(),
        sharedEntrance: auth.hasSharedEntrance(),
      });
      return;
    }
    res.json({ ok: true, user: a.user });
  });

  router.post(
    "/auth/login",
    wrap(async (req, res) => {
      const ip = req.socket.remoteAddress ?? "?";
      const { user, token } = await auth.login(req.body?.name, req.body?.password, ip);
      signIn(req, res, token);
      return { user };
    }),
  );

  router.post(
    "/auth/logout",
    wrap((req, res) => {
      const sessionId = auth.logout(readCookie(req.headers.cookie, SESSION_COOKIE));
      if (sessionId) opts.onSessionsEnded({ sessionId });
      res.append("Set-Cookie", sessionCookie(req, null));
      return {};
    }),
  );

  router.get(
    "/auth/invite/:code",
    wrap((req) => {
      const info = auth.peekInvite(param(req, "code"));
      if (!info) throw new AuthError("BAD_INVITE", "链接无效、已用过或已过期，请向管理员要一个新的", 404);
      return { invite: info };
    }),
  );

  router.post(
    "/auth/register",
    wrap(async (req, res) => {
      const { user, token } = await auth.register(req.body?.code, req.body?.name, req.body?.password);
      signIn(req, res, token);
      return { user };
    }),
  );

  router.post(
    "/auth/reset",
    wrap(async (req, res) => {
      const { user, token } = await auth.resetPassword(req.body?.code, req.body?.password);
      opts.onSessionsEnded({ userId: user.id });
      signIn(req, res, token);
      return { user };
    }),
  );

  router.post(
    "/auth/password",
    wrap(async (req, res) => {
      const a = signedIn(req, res);
      await auth.changePassword(a.user.id, req.body?.current, req.body?.next, a.sessionId);
      return {};
    }),
  );

  router.patch(
    "/auth/profile",
    wrap((req, res) => {
      const a = signedIn(req, res);
      const user = auth.updateProfile(a.user.id, { avatar: req.body?.avatar, color: req.body?.color });
      opts.onProfileChanged?.(user);
      return { user };
    }),
  );

  const seasons = opts.seasons;
  if (seasons) {
    router.get(
      "/season",
      wrap((req, res) => {
        signedIn(req, res);
        return seasons.overview((userId) => auth.profileOf(userId));
      }),
    );
    router.post(
      "/admin/season",
      wrap((req, res) => {
        admin(req, res);
        return { season: seasons.startNewSeason(req.body?.name) };
      }),
    );
  }

  router.get(
    "/admin/overview",
    wrap((req, res) => {
      admin(req, res);
      return { users: auth.listUsers(), invites: auth.listInvites(), ...opts.adminExtras?.() };
    }),
  );

  router.post(
    "/admin/invites",
    wrap((req, res) => auth.createInvite(admin(req, res).user, { admin: req.body?.admin === true })),
  );

  router.delete(
    "/admin/invites/:id",
    wrap((req, res) => {
      auth.revokeInvite(admin(req, res).user, param(req, "id"));
      return {};
    }),
  );

  router.patch(
    "/admin/users/:id",
    wrap((req, res) => {
      const ended = auth.updateUser(admin(req, res).user, param(req, "id"), req.body ?? {});
      if (ended) opts.onSessionsEnded({ userId: param(req, "id") });
      return {};
    }),
  );

  router.post(
    "/admin/shared",
    wrap(async (req, res) => ({
      user: await auth.createSharedAccount(admin(req, res).user, req.body?.name, req.body?.password),
    })),
  );

  router.post(
    "/admin/users/:id/password",
    wrap(async (req, res) => {
      await auth.setSharedPassword(admin(req, res).user, param(req, "id"), req.body?.password);
      opts.onSessionsEnded({ userId: param(req, "id") });
      return {};
    }),
  );

  router.post(
    "/admin/users/:id/reset-link",
    wrap((req, res) => auth.createResetLink(admin(req, res).user, param(req, "id"))),
  );

  return router;
}

/** Socket.IO: only signed-in players connect; the account is kept on socket.data. */
export function installSocketAuth(io: Server, auth: AuthService): void {
  io.use((socket, next) => {
    const s = auth.authenticate(readCookie(socket.request.headers.cookie, SESSION_COOKIE));
    if (!s) {
      next(Object.assign(new Error("unauthorized"), { data: { code: "UNAUTHENTICATED" } }));
      return;
    }
    socket.data.user = s.user;
    socket.data.sessionId = s.sessionId;
    next();
  });
}

/** Rejects a WebSocket/polling handshake started by a page on another site. */
export function handshakeFromHere(req: IncomingMessage): boolean {
  return sameOrigin(req.headers.origin, req.headers.host);
}

/** Closes the connections of ended sessions, telling the page why. */
export function disconnectSessions(io: Server, match: { userId?: string; sessionId?: string }): void {
  for (const socket of io.sockets.sockets.values()) {
    const data = socket.data as { user?: PublicUser; sessionId?: string };
    if (
      (match.userId && data.user?.id === match.userId) ||
      (match.sessionId && data.sessionId === match.sessionId)
    ) {
      socket.emit("auth:ended");
      socket.disconnect(true);
    }
  }
}

export type AuthedSocket = Socket & { data: { user?: PublicUser; sessionId?: string } };
