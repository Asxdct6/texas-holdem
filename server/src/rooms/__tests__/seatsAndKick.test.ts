import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AuthSessionAck, RoomStateView } from "@holdem/shared";
import { FIRST_ADMIN_FILE } from "../../auth/AuthService.js";
import { PokerTable } from "../../engine/PokerTable.js";
import { ack, bootServer, nextState, request, type Res } from "../../net/__tests__/kit.js";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

describe("moving seats", () => {
  it("moves to an empty seat between hands only, and the button still goes round", () => {
    const t = new PokerTable("SEAT", { maxPlayers: 6 });
    t.addPlayer("a", "A", 0, true);
    t.addPlayer("b", "B", 1);
    t.addPlayer("c", "C", 2);

    t.moveSeat("b", 4);
    expect(t.getPlayer("b")!.seatIndex).toBe(4);
    expect(t.playersBySeat.has(1)).toBe(false);
    expect(() => t.moveSeat("b", 2)).toThrow("这个座位已经有人了");
    expect(() => t.moveSeat("b", 6)).toThrow("没有这个座位");
    expect(() => t.moveSeat("b", 1.5)).toThrow("没有这个座位");

    t.startHand();
    expect(() => t.moveSeat("c", 5)).toThrow("请在本手牌结束后再换座");
    const seats = [t.dealerSeat, t.sbSeat, t.bbSeat];
    expect(new Set(seats).size).toBe(3);
    for (const s of seats) expect([0, 2, 4]).toContain(s);
  });
});

const cookieOf = (res: Res) =>
  res.headers["set-cookie"]?.find((c) => c.startsWith("holdem_sid="))?.split(";")[0] ?? "";

async function bootWithAccounts() {
  const srv = await bootServer({ auth: true, botDelayMs: 15, preActionDelayMs: 15, nextHandDelayMs: 60_000 });
  cleanups.push(srv.close);
  const code = /\/invite\/(\S+)/.exec(readFileSync(path.join(srv.dataDir, FIRST_ADMIN_FILE), "utf8"))![1];
  const reg = await request(`${srv.base}/api/auth/register`, { body: { code, name: "管理员", password: "admin-pass" } });
  const admin = cookieOf(reg);
  const user = async (name: string) => {
    const inv = await request(`${srv.base}/api/admin/invites`, { body: {}, headers: { cookie: admin } });
    const res = await request(`${srv.base}/api/auth/register`, { body: { code: inv.json.code, name, password: `${name}-pass` } });
    return cookieOf(res);
  };
  return { srv, admin, ming: await user("小明"), hong: await user("小红") };
}

describe("removing players", () => {
  it("lets an admin remove the host in the middle of a hand, and take over as host", async () => {
    const { srv, admin, ming, hong } = await bootWithAccounts();
    const host = (await srv.connect(ming)).socket;
    const adm = (await srv.connect(admin)).socket;
    const red = (await srv.connect(hong)).socket;

    const created = await ack<AuthSessionAck>(host, "room:create", { nickname: "小明", config: { maxPlayers: 6 } });
    expect(created.ok).toBe(true);
    const roomCode = created.roomCode!;
    expect((await ack<AuthSessionAck>(adm, "room:join", { roomCode, nickname: "管理员" })).ok).toBe(true);
    const joinedRed = await ack<AuthSessionAck>(red, "room:join", { roomCode, nickname: "小红" });
    expect(joinedRed.ok).toBe(true);

    // Not the host and not an admin: no.
    const hostId = created.playerId!;
    expect(await ack(red, "room:kick", { targetPlayerId: hostId })).toMatchObject({ ok: false, error: "只有房主可以移除玩家" });

    const dealt = nextState(adm, (s) => s.street === "preflop");
    expect((await ack(host, "game:start")).ok).toBe(true);
    await dealt;

    // The host may not remove anyone during a hand…
    expect(await ack(host, "room:kick", { targetPlayerId: joinedRed.playerId })).toMatchObject({ ok: false });

    // …an admin may, the host included.
    const kicked = new Promise<{ reason?: string }>((r) => host.once("room:kicked", r));
    const after = nextState(adm, (s) => !s.players.some((p) => p.playerId === hostId && !p.leaving));
    expect((await ack(adm, "room:kick", { targetPlayerId: hostId })).ok).toBe(true);
    expect((await kicked).reason).toBe("你已被管理员移出房间");
    const s: RoomStateView = await after;
    const me = s.players.find((p) => p.playerId === s.myPlayerId)!;
    expect(me.isHost).toBe(true);
    expect(s.players.filter((p) => p.isHost)).toHaveLength(1);

    // The hand goes on without them: one player left to act or the hand over, not stuck.
    const red2 = s.players.find((p) => p.nickname === "小红")!;
    expect(["playing", "allin", "folded", "sitting"]).toContain(red2.status);

    // An admin cannot remove themself.
    expect(await ack(adm, "room:kick", { targetPlayerId: s.myPlayerId })).toMatchObject({ ok: false, error: "不能踢出自己" });
  });

  it("moves a player to an empty seat over the socket", async () => {
    const { srv, ming } = await bootWithAccounts();
    const host = (await srv.connect(ming)).socket;
    const created = await ack<AuthSessionAck>(host, "room:create", { nickname: "小明", config: { maxPlayers: 6 } });
    const moved = nextState(host, (s) => s.players.some((p) => p.playerId === created.playerId && p.seatIndex === 3));
    expect((await ack(host, "room:change_seat", { seatIndex: 3 })).ok).toBe(true);
    await moved;
    expect(await ack(host, "room:change_seat", { seatIndex: 9 })).toMatchObject({ ok: false, error: "没有这个座位" });
  });
});
