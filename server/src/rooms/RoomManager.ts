import { randomBytes, randomUUID } from "node:crypto";
import type { Server, Socket } from "socket.io";
import type {
  AddLlmAgentsPayload,
  AuthSessionAck,
  BasicAck,
  CreateRoomPayload,
  EmoteEvent,
  EmotePayload,
  HandDemo,
  HandDemoSummary,
  JoinRoomPayload,
  LeavePayload,
  LlmConfigInput,
  LlmProvider,
  LlmStatusAck,
  PlayerActionPayload,
  PreActionPayload,
  RebuyPayload,
  ReconnectPayload,
  ResumedEvent,
  RevealHandPayload,
  RoomConfig,
  RoomLedgerView,
  RoomListItem,
  SetAwayPayload,
  StartGamePayload,
  TogglePausePayload,
  UpdateConfigPayload,
} from "@holdem/shared";
import { EMOTES, isEmoteId } from "@holdem/shared";
import type { PublicUser } from "../auth/AuthService.js";
import { GameError } from "../engine/errors.js";
import { PokerTable, type InternalPlayer, type TableHooks } from "../engine/PokerTable.js";
import type { RoomDemoStore } from "../storage/demos.js";
import type { RoomLedgerStore } from "../storage/ledger.js";
import type { RoomSnapshot, RoomStore } from "../storage/rooms.js";
import type { SeasonStore } from "../storage/seasons.js";
import { decideBotAction } from "./BotPlayer.js";
import {
  decideLlmAction,
  isLlmProvider,
  LlmConfigStore,
  llmDefaultNickname,
  llmProviderLabel,
  type LlmDecisionContext,
  type LlmDecisionResult,
} from "./LlmAgent.js";

const BOT_NAMES = [
  "BOT-汰渍",
  "BOT-绷绷",
  "BOT-牢咔",
  "BOT-村叔",
  "BOT-猫入",
  "BOT-梅叔",
  "BOT-牢字",
  "BOT-泊位",
];

interface RoomContext {
  table: PokerTable;
  password?: string;
  /** sessionToken -> playerId */
  sessions: Map<string, string>;
  /** playerId -> current socketId */
  playerSockets: Map<string, string>;
  turnTimer?: NodeJS.Timeout;
  /** Bot decision or server-side pre-action execution for the active seat. */
  autoActTimer?: NodeJS.Timeout;
  /** In-flight external LLM API call for the active LLM seat. */
  llmAbort?: AbortController;
  runoutTimer?: NodeJS.Timeout;
  nextHandTimer?: NodeJS.Timeout;
  /** Timestamp when nextHandTimer is expected to fire, so card reveals can extend short timers. */
  nextHandAt?: number;
  /**
   * Identifies the table situation the current timers were scheduled for. Re-syncing with an
   * unchanged key is a no-op, so unrelated events (someone joins, leaves, rebuys) no longer
   * restart the active player's countdown.
   */
  timerKey?: string;
  lastActivityAt: number;
  /** When each player last sent emotes (rate limit; not saved). */
  emoteTimes?: Map<string, number[]>;
}

interface SocketData {
  roomCode?: string;
  playerId?: string;
  /** The signed-in account (set by the auth middleware; kept when the room binding changes). */
  user?: PublicUser;
  sessionId?: string;
}

/** socket.data without the room binding: who is connected stays known. */
function identityOf(socket: Socket): SocketData {
  const { user, sessionId } = (socket.data ?? {}) as SocketData;
  return user ? { user, sessionId } : {};
}

/** The account a seat belongs to: personal accounts only (a shared entrance seats guests). */
function seatOwner(socket: Socket): PublicUser | undefined {
  const user = identityOf(socket).user;
  return user && !user.isShared ? user : undefined;
}

export interface RoomManagerOptions {
  noDefault?: boolean;
  /** Fixed bot "thinking" delay (tests). Defaults to 500–850ms. */
  botDelayMs?: number;
  /**
   * Extra time the server waits past the displayed turn deadline before auto-acting, so a click
   * made on the last second from a far-away client still counts. Default 1500ms.
   */
  turnGraceMs?: number;
  /** Delay before executing a pre-selected action, so others see the turn pass. Default 250ms. */
  preActionDelayMs?: number;
  /** Override showdown-to-next-hand/settlement delay (ms) for deterministic tests. */
  nextHandDelayMs?: number;
  /**
   * Where open rooms are saved, so a restart (every deploy recreates the container) does not
   * throw everyone out mid-game. Rooms are restored from it when the manager starts.
   */
  store?: RoomStore;
  /** Rolling 20-hand replay storage. */
  demos?: RoomDemoStore;
  /**
   * Checks the nickname a guest from a shared entrance typed (accounts on): returns it cleaned, or
   * throws when it is unusable, e.g. the name of an account.
   */
  guestName?: (raw: unknown) => string;
  /** The season leaderboard: hands and settled matches of personal accounts are counted in it. */
  seasons?: SeasonStore;
  /** Optional custom LLM decider (for tests); defaults to calling external Claude/OpenAI/DeepSeek APIs. */
  llmDecider?: (
    ctx: LlmDecisionContext,
    configStore: LlmConfigStore,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ) => Promise<LlmDecisionResult>;
  /** Override timeout (ms) for external LLM API calls. */
  llmTimeoutMs?: number;
}

export const DEFAULT_ROOM_CODE = "MAIN";
const DEFAULT_ROOM_CONFIG: Partial<RoomConfig> = {
  maxPlayers: 9,
  startingChips: 1000,
  smallBlind: 5,
  bigBlind: 10,
  enableBlindEscalation: false,
  blindEscalationHands: 10,
  allowRebuy: true,
  actionTimeoutSec: 45,
};
const RUNOUT_STEP_MS = 950;
const AUTO_NEXT_HAND_MS = 5500;
const ROOM_IDLE_TTL_MS = 2 * 60 * 60 * 1000;
const DEFAULT_TURN_GRACE_MS = 1500;
const DEFAULT_PRE_ACTION_DELAY_MS = 250;
/** Emotes: at most EMOTE_BURST per player in any EMOTE_WINDOW_MS. */
const EMOTE_BURST = 4;
const EMOTE_WINDOW_MS = 6000;
/** Rooms are saved at most this often while games are going on (and on shutdown). */
const SAVE_THROTTLE_MS = 1000;

type Ack = (res: unknown) => void;

export class RoomManager {
  remotePlaying = (_code:string) => false;
  inProgress(code:string){
    const phase=this.rooms.get(code)?.table.phase;
    return phase ? phase==='playing'||phase==='paused' : this.remotePlaying(code);
  }

  private rooms: Map<string, RoomContext> = new Map();
  private socketMeta: Map<string, { roomCode: string; playerId: string }> =
    new Map();
  private cleanupInterval: NodeJS.Timeout;
  private readonly turnGraceMs: number;
  private readonly preActionDelayMs: number;
  private readonly nextHandDelayMs: number;
  private saveTimer?: NodeJS.Timeout;
  private stopped = false;
  private readonly llmConfig = new LlmConfigStore();
  private readonly llmDecider: (
    ctx: LlmDecisionContext,
    configStore: LlmConfigStore,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ) => Promise<LlmDecisionResult>;

  constructor(
    private readonly io: Server,
    private readonly ledger: RoomLedgerStore,
    private readonly options: RoomManagerOptions = {},
  ) {
    this.turnGraceMs = options.turnGraceMs ?? DEFAULT_TURN_GRACE_MS;
    this.preActionDelayMs = options.preActionDelayMs ?? DEFAULT_PRE_ACTION_DELAY_MS;
    this.nextHandDelayMs = options.nextHandDelayMs ?? AUTO_NEXT_HAND_MS;
    this.llmDecider = options.llmDecider ?? decideLlmAction;
    this.cleanupInterval = setInterval(
      () => this.safely("pruneIdleRooms", () => this.pruneIdleRooms()),
      5 * 60 * 1000,
    );
    this.cleanupInterval.unref();
    if (options.store) this.restoreRooms(options.store);
    if (!options.noDefault) this.ensureDefaultRoom();
  }

  public destroy(): void {
    this.stopped = true;
    clearTimeout(this.saveTimer);
    clearInterval(this.cleanupInterval);
    for (const ctx of this.rooms.values()) {
      this.clearRoomTimers(ctx);
    }
    this.rooms.clear();
  }

  public getRoomCount(): number {
    return this.rooms.size;
  }

  /**
   * Registers an event handler that can never take the process down: any exception becomes
   * an error ack (with a machine-readable code for GameError) and is logged.
   */
  private handle<P>(
    socket: Socket,
    event: string,
    fn: (payload: P) => unknown,
  ): void {
    socket.on(event, (...args: unknown[]) => {
      // Tolerate clients that emit with only a callback and no payload.
      const last = args[args.length - 1];
      const cb = typeof last === "function" ? (last as Ack) : undefined;
      const payload = (typeof args[0] === "function" ? undefined : args[0]) as P;
      try {
        const res = fn(payload);
        cb?.(res ?? { ok: true });
      } catch (err) {
        if (!(err instanceof GameError) && !isRuleViolation(err)) {
          console.error(`[RoomManager] ${event} failed:`, err);
        }
        cb?.({
          ok: false,
          error: toErrorMsg(err),
          code: err instanceof GameError ? err.code : undefined,
        });
      }
    });
  }

  /** Runs timer / background work without letting an exception crash the process. */
  private safely(label: string, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      console.error(`[RoomManager] ${label} failed:`, err);
    }
  }

  public registerSocket(socket: Socket): void {
    // Socket.IO connection-state recovery restores socket.id, rooms and socket.data after a short
    // network blip. Our own socketMeta entry was dropped on disconnect, so rebuild the binding from
    // socket.data and push a fresh snapshot (state emitted while the socket was gone is lost).
    if (socket.recovered) {
      this.safely("recover", () => this.restoreRecoveredSocket(socket));
    } else {
      // A page coming back to its seat says so in the packet that opens the connection
      // (handshake auth), so the table arrives one round trip sooner than after a separate
      // room:reconnect. That request still follows and finds the seat already taken back.
      const auth = socket.handshake.auth as { resume?: ReconnectPayload; claim?: boolean } | undefined;
      const resume = auth?.resume;
      if (resume) {
        try {
          this.reattach(socket, resume);
        } catch {
          // The room:reconnect right after reports why (room closed, session ended...).
        }
      } else if (auth?.claim) {
        this.safely("claim", () => this.claimEmptySeat(socket));
      }
    }

    // Push the current room list right on connect so lobby clients render immediately.
    socket.emit("room:list", this.listRooms());

    this.handle<unknown>(
      socket,
      "room:list",
      (): { ok: boolean; rooms: RoomListItem[] } => {
        return { ok: true, rooms: this.listRooms() };
      },
    );

    this.handle<CreateRoomPayload>(socket, "room:create", (payload): AuthSessionAck => {
      const who = this.seatIdentity(socket, payload?.nickname);
      const nickname = who.nickname;
      const roomCode = this.generateRoomCode();
      const password = payload?.password?.trim() || undefined;

      const table = new PokerTable(
        roomCode,
        {
          ...payload?.config,
          hasPassword: Boolean(password),
        },
        this.tableHooks(roomCode),
      );

      const ctx: RoomContext = {
        table,
        password,
        sessions: new Map(),
        playerSockets: new Map(),
        lastActivityAt: Date.now(),
      };
      this.rooms.set(roomCode, ctx);

      const playerId = randomUUID();
      const sessionToken = randomBytes(24).toString("hex");
      const player = table.addPlayer(playerId, nickname, undefined, true);
      seatAs(player, who);
      ctx.sessions.set(sessionToken, playerId);
      this.ledger.recordBuyIn(
        roomCode,
        playerId,
        nickname,
        player.chips,
        "buyin",
        player.chips,
      );

      this.bindSocketToPlayer(socket, ctx, playerId);
      this.broadcastRoom(ctx);
      return { ok: true, roomCode, playerId, sessionToken };
    });

    this.handle<JoinRoomPayload>(socket, "room:join", (payload): AuthSessionAck => {
      const roomCode = (payload?.roomCode ?? "").trim().toUpperCase();
      const account = seatOwner(socket);
      const ctx = this.rooms.get(roomCode);
      if (!ctx) {
        throw new Error("房间不存在，请检查房间号");
      }
      // This account already has a seat here (another device, or this browser lost its room
      // session): take that seat over instead of sitting down twice.
      const mine = account
        ? ctx.table.getOrderedPlayers().find((p) => p.userId === account.id && !p.leaving)
        : undefined;
      if (mine) {
        const sessionToken = randomBytes(24).toString("hex");
        ctx.sessions.set(sessionToken, mine.playerId);
        mine.connected = true;
        mine.avatar = account!.avatar;
        mine.color = account!.color;
        ctx.lastActivityAt = Date.now();
        this.bindSocketToPlayer(socket, ctx, mine.playerId);
        this.broadcastRoom(ctx);
        return { ok: true, roomCode, playerId: mine.playerId, sessionToken };
      }
      const who = this.seatIdentity(socket, payload?.nickname);
      const nickname = who.nickname;
      if (ctx.password && ctx.password !== (payload?.password ?? "")) {
        throw new Error("房间密码错误");
      }

      // Prevent duplicate nickname in same room for clarity
      const dup = ctx.table
        .getOrderedPlayers()
        .find((p) => p.nickname === nickname && !p.leaving);
      if (dup) {
        throw new Error("房间内已有相同昵称的玩家，请换一个昵称");
      }

      const playerId = randomUUID();
      const sessionToken = randomBytes(24).toString("hex");
      const hasHumanHost = ctx.table
        .getOrderedPlayers()
        .some((p) => p.isHost && !p.isBot && !p.leaving);
      const player = ctx.table.addPlayer(
        playerId,
        nickname,
        payload?.seatIndex,
        !hasHumanHost,
      );
      seatAs(player, who);
      ctx.sessions.set(sessionToken, playerId);
      ctx.lastActivityAt = Date.now();
      this.ledger.recordBuyIn(
        roomCode,
        playerId,
        nickname,
        player.chips,
        "buyin",
        player.chips,
      );

      this.bindSocketToPlayer(socket, ctx, playerId);
      this.broadcastRoom(ctx);
      return { ok: true, roomCode, playerId, sessionToken };
    });

    this.handle<ReconnectPayload>(socket, "room:reconnect", (payload) => this.reattach(socket, payload));

    this.handle<LeavePayload | undefined>(socket, "room:leave", (payload): BasicAck => {
      const meta = this.socketMeta.get(socket.id);
      if (meta) {
        const ctx = this.rooms.get(meta.roomCode);
        this.unbindSocket(socket);
        if (ctx) this.removeSeat(ctx, meta.playerId);
        return { ok: true };
      }
      // A leave this page could not get through at the time (offline, or no answer), sent again
      // with the seat's token. It only takes away a seat nobody is sitting at now: if another
      // device has taken the seat back since, that device decides.
      const ctx = this.rooms.get((payload?.roomCode ?? "").trim().toUpperCase());
      const playerId = ctx?.sessions.get(payload?.sessionToken ?? "");
      const player = playerId ? ctx?.table.getPlayer(playerId) : undefined;
      if (!ctx || !playerId || !player || player.leaving) return { ok: true };
      if (player.connected || ctx.playerSockets.has(playerId)) return { ok: true };
      if (identityOf(socket).user && player.userId && player.userId !== seatOwner(socket)?.id) {
        return { ok: true };
      }
      this.removeSeat(ctx, playerId);
      return { ok: true };
    });

    this.handle<StartGamePayload | undefined>(socket, "game:start", (payload): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      if (!player.isHost) {
        throw new Error("只有房主可以开始牌局");
      }
      const { table } = ctx;
      // A late click (high latency) for a hand that has already been dealt is not an error.
      if (
        typeof payload?.afterHand === "number" &&
        table.handNumber > payload.afterHand
      ) {
        return { ok: true, code: "NOOP" };
      }
      // Reject before touching anything: a rejected start must not cancel the running hand's
      // timers (that used to stall the table).
      if (table.isHandInProgress()) {
        throw new Error("当前牌局尚未结束");
      }
      const pendingSettlement = table.shouldSettleAfterHand();
      if (pendingSettlement) {
        this.clearRoomTimers(ctx);
        this.concludeMatch(ctx, pendingSettlement);
        ctx.lastActivityAt = Date.now();
        this.syncTimersAfterStateChange(ctx);
        this.broadcastRoom(ctx);
        return { ok: true };
      }
      table.startHand();
      ctx.lastActivityAt = Date.now();
      this.syncTimersAfterStateChange(ctx);
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    this.handle<unknown>(socket, "game:restart", (): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      if (!player.isHost) {
        throw new Error("只有房主可以一键重开");
      }
      ctx.table.resetGame(true);
      this.ledger.resetRoom(ctx.table.roomCode, ctx.table.getOrderedPlayers());
      ctx.lastActivityAt = Date.now();
      this.syncTimersAfterStateChange(ctx);
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    this.handle<unknown>(socket, "game:stop", (): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      if (!player.isHost) {
        throw new Error("只有房主可以停止游戏");
      }
      this.clearRoomTimers(ctx);
      ctx.table.resetGame(false);
      this.ledger.resetRoom(ctx.table.roomCode, ctx.table.getOrderedPlayers());
      ctx.lastActivityAt = Date.now();
      this.syncTimersAfterStateChange(ctx);
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    this.handle<unknown>(socket, "game:end_match", (): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      if (!player.isHost) {
        throw new Error("只有房主可以手动结束本场游戏");
      }
      if (ctx.table.handNumber === 0 && ctx.table.phase === "lobby") {
        throw new Error("牌局尚未开始");
      }
      this.clearRoomTimers(ctx);
      this.concludeMatch(ctx, "host_ended");
      ctx.lastActivityAt = Date.now();
      this.syncTimersAfterStateChange(ctx);
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    this.handle<TogglePausePayload | undefined>(
      socket,
      "game:toggle_pause",
      (payload): BasicAck => {
        const { ctx, player } = this.requireSocketContext(socket);
        if (!player.isHost) {
          throw new Error("只有房主可以暂停或继续");
        }
        const { table } = ctx;
        const isPaused = table.phase === "paused";
        // Explicit desired state makes double clicks / retries idempotent.
        const wantPaused =
          typeof payload?.paused === "boolean" ? payload.paused : !isPaused;
        if (wantPaused === isPaused) {
          return { ok: true, code: "NOOP" };
        }
        if (wantPaused) {
          table.phase = "paused";
          table.addLog("房主暂停了自动下一局", "system");
        } else {
          table.phase = "playing";
          table.addLog("房主恢复了自动下一局", "system");
        }
        this.syncTimersAfterStateChange(ctx);
        this.broadcastRoom(ctx);
        return { ok: true };
      },
    );

    this.handle<SetAwayPayload | undefined>(
      socket,
      "game:set_away",
      (payload): BasicAck => {
        const { ctx, player } = this.requireSocketContext(socket);
        const wantAway =
          typeof payload?.away === "boolean" ? payload.away : !player.away;
        const changed = ctx.table.setAway(player.playerId, wantAway);
        if (!changed) {
          return { ok: true, code: "NOOP" };
        }
        ctx.lastActivityAt = Date.now();
        this.syncTimersAfterStateChange(ctx);
        this.broadcastRoom(ctx);
        return { ok: true };
      },
    );

    this.handle<RevealHandPayload | undefined>(
      socket,
      "game:reveal_hand",
      (payload): BasicAck => {
        const { ctx, player } = this.requireSocketContext(socket);
        const wantReveal =
          typeof payload?.reveal === "boolean" ? payload.reveal : !player.showCards;
        const changed = ctx.table.revealHand(player.playerId, wantReveal);
        if (!changed) {
          return { ok: true, code: "NOOP" };
        }
        ctx.lastActivityAt = Date.now();
        if (ctx.table.street === "showdown") {
          if (ctx.table.phase === "playing" && ctx.nextHandTimer) {
            const minRevealWindow = Math.min(this.nextHandDelayMs, 3500);
            if (!ctx.nextHandAt || ctx.nextHandAt - Date.now() < minRevealWindow) {
              this.scheduleNextHand(ctx, minRevealWindow);
            }
          }
          this.broadcastRoom(ctx);
        } else {
          this.emitStateTo(ctx, player.playerId);
        }
        return { ok: true };
      },
    );

    this.handle<PlayerActionPayload>(socket, "game:action", (payload): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      const { table } = ctx;
      if (player.away) {
        throw new GameError("STALE", "你当前处于暂离状态，请先点击「回到游戏」");
      }
      if (
        typeof payload?.turnSeq === "number" &&
        payload.turnSeq !== table.turnSeq
      ) {
        throw new GameError("STALE", "局面已更新，本次操作已忽略");
      }
      table.act(player.playerId, payload?.type, payload?.amount);
      ctx.lastActivityAt = Date.now();
      this.syncTimersAfterStateChange(ctx);
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    this.handle<PreActionPayload>(socket, "game:preaction", (payload): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      ctx.table.setPreAction(player.playerId, payload?.preAction ?? null);
      // Pre-actions are private: only the owner's view changes.
      this.emitStateTo(ctx, player.playerId);
      return { ok: true };
    });

    this.handle<RebuyPayload>(socket, "game:rebuy", (payload): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      const added = ctx.table.rebuy(player.playerId, payload?.amount);
      this.ledger.recordBuyIn(
        ctx.table.roomCode,
        player.playerId,
        player.nickname,
        added,
        "rebuy",
        player.chips,
      );
      ctx.lastActivityAt = Date.now();
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    this.handle<UpdateConfigPayload>(socket, "room:update_config", (payload): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      if (!player.isHost) {
        throw new Error("只有房主可以修改房间设置");
      }
      const { password, ...rest } = payload?.config ?? {};
      if (password !== undefined) {
        ctx.password = password?.trim() || undefined;
        ctx.table.updateConfig({ ...rest, hasPassword: Boolean(ctx.password) });
      } else {
        ctx.table.updateConfig(rest);
      }
      ctx.lastActivityAt = Date.now();
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    // The host removes players between hands. An admin (site account) removes anyone at any
    // time, the host included, so an absent host cannot hold a room up; removing the host makes
    // the admin the host. A player removed during a hand is folded and leaves when it ends.
    this.handle<{ targetPlayerId: string }>(socket, "room:kick", (payload): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      const isAdmin = Boolean(identityOf(socket).user?.isAdmin);
      if (!player.isHost && !isAdmin) {
        throw new Error("只有房主可以移除玩家");
      }
      if (payload?.targetPlayerId === player.playerId) {
        throw new Error("不能踢出自己");
      }
      if (!isAdmin && ctx.table.isHandInProgress()) {
        throw new Error("请在当前手牌结束后再移除玩家");
      }
      const targetId = payload?.targetPlayerId;
      const target = targetId ? ctx.table.getPlayer(targetId) : undefined;
      if (!targetId || !target || target.leaving) {
        throw new Error("玩家不存在");
      }
      const targetSocketId = ctx.playerSockets.get(targetId);
      this.removeSeat(ctx, targetId, isAdmin ? player.playerId : undefined);
      if (targetSocketId) {
        const targetSocket = this.io.sockets.sockets.get(targetSocketId);
        if (targetSocket) {
          targetSocket.emit("room:kicked", {
            reason: player.isHost && !isAdmin ? "你已被房主移出房间" : "你已被管理员移出房间",
          });
          this.unbindSocket(targetSocket);
        }
      }
      return { ok: true };
    });

    this.handle<{ seatIndex?: number }>(socket, "room:change_seat", (payload): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      ctx.table.moveSeat(player.playerId, payload?.seatIndex);
      ctx.lastActivityAt = Date.now();
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    this.handle<{ count?: number }>(socket, "room:add_bots", (payload): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      if (!player.isHost) {
        throw new Error("只有房主可以添加 Bot");
      }
      const want = Math.max(1, Math.min(8, Math.floor(payload?.count ?? 1)));
      let added = 0;
      const existingNames = new Set(
        ctx.table.getOrderedPlayers().map((p) => p.nickname),
      );

      for (let i = 0; i < want; i++) {
        const seat = ctx.table.findFirstEmptySeat();
        if (seat === null) break;
        const availableNames = BOT_NAMES.filter((n) => !existingNames.has(n));
        const botName =
          availableNames.length > 0
            ? availableNames[Math.floor(Math.random() * availableNames.length)]
            : `BOT-${seat + 1}`;
        existingNames.add(botName);

        const botId = `bot-${randomUUID()}`;
        const bot = ctx.table.addPlayer(botId, botName, seat, false, true);
        this.ledger.recordBuyIn(
          ctx.table.roomCode,
          botId,
          botName,
          bot.chips,
          "buyin",
          bot.chips,
        );
        added += 1;
      }

      if (added === 0) {
        throw new Error("当前没有空座位可添加 Bot");
      }
      ctx.lastActivityAt = Date.now();
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    this.handle<unknown>(socket, "room:remove_bots", (): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      if (!player.isHost) {
        throw new Error("只有房主可以移除 Bot");
      }
      if (ctx.table.isHandInProgress()) {
        throw new Error("请在本手牌结束后再清空 Bot");
      }
      const bots = ctx.table.getOrderedPlayers().filter((p) => p.isBot);
      for (const b of bots) {
        ctx.table.removePlayer(b.playerId);
      }
      ctx.lastActivityAt = Date.now();
      this.broadcastRoom(ctx);
      return { ok: true };
    });

    this.handle<unknown>(socket, "room:get_llm_status", (): LlmStatusAck => {
      this.requireSocketContext(socket);
      return { ok: true, providers: this.llmConfig.getStatus() };
    });

    this.handle<{ configs?: LlmConfigInput[] }>(
      socket,
      "room:set_llm_config",
      (payload): LlmStatusAck => {
        const { player } = this.requireSocketContext(socket);
        if (!player.isHost) {
          throw new Error("只有房主可以配置 API 玩家");
        }
        if (Array.isArray(payload?.configs)) {
          this.llmConfig.update(payload.configs);
        }
        return { ok: true, providers: this.llmConfig.getStatus() };
      },
    );

    this.handle<AddLlmAgentsPayload>(socket, "room:add_llm_agents", (payload): LlmStatusAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      if (!player.isHost) {
        throw new Error("只有房主可以添加 API 玩家");
      }
      if (Array.isArray(payload?.configs) && payload.configs.length > 0) {
        this.llmConfig.update(payload.configs);
      }

      const providers = (Array.isArray(payload?.providers) ? payload.providers : []).filter(
        (p): p is LlmProvider => isLlmProvider(p),
      );
      if (providers.length === 0) {
        throw new Error("请至少选择一个 API 玩家（Claude / OpenAI / DeepSeek）");
      }

      for (const p of providers) {
        if (!this.llmConfig.resolve(p).apiKey) {
          throw new Error(`请先配置 ${llmProviderLabel(p)} 的 API Key`);
        }
      }

      const existingNames = new Set(ctx.table.getOrderedPlayers().map((p) => p.nickname));
      let added = 0;

      for (const provider of providers) {
        const seat = ctx.table.findFirstEmptySeat();
        if (seat === null) break;

        const baseName = llmDefaultNickname(provider);
        let nickname = baseName;
        let suffix = 2;
        while (existingNames.has(nickname)) {
          nickname = `${baseName}-${suffix}`;
          suffix += 1;
        }
        existingNames.add(nickname);

        const botId = `llm-${provider}-${randomUUID()}`;
        const bot = ctx.table.addPlayer(botId, nickname, seat, false, true, provider);
        this.ledger.recordBuyIn(
          ctx.table.roomCode,
          botId,
          nickname,
          bot.chips,
          "buyin",
          bot.chips,
        );
        added += 1;
      }

      if (added === 0) {
        throw new Error("当前没有空座位可添加 API 玩家");
      }
      ctx.lastActivityAt = Date.now();
      this.broadcastRoom(ctx);
      return { ok: true, providers: this.llmConfig.getStatus() };
    });

    // Quick emotes: passed straight on to the room, never part of the table state.
    this.handle<EmotePayload>(socket, "room:emote", (payload): BasicAck => {
      const { ctx, player } = this.requireSocketContext(socket);
      const id = payload?.id;
      if (!isEmoteId(id)) throw new Error("没有这个表情");
      let to: string | undefined;
      if (EMOTES[id].kind === "throw") {
        const target = typeof payload?.to === "string" ? ctx.table.getPlayer(payload.to) : undefined;
        if (!target || target.playerId === player.playerId || target.leaving) {
          throw new Error("请选一位在座的其他玩家");
        }
        to = target.playerId;
      }
      const now = Date.now();
      ctx.emoteTimes ??= new Map();
      const recent = (ctx.emoteTimes.get(player.playerId) ?? []).filter((t) => now - t < EMOTE_WINDOW_MS);
      if (recent.length >= EMOTE_BURST) throw new Error("发得太快了，歇一会儿再发");
      recent.push(now);
      ctx.emoteTimes.set(player.playerId, recent);
      const event: EmoteEvent = { id, from: player.playerId, ...(to ? { to } : {}) };
      this.io.to(ctx.table.roomCode).emit("room:emote", event);
      return { ok: true };
    });

    this.handle<unknown>(
      socket,
      "room:ledger",
      (): { ok: boolean; ledger?: RoomLedgerView } => {
        const { ctx } = this.requireSocketContext(socket);
        const ledger = this.ledger.buildView(
          ctx.table.roomCode,
          ctx.table.getOrderedPlayers(),
        );
        return { ok: true, ledger };
      },
    );

    this.handle<unknown>(
      socket,
      "room:demos",
      (): { ok: boolean; demos: HandDemoSummary[] } => {
        this.requireSocketContext(socket);
        return { ok: true, demos: this.options.demos?.listSummaries() ?? [] };
      },
    );

    this.handle<{ id?: string }>(
      socket,
      "room:demo_get",
      (payload): { ok: boolean; demo: HandDemo } => {
        this.requireSocketContext(socket);
        const id = typeof payload?.id === "string" ? payload.id : "";
        const demo = id ? this.options.demos?.getDemo(id) : undefined;
        if (!demo) {
          throw new Error("回放不存在或已被覆盖（服务器仅保留最近 100 场）");
        }
        return { ok: true, demo };
      },
    );

    socket.on("disconnect", () => {
      this.safely("disconnect", () => {
        const meta = this.socketMeta.get(socket.id);
        if (!meta) return;
        this.socketMeta.delete(socket.id);
        // NOTE: do not touch socket.data here; Socket.IO keeps a reference to it for recovery.

        const ctx = this.rooms.get(meta.roomCode);
        if (!ctx) return;

        // Only mark disconnected if this socket is still the active socket for that player
        if (ctx.playerSockets.get(meta.playerId) === socket.id) {
          ctx.playerSockets.delete(meta.playerId);
          const player = ctx.table.getPlayer(meta.playerId);
          if (player) {
            player.connected = false;
            this.broadcastRoom(ctx);
          }
        }
      });
    });
  }

  /**
   * Who sits down: a personal account under its own name, or a guest under the nickname they typed
   * (accounts off, or signed in through a shared entrance).
   */
  private seatIdentity(socket: Socket, rawNickname: unknown): SeatIdentity {
    const user = identityOf(socket).user;
    if (user && !user.isShared) {
      return { nickname: user.name, userId: user.id, avatar: user.avatar, color: user.color };
    }
    const check = this.options.guestName ?? sanitizeNickname;
    const nickname = check(rawNickname);
    return user ? { nickname, guest: true } : { nickname };
  }

  /** Takes a player off the table for good: their tokens stop working; an empty room closes. */
  private removeSeat(ctx: RoomContext, playerId: string, preferHostId?: string): void {
    for (const [tok, pId] of ctx.sessions.entries()) {
      if (pId === playerId) ctx.sessions.delete(tok);
    }
    ctx.playerSockets.delete(playerId);
    ctx.table.removePlayer(playerId, preferHostId);
    ctx.lastActivityAt = Date.now();

    const hasHuman = ctx.table
      .getOrderedPlayers()
      .some((p) => !p.isBot && !p.leaving);
    if (!hasHuman) {
      if (ctx.table.roomCode === DEFAULT_ROOM_CODE) {
        this.resetDefaultRoom(ctx);
      } else {
        this.clearRoomTimers(ctx);
        this.rooms.delete(ctx.table.roomCode);
      }
      this.scheduleSave();
      this.broadcastRoomList();
    } else {
      // The room list goes to every page in the lobby, the one that just left included.
      this.syncTimersAfterStateChange(ctx);
      this.broadcastRoom(ctx);
    }
  }

  /**
   * A signed-in page with no room session of its own (signed in again, another browser) asks, on
   * its first connection, for its account's seat. If that seat is sitting empty (nobody connected
   * to it), put the page back on it and hand over a session for it, so signing in again brings
   * you back to your game. A seat another device is using is left alone: the lobby offers to
   * take it over instead.
   */
  private claimEmptySeat(socket: Socket): void {
    const account = seatOwner(socket);
    if (!account) return;
    let found: { ctx: RoomContext; player: InternalPlayer } | undefined;
    for (const ctx of this.rooms.values()) {
      const code=ctx.table.roomCode;
      if(socket.data?.blockedMatches?.includes(code)||(socket.data?.resumeOnly && socket.data.resumeOnly!==code))continue;
      const player = ctx.table.getOrderedPlayers().find((p) => p.userId === account.id && !p.leaving);
      if (!player || player.connected || ctx.playerSockets.has(player.playerId)) continue;
      if (!found || ctx.lastActivityAt > found.ctx.lastActivityAt) found = { ctx, player };
    }
    if (!found) return;
    const { ctx, player } = found;
    const sessionToken = randomBytes(24).toString("hex");
    ctx.sessions.set(sessionToken, player.playerId);
    player.connected = true;
    player.avatar = account.avatar;
    player.color = account.color;
    ctx.lastActivityAt = Date.now();
    this.bindSocketToPlayer(socket, ctx, player.playerId);
    const resumed: ResumedEvent = {
      roomCode: ctx.table.roomCode,
      playerId: player.playerId,
      sessionToken,
      nickname: player.nickname,
    };
    socket.emit("room:resumed", resumed);
    this.broadcastRoom(ctx);
  }

  /** Puts a returning page back on its seat (room:reconnect, or the handshake's resume). */
  private reattach(socket: Socket, payload: ReconnectPayload | undefined): AuthSessionAck {
    const roomCode = (payload?.roomCode ?? "").trim().toUpperCase();
    const token = payload?.sessionToken ?? "";
    const ctx = this.rooms.get(roomCode);
    if (!ctx) {
      throw new Error("房间已关闭或不存在");
    }
    const playerId = ctx.sessions.get(token);
    if (!playerId) {
      throw new Error("重连凭证已失效");
    }
    const player = ctx.table.getPlayer(playerId);
    if (!player || player.leaving) {
      throw new Error("玩家已离开房间");
    }
    // An account's seat is only ever its own (not even a shared entrance on the same device).
    const owner = seatOwner(socket);
    if (identityOf(socket).user && player.userId && player.userId !== owner?.id) {
      throw new Error("这个座位属于另一个账号");
    }
    // A seat taken before accounts were turned on now belongs to whoever holds its token.
    if (owner && !player.userId && !player.guest) player.userId = owner.id;
    if (owner && player.userId === owner.id) {
      player.avatar = owner.avatar;
      player.color = owner.color;
    }
    // Already back on it through this connection (handshake resume, recovery): nothing to redo.
    const bound = this.socketMeta.get(socket.id);
    if (bound?.roomCode === roomCode && bound.playerId === playerId && player.connected) {
      return { ok: true, roomCode, playerId, sessionToken: token };
    }

    player.connected = true;
    ctx.lastActivityAt = Date.now();
    this.bindSocketToPlayer(socket, ctx, playerId);
    this.broadcastRoom(ctx);
    return { ok: true, roomCode, playerId, sessionToken: token };
  }

  private restoreRecoveredSocket(socket: Socket): void {
    const data = socket.data as SocketData;
    if (!data?.roomCode || !data.playerId) return;
    const ctx = this.rooms.get(data.roomCode);
    const player = ctx?.table.getPlayer(data.playerId);
    if (!ctx || !player || player.leaving) {
      socket.data = identityOf(socket);
      return;
    }
    // Still holding a valid session? (A kick or leave deletes the player's session tokens.)
    const hasSession = Array.from(ctx.sessions.values()).includes(player.playerId);
    if (!hasSession) {
      socket.data = identityOf(socket);
      return;
    }
    // Another tab/device took over meanwhile: don't steal the seat back silently.
    const current = ctx.playerSockets.get(player.playerId);
    if (current && current !== socket.id && this.io.sockets.sockets.has(current)) {
      socket.data = identityOf(socket);
      socket.emit("room:replaced", { reason: "你的账号已在其他标签页或设备重连" });
      return;
    }

    player.connected = true;
    ctx.lastActivityAt = Date.now();
    this.bindSocketToPlayer(socket, ctx, player.playerId);
    this.broadcastRoom(ctx);
  }

  private bindSocketToPlayer(
    socket: Socket,
    ctx: RoomContext,
    playerId: string,
  ): void {
    // Unbind previous socket if player reconnected from another tab
    const prevSocketId = ctx.playerSockets.get(playerId);
    if (prevSocketId && prevSocketId !== socket.id) {
      this.socketMeta.delete(prevSocketId);
      const prevSock = this.io.sockets.sockets.get(prevSocketId);
      if (prevSock) {
        prevSock.leave(ctx.table.roomCode);
        prevSock.data = identityOf(prevSock);
        prevSock.emit("room:replaced", {
          reason: "你的账号已在其他标签页或设备重连",
        });
      }
    }

    this.unbindSocket(socket);
    ctx.playerSockets.set(playerId, socket.id);
    this.socketMeta.set(socket.id, {
      roomCode: ctx.table.roomCode,
      playerId,
    });
    socket.data = { ...identityOf(socket), roomCode: ctx.table.roomCode, playerId } satisfies SocketData;
    socket.join(ctx.table.roomCode);
  }

  private unbindSocket(socket: Socket): void {
    const prev = this.socketMeta.get(socket.id);
    if (prev) {
      socket.leave(prev.roomCode);
      this.socketMeta.delete(socket.id);
    }
    socket.data = identityOf(socket);
  }

  private requireSocketContext(socket: Socket) {
    const meta = this.socketMeta.get(socket.id);
    if (!meta) {
      throw new Error("你尚未加入任何房间");
    }
    const ctx = this.rooms.get(meta.roomCode);
    if (!ctx) {
      throw new Error("房间不存在");
    }
    const player = ctx.table.getPlayer(meta.playerId);
    if (!player) {
      throw new Error("玩家状态无效");
    }
    return { ctx, player };
  }

  /** Ends the match with a settlement, and counts it in the season. */
  private concludeMatch(ctx: RoomContext, reason: Parameters<PokerTable["concludeMatch"]>[0]): void {
    ctx.table.concludeMatch(reason);
    this.options.seasons?.recordMatch(ctx.table.takeSeasonResults());
  }

  /** A player changed their avatar or colour: their seats (and open connections) show it now. */
  public applyProfile(user: PublicUser): void {
    for (const sock of this.io.sockets.sockets.values()) {
      const data = sock.data as SocketData;
      if (data.user?.id === user.id) data.user = { ...data.user, avatar: user.avatar, color: user.color };
    }
    for (const ctx of this.rooms.values()) {
      let changed = false;
      for (const p of ctx.table.getOrderedPlayers()) {
        if (p.userId === user.id && (p.avatar !== user.avatar || p.color !== user.color)) {
          p.avatar = user.avatar;
          p.color = user.color;
          changed = true;
        }
      }
      if (changed) this.broadcastRoom(ctx);
    }
  }

  private syncTimersAfterStateChange(ctx: RoomContext): void {
    const { table } = ctx;
    const activePlayerPreview =
      table.activeSeat !== null ? table.playersBySeat.get(table.activeSeat) : undefined;
    const pendingSettlement = table.shouldSettleAfterHand();
    const bustedHumanWaiting =
      table.config.allowRebuy &&
      table
        .getOrderedPlayers()
        .some((p) => !p.isBot && !p.leaving && p.chips <= 0);
    const settlePausedBusted =
      table.street === "showdown" &&
      table.phase === "paused" &&
      Boolean(pendingSettlement) &&
      !bustedHumanWaiting;
    const key =
      table.street === "showdown" || table.street === "waiting"
        ? `${table.handNumber}:${table.turnSeq}:${table.street}:${table.phase}:${settlePausedBusted ? pendingSettlement : "hold"}`
        : `${table.handNumber}:${table.turnSeq}:${table.street}:${activePlayerPreview?.away ? "away" : activePlayerPreview?.llmProvider ? "llm" : "human"}`;
    if (ctx.timerKey === key) return;

    this.clearRoomTimers(ctx);
    ctx.timerKey = key;

    if (table.street === "waiting") {
      table.turnDeadline = null;
      return;
    }

    if (table.street === "showdown") {
      table.turnDeadline = null;
      if (table.phase === "playing" || settlePausedBusted) {
        this.scheduleNextHand(ctx);
      }
      return;
    }

    const expectedSeq = table.turnSeq;

    // All-in runout in progress (activeSeat is null while street is preflop/flop/turn/river)
    if (table.activeSeat === null) {
      table.turnDeadline = null;
      ctx.runoutTimer = setTimeout(() => {
        this.safely("runout", () => {
          if (table.turnSeq !== expectedSeq) return;
          table.advanceRunoutStreet();
          this.syncTimersAfterStateChange(ctx);
          this.broadcastRoom(ctx);
        });
      }, RUNOUT_STEP_MS);
      return;
    }

    const activePlayer = table.playersBySeat.get(table.activeSeat);
    if (!activePlayer) {
      table.turnDeadline = null;
      return;
    }

    // Temporarily away human ("暂离游戏"): check for free if possible, otherwise fold.
    if (!activePlayer.isBot && activePlayer.away) {
      table.turnDeadline = null;
      ctx.autoActTimer = setTimeout(() => {
        this.safely("awayAutoAct", () => {
          if (table.turnSeq !== expectedSeq) return;
          const p = table.playersBySeat.get(activePlayer.seatIndex);
          if (!p || p.playerId !== activePlayer.playerId || !p.away) return;
          const avail = table.getAvailableActions(p.playerId);
          if (!avail) return;

          table.act(p.playerId, avail.canCheck ? "check" : "fold");
          ctx.lastActivityAt = Date.now();
          this.syncTimersAfterStateChange(ctx);
          this.broadcastRoom(ctx);
        });
      }, this.preActionDelayMs);
      return;
    }

    // Automated seat turn: LLM API players run their own external API pipeline, completely separate from BotPlayer.
    if (activePlayer.isBot) {
      if (activePlayer.llmProvider) {
        const provider = activePlayer.llmProvider;
        const delayMs = this.options.botDelayMs ?? 300;
        const abort = new AbortController();
        ctx.llmAbort = abort;
        table.turnDeadline = null;
        ctx.autoActTimer = setTimeout(() => {
          void this.runLlmTurn(ctx, activePlayer.seatIndex, activePlayer.playerId, provider, expectedSeq, abort);
        }, delayMs);
        return;
      }

      const delayMs = this.options.botDelayMs ?? 500 + Math.floor(Math.random() * 350);
      table.turnDeadline = null;
      ctx.autoActTimer = setTimeout(() => {
        this.safely("bot", () => {
          if (table.turnSeq !== expectedSeq) return;
          const bot = table.playersBySeat.get(activePlayer.seatIndex);
          if (!bot || bot.playerId !== activePlayer.playerId) return;
          const avail = table.getAvailableActions(bot.playerId);
          if (!avail) return;

          const decision = decideBotAction({
            nickname: bot.nickname,
            holeCards: bot.holeCards,
            communityCards: table.communityCards,
            avail,
            totalPot: table.totalPot,
            bigBlind: table.currentBigBlind,
            chips: bot.chips,
            raisesThisStreet: table.streetRaiseVersion - 1,
          });
          table.act(bot.playerId, decision.type, decision.amount);
          this.syncTimersAfterStateChange(ctx);
          this.broadcastRoom(ctx);
        });
      }, delayMs);
      return;
    }

    // Human turn: the displayed deadline is exact; the server enforces it only after a grace
    // window so a last-second click that is still in flight (high RTT) is honoured.
    const timeoutSec = table.config.actionTimeoutSec;
    if (timeoutSec > 0) {
      table.turnDeadline = Date.now() + timeoutSec * 1000;
      ctx.turnTimer = setTimeout(() => {
        this.safely("turnTimeout", () => {
          if (table.turnSeq !== expectedSeq) return;
          const p = table.playersBySeat.get(activePlayer.seatIndex);
          if (!p || p.playerId !== activePlayer.playerId) return;
          const avail = table.getAvailableActions(p.playerId);
          if (!avail) return;

          table.addLog(`${p.nickname} 操作超时`, "system");
          table.act(p.playerId, avail.canCheck ? "check" : "fold");
          this.syncTimersAfterStateChange(ctx);
          this.broadcastRoom(ctx);
        });
      }, timeoutSec * 1000 + this.turnGraceMs);
    } else {
      table.turnDeadline = null;
    }

    // Pre-selected action: execute it server-side right away (no round trip to the client).
    if (activePlayer.preAction) {
      ctx.autoActTimer = setTimeout(() => {
        this.safely("preAction", () => {
          if (table.turnSeq !== expectedSeq) return;
          const decision = table.takePreActionDecision(activePlayer.playerId);
          if (!decision) {
            // Pre-action no longer applies: the player decides manually; tell them it was cleared.
            this.emitStateTo(ctx, activePlayer.playerId);
            return;
          }
          table.act(activePlayer.playerId, decision.type, decision.amount);
          ctx.lastActivityAt = Date.now();
          this.syncTimersAfterStateChange(ctx);
          this.broadcastRoom(ctx);
        });
      }, this.preActionDelayMs);
    }
  }

  private scheduleNextHand(ctx: RoomContext, overrideDelayMs?: number): void {
    if (ctx.nextHandTimer) clearTimeout(ctx.nextHandTimer);
    const bustedHumanWaiting =
      ctx.table.config.allowRebuy &&
      ctx.table
        .getOrderedPlayers()
        .some((p) => !p.isBot && !p.leaving && p.chips <= 0);
    const preReason = ctx.table.shouldSettleAfterHand();
    const fastEnd =
      Boolean(preReason) &&
      (!ctx.table.config.allowRebuy || !bustedHumanWaiting);
    const baseDelayMs = fastEnd
      ? Math.min(this.nextHandDelayMs, 3600)
      : this.nextHandDelayMs;
    const delayMs = overrideDelayMs ?? baseDelayMs;
    ctx.nextHandAt = Date.now() + delayMs;
    ctx.nextHandTimer = setTimeout(() => {
      this.safely("nextHand", () => {
        ctx.nextHandAt = undefined;
        const settleReason = ctx.table.shouldSettleAfterHand();
        const canAutoSettlePausedBusted =
          ctx.table.phase === "paused" && Boolean(settleReason);
        if (
          (ctx.table.phase !== "playing" && !canAutoSettlePausedBusted) ||
          ctx.table.street !== "showdown"
        ) {
          return;
        }
        // The host's end rule is met (enough players out, or only one left): settle the match.
        if (settleReason) {
          this.concludeMatch(ctx, settleReason);
          this.syncTimersAfterStateChange(ctx);
          this.broadcastRoom(ctx);
          return;
        }
        if (ctx.table.getEligibleCount() < 2) {
          ctx.table.phase = "lobby";
          ctx.table.street = "waiting";
          ctx.table.addLog("可用筹码玩家不足 2 人，暂停等待补码或新玩家加入", "system");
          this.syncTimersAfterStateChange(ctx);
          this.broadcastRoom(ctx);
          return;
        }
        try {
          ctx.table.startHand();
        } catch (err) {
          ctx.table.phase = "lobby";
          ctx.table.street = "waiting";
          ctx.table.addLog(
            err instanceof Error ? err.message : "无法自动开始下一局",
            "system",
          );
        }
        this.syncTimersAfterStateChange(ctx);
        this.broadcastRoom(ctx);
      });
    }, delayMs);
  }

  private async runLlmTurn(
    ctx: RoomContext,
    seatIndex: number,
    playerId: string,
    provider: LlmProvider,
    expectedSeq: number,
    abort: AbortController,
  ): Promise<void> {
    const { table } = ctx;
    if (this.stopped || abort.signal.aborted || table.turnSeq !== expectedSeq) return;
    const bot = table.playersBySeat.get(seatIndex);
    if (!bot || bot.playerId !== playerId || bot.llmProvider !== provider) return;
    const avail = table.getAvailableActions(bot.playerId);
    if (!avail) return;

    const view = table.toPlayerView(bot.playerId);
    const llmCtx: LlmDecisionContext = {
      provider,
      nickname: bot.nickname,
      seatIndex: bot.seatIndex,
      holeCards: [...bot.holeCards],
      communityCards: [...table.communityCards],
      street: table.street,
      handNumber: table.handNumber,
      smallBlind: table.currentSmallBlind,
      bigBlind: table.currentBigBlind,
      totalPot: table.totalPot,
      currentHighestBet: table.currentHighestBet,
      dealerSeat: table.dealerSeat,
      sbSeat: table.sbSeat,
      bbSeat: table.bbSeat,
      players: view.players,
      recentLogs: view.logs,
      avail,
      chips: bot.chips,
    };

    try {
      const decision = await this.llmDecider(llmCtx, this.llmConfig, {
        timeoutMs: this.options.llmTimeoutMs,
        signal: abort.signal,
      });
      if (this.stopped || abort.signal.aborted || table.turnSeq !== expectedSeq) return;
      const latest = table.playersBySeat.get(seatIndex);
      if (!latest || latest.playerId !== playerId) return;

      table.act(latest.playerId, decision.type, decision.amount);
      if (ctx.llmAbort === abort) ctx.llmAbort = undefined;
      this.syncTimersAfterStateChange(ctx);
      this.broadcastRoom(ctx);
    } catch (err) {
      if (this.stopped || abort.signal.aborted || table.turnSeq !== expectedSeq) return;
      const latest = table.playersBySeat.get(seatIndex);
      if (!latest || latest.playerId !== playerId) return;
      const latestAvail = table.getAvailableActions(latest.playerId);
      if (!latestAvail) return;

      const reason = err instanceof Error ? err.message : "未知错误";
      console.warn(`[LlmAgent] ${latest.nickname} fallback:`, reason);
      const fallbackAction = latestAvail.canCheck ? "check" : "fold";
      table.addLog(
        `${latest.nickname} API 异常（${reason}），已自动${fallbackAction === "check" ? "过牌" : "弃牌"}`,
        "system",
      );
      table.act(latest.playerId, fallbackAction);
      if (ctx.llmAbort === abort) ctx.llmAbort = undefined;
      this.syncTimersAfterStateChange(ctx);
      this.broadcastRoom(ctx);
    }
  }

  private clearRoomTimers(ctx: RoomContext): void {
    if (ctx.llmAbort) {
      ctx.llmAbort.abort();
      ctx.llmAbort = undefined;
    }
    for (const key of ["turnTimer", "autoActTimer", "runoutTimer", "nextHandTimer"] as const) {
      const t = ctx[key];
      if (t) {
        clearTimeout(t);
        ctx[key] = undefined;
      }
    }
    ctx.nextHandAt = undefined;
    ctx.timerKey = undefined;
  }

  private emitStateTo(ctx: RoomContext, playerId: string): void {
    const socketId = ctx.playerSockets.get(playerId);
    if (!socketId) return;
    const sock = this.io.sockets.sockets.get(socketId);
    if (sock) {
      sock.emit("room:state", ctx.table.toPlayerView(playerId));
    }
  }

  private broadcastRoom(ctx: RoomContext): void {
    for (const playerId of ctx.playerSockets.keys()) {
      this.safely("broadcast", () => this.emitStateTo(ctx, playerId));
    }
    this.broadcastRoomList();
    // Every change to a table goes out through here: save it too.
    this.scheduleSave();
  }

  public listRooms(): RoomListItem[] {
    const items: RoomListItem[] = [...this.remoteRows()];
    for (const ctx of this.rooms.values()) {
      const players = ctx.table.getOrderedPlayers().filter((p) => !p.leaving);
      const humanCount = players.filter((p) => !p.isBot).length;
      const botCount = players.filter((p) => p.isBot).length;
      items.push({
        roomCode: ctx.table.roomCode,
        isDefault: ctx.table.roomCode === DEFAULT_ROOM_CODE,
        playerCount: players.length,
        humanCount,
        botCount,
        maxPlayers: ctx.table.config.maxPlayers,
        smallBlind: ctx.table.currentSmallBlind,
        bigBlind: ctx.table.currentBigBlind,
        startingChips: ctx.table.config.startingChips,
        hasPassword: Boolean(ctx.password),
        phase: ctx.table.phase,
        handNumber: ctx.table.handNumber,
        playerNames: players.map((p) => p.nickname),
      });
    }
    items.sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      if (a.humanCount !== b.humanCount) return b.humanCount - a.humanCount;
      return a.roomCode.localeCompare(b.roomCode);
    });
    return items;
  }

  private broadcastRoomList(): void {
    const rooms = this.listRooms();
    for (const [socketId, sock] of this.io.sockets.sockets) {
      if (!this.socketMeta.has(socketId)) {
        sock.emit("room:list", rooms);
      }
    }
  }

  private ensureDefaultRoom(): void {
    if (this.rooms.has(DEFAULT_ROOM_CODE)) return;
    const table = new PokerTable(
      DEFAULT_ROOM_CODE,
      { ...DEFAULT_ROOM_CONFIG, hasPassword: false },
      this.tableHooks(DEFAULT_ROOM_CODE),
    );
    table.addLog("默认房间已就绪，欢迎固定开黑好友直接入座", "system");
    this.rooms.set(DEFAULT_ROOM_CODE, {
      table,
      password: undefined,
      sessions: new Map(),
      playerSockets: new Map(),
      lastActivityAt: Date.now(),
    });
  }

  private resetDefaultRoom(ctx: RoomContext): void {
    this.clearRoomTimers(ctx);
    // The host's rules carry over (every field, so new ones are not forgotten); the password does not.
    const table = new PokerTable(
      DEFAULT_ROOM_CODE,
      { ...ctx.table.config, hasPassword: false },
      this.tableHooks(DEFAULT_ROOM_CODE),
    );
    table.addLog("所有玩家已离开，默认房间已重置等待下一局", "system");
    this.rooms.set(DEFAULT_ROOM_CODE, {
      table,
      password: undefined,
      sessions: new Map(),
      playerSockets: new Map(),
      lastActivityAt: Date.now(),
    });
  }

  private tableHooks(roomCode: string): TableHooks {
    return {
      stepByStepRunout: true,
      onHandFinished: (evt) => {
        this.ledger.appendEntry(roomCode, {
          type: "hand_result",
          handNumber: evt.handNumber,
          summary: evt.summary,
          deltas: evt.deltas,
        });
        if (evt.replay) {
          this.options.demos?.addDemo(evt.replay);
        }
        this.options.seasons?.recordHand(evt.seasonHands);
      },
    };
  }

  // ---- Surviving restarts ------------------------------------------------------------------

  private snapshotRooms(): RoomSnapshot[] {
    return [...this.rooms.values()].map((ctx) => ({
      table: ctx.table.toSnapshot(),
      password: ctx.password,
      sessions: [...ctx.sessions.entries()],
      lastActivityAt: ctx.lastActivityAt,
    }));
  }

  /** Saves soon (at most once per SAVE_THROTTLE_MS), so a crash loses at most a second. */
  private scheduleSave(): void {
    const store = this.options.store;
    if (!store || this.stopped || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      this.safely("saveRooms", () => void store.save(this.snapshotRooms()));
    }, SAVE_THROTTLE_MS);
    this.saveTimer.unref();
  }

  /**
   * Shutdown: tell everyone we'll be right back, then save every room as it is right now.
   * After this the manager no longer saves.
   */
  public async saveForShutdown(): Promise<void> {
    const store = this.options.store;
    this.io.emit("server:restarting");
    this.stopped = true;
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    if (!store) return;
    await store.idle();
    store.saveSync(this.snapshotRooms());
    console.log(`[RoomManager] saved ${this.rooms.size} room(s) for restart`);
  }

  /**
   * Brings back the rooms of the previous run, hand in progress included. Players are offline
   * until their clients reconnect (they do so on their own, with their session token); the
   * table's timers restart from the current state, so the player to act gets a fresh clock.
   */
  private restoreRooms(store: RoomStore): void {
    const saved = store.load();
    if (!saved) return;
    this.loadSnapshots(saved.rooms);
    const downSec = saved.savedAt ? Math.round((Date.now() - saved.savedAt) / 1000) : "?";
    console.log(`[RoomManager] restored ${this.rooms.size} room(s), saved ${downSec}s ago`);
  }

  private loadSnapshots(rows: RoomSnapshot[]) {
    for (const r of rows) {
      this.safely("restoreRoom", () => {
        const code = r.table.roomCode;
        const table = PokerTable.fromSnapshot(r.table, this.tableHooks(code));
        for (const p of table.getOrderedPlayers()) {
          if (!p.isBot) p.connected = false;
        }
        if (table.getOrderedPlayers().length > 0) {
          table.addLog("服务器已更新重启，牌局已恢复", "system");
        }
        const ctx: RoomContext = {
          table,
          password: r.password,
          sessions: new Map(r.sessions),
          playerSockets: new Map(),
          lastActivityAt: r.lastActivityAt || Date.now(),
        };
        this.rooms.set(code, ctx);
        this.syncTimersAfterStateChange(ctx);
      });
    }

  }

  private pruneIdleRooms(): void {
    const now = Date.now();
    let changed = false;
    for (const [code, ctx] of this.rooms.entries()) {
      const hasConnectedHuman = ctx.table
        .getOrderedPlayers()
        .some((p) => !p.isBot && p.connected);
      if (!hasConnectedHuman && now - ctx.lastActivityAt > ROOM_IDLE_TTL_MS) {
        if (code === DEFAULT_ROOM_CODE) {
          if (ctx.table.getOrderedPlayers().length > 0) {
            this.resetDefaultRoom(ctx);
            changed = true;
          }
        } else {
          this.clearRoomTimers(ctx);
          this.rooms.delete(code);
          changed = true;
        }
      }
    }
    if (changed) {
      this.scheduleSave();
      this.broadcastRoomList();
    }
  }

  shard = "";
  reserved = new Set<string>();
  remoteRows: () => RoomListItem[] = () => [];

  public checkpoint() {
    return this.snapshotRooms().map(row => ({
      ...row, code: row.table.roomCode, ledger: this.ledger.snapshot(row.table.roomCode)
    }));
  }

  public recover(rows: ReturnType<RoomManager["checkpoint"]>) {
    for (const row of rows) {
      if (this.rooms.has(row.code) || row.code !== row.table.roomCode) throw Error("Duplicate room");
      if (row.ledger) this.ledger.restore(row.code,row.ledger);
    }
    this.loadSnapshots(rows);
    this.ensureDefaultRoom();
    if (rows.some(row => !this.rooms.has(row.code))) throw Error("Incomplete recovery");
  }

  private generateRoomCode(): string {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    for (let attempt = 0; attempt < 20; attempt++) {
      let code = this.shard;
      for (let i = code.length; i < 6; i++) {
        code += chars[Math.floor(Math.random() * chars.length)];
      }
      if (!this.rooms.has(code) && !this.reserved.has(code)) return code;
    }
    throw new Error("Room code space exhausted");
  }
}

/** Who sits down (see RoomManager.seatIdentity). */
interface SeatIdentity {
  nickname: string;
  userId?: string;
  guest?: true;
  avatar?: string;
  color?: PublicUser["color"];
}

function seatAs(player: InternalPlayer, who: SeatIdentity): void {
  if (who.userId) player.userId = who.userId;
  if (who.guest) player.guest = true;
  if (who.avatar) player.avatar = who.avatar;
  if (who.color) player.color = who.color;
}

function sanitizeNickname(raw?: unknown): string {
  const name = (typeof raw === "string" ? raw : "").trim().slice(0, 16);
  if (!name) {
    throw new Error("请输入玩家昵称");
  }
  return name;
}

/** Errors thrown by game rules (Chinese user-facing messages) are expected; don't log them. */
function isRuleViolation(err: unknown): boolean {
  return err instanceof Error && /[一-龥]/.test(err.message);
}

function toErrorMsg(err: unknown): string {
  return err instanceof Error && /[一-龥]/.test(err.message)
    ? err.message
    : "操作失败";
}
