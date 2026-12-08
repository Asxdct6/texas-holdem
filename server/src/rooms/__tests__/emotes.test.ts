import { afterEach, describe, expect, it } from "vitest";
import type { AuthSessionAck, EmoteEvent } from "@holdem/shared";
import { bootServer, emitAck, waitForState } from "./harness.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

function nextEmote(socket: import("socket.io-client").Socket): Promise<EmoteEvent> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("no room:emote")), 3000);
    socket.once("room:emote", (e: EmoteEvent) => {
      clearTimeout(t);
      resolve(e);
    });
  });
}

describe("Quick emotes", () => {
  it("reach everyone in the room, throws only at another seated player, and are rate limited", async () => {
    const srv = await bootServer();
    cleanups.push(srv.close);
    const a = await srv.connect();
    const b = await srv.connect();
    const outsider = await srv.connect();
    const created = await emitAck<AuthSessionAck>(a.socket, "room:create", { nickname: "阿强" });
    const joined = await emitAck<AuthSessionAck>(b.socket, "room:join", { roomCode: created.roomCode, nickname: "小明" });
    await waitForState(a, (s) => s.players.length === 2);
    let outsiderGot = 0;
    outsider.socket.on("room:emote", () => (outsiderGot += 1));

    const seenByB = nextEmote(b.socket);
    const seenByA = nextEmote(a.socket);
    expect(await emitAck(a.socket, "room:emote", { id: "laugh" })).toEqual({ ok: true });
    expect(await seenByB).toEqual({ id: "laugh", from: created.playerId });
    expect(await seenByA).toEqual({ id: "laugh", from: created.playerId });

    const thrown = nextEmote(b.socket);
    expect((await emitAck(a.socket, "room:emote", { id: "tomato", to: joined.playerId })).ok).toBe(true);
    expect(await thrown).toEqual({ id: "tomato", from: created.playerId, to: joined.playerId });

    expect((await emitAck<{ ok: boolean; error?: string }>(a.socket, "room:emote", { id: "tomato" })).ok).toBe(false);
    expect((await emitAck(a.socket, "room:emote", { id: "tomato", to: created.playerId })).ok).toBe(false);
    expect((await emitAck(a.socket, "room:emote", { id: "nope" })).ok).toBe(false);
    // Not in a room: nothing to send to.
    expect((await emitAck(outsider.socket, "room:emote", { id: "laugh" })).ok).toBe(false);

    // Two sent so far; two more go through, the fifth within the window does not.
    expect((await emitAck(a.socket, "room:emote", { id: "gg" })).ok).toBe(true);
    expect((await emitAck(a.socket, "room:emote", { id: "nice" })).ok).toBe(true);
    const limited = await emitAck<{ ok: boolean; error?: string }>(a.socket, "room:emote", { id: "cool" });
    expect(limited).toMatchObject({ ok: false, error: "发得太快了，歇一会儿再发" });
    // Someone else still can.
    expect((await emitAck(b.socket, "room:emote", { id: "cool" })).ok).toBe(true);
    expect(outsiderGot).toBe(0);
  });
});
