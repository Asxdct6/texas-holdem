import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { HandDemo } from "@holdem/shared";
import { MAX_SERVER_DEMOS, RoomDemoStore } from "../demos.js";

function makeDemo(n: number): HandDemo {
  return {
    id: `demo-${n}`,
    version: 1,
    roomCode: "ROOM1",
    handNumber: n,
    timestamp: 1700000000000 + n,
    maxPlayers: 9,
    smallBlind: 10,
    bigBlind: 20,
    dealerSeat: 0,
    sbSeat: 0,
    bbSeat: 1,
    summary: `Alice 赢得 40`,
    totalPot: 40,
    frames: [
      {
        street: "preflop",
        activeSeat: 0,
        communityCards: [],
        pots: [{ amount: 30, eligiblePlayerIds: ["p1", "p2"] }],
        totalPot: 30,
        caption: `第 ${n} 局开始`,
        players: [
          {
            playerId: "p1",
            nickname: "Alice",
            seatIndex: 0,
            chips: 990,
            currentBet: 10,
            totalBetInHand: 10,
            status: "playing",
            isHost: true,
            isBot: false,
            holeCards: ["As", "Kd"],
          },
          {
            playerId: "p2",
            nickname: "Bob",
            seatIndex: 1,
            chips: 980,
            currentBet: 20,
            totalBetInHand: 20,
            status: "playing",
            isHost: false,
            isBot: true,
            holeCards: ["Qh", "Qc"],
          },
        ],
      },
    ],
  };
}

describe("RoomDemoStore", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("caps stored demos at MAX_SERVER_DEMOS (100) keeping newest first and persists to disk", async () => {
    const dir = mkdtempSync(join(tmpdir(), "holdem-demos-"));
    dirs.push(dir);

    const store = new RoomDemoStore(dir);
    await store.init();

    for (let i = 1; i <= 105; i++) {
      store.addDemo(makeDemo(i));
    }
    await store.flushAll();

    const list = store.listSummaries();
    expect(MAX_SERVER_DEMOS).toBe(100);
    expect(list).toHaveLength(100);
    // Newest first (#105 down to #6), #1..#5 evicted
    expect(list[0].handNumber).toBe(105);
    expect(list[99].handNumber).toBe(6);
    expect(store.getDemo("demo-5")).toBeUndefined();
    expect(store.getDemo("demo-105")?.frames[0].players[1].holeCards).toEqual([
      "Qh",
      "Qc",
    ]);

    // Reload from disk
    const reloaded = new RoomDemoStore(dir);
    await reloaded.init();
    const list2 = reloaded.listSummaries();
    expect(list2).toHaveLength(100);
    expect(list2[0].id).toBe("demo-105");
    expect(list2[99].id).toBe("demo-6");
  });
});
