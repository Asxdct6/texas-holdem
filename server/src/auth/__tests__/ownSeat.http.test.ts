import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { io as ioc, type Socket } from "socket.io-client";
import type { AuthSessionAck, ResumedEvent, RoomListItem, RoomStateView } from "@holdem/shared";
import { FIRST_ADMIN_FILE } from "../AuthService.js";
import { ack, bootServer, nextState, request, type Res } from "../../net/__tests__/kit.js";

/**
 * Your own seat, when the page that held it is gone: signing in again brings you back to it,
 * a 离开 that could not get through at the time still takes it away later, and a full room lets
 * you back onto it.
 */

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

const cookieOf = (res: Res) =>
  res.headers["set-cookie"]?.find((c) => c.startsWith("holdem_sid="))?.split(";")[0] ?? "";

async function bootWithTwo() {
  const srv = await bootServer({ auth: true });
  cleanups.push(srv.close);
  const code = /\/invite\/(\S+)/.exec(readFileSync(path.join(srv.dataDir, FIRST_ADMIN_FILE), "utf8"))![1];
  const reg = await request(`${srv.base}/api/auth/register`, { body: { code, name: "老王", password: "admin-pass" } });
  const inv = await request(`${srv.base}/api/admin/invites`, { body: {}, headers: { cookie: cookieOf(reg) } });
  const reg2 = await request(`${srv.base}/api/auth/register`, {
    body: { code: inv.json.code, name: "小明", password: "ming-pass" },
  });
  return { ...srv, admin: cookieOf(reg), ming: cookieOf(reg2) };
}

/** A page opening its connection with a handshake (claim / resume), as the client does. */
function open(base: string, cookie: string, auth: Record<string, unknown>) {
  const socket: Socket = ioc(base, {
    transports: ["websocket"],
    forceNew: true,
    reconnection: false,
    extraHeaders: { cookie },
    auth,
  } as Parameters<typeof ioc>[1]);
  cleanups.push(() => {
    socket.disconnect();
  });
  const resumed = new Promise<ResumedEvent | null>((resolve) => {
    socket.once("room:resumed", (r: ResumedEvent) => resolve(r));
    setTimeout(() => resolve(null), 600);
  });
  const connected = new Promise<void>((resolve, reject) => {
    socket.once("connect", () => resolve());
    socket.once("connect_error", reject);
  });
  return { socket, resumed, connected };
}

const ming = (s: RoomStateView) => s.players.find((p) => p.nickname === "小明");

async function seatedPair(maxPlayers = 6) {
  const srv = await bootWithTwo();
  const host = (await srv.connect(srv.admin)).socket;
  const created = await ack<AuthSessionAck>(host, "room:create", { config: { maxPlayers } });
  expect(created.ok).toBe(true);
  const phone = (await srv.connect(srv.ming)).socket;
  const seated = nextState(host, (s) => Boolean(ming(s)));
  const joined = await ack<AuthSessionAck>(phone, "room:join", { roomCode: created.roomCode });
  expect(joined.ok).toBe(true);
  await seated;
  return { srv, host, phone, roomCode: created.roomCode!, token: joined.sessionToken!, playerId: joined.playerId! };
}

/** 小明's page goes away (app closed, signed out): his seat stays, with nobody connected. */
async function dropPhone(host: Socket, phone: Socket) {
  const gone = nextState(host, (s) => ming(s)?.connected === false);
  phone.disconnect();
  await gone;
}

describe("Signing in again", () => {
  it("puts you back on your seat when nobody is connected to it", async () => {
    const { srv, host, phone, roomCode, playerId } = await seatedPair();
    await dropPhone(host, phone);

    const back = nextState(host, (s) => ming(s)?.connected === true);
    const page = open(srv.base, srv.ming, { claim: true });
    await page.connected;
    const r = await page.resumed;
    expect(r).toMatchObject({ roomCode, playerId, nickname: "小明" });
    await back;

    // The new session is a real one: a reload with it resumes the seat.
    page.socket.disconnect();
    await nextState(host, (s) => ming(s)?.connected === false);
    const reload = open(srv.base, srv.ming, { resume: { roomCode, sessionToken: r!.sessionToken } });
    const resumedState = nextState(reload.socket, (s) => s.myPlayerId === playerId);
    await reload.connected;
    await resumedState;
  });

  it("leaves a seat alone while another device is using it", async () => {
    const { srv, phone } = await seatedPair();
    let replaced = false;
    phone.on("room:replaced", () => {
      replaced = true;
    });
    const page = open(srv.base, srv.ming, { claim: true });
    await page.connected;
    expect(await page.resumed).toBeNull();
    expect(replaced).toBe(false);
  });
});

describe("A 离开 that could not get through", () => {
  it("takes the seat away later, by its token, if nobody sits at it", async () => {
    const { srv, host, phone, roomCode, token } = await seatedPair();
    await dropPhone(host, phone);
    const gone = nextState(host, (s) => !ming(s));
    const lobby = (await srv.connect(srv.ming)).socket;
    expect((await ack(lobby, "room:leave", { roomCode, sessionToken: token })).ok).toBe(true);
    await gone;
    // The token is spent: it no longer resumes anything.
    expect((await ack<AuthSessionAck>(lobby, "room:reconnect", { roomCode, sessionToken: token })).ok).toBe(false);
  });

  it("does nothing to a seat someone is sitting at, or to another account's seat", async () => {
    const { srv, host, phone, roomCode, token } = await seatedPair();

    // Still at the table on the phone: an old leave from elsewhere does not unseat them.
    const other = (await srv.connect(srv.ming)).socket;
    expect((await ack(other, "room:leave", { roomCode, sessionToken: token })).ok).toBe(true);

    // Away now, but the token is sent by somebody else's account.
    await dropPhone(host, phone);
    const stranger = (await srv.connect(srv.admin)).socket;
    expect((await ack(stranger, "room:leave", { roomCode, sessionToken: token })).ok).toBe(true);

    const list = await ack<{ ok: boolean; rooms: RoomListItem[] }>(stranger, "room:list");
    expect(list.rooms.find((r) => r.roomCode === roomCode)?.playerNames).toContain("小明");
  });
});

describe("A full room", () => {
  it("lets you back onto your own seat (the lobby's 回到座位)", async () => {
    const { srv, host, phone, roomCode, playerId } = await seatedPair(2);
    await dropPhone(host, phone);
    const lobby = (await srv.connect(srv.ming)).socket;
    const res = await ack<AuthSessionAck>(lobby, "room:join", { roomCode });
    expect(res).toMatchObject({ ok: true, playerId });
  });
});
