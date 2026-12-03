import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { io as ioc, type Socket } from "socket.io-client";
import type { AuthSessionAck, RoomStateView } from "@holdem/shared";
import { createAppServer } from "../../index.js";
import { FIRST_ADMIN_FILE } from "../AuthService.js";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

interface Res {
  status: number;
  headers: http.IncomingHttpHeaders;
  text: string;
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

function request(
  url: string,
  opts: { method?: string; body?: unknown; headers?: Record<string, string>; ca?: Buffer } = {},
): Promise<Res> {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith("https:") ? https : http;
    const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const req = lib.request(
      url,
      {
        method: opts.method ?? (body ? "POST" : "GET"),
        headers: { ...(body ? { "content-type": "application/json" } : {}), ...opts.headers },
        ca: opts.ca,
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (text += c));
        res.on("end", () => {
          let json: unknown;
          try {
            json = JSON.parse(text);
          } catch {
            json = undefined;
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json });
        });
      },
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

const cookieOf = (res: Res) => {
  const set = res.headers["set-cookie"]?.find((c) => c.startsWith("holdem_sid="));
  return set ? set.split(";")[0] : "";
};

async function boot(extra: Parameters<typeof createAppServer>[0] = {}) {
  const dataDir = mkdtempSync(path.join(tmpdir(), "holdem-auth-it-"));
  const app = await createAppServer({ dataDir, serveClient: false, auth: true, ...extra });
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
  const port = (app.server.address() as { port: number }).port;
  const scheme = app.tls ? "https" : "http";
  const base = `${scheme}://127.0.0.1:${port}`;
  const sockets: Socket[] = [];
  cleanups.push(async () => {
    for (const s of sockets) s.disconnect();
    app.roomManager.destroy();
    await new Promise<void>((r) => app.io.close(() => r()));
    if (app.tls) await new Promise<void>((r) => app.server.close(() => r()));
    await app.ledger.flushAll();
    await app.auth?.flush();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const firstAdminCode = () =>
    /\/invite\/(\S+)/.exec(readFileSync(path.join(dataDir, FIRST_ADMIN_FILE), "utf8"))![1];

  /** Connects a socket; resolves once connected or rejected by the server. */
  const connect = (cookie?: string, headers: Record<string, string> = {}, ca?: Buffer) =>
    new Promise<{ socket: Socket; error?: Error }>((resolve) => {
      const socket = ioc(base, {
        transports: ["websocket"],
        forceNew: true,
        reconnection: false,
        extraHeaders: { ...(cookie ? { cookie } : {}), ...headers },
        ca,
      } as Parameters<typeof ioc>[1]);
      sockets.push(socket);
      socket.once("connect", () => resolve({ socket }));
      socket.once("connect_error", (error) => resolve({ socket, error }));
    });

  return { app, base, port, dataDir, firstAdminCode, connect };
}

function ack<T = { ok: boolean; error?: string }>(socket: Socket, event: string, payload?: unknown) {
  return new Promise<T>((r) => socket.emit(event, payload ?? {}, r));
}

function nextState(socket: Socket, pred: (s: RoomStateView) => boolean = () => true) {
  return new Promise<RoomStateView>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("no room:state")), 4000);
    const h = (s: RoomStateView) => {
      if (!pred(s)) return;
      clearTimeout(t);
      socket.off("room:state", h);
      resolve(s);
    };
    socket.on("room:state", h);
  });
}

/** Boots with the first admin registered; returns their cookie. */
async function bootWithAdmin(extra: Parameters<typeof createAppServer>[0] = {}, ca?: Buffer) {
  const srv = await boot(extra);
  const res = await request(`${srv.base}/api/auth/register`, {
    body: { code: srv.firstAdminCode(), name: "老王", password: "admin-pass" },
    ca,
  });
  expect(res.status).toBe(200);
  return { ...srv, admin: cookieOf(res), registerRes: res };
}

async function invite(srv: { base: string }, adminCookie: string, name: string, ca?: Buffer) {
  const inv = await request(`${srv.base}/api/admin/invites`, {
    body: {},
    headers: { cookie: adminCookie },
    ca,
  });
  expect(inv.status).toBe(200);
  const res = await request(`${srv.base}/api/auth/register`, {
    body: { code: inv.json.code, name, password: `${name}-pass` },
    ca,
  });
  expect(res.status).toBe(200);
  return { cookie: cookieOf(res), user: res.json.user as { id: string; name: string } };
}

describe("Accounts over HTTP and Socket.IO", () => {
  it("only signed-in players connect, and play under their account name", async () => {
    const srv = await boot();
    const anon = await srv.connect();
    expect(anon.error?.message).toBe("unauthorized");
    const me0 = await request(`${srv.base}/api/auth/me`);
    expect(me0.status).toBe(401);
    expect(me0.json.setupRequired).toBe(true);

    const reg = await request(`${srv.base}/api/auth/register`, {
      body: { code: srv.firstAdminCode(), name: "老王", password: "admin-pass" },
    });
    expect(reg.status).toBe(200);
    const setCookie = reg.headers["set-cookie"]!.join("\n");
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/SameSite=Lax/);
    expect(setCookie).toMatch(/Max-Age=15552000/);
    expect(setCookie).not.toMatch(/Secure/); // plain HTTP (no certificate configured)
    const cookie = cookieOf(reg);

    expect((await request(`${srv.base}/api/auth/me`, { headers: { cookie } })).json.user).toMatchObject({
      name: "老王",
      isAdmin: true,
    });
    const { socket, error } = await srv.connect(cookie);
    expect(error).toBeUndefined();
    const state = nextState(socket);
    const created = await ack<AuthSessionAck>(socket, "room:create", { nickname: "冒名顶替" });
    expect(created.ok).toBe(true);
    expect((await state).players.map((p) => p.nickname)).toEqual(["老王"]);
  });

  it("the same account on another device takes its seat back; nobody else can use its room token", async () => {
    const srv = await bootWithAdmin();
    const ming = await invite(srv, srv.admin, "小明");

    const phone = (await srv.connect(srv.admin)).socket;
    const created = await ack<AuthSessionAck>(phone, "room:create", { nickname: "x" });
    const laptop = (await srv.connect(srv.admin)).socket;
    const replaced = new Promise((r) => phone.once("room:replaced", r));
    const again = await ack<AuthSessionAck>(laptop, "room:join", { roomCode: created.roomCode });
    expect(again.ok).toBe(true);
    expect(again.playerId).toBe(created.playerId); // same seat, not a second one
    await replaced;

    const m = (await srv.connect(ming.cookie)).socket;
    const seated = nextState(m, (x) => x.players.length === 2);
    const joined = await ack<AuthSessionAck>(m, "room:join", { roomCode: created.roomCode });
    expect(joined.ok).toBe(true);
    const s = await seated;
    expect(s.players.map((p) => p.nickname).sort()).toEqual(["小明", "老王"].sort());

    const stolen = await ack<AuthSessionAck>(m, "room:reconnect", {
      roomCode: created.roomCode,
      sessionToken: created.sessionToken,
    });
    expect(stolen.ok).toBe(false);
  });

  it("refuses requests started by another site", async () => {
    const srv = await bootWithAdmin();
    const asForm = await request(`${srv.base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
    });
    expect(asForm.status).toBe(403);
    const foreign = await request(`${srv.base}/api/auth/login`, {
      body: { name: "老王", password: "admin-pass" },
      headers: { origin: "http://evil.example" },
    });
    expect(foreign.status).toBe(403);
    const ws = await srv.connect(srv.admin, { origin: "http://evil.example" });
    expect(ws.error).toBeDefined();
    const ok = await srv.connect(srv.admin, { origin: srv.base });
    expect(ok.error).toBeUndefined();
  });

  it("disabling an account or logging out closes its connections at once", async () => {
    const srv = await bootWithAdmin();
    const ming = await invite(srv, srv.admin, "小明");
    const m = (await srv.connect(ming.cookie)).socket;
    const ended = new Promise((r) => m.once("auth:ended", r));
    const gone = new Promise((r) => m.once("disconnect", r));
    const patch = await request(`${srv.base}/api/admin/users/${ming.user.id}`, {
      method: "PATCH",
      body: { disabled: true },
      headers: { cookie: srv.admin },
    });
    expect(patch.status).toBe(200);
    await Promise.all([ended, gone]);
    expect((await request(`${srv.base}/api/auth/me`, { headers: { cookie: ming.cookie } })).status).toBe(401);
    expect((await srv.connect(ming.cookie)).error?.message).toBe("unauthorized");

    const mine = (await srv.connect(srv.admin)).socket;
    const closed = new Promise((r) => mine.once("disconnect", r));
    const out = await request(`${srv.base}/api/auth/logout`, { body: {}, headers: { cookie: srv.admin } });
    expect(out.headers["set-cookie"]!.join()).toMatch(/Max-Age=0/);
    await closed;
    expect((await request(`${srv.base}/api/auth/me`, { headers: { cookie: srv.admin } })).status).toBe(401);
  });

  it("only admins see members and make invites", async () => {
    const srv = await bootWithAdmin();
    const ming = await invite(srv, srv.admin, "小明");
    const denied = await request(`${srv.base}/api/admin/invites`, { body: {}, headers: { cookie: ming.cookie } });
    expect(denied.status).toBe(403);
    const overview = await request(`${srv.base}/api/admin/overview`, { headers: { cookie: srv.admin } });
    expect(overview.json.users.map((u: { name: string }) => u.name).sort()).toEqual(["小明", "老王"].sort());
    expect(JSON.stringify(overview.json)).not.toMatch(/passwordHash|tokenHash|codeHash/);
  });
});

// --- HTTPS with the private root (needs openssl, as on the CI runner and macOS) ---

const hasOpenssl = (() => {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasOpenssl)("HTTPS with the private root on the same port", () => {
  const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../scripts/tls/holdem-ca.sh");
  let caDir = "";
  let ca: Buffer;

  beforeAll(() => {
    caDir = mkdtempSync(path.join(tmpdir(), "holdem-ca-"));
    const env = { ...process.env, HOLDEM_CA_DIR: caDir, HOLDEM_CA_PASS: "test-pass" };
    const run = (...args: string[]) => {
      try {
        execFileSync("bash", [script, ...args], { env, stdio: "pipe" });
      } catch (err) {
        const e = err as { stdout?: Buffer; stderr?: Buffer };
        throw new Error(`holdem-ca.sh ${args[0]} failed:\n${e.stdout}\n${e.stderr}`);
      }
    };
    run("init", "127.0.0.1");
    run("issue");
    ca = readFileSync(path.join(caDir, "ca.crt"));
  }, 30000);
  afterAll(() => rmSync(caDir, { recursive: true, force: true }));

  it("makes a root limited to this IP and websites, and a server certificate Apple accepts", () => {
    const text = execFileSync("openssl", ["x509", "-in", path.join(caDir, "ca.crt"), "-noout", "-text"], {
      encoding: "utf8",
    });
    expect(text).toMatch(/Name Constraints: critical/);
    expect(text).toMatch(/IP:127\.0\.0\.1\/255\.255\.255\.255/);
    expect(text).toMatch(/DNS:invalid/);
    expect(text).toMatch(/TLS Web Server Authentication/);
    expect(text).toMatch(/ASN1 OID: prime256v1|NIST CURVE: P-256/); // a named curve, not explicit parameters
    const leaf = new X509Certificate(readFileSync(path.join(caDir, "server", "server.crt")));
    const days = (Date.parse(leaf.validTo) - Date.parse(leaf.validFrom)) / 86_400_000;
    expect(days).toBeLessThanOrEqual(825);
    expect(leaf.subjectAltName).toBe("IP Address:127.0.0.1");
    expect(leaf.verify(new X509Certificate(ca).publicKey)).toBe(true);
  });

  it("speaks HTTPS to devices that trust the root, and shows plain HTTP the install page", async () => {
    const srv = await boot({ tlsDir: path.join(caDir, "server") });
    expect(srv.base.startsWith("https:")).toBe(true);
    const health = await request(`${srv.base}/api/health`, { ca });
    expect(health.json.ok).toBe(true);
    // Without the root the connection is refused.
    await expect(request(`${srv.base}/api/health`)).rejects.toThrow();

    const plain = `http://127.0.0.1:${srv.port}`;
    const page = await request(`${plain}/?room=ABC123`);
    expect(page.status).toBe(200);
    expect(page.text).toContain("先给这台设备装一次证书");
    // Nothing else over plain HTTP: no API, no passwords in clear text.
    const api = await request(`${plain}/api/auth/login`, { body: { name: "a", password: "b" } });
    expect(api.json).toBeUndefined();
    expect(api.text).toContain("先给这台设备装一次证书");
    expect((await request(`${plain}/api/health`)).json.ok).toBe(true); // the deploy check

    const profile = await request(`${plain}/ca/holdem-root.mobileconfig`);
    expect(profile.headers["content-type"]).toMatch(/application\/x-apple-aspen-config/);
    const der = new X509Certificate(ca).raw.toString("base64");
    expect(profile.text.replace(/\s/g, "")).toContain(der);
    expect(profile.text).toContain("com.apple.security.root");
    const crt = await request(`${plain}/ca/holdem-root.crt`);
    expect(crt.text).toBe(ca.toString("utf8"));
    // The same guide over HTTPS, for setting up the next device.
    expect((await request(`${srv.base}/ca/`, { ca })).text).toContain(new X509Certificate(ca).fingerprint256);
  });

  it("signs in over HTTPS with a Secure cookie, and plays over wss", async () => {
    const srv = await bootWithAdmin({ tlsDir: path.join(caDir, "server") }, ca);
    expect(srv.registerRes.headers["set-cookie"]!.join()).toMatch(/Secure/);
    const { socket, error } = await srv.connect(srv.admin, {}, ca);
    expect(error).toBeUndefined();
    const state = nextState(socket);
    expect((await ack<AuthSessionAck>(socket, "room:create", {})).ok).toBe(true);
    expect((await state).players[0].nickname).toBe("老王");
  });
});
