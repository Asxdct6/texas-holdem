import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AuthSessionAck, RoomStateView } from "@holdem/shared";
import { bootServer, emitAck, me, sleep, waitForState, type TestClient } from "./harness.js";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

function sharedDataDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "holdem-restart-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function boot(dataDir: string) {
  const srv = await bootServer({ dataDir, botDelayMs: 30 });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await srv.close();
  };
  cleanups.push(close);
  return { ...srv, close };
}

/** Two humans in a hand, with one action taken. Returns their session tokens. */
async function handInProgress(connect: () => Promise<TestClient>) {
  const host = await connect();
  const created = await emitAck<AuthSessionAck>(host.socket, "room:create", {
    nickname: "主持",
    password: "pw",
    config: { maxPlayers: 6, startingChips: 1000, smallBlind: 5, bigBlind: 10 },
  });
  const guest = await connect();
  const joined = await emitAck<AuthSessionAck>(guest.socket, "room:join", {
    roomCode: created.roomCode,
    nickname: "客人",
    password: "pw",
  });
  expect(joined.ok).toBe(true);
  await waitForState(host, (s) => s.players.length === 2);
  expect((await emitAck(host.socket, "game:start", { handNumber: 0 })).ok).toBe(true);
  const pre = await waitForState(host, (s) => s.street === "preflop" && s.activeSeat !== null);
  const onTurn = [host, guest].find(
    (c) => c.state.myPlayerId === pre.players.find((p) => p.seatIndex === pre.activeSeat)!.playerId,
  )!;
  await emitAck(onTurn.socket, "game:action", { type: "call", turnSeq: pre.turnSeq });
  await Promise.all([host, guest].map((c) => waitForState(c, (s) => s.turnSeq > pre.turnSeq)));
  return { host, guest, roomCode: created.roomCode!, tokens: [created.sessionToken!, joined.sessionToken!] };
}

async function reconnect(connect: () => Promise<TestClient>, roomCode: string, sessionToken: string) {
  const c = await connect();
  const ack = await emitAck<AuthSessionAck>(c.socket, "room:reconnect", { roomCode, sessionToken });
  return { c, ack };
}

const essence = (s: RoomStateView) => ({
  handNumber: s.handNumber,
  street: s.street,
  activeSeat: s.activeSeat,
  turnSeq: s.turnSeq,
  board: s.communityCards,
  pot: s.totalPot,
  mine: me(s).holeCards,
  chips: s.players.map((p) => [p.nickname, p.chips, p.currentBet]),
});

describe("Server restart (every deploy recreates the container)", () => {
  it("brings the room back with the hand in progress, and everyone reclaims their seat", async () => {
    const dir = sharedDataDir();
    const a = await boot(dir);
    const { host, guest, roomCode, tokens } = await handInProgress(a.connect);
    const before = [essence(host.state), essence(guest.state)];

    await a.app.roomManager.saveForShutdown();
    await a.close();
    expect(statSync(path.join(dir, "rooms.json")).mode & 0o777).toBe(0o600);

    const b = await boot(dir);
    const back: TestClient[] = [];
    for (const token of tokens) {
      const { c, ack } = await reconnect(b.connect, roomCode, token);
      expect(ack.ok).toBe(true);
      back.push(c);
    }
    const after = await Promise.all(
      back.map((c) => waitForState(c, (s) => s.players.every((p) => p.connected))),
    );
    expect(after.map(essence)).toEqual(before);
    expect(after[0].logs.some((l) => l.text.includes("牌局已恢复"))).toBe(true);

    // ... and the hand plays on.
    const s = after[0];
    const actor = back.find(
      (c) => c.state.myPlayerId === s.players.find((p) => p.seatIndex === s.activeSeat)!.playerId,
    )!;
    const res = await emitAck(actor.socket, "game:action", {
      type: actor.state.availableActions?.canCheck ? "check" : "call",
      turnSeq: s.turnSeq,
    });
    expect(res.ok).toBe(true);

    // The password still guards the restored room.
    const stranger = await b.connect();
    const denied = await emitAck<AuthSessionAck>(stranger.socket, "room:join", {
      roomCode,
      nickname: "路人",
    });
    expect(denied.ok).toBe(false);
  });

  it("keeps rooms after a crash too: they are saved while playing", async () => {
    const dir = sharedDataDir();
    const a = await boot(dir);
    const { host, roomCode, tokens } = await handInProgress(a.connect);
    const before = essence(host.state);
    await sleep(1300); // the save throttle
    await a.close(); // no saveForShutdown: like a crash or OOM kill

    const b = await boot(dir);
    const { c, ack } = await reconnect(b.connect, roomCode, tokens[0]);
    expect(ack.ok).toBe(true);
    const s = await waitForState(c, (x) => x.handNumber === before.handNumber);
    expect(essence(s)).toEqual(before);
  });

  it("does not bring back a room everyone left", async () => {
    const dir = sharedDataDir();
    const a = await boot(dir);
    const host = await a.connect();
    const created = await emitAck<AuthSessionAck>(host.socket, "room:create", { nickname: "A" });
    expect((await emitAck(host.socket, "room:leave")).ok).toBe(true);
    await a.app.roomManager.saveForShutdown();
    await a.close();

    const b = await boot(dir);
    expect(b.app.roomManager.getRoomCount()).toBe(1);
    expect(b.app.roomManager.listRooms().map((r) => r.roomCode)).toEqual(["MAIN"]);
    const { ack } = await reconnect(b.connect, created.roomCode!, created.sessionToken!);
    expect(ack.ok).toBe(false);
  });
});
