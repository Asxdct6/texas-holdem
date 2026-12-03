import { describe, expect, it } from "vitest";
import { PokerTable } from "../PokerTable.js";

/** Small deterministic PRNG, so a failing trial can be replayed. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One step of play: the player to act picks a random legal action, or the runout advances. */
function step(t: PokerTable, r: () => number): boolean {
  if (t.street === "showdown" || t.street === "waiting") return false;
  if (t.activeSeat === null) {
    t.advanceRunoutStreet();
    return true;
  }
  const p = t.playersBySeat.get(t.activeSeat)!;
  const a = t.getAvailableActions(p.playerId)!;
  const x = r();
  if (x < 0.15 && a.canFold) t.act(p.playerId, "fold");
  else if (x < 0.3 && (a.canBet || a.canRaise)) {
    const span = a.maxBetOrRaiseTo - a.minBetOrRaiseTo;
    t.act(p.playerId, a.canBet ? "bet" : "raise", a.minBetOrRaiseTo + Math.floor(r() * r() * span));
  } else if (a.canCheck) t.act(p.playerId, "check");
  else t.act(p.playerId, "call");
  return true;
}

/** What two tables must agree on (logs carry wall-clock timestamps, so they are left out). */
function essence(t: PokerTable) {
  return {
    street: t.street,
    handNumber: t.handNumber,
    activeSeat: t.activeSeat,
    turnSeq: t.turnSeq,
    board: t.communityCards,
    pots: t.pots,
    results: t.showdownResults,
    players: t.getOrderedPlayers().map((p) => ({ ...p })),
  };
}

describe("table snapshot", () => {
  it("restores any moment of a hand exactly, and play goes on the same", () => {
    for (let trial = 0; trial < 300; trial++) {
      const r = rng(trial + 1);
      const t = new PokerTable(
        "SNAP",
        { maxPlayers: 6, startingChips: 1000, smallBlind: 5, bigBlind: 10 },
        { stepByStepRunout: true },
      );
      const n = 2 + Math.floor(r() * 5);
      for (let i = 0; i < n; i++) t.addPlayer(`p${i}`, `P${i}`, i, i === 0);
      t.startHand();
      const stopAt = Math.floor(r() * 12);
      for (let i = 0; i < stopAt && step(t, r); i++);

      // Through JSON, like the file on disk.
      const copy = PokerTable.fromSnapshot(JSON.parse(JSON.stringify(t.toSnapshot())), {
        stepByStepRunout: true,
      });
      for (const p of t.getOrderedPlayers()) {
        expect(copy.toPlayerView(p.playerId)).toEqual(t.toPlayerView(p.playerId));
      }

      // Same decisions on both tables from here on: same outcome, chips conserved.
      const seed = trial * 7919 + 3;
      const ra = rng(seed);
      const rb = rng(seed);
      while (step(t, ra)) step(copy, rb);
      expect(essence(copy)).toEqual(essence(t));
      const total = copy.getOrderedPlayers().reduce((sum, p) => sum + p.chips, 0);
      expect(total).toBe(n * 1000);
    }
  });

  it("a restored table deals the next hand normally", () => {
    const t = new PokerTable("SNAP", { maxPlayers: 4 }, { stepByStepRunout: true });
    t.addPlayer("a", "A", 0, true);
    t.addPlayer("b", "B", 1, false);
    t.startHand();
    t.act(t.playersBySeat.get(t.activeSeat!)!.playerId, "fold");
    const copy = PokerTable.fromSnapshot(JSON.parse(JSON.stringify(t.toSnapshot())));
    expect(copy.street).toBe("showdown");
    copy.startHand();
    expect(copy.handNumber).toBe(2);
    expect(copy.street).toBe("preflop");
    for (const p of copy.getOrderedPlayers()) expect(p.holeCards).toHaveLength(2);
  });

  it("fills in config fields the snapshot predates", () => {
    const t = new PokerTable("SNAP", { maxPlayers: 4, allowRebuy: false });
    const snap = JSON.parse(JSON.stringify(t.toSnapshot()));
    delete snap.config.actionTimeoutSec;
    const copy = PokerTable.fromSnapshot(snap);
    expect(copy.config.allowRebuy).toBe(false);
    expect(copy.config.actionTimeoutSec).toBe(30);
  });

  it("refuses something that is not a table snapshot", () => {
    expect(() => PokerTable.fromSnapshot({} as never)).toThrow();
  });
});
