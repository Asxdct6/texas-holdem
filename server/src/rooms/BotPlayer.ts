import type { ActionType, AvailableActions, Card } from "@holdem/shared";
import { evaluateSevenCards } from "../engine/evaluator.js";

export type BotPersonality =
  | "big_bet" // 汰渍：下注偏大
  | "bluffer" // 村叔：倾向诈唬
  | "allin" // 猫入：好牌爱 All-in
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
  /** Probability that a bet/raise with a strong hand (SHOVE_MIN_STRENGTH) turns into an All-in. */
  allInChance: number;
  /** Pot-fraction range [normalFrac, strongFrac] when betting/raising. */
  betFrac: [number, number];
  /** Extra looseness when deciding whether to call (higher = calling station). */
  callLooseness: number;
  /** Probability to passive-call even with a strong hand (rookie slow-play). */
  passiveStrongCallChance: number;
  /** Minimum strength to put chips in voluntarily before the flop (lower = plays more hands). */
  preflopPlay: number;
}

const PROFILES: Record<BotPersonality, PersonalityProfile> = {
  // 汰渍：下注频率高且尺度偏大（0.7x ~ 1x 池）
  big_bet: {
    betThreshold: 0.45,
    bluffBetChance: 0.14,
    bluffRaiseChance: 0.1,
    raiseThreshold: 0.66,
    valueRaiseChance: 0.6,
    allInChance: 0.06,
    betFrac: [0.7, 1.0],
    callLooseness: 0.06,
    passiveStrongCallChance: 0,
    preflopPlay: 0.53,
  },
  // 村叔：高频开枪诈唬与反加偷池
  bluffer: {
    betThreshold: 0.48,
    bluffBetChance: 0.45,
    bluffRaiseChance: 0.25,
    raiseThreshold: 0.7,
    valueRaiseChance: 0.65,
    allInChance: 0.03,
    betFrac: [0.5, 0.75],
    callLooseness: 0.08,
    passiveStrongCallChance: 0,
    preflopPlay: 0.52,
  },
  // 猫入：牌好时最爱 All-in（但不拿烂牌推）
  allin: {
    betThreshold: 0.44,
    bluffBetChance: 0.18,
    bluffRaiseChance: 0.15,
    raiseThreshold: 0.62,
    valueRaiseChance: 0.65,
    allInChance: 0.35,
    betFrac: [0.6, 0.9],
    callLooseness: 0.22,
    passiveStrongCallChance: 0,
    preflopPlay: 0.5,
  },
  // 牢字、梅叔、绷绷（及牢咔）：标准平衡打法
  balanced: {
    betThreshold: 0.58,
    bluffBetChance: 0.1,
    bluffRaiseChance: 0.06,
    raiseThreshold: 0.75,
    valueRaiseChance: 0.58,
    allInChance: 0.02,
    betFrac: [0.45, 0.75],
    callLooseness: 0.02,
    passiveStrongCallChance: 0.05,
    preflopPlay: 0.56,
  },
  // 泊位：新手风格（爱跟注看牌、很少加注、下注偏小、偶尔无脑跟或被动过牌）
  rookie: {
    betThreshold: 0.72,
    bluffBetChance: 0.06,
    bluffRaiseChance: 0.02,
    raiseThreshold: 0.88,
    valueRaiseChance: 0.22,
    allInChance: 0,
    betFrac: [0.22, 0.38],
    callLooseness: 0.26,
    passiveStrongCallChance: 0.45,
    preflopPlay: 0.46,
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

/** The category the board alone makes (0=StraightFlush .. 8=HighCard), which everyone shares. */
function boardCategory(board: Card[]): number {
  if (board.length === 5) return evaluateSevenCards([], board).category;
  const counts = new Map<string, number>();
  for (const c of board) counts.set(c[0], (counts.get(c[0]) ?? 0) + 1);
  const sizes = [...counts.values()].sort((a, b) => b - a);
  if (sizes[0] === 4) return 1;
  if (sizes[0] === 3) return 5;
  if (sizes[0] === 2) return sizes[1] === 2 ? 6 : 7;
  return 8;
}

function postflopStrength(holeCards: Card[], communityCards: Card[]): number {
  const { category } = evaluateSevenCards(holeCards, communityCards);
  // The board's own pair or straight is everyone's: holding nothing more is holding nothing.
  if (category === boardCategory(communityCards)) return 0.22;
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

/** Only hands at least this strong are ever shoved: an All-in is never a bluff. */
const SHOVE_MIN_STRENGTH = 0.72;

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
  /** Bets and raises already made on this street (not counting blinds). */
  raisesThisStreet?: number;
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
  const raises = params.raisesThisStreet ?? (avail.callAmount > 0 ? 1 : 0);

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
    // Every raise already made this street raises the bar for another, and after four it is
    // call or fold: otherwise two bots re-raise each other up to All-in.
    const raiseBar = profile.raiseThreshold + 0.1 * Math.max(0, raises - 1);
    const mayRaise = avail.canRaise && raises < 4;
    const canValueRaise =
      mayRaise && strength >= raiseBar && Math.random() < profile.valueRaiseChance;
    // A bluff raise is a steal (the first raise before the flop) or a raise of a single bet after
    // it, never a re-raise.
    const canBluffRaise =
      mayRaise &&
      raises < (communityCards.length < 3 ? 1 : 2) &&
      strength < raiseBar &&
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

    // Before the flop a hand not worth playing is folded, whatever the price: when every bot
    // limps every hand, seven-way pots grow until any bet is an All-in.
    if (communityCards.length < 3 && strength < profile.preflopPlay) {
      return { type: "fold" };
    }

    // Rookie sometimes calls almost anything if not facing an all-in shove
    if (
      personality === "rookie" &&
      avail.callAmount <= chips * 0.2 &&
      Math.random() < 0.45
    ) {
      return { type: "call" };
    }

    // Anything more than a small bet needs a hand, and calling off much of the stack a good one,
    // however good the price. Loose personalities (猫入, 泊位) need less.
    const commit = Math.min(1, avail.callAmount / Math.max(1, chips));
    const callThreshold = Math.max(
      0.08,
      Math.min(0.82, potOdds + 0.15 + commit * 0.25) - profile.callLooseness,
    );
    if (strength < callThreshold && avail.callAmount > bigBlind * 2) {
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
  if (strength >= SHOVE_MIN_STRENGTH && Math.random() < profile.allInChance) {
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
  if (strength >= SHOVE_MIN_STRENGTH && Math.random() < profile.allInChance) {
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
