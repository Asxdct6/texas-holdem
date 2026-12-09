/**
 * The social side of the table: avatars and personal colours (accounts), quick emotes, the season
 * leaderboard. The lists are fixed and shared, so the server only ever passes short ids around and
 * checks them against these.
 */

/** Avatars a personal account can pick (one emoji each). */
export const AVATARS = [
  "🤡", "🦊", "🐼", "🐯", "🦁", "🐸", "🐵", "🐧",
  "🦉", "🐙", "🦄", "🐲", "🐶", "🐱", "🐻", "🐰",
  "👻", "🤖", "👽", "😎", "🤠", "🥷", "🧙", "🧛",
] as const;

/**
 * Personal colours. The table's felt takes the colour of whoever has the most chips, in a muted
 * shade of it; "emerald" is the classic green felt, and what players without a colour count as.
 */
export const PLAYER_COLORS = [
  "emerald",
  "teal",
  "sky",
  "blue",
  "indigo",
  "violet",
  "rose",
  "crimson",
  "amber",
  "slate",
] as const;
export type PlayerColor = (typeof PLAYER_COLORS)[number];

export interface PlayerProfile {
  avatar?: string;
  color?: PlayerColor;
}

export function isAvatar(v: unknown): v is string {
  return typeof v === "string" && (AVATARS as readonly string[]).includes(v);
}

export function isPlayerColor(v: unknown): v is PlayerColor {
  return typeof v === "string" && (PLAYER_COLORS as readonly string[]).includes(v);
}

/**
 * Quick emotes. "emoji" and "phrase" pop up over the sender's seat; "throw" flies from the sender
 * to another player's seat.
 */
export const EMOTES = {
  // emoji
  laugh: { kind: "emoji", text: "😂" },
  cool: { kind: "emoji", text: "😎" },
  think: { kind: "emoji", text: "🤔" },
  cry: { kind: "emoji", text: "😭" },
  angry: { kind: "emoji", text: "😡" },
  shock: { kind: "emoji", text: "😱" },
  sleep: { kind: "emoji", text: "😴" },
  clown: { kind: "emoji", text: "🤡" },
  niu: { kind: "emoji", text: "🐮" },
  // phrases
  hurry: { kind: "phrase", text: "快点吧，等到花儿都谢了" },
  bluff: { kind: "phrase", text: "我不信，你在诈唬" },
  nice: { kind: "phrase", text: "好牌！" },
  lucky: { kind: "phrase", text: "运气真好" },
  allin: { kind: "phrase", text: "敢不敢 All-in？" },
  gg: { kind: "phrase", text: "GG，再来一把" },
  // thrown at someone
  tomato: { kind: "throw", text: "🍅" },
  egg: { kind: "throw", text: "🥚" },
  rose: { kind: "throw", text: "🌹" },
  beer: { kind: "throw", text: "🍺" },
  like: { kind: "throw", text: "👍" },
  bomb: { kind: "throw", text: "💣" },
} as const satisfies Record<string, { kind: "emoji" | "phrase" | "throw"; text: string }>;
export type EmoteId = keyof typeof EMOTES;

export function isEmoteId(v: unknown): v is EmoteId {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(EMOTES, v);
}

/** Client → server ("room:emote"). `to` (a playerId) is required for a "throw" and ignored otherwise. */
export interface EmotePayload {
  id: EmoteId;
  to?: string;
}

/** Server → everyone in the room ("room:emote"). Not part of the table state: nothing is kept. */
export interface EmoteEvent {
  id: EmoteId;
  from: string;
  to?: string;
}

// --- season leaderboard --------------------------------------------------------------------------

export interface SeasonPlayerView {
  userId: string;
  name: string;
  avatar?: string;
  color?: PlayerColor;
  /** Matches played (with at least one hand dealt to them). */
  matches: number;
  /** Matches won outright (everyone else busted). */
  titles: number;
  /** Chips won minus chips bought in, over the season. */
  net: number;
  hands: number;
  handsWon: number;
  /** Best result of a single match. */
  bestMatch: number;
  lastPlayedAt: number;
}

export interface SeasonView {
  id: number;
  name: string;
  startedAt: number;
  endedAt?: number;
  /** Ranked: net chips, then titles, then matches. */
  players: SeasonPlayerView[];
}

export interface SeasonOverview {
  current: SeasonView;
  /** Earlier seasons, newest first. */
  past: SeasonView[];
}
