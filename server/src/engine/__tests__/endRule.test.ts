import { describe, expect, it } from "vitest";
import type { Card } from "@holdem/shared";
import { PokerTable } from "../PokerTable.js";

/** The winner's hand and a board where it beats every other hole cards used below. */
const WIN: [Card, Card] = ["As", "Ah"];
const LOSE: [Card, Card][] = [
  ["7d", "2d"],
  ["8s", "3s"],
  ["9h", "4h"],
  ["Tc", "5c"],
];
const BOARD: Card[] = ["Ac", "Kd", "Qs", "6h", "Jc"];

function table(endAfterBusts?: number, players = 4) {
  const t = new PokerTable("END1", {
    maxPlayers: 6,
    startingChips: 1000,
    smallBlind: 5,
    bigBlind: 10,
    allowRebuy: true,
    ...(endAfterBusts === undefined ? {} : { endAfterBusts }),
  });
  for (let i = 0; i < players; i++) t.addPlayer(`p${i}`, `P${i}`, i, i === 0);
  return t;
}

/**
 * Plays one hand: the `shove` players go all in (or call it), everyone else checks or folds;
 * `winner` holds the best hand. Stacks can be set first with `chips`.
 */
function playHand(
  t: PokerTable,
  winner: string,
  shove: string[],
  chips: Record<string, number> = {},
) {
  for (const [id, c] of Object.entries(chips)) t.getPlayer(id)!.chips = c;
  t.startHand();
  let li = 0;
  for (const p of t.getOrderedPlayers()) {
    if (p.holeCards.length === 0) continue;
    p.holeCards = p.playerId === winner ? [...WIN] : [...LOSE[li++]];
  }
  // Burn, flop, burn, turn, burn, river.
  (t as unknown as { deck: Card[] }).deck = [
    "2c", BOARD[0], BOARD[1], BOARD[2], "3c", BOARD[3], "4c", BOARD[4],
  ];
  for (let guard = 0; t.street !== "showdown" && guard < 200; guard++) {
    if (t.activeSeat === null) {
      t.advanceRunoutStreet();
      continue;
    }
    const p = t.playersBySeat.get(t.activeSeat)!;
    const a = t.getAvailableActions(p.playerId)!;
    if (shove.includes(p.playerId)) {
      if (a.canBet || a.canRaise) t.act(p.playerId, a.canBet ? "bet" : "raise", a.maxBetOrRaiseTo);
      else if (a.canCall) t.act(p.playerId, "call");
      else t.act(p.playerId, "check");
    } else if (a.canCheck) t.act(p.playerId, "check");
    else t.act(p.playerId, "fold");
  }
  expect(t.street).toBe("showdown");
}

describe("End rule: how many players out before the match is settled", () => {
  it("defaults to the first bust, as before", () => {
    const t = table();
    expect(t.config.endAfterBusts).toBe(1);
    playHand(t, "p0", ["p0", "p3"], { p3: 200 });
    expect(t.getPlayer("p3")!.chips).toBe(0);
    expect(t.shouldSettleAfterHand()).toBe("player_busted");
  });

  it("plays on until the set number is out; the busted sit out and watch", () => {
    const t = table(2);
    playHand(t, "p0", ["p0", "p3"], { p3: 200 });
    expect(t.bustedCount()).toBe(1);
    expect(t.shouldSettleAfterHand()).toBeNull();
    expect(t.logs.at(-1)?.text).toBe("P3 筹码归零出局（本场已出局 1 人，出局 2 人时结束本场，补码即可回到游戏）");

    // Next hand: P3 is not dealt in.
    playHand(t, "p0", ["p0", "p2"], { p2: 150 });
    expect(t.getPlayer("p3")!.status).toBe("sitting_out");
    expect(t.getPlayer("p3")!.holeCards).toEqual([]);
    expect(t.bustedCount()).toBe(2);
    expect(t.shouldSettleAfterHand()).toBe("player_busted");
    expect(t.logs.at(-1)?.text).toBe("P2 筹码归零出局");

    // The later one out places higher.
    const s = t.concludeMatch("player_busted");
    expect(s.standings.map((r) => r.playerId).slice(-2)).toEqual(["p2", "p3"]);
    expect(s.championPlayerId).toBe("p0");
  });

  it("0 plays on until one player is left", () => {
    const t = table(0, 3);
    playHand(t, "p0", ["p0", "p2"], { p2: 100 });
    expect(t.shouldSettleAfterHand()).toBeNull();
    expect(t.logs.at(-1)?.text).toContain("打到只剩一人");
    playHand(t, "p0", ["p0", "p1"]);
    expect(t.shouldSettleAfterHand()).toBe("last_survivor");
  });

  it("a rebuy brings a busted player back in", () => {
    const t = table(2);
    playHand(t, "p0", ["p0", "p3"], { p3: 200 });
    expect(t.bustedCount()).toBe(1);
    t.rebuy("p3");
    expect(t.bustedCount()).toBe(0);
    expect(t.eliminated).toEqual({});
    playHand(t, "p0", ["p0", "p2"], { p2: 100 });
    expect(t.bustedCount()).toBe(1);
    expect(t.shouldSettleAfterHand()).toBeNull();
  });

  it("out in the same hand: the bigger stack places higher", () => {
    const t = table(2, 3);
    playHand(t, "p0", ["p0", "p1", "p2"], { p1: 300, p2: 120 });
    expect(t.bustedCount()).toBe(2);
    expect(t.logs.at(-1)?.text).toBe("P1、P2 筹码归零出局");
    const s = t.concludeMatch("player_busted");
    expect(s.standings.map((r) => r.playerId)).toEqual(["p0", "p1", "p2"]);
  });

  it("a busted player who leaves still counts, and keeps their place in the ranking", () => {
    const t = table(2);
    playHand(t, "p0", ["p0", "p3"], { p3: 200 });
    t.removePlayer("p3");
    // A hand where nobody busts, then a second bust.
    playHand(t, "p1", ["p1", "p2"], { p2: 50, p1: 2000 });
    expect(t.getPlayer("p2")!.chips).toBe(0);
    // p2 is out on this hand, p3 from before: two.
    expect(t.bustedCount()).toBe(2);
    expect(t.shouldSettleAfterHand()).toBe("player_busted");
    const s = t.concludeMatch("player_busted");
    expect(s.standings.map((r) => r.playerId).slice(-2)).toEqual(["p2", "p3"]);
  });

  it("the host can change it between hands; lowering it can end the match", () => {
    const t = table(3);
    playHand(t, "p0", ["p0", "p3"], { p3: 200 });
    expect(t.shouldSettleAfterHand()).toBeNull();
    t.updateConfig({ endAfterBusts: 1 });
    expect(t.logs.some((l) => l.text === "房主把结束条件改为：出局 1 人结束")).toBe(true);
    expect(t.shouldSettleAfterHand()).toBe("player_busted");
    t.updateConfig({ endAfterBusts: 99 });
    expect(t.config.endAfterBusts).toBe(8);
    t.updateConfig({ endAfterBusts: 0 });
    expect(t.logs.at(-2)?.text).toBe("房主把结束条件改为：打到只剩一人");
  });

  it("a room saved before this setting existed gets the old rule", () => {
    const snap = table().toSnapshot() as unknown as { config: Record<string, unknown> };
    delete snap.config.endAfterBusts;
    delete (snap as Record<string, unknown>).eliminated;
    const t = PokerTable.fromSnapshot(snap as never);
    expect(t.config.endAfterBusts).toBe(1);
    expect(t.eliminated).toEqual({});
  });

  it("a new match starts with nobody out", () => {
    const t = table(2);
    playHand(t, "p0", ["p0", "p3"], { p3: 200 });
    t.resetGame(false);
    expect(t.eliminated).toEqual({});
    expect(t.bustedCount()).toBe(0);
  });
});
