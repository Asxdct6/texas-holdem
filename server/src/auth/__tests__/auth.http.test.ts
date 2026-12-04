import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { AuthSessionAck } from "@holdem/shared";
import { FIRST_ADMIN_FILE } from "../AuthService.js";
import {
  ack,
  bootServer,
  hasOpenssl,
  newCaDir,
  nextState,
  request,
  runCaScript,
  type Res,
  type ServerOptions,
} from "../../net/__tests__/kit.js";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

const cookieOf = (res: Res) => {
  const set = res.headers["set-cookie"]?.find((c) => c.startsWith("holdem_sid="));
  return set ? set.split(";")[0] : "";
};

async function boot(extra: ServerOptions = {}) {
  const srv = await bootServer({ auth: true, ...extra });
  cleanups.push(srv.close);
  const firstAdminCode = () =>
    /\/invite\/(\S+)/.exec(readFileSync(path.join(srv.dataDir, FIRST_ADMIN_FILE), "utf8"))![1];
  return { ...srv, firstAdminCode };
}

/** Boots with the first admin registered; returns their cookie. */
async function bootWithAdmin(extra: ServerOptions = {}, ca?: Buffer) {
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

describe.skipIf(!hasOpenssl)("Accounts over HTTPS", () => {
  let caDir = "";
  let ca: Buffer;
  beforeAll(() => {
    caDir = newCaDir();
    runCaScript(caDir, "init", "127.0.0.1");
    runCaScript(caDir, "issue");
    ca = readFileSync(path.join(caDir, "ca.crt"));
  }, 30000);
  afterAll(() => rmSync(caDir, { recursive: true, force: true }));

  it("signs in with a Secure cookie, and plays over wss", async () => {
    const srv = await bootWithAdmin({ tlsDir: path.join(caDir, "server") }, ca);
    expect(srv.registerRes.headers["set-cookie"]!.join()).toMatch(/Secure/);
    const { socket, error } = await srv.connect(srv.admin, {}, ca);
    expect(error).toBeUndefined();
    const state = nextState(socket);
    expect((await ack<AuthSessionAck>(socket, "room:create", {})).ok).toBe(true);
    expect((await state).players[0].nickname).toBe("老王");
  });
});
