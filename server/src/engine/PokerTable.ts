import type {
  ActionLogEntry,
  ActionType,
  AvailableActions,
  Card,
  HandDemo,
  LlmProvider,
  MatchHighlight,
  MatchSettlement,
  PlayerColor,
  PlayerStatus,
  PotView,
  PreAction,
  PublicPlayerView,
  ReplayFrame,
  RoomConfig,
  RoomStateView,
  ShowdownWinnerView,
  Street,
} from "@holdem/shared";
import { createDeck, shuffleDeck } from "./deck.js";
import { boardEquity } from "./equity.js";
import { GameError } from "./errors.js";
import { bestFiveCards, describeLiveHand, evaluateSevenCards } from "./evaluator.js";
import { calculatePots, distributePotChips } from "./pots.js";

const BLIND_MULTIPLIERS = [1, 1.5, 2, 3, 4, 5, 8, 10, 15, 20, 30, 40, 50];

/** The end rule in words, for the log ("出局 2 人结束" / "打到只剩一人"). */
export function endRuleText(endAfterBusts: number): string {
  return endAfterBusts > 0 ? `出局 ${endAfterBusts} 人结束` : "打到只剩一人";
}

export interface InternalPlayer {
  playerId: string;
  nickname: string;
  seatIndex: number;
  chips: number;
  currentBet: number;
  totalBetInHand: number;
  status: PlayerStatus;
  connected: boolean;
  isHost: boolean;
  isBot: boolean;
  llmProvider?: LlmProvider;
  holeCards: Card[];
  lastAction?: string;
  handName?: string;
  bestCards?: Card[];
  lastActedRaiseVersion: number;
  totalBuyIn: number;
  handsPlayed: number;
  handsWon: number;
  chipsAtHandStart: number;
  /**
   * Left the room while still involved in the current hand. The player stays seated
   * (so their chips stay in the pot and an all-in hand stays live) and is removed
   * when the next hand starts.
   */
  leaving: boolean;
  /** Temporarily away ("暂离游戏"): check/fold current hand, then sit out next hands until returned. */
  away: boolean;
  /** Manually chose to reveal hole cards to the table once the hand finishes. */
  showCards: boolean;
  preAction?: PreAction;
  /** The account sitting here (accounts on); never sent to clients. */
  userId?: string;
  /** Sat down through a shared entrance under a nickname of their own (shown as 游客). */
  guest?: boolean;
  /** The account's avatar and colour (personal accounts). */
  avatar?: string;
  color?: PlayerColor;
}

/** What a player did in the current match, for the "本场之最" awards. */
export interface MatchStatAcc {
  /** Largest amount collected in one hand. */
  biggestPot?: { amount: number; hand: number };
  /** Hands won with everyone else folding. */
  steals: number;
  /** Strongest hand shown down (lower score is stronger). */
  bestHand?: { score: number; category: number; name: string; hand: number };
  /** Won a showdown after being behind: the lowest chance they had on the way (percent). */
  suckout?: { equity: number; hand: number };
  streak: number;
  maxStreak: number;
  /** Bets and raises. */
  aggression: number;
  /** Most chips lost in one hand. */
  worstHand?: { amount: number; hand: number };
}

/** A personal account's result in one finished hand, for the season leaderboard. */
export interface SeasonHandResult {
  userId: string;
  name: string;
  delta: number;
  won: boolean;
}

/** What one settlement adds to a personal account's season record (hands are counted as they end). */
export interface SeasonMatchResult {
  userId: string;
  name: string;
  /** First time this match is counted for them (a match can be settled again after more hands). */
  newMatch: boolean;
  /** Became the champion in this settlement. */
  newTitle: boolean;
  /** The whole match's result so far, for the season's best single match. */
  matchNet: number;
}

export interface HandFinishedEvent {
  handNumber: number;
  summary: string;
  deltas: Array<{
    playerId: string;
    nickname: string;
    delta: number;
    chipsAfter: number;
  }>;
  winnerIds: string[];
  replay?: HandDemo;
  /**
   * Personal accounts' results, when at least two people (not bots) were dealt in: a hand against
   * bots alone does not count towards the season.
   */
  seasonHands?: SeasonHandResult[];
}

export interface TableHooks {
  onHandFinished?: (event: HandFinishedEvent) => void;
  stepByStepRunout?: boolean;
}

/**
 * Everything a table needs to carry on after a server restart (a deploy recreates the
 * container), hand in progress included: plain JSON, players as a list.
 */
export interface TableSnapshot {
  v: 1;
  roomCode: string;
  config: RoomConfig;
  players: InternalPlayer[];
  [field: string]: unknown;
}

export class PokerTable {
  public readonly roomCode: string;
  public config: RoomConfig;
  public phase: "lobby" | "playing" | "paused" = "lobby";
  public street: Street = "waiting";
  public handNumber = 0;
  public blindLevel = 1;
  public currentSmallBlind: number;
  public currentBigBlind: number;

  public dealerSeat: number | null = null;
  public sbSeat: number | null = null;
  public bbSeat: number | null = null;
  public activeSeat: number | null = null;
  public turnDeadline: number | null = null;
  /**
   * Monotonic counter that changes whenever the decision point changes
   * (an action is taken, a street is dealt, a hand starts or ends).
   * Clients echo it with their action so stale clicks can be rejected.
   */
  public turnSeq = 0;

  public communityCards: Card[] = [];
  public pots: PotView[] = [];
  public currentHighestBet = 0;
  public lastFullRaiseIncrement: number;
  public streetRaiseVersion = 1;

  public playersBySeat: Map<number, InternalPlayer> = new Map();
  public departedParticipants: Array<{
    playerId: string;
    nickname: string;
    isBot: boolean;
    finalChips: number;
    totalBuyIn: number;
    handsPlayed: number;
    handsWon: number;
    userId?: string;
  }> = [];
  public showdownResults?: ShowdownWinnerView[];
  public matchResult?: MatchSettlement;
  public logs: ActionLogEntry[] = [];
  /** Per player, for the "本场之最" awards; starts over with each new match (resetGame). */
  public matchStats: Record<string, MatchStatAcc> = {};
  /**
   * Players whose season record already counts the current match (it can be settled again after
   * more hands are played), and whether as its champion.
   */
  public seasonCounted: Record<string, { champion: boolean }> = {};
  /** All-in runout: each hand's chance to win on the current board (see boardEquity). */
  public runoutEquity?: Record<string, number>;
  /** This hand's lowest runout chance per player (a win from behind is a "suckout"). */
  public handEquityLow: Record<string, number> = {};
  /**
   * Players knocked out in this match: their chips ran out at the end of hand `hand`, which they
   * started with `stack`. Kept when they leave the room (they still count as out), dropped when
   * they buy back in; it ranks the busted players at settlement (out later = placed higher).
   */
  public eliminated: Record<string, { hand: number; stack: number }> = {};

  private deck: Card[] = [];
  private logSeq = 0;
  private replayFrames: ReplayFrame[] = [];
  private hooks: TableHooks;

  constructor(
    roomCode: string,
    config: Partial<RoomConfig> = {},
    hooks: TableHooks = {},
  ) {
    this.roomCode = roomCode;
    this.config = {
      maxPlayers: clampInt(config.maxPlayers ?? 6, 2, 9),
      startingChips: clampInt(config.startingChips ?? 1000, 100, 10_000_000),
      smallBlind: clampInt(config.smallBlind ?? 5, 1, 100_000),
      bigBlind: clampInt(config.bigBlind ?? 10, 2, 200_000),
      enableBlindEscalation: config.enableBlindEscalation ?? false,
      blindEscalationHands: clampInt(config.blindEscalationHands ?? 10, 2, 100),
      allowRebuy: config.allowRebuy ?? true,
      actionTimeoutSec: clampInt(config.actionTimeoutSec ?? 30, 0, 120),
      hasPassword: config.hasPassword ?? false,
      showHandHints: config.showHandHints ?? false,
      endAfterBusts: clampInt(config.endAfterBusts ?? 1, 0, 8),
    };
    if (this.config.bigBlind < this.config.smallBlind * 2) {
      this.config.bigBlind = this.config.smallBlind * 2;
    }
    this.currentSmallBlind = this.config.smallBlind;
    this.currentBigBlind = this.config.bigBlind;
    this.lastFullRaiseIncrement = this.currentBigBlind;
    this.hooks = hooks;
  }

  /**
   * The whole table as plain data. Every field is copied (deck and hole cards too), so a field
   * added later is saved without touching this; only the hooks (callbacks) are left out.
   */
  public toSnapshot(): TableSnapshot {
    const { hooks: _hooks, playersBySeat: _players, ...fields } = this as unknown as Record<
      string,
      unknown
    >;
    return structuredClone({
      ...fields,
      v: 1,
      roomCode: this.roomCode,
      config: this.config,
      players: [...this.playersBySeat.values()],
    });
  }

  /** A table from `toSnapshot()`. Config fields added since the snapshot get their defaults. */
  public static fromSnapshot(snap: TableSnapshot, hooks: TableHooks = {}): PokerTable {
    if (snap?.v !== 1 || typeof snap.roomCode !== "string" || !Array.isArray(snap.players)) {
      throw new Error("Unsupported table snapshot");
    }
    const table = new PokerTable(snap.roomCode, snap.config, hooks);
    const { v: _v, players, config, roomCode: _code, ...fields } = structuredClone(snap);
    Object.assign(table, fields);
    table.config = { ...table.config, ...config };
    for (const p of players) {
      p.away = Boolean(p.away);
      p.showCards = Boolean(p.showCards);
    }
    table.departedParticipants = Array.isArray(table.departedParticipants)
      ? table.departedParticipants
      : [];
    table.playersBySeat = new Map(players.map((p) => [p.seatIndex, p]));
    return table;
  }

  public get totalPot(): number {
    return this.pots.reduce((s, p) => s + p.amount, 0);
  }

  public addLog(text: string, kind: ActionLogEntry["kind"] = "system"): void {
    this.logSeq += 1;
    this.logs.push({
      id: `${this.handNumber}-${this.logSeq}`,
      timestamp: Date.now(),
      handNumber: this.handNumber,
      text,
      kind,
    });
    if (this.logs.length > 25) {
      this.logs = this.logs.slice(-25);
    }
  }

  public getPlayer(playerId: string): InternalPlayer | undefined {
    for (const p of this.playersBySeat.values()) {
      if (p.playerId === playerId) return p;
    }
    return undefined;
  }

  public getOrderedPlayers(): InternalPlayer[] {
    return Array.from(this.playersBySeat.values()).sort(
      (a, b) => a.seatIndex - b.seatIndex,
    );
  }

  public findFirstEmptySeat(): number | null {
    for (let i = 0; i < this.config.maxPlayers; i++) {
      if (!this.playersBySeat.has(i)) return i;
    }
    return null;
  }

  public addPlayer(
    playerId: string,
    nickname: string,
    preferredSeat?: number,
    isHost = false,
    isBot = false,
    llmProvider?: LlmProvider,
  ): InternalPlayer {
    if (this.getPlayer(playerId)) {
      throw new Error("玩家已在房间中");
    }
    // Back with fresh chips: no longer out.
    delete this.eliminated[playerId];

    let seatIndex: number | null = null;
    if (
      preferredSeat !== undefined &&
      preferredSeat >= 0 &&
      preferredSeat < this.config.maxPlayers &&
      !this.playersBySeat.has(preferredSeat)
    ) {
      seatIndex = preferredSeat;
    } else {
      seatIndex = this.findFirstEmptySeat();
    }

    if (seatIndex === null) {
      throw new Error("房间座位已满");
    }

    const player: InternalPlayer = {
      playerId,
      nickname,
      seatIndex,
      chips: this.config.startingChips,
      currentBet: 0,
      totalBetInHand: 0,
      status: "sitting",
      connected: true,
      isHost,
      isBot,
      ...(llmProvider ? { llmProvider } : {}),
      holeCards: [],
      lastActedRaiseVersion: 0,
      totalBuyIn: this.config.startingChips,
      handsPlayed: 0,
      handsWon: 0,
      chipsAtHandStart: this.config.startingChips,
      leaving: false,
      away: false,
      showCards: false,
    };

    this.playersBySeat.set(seatIndex, player);
    this.addLog(`${nickname} 加入了房间（座位 ${seatIndex + 1}）`, "system");
    return player;
  }

  /** Moves a player to an empty seat, between hands. */
  public moveSeat(playerId: string, seatIndex: unknown): void {
    const player = this.getPlayer(playerId);
    if (!player || player.leaving) throw new Error("你不在座位上");
    if (
      typeof seatIndex !== "number" ||
      !Number.isInteger(seatIndex) ||
      seatIndex < 0 ||
      seatIndex >= this.config.maxPlayers
    ) {
      throw new Error("没有这个座位");
    }
    if (seatIndex === player.seatIndex) return;
    if (this.isHandInProgress()) throw new Error("请在本手牌结束后再换座");
    if (this.playersBySeat.has(seatIndex)) throw new Error("这个座位已经有人了");
    this.playersBySeat.delete(player.seatIndex);
    player.seatIndex = seatIndex;
    this.playersBySeat.set(seatIndex, player);
    this.addLog(`${player.nickname} 换到了 ${seatIndex + 1} 号座位`, "system");
  }

  /**
   * Toggles a player's "暂离游戏" (sit-out) state.
   * Returns true if changed, false if already in the requested state.
   */
  public setAway(playerId: string, away: boolean): boolean {
    const player = this.getPlayer(playerId);
    if (!player || player.leaving) {
      throw new Error("玩家不在房间中");
    }
    if (Boolean(player.away) === away) {
      return false;
    }
    player.away = away;
    if (away) {
      player.preAction = undefined;
      if (!this.isHandInProgress() || player.status === "sitting") {
        player.status = "sitting_out";
      }
      this.addLog(
        this.isHandInProgress() && player.status === "playing"
          ? `${player.nickname} 暂离游戏（本局自动过牌/弃牌，下局暂不发牌）`
          : `${player.nickname} 暂离游戏（下局暂不发牌）`,
        "system",
      );
    } else {
      if (!this.isHandInProgress() && player.status === "sitting_out" && player.chips > 0) {
        player.status = "sitting";
      }
      this.addLog(
        this.isHandInProgress() && player.status === "sitting_out"
          ? `${player.nickname} 已回到游戏（下局恢复发牌）`
          : `${player.nickname} 回到了游戏`,
        "system",
      );
    }
    return true;
  }

  /**
   * Manually reveals a player's hole cards at showdown (or marks folded hole cards
   * to be revealed once the hand finishes so mid-hand blocker info is never leaked).
   */
  public revealHand(playerId: string, reveal = true): boolean {
    const player = this.getPlayer(playerId);
    if (!player || player.leaving) {
      throw new Error("玩家不在房间中");
    }
    if (player.holeCards.length === 0 || this.street === "waiting") {
      throw new Error("当前没有可展示的手牌");
    }

    if (this.street === "showdown") {
      if (!reveal) return false;
      const contenders = this.getOrderedPlayers().filter(
        (p) => p.status === "playing" || p.status === "allin",
      ).length;
      const autoRevealed =
        contenders >= 2 && (player.status === "playing" || player.status === "allin");
      if (autoRevealed || player.showCards) {
        return false;
      }
      player.showCards = true;
      this.addLog(
        `${player.nickname} 展示了手牌（${player.holeCards.join(" ")}）`,
        "system",
      );
      return true;
    }

    if (player.status !== "folded") {
      throw new Error("牌局进行中仅弃牌玩家可预约亮牌");
    }
    if (Boolean(player.showCards) === reveal) {
      return false;
    }
    player.showCards = reveal;
    return true;
  }

  public isHandInProgress(): boolean {
    return this.street !== "waiting" && this.street !== "showdown";
  }

  /**
   * Removes a player from the table.
   *
   * If the player is still involved in the current hand (holding cards, or with chips in the pot),
   * they are NOT deleted right away: deleting them would drop their contribution from the pot.
   * Instead they are folded (if still able to act) and marked `leaving`; the seat is freed when
   * the next hand starts. An all-in player who leaves keeps a live hand, as in a casino.
   */
  public removePlayer(
    playerId: string,
    /** Who takes over as host if this was the host (an admin who removed them), if still here. */
    preferHostId?: string,
  ): { wasHost: boolean; deferred: boolean } {
    const player = this.getPlayer(playerId);
    if (!player || player.leaving) return { wasHost: false, deferred: false };

    const wasHost = player.isHost;
    if (wasHost) {
      player.isHost = false;
      // Someone who is here: the one asked for, else a connected player, else anyone left.
      const humans = this.getOrderedPlayers().filter(
        (p) => !p.isBot && !p.leaving && p.playerId !== playerId,
      );
      const next =
        humans.find((p) => p.playerId === preferHostId) ??
        humans.find((p) => p.connected) ??
        humans[0];
      if (next) {
        next.isHost = true;
        this.addLog(`${next.nickname} 成为新房主`, "system");
      }
    }

    const involvedInHand =
      this.isHandInProgress() &&
      (player.status === "playing" ||
        player.status === "allin" ||
        player.totalBetInHand > 0);

    if (involvedInHand) {
      player.leaving = true;
      player.connected = false;
      player.preAction = undefined;
      this.addLog(`${player.nickname} 离开了房间（本局结束后离座）`, "system");
      if (player.status === "playing") {
        this.foldOutOfTurn(player);
      }
      return { wasHost, deferred: true };
    }

    this.recordDepartedParticipant(player);
    this.playersBySeat.delete(player.seatIndex);
    this.addLog(`${player.nickname} 离开了房间`, "system");

    // If too few players remain during lobby/showdown (keep showdown alive when settlement awaits)
    if (
      this.getOrderedPlayers().length < 2 &&
      this.street === "showdown" &&
      !this.shouldSettleAfterHand()
    ) {
      this.phase = "lobby";
      this.street = "waiting";
    }

    return { wasHost, deferred: false };
  }

  private recordDepartedParticipant(p: InternalPlayer): void {
    if (this.handNumber <= 0 || (p.handsPlayed <= 0 && p.totalBuyIn <= 0)) {
      return;
    }
    const existing = this.departedParticipants.find((d) => d.playerId === p.playerId);
    const snapshot = {
      playerId: p.playerId,
      nickname: p.nickname,
      isBot: Boolean(p.isBot),
      finalChips: p.chips,
      totalBuyIn: p.totalBuyIn,
      handsPlayed: p.handsPlayed,
      handsWon: p.handsWon,
      userId: p.userId,
    };
    if (existing) {
      Object.assign(existing, snapshot);
    } else {
      this.departedParticipants.push(snapshot);
    }
  }

  /** Deletes players that left during the previous hand. Only valid between hands. */
  private purgeLeavingPlayers(): void {
    for (const p of this.getOrderedPlayers()) {
      if (p.leaving) {
        this.recordDepartedParticipant(p);
        this.playersBySeat.delete(p.seatIndex);
      }
    }
  }

  /**
   * Folds a player regardless of whose turn it is (used when a player leaves mid-hand).
   */
  private foldOutOfTurn(player: InternalPlayer): void {
    if (player.status !== "playing") return;
    if (this.activeSeat === player.seatIndex) {
      this.act(player.playerId, "fold");
      return;
    }

    player.status = "folded";
    player.lastAction = "弃牌";
    this.addLog(`${player.nickname} 弃牌`, "action");

    const nonFolded = this.getOrderedPlayers().filter(
      (p) => p.status === "playing" || p.status === "allin",
    );
    if (nonFolded.length === 1) {
      this.turnSeq += 1;
      this.resolveAllFolded(nonFolded[0]);
      return;
    }

    this.updatePotsSnapshot();
    // Removing a player who was not on the clock can still close the betting round,
    // e.g. the only remaining opponent of an all-in player leaves.
    if (this.isBettingRoundComplete()) {
      this.turnSeq += 1;
      this.finishBettingRound(this.hooks.stepByStepRunout ?? false);
    }
  }

  public rebuy(playerId: string, amount?: number): number {
    if (!this.config.allowRebuy) {
      throw new Error("房主未开启中途补码");
    }
    const player = this.getPlayer(playerId);
    if (!player) {
      throw new Error("玩家不在房间中");
    }
    if (
      this.street !== "waiting" &&
      this.street !== "showdown" &&
      (player.status === "playing" || player.status === "allin")
    ) {
      throw new Error("本局进行中，请在本局结束或弃牌后再补码");
    }

    const addAmount = clampInt(
      amount ?? this.config.startingChips,
      1,
      10_000_000,
    );
    player.chips += addAmount;
    player.totalBuyIn += addAmount;
    delete this.eliminated[playerId];
    // A rebuy is not a hand result: keep it out of the current hand's win/loss delta.
    player.chipsAtHandStart += addAmount;
    if (player.status === "sitting_out" && !player.away) {
      player.status = "sitting";
    }
    this.addLog(`${player.nickname} 补码 +${addAmount}（当前 ${player.chips}）`, "system");
    return addAmount;
  }

  /**
   * Resets the entire table session: restores all seated players to startingChips,
   * resets handNumber/blindLevel/dealer/pots, and optionally starts hand #1 immediately.
   */
  public resetGame(autoStart = true): void {
    this.purgeLeavingPlayers();
    this.phase = "lobby";
    this.street = "waiting";
    this.turnSeq += 1;
    this.handNumber = 0;
    this.blindLevel = 1;
    this.currentSmallBlind = this.config.smallBlind;
    this.currentBigBlind = this.config.bigBlind;
    this.dealerSeat = null;
    this.sbSeat = null;
    this.bbSeat = null;
    this.activeSeat = null;
    this.turnDeadline = null;
    this.communityCards = [];
    this.pots = [];
    this.showdownResults = undefined;
    this.matchResult = undefined;
    this.departedParticipants = [];
    this.currentHighestBet = 0;
    this.lastFullRaiseIncrement = this.currentBigBlind;
    this.streetRaiseVersion = 1;
    this.deck = [];
    this.replayFrames = [];
    this.matchStats = {};
    this.seasonCounted = {};
    this.eliminated = {};
    this.runoutEquity = undefined;
    this.handEquityLow = {};

    for (const p of this.playersBySeat.values()) {
      p.chips = this.config.startingChips;
      p.totalBuyIn = this.config.startingChips;
      p.chipsAtHandStart = this.config.startingChips;
      p.currentBet = 0;
      p.totalBetInHand = 0;
      p.holeCards = [];
      p.lastAction = undefined;
      p.handName = undefined;
      p.bestCards = undefined;
      p.lastActedRaiseVersion = 0;
      p.handsPlayed = 0;
      p.handsWon = 0;
      p.status = p.chips <= 0 || p.away ? "sitting_out" : "sitting";
      p.showCards = false;
      p.preAction = undefined;
    }

    this.addLog(
      autoStart
        ? `房主一键重开牌局，全员筹码重置为 ${this.config.startingChips}`
        : `房主停止了游戏，全员筹码已重置为 ${this.config.startingChips}，等待点击“开始第一局”`,
      "system",
    );

    if (autoStart && this.getEligibleCount() >= 2) {
      this.startHand();
    }
  }

  public updateConfig(partial: Partial<RoomConfig>): void {
    if (this.street !== "waiting" && this.street !== "showdown") {
      throw new Error("牌局进行中无法修改设置，请在本局结束后修改");
    }
    if (partial.maxPlayers !== undefined) {
      const occupiedMax = Math.max(
        0,
        ...Array.from(this.playersBySeat.keys()).map((s) => s + 1),
      );
      const nextMax = clampInt(partial.maxPlayers, 2, 9);
      if (nextMax < occupiedMax) {
        throw new Error("新的人数上限不能小于当前已入座的最高座位号");
      }
      this.config.maxPlayers = nextMax;
    }
    if (partial.startingChips !== undefined) {
      this.config.startingChips = clampInt(
        partial.startingChips,
        100,
        10_000_000,
      );
    }
    if (partial.smallBlind !== undefined) {
      this.config.smallBlind = clampInt(partial.smallBlind, 1, 100_000);
    }
    if (partial.bigBlind !== undefined) {
      this.config.bigBlind = clampInt(partial.bigBlind, 2, 200_000);
    }
    if (this.config.bigBlind < this.config.smallBlind * 2) {
      this.config.bigBlind = this.config.smallBlind * 2;
    }
    if (partial.enableBlindEscalation !== undefined) {
      this.config.enableBlindEscalation = partial.enableBlindEscalation;
    }
    if (partial.blindEscalationHands !== undefined) {
      this.config.blindEscalationHands = clampInt(
        partial.blindEscalationHands,
        2,
        100,
      );
    }
    if (partial.allowRebuy !== undefined) {
      this.config.allowRebuy = partial.allowRebuy;
    }
    if (partial.actionTimeoutSec !== undefined) {
      this.config.actionTimeoutSec = clampInt(partial.actionTimeoutSec, 0, 120);
    }
    if (partial.hasPassword !== undefined) {
      this.config.hasPassword = partial.hasPassword;
    }
    if (partial.showHandHints !== undefined && partial.showHandHints !== this.config.showHandHints) {
      this.config.showHandHints = partial.showHandHints;
      // Everyone should know when the table starts (or stops) reading hands for them.
      this.addLog(partial.showHandHints ? "房主开启了牌型提示" : "房主关闭了牌型提示", "system");
    }

    if (partial.endAfterBusts !== undefined) {
      const next = clampInt(partial.endAfterBusts, 0, 8);
      if (next !== this.config.endAfterBusts) {
        this.config.endAfterBusts = next;
        this.addLog(`房主把结束条件改为：${endRuleText(next)}`, "system");
      }
    }

    this.recomputeCurrentBlinds();
    this.addLog("房主更新了房间规则设置", "system");
  }

  private recomputeCurrentBlinds(): void {
    if (!this.config.enableBlindEscalation) {
      this.blindLevel = 1;
      this.currentSmallBlind = this.config.smallBlind;
      this.currentBigBlind = this.config.bigBlind;
      return;
    }
    const handIdx = Math.max(0, this.handNumber - 1);
    const levelIdx = Math.min(
      BLIND_MULTIPLIERS.length - 1,
      Math.floor(handIdx / this.config.blindEscalationHands),
    );
    const mult = BLIND_MULTIPLIERS[levelIdx];
    this.blindLevel = levelIdx + 1;
    this.currentSmallBlind = Math.max(1, Math.round(this.config.smallBlind * mult));
    this.currentBigBlind = Math.max(
      this.currentSmallBlind * 2,
      Math.round(this.config.bigBlind * mult),
    );
  }

  public getEligibleCount(): number {
    return this.getOrderedPlayers().filter(
      (p) => p.chips > 0 && p.status !== "sitting_out" && !p.away && !p.leaving,
    ).length;
  }

  public hasSoleSurvivor(): boolean {
    const seated = this.getOrderedPlayers().filter((p) => !p.leaving);
    const survivors = seated.filter((p) => p.chips > 0);
    return (
      this.handNumber > 0 &&
      survivors.length === 1 &&
      (seated.length >= 2 || this.bustedCount() > 0)
    );
  }

  /** Players out of this match: seated with no chips, or knocked out and gone since. */
  public bustedCount(): number {
    if (this.handNumber <= 0) return 0;
    const out = new Set<string>();
    for (const p of this.getOrderedPlayers()) {
      if (!p.leaving && p.chips <= 0) out.add(p.playerId);
    }
    for (const d of this.departedParticipants) {
      if (d.finalChips <= 0 && !this.getPlayer(d.playerId)) out.add(d.playerId);
    }
    for (const id of Object.keys(this.eliminated)) {
      const p = this.getPlayer(id);
      if (!p || p.chips <= 0) out.add(id);
    }
    return out.size;
  }

  /** The host's end rule (config.endAfterBusts), checked between hands. */
  public shouldSettleAfterHand(): "last_survivor" | "player_busted" | null {
    if (this.hasSoleSurvivor()) return "last_survivor";
    const limit = this.config.endAfterBusts;
    if (limit > 0 && this.bustedCount() >= limit) return "player_busted";
    return null;
  }

  /**
   * Concludes the entire match/session and freezes a ranked settlement snapshot.
   * Refunds uncommitted bets when stopped mid-hand so total table chips remain conserved.
   */
  public concludeMatch(
    reason: "last_survivor" | "player_busted" | "host_ended",
  ): MatchSettlement {
    const inProgress = this.isHandInProgress();
    for (const p of this.playersBySeat.values()) {
      if (inProgress && p.totalBetInHand > 0) {
        p.chips += p.totalBetInHand;
      }
      p.currentBet = 0;
      p.totalBetInHand = 0;
      p.holeCards = [];
      p.lastAction = undefined;
      p.handName = undefined;
      p.bestCards = undefined;
      p.lastActedRaiseVersion = 0;
      p.showCards = false;
      p.preAction = undefined;
    }
    this.purgeLeavingPlayers();

    this.phase = "lobby";
    this.street = "waiting";
    this.turnSeq += 1;
    this.activeSeat = null;
    this.turnDeadline = null;
    this.dealerSeat = null;
    this.sbSeat = null;
    this.bbSeat = null;
    this.communityCards = [];
    this.pots = [];
    this.showdownResults = undefined;
    this.currentHighestBet = 0;
    this.lastFullRaiseIncrement = this.currentBigBlind;
    this.streetRaiseVersion = 1;
    this.deck = [];
    this.replayFrames = [];
    this.runoutEquity = undefined;

    for (const p of this.playersBySeat.values()) {
      p.status = p.chips <= 0 || p.away ? "sitting_out" : "sitting";
    }

    const activeIds = new Set<string>();
    const entries: Array<{
      playerId: string;
      nickname: string;
      isBot: boolean;
      finalChips: number;
      totalBuyIn: number;
      handsPlayed: number;
      handsWon: number;
    }> = [];
    for (const p of this.playersBySeat.values()) {
      activeIds.add(p.playerId);
      entries.push({
        playerId: p.playerId,
        nickname: p.nickname,
        isBot: Boolean(p.isBot),
        finalChips: p.chips,
        totalBuyIn: p.totalBuyIn,
        handsPlayed: p.handsPlayed,
        handsWon: p.handsWon,
      });
    }
    for (const d of this.departedParticipants) {
      if (!activeIds.has(d.playerId)) {
        entries.push({ ...d });
      }
    }

    const sorted = entries.sort((a, b) => {
      if (b.finalChips !== a.finalChips) return b.finalChips - a.finalChips;
      if (a.finalChips <= 0) {
        // Both out: whoever lasted longer places higher; out in the same hand, the bigger stack.
        const ea = this.eliminated[a.playerId];
        const eb = this.eliminated[b.playerId];
        if ((eb?.hand ?? 0) !== (ea?.hand ?? 0)) return (eb?.hand ?? 0) - (ea?.hand ?? 0);
        if ((eb?.stack ?? 0) !== (ea?.stack ?? 0)) return (eb?.stack ?? 0) - (ea?.stack ?? 0);
      }
      const netA = a.finalChips - a.totalBuyIn;
      const netB = b.finalChips - b.totalBuyIn;
      if (netB !== netA) return netB - netA;
      return b.handsWon - a.handsWon;
    });
    const isBustedWin = reason === "last_survivor" || reason === "player_busted";
    const champion = isBustedWin ? sorted[0] : undefined;
    const bustedNames = sorted
      .filter((p) => p.finalChips <= 0)
      .map((p) => p.nickname)
      .join("、");
    const settlement: MatchSettlement = {
      reason,
      endedAt: Date.now(),
      handCount: this.handNumber,
      celebrate: isBustedWin,
      championPlayerId: champion?.playerId,
      championName: champion?.nickname,
      standings: sorted.map((p, idx) => ({
        rank: idx + 1,
        playerId: p.playerId,
        nickname: p.nickname,
        isBot: p.isBot || undefined,
        finalChips: p.finalChips,
        totalBuyIn: p.totalBuyIn,
        netProfit: p.finalChips - p.totalBuyIn,
        handsPlayed: p.handsPlayed,
        handsWon: p.handsWon,
        isChampion: Boolean(champion && p.playerId === champion.playerId),
      })),
    };
    const highlights = this.matchHighlights(sorted);
    if (highlights.length > 0) settlement.highlights = highlights;
    this.matchResult = settlement;
    this.addLog(
      reason === "last_survivor" && champion
        ? `仅剩 ${champion.nickname} 存活，本场对局结束（共 ${this.handNumber} 局）`
        : reason === "player_busted"
          ? `${bustedNames || "有玩家"} 筹码归零出局，本场对局结束，已生成终局结算（共 ${this.handNumber} 局）`
          : `房主停止了本场游戏，已生成终局结算（共 ${this.handNumber} 局）`,
      isBustedWin ? "win" : "system",
    );
    return settlement;
  }

  /**
   * Starts a new hand. Accepts an optional predetermined deck (top card at index 0) for deterministic unit tests.
   */
  public startHand(customDeck?: Card[]): void {
    if (
      this.street !== "waiting" &&
      this.street !== "showdown"
    ) {
      throw new Error("当前牌局尚未结束");
    }

    this.purgeLeavingPlayers();

    for (const p of this.playersBySeat.values()) {
      p.currentBet = 0;
      p.totalBetInHand = 0;
      p.holeCards = [];
      p.lastAction = undefined;
      p.handName = undefined;
      p.bestCards = undefined;
      p.lastActedRaiseVersion = 0;
      p.showCards = false;
      p.preAction = undefined;
      // Reset for everyone (not only those dealt in), otherwise a busted player's stale
      // value produces a phantom loss in every later hand's ledger entry.
      p.chipsAtHandStart = p.chips;
      if (p.chips <= 0 || p.away) {
        p.status = "sitting_out";
      } else {
        p.status = "sitting";
      }
    }

    const eligible = this.getOrderedPlayers().filter(
      (p) => p.chips > 0 && p.status !== "sitting_out" && !p.away,
    );
    if (eligible.length < 2) {
      this.phase = "lobby";
      this.street = "waiting";
      this.activeSeat = null;
      throw new Error("至少需要 2 名有筹码的玩家才能开始");
    }

    this.phase = "playing";
    this.handNumber += 1;
    this.turnSeq += 1;
    this.matchResult = undefined;
    this.recomputeCurrentBlinds();

    this.street = "preflop";
    this.communityCards = [];
    this.pots = [];
    this.showdownResults = undefined;
    this.matchResult = undefined;
    // Players who were knocked out and then left stay on the list until the match ends: they
    // still count towards the end rule and get their place in the final ranking.
    this.departedParticipants = this.departedParticipants.filter(
      (d) => d.finalChips <= 0 && this.eliminated[d.playerId],
    );
    this.runoutEquity = undefined;
    this.handEquityLow = {};
    this.currentHighestBet = 0;
    this.lastFullRaiseIncrement = this.currentBigBlind;
    this.streetRaiseVersion = 1;

    this.deck = customDeck ? [...customDeck] : shuffleDeck(createDeck());

    // Mark active participants
    for (const p of eligible) {
      p.status = "playing";
      p.handsPlayed += 1;
      p.chipsAtHandStart = p.chips;
    }

    // Rotate dealer button clockwise among eligible seats
    const eligibleSeats = eligible.map((p) => p.seatIndex);
    if (this.dealerSeat === null) {
      this.dealerSeat = eligibleSeats[0];
    } else {
      this.dealerSeat = this.findNextSeatInList(this.dealerSeat, eligibleSeats);
    }

    // Assign SB / BB (Heads-up: Dealer = SB, other = BB)
    if (eligibleSeats.length === 2) {
      this.sbSeat = this.dealerSeat;
      this.bbSeat = this.findNextSeatInList(this.dealerSeat, eligibleSeats);
    } else {
      this.sbSeat = this.findNextSeatInList(this.dealerSeat, eligibleSeats);
      this.bbSeat = this.findNextSeatInList(this.sbSeat, eligibleSeats);
    }

    const sbPlayer = this.playersBySeat.get(this.sbSeat)!;
    const bbPlayer = this.playersBySeat.get(this.bbSeat)!;

    const sbPosted = this.postBlind(sbPlayer, this.currentSmallBlind, "小盲");
    const bbPosted = this.postBlind(bbPlayer, this.currentBigBlind, "大盲");

    this.currentHighestBet = Math.max(sbPosted, bbPosted);
    this.lastFullRaiseIncrement = this.currentBigBlind;
    this.updatePotsSnapshot();

    // Deal 2 hole cards to each eligible player starting left of dealer
    const firstDealSeat = this.findNextSeatInList(this.dealerSeat, eligibleSeats);
    const dealOrder = this.rotateSeatsStartingAt(eligibleSeats, firstDealSeat);
    for (let round = 0; round < 2; round++) {
      for (const s of dealOrder) {
        const card = this.deck.shift();
        if (!card) throw new Error("牌堆不足");
        this.playersBySeat.get(s)!.holeCards.push(card);
      }
    }

    this.addLog(
      `--- 第 ${this.handNumber} 局开始（盲注 ${this.currentSmallBlind}/${this.currentBigBlind}） ---`,
      "street",
    );

    // Determine first actor pre-flop:
    // Heads-up: SB (Dealer) acts first; 3+ players: UTG (next after BB)
    const startSearchFrom =
      eligibleSeats.length === 2 ? this.dealerSeat : this.bbSeat;
    // Wait: in Heads-Up, we want dealerSeat itself if still 'playing'
    const firstActor =
      eligibleSeats.length === 2
        ? sbPlayer.status === "playing"
          ? sbPlayer.seatIndex
          : this.findNextActingSeat(sbPlayer.seatIndex)
        : this.findNextActingSeat(startSearchFrom);

    this.activeSeat = firstActor;
    this.replayFrames = [];
    this.recordReplayFrame(
      `第 ${this.handNumber} 局发牌（盲注 ${this.currentSmallBlind}/${this.currentBigBlind}）`,
    );

    // Check if betting is already closed (e.g. both blinds all-in or 1 playing player already covering)
    if (this.isBettingRoundComplete()) {
      this.finishBettingRound(this.hooks.stepByStepRunout ?? false);
    }
  }

  private postBlind(
    player: InternalPlayer,
    blindAmount: number,
    label: string,
  ): number {
    const posted = Math.min(player.chips, blindAmount);
    player.chips -= posted;
    player.currentBet += posted;
    player.totalBetInHand += posted;
    if (player.chips === 0) {
      player.status = "allin";
      player.lastAction = `${label} All-in ${posted}`;
    } else {
      player.lastAction = `${label} ${posted}`;
    }
    return posted;
  }

  public getAvailableActions(playerId: string): AvailableActions | undefined {
    if (
      this.street === "waiting" ||
      this.street === "showdown" ||
      this.activeSeat === null
    ) {
      return undefined;
    }
    const player = this.playersBySeat.get(this.activeSeat);
    if (!player || player.playerId !== playerId || player.status !== "playing") {
      return undefined;
    }

    const toCall = Math.max(0, this.currentHighestBet - player.currentBet);
    const callAmount = Math.min(player.chips, toCall);
    const maxBetOrRaiseTo = player.currentBet + player.chips;
    const hasReopenRight = player.lastActedRaiseVersion < this.streetRaiseVersion;

    const canCheck = toCall === 0;
    const canCall = toCall > 0;
    const isOpeningBet = this.currentHighestBet === 0;
    const canBet = isOpeningBet && player.chips > 0;
    const canRaise = !isOpeningBet && player.chips > toCall && hasReopenRight;

    let minBetOrRaiseTo = maxBetOrRaiseTo;
    if (canBet) {
      minBetOrRaiseTo = Math.min(maxBetOrRaiseTo, this.currentBigBlind);
    } else if (canRaise) {
      minBetOrRaiseTo = Math.min(
        maxBetOrRaiseTo,
        this.currentHighestBet + this.lastFullRaiseIncrement,
      );
    }

    return {
      canFold: true,
      canCheck,
      canCall,
      callAmount,
      canBet,
      canRaise,
      minBetOrRaiseTo,
      maxBetOrRaiseTo,
      isAllInCall: canCall && player.chips <= toCall,
    };
  }

  public act(playerId: string, type: ActionType, amount?: number): void {
    if (
      this.street === "waiting" ||
      this.street === "showdown" ||
      this.activeSeat === null
    ) {
      throw new Error("当前不在可操作阶段");
    }

    const player = this.playersBySeat.get(this.activeSeat);
    if (!player || player.playerId !== playerId) {
      throw new Error("还没轮到你操作");
    }
    // Without this an unknown type matched no case below and silently passed the turn on.
    if (!["fold", "check", "call", "bet", "raise"].includes(type)) {
      throw new Error("无效的操作类型");
    }

    const avail = this.getAvailableActions(playerId);
    if (!avail) {
      throw new Error("当前无法执行操作");
    }

    let singleSurvivor: InternalPlayer | undefined;

    switch (type) {
      case "fold": {
        player.status = "folded";
        player.lastAction = "弃牌";
        player.preAction = undefined;
        this.turnSeq += 1;
        this.addLog(`${player.nickname} 弃牌`, "action");

        const nonFolded = this.getOrderedPlayers().filter(
          (p) => p.status === "playing" || p.status === "allin",
        );
        if (nonFolded.length === 1) {
          singleSurvivor = nonFolded[0];
        }
        break;
      }

      case "check": {
        if (!avail.canCheck) {
          throw new Error("当前不能过牌，需要跟注或弃牌");
        }
        player.lastActedRaiseVersion = this.streetRaiseVersion;
        player.lastAction = "过牌";
        this.addLog(`${player.nickname} 过牌`, "action");
        break;
      }

      case "call": {
        if (!avail.canCall) {
          throw new Error("当前无需跟注，请过牌");
        }
        const paid = avail.callAmount;
        player.chips -= paid;
        player.currentBet += paid;
        player.totalBetInHand += paid;
        player.lastActedRaiseVersion = this.streetRaiseVersion;

        if (player.chips === 0) {
          player.status = "allin";
          player.lastAction = `All-in ${player.currentBet}`;
          this.addLog(
            `${player.nickname} 跟注 All-in (${player.currentBet})`,
            "action",
          );
        } else {
          player.lastAction = `跟注 ${player.currentBet}`;
          this.addLog(`${player.nickname} 跟注 ${player.currentBet}`, "action");
        }
        break;
      }

      case "bet":
      case "raise": {
        if (type === "bet" && !avail.canBet) {
          throw new Error("当前已存在下注，应使用加注");
        }
        if (type === "raise" && !avail.canRaise) {
          throw new Error("当前无法加注");
        }
        if (amount === undefined || !Number.isInteger(amount)) {
          throw new Error("加注金额必须为整数");
        }
        if (amount < avail.minBetOrRaiseTo || amount > avail.maxBetOrRaiseTo) {
          throw new Error(
            `加注目标需在 ${avail.minBetOrRaiseTo} 至 ${avail.maxBetOrRaiseTo} 之间`,
          );
        }

        const added = amount - player.currentBet;
        const prevHighest = this.currentHighestBet;
        const increment = amount - prevHighest;
        const isFullRaise =
          prevHighest === 0
            ? amount >= this.currentBigBlind
            : increment >= this.lastFullRaiseIncrement;

        player.chips -= added;
        player.currentBet = amount;
        player.totalBetInHand += added;

        if (amount > this.currentHighestBet) {
          this.currentHighestBet = amount;
          if (isFullRaise) {
            this.lastFullRaiseIncrement =
              prevHighest === 0 ? amount : increment;
            this.streetRaiseVersion += 1;
          }
        }
        player.lastActedRaiseVersion = this.streetRaiseVersion;
        this.statsOf(player.playerId).aggression += 1;

        if (player.chips === 0) {
          player.status = "allin";
          player.lastAction = `All-in ${amount}`;
          this.addLog(`${player.nickname} All-in 至 ${amount}`, "action");
        } else if (type === "bet") {
          player.lastAction = `下注 ${amount}`;
          this.addLog(`${player.nickname} 下注 ${amount}`, "action");
        } else {
          player.lastAction = `加注至 ${amount}`;
          this.addLog(`${player.nickname} 加注至 ${amount}`, "action");
        }
        break;
      }
    }

    // Validation passed and the action was applied (fold already bumped above).
    if (type !== "fold") this.turnSeq += 1;
    player.preAction = undefined;

    this.updatePotsSnapshot();
    this.recordReplayFrame(
      `${player.nickname} ${player.lastAction ?? ""}`.trim(),
      player.seatIndex,
    );

    if (singleSurvivor) {
      this.resolveAllFolded(singleSurvivor);
      return;
    }

    if (this.isBettingRoundComplete()) {
      this.finishBettingRound(this.hooks.stepByStepRunout ?? false);
    } else {
      this.revalidatePreActions();
      this.activeSeat = this.findNextActingSeat(player.seatIndex);
    }
  }

  // ---------------------------------------------------------------------------
  // Pre-actions ("预选操作"): chosen while waiting, executed by the server the moment
  // the turn arrives, so a player on a 400ms link doesn't pay a round trip every turn.
  // ---------------------------------------------------------------------------

  private callAmountFor(player: InternalPlayer): number {
    return Math.min(
      player.chips,
      Math.max(0, this.currentHighestBet - player.currentBet),
    );
  }

  private isPreActionStillValid(player: InternalPlayer, pre: PreAction): boolean {
    const toCall = this.callAmountFor(player);
    switch (pre.kind) {
      case "check_fold":
      case "call_any":
        return true;
      case "check":
        return toCall === 0;
      case "call":
        return toCall > 0 && toCall === pre.amount;
      default:
        return false;
    }
  }

  /** Drops pre-actions that the latest bet made meaningless (e.g. "check" after someone bet). */
  private revalidatePreActions(): void {
    for (const p of this.playersBySeat.values()) {
      if (p.preAction && !this.isPreActionStillValid(p, p.preAction)) {
        p.preAction = undefined;
      }
    }
  }

  /**
   * A street ends: "过牌/弃牌" and "过牌" never put more chips in, so they wait for the player's next
   * decision even when that comes on the next street (tick "过牌/弃牌" after calling and the flop is
   * checked for you). Calls were chosen before seeing the new cards: they end with the street.
   */
  private keepFreePreActionsForNextStreet(): void {
    for (const p of this.playersBySeat.values()) {
      if (p.preAction && p.preAction.kind !== "check_fold" && p.preAction.kind !== "check") {
        p.preAction = undefined;
      }
    }
  }

  private clearAllPreActions(): void {
    for (const p of this.playersBySeat.values()) {
      p.preAction = undefined;
    }
  }

  public setPreAction(playerId: string, pre: PreAction | null): void {
    const player = this.getPlayer(playerId);
    if (!player) throw new Error("玩家不在房间中");

    if (pre === null) {
      player.preAction = undefined;
      return;
    }

    const validKinds = ["check_fold", "check", "call", "call_any"];
    if (!pre || !validKinds.includes(pre.kind)) {
      throw new Error("无效的预选操作");
    }
    if (!this.isHandInProgress() || player.status !== "playing") {
      throw new GameError("STALE", "当前无法预选操作");
    }
    // Once it's your turn you act directly; a pre-action arriving now was chosen against an
    // older view of the table, so don't execute something the player may not have meant.
    if (this.activeSeat === player.seatIndex) {
      throw new GameError("STALE", "已轮到你行动");
    }
    const normalized: PreAction =
      pre.kind === "call"
        ? { kind: "call", amount: Math.floor(Number(pre.amount)) }
        : { kind: pre.kind };
    if (!this.isPreActionStillValid(player, normalized)) {
      throw new GameError("STALE", "下注已变化，预选已失效");
    }
    player.preAction = normalized;
  }

  /**
   * Consumes the active player's pre-action and returns the action to perform,
   * or null if there is none or it no longer applies.
   */
  public takePreActionDecision(
    playerId: string,
  ): { type: ActionType; amount?: number } | null {
    const player = this.getPlayer(playerId);
    if (!player?.preAction) return null;
    const pre = player.preAction;
    player.preAction = undefined;

    const avail = this.getAvailableActions(playerId);
    if (!avail || !this.isPreActionStillValid(player, pre)) return null;

    switch (pre.kind) {
      case "check_fold":
        return { type: avail.canCheck ? "check" : "fold" };
      case "check":
        return avail.canCheck ? { type: "check" } : null;
      case "call":
        return avail.canCall ? { type: "call" } : null;
      case "call_any":
        return { type: avail.canCheck ? "check" : "call" };
      default:
        return null;
    }
  }

  public isBettingRoundComplete(): boolean {
    const playing = this.getOrderedPlayers().filter(
      (p) => p.status === "playing",
    );
    const nonFolded = this.getOrderedPlayers().filter(
      (p) => p.status === "playing" || p.status === "allin",
    );

    if (nonFolded.length <= 1) return true;

    // If <= 1 playing player remains and they already matched or exceeded the highest bet, no further action possible
    if (playing.length === 0) return true;
    if (playing.length === 1 && playing[0].currentBet >= this.currentHighestBet) {
      return true;
    }

    return playing.every(
      (p) =>
        p.currentBet === this.currentHighestBet &&
        p.lastActedRaiseVersion === this.streetRaiseVersion,
    );
  }

  /**
   * Closes the current street, refunds any uncalled excess bet, and either deals the next street
   * or proceeds to showdown.
   * When `stepByStepRunout` is true and an all-in runout occurs, stops after dealing the next street
   * with `activeSeat = null` so the server can animate Flop/Turn/River delays.
   */
  public finishBettingRound(stepByStepRunout = false): void {
    if (this.street === "river") this.clearAllPreActions();
    else this.keepFreePreActionsForNextStreet();
    this.refundUncalledBet();
    this.updatePotsSnapshot();

    for (const p of this.playersBySeat.values()) {
      p.currentBet = 0;
      p.lastActedRaiseVersion = 0;
      if (p.status === "playing") {
        p.lastAction = undefined;
      }
    }
    this.currentHighestBet = 0;
    this.lastFullRaiseIncrement = this.currentBigBlind;
    this.streetRaiseVersion = 1;

    if (this.street === "river") {
      this.resolveShowdown();
      return;
    }

    this.dealNextStreet();

    const playing = this.getOrderedPlayers().filter(
      (p) => p.status === "playing",
    );
    if (playing.length <= 1) {
      // Nobody left to make a decision this hand.
      this.clearAllPreActions();
      this.activeSeat = null;
      this.updateRunoutEquity();
      if (!stepByStepRunout) {
        while ((this.street as Street) !== "showdown") {
          if ((this.street as Street) === "river") {
            this.resolveShowdown();
          } else {
            this.dealNextStreet();
          }
        }
      }
    } else {
      this.activeSeat =
        this.dealerSeat !== null
          ? this.findNextActingSeat(this.dealerSeat)
          : playing[0].seatIndex;
    }
  }

  /**
   * Advances one street during an all-in runout (used by room timer for dramatic reveal).
   */
  public advanceRunoutStreet(): void {
    if (this.street === "waiting" || this.street === "showdown") return;
    if (this.activeSeat !== null) return;

    this.turnSeq += 1;
    if (this.street === "river") {
      this.resolveShowdown();
    } else {
      this.dealNextStreet();
      this.updateRunoutEquity();
    }
  }

  /**
   * All-in runout (no one left to act, hands face up): works out each hand's chance on the board as
   * it now stands, for everyone to see, and keeps each player's lowest chance of the hand.
   */
  private updateRunoutEquity(): void {
    this.runoutEquity = undefined;
    if (this.activeSeat !== null || (this.street !== "flop" && this.street !== "turn")) return;
    const hands: Record<string, Card[]> = {};
    for (const p of this.getOrderedPlayers()) {
      if ((p.status === "playing" || p.status === "allin") && p.holeCards.length === 2) {
        hands[p.playerId] = p.holeCards;
      }
    }
    const eq = boardEquity(hands, this.communityCards);
    if (!eq) return;
    this.runoutEquity = eq;
    for (const [id, v] of Object.entries(eq)) {
      this.handEquityLow[id] = Math.min(this.handEquityLow[id] ?? 100, v);
    }
  }

  private dealNextStreet(): void {
    if (this.street === "preflop") {
      this.street = "flop";
      this.burnCard();
      this.communityCards.push(
        this.drawCard(),
        this.drawCard(),
        this.drawCard(),
      );
      const msg = `翻牌圈：${this.communityCards.join(" ")}`;
      this.addLog(msg, "street");
      this.recordReplayFrame(msg, null);
    } else if (this.street === "flop") {
      this.street = "turn";
      this.burnCard();
      this.communityCards.push(this.drawCard());
      const msg = `转牌圈：${this.communityCards[3]}`;
      this.addLog(msg, "street");
      this.recordReplayFrame(msg, null);
    } else if (this.street === "turn") {
      this.street = "river";
      this.burnCard();
      this.communityCards.push(this.drawCard());
      const msg = `河牌圈：${this.communityCards[4]}`;
      this.addLog(msg, "street");
      this.recordReplayFrame(msg, null);
    }
  }

  private burnCard(): void {
    this.deck.shift();
  }

  private drawCard(): Card {
    const c = this.deck.shift();
    if (!c) throw new Error("牌堆已空");
    return c;
  }

  private refundUncalledBet(): void {
    const contributors = this.getOrderedPlayers().filter(
      (p) => p.currentBet > 0,
    );
    if (contributors.length === 0) return;

    const sorted = [...contributors].sort(
      (a, b) => b.currentBet - a.currentBet,
    );
    const highest = sorted[0];
    const secondHighestBet = sorted[1]?.currentBet ?? 0;

    if (highest.currentBet > secondHighestBet) {
      const excess = highest.currentBet - secondHighestBet;
      highest.currentBet -= excess;
      highest.totalBetInHand -= excess;
      highest.chips += excess;
    }
  }

  private updatePotsSnapshot(): void {
    const contributors = this.getOrderedPlayers()
      .filter((p) => p.totalBetInHand > 0)
      .map((p) => ({
        playerId: p.playerId,
        seatIndex: p.seatIndex,
        totalBetInHand: p.totalBetInHand,
        folded: p.status === "folded" || p.status === "sitting_out",
        isAllIn: p.status === "allin",
      }));
    this.pots = calculatePots(contributors);
  }

  private resolveAllFolded(survivor: InternalPlayer): void {
    this.clearAllPreActions();
    this.refundUncalledBet();
    this.updatePotsSnapshot();

    const totalPot = this.pots.reduce((s, p) => s + p.amount, 0);
    survivor.chips += totalPot;
    survivor.handsWon += 1;

    this.street = "showdown";
    this.activeSeat = null;
    this.turnDeadline = null;
    this.showdownResults = [
      {
        potIndex: 0,
        potAmount: totalPot,
        winnerIds: [survivor.playerId],
        payouts: { [survivor.playerId]: totalPot },
      },
    ];

    this.runoutEquity = undefined;
    this.recordHandStats(new Map([[survivor.playerId, totalPot]]));
    this.statsOf(survivor.playerId).steals += 1;

    const msg = `${survivor.nickname} 独赢底池 ${totalPot}（其余玩家弃牌）`;
    this.addLog(msg, "win");
    this.logPreselectedReveals();
    this.recordReplayFrame(msg, null);
    this.noteEliminations();
    this.emitHandFinished([survivor.playerId], `${survivor.nickname} 独赢底池 ${totalPot}`);
  }

  private resolveShowdown(): void {
    this.clearAllPreActions();
    this.refundUncalledBet();
    this.updatePotsSnapshot();

    const nonFolded = this.getOrderedPlayers().filter(
      (p) => p.status === "playing" || p.status === "allin",
    );

    const evalByPlayerId = new Map<
      string,
      { score: number; category: number; handName: string }
    >();
    for (const p of nonFolded) {
      const res = evaluateSevenCards(p.holeCards, this.communityCards);
      p.handName = res.handName;
      p.bestCards = bestFiveCards(p.holeCards, this.communityCards);
      evalByPlayerId.set(p.playerId, {
        score: res.score,
        category: res.category,
        handName: res.handName,
      });
    }

    const seatMap = new Map<string, number>();
    for (const p of this.playersBySeat.values()) {
      seatMap.set(p.playerId, p.seatIndex);
    }

    const results: ShowdownWinnerView[] = [];
    const allWinnerIds = new Set<string>();

    this.pots.forEach((pot, idx) => {
      if (pot.amount <= 0) return;

      const eligible = pot.eligiblePlayerIds.filter((id) =>
        evalByPlayerId.has(id),
      );
      if (eligible.length === 0) return;

      let bestScore = Infinity;
      for (const id of eligible) {
        const s = evalByPlayerId.get(id)!.score;
        if (s < bestScore) bestScore = s;
      }

      const winnerIds = eligible.filter(
        (id) => evalByPlayerId.get(id)!.score === bestScore,
      );
      const payouts = distributePotChips(
        pot.amount,
        winnerIds,
        seatMap,
        this.dealerSeat ?? 0,
        this.config.maxPlayers,
      );

      for (const wId of winnerIds) {
        allWinnerIds.add(wId);
        const player = this.getPlayer(wId);
        if (player) {
          player.chips += payouts[wId] ?? 0;
        }
      }

      const winningHandName = evalByPlayerId.get(winnerIds[0])?.handName;
      results.push({
        potIndex: idx,
        potAmount: pot.amount,
        winnerIds,
        winningHandName,
        payouts,
      });

      const potLabel = idx === 0 ? "主池" : `边池 ${idx}`;
      const names = winnerIds
        .map((id) => {
          const p = this.getPlayer(id);
          return `${p?.nickname ?? id}(+${payouts[id] ?? 0})`;
        })
        .join("、");
      this.addLog(
        `摊牌 ${potLabel}(${pot.amount})：${names} · ${winningHandName ?? ""}`,
        "win",
      );
    });

    for (const wId of allWinnerIds) {
      const p = this.getPlayer(wId);
      if (p) p.handsWon += 1;
    }

    this.runoutEquity = undefined;
    const collected = new Map<string, number>();
    for (const r of results) {
      for (const [id, amt] of Object.entries(r.payouts)) {
        collected.set(id, (collected.get(id) ?? 0) + amt);
      }
    }
    this.recordHandStats(collected);
    for (const p of nonFolded) {
      const st = this.statsOf(p.playerId);
      const ev = evalByPlayerId.get(p.playerId)!;
      if (!st.bestHand || ev.score < st.bestHand.score) {
        st.bestHand = { score: ev.score, category: ev.category, name: ev.handName, hand: this.handNumber };
      }
    }
    // Won the main pot after being behind during the all-in.
    for (const id of results[0]?.winnerIds ?? []) {
      const low = this.handEquityLow[id];
      const st = this.statsOf(id);
      if (low !== undefined && low < 50 && (!st.suckout || low < st.suckout.equity)) {
        st.suckout = { equity: low, hand: this.handNumber };
      }
    }

    this.street = "showdown";
    this.activeSeat = null;
    this.turnDeadline = null;
    this.showdownResults = results;

    const summaryText = results
      .map((r, i) => {
        const names = r.winnerIds
          .map((id) => this.getPlayer(id)?.nickname ?? id)
          .join("/");
        return `${i === 0 ? "主池" : `边池${i}`}:${names}(${r.potAmount})`;
      })
      .join(" | ");

    this.logPreselectedReveals();
    this.recordReplayFrame(`摊牌结算：${summaryText}`, null);
    this.noteEliminations();
    this.emitHandFinished(Array.from(allWinnerIds), summaryText);
  }

  private recordReplayFrame(
    caption: string,
    activeSeatOverride?: number | null,
  ): void {
    const players = this.getOrderedPlayers()
      .filter((p) => p.holeCards.length > 0 || p.totalBetInHand > 0)
      .map((p) => ({
        playerId: p.playerId,
        nickname: p.nickname,
        seatIndex: p.seatIndex,
        chips: p.chips,
        currentBet: p.currentBet,
        totalBetInHand: p.totalBetInHand,
        status: p.status,
        isHost: p.isHost,
        isBot: p.isBot,
        ...(p.llmProvider ? { llmProvider: p.llmProvider } : {}),
        holeCards: p.holeCards.length > 0 ? [...p.holeCards] : undefined,
        lastAction: p.lastAction,
        handName: p.handName,
        bestCards: p.bestCards ? [...p.bestCards] : undefined,
      }));

    this.replayFrames.push({
      street: this.street,
      activeSeat:
        activeSeatOverride !== undefined ? activeSeatOverride : this.activeSeat,
      communityCards: [...this.communityCards],
      pots: this.pots.map((p) => ({
        amount: p.amount,
        eligiblePlayerIds: [...p.eligiblePlayerIds],
      })),
      totalPot: this.totalPot,
      caption,
      players,
      showdownResults: this.showdownResults
        ? structuredClone(this.showdownResults)
        : undefined,
    });
  }

  private logPreselectedReveals(): void {
    for (const p of this.getOrderedPlayers()) {
      if (p.status === "folded" && p.showCards && p.holeCards.length > 0) {
        this.addLog(
          `${p.nickname} 展示了手牌（${p.holeCards.join(" ")}）`,
          "system",
        );
      }
    }
  }

  private statsOf(playerId: string): MatchStatAcc {
    return (this.matchStats[playerId] ??= { steals: 0, streak: 0, maxStreak: 0, aggression: 0 });
  }

  /** After a hand's pots are paid: `collected` is what each winner took. */
  private recordHandStats(collected: Map<string, number>): void {
    for (const p of this.getOrderedPlayers()) {
      // Dealt in this hand.
      if (p.status !== "playing" && p.status !== "allin" && p.status !== "folded") continue;
      const st = this.statsOf(p.playerId);
      const won = collected.get(p.playerId) ?? 0;
      if (won > 0) {
        if (!st.biggestPot || won > st.biggestPot.amount) {
          st.biggestPot = { amount: won, hand: this.handNumber };
        }
        st.streak += 1;
        st.maxStreak = Math.max(st.maxStreak, st.streak);
      } else {
        st.streak = 0;
      }
      const lost = p.chipsAtHandStart - p.chips;
      if (lost > 0 && (!st.worstHand || lost > st.worstHand.amount)) {
        st.worstHand = { amount: lost, hand: this.handNumber };
      }
    }
  }

  /** The "本场之最" awards, from the match's stats. Ties go to the better-placed player. */
  private matchHighlights(ranked: Array<{ playerId: string; nickname: string }>): MatchHighlight[] {
    const players = ranked
      .filter((e) => this.matchStats[e.playerId])
      .map((e) => ({ ...e, st: this.matchStats[e.playerId] }));
    type Entry = (typeof players)[number];
    const most = (value: (st: MatchStatAcc) => number | undefined) => {
      let best: { e: Entry; v: number } | undefined;
      for (const e of players) {
        const v = value(e.st);
        if (v !== undefined && (!best || v > best.v)) best = { e, v };
      }
      return best;
    };
    const out: MatchHighlight[] = [];
    const add = (key: MatchHighlight["key"], e: Entry, detail: string) =>
      out.push({ key, playerId: e.playerId, nickname: e.nickname, detail });

    const pot = most((st) => st.biggestPot?.amount);
    if (pot) add("biggest_pot", pot.e, `第 ${pot.e.st.biggestPot!.hand} 局赢下 ${pot.v} 的底池`);
    const luck = most((st) => (st.suckout ? -st.suckout.equity : undefined));
    if (luck && -luck.v <= 35) {
      add("suckout", luck.e, `胜率只有 ${-luck.v}% 时反超（第 ${luck.e.st.suckout!.hand} 局）`);
    }
    // Three of a kind or better.
    const hand = most((st) => (st.bestHand && st.bestHand.category <= 5 ? -st.bestHand.score : undefined));
    if (hand) add("best_hand", hand.e, `亮出${hand.e.st.bestHand!.name}（第 ${hand.e.st.bestHand!.hand} 局）`);
    const steal = most((st) => st.steals);
    if (steal && steal.v >= 3) add("steals", steal.e, `${steal.v} 次不用亮牌就拿下底池`);
    const streak = most((st) => st.maxStreak);
    if (streak && streak.v >= 3) add("streak", streak.e, `连赢 ${streak.v} 局`);
    const aggr = most((st) => st.aggression);
    if (aggr && aggr.v >= 5) add("aggressor", aggr.e, `下注、加注共 ${aggr.v} 次`);
    const worst = most((st) => st.worstHand?.amount);
    if (worst) add("worst_hand", worst.e, `第 ${worst.e.st.worstHand!.hand} 局输掉 ${worst.v}`);
    return out;
  }

  /**
   * What the settlement just made adds to the season, per personal account: the match itself and a
   * title (chips are counted hand by hand, see seasonHands). Needs at least two people, not bots, who
   * played; a match settled again after more hands is not counted twice.
   */
  public takeSeasonResults(): SeasonMatchResult[] {
    const settlement = this.matchResult;
    if (!settlement) return [];
    const humans = settlement.standings.filter((s) => !s.isBot && s.handsPlayed > 0);
    if (humans.length < 2) return [];
    const userIds = new Map<string, string>();
    for (const d of this.departedParticipants) if (d.userId) userIds.set(d.playerId, d.userId);
    for (const p of this.playersBySeat.values()) if (p.userId) userIds.set(p.playerId, p.userId);
    const out: SeasonMatchResult[] = [];
    for (const s of humans) {
      const userId = userIds.get(s.playerId);
      if (!userId) continue;
      const before = this.seasonCounted[s.playerId];
      this.seasonCounted[s.playerId] = { champion: s.isChampion || Boolean(before?.champion) };
      out.push({
        userId,
        name: s.nickname,
        newMatch: !before,
        newTitle: s.isChampion && !before?.champion,
        matchNet: s.netProfit,
      });
    }
    return out;
  }

  private seasonHands(winnerIds: string[]): SeasonHandResult[] | undefined {
    const dealt = this.getOrderedPlayers().filter(
      (p) => !p.isBot && (p.status === "playing" || p.status === "allin" || p.status === "folded"),
    );
    if (dealt.length < 2) return undefined;
    const out = dealt
      .filter((p) => p.userId)
      .map((p) => ({
        userId: p.userId!,
        name: p.nickname,
        delta: p.chips - p.chipsAtHandStart,
        won: winnerIds.includes(p.playerId),
      }));
    return out.length > 0 ? out : undefined;
  }

  /** At a hand's end: who just ran out of chips, and how far the match is from its end rule. */
  private noteEliminations(): void {
    const out = this.getOrderedPlayers().filter(
      (p) => p.chips <= 0 && p.chipsAtHandStart > 0 && !this.eliminated[p.playerId],
    );
    if (out.length === 0) return;
    for (const p of out) {
      this.eliminated[p.playerId] = { hand: this.handNumber, stack: p.chipsAtHandStart };
    }
    const limit = this.config.endAfterBusts;
    const total = this.bustedCount();
    const names = out.map((p) => p.nickname).join("、");
    // Ending now: the settlement says so. Otherwise say how far the match has to go.
    if (this.shouldSettleAfterHand()) {
      this.addLog(`${names} 筹码归零出局`, "system");
      return;
    }
    const rule = limit > 0 ? `出局 ${limit} 人时结束本场` : "打到只剩一人";
    const back = this.config.allowRebuy ? "，补码即可回到游戏" : "";
    this.addLog(`${names} 筹码归零出局（本场已出局 ${total} 人，${rule}${back}）`, "system");
  }

  private emitHandFinished(winnerIds: string[], summary: string): void {
    if (!this.hooks.onHandFinished) return;
    const participants = this.getOrderedPlayers().filter(
      (p) => p.totalBetInHand > 0 || p.chips !== p.chipsAtHandStart,
    );
    const deltas = participants.map((p) => ({
      playerId: p.playerId,
      nickname: p.nickname,
      delta: p.chips - p.chipsAtHandStart,
      chipsAfter: p.chips,
    }));
    const now = Date.now();
    const replay: HandDemo | undefined =
      this.replayFrames.length > 0
        ? {
            id: `${this.roomCode}-h${this.handNumber}-${now}`,
            version: 1,
            roomCode: this.roomCode,
            handNumber: this.handNumber,
            timestamp: now,
            maxPlayers: this.config.maxPlayers,
            smallBlind: this.currentSmallBlind,
            bigBlind: this.currentBigBlind,
            dealerSeat: this.dealerSeat,
            sbSeat: this.sbSeat,
            bbSeat: this.bbSeat,
            summary,
            totalPot: this.totalPot,
            frames: structuredClone(this.replayFrames),
          }
        : undefined;
    this.hooks.onHandFinished({
      handNumber: this.handNumber,
      summary,
      deltas,
      winnerIds,
      replay,
      seasonHands: this.seasonHands(winnerIds),
    });
  }

  /**
   * Builds a strictly sanitized, anti-cheat RoomStateView for a specific viewer.
   * Opponent hole cards are NEVER included unless the hand reached showdown with multiple non-folded players.
   */
  public toPlayerView(viewerPlayerId: string): RoomStateView {
    const contenders = this.getOrderedPlayers().filter(
      (p) => p.status === "playing" || p.status === "allin",
    ).length;
    const isMultiShowdown = this.street === "showdown" && contenders >= 2;
    // All-in with no betting left (the room steps through the remaining streets): hands are
    // turned face up now, as at a real table, so the runout is watched with the cards shown.
    const isAllInRunout =
      this.activeSeat === null &&
      contenders >= 2 &&
      (this.street === "preflop" ||
        this.street === "flop" ||
        this.street === "turn" ||
        this.street === "river");

    const players: PublicPlayerView[] = this.getOrderedPlayers().map((p) => {
      const isSelf = p.playerId === viewerPlayerId;
      const isContender = p.status === "playing" || p.status === "allin";
      const shouldRevealAtShowdown = isMultiShowdown && isContender;
      const isManuallyShownAtEnd = this.street === "showdown" && p.showCards;
      const canSeeCards =
        isSelf ||
        ((isMultiShowdown || isAllInRunout) && isContender) ||
        isManuallyShownAtEnd;

      return {
        playerId: p.playerId,
        nickname: p.nickname,
        seatIndex: p.seatIndex,
        chips: p.chips,
        currentBet: p.currentBet,
        totalBetInHand: p.totalBetInHand,
        status: p.status,
        connected: p.connected,
        isHost: p.isHost,
        isBot: p.isBot,
        ...(p.llmProvider ? { llmProvider: p.llmProvider } : {}),
        hasCards: p.holeCards.length > 0 && p.status !== "folded",
        holeCards: canSeeCards && p.holeCards.length > 0 ? [...p.holeCards] : undefined,
        lastAction: p.lastAction,
        handName: shouldRevealAtShowdown ? p.handName : undefined,
        bestCards: shouldRevealAtShowdown ? p.bestCards : undefined,
        totalBuyIn: p.totalBuyIn,
        leaving: p.leaving || undefined,
        away: p.away || undefined,
        showCards: (isSelf || this.street === "showdown") && p.showCards ? true : undefined,
        guest: p.guest || undefined,
        avatar: p.avatar,
        color: p.color,
      };
    });

    const viewer = this.getPlayer(viewerPlayerId);

    const totalPot = this.pots.reduce((s, p) => s + p.amount, 0);
    const minRaiseTo =
      this.currentHighestBet === 0
        ? this.currentBigBlind
        : this.currentHighestBet + this.lastFullRaiseIncrement;

    return {
      roomCode: this.roomCode,
      config: { ...this.config },
      phase: this.phase,
      street: this.street,
      handNumber: this.handNumber,
      blindLevel: this.blindLevel,
      currentSmallBlind: this.currentSmallBlind,
      currentBigBlind: this.currentBigBlind,
      dealerSeat: this.dealerSeat,
      sbSeat: this.sbSeat,
      bbSeat: this.bbSeat,
      activeSeat: this.activeSeat,
      turnDeadline: this.turnDeadline,
      turnSeq: this.turnSeq,
      communityCards: [...this.communityCards],
      pots: this.pots.map((p) => ({
        amount: p.amount,
        eligiblePlayerIds: [...p.eligiblePlayerIds],
      })),
      totalPot,
      currentHighestBet: this.currentHighestBet,
      minRaiseTo,
      players,
      showdownResults: this.showdownResults,
      matchResult: this.matchResult,
      logs: [...this.logs],
      myPlayerId: viewerPlayerId,
      availableActions: this.getAvailableActions(viewerPlayerId),
      myPreAction: viewer?.preAction ? { ...viewer.preAction } : undefined,
      handHint:
        this.config.showHandHints &&
        viewer &&
        (viewer.status === "playing" || viewer.status === "allin") &&
        (this.street === "flop" || this.street === "turn" || this.street === "river")
          ? (describeLiveHand(viewer.holeCards, this.communityCards) ?? undefined)
          : undefined,
      equity: isAllInRunout && this.runoutEquity ? { ...this.runoutEquity } : undefined,
    };
  }

  private findNextSeatInList(currentSeat: number, seats: number[]): number {
    for (const s of seats) {
      if (s > currentSeat) return s;
    }
    return seats[0];
  }

  private rotateSeatsStartingAt(seats: number[], startSeat: number): number[] {
    const idx = seats.indexOf(startSeat);
    if (idx <= 0) return [...seats];
    return [...seats.slice(idx), ...seats.slice(0, idx)];
  }

  private findNextActingSeat(fromSeat: number): number | null {
    const max = this.config.maxPlayers;
    for (let offset = 1; offset <= max; offset++) {
      const seat = (fromSeat + offset) % max;
      const p = this.playersBySeat.get(seat);
      if (p && p.status === "playing") {
        return seat;
      }
    }
    return null;
  }
}

function clampInt(val: number, min: number, max: number): number {
  const n = Math.floor(val);
  if (Number.isNaN(n)) return min;
  return Math.max(min, Math.min(max, n));
}
