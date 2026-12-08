import { describe, expect, it } from "vitest";
import type { Card } from "@holdem/shared";
import { boardEquity } from "../equity.js";
import { createDeck } from "../deck.js";
import { PokerTable, type HandFinishedEvent } from "../PokerTable.js";

/** Hole cards (deal order), then burn + flop, burn + turn, burn + river. */
function rigged(holes: [Card, Card][], flop: [Card, Card, Card], turn: Card, river: Card): Card[] {
  const used = new Set<Card>([...holes.flat(), ...flop, turn, river]);
  const rest = createDeck().filter((c) => !used.has(c));
  const burn = () => rest.shift()!;
  return [
    ...holes.map((h) => h[0]),
    ...holes.map((h) => h[1]),
    burn(),
    ...flop,
    burn(),
    turn,
    burn(),
    river,
    ...rest,
  ];
}

describe("All-in equity", () => {
  it("is exact on the flop and the turn, counting ties as shares", () => {
    const flop = boardEquity({ a: ["As", "Ad"], b: ["Kh", "Kd"] }, ["2c", "7d", "9s"])!;
    // KK needs one of the two kings left (990 two-card runouts, 903 without a king), except the four
    // where the other card is an ace too: (990 - 903 - 4) / 990 = 8.4%.
    const kk = Math.round(((990 - 903 - 4) / 990) * 100);
    expect(flop).toEqual({ a: 100 - kk, b: kk });

    // Quad aces on the turn: nothing can catch up.
    expect(boardEquity({ a: ["As", "Ad"], b: ["Kh", "Kd"] }, ["Ac", "Ah", "2d", "3s"])).toEqual({ a: 100, b: 0 });
    // Same ranks, no hearts, a four-heart straight board: every river is a tie.
    expect(boardEquity({ a: ["2c", "3d"], b: ["2d", "3c"] }, ["7h", "8h", "9h", "Th"])).toEqual({ a: 50, b: 50 });
  });

  it("is only worked out on the flop and turn, with two hands or more", () => {
    expect(boardEquity({ a: ["As", "Ad"], b: ["Kh", "Kd"] }, [])).toBeNull();
    expect(boardEquity({ a: ["As", "Ad"], b: ["Kh", "Kd"] }, ["2c", "7d", "9s", "Jh", "4c"])).toBeNull();
    expect(boardEquity({ a: ["As", "Ad"] }, ["2c", "7d", "9s"])).toBeNull();
  });

  it("shows during an all-in runout, and a comeback counts as a suckout", () => {
    const table = new PokerTable("EQ01", { maxPlayers: 2, startingChips: 1000, smallBlind: 5, bigBlind: 10 }, {
      stepByStepRunout: true,
    });
    table.addPlayer("p1", "Alice", 0, true);
    table.addPlayer("p2", "Bob", 1);
    // Heads-up: the dealer (Alice, seat 0) is SB and acts first. Bob (KK) hits a king on the river.
    table.startHand(rigged([["Kh", "Kd"], ["As", "Ad"]], ["2c", "7d", "9s"], "4h", "Kc"));
    table.act("p1", "raise", 1000);
    table.act("p2", "call");

    expect(table.street).toBe("flop");
    expect(table.activeSeat).toBeNull();
    const flopView = table.toPlayerView("p1");
    expect(flopView.equity?.p1).toBeGreaterThan(85);
    expect(flopView.equity!.p1 + flopView.equity!.p2).toBe(100);
    // Everyone sees the same numbers.
    expect(table.toPlayerView("p2").equity).toEqual(flopView.equity);

    table.advanceRunoutStreet();
    expect(table.street).toBe("turn");
    expect(table.toPlayerView("p1").equity?.p2).toBe(5); // 2 kings in 44 cards
    table.advanceRunoutStreet();
    expect(table.street).toBe("river");
    expect(table.toPlayerView("p1").equity).toBeUndefined();
    table.advanceRunoutStreet();
    expect(table.street).toBe("showdown");
    expect(table.showdownResults![0].winnerIds).toEqual(["p2"]);
    expect(table.toPlayerView("p1").equity).toBeUndefined();

    const settlement = table.concludeMatch("last_survivor");
    const byKey = Object.fromEntries((settlement.highlights ?? []).map((h) => [h.key, h]));
    expect(byKey.suckout).toMatchObject({ playerId: "p2", detail: "胜率只有 5% 时反超（第 1 局）" });
    expect(byKey.biggest_pot).toMatchObject({ playerId: "p2", detail: "第 1 局赢下 2000 的底池" });
    expect(byKey.worst_hand).toMatchObject({ playerId: "p1", detail: "第 1 局输掉 1000" });
    expect(byKey.best_hand).toMatchObject({ playerId: "p2", detail: "亮出三条（第 1 局）" });
  });
});

describe("本场之最", () => {
  it("awards steals, streaks and the most bets once they are earned, and starts over with a new match", () => {
    const table = new PokerTable("HL01", { maxPlayers: 3, startingChips: 1000, smallBlind: 5, bigBlind: 10 });
    table.addPlayer("p1", "Alice", 0, true);
    table.addPlayer("p2", "Bob", 1);
    table.addPlayer("p3", "Carol", 2);
    // Whoever acts first raises, everyone else folds: three steals in a row by the first to act.
    const stealer = new Map<string, number>();
    for (let i = 0; i < 6; i++) {
      table.startHand();
      const first = table.playersBySeat.get(table.activeSeat!)!;
      stealer.set(first.playerId, (stealer.get(first.playerId) ?? 0) + 1);
      table.act(first.playerId, "raise", 40);
      while (table.street !== "showdown") {
        table.act(table.playersBySeat.get(table.activeSeat!)!.playerId, "fold");
      }
    }
    const settlement = table.concludeMatch("host_ended");
    const keys = (settlement.highlights ?? []).map((h) => h.key);
    // Each player stole twice (button moves round): no "steals" award below three.
    expect([...stealer.values()]).toEqual([2, 2, 2]);
    expect(keys).not.toContain("steals");
    expect(keys).not.toContain("aggressor");
    expect(keys).toContain("biggest_pot");

    table.resetGame(false);
    expect(table.matchStats).toEqual({});
  });
});

describe("Season records", () => {
  it("count hands between people with accounts, and each match once", () => {
    const events: HandFinishedEvent[] = [];
    const table = new PokerTable("SE01", { maxPlayers: 3, startingChips: 1000, smallBlind: 5, bigBlind: 10 }, {
      onHandFinished: (e) => events.push(e),
    });
    const a = table.addPlayer("p1", "老王", 0, true);
    const b = table.addPlayer("p2", "小明", 1);
    a.userId = "u1";
    b.userId = "u2";
    table.addPlayer("bot", "BOT-1", 2, false, true);

    table.startHand();
    while (table.street !== "showdown") {
      table.act(table.playersBySeat.get(table.activeSeat!)!.playerId, "fold");
    }
    const hand = events[0].seasonHands!;
    expect(hand.map((h) => h.userId).sort()).toEqual(["u1", "u2"]);
    const winner = table.showdownResults![0].winnerIds[0];
    for (const h of hand) {
      const p = table.getOrderedPlayers().find((x) => x.userId === h.userId)!;
      expect(h.delta).toBe(p.chips - 1000);
      expect(h.won).toBe(p.playerId === winner);
    }

    table.concludeMatch("host_ended");
    const first = table.takeSeasonResults();
    expect(first.map((r) => [r.userId, r.newMatch, r.newTitle])).toEqual(
      expect.arrayContaining([
        ["u1", true, false],
        ["u2", true, false],
      ]),
    );
    // Settled again after another hand: the match is not counted twice.
    table.startHand();
    while (table.street !== "showdown") {
      table.act(table.playersBySeat.get(table.activeSeat!)!.playerId, "fold");
    }
    table.concludeMatch("host_ended");
    expect(table.takeSeasonResults().every((r) => !r.newMatch)).toBe(true);
  });

  it("leave out hands with only one person against bots", () => {
    const events: HandFinishedEvent[] = [];
    const table = new PokerTable("SE02", { maxPlayers: 2, startingChips: 1000, smallBlind: 5, bigBlind: 10 }, {
      onHandFinished: (e) => events.push(e),
    });
    table.addPlayer("p1", "老王", 0, true).userId = "u1";
    table.addPlayer("bot", "BOT-1", 1, false, true);
    table.startHand();
    table.act(table.playersBySeat.get(table.activeSeat!)!.playerId, "fold");
    expect(events[0].seasonHands).toBeUndefined();
    table.concludeMatch("host_ended");
    expect(table.takeSeasonResults()).toEqual([]);
  });
});
