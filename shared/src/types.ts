import type { PlayerColor } from "./social.js";

export type Suit = "s" | "h" | "d" | "c";
export type Rank =
  | "2"
  | "3"
  | "4"
  | "5"
  | "6"
  | "7"
  | "8"
  | "9"
  | "T"
  | "J"
  | "Q"
  | "K"
  | "A";

export type Card = `${Rank}${Suit}`;

export type Street =
  | "waiting"
  | "preflop"
  | "flop"
  | "turn"
  | "river"
  | "showdown";

export type PlayerStatus =
  | "sitting"
  | "playing"
  | "folded"
  | "allin"
  | "sitting_out";

export type ActionType = "fold" | "check" | "call" | "bet" | "raise";

export type LlmProvider = "claude" | "openai" | "deepseek";

export interface LlmProviderStatus {
  provider: LlmProvider;
  label: string;
  defaultModel: string;
  defaultBaseUrl: string;
  configured: boolean;
  hasEnvKey: boolean;
  hasOverrideKey: boolean;
  activeModel: string;
  activeBaseUrl: string;
}

export interface LlmConfigInput {
  provider: LlmProvider;
  /** Omit or undefined to keep existing key; empty string "" clears runtime override key. */
  apiKey?: string;
  model?: string;
  baseUrl?: string;
}

export interface AddLlmAgentsPayload {
  providers: LlmProvider[];
  configs?: LlmConfigInput[];
}

export interface LlmStatusAck {
  ok: boolean;
  error?: string;
  providers?: LlmProviderStatus[];
}

export interface RoomConfig {
  maxPlayers: number; // 2..9
  startingChips: number;
  smallBlind: number;
  bigBlind: number;
  enableBlindEscalation: boolean;
  blindEscalationHands: number; // escalate every N hands
  allowRebuy: boolean;
  actionTimeoutSec: number; // 0 = disabled
  hasPassword: boolean;
  /**
   * Show each player their own current hand ("一对 K · 同花听牌") from the flop. Off by
   * default: half the fun at a friends' table is someone misreading their hand. The host
   * switches it, between hands.
   */
  showHandHints: boolean;
  /**
   * How many players have to be out (chips gone, not bought back in) before the match ends
   * and is settled. 1 (default): the first bust ends it. 0: play on until one player is left.
   * Whatever the number, a match always ends when only one player has chips.
   */
  endAfterBusts: number;
}

export interface CreateRoomPayload {
  nickname: string;
  password?: string;
  config?: Partial<Omit<RoomConfig, "hasPassword">>;
}

export interface JoinRoomPayload {
  roomCode: string;
  nickname: string;
  password?: string;
  seatIndex?: number;
}

export interface ReconnectPayload {
  roomCode: string;
  sessionToken: string;
}

/**
 * room:leave. Empty from a page sitting at the table. A leave that could not get through at the
 * time (offline, or no answer) is sent again later with the seat's room and token.
 */
export interface LeavePayload {
  roomCode?: string;
  sessionToken?: string;
}

/** room:resumed: a page that signed in again was put back on its account's empty seat. */
export interface ResumedEvent {
  roomCode: string;
  playerId: string;
  sessionToken: string;
  nickname: string;
}

export interface PlayerActionPayload {
  type: ActionType;
  amount?: number; // total street bet target for bet/raise
  /**
   * The `turnSeq` of the state the client was looking at when it chose this action.
   * The server rejects the action with code "STALE" if the table has moved on since,
   * so a late or duplicated click can never land on a later decision.
   */
  turnSeq?: number;
}

/**
 * Pre-selected actions ("预选操作") the server executes the moment the turn reaches you,
 * saving a full network round trip on every turn.
 * - check_fold: check if possible, otherwise fold
 * - check: check only; cancelled if someone bets
 * - call: call exactly `amount`; cancelled if the amount to call changes
 * - call_any: call any amount (or check if nothing to call)
 */
export type PreActionKind = "check_fold" | "check" | "call" | "call_any";

export interface PreAction {
  kind: PreActionKind;
  amount?: number;
}

export interface PreActionPayload {
  /** null clears the pre-action */
  preAction: PreAction | null;
}

export interface StartGamePayload {
  /**
   * The hand number the client saw when the host clicked start. If the server has already
   * started a later hand (e.g. the auto-next-hand timer won the race) the request is a no-op.
   */
  afterHand?: number;
}

export interface TogglePausePayload {
  /** Desired paused state. Idempotent, unlike a blind toggle. */
  paused?: boolean;
}

export interface SetAwayPayload {
  /** Desired away ("暂离") state. When true: check/fold current hand, skip next hands until returned. */
  away?: boolean;
}

export interface RevealHandPayload {
  /** Whether to show hole cards once the hand reaches showdown. */
  reveal?: boolean;
}

export interface PingAck {
  /** Server wall-clock time (ms) when the ping was handled; used for clock-offset estimation. */
  t: number;
  /** Longest hold-up of the server's event loop in the last 10-20 s (ms): the server's own share. */
  lag?: number;
}

export interface RebuyPayload {
  amount?: number; // defaults to startingChips
}

export interface UpdateConfigPayload {
  config: Partial<Omit<RoomConfig, "hasPassword">> & { password?: string | null };
}

export interface AvailableActions {
  canFold: boolean;
  canCheck: boolean;
  canCall: boolean;
  callAmount: number; // additional chips needed to call
  canBet: boolean;
  canRaise: boolean;
  minBetOrRaiseTo: number; // total street bet target
  maxBetOrRaiseTo: number; // player's currentBet + player's remaining chips (All-in target)
  isAllInCall: boolean;
}

export interface PublicPlayerView {
  playerId: string;
  nickname: string;
  seatIndex: number;
  chips: number;
  currentBet: number;
  totalBetInHand: number;
  status: PlayerStatus;
  connected: boolean;
  isHost: boolean;
  isBot?: boolean;
  /** Set when this automated seat is driven by an external LLM API instead of BotPlayer. */
  llmProvider?: LlmProvider;
  hasCards: boolean;
  holeCards?: Card[]; // strictly filtered: only self, or showdown revealed players
  lastAction?: string;
  handName?: string;
  /** At showdown: the five cards forming this player's best hand (subset of hole + board). */
  bestCards?: Card[];
  totalBuyIn: number;
  /** Left the room during a hand; seat is freed when the hand ends. */
  leaving?: boolean;
  /** Temporarily sitting out ("暂离游戏"): auto check/fold current hand and skipped on subsequent hands until returning. */
  away?: boolean;
  /** Manually revealed (at showdown) or queued to show once hand finishes (to self only). */
  showCards?: boolean;
  /** Came in through a shared entrance and picked this nickname (not a personal account). */
  guest?: boolean;
  /** The account's avatar and colour (personal accounts only; see social.ts). */
  avatar?: string;
  color?: PlayerColor;
}

export interface PotView {
  amount: number;
  eligiblePlayerIds: string[];
}

export interface ShowdownWinnerView {
  potIndex: number;
  potAmount: number;
  winnerIds: string[];
  winningHandName?: string;
  payouts: Record<string, number>;
}

export interface ActionLogEntry {
  id: string;
  timestamp: number;
  handNumber: number;
  text: string;
  kind: "system" | "action" | "street" | "win";
}

export interface MatchPlayerStat {
  rank: number;
  playerId: string;
  nickname: string;
  isBot?: boolean;
  finalChips: number;
  totalBuyIn: number;
  netProfit: number;
  handsPlayed: number;
  handsWon: number;
  isChampion: boolean;
}

/** One "本场之最" award: who stood out in the match, and how. */
export interface MatchHighlight {
  key: "biggest_pot" | "steals" | "suckout" | "best_hand" | "streak" | "aggressor" | "worst_hand";
  playerId: string;
  nickname: string;
  /** e.g. "第 12 局赢下 2,400" */
  detail: string;
}

export interface MatchSettlement {
  reason: "last_survivor" | "player_busted" | "host_ended";
  endedAt: number;
  handCount: number;
  celebrate: boolean;
  championPlayerId?: string;
  championName?: string;
  standings: MatchPlayerStat[];
  highlights?: MatchHighlight[];
}

export interface RoomStateView {
  roomCode: string;
  config: RoomConfig;
  phase: "lobby" | "playing" | "paused";
  street: Street;
  handNumber: number;
  blindLevel: number;
  currentSmallBlind: number;
  currentBigBlind: number;
  dealerSeat: number | null;
  sbSeat: number | null;
  bbSeat: number | null;
  activeSeat: number | null;
  /** Server wall-clock deadline (ms). Compare against the synced server clock, not Date.now(). */
  turnDeadline: number | null;
  /** Increments every time the decision point changes (any action, new street, new hand). */
  turnSeq: number;
  communityCards: Card[];
  pots: PotView[];
  totalPot: number;
  currentHighestBet: number;
  minRaiseTo: number;
  players: PublicPlayerView[];
  showdownResults?: ShowdownWinnerView[];
  matchResult?: MatchSettlement;
  logs: ActionLogEntry[];
  myPlayerId: string;
  availableActions?: AvailableActions;
  /** The viewer's own pending pre-action, as the server holds it. */
  myPreAction?: PreAction;
  /**
   * The viewer's own hand in words while in a hand, from the flop: "一对 K · 同花听牌". Only
   * when the room has `showHandHints` on.
   */
  handHint?: string;
  /**
   * All-in with the hands face up and no betting left: each remaining player's chance (whole
   * percent, ties counted as shares) of winning from here, on the flop and the turn. Worked out
   * from what everyone at the table can see.
   */
  equity?: Record<string, number>;
}

export interface LedgerDelta {
  playerId: string;
  nickname: string;
  delta: number;
  chipsAfter: number;
}

export interface LedgerEntry {
  id: string;
  timestamp: number;
  type: "buyin" | "rebuy" | "hand_result";
  handNumber?: number;
  summary: string;
  deltas: LedgerDelta[];
}

export interface PlayerLedgerSummary {
  playerId: string;
  nickname: string;
  totalBuyIn: number;
  currentChips: number;
  netProfit: number;
  handsPlayed: number;
  handsWon: number;
}

export interface RoomLedgerView {
  roomCode: string;
  entries: LedgerEntry[];
  summary: PlayerLedgerSummary[];
}

export interface AuthSessionAck {
  ok: boolean;
  error?: string;
  roomCode?: string;
  playerId?: string;
  sessionToken?: string;
}

export type AckCode =
  /** The request was based on an outdated view of the table; the client should just wait for the next state. */
  | "STALE"
  /** The request was already satisfied (e.g. hand already started); nothing to do. */
  | "NOOP"
  /**
   * Never sent by the server: the client's own answer when the link dropped before the server's
   * did (the request may or may not have arrived).
   */
  | "OFFLINE";

export interface BasicAck {
  ok: boolean;
  error?: string;
  code?: AckCode;
}

export interface ReplayPlayerSnapshot {
  playerId: string;
  nickname: string;
  seatIndex: number;
  chips: number;
  currentBet: number;
  totalBetInHand: number;
  status: PlayerStatus;
  isHost: boolean;
  isBot?: boolean;
  llmProvider?: LlmProvider;
  holeCards?: Card[];
  lastAction?: string;
  handName?: string;
  bestCards?: Card[];
}

export interface ReplayFrame {
  street: Street;
  activeSeat: number | null;
  communityCards: Card[];
  pots: PotView[];
  totalPot: number;
  caption: string;
  players: ReplayPlayerSnapshot[];
  showdownResults?: ShowdownWinnerView[];
}

export interface HandDemo {
  id: string;
  version: 1;
  roomCode: string;
  handNumber: number;
  timestamp: number;
  maxPlayers: number;
  smallBlind: number;
  bigBlind: number;
  dealerSeat: number | null;
  sbSeat: number | null;
  bbSeat: number | null;
  summary: string;
  totalPot: number;
  frames: ReplayFrame[];
}

export interface HandDemoSummary {
  id: string;
  roomCode: string;
  handNumber: number;
  timestamp: number;
  maxPlayers: number;
  smallBlind: number;
  bigBlind: number;
  summary: string;
  totalPot: number;
  playerCount: number;
  frameCount: number;
}

export interface RoomListItem {
  roomCode: string;
  isDefault: boolean;
  playerCount: number;
  humanCount: number;
  botCount: number;
  maxPlayers: number;
  smallBlind: number;
  bigBlind: number;
  startingChips: number;
  hasPassword: boolean;
  phase: "lobby" | "playing" | "paused";
  handNumber: number;
  playerNames: string[];
}
