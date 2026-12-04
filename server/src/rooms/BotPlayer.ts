import type { ActionType, AvailableActions, Card } from "@holdem/shared";
import { evaluateSevenCards } from "../engine/evaluator.js";

export type BotPersonality =
  | "big_bet" // 汰渍：倾向下大注
  | "bluffer" // 村叔：倾向诈唬
  | "allin" // 猫入：倾向 All-in
  | "balanced" // 牢字、梅叔、绷绷、牢咔：平衡打法
  | "rookie"; // 泊位：表现新手

interface PersonalityProfile {
  /** Bonus strength threshold shift when deciding to value bet (lower = bets wider). */
  betThreshold: number;
  /** Probability to bluff-bet with a weak hand when checked to. */
  bluffBetChance: number;
  /** Probability to bluff-raise when facing a bet with a weak/medium hand. */
  bluffRaiseChance: number;
  /** Minimum strength to consider a value raise. */
  raiseThreshold: number;
  /** Probability to raise (vs call) when strength >= raiseThreshold. */
  valueRaiseChance: number;
  /** Probability that a bet/raise turns into an All-in shove. */
  allInChance: number;
  /** Pot-fraction range [normalFrac, strongFrac] when betting/raising. */
  betFrac: [number, number];
  /** Extra looseness when deciding whether to call (higher = calling station). */
  callLooseness: number;
  /** Probability to passive-call even with a strong hand (rookie slow-play). */
  passiveStrongCallChance: number;
}

const PROFILES: Record<BotPersonality, PersonalityProfile> = {
  // 汰渍：爱打大底池，下注/加注频率高且尺度偏大（0.9x ~ 1.5x 池）
  big_bet: {
    betThreshold: 0.45,
    bluffBetChance: 0.14,
    bluffRaiseChance: 0.1,
    raiseThreshold: 0.66,
    valueRaiseChance: 0.72,
    allInChance: 0.15,
    betFrac: [0.9, 1.5],
    callLooseness: 0.06,
    passiveStrongCallChance: 0,
  },
  // 村叔：高频开枪诈唬与反加偷池
  bluffer: {
    betThreshold: 0.48,
    bluffBetChance: 0.45,
    bluffRaiseChance: 0.34,
    raiseThreshold: 0.7,
    valueRaiseChance: 0.65,
    allInChance: 0.1,
    betFrac: [0.55, 0.95],
    callLooseness: 0.08,
    passiveStrongCallChance: 0,
  },
  // 猫入：一言不合就 All-in
  allin: {
    betThreshold: 0.44,
    bluffBetChance: 0.24,
    bluffRaiseChance: 0.25,
    raiseThreshold: 0.54,
    valueRaiseChance: 0.82,
    allInChance: 0.78,
    betFrac: [0.85, 1.3],
    callLooseness: 0.22,
    passiveStrongCallChance: 0,
  },
  // 牢字、梅叔、绷绷（及牢咔）：标准平衡打法
  balanced: {
    betThreshold: 0.58,
    bluffBetChance: 0.1,
    bluffRaiseChance: 0.06,
    raiseThreshold: 0.75,
    valueRaiseChance: 0.58,
    allInChance: 0.04,
    betFrac: [0.45, 0.75],
    callLooseness: 0.02,
    passiveStrongCallChance: 0.05,
  },
  // 泊位：新手风格（爱跟注看牌、很少加注、下注偏小、偶尔无脑跟或被动过牌）
  rookie: {
    betThreshold: 0.72,
    bluffBetChance: 0.06,
    bluffRaiseChance: 0.02,
    raiseThreshold: 0.88,
    valueRaiseChance: 0.22,
    allInChance: 0.02,
    betFrac: [0.22, 0.38],
    callLooseness: 0.26,
    passiveStrongCallChance: 0.45,
  },
};

const NAME_TO_PERSONALITY: Array<[string, BotPersonality]> = [
  ["汰渍", "big_bet"],
  ["村叔", "bluffer"],
  ["猫入", "allin"],
  ["泊位", "rookie"],
  ["牢字", "balanced"],
  ["梅叔", "balanced"],
  ["绷绷", "balanced"],
  ["牢咔", "balanced"],
];

export function getBotPersonality(nickname?: string): BotPersonality {
  if (!nickname) return "balanced";
  for (const [key, personality] of NAME_TO_PERSONALITY) {
    if (nickname.includes(key)) return personality;
  }
  return "balanced";
}

const RANK_VAL: Record<string, number> = {
  "2": 2,
  "3": 3,
  "4": 4,
  "5": 5,
  "6": 6,
  "7": 7,
  "8": 8,
  "9": 9,
  T: 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
};

function preflopStrength(cards: Card[]): number {
  if (cards.length < 2) return 0.3;
  const r1 = RANK_VAL[cards[0][0]] ?? 2;
  const r2 = RANK_VAL[cards[1][0]] ?? 2;
  const high = Math.max(r1, r2);
  const low = Math.min(r1, r2);
  const suited = cards[0][1] === cards[1][1];
  const pair = r1 === r2;
  const gap = high - low;

  if (pair) {
    // 22 -> 0.58, AA -> 0.98
    return 0.55 + ((high - 2) / 12) * 0.43;
  }

  let score = 0.15 + ((high - 2) / 12) * 0.35 + ((low - 2) / 12) * 0.2;
  if (suited) score += 0.08;
  if (gap <= 2) score += 0.05;
  if (high === 14 && low >= 10) score += 0.14;
  return Math.min(0.92, score);
}

function postflopStrength(holeCards: Card[], communityCards: Card[]): number {
  const { category } = evaluateSevenCards(holeCards, communityCards);
  // category: 0=StraightFlush .. 8=HighCard
  switch (category) {
    case 0:
    case 1:
      return 0.99;
    case 2:
      return 0.94; // Full House
    case 3:
      return 0.88; // Flush
    case 4:
      return 0.82; // Straight
    case 5:
      return 0.74; // Three of a Kind
    case 6:
      return 0.62; // Two Pair
    case 7:
      return 0.44; // One Pair
    default:
      return 0.22; // High Card
  }
}

export interface BotDecision {
  type: ActionType;
  amount?: number;
}

/**
 * Lightweight heuristic Texas Hold'em bot with distinct player personalities.
 */
export function decideBotAction(params: {
  nickname?: string;
  personality?: BotPersonality;
  holeCards: Card[];
  communityCards: Card[];
  avail: AvailableActions;
  totalPot: number;
  bigBlind: number;
  chips: number;
}): BotDecision {
  const {
    nickname,
    personality: forcedPersonality,
    holeCards,
    communityCards,
    avail,
    totalPot,
    bigBlind,
    chips,
  } = params;

  const personality = forcedPersonality ?? getBotPersonality(nickname);
  const profile = PROFILES[personality];

  const baseStrength =
    communityCards.length >= 3
      ? postflopStrength(holeCards, communityCards)
      : preflopStrength(holeCards);

  // Add slight personality jitter so bots don't play robotically
  const jitter = (Math.random() - 0.5) * 0.14;
  const strength = Math.max(0.05, Math.min(0.99, baseStrength + jitter));

  const potAfterCall = Math.max(bigBlind, totalPot + avail.callAmount);
  const potOdds = avail.callAmount > 0 ? avail.callAmount / potAfterCall : 0;

  // Facing a bet
  if (avail.canCall) {
    const canValueRaise =
      avail.canRaise &&
      strength >= profile.raiseThreshold &&
      Math.random() < profile.valueRaiseChance;
    const canBluffRaise =
      avail.canRaise &&
      strength < profile.raiseThreshold &&
      Math.random() < profile.bluffRaiseChance;

    if (canValueRaise || canBluffRaise) {
      return pickRaise(avail, totalPot, bigBlind, strength, profile);
    }

    // Cheap call (e.g. completing small blind / tiny bet)
    if (
      avail.callAmount <= bigBlind * 0.6 &&
      strength > 0.22 - profile.callLooseness * 0.5
    ) {
      return { type: "call" };
    }

    // Rookie sometimes calls almost anything if not facing an all-in shove
    if (
      personality === "rookie" &&
      avail.callAmount <= chips * 0.35 &&
      Math.random() < 0.45
    ) {
      return { type: "call" };
    }

    // All-in personality rarely folds medium+ hands
    const callThreshold = Math.max(
      0.08,
      Math.min(0.75, potOdds + 0.18 - profile.callLooseness),
    );
    if (strength < callThreshold && avail.callAmount > chips * 0.15) {
      return { type: "fold" };
    }
    if (strength < potOdds * (0.95 - profile.callLooseness)) {
      return { type: "fold" };
    }
    return { type: "call" };
  }

  // Can check (no bet to face)
  if (avail.canCheck) {
    if (avail.canBet) {
      const wantsValueBet =
        strength >= profile.betThreshold &&
        Math.random() >= profile.passiveStrongCallChance;
      const wantsBluffBet = Math.random() < profile.bluffBetChance;

      if (wantsValueBet || wantsBluffBet) {
        return pickBet(avail, totalPot, bigBlind, strength, profile);
      }
    }
    return { type: "check" };
  }

  return { type: "fold" };
}

function pickBet(
  avail: AvailableActions,
  totalPot: number,
  bigBlind: number,
  strength: number,
  profile: PersonalityProfile,
): BotDecision {
  if (Math.random() < profile.allInChance) {
    return { type: "bet", amount: avail.maxBetOrRaiseTo };
  }
  const [lowFrac, highFrac] = profile.betFrac;
  const frac = strength > 0.78 ? highFrac : lowFrac;
  const raw = Math.max(bigBlind, Math.round(Math.max(bigBlind, totalPot) * frac));
  const clamped = Math.max(
    avail.minBetOrRaiseTo,
    Math.min(avail.maxBetOrRaiseTo, raw),
  );
  return { type: "bet", amount: clamped };
}

function pickRaise(
  avail: AvailableActions,
  totalPot: number,
  bigBlind: number,
  strength: number,
  profile: PersonalityProfile,
): BotDecision {
  if (Math.random() < profile.allInChance) {
    return { type: "raise", amount: avail.maxBetOrRaiseTo };
  }
  const [lowFrac, highFrac] = profile.betFrac;
  const frac = strength > 0.82 ? highFrac : lowFrac;
  const raw =
    avail.minBetOrRaiseTo +
    Math.round(Math.max(bigBlind, totalPot) * Math.max(0.15, frac - 0.2));
  const clamped = Math.max(
    avail.minBetOrRaiseTo,
    Math.min(avail.maxBetOrRaiseTo, raw),
  );
  return { type: "raise", amount: clamped };
}
