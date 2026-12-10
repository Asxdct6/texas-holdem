import { describe, expect, it } from "vitest";
import type { AvailableActions, Card } from "@holdem/shared";
import { decideBotAction, getBotPersonality } from "../BotPlayer.js";

const CHECK_OR_BET_AVAIL: AvailableActions = {
  canFold: true,
  canCheck: true,
  canCall: false,
  callAmount: 0,
  canBet: true,
  canRaise: false,
  minBetOrRaiseTo: 10,
  maxBetOrRaiseTo: 1000,
  isAllInCall: false,
};

const CALL_OR_RAISE_AVAIL: AvailableActions = {
  canFold: true,
  canCheck: false,
  canCall: true,
  callAmount: 40,
  canBet: false,
  canRaise: true,
  minBetOrRaiseTo: 80,
  maxBetOrRaiseTo: 1000,
  isAllInCall: false,
};

describe("BotPlayer personalities", () => {
  it("maps Bot nicknames to the expected personality profiles", () => {
    expect(getBotPersonality("BOT-汰渍")).toBe("big_bet");
    expect(getBotPersonality("BOT-村叔")).toBe("bluffer");
    expect(getBotPersonality("BOT-猫入")).toBe("allin");
    expect(getBotPersonality("BOT-泊位")).toBe("rookie");
    expect(getBotPersonality("BOT-牢字")).toBe("tight_aggro");
    expect(getBotPersonality("BOT-梅叔")).toBe("balanced");
    expect(getBotPersonality("BOT-绷绷")).toBe("trapper");
    expect(getBotPersonality("BOT-牢咔")).toBe("loose_aggro");
  });

  it("exhibits distinct tendencies across big_bet, bluffer, allin, balanced, and rookie", () => {
    const N = 250;
    const airHole: Card[] = ["7c", "2d"];
    const strongHole: Card[] = ["As", "Ad"];
    const board: Card[] = ["Ah", "Ks", "9d"];

    // 1. 村叔 (bluffer) bluffs with air way more often than 牢字 (balanced)
    let blufferBets = 0;
    let balancedAirBets = 0;
    for (let i = 0; i < N; i++) {
      if (
        decideBotAction({
          nickname: "BOT-村叔",
          holeCards: airHole,
          communityCards: board,
          avail: CHECK_OR_BET_AVAIL,
          totalPot: 100,
          bigBlind: 10,
          chips: 1000,
        }).type === "bet"
      ) {
        blufferBets++;
      }
      if (
        decideBotAction({
          nickname: "BOT-牢字",
          holeCards: airHole,
          communityCards: board,
          avail: CHECK_OR_BET_AVAIL,
          totalPot: 100,
          bigBlind: 10,
          chips: 1000,
        }).type === "bet"
      ) {
        balancedAirBets++;
      }
    }
    expect(blufferBets).toBeGreaterThan(balancedAirBets * 2);

    // 2. 猫入 (allin) shoves All-in far more often than 梅叔 (balanced)
    let maoruAllins = 0;
    let meishuAllins = 0;
    for (let i = 0; i < N; i++) {
      const d1 = decideBotAction({
        nickname: "BOT-猫入",
        holeCards: strongHole,
        communityCards: board,
        avail: CALL_OR_RAISE_AVAIL,
        totalPot: 120,
        bigBlind: 10,
        chips: 1000,
      });
      if ((d1.type === "raise" || d1.type === "bet") && d1.amount === 1000) {
        maoruAllins++;
      }
      const d2 = decideBotAction({
        nickname: "BOT-梅叔",
        holeCards: strongHole,
        communityCards: board,
        avail: CALL_OR_RAISE_AVAIL,
        totalPot: 120,
        bigBlind: 10,
        chips: 1000,
      });
      if ((d2.type === "raise" || d2.type === "bet") && d2.amount === 1000) {
        meishuAllins++;
      }
    }
    expect(maoruAllins).toBeGreaterThan(meishuAllins * 3);

    // 3. 汰渍 (big_bet) averages larger bet sizing than 泊位 (rookie)
    const avgBet = (name: string) => {
      let sum = 0;
      let cnt = 0;
      for (let i = 0; i < N; i++) {
        const d = decideBotAction({
          nickname: name,
          holeCards: strongHole,
          communityCards: board,
          avail: CHECK_OR_BET_AVAIL,
          totalPot: 200,
          bigBlind: 10,
          chips: 1000,
        });
        if (d.type === "bet" && d.amount !== undefined) {
          expect(d.amount).toBeGreaterThanOrEqual(CHECK_OR_BET_AVAIL.minBetOrRaiseTo);
          expect(d.amount).toBeLessThanOrEqual(CHECK_OR_BET_AVAIL.maxBetOrRaiseTo);
          sum += d.amount;
          cnt++;
        }
      }
      return cnt > 0 ? sum / cnt : 0;
    };
    expect(avgBet("BOT-汰渍")).toBeGreaterThan(avgBet("BOT-泊位") * 2);
  });

  it("never shoves a weak hand, even 猫入", () => {
    for (let i = 0; i < 400; i++) {
      for (const avail of [CHECK_OR_BET_AVAIL, CALL_OR_RAISE_AVAIL]) {
        const d = decideBotAction({
          nickname: "BOT-猫入",
          holeCards: ["7c", "2d"],
          communityCards: ["Ah", "Ks", "9d"],
          avail,
          totalPot: 120,
          bigBlind: 10,
          chips: 1000,
        });
        expect(d.amount ?? 0).toBeLessThan(1000);
      }
    }
  });

  it("stops re-raising after four raises on a street", () => {
    for (let i = 0; i < 200; i++) {
      const d = decideBotAction({
        nickname: "BOT-猫入",
        holeCards: ["As", "Ad"],
        communityCards: ["Ah", "Ks", "9d"],
        avail: CALL_OR_RAISE_AVAIL,
        totalPot: 600,
        bigBlind: 10,
        chips: 1000,
        raisesThisStreet: 4,
      });
      expect(d.type).toBe("call");
    }
  });

  it("does not count the board's own two pair as a hand", () => {
    const facingBigBet: AvailableActions = { ...CALL_OR_RAISE_AVAIL, callAmount: 400, canRaise: false };
    for (let i = 0; i < 200; i++) {
      const d = decideBotAction({
        nickname: "BOT-梅叔",
        holeCards: ["7c", "3h"],
        communityCards: ["Ah", "Ad", "Kc", "Ks", "2d"],
        avail: facingBigBet,
        totalPot: 600,
        bigBlind: 10,
        chips: 1000,
      });
      expect(d.type).toBe("fold");
    }
  });

  it("folds junk before the flop instead of limping", () => {
    let calls = 0;
    for (let i = 0; i < 400; i++) {
      const d = decideBotAction({
        nickname: "BOT-梅叔",
        holeCards: ["8c", "3d"],
        communityCards: [],
        avail: { ...CALL_OR_RAISE_AVAIL, callAmount: 10, canRaise: false },
        totalPot: 15,
        bigBlind: 10,
        chips: 1000,
        raisesThisStreet: 0,
      });
      if (d.type !== "fold") calls++;
    }
    expect(calls).toBe(0);
  });

  it("differentiates the four balanced-tier bots (牢字, 梅叔, 绷绷, 牢咔)", () => {
    const N = 300;
    const borderlineHole: Card[] = ["Kh", "9d"];
    const strongHole: Card[] = ["As", "Ad"];
    const board: Card[] = ["Ah", "Ks", "9d"];

    let tightFolds = 0;
    let lagFolds = 0;
    let trapperChecks = 0;
    let tightChecks = 0;
    for (let i = 0; i < N; i++) {
      if (
        decideBotAction({
          nickname: "BOT-牢字",
          holeCards: borderlineHole,
          communityCards: [],
          avail: { ...CALL_OR_RAISE_AVAIL, callAmount: 10, canRaise: false },
          totalPot: 25,
          bigBlind: 10,
          chips: 1000,
          raisesThisStreet: 0,
        }).type === "fold"
      ) {
        tightFolds++;
      }
      if (
        decideBotAction({
          nickname: "BOT-牢咔",
          holeCards: borderlineHole,
          communityCards: [],
          avail: { ...CALL_OR_RAISE_AVAIL, callAmount: 10, canRaise: false },
          totalPot: 25,
          bigBlind: 10,
          chips: 1000,
          raisesThisStreet: 0,
        }).type === "fold"
      ) {
        lagFolds++;
      }
      if (
        decideBotAction({
          nickname: "BOT-绷绷",
          holeCards: strongHole,
          communityCards: board,
          avail: CHECK_OR_BET_AVAIL,
          totalPot: 100,
          bigBlind: 10,
          chips: 1000,
        }).type === "check"
      ) {
        trapperChecks++;
      }
      if (
        decideBotAction({
          nickname: "BOT-牢字",
          holeCards: strongHole,
          communityCards: board,
          avail: CHECK_OR_BET_AVAIL,
          totalPot: 100,
          bigBlind: 10,
          chips: 1000,
        }).type === "check"
      ) {
        tightChecks++;
      }
    }
    expect(tightFolds).toBeGreaterThan(lagFolds * 3);
    expect(trapperChecks).toBeGreaterThan(tightChecks * 3);
  });
});
