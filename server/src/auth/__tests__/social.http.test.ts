import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Socket } from "socket.io-client";
import type { AuthSessionAck, RoomStateView, SeasonOverview } from "@holdem/shared";
import { FIRST_ADMIN_FILE } from "../AuthService.js";
import { ack, bootServer, nextState, request, type Res } from "../../net/__tests__/kit.js";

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
  const admin = cookieOf(reg);
  const inv = await request(`${srv.base}/api/admin/invites`, { body: {}, headers: { cookie: admin } });
  const reg2 = await request(`${srv.base}/api/auth/register`, {
    body: { code: inv.json.code, name: "小明", password: "ming-pass" },
  });
  return { ...srv, admin, ming: cookieOf(reg2), mingId: reg2.json.user.id as string };
}

const patch = (base: string, cookie: string, body: unknown) =>
  request(`${base}/api/auth/profile`, { method: "PATCH", body, headers: { cookie } });

/** Plays one hand to its end: whoever is to act folds until it is over. */
async function foldOut(sockets: Record<string, Socket>, s: RoomStateView): Promise<RoomStateView> {
  let state = s;
  while (state.street !== "showdown") {
    const actor = state.players.find((p) => p.seatIndex === state.activeSeat)!;
    const done = nextState(sockets[actor.playerId], (x) => x.turnSeq > state.turnSeq);
    const res = await ack(sockets[actor.playerId], "game:action", { type: "fold", turnSeq: state.turnSeq });
    expect(res.ok).toBe(true);
    state = await done;
  }
  return state;
}

describe("Avatars and colours", () => {
  it("are a personal account's to pick, show at its seat at once, and a shared entrance keeps the default", async () => {
    const srv = await bootWithTwo();
    const set = await patch(srv.base, srv.ming, { avatar: "🦊", color: "violet" });
    expect(set.status).toBe(200);
    expect(set.json.user).toMatchObject({ name: "小明", avatar: "🦊", color: "violet" });
    expect((await patch(srv.base, srv.ming, { avatar: "🍔" })).status).toBe(400);
    expect((await patch(srv.base, srv.ming, { color: "neon" })).status).toBe(400);
    expect((await request(`${srv.base}/api/auth/me`, { headers: { cookie: srv.ming } })).json.user).toMatchObject({
      avatar: "🦊",
      color: "violet",
    });

    const host = (await srv.connect(srv.admin)).socket;
    const created = await ack<AuthSessionAck>(host, "room:create", {});
    const ming = (await srv.connect(srv.ming)).socket;
    const seated = nextState(host, (s) => s.players.length === 2);
    await ack(ming, "room:join", { roomCode: created.roomCode });
    expect((await seated).players.find((p) => p.nickname === "小明")).toMatchObject({ avatar: "🦊", color: "violet" });

    // Changed while seated: everyone sees it.
    const updated = nextState(host, (s) => s.players.some((p) => p.color === "amber"));
    expect((await patch(srv.base, srv.ming, { color: "amber", avatar: null })).status).toBe(200);
    const p = (await updated).players.find((x) => x.nickname === "小明")!;
    expect(p.avatar).toBeUndefined();

    const shared = await request(`${srv.base}/api/admin/shared`, {
      body: { name: "大家", password: "shared-pass" },
      headers: { cookie: srv.admin },
    });
    expect(shared.status).toBe(200);
    const login = await request(`${srv.base}/api/auth/login`, { body: { name: "大家", password: "shared-pass" } });
    const res = await patch(srv.base, cookieOf(login), { avatar: "🦊" });
    expect(res.status).toBe(400);
    expect(res.json.code).toBe("SHARED");
  });
});

describe("The season leaderboard", () => {
  it("counts hands and matches between accounts, and only an admin starts the next season", async () => {
    const srv = await bootWithTwo();
    const host = (await srv.connect(srv.admin)).socket;
    const ming = (await srv.connect(srv.ming)).socket;
    const created = await ack<AuthSessionAck>(host, "room:create", {});
    const joined = await ack<AuthSessionAck>(ming, "room:join", { roomCode: created.roomCode });
    const sockets = { [created.playerId!]: host, [joined.playerId!]: ming };

    const dealt = nextState(host, (s) => s.handNumber === 1);
    expect((await ack(host, "game:start", { afterHand: 0 })).ok).toBe(true);
    const end = await foldOut(sockets, await dealt);
    const chips = Object.fromEntries(end.players.map((p) => [p.nickname, p.chips - 1000]));

    const season = async () => (await request(`${srv.base}/api/season`, { headers: { cookie: srv.ming } })).json as SeasonOverview;
    let s = await season();
    expect(s.current).toMatchObject({ id: 1, name: "第 1 赛季" });
    expect(Object.fromEntries(s.current.players.map((p) => [p.name, [p.hands, p.net, p.matches]]))).toEqual({
      老王: [1, chips["老王"], 0],
      小明: [1, chips["小明"], 0],
    });
    // Ranked by chips won.
    expect(s.current.players[0].net).toBeGreaterThan(0);

    expect((await ack(host, "game:end_match")).ok).toBe(true);
    s = await season();
    expect(s.current.players.map((p) => p.matches)).toEqual([1, 1]);

    const notAdmin = await request(`${srv.base}/api/admin/season`, { body: {}, headers: { cookie: srv.ming } });
    expect(notAdmin.status).toBe(403);
    const next = await request(`${srv.base}/api/admin/season`, { body: { name: "夏季赛" }, headers: { cookie: srv.admin } });
    expect(next.status).toBe(200);
    s = await season();
    expect(s.current).toMatchObject({ id: 2, name: "夏季赛", players: [] });
    expect(s.past.map((x) => x.id)).toEqual([1]);
    expect(s.past[0].endedAt).toBeGreaterThan(0);
    expect(s.past[0].players).toHaveLength(2);
    expect((await request(`${srv.base}/api/season`)).status).toBe(401);
  });
});
