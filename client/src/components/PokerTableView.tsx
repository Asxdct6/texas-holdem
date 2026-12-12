import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  Bot,
  Check,
  Coffee,
  Coins,
  Copy,
  Ellipsis,
  Eye,
  Film,
  Flag,
  GripHorizontal,
  History,
  LogOut,
  PaintBucket,
  Palette,
  Pause,
  Play,
  Plus,
  Minus,
  ScrollText,
  Settings,
  Smile,
  Sparkles,
  Square,
  Trash2,
  Trophy,
  Wifi,
  WifiOff,
} from "lucide-react";
import type {
  ActionType,
  AddLlmAgentsPayload,
  BasicAck,
  EmoteId,
  EmotePayload,
  HandDemo,
  HandDemoSummary,
  LlmConfigInput,
  LlmProviderStatus,
  PreAction,
  RoomConfig,
  RoomLedgerView,
  RoomStateView,
} from "@holdem/shared";
import { PlayingCard } from "./PlayingCard";
import { chipUnitFor, raiseGrid } from "./betSizing";
import { SeatBadge, type SeatMotion, type TurnClock } from "./SeatBadge";
import { Enter } from "./fx/Enter";
import { Haptic } from "./Haptic";
import { RollingNumber } from "./fx/RollingNumber";
import {
  TableFx,
  type Point,
  type SeatGeometry,
  type TableGeometry,
} from "./fx/TableFx";
import { FX, computeTransition, dealOrder } from "./fx/timeline";
import { LedgerModal } from "./LedgerModal";
import { LlmAgentsModal } from "./LlmAgentsModal";
import { MatchSettlementModal } from "./MatchSettlementModal";
import { NetBadge } from "./NetPanel";
import { ReplayModal } from "./ReplayModal";
import { SettingsModal } from "./SettingsModal";
import {
  EmoteLayer,
  EmotePicker,
  loadEmotesMuted,
  saveEmotesMuted,
  showEmote,
  useEmoteThrottle,
} from "./Emotes";
import { colorStyle, leaderColor, withAlpha } from "../theme";
import { sfx } from "../utils/sound";
import { buzz, useTurnAlert, useWakeLock } from "../utils/attention";
import { VolumeSlider, useSoundSettings } from "./SoundControl";
import { chipIntensity, useTableSounds } from "./fx/useTableSounds";
import { serverNow } from "../net";
import { shareableUrl } from "../site";

interface PokerTableViewProps {
  state: RoomStateView;
  socketConnected: boolean;
  /** Pings are failing although the socket still looks connected. */
  netDegraded: boolean;
  /** The server said it is restarting (a deploy); it comes back with the rooms. */
  serverRestarting: boolean;
  rttMs: number | null;
  onStartGame: (afterHand: number) => void;
  onStopGame: () => void;
  onEndMatch: () => void;
  onSetPaused: (paused: boolean) => void;
  onSetAway: (away: boolean) => void;
  onRevealHand: (reveal: boolean) => void;
  onAction: (
    type: ActionType,
    amount: number | undefined,
    turnSeq: number,
  ) => Promise<BasicAck | null>;
  onPreAction: (preAction: PreAction | null) => Promise<BasicAck | null>;
  onRebuy: (amount?: number) => void;
  onAddBots: (count: number) => void;
  onRemoveBots: () => void;
  onUpdateConfig: (
    patch: Partial<Omit<RoomConfig, "hasPassword">> & {
      password?: string | null;
    },
  ) => void;
  onKick: (playerId: string) => void;
  /** A site admin: may remove anyone at any time (the host included). */
  isAdmin?: boolean;
  /** Move to an empty seat (between hands). */
  onChangeSeat: (seatIndex: number) => void;
  onLeave: () => void;
  onFetchLedger: () => Promise<RoomLedgerView | null>;
  onFetchDemos: () => Promise<HandDemoSummary[]>;
  onFetchDemo: (id: string) => Promise<HandDemo | null>;
  onFetchLlmStatus: () => Promise<LlmProviderStatus[] | null>;
  onSaveLlmConfig: (configs: LlmConfigInput[]) => Promise<LlmProviderStatus[] | null>;
  onAddLlmAgents: (payload: AddLlmAgentsPayload) => Promise<boolean>;
  onEmote: (payload: EmotePayload) => Promise<BasicAck | null>;
  /** The season leaderboard (accounts on). */
  onOpenSeason?: () => void;
}

// Hand-tuned ergonomic seat coordinates [xPct, yPct] for 2..9 players
// Index 0 is always the local player anchored at bottom-center; subsequent seats proceed clockwise.
const SEAT_LAYOUTS: Record<number, Array<[number, number]>> = {
  2: [
    [50, 88],
    [50, 11],
  ],
  3: [
    [50, 88],
    [16, 28],
    [84, 28],
  ],
  4: [
    [50, 88],
    [12, 50],
    [50, 11],
    [88, 50],
  ],
  5: [
    [50, 88],
    [13, 64],
    [24, 16],
    [76, 16],
    [87, 64],
  ],
  6: [
    [50, 88],
    [12, 68],
    [12, 29],
    [50, 11],
    [88, 29],
    [88, 68],
  ],
  7: [
    [50, 88],
    [15, 73],
    [10, 39],
    [29, 12],
    [71, 12],
    [90, 39],
    [85, 73],
  ],
  8: [
    [50, 88],
    [16, 76],
    [9, 47],
    [19, 17],
    [50, 10],
    [81, 17],
    [91, 47],
    [84, 76],
  ],
  9: [
    [50, 88],
    [18, 78],
    [9, 53],
    [14, 23],
    [36, 10],
    [64, 10],
    [86, 23],
    [91, 53],
    [82, 78],
  ],
};

const STREET_LABELS: Record<RoomStateView["street"], string> = {
  waiting: "等待开局",
  preflop: "翻前 (Pre-Flop)",
  flop: "翻牌圈 (Flop)",
  turn: "转牌圈 (Turn)",
  river: "河牌圈 (River)",
  showdown: "摊牌结算 (Showdown)",
};

const DECK_COLOR_KEY = "holdem_four_color_v1";

function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return matches;
}

/** "0": the felt stays classic green instead of following the chip leader's colour. */
const FELT_FOLLOW_KEY = "holdem_felt_follow_v1";
const PANEL_MODE_KEY = "holdem_panel_mode_v1";
const PANEL_FLOAT_POS_KEY = "holdem_panel_float_pos_v1";
/** The floating panel's width (px), set by dragging its left edge. */
const PANEL_FLOAT_WIDTH_KEY = "holdem_panel_float_width_v1";
const FLOAT_WIDTH_DEFAULT = 500;
const FLOAT_WIDTH_MIN = 440;
const FLOAT_WIDTH_MAX = 720;

type PanelMode = "float" | "bottom" | "right";

/** Screens the action panel docks beside the table by default: wide ones and landscape phones. */
const DOCK_QUERY =
  "(min-width: 1024px), (orientation: landscape) and (min-width: 768px), (orientation: landscape) and (min-width: 640px) and (max-height: 600px)";
/** Narrower than this, the panel always sits under the table (no room beside it, nor to float). */
const WIDE_QUERY = "(min-width: 640px)";
/** Computers (a mouse or trackpad): the panel floats by default, covering a corner of the felt. */
const DESKTOP_QUERY = "(hover: hover) and (pointer: fine)";

/** An action as sent: enough to send it again after the link dropped (see unansweredRef). */
interface SentAction {
  type: ActionType;
  amount?: number;
  turnSeq: number;
  handNumber: number;
  label: string;
}

/** Is the turn this action was made on still ours, with that action still open? */
function stillOurTurn(state: RoomStateView, sent: SentAction, away: boolean): boolean {
  const a = state.availableActions;
  if (!a || away || state.myPreAction) return false;
  if (state.handNumber !== sent.handNumber || state.turnSeq !== sent.turnSeq) return false;
  switch (sent.type) {
    case "fold":
      return a.canFold;
    case "check":
      return a.canCheck;
    case "call":
      return a.canCall;
    case "bet":
      return a.canBet;
    case "raise":
      return a.canRaise;
  }
}

/**
 * Quick sizes. Pot fractions use standard pot-sized-raise maths. "N倍" raises to N times the
 * bet being faced: preflop that is N big blinds (an open), after an open it is the usual 3-bet
 * size; shown only when there is a bet to raise.
 */
type BetPreset =
  | { label: string; kind: "pot"; fraction: number }
  | { label: string; kind: "times"; times: number }
  | { label: string; kind: "allin" };

const BET_PRESETS: BetPreset[] = [
  { label: "1/4池", kind: "pot", fraction: 0.25 },
  { label: "1/2池", kind: "pot", fraction: 0.5 },
  { label: "3/4池", kind: "pot", fraction: 0.75 },
  { label: "满池", kind: "pot", fraction: 1 },
  { label: "2倍", kind: "times", times: 2 },
  { label: "3倍", kind: "times", times: 3 },
  { label: "All-in", kind: "allin" },
];

const PRE_ACTION_LABELS: Record<PreAction["kind"], string> = {
  check_fold: "过牌/弃牌",
  check: "过牌",
  call: "跟注",
  call_any: "跟任何注",
};

type Rect = { x: number; y: number; w: number; h: number };

/** Half the size of a bet on the table (chips + amount), plus a little air. */
const BET_HALF = { w: 28, h: 12 };

function betOverlaps(p: Point, r: Rect): boolean {
  return (
    p.x + BET_HALF.w > r.x &&
    p.x - BET_HALF.w < r.x + r.w &&
    p.y + BET_HALF.h > r.y &&
    p.y - BET_HALF.h < r.y + r.h
  );
}

/**
 * Where a seat's bet sits: just outside the seat block, on the way to the middle of the table.
 * If that lands on the board, the pot row or the host buttons (narrow screens), it moves to the
 * nearest spot that covers neither those nor any seat.
 */
function betSpot(
  seat: Rect,
  deck: Point,
  middle: Rect[],
  seats: Rect[],
  area: { w: number; h: number },
): Point {
  const center = { x: seat.x + seat.w / 2, y: seat.y + seat.h / 2 };
  const dx = deck.x - center.x;
  const dy = deck.y - center.y;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  const exit = Math.min(
    Math.abs(ux) > 1e-6 ? seat.w / 2 / Math.abs(ux) : Infinity,
    Math.abs(uy) > 1e-6 ? seat.h / 2 / Math.abs(uy) : Infinity,
  );
  const along = Math.min(exit + 22, dist * 0.8);
  const spot = { x: center.x + ux * along, y: center.y + uy * along };
  if (!middle.some((r) => betOverlaps(spot, r))) return spot;
  const blocked = [...middle, ...seats];
  let best: Point | null = null;
  let bestD = Infinity;
  for (let gy = -120; gy <= 120; gy += 4) {
    for (let gx = -120; gx <= 120; gx += 4) {
      const d = gx * gx + gy * gy;
      if (d >= bestD) continue;
      const c = { x: spot.x + gx, y: spot.y + gy };
      if (
        c.x >= BET_HALF.w &&
        c.x <= area.w - BET_HALF.w &&
        c.y >= BET_HALF.h &&
        c.y <= area.h - BET_HALF.h &&
        !blocked.some((r) => betOverlaps(c, r))
      ) {
        best = c;
        bestD = d;
      }
    }
  }
  return best ?? spot;
}

/** Empty board slot, same box as a card of that size. */
// The exact size of the card that lands in each (PlayingCard's sm/md), so the board row keeps its
// height from the first card to the river.
const BOARD_SLOT = {
  sm: "w-12 h-17 sm:w-14 sm:h-20 short:w-12 short:h-17",
  md: "w-15 h-22 sm:w-20 sm:h-28 short:w-12 short:h-17",
} as const;

function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * Shift (vertically) and, if needed, shrink the pot row + board so it covers no seat: on a
 * narrow phone the board fits in the gap between the upper and lower side seats. Prefers full
 * size and the smallest shift; if nothing is clear, the least overlap.
 */
function fitCenter(
  parts: Rect[],
  cx: number,
  cy: number,
  seats: Rect[],
): { s: number; dy: number } {
  const margin = 6;
  const dys = [0];
  for (let d = 6; d <= 96; d += 6) dys.push(-d, d);
  let best = { s: 1, dy: 0, o: Infinity };
  for (let k = 0; k <= 8; k++) {
    const s = 1 - k * 0.05;
    for (const dy of dys) {
      let o = 0;
      for (const p of parts) {
        const r = {
          x: cx + p.x * s - margin,
          y: cy + dy + p.y * s - margin,
          w: p.w * s + 2 * margin,
          h: p.h * s + 2 * margin,
        };
        for (const q of seats) o += overlapArea(r, q);
      }
      if (o === 0) return { s: Math.round(s * 100) / 100, dy };
      if (o < best.o) best = { s, dy, o };
    }
  }
  return { s: Math.round(best.s * 100) / 100, dy: best.dy };
}

/** Keyboard hint on a button, shown only where there is a mouse/trackpad. */
function Kbd({ k }: { k: string }) {
  return (
    <kbd className="ml-1.5 hidden rounded border border-current/35 px-1 py-px align-middle font-mono text-[10px] leading-none opacity-70 pointer-fine:inline-block">
      {k}
    </kbd>
  );
}

function sameGeometry(a: TableGeometry | null, b: TableGeometry): boolean {
  if (!a) return false;
  const r = (v: number) => Math.round(v);
  const pt = (p: Point, q: Point) => r(p.x) === r(q.x) && r(p.y) === r(q.y);
  const ka = Object.keys(a.seats);
  if (ka.length !== Object.keys(b.seats).length) return false;
  for (const k of ka) {
    const sa = a.seats[Number(k)];
    const sb = b.seats[Number(k)];
    if (
      !sb ||
      !pt(sa.center, sb.center) ||
      !pt(sa.bet, sb.bet) ||
      r(sa.width) !== r(sb.width) ||
      r(sa.height) !== r(sb.height)
    )
      return false;
  }
  return (
    r(a.width) === r(b.width) && r(a.height) === r(b.height) && pt(a.pot, b.pot) && pt(a.deck, b.deck)
  );
}

export function PokerTableView({
  state,
  socketConnected,
  netDegraded,
  serverRestarting,
  rttMs,
  onStartGame,
  onStopGame,
  onEndMatch,
  onSetPaused,
  onSetAway,
  onRevealHand,
  onAction,
  onPreAction,
  onRebuy,
  onAddBots,
  onRemoveBots,
  onUpdateConfig,
  onKick,
  isAdmin = false,
  onChangeSeat,
  onLeave,
  onFetchLedger,
  onFetchDemos,
  onFetchDemo,
  onFetchLlmStatus,
  onSaveLlmConfig,
  onAddLlmAgents,
  onEmote,
  onOpenSeason,
}: PokerTableViewProps) {
  const me = state.players.find((p) => p.playerId === state.myPlayerId);
  const isHost = Boolean(me?.isHost);
  const isAway = Boolean(me?.away);
  const avail = state.availableActions;

  const sound = useSoundSettings();
  const [fourColor, setFourColor] = useState(() => {
    try {
      const saved = localStorage.getItem(DECK_COLOR_KEY);
      return saved === null ? true : saved === "1";
    } catch {
      return true;
    }
  });
  const [feltFollow, setFeltFollow] = useState(() => {
    try {
      return localStorage.getItem(FELT_FOLLOW_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const [emoteOpen, setEmoteOpen] = useState(false);
  const [emoteTarget, setEmoteTarget] = useState<string | null>(null);
  const [emotesMuted, setEmotesMuted] = useState(loadEmotesMuted);
  const [emoteNotice, setEmoteNotice] = useState<string>();
  const emoteAllowed = useEmoteThrottle();
  // Same split as the header: its wide row (xl, not a landscape phone) has room for the emote button.
  const xlScreen = useMedia("(min-width: 1280px)");
  const landscapePhone = useMedia("(orientation: landscape) and (max-height: 600px)");
  const wideHeader = xlScreen && !landscapePhone;
  // The felt takes the chip leader's colour (muted), fading over when the lead changes hands.
  const feltColor = feltFollow ? leaderColor(state.players) : "emerald";
  const feltStyle = useMemo(() => {
    const c = colorStyle(feltColor);
    return {
      "--felt-c": c.felt[0],
      "--felt-m": c.felt[1],
      "--felt-e": c.felt[2],
      borderColor: withAlpha(c.accent, 0.28),
    } as CSSProperties;
  }, [feltColor]);
  const [copied, setCopied] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showLlmModal, setShowLlmModal] = useState(false);
  const [showLedger, setShowLedger] = useState(false);
  const [ledgerData, setLedgerData] = useState<RoomLedgerView | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [showReplays, setShowReplays] = useState(false);
  const [demosList, setDemosList] = useState<HandDemoSummary[]>([]);
  const [demosLoading, setDemosLoading] = useState(false);
  const [dismissedMatchAt, setDismissedMatchAt] = useState<number | null>(null);
  const [confirmAction, setConfirmAction] = useState<"stop_settle" | "reset_chips" | null>(null);
  const lastCelebratedMatchAt = useRef<number | null>(null);
  // null until the player picks one: the default then follows the screen (see effectiveMode).
  const [panelMode, setPanelMode] = useState<PanelMode | null>(() => {
    try {
      const v = localStorage.getItem(PANEL_MODE_KEY);
      if (v === "float" || v === "bottom" || v === "right") return v;
    } catch {
      /* ignore */
    }
    return null;
  });
  const [canFloat, setCanFloat] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia(WIDE_QUERY).matches : true,
  );
  const [dockByDefault, setDockByDefault] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia(DOCK_QUERY).matches : true,
  );
  const [floatByDefault, setFloatByDefault] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia(DESKTOP_QUERY).matches : true,
  );
  const [floatOffset, setFloatOffset] = useState<{ x: number; y: number }>(() => {
    try {
      const raw = localStorage.getItem(PANEL_FLOAT_POS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
        if (typeof parsed.x === "number" && typeof parsed.y === "number") {
          return { x: parsed.x, y: parsed.y };
        }
      }
    } catch {
      /* ignore */
    }
    return { x: 0, y: 0 };
  });
  const [floatWidth, setFloatWidth] = useState(() => {
    try {
      const w = Number(localStorage.getItem(PANEL_FLOAT_WIDTH_KEY));
      if (Number.isFinite(w) && w > 0) {
        return Math.min(FLOAT_WIDTH_MAX, Math.max(FLOAT_WIDTH_MIN, Math.round(w)));
      }
    } catch {
      /* ignore */
    }
    return FLOAT_WIDTH_DEFAULT;
  });
  const mainAreaRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    minDx: number;
    maxDx: number;
    minDy: number;
    maxDy: number;
  } | null>(null);
  const [nowMs, setNowMs] = useState(() => serverNow());
  const [raiseAmount, setRaiseAmount] = useState<number>(0);
  /** Quick size the player picked (highlighted while the amount still matches it). */
  const [presetPick, setPresetPick] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  // Phones and tablets: when the header's buttons would not fit beside the room code, blinds and
  // latency, all but 暂离 fold into the ⋯ menu (they used to run under the latency badge).
  // Measured as if unfolded: folded buttons stay laid out, out of the flow and invisible.
  const headerRef = useRef<HTMLElement>(null);
  const headerLeftRef = useRef<HTMLDivElement>(null);
  const headerRightRef = useRef<HTMLDivElement>(null);
  const [foldHeader, setFoldHeader] = useState(false);
  const measureHeader = useCallback(() => {
    const header = headerRef.current;
    const left = headerLeftRef.current;
    const right = headerRightRef.current;
    if (!header || !left || !right || right.offsetWidth === 0) return; // wide header showing
    const hs = getComputedStyle(header);
    const room = header.clientWidth - parseFloat(hs.paddingLeft) - parseFloat(hs.paddingRight);
    const gap = parseFloat(getComputedStyle(right).columnGap) || 0;
    let need = left.scrollWidth + (parseFloat(hs.columnGap) || 0) - gap;
    for (const el of Array.from(right.children) as HTMLElement[]) {
      if (el.offsetWidth > 0) need += el.offsetWidth + gap;
    }
    setFoldHeader(need > room);
  }, []);
  // After every render (the badge's text, a 补码 button appearing...), and on every resize.
  useLayoutEffect(measureHeader);
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const ro = new ResizeObserver(measureHeader);
    ro.observe(header);
    return () => ro.disconnect();
  }, [measureHeader]);
  /** Folded away: laid out (to be measured) but out of the flow and invisible. */
  const foldedCls = foldHeader ? " invisible absolute" : "";
  /**
   * Action sent but not yet reflected by the server. On a ~400ms link this gives instant
   * feedback and blocks double clicks; it clears as soon as the table's turnSeq moves on.
   * It stays through a dropped link while the action waits to be sent again.
   */
  const [pending, setPending] = useState<{
    label: string;
    turnSeq: number;
    type: ActionType;
  } | null>(
    null,
  );
  /** Optimistic pre-action selection while the request is in flight (undefined = use server's). */
  const [localPreAction, setLocalPreAction] = useState<PreAction | null | undefined>(
    undefined,
  );
  const preActionReqRef = useRef(0);

  const prevTurnRef = useRef<boolean>(false);
  /** When you last clicked an action (its sound already played; skip the echo from the log). */
  const localActionAt = useRef(0);

  useEffect(() => {
    if (pending && pending.turnSeq !== state.turnSeq) setPending(null);
  }, [state.turnSeq, pending]);

  /**
   * The last action sent that the server has not answered. If the link drops first, it may never
   * have arrived: it is sent again once the table is back, if that turn is still ours. The server
   * takes an action only for the turn it was made on, so one that did arrive is not taken twice.
   */
  const unansweredRef = useRef<SentAction | null>(null);
  /** The table as it was when the link dropped with an action unanswered; null otherwise. */
  const droppedAtRef = useRef<RoomStateView | null>(null);

  // Link dropped: an unanswered action keeps its button showing it (sent again on the way back),
  // shown again if a slow answer had given the buttons back meanwhile. Without one, there is
  // nothing to wait for.
  useEffect(() => {
    if (socketConnected) return;
    const sent = unansweredRef.current;
    if (sent) {
      droppedAtRef.current = state;
      setPending((p) => p ?? { label: sent.label, turnSeq: sent.turnSeq, type: sent.type });
    } else setPending(null);
    // Only the moment the link drops matters (with the table as it was then).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socketConnected]);

  useEffect(() => {
    const sent = unansweredRef.current;
    const dropped = droppedAtRef.current;
    if (dropped) {
      // Wait for the table from the new connection (not the one we had when the link dropped).
      if (!socketConnected || state === dropped) return;
      droppedAtRef.current = null;
      unansweredRef.current = null;
      if (sent && stillOurTurn(state, sent, isAway)) sendAction(sent);
      else setPending(null);
      return;
    }
    // The turn moved on: whatever happened to that action, it is settled.
    if (sent && (sent.turnSeq !== state.turnSeq || sent.handNumber !== state.handNumber)) {
      unansweredRef.current = null;
    }
    // sendAction is a plain function of this render; only a new table or connection matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, socketConnected]);

  // Sync default raise amount when available actions change
  useEffect(() => {
    if (avail && (avail.canBet || avail.canRaise)) {
      setRaiseAmount(avail.minBetOrRaiseTo);
      setPresetPick(null);
    }
  }, [avail?.minBetOrRaiseTo, avail?.canBet, avail?.canRaise, state.handNumber, state.street]);

  // Turn countdown: on the server's clock (synced via net:ping), so a wrong device clock does not
  // shift it. It ticks just past each whole second left, which is all the seconds shown need (the
  // seat's bar moves by itself: see CountdownBar). It used to tick 5 times a second, and every
  // tick re-rendered the whole table.
  useEffect(() => {
    const deadline = state.turnDeadline;
    if (!deadline) return;
    let id: number | undefined;
    const tick = () => {
      const now = serverNow();
      setNowMs(now);
      const left = deadline - now;
      if (left > 0) id = window.setTimeout(tick, (left % 1000) + 5);
    };
    tick();
    return () => window.clearTimeout(id);
  }, [state.turnDeadline]);

  // Your turn: a chime (also in the background), a buzz on phones, the tab title flashes
  // while you are away; and the screen stays on while you are seated.
  const isMyTurn = Boolean(avail) && !state.myPreAction && !isAway;
  const contenderCount = state.players.filter(
    (p) => p.status === "playing" || p.status === "allin",
  ).length;
  const autoRevealedAtShowdown = Boolean(
    me &&
      state.street === "showdown" &&
      contenderCount >= 2 &&
      (me.status === "playing" || me.status === "allin"),
  );
  const canPreSelectShow = Boolean(
    me &&
      !isAway &&
      state.street !== "waiting" &&
      state.street !== "showdown" &&
      me.status === "folded" &&
      (me.holeCards?.length ?? 0) > 0,
  );
  const canShowAtShowdown = Boolean(
    me &&
      !isAway &&
      state.street === "showdown" &&
      (me.holeCards?.length ?? 0) > 0 &&
      !autoRevealedAtShowdown,
  );
  useEffect(() => {
    if (isMyTurn && !prevTurnRef.current) sfx.play("turn", { evenHidden: true });
    prevTurnRef.current = isMyTurn;
  }, [isMyTurn]);
  useTurnAlert(isMyTurn);
  useWakeLock(Boolean(me));

  const turnClock = useMemo((): TurnClock | null => {
    if (!state.turnDeadline || state.config.actionTimeoutSec <= 0) return null;
    const totalMs = state.config.actionTimeoutSec * 1000;
    const remainMs = state.turnDeadline - nowMs;
    return {
      deadline: state.turnDeadline,
      totalMs,
      urgent: remainMs <= 5000 || remainMs < totalMs * 0.2,
    };
  }, [state.turnDeadline, state.config.actionTimeoutSec, nowMs]);

  const remainSec = useMemo(() => {
    if (!state.turnDeadline) return null;
    return Math.max(0, Math.ceil((state.turnDeadline - nowMs) / 1000));
  }, [state.turnDeadline, nowMs]);

  // Build clockwise seat list rotated so `me` is at index 0 (bottom center)
  const seatSlots = useMemo(() => {
    const max = Math.max(2, Math.min(9, state.config.maxPlayers));
    const anchorSeat = me?.seatIndex ?? 0;
    const bySeat = new Map(state.players.map((p) => [p.seatIndex, p]));
    const preset = SEAT_LAYOUTS[max];

    const slots: Array<{
      seatIndex: number;
      player: (typeof state.players)[number] | undefined;
      xPct: number;
      yPct: number;
    }> = [];

    for (let offset = 0; offset < max; offset++) {
      const seatIndex = (anchorSeat + offset) % max;
      const [xPct, yPct] = preset?.[offset] ?? [50, 50];
      slots.push({
        seatIndex,
        player: bySeat.get(seatIndex),
        xPct,
        yPct,
      });
    }
    return slots;
  }, [state.config.maxPlayers, state.players, me?.seatIndex]);

  const winAmountByPlayer = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of state.showdownResults ?? []) {
      for (const [pid, amt] of Object.entries(r.payouts)) {
        map.set(pid, (map.get(pid) ?? 0) + amt);
      }
    }
    return map;
  }, [state.showdownResults]);

  const winnerIdSet = useMemo(() => {
    const s = new Set<string>();
    for (const r of state.showdownResults ?? []) {
      for (const id of r.winnerIds) s.add(id);
    }
    return s;
  }, [state.showdownResults]);

  // ---- Table motion ----
  // The previous state actually shown, to tell what changed (bets swept, cards revealed...).
  const prevStateRef = useRef<RoomStateView | null>(null);
  const transition = useMemo(
    () => computeTransition(prevStateRef.current, state),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state],
  );
  useLayoutEffect(() => {
    prevStateRef.current = state;
  }, [state]);
  // Nothing animates until the table has been laid out once: a page load or rejoin shows the
  // table as it is, and only later changes move.
  const hasRenderedRef = useRef(false);
  const animate = hasRenderedRef.current;
  useTableSounds({ state, transition, animate, localActionAt });

  // Positions of seats and pot inside the table area, for chips and cards that travel.
  const tableRef = useRef<HTMLDivElement>(null);
  const potRef = useRef<HTMLSpanElement>(null);
  const centerRef = useRef<HTMLDivElement>(null);
  const [centerFit, setCenterFit] = useState({ s: 1, dy: 0 });
  const seatEls = useRef(new Map<number, HTMLDivElement>());
  const [geom, setGeom] = useState<TableGeometry | null>(null);
  const [, setResizeTick] = useState(0);
  useEffect(() => {
    const el = tableRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setResizeTick((t) => t + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = tableRef.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    const deck = { x: box.width / 2, y: box.height / 2 };
    const local = (r: DOMRect): Rect => ({
      x: r.left - box.left,
      y: r.top - box.top,
      w: r.width,
      h: r.height,
    });
    // Things in the middle of the felt that bets must not cover.
    const middle = [...el.querySelectorAll<HTMLElement>("[data-fx-avoid]")]
      .map((n) => local(n.getBoundingClientRect()))
      .filter((r) => r.w > 0 && r.h > 0);
    const seatRects = [...seatEls.current].map(
      ([seat, node]) => [seat, local(node.getBoundingClientRect())] as const,
    );
    const area = { w: box.width, h: box.height };

    // Fit the pot row + board between the seats. Natural (untransformed) layout is used, so
    // the current shift/scale never feeds back into the measurement.
    const c = centerRef.current;
    const felt = c?.offsetParent as HTMLElement | null;
    if (c && felt) {
      const fr = felt.getBoundingClientRect();
      const W = c.offsetWidth;
      const H = c.offsetHeight;
      const cx = fr.left - box.left + felt.clientLeft + c.offsetLeft + W / 2;
      const cy = fr.top - box.top + felt.clientTop + c.offsetTop + H / 2;
      const parts = [...c.querySelectorAll<HTMLElement>("[data-fit]")].map((n) => ({
        x: n.offsetLeft - W / 2,
        y: n.offsetTop - H / 2,
        w: n.offsetWidth,
        h: n.offsetHeight,
      }));
      const fit = fitCenter(parts, cx, cy, seatRects.map(([, r]) => r));
      if (fit.s !== centerFit.s || fit.dy !== centerFit.dy) setCenterFit(fit);
    }
    const seats: Record<number, SeatGeometry> = {};
    for (const [seat, r] of seatRects) {
      seats[seat] = {
        center: { x: r.x + r.w / 2, y: r.y + r.h / 2 },
        width: r.w,
        height: r.h,
        bet: betSpot(
          r,
          deck,
          middle,
          seatRects.map(([, q]) => q),
          area,
        ),
      };
    }
    let pot = { x: deck.x, y: box.height * 0.42 };
    if (potRef.current) {
      const r = potRef.current.getBoundingClientRect();
      pot = { x: r.left - box.left + r.width / 2, y: r.top - box.top + r.height / 2 };
    }
    const next: TableGeometry = { width: box.width, height: box.height, seats, pot, deck };
    setGeom((prev) => (sameGeometry(prev, next) ? prev : next));
  });
  useEffect(() => {
    if (geom) hasRenderedRef.current = true;
  });

  const order = useMemo(() => dealOrder(state), [state]);
  const motionFor = (seatIndex: number, playerId?: string): SeatMotion => {
    const g = geom?.seats[seatIndex];
    const n = order.length;
    const k = order.indexOf(seatIndex);
    const revealIdx = transition?.revealSeats.indexOf(seatIndex) ?? -1;
    const won = Boolean(playerId && winnerIdSet.has(playerId));
    return {
      animate,
      dealFrom: g && geom ? { x: geom.deck.x - g.center.x, y: geom.deck.y - g.center.y } : null,
      dealDelays: k >= 0 ? [k * FX.dealStagger, (n + k) * FX.dealStagger] : [0, 0],
      revealDelay: (transition?.revealDelay ?? 0) + Math.max(0, revealIdx) * FX.revealStagger,
      emphasisDelay: transition?.showdownNew ? transition.highlightAt : 0,
      chipsDelay:
        transition?.showdownNew && won ? transition.payoutAt + FX.payoutMs - 60 : 0,
    };
  };

  const narrowTable = (geom?.width ?? window.innerWidth) < 560;
  // Below this the pot row's pills drop their long words (the street's English name, the pause
  // toggle's label), so the row never wraps onto a second line when the street or the pot changes.
  const compactPills = (geom?.width ?? window.innerWidth) < 760;
  const boardSize = narrowTable ? "sm" : "md";
  const handInProgress =
    state.street === "preflop" ||
    state.street === "flop" ||
    state.street === "turn" ||
    state.street === "river";
  const seatHalfHeight = (seatIndex: number) =>
    Math.ceil((geom?.seats[seatIndex]?.height ?? 116) / 2) + 2;
  const seatHalfWidth = (seatIndex: number) =>
    Math.ceil((geom?.seats[seatIndex]?.width ?? 120) / 2) + 4;

  // At showdown, the main pot winner's five cards light up on the board.
  const boardBest = useMemo(() => {
    if (state.street !== "showdown") return undefined;
    const ids = state.showdownResults?.[0]?.winnerIds ?? [];
    for (const id of ids) {
      const best = state.players.find((p) => p.playerId === id)?.bestCards;
      if (best?.length) return best;
    }
    return undefined;
  }, [state.street, state.showdownResults, state.players]);
  const emphasisDelay = transition?.showdownNew ? transition.highlightAt : 0;
  const prevBoardCount = transition?.sameHand ? transition.prev.communityCards.length : 0;
  // All-in chances show once the new board cards have landed, not before (they would give it away).
  const newBoardCards = state.communityCards.length - prevBoardCount;
  const equityDelay =
    animate && transition && newBoardCards > 0
      ? transition.boardDelay + (newBoardCards - 1) * FX.boardStagger + FX.flipMs
      : 0;

  const handleCopyInvite = async () => {
    // http:// on purpose: a friend without the certificate lands on the install guide.
    const url = shareableUrl(`/?room=${state.roomCode}`);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("复制以下链接发给好友：", url);
    }
  };

  const handleOpenLedger = async () => {
    setShowLedger(true);
    setLedgerLoading(true);
    const data = await onFetchLedger();
    setLedgerData(data);
    setLedgerLoading(false);
  };

  const refreshDemos = async () => {
    setDemosLoading(true);
    const list = await onFetchDemos();
    setDemosList(list);
    setDemosLoading(false);
  };

  const handleOpenReplays = () => {
    setShowReplays(true);
    void refreshDemos();
  };

  const toggleFeltFollow = () => {
    const next = !feltFollow;
    setFeltFollow(next);
    try {
      localStorage.setItem(FELT_FOLLOW_KEY, next ? "1" : "0");
    } catch {
      // ignore
    }
  };

  /** Opens the emote panel; with a player, ready to throw something at them. */
  const openEmotes = (target: string | null = null) => {
    setMenuOpen(false);
    setEmoteTarget(target);
    setEmoteNotice(undefined);
    setEmoteOpen(true);
  };

  const sendEmote = (id: EmoteId, to?: string) => {
    if (!emoteAllowed()) {
      setEmoteNotice("发得太快了，歇一会儿再发");
      return;
    }
    setEmoteNotice(undefined);
    showEmote({ id, from: state.myPlayerId, to, local: true });
    void onEmote(to ? { id, to } : { id });
    // A throw keeps the panel open for another one; the rest are one-offs.
    if (!to) setEmoteOpen(false);
  };

  const toggleFourColor = () => {
    const next = !fourColor;
    setFourColor(next);
    try {
      localStorage.setItem(DECK_COLOR_KEY, next ? "1" : "0");
    } catch {
      // ignore
    }
  };

  const handleStopClick = () => {
    setConfirmAction("stop_settle");
  };

  const handleResetClick = () => {
    setConfirmAction("reset_chips");
  };

  useEffect(() => {
    const m = state.matchResult;
    if (!m) return;
    if (m.celebrate && lastCelebratedMatchAt.current !== m.endedAt) {
      lastCelebratedMatchAt.current = m.endedAt;
      sfx.play("champion");
    }
  }, [state.matchResult]);

  const showSettlement = Boolean(
    state.matchResult && dismissedMatchAt !== state.matchResult.endedAt,
  );

  // Bet amounts move in the smallest chip in play (5 at 5/10, 25 at 25/50...), like at a live
  // table; the minimum raise and all-in stay exact.
  const chipUnit = chipUnitFor(state.currentSmallBlind);
  const grid = raiseGrid(avail?.minBetOrRaiseTo ?? 0, avail?.maxBetOrRaiseTo ?? 0, chipUnit);
  /** What the bet button sends: a typed amount is used as is, within the legal range. */
  const raiseTo = avail
    ? Math.max(avail.minBetOrRaiseTo, Math.min(avail.maxBetOrRaiseTo, raiseAmount))
    : raiseAmount;
  const stepRaise = (dir: 1 | -1) => {
    let i = grid.indexOf(raiseTo);
    if (dir > 0 && grid.at(i) <= raiseTo) i += 1;
    if (dir < 0 && grid.at(i) >= raiseTo) i -= 1;
    setRaiseAmount(grid.at(Math.max(0, Math.min(grid.last, i))));
    setPresetPick(null);
  };

  /**
   * Bet/raise-to amount for a quick size. Pot fraction: that fraction of the pot after calling,
   * on top of the call. "N倍": N times the current bet. Rounded to the chip unit and kept in the
   * legal range, so a small size shows (and uses) the minimum raise.
   */
  const presetAmount = (preset: BetPreset): number => {
    if (!avail) return 0;
    if (preset.kind === "allin") return avail.maxBetOrRaiseTo;
    let target: number;
    if (preset.kind === "times") {
      target = state.currentHighestBet * preset.times;
    } else {
      const myCurrent = me?.currentBet ?? 0;
      const toCall = Math.max(0, state.currentHighestBet - myCurrent);
      const effectivePot = Math.max(state.totalPot, state.currentBigBlind) + toCall;
      target =
        state.currentHighestBet === 0
          ? Math.round(effectivePot * preset.fraction)
          : state.currentHighestBet + Math.round(effectivePot * preset.fraction);
    }
    return grid.snap(target);
  };
  // Multiples only make sense against a bet (always true preflop: the big blind).
  const presets = BET_PRESETS.filter(
    (pr) => pr.kind !== "times" || state.currentHighestBet > 0,
  );

  const describeAction = (type: ActionType, amount?: number): string => {
    switch (type) {
      case "fold":
        return "弃牌";
      case "check":
        return "过牌";
      case "call":
        return avail?.isAllInCall
          ? `跟注 All-in ${avail.callAmount}`
          : `跟注 ${avail?.callAmount ?? ""}`;
      case "bet":
      case "raise":
        if (avail && amount !== undefined && amount >= avail.maxBetOrRaiseTo) {
          return `All-in ${amount}`;
        }
        return type === "bet" ? `下注 ${amount}` : `加注至 ${amount}`;
    }
  };

  const handleActionClick = (type: ActionType, amount?: number) => {
    if (pending || !socketConnected) return;
    // Sound right away: the server's answer is a round trip (~400ms) later.
    localActionAt.current = performance.now();
    const allIn =
      (type === "call" && avail?.isAllInCall) ||
      ((type === "bet" || type === "raise") &&
        avail !== undefined &&
        amount !== undefined &&
        amount >= avail.maxBetOrRaiseTo);
    if (type === "fold") sfx.play("fold");
    else if (type === "check") sfx.play("check");
    else if (allIn) sfx.play("allin");
    else
      sfx.play("chips", {
        intensity: chipIntensity(
          type === "call" ? (avail?.callAmount ?? 0) : (amount ?? 0),
          state.currentBigBlind,
        ),
      });

    sendAction({
      type,
      amount,
      turnSeq: state.turnSeq,
      handNumber: state.handNumber,
      label: describeAction(type, amount),
    });
  };

  function sendAction(sent: SentAction): void {
    unansweredRef.current = sent;
    setPending({ label: sent.label, turnSeq: sent.turnSeq, type: sent.type });
    void onAction(sent.type, sent.amount, sent.turnSeq).then((res) => {
      // The link dropped before the answer: keep it; it is sent again once the table is back.
      if (res?.code === "OFFLINE") return;
      // Answered (even with a refusal): it got there. Not answered in time on a slow link: it
      // may still arrive, so a drop after this still sends it again.
      if (res && unansweredRef.current === sent) unansweredRef.current = null;
      // On success the pending marker clears when the new turnSeq arrives (the server sends the
      // state before the ack). On failure or no answer, give the buttons back.
      if (!res?.ok) {
        setPending((p) => (p && p.turnSeq === sent.turnSeq ? null : p));
      }
    });
  }

  const canModifyBetweenHands =
    state.street === "waiting" || state.street === "showdown";

  // ---- Pre-actions (预选操作): chosen while waiting, executed by the server on your turn ----
  const myToCall = me
    ? Math.min(me.chips, Math.max(0, state.currentHighestBet - me.currentBet))
    : 0;
  const canPreAct = Boolean(
    me &&
      !isAway &&
      me.status === "playing" &&
      !canModifyBetweenHands &&
      state.activeSeat !== null &&
      state.activeSeat !== me.seatIndex,
  );
  const shownPreAction =
    localPreAction !== undefined ? localPreAction : (state.myPreAction ?? null);

  const isSamePreAction = (a: PreAction | null, b: PreAction) =>
    Boolean(a && a.kind === b.kind && (b.kind !== "call" || a.amount === b.amount));

  const togglePreAction = (pre: PreAction) => {
    const next = isSamePreAction(shownPreAction, pre) ? null : pre;
    const reqId = ++preActionReqRef.current;
    setLocalPreAction(next);
    void onPreAction(next).then(() => {
      // The server pushes our updated view before acking; drop the optimistic value only if no
      // newer toggle is in flight.
      if (preActionReqRef.current === reqId) setLocalPreAction(undefined);
    });
  };

  // A new street or hand can change pre-actions server-side (calls end with the street; check and
  // check/fold carry over); forget any optimistic value and show the server's.
  useEffect(() => {
    setLocalPreAction(undefined);
  }, [state.street, state.handNumber]);

  const actionsLocked = Boolean(pending) || !socketConnected;
  /** It's our turn and the server is about to run our pre-action: keep showing the pre-action row. */
  const preActionExecuting = Boolean(avail && state.myPreAction);
  const showSizing = Boolean(
    avail && !preActionExecuting && !isAway && (avail.canBet || avail.canRaise),
  );
  const resultLines = state.showdownResults?.map((res, idx) => {
    const names = res.winnerIds
      .map((id) => state.players.find((p) => p.playerId === id)?.nickname ?? id)
      .join("、");
    return (
      <div key={`res-${idx}`} className="tabular-nums">
        {state.showdownResults!.length > 1 ? (idx === 0 ? "主池：" : `边池${idx}：`) : "WINNER // "}
        <span className="font-extrabold text-[#00E5FF]">{names}</span>{" "}
        <span className="font-mono font-bold text-[#F8FAFC]">(+{res.potAmount})</span>
        {res.winningHandName ? (
          <span className="ml-1.5 border border-[#00E5FF]/40 bg-[#1E62D0]/30 px-1.5 py-px text-[11px] font-bold text-[#00E5FF]">
            {res.winningHandName}
          </span>
        ) : null}
      </div>
    );
  });

  const eligibleNextCount = state.players.filter(
    (p) =>
      p.chips > 0 &&
      p.status !== "sitting_out" &&
      !p.leaving &&
      !p.away,
  ).length;

  const statusText = state.matchResult
    ? "本场对局已结束，已生成终局结算"
    : isAway
    ? canModifyBetweenHands && isHost && eligibleNextCount < 2
      ? "你已暂离游戏，当前可用玩家不足 2 人，点击「回到游戏」即可继续"
      : me?.status === "playing"
        ? "你已暂离：本局自动过牌/弃牌，下局不再发牌"
        : "你已暂离游戏，下局暂不发牌"
    : me && me.chips <= 0 && me.status === "sitting_out"
      ? state.config.allowRebuy
        ? foldHeader
          ? "你已出局：点右上角「⋯」里的「补码」就能回到游戏"
          : "你已出局：点「补码」就能回到游戏"
        : "你已出局，可以留下观战到本场结束"
    : preActionExecuting
      ? "轮到你了，正在执行预选操作…"
    : avail
      ? `轮到你${remainSec !== null ? ` · 剩 ${remainSec}s` : ""}`
      : state.street === "waiting"
        ? "等待牌局开始…"
        : state.street === "showdown"
          ? state.phase === "paused"
            ? "已暂停自动开局，等待房主点击下一局"
            : "本局结束，即将自动开始下一局…"
          : state.activeSeat !== null
            ? `等待 ${
                state.players.find((p) => p.seatIndex === state.activeSeat)?.nickname ?? "玩家"
              } 行动${remainSec !== null ? ` (${remainSec}s)` : ""}…`
            : me && me.status === "folded"
              ? "你已弃牌，等待本局结束…"
              : "正在亮出公共牌…";

  // Last seconds of your turn: a tick per second, sharper (and a buzz) for the final three.
  const lastTickRef = useRef<number | null>(null);
  useEffect(() => {
    if (!avail || pending || state.myPreAction || remainSec === null || remainSec > 5 || remainSec <= 0) {
      lastTickRef.current = null;
      return;
    }
    if (lastTickRef.current === remainSec) return;
    lastTickRef.current = remainSec;
    sfx.play(remainSec <= 3 ? "tickUrgent" : "tick", { evenHidden: true });
    if (remainSec <= 3) buzz();
  }, [remainSec, avail, pending, state.myPreAction]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const queries = [WIDE_QUERY, DOCK_QUERY, DESKTOP_QUERY].map((q) => window.matchMedia(q));
    const [wide, dock, desktop] = queries;
    const update = () => {
      setCanFloat(wide.matches);
      setDockByDefault(dock.matches);
      setFloatByDefault(desktop.matches);
    };
    update();
    for (const q of queries) q.addEventListener("change", update);
    return () => {
      for (const q of queries) q.removeEventListener("change", update);
    };
  }, []);

  // Default: floating on computers (it covers a corner of the felt, which a big screen can spare);
  // on phones and tablets, beside the table where there is room, else under it: floating there
  // would sit on your own seat.
  const effectiveMode: PanelMode = !canFloat
    ? "bottom"
    : (panelMode ?? (floatByDefault ? "float" : dockByDefault ? "right" : "bottom"));

  // Keep the floating panel inside the visible table area after viewport resizes.
  useEffect(() => {
    if (effectiveMode !== "float") return;
    const clamp = () => {
      const area = mainAreaRef.current?.getBoundingClientRect();
      const box = panelRef.current?.getBoundingClientRect();
      if (!area || !box) return;
      let dx = 0;
      let dy = 0;
      if (box.left < area.left + 8) dx += area.left + 8 - box.left;
      if (box.right > area.right - 8) dx += area.right - 8 - box.right;
      if (box.top < area.top + 8) dy += area.top + 8 - box.top;
      if (box.bottom > area.bottom - 8) dy += area.bottom - 8 - box.bottom;
      if (dx !== 0 || dy !== 0) {
        setFloatOffset((prev) => ({
          x: Math.round(prev.x + dx),
          y: Math.round(prev.y + dy),
        }));
      }
    };
    window.addEventListener("resize", clamp);
    return () => window.removeEventListener("resize", clamp);
  }, [effectiveMode]);

  const selectPanelMode = (next: PanelMode) => {
    setPanelMode(next);
    try {
      localStorage.setItem(PANEL_MODE_KEY, next);
    } catch {
      /* ignore */
    }
  };

  const resetFloatPosition = () => {
    setFloatOffset({ x: 0, y: 0 });
    try {
      localStorage.removeItem(PANEL_FLOAT_POS_KEY);
    } catch {
      /* ignore */
    }
  };

  // The panel hangs from the bottom-right corner, so its left edge is the one to pull: left to
  // widen, right to narrow, never past the table area's left edge.
  const handlePanelResizeStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (effectiveMode !== "float" || e.button !== 0) return;
    const area = mainAreaRef.current?.getBoundingClientRect();
    const box = panelRef.current?.getBoundingClientRect();
    if (!area || !box) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = box.width;
    const maxW = Math.max(FLOAT_WIDTH_MIN, Math.min(FLOAT_WIDTH_MAX, box.right - area.left - 8));
    let w = startW;
    const onMove = (ev: PointerEvent) => {
      w = Math.round(Math.min(maxW, Math.max(FLOAT_WIDTH_MIN, startW + (startX - ev.clientX))));
      setFloatWidth(w);
    };
    const onUp = () => {
      try {
        localStorage.setItem(PANEL_FLOAT_WIDTH_KEY, String(w));
      } catch {
        /* ignore */
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const resetFloatWidth = () => {
    setFloatWidth(FLOAT_WIDTH_DEFAULT);
    try {
      localStorage.removeItem(PANEL_FLOAT_WIDTH_KEY);
    } catch {
      /* ignore */
    }
  };

  const handlePanelDragStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (effectiveMode !== "float" || e.button !== 0) return;
    const area = mainAreaRef.current?.getBoundingClientRect();
    const box = panelRef.current?.getBoundingClientRect();
    if (!area || !box) return;
    e.preventDefault();
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: floatOffset.x,
      origY: floatOffset.y,
      minDx: area.left + 8 - box.left,
      maxDx: area.right - 8 - box.right,
      minDy: area.top + 8 - box.top,
      maxDy: area.bottom - 8 - box.bottom,
    };

    const onMove = (ev: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = Math.min(d.maxDx, Math.max(d.minDx, ev.clientX - d.startX));
      const dy = Math.min(d.maxDy, Math.max(d.minDy, ev.clientY - d.startY));
      setFloatOffset({ x: Math.round(d.origX + dx), y: Math.round(d.origY + dy) });
    };

    const onUp = (ev: PointerEvent) => {
      const d = dragRef.current;
      if (d) {
        const dx = Math.min(d.maxDx, Math.max(d.minDx, ev.clientX - d.startX));
        const dy = Math.min(d.maxDy, Math.max(d.minDy, ev.clientY - d.startY));
        const finalPos = { x: Math.round(d.origX + dx), y: Math.round(d.origY + dy) };
        setFloatOffset(finalPos);
        try {
          localStorage.setItem(PANEL_FLOAT_POS_KEY, JSON.stringify(finalPos));
        } catch {
          /* ignore */
        }
      }
      dragRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  // Keyboard: F fold, C check/call, R bet/raise, 1–7 quick sizes, ↑/↓ adjust the amount.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      const typing =
        (tag === "INPUT" && (el as HTMLInputElement).type !== "range") ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        Boolean(el?.isContentEditable);
      if (typing || showSettings || showLedger || showReplays || showSettlement) return;
      if (!avail || preActionExecuting || actionsLocked || isAway) return;
      const key = e.key.toLowerCase();
      const canSize = avail.canBet || avail.canRaise;
      if (key === "f") {
        e.preventDefault();
        handleActionClick("fold");
      } else if (key === "c") {
        e.preventDefault();
        if (avail.canCheck) handleActionClick("check");
        else if (avail.canCall) handleActionClick("call");
      } else if ((key === "r" || key === "b") && canSize) {
        e.preventDefault();
        handleActionClick(avail.canBet ? "bet" : "raise", raiseTo);
      } else if (/^[1-7]$/.test(key) && canSize) {
        const preset = presets[Number(key) - 1];
        if (!preset) return;
        e.preventDefault();
        setRaiseAmount(presetAmount(preset));
        setPresetPick(preset.label);
      } else if ((key === "arrowup" || key === "arrowdown") && canSize && tag !== "INPUT") {
        e.preventDefault();
        stepRaise(key === "arrowup" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  /** Highlight on the button whose request is in flight. */
  const pendingRing = (...types: ActionType[]) =>
    pending && types.includes(pending.type)
      ? " !opacity-100 ring-2 ring-[#F8FAFC] animate-pulse"
      : "";
  const emptySeatCount = Math.max(0, state.config.maxPlayers - state.players.length);
  const hasBots = state.players.some((p) => p.isBot);
  const canRebuyNow =
    state.config.allowRebuy &&
    me &&
    (canModifyBetweenHands ||
      (me.status !== "playing" && me.status !== "allin"));


  const gridRootClass =
    effectiveMode === "right"
      ? "grid h-full grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)] bg-[#040812] text-[#F8FAFC] select-none"
      : effectiveMode === "bottom"
        ? "grid h-full grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] bg-[#040812] text-[#F8FAFC] select-none"
        : "grid h-full grid-cols-1 grid-rows-[auto_minmax(0,1fr)] bg-[#040812] text-[#F8FAFC] select-none";

  const modeSwitcher = canFloat ? (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      className="inline-flex shrink-0 items-center border border-[#7FA1C3]/40 bg-[#040812]/90 p-0.5 text-[11px]"
    >
      {(
        [
          { key: "float", label: "浮动" },
          { key: "bottom", label: "下边" },
          { key: "right", label: "右边" },
        ] as const
      ).map((item) => (
        <button
          key={item.key}
          type="button"
          onClick={() => selectPanelMode(item.key)}
          className={`px-1.5 py-0.5 font-semibold transition ${
            effectiveMode === item.key
              ? "bg-[#00E5FF] font-extrabold text-[#040812]"
              : "text-[#7FA1C3] hover:text-[#F8FAFC]"
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  ) : null;

  const isFloat = effectiveMode === "float";
  const isRight = effectiveMode === "right";

  // Primary action buttons: P3R skewed parallelogram tactical controls with 0.16s cyan/crimson wipe.
  // Extra gap + px-1.5 keeps skewed hitboxes cleanly separated so clicks never overlap.
  const actionButtonsEl = (
    <div
      className={`grid shrink-0 gap-2.5 sm:gap-3 px-2.5 sm:px-3 pb-1 ${
        isAway
          ? isRight
            ? "h-[104px] grid-cols-2 content-end"
            : isHost && canModifyBetweenHands
              ? "h-13 grid-cols-2"
              : "h-13 grid-cols-1"
          : isRight
            ? "h-[104px] grid-cols-2 content-end"
            : "h-13 grid-cols-[1fr_1.15fr_1.45fr]"
      }`}
    >
      {isAway ? (
        <>
          <button
            type="button"
            disabled={!socketConnected}
            onClick={() => onSetAway(false)}
            style={{ "--wipe-color": "#F8FAFC", "--wipe-text": "#040812" } as CSSProperties}
            className={`p3r-skew p3r-wipe relative inline-flex h-12 items-center justify-center border border-[#00E5FF] bg-[#00E5FF] px-3 text-sm font-extrabold text-[#040812] shadow-[3px_3px_0_#1E62D0] disabled:opacity-50 sm:text-base ${
              isRight && !(isHost && canModifyBetweenHands) ? "col-span-2" : ""
            }`}
          >
            <span className="p3r-unskew gap-2">
              <Coffee className="h-4 w-4" />
              回到游戏
            </span>
            <Haptic />
          </button>
          {isHost && canModifyBetweenHands && (
            <button
              type="button"
              disabled={
                state.players.filter(
                  (p) =>
                    p.chips > 0 &&
                    p.status !== "sitting_out" &&
                    !p.leaving &&
                    !p.away,
                ).length < 2
              }
              onClick={() => onStartGame(state.handNumber)}
              style={{ "--wipe-color": "#00E5FF", "--wipe-text": "#040812" } as CSSProperties}
              className={`p3r-skew p3r-wipe relative inline-flex h-12 items-center justify-center border border-[#00E5FF] bg-[#1E62D0] px-3 text-sm font-bold text-[#F8FAFC] shadow-[3px_3px_0_#00E5FF] disabled:opacity-40 sm:text-base ${
                isRight ? "col-span-2" : ""
              }`}
            >
              <span className="p3r-unskew gap-2">
                <Play className="h-4 w-4 fill-current" />
                {state.handNumber === 0 ? "开始第一局" : "立即下一局"}
              </span>
              <Haptic />
            </button>
          )}
        </>
      ) : isMyTurn && avail ? (
        <>
          <button
            type="button"
            disabled={actionsLocked}
            onClick={() => handleActionClick("fold")}
            style={
              {
                "--p3r-underlay": "#C4001A",
                "--p3r-wipe-bg": "#FFFFFF",
                "--p3r-wipe-border": "#C4001A",
                "--p3r-active-text": "#000000",
                "--p3r-wm-active": "rgba(196, 0, 26, 0.22)",
              } as CSSProperties
            }
            className={`p3r-action-btn relative inline-flex h-12 min-w-0 items-center justify-center whitespace-nowrap px-1.5 sm:px-2 text-xs sm:text-sm font-black text-[#FF2A54] disabled:cursor-not-allowed disabled:opacity-45${pendingRing("fold")}`}
          >
            <span
              aria-hidden
              className="p3r-action-face border-[1.5px] border-[#FF2A54] bg-[#081428] shadow-[3px_3px_0_#C4001A]"
            >
              <span className="p3r-watermark p3r-action-wm absolute -bottom-1.5 -right-1 text-[28px] sm:text-[36px] text-[#FF2A54]/22">
                FOLD
              </span>
            </span>
            <span className="p3r-action-fg relative z-[2] inline-flex flex-col items-center justify-center leading-none tabular-nums transition-colors duration-100">
              <span className="p3r-display text-[10px] sm:text-[11px] tracking-[-0.04em] opacity-85">
                FOLD
              </span>
              <span className="mt-0.5 inline-flex items-center gap-1 leading-tight">
                <span>
                  {pending?.type === "fold"
                    ? "弃牌…"
                    : `弃牌${remainSec !== null ? ` ${remainSec}s` : ""}`}
                </span>
                <Kbd k="F" />
              </span>
            </span>
            <Haptic />
          </button>
          {avail.canCheck ? (
            <button
              type="button"
              disabled={actionsLocked}
              onClick={() => handleActionClick("check")}
              style={
                {
                  "--p3r-underlay": "#C4001A",
                  "--p3r-wipe-bg": "#FFFFFF",
                  "--p3r-wipe-border": "#FFFFFF",
                  "--p3r-active-text": "#000000",
                  "--p3r-wm-active": "rgba(1, 95, 204, 0.2)",
                } as CSSProperties
              }
              className={`p3r-action-btn relative inline-flex h-12 min-w-0 items-center justify-center whitespace-nowrap px-1.5 sm:px-2 text-sm font-black text-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-45 sm:text-base${pendingRing("check")}`}
            >
              <span
                aria-hidden
                className="p3r-action-face border-[1.5px] border-[#3CE2FF] bg-[#031F64] shadow-[3px_3px_0_#015FCC]"
              >
                <span className="p3r-watermark p3r-action-wm absolute -bottom-1.5 -right-1 text-[28px] sm:text-[36px] text-[#3CE2FF]/20">
                  CHECK
                </span>
              </span>
              <span className="p3r-action-fg relative z-[2] inline-flex flex-col items-center justify-center leading-none transition-colors duration-100">
                <span className="p3r-display text-[10px] sm:text-[11px] tracking-[-0.04em] text-current opacity-85">
                  CHECK
                </span>
                <span className="mt-0.5 inline-flex items-center gap-1 leading-tight">
                  <span>{pending?.type === "check" ? "过牌…" : "过牌"}</span>
                  <Kbd k="C" />
                </span>
              </span>
              <Haptic />
            </button>
          ) : (
            <button
              type="button"
              disabled={actionsLocked}
              onClick={() => handleActionClick("call")}
              style={
                {
                  "--p3r-underlay": "#C4001A",
                  "--p3r-wipe-bg": "#FFFFFF",
                  "--p3r-wipe-border": avail.isAllInCall ? "#C4001A" : "#FFFFFF",
                  "--p3r-active-text": "#000000",
                  "--p3r-wm-active": avail.isAllInCall
                    ? "rgba(196, 0, 26, 0.24)"
                    : "rgba(1, 95, 204, 0.22)",
                } as CSSProperties
              }
              className={`p3r-action-btn relative inline-flex h-12 min-w-0 items-center justify-center whitespace-nowrap px-1.5 sm:px-2 text-sm font-black disabled:cursor-not-allowed disabled:opacity-45 sm:text-base ${
                avail.isAllInCall ? "text-[#FF2A54]" : "text-[#F8FAFC]"
              }${pendingRing("call")}`}
            >
              <span
                aria-hidden
                className={`p3r-action-face border-[1.5px] ${
                  avail.isAllInCall
                    ? "border-[#FF2A54] bg-[#2a0714] shadow-[3px_3px_0_#C4001A]"
                    : "border-[#3CE2FF] bg-[#015FCC] shadow-[3px_3px_0_#00E5FF]"
                }`}
              >
                <span
                  className={`p3r-watermark p3r-action-wm absolute -bottom-1.5 -right-1 text-[28px] sm:text-[36px] ${
                    avail.isAllInCall ? "text-[#FF2A54]/24" : "text-[#FFFFFF]/20"
                  }`}
                >
                  {avail.isAllInCall ? "ALL-IN" : "CALL"}
                </span>
              </span>
              <span className="p3r-action-fg relative z-[2] inline-flex flex-col items-center justify-center leading-none tabular-nums transition-colors duration-100">
                {avail.isAllInCall ? (
                  <>
                    <span className="p3r-display text-[10px] sm:text-[11px] tracking-[-0.04em]">
                      ALL-IN{pending?.type === "call" ? "…" : ""}
                    </span>
                    <span className="mt-0.5 inline-flex items-center gap-1 font-mono text-xs font-black leading-tight sm:text-sm">
                      {avail.callAmount}
                      <Kbd k="C" />
                    </span>
                  </>
                ) : (
                  <>
                    <span className="p3r-display text-[10px] sm:text-[11px] tracking-[-0.04em] opacity-90">
                      CALL
                    </span>
                    <span className="mt-0.5 inline-flex items-center gap-1 leading-tight">
                      <span>
                        跟注 <span className="font-mono font-black">{avail.callAmount}</span>
                        {pending?.type === "call" ? "…" : ""}
                      </span>
                      <Kbd k="C" />
                    </span>
                  </>
                )}
              </span>
              <Haptic />
            </button>
          )}
          {avail.canBet || avail.canRaise ? (
            <button
              type="button"
              disabled={actionsLocked}
              onClick={() => handleActionClick(avail.canBet ? "bet" : "raise", raiseTo)}
              style={
                {
                  "--p3r-underlay": raiseTo >= avail.maxBetOrRaiseTo ? "#FFFFFF" : "#C4001A",
                  "--p3r-wipe-bg": "#FFFFFF",
                  "--p3r-wipe-border": raiseTo >= avail.maxBetOrRaiseTo ? "#C4001A" : "#FFFFFF",
                  "--p3r-active-text": "#000000",
                  "--p3r-wm-active": "rgba(196, 0, 26, 0.24)",
                } as CSSProperties
              }
              className={`p3r-action-btn relative inline-flex h-12 min-w-0 items-center justify-center whitespace-nowrap px-1.5 sm:px-2 text-sm font-black disabled:cursor-not-allowed disabled:opacity-45 sm:text-base ${
                raiseTo >= avail.maxBetOrRaiseTo ? "text-[#FFFFFF]" : "text-[#040812]"
              } ${isRight ? "col-span-2" : ""}${pendingRing("bet", "raise")}`}
            >
              <span
                aria-hidden
                className={`p3r-action-face border-[1.5px] ${
                  raiseTo >= avail.maxBetOrRaiseTo
                    ? "border-[#FF2A54] bg-[#C4001A] shadow-[3px_3px_0_#FFFFFF]"
                    : "border-[#FFFFFF]/80 bg-[#3CE2FF] shadow-[3px_3px_0_#015FCC]"
                }`}
              >
                <span
                  className={`p3r-watermark p3r-action-wm absolute -bottom-1.5 -right-1 text-[30px] sm:text-[38px] ${
                    raiseTo >= avail.maxBetOrRaiseTo ? "text-[#000000]/24" : "text-[#031F64]/20"
                  }`}
                >
                  {raiseTo >= avail.maxBetOrRaiseTo
                    ? "ALL-IN"
                    : avail.canBet
                      ? "BET"
                      : "RAISE"}
                </span>
              </span>
              <span className="p3r-action-fg relative z-[2] inline-flex flex-col items-center justify-center leading-none tabular-nums transition-colors duration-100">
                {pending && (pending.type === "bet" || pending.type === "raise") ? (
                  <span className="leading-tight">{pending.label}…</span>
                ) : raiseTo >= avail.maxBetOrRaiseTo ? (
                  <>
                    <span className="p3r-display text-[11px] sm:text-xs tracking-[-0.04em]">
                      ALL-IN
                    </span>
                    <span className="mt-0.5 inline-flex items-center gap-1 font-mono text-xs sm:text-sm leading-tight">
                      {avail.maxBetOrRaiseTo}
                      <Kbd k="R" />
                    </span>
                  </>
                ) : avail.canBet ? (
                  <>
                    <span className="p3r-display text-[10px] sm:text-[11px] tracking-[-0.04em] opacity-85">
                      BET
                    </span>
                    <span className="mt-0.5 inline-flex items-center gap-1 leading-tight">
                      <span>
                        下注 <span className="font-mono font-black">{raiseTo}</span>
                      </span>
                      <Kbd k="R" />
                    </span>
                  </>
                ) : (
                  <>
                    <span className="p3r-display text-[10px] sm:text-[11px] tracking-[-0.04em] opacity-85">
                      RAISE
                    </span>
                    <span className="mt-0.5 inline-flex items-center gap-1 leading-tight">
                      <span>
                        加注 <span className="font-mono font-black">{raiseTo}</span>
                      </span>
                      <Kbd k="R" />
                    </span>
                  </>
                )}
              </span>
              <Haptic />
            </button>
          ) : (
            <div
              className={`p3r-skew flex h-12 items-center justify-center border border-[#7FA1C3]/25 bg-[#081428]/70 text-xs sm:text-sm text-[#7FA1C3] ${
                isRight ? "col-span-2" : ""
              }`}
            >
              <span className="p3r-unskew">不可加注</span>
            </div>
          )}
        </>
      ) : isHost && canModifyBetweenHands ? (
        <>
          <button
            type="button"
            disabled={
              state.players.filter(
                (p) =>
                  p.chips > 0 &&
                  p.status !== "sitting_out" &&
                  !p.leaving &&
                  !p.away,
              ).length < 2
            }
            onClick={() => onStartGame(state.handNumber)}
            style={
              {
                "--p3r-underlay": "#C4001A",
                "--p3r-wipe-bg": "#FFFFFF",
                "--p3r-wipe-border": "#FFFFFF",
                "--p3r-active-text": "#000000",
                "--p3r-wm-active": "rgba(196, 0, 26, 0.2)",
              } as CSSProperties
            }
            className={`p3r-action-btn relative h-12 inline-flex items-center justify-center text-sm font-black text-[#040812] disabled:opacity-40 sm:text-base ${
              canShowAtShowdown
                ? "col-span-2"
                : isRight
                  ? "col-span-2"
                  : "col-span-3"
            }`}
          >
            <span
              aria-hidden
              className="p3r-action-face border-[1.5px] border-[#FFFFFF]/80 bg-[#3CE2FF] shadow-[4px_4px_0_#C4001A]"
            >
              <span className="p3r-watermark p3r-action-wm absolute -bottom-1 right-2 text-[34px] text-[#031F64]/20">
                DEAL
              </span>
            </span>
            <span className="p3r-action-fg relative z-[2] inline-flex items-center gap-2 transition-colors duration-100">
              <Play className="h-4 w-4 fill-current" />
              {state.handNumber === 0 ? "开始第一局" : "立即下一局"}
            </span>
            <Haptic />
          </button>
          {canShowAtShowdown && (
            <button
              type="button"
              disabled={!socketConnected || Boolean(me?.showCards)}
              onClick={() => onRevealHand(true)}
              style={{ "--wipe-color": "#00E5FF", "--wipe-text": "#040812" } as CSSProperties}
              className={`p3r-skew p3r-wipe relative inline-flex h-12 items-center justify-center border px-2 text-xs sm:text-sm font-bold ${
                isRight ? "col-span-2" : ""
              } ${
                me?.showCards
                  ? "border-[#1E62D0] bg-[#081428] text-[#7FA1C3] cursor-default"
                  : "border-[#00E5FF] bg-[#1E62D0] text-[#F8FAFC] shadow-[3px_3px_0_#00E5FF]"
              }`}
            >
              <span className="p3r-unskew gap-1.5">
                <Eye className="h-4 w-4" />
                {me?.showCards ? "已展示手牌" : "展示手牌"}
              </span>
              <Haptic />
            </button>
          )}
        </>
      ) : canShowAtShowdown ? (
        <button
          type="button"
          disabled={!socketConnected || Boolean(me?.showCards)}
          onClick={() => onRevealHand(true)}
          style={{ "--wipe-color": "#00E5FF", "--wipe-text": "#040812" } as CSSProperties}
          className={`p3r-skew p3r-wipe relative inline-flex h-12 items-center justify-center border px-3 text-sm font-bold sm:text-base ${
            isRight ? "col-span-2" : "col-span-3"
          } ${
            me?.showCards
              ? "border-[#1E62D0] bg-[#081428] text-[#7FA1C3] cursor-default"
              : "border-[#00E5FF] bg-[#1E62D0] text-[#F8FAFC] shadow-[3px_3px_0_#00E5FF]"
          }`}
        >
          <span className="p3r-unskew gap-2">
            <Eye className="h-4 w-4" />
            {me?.showCards ? "已向桌面展示手牌" : "展示手牌"}
          </span>
          <Haptic />
        </button>
      ) : canPreSelectShow ? (
        <button
          type="button"
          disabled={!socketConnected}
          onClick={() => onRevealHand(!me?.showCards)}
          className={`p3r-chamfer-sm relative inline-flex h-12 items-center justify-center gap-2 border px-3 text-xs sm:text-sm font-semibold transition ${
            isRight ? "col-span-2" : "col-span-3"
          } ${
            me?.showCards
              ? "border-[#00E5FF] bg-[#1E62D0]/45 text-[#00E5FF]"
              : "border-[#7FA1C3]/40 bg-[#081428]/90 text-[#F8FAFC] hover:border-[#00E5FF]"
          }`}
        >
          <Eye className="h-4 w-4" />
          {me?.showCards ? "已预约：本局结束后亮牌（点击取消）" : "本局结束后展示手牌"}
          <Haptic />
        </button>
      ) : canPreAct || preActionExecuting ? (
        (
          [
            { kind: "check_fold" },
            myToCall === 0 ? { kind: "check" } : { kind: "call", amount: myToCall },
            { kind: "call_any" },
          ] as PreAction[]
        ).map((pre) => {
          const selected = isSamePreAction(
            preActionExecuting ? (state.myPreAction ?? null) : shownPreAction,
            pre,
          );
          return (
            <button
              key={pre.kind}
              type="button"
              disabled={!socketConnected || preActionExecuting}
              onClick={() => togglePreAction(pre)}
              title="预选操作：轮到你时由服务器立即执行，省去一次网络往返"
              className={`p3r-chamfer-sm relative flex h-12 min-w-0 items-center justify-center gap-1.5 border px-1.5 text-xs font-semibold tabular-nums transition disabled:opacity-50 sm:gap-2 sm:text-sm ${
                isRight && pre.kind === "call_any" ? "col-span-2" : ""
              } ${
                selected
                  ? "border-[#00E5FF] bg-[#1E62D0]/45 text-[#00E5FF]"
                  : "border-[#7FA1C3]/35 bg-[#081428]/85 text-[#F8FAFC] hover:border-[#00E5FF]/80"
              }`}
            >
              <span
                className={`inline-flex h-4 w-4 shrink-0 items-center justify-center border ${
                  selected ? "border-[#00E5FF] bg-[#00E5FF] text-[#040812]" : "border-[#7FA1C3]"
                }`}
              >
                {selected && <Check className="h-3 w-3" />}
              </span>
              <span className="truncate">
                {PRE_ACTION_LABELS[pre.kind]}
                {pre.kind === "call" ? ` ${pre.amount}` : ""}
                {selected && preActionExecuting ? " · 执行中…" : ""}
              </span>
              <Haptic />
            </button>
          );
        })
      ) : null}
    </div>
  );

  // Sizing: presets + slider.
  const sizingEl =
    showSizing && avail ? (
      <div
        className={`flex shrink-0 flex-col gap-2 ${isRight ? "mt-auto" : "h-[92px]"} ${
          actionsLocked ? "pointer-events-none opacity-50" : ""
        }`}
      >
        <div
          className={
            isRight
              ? `grid ${presets.length > 5 ? "grid-cols-4" : "grid-cols-3"} gap-1.5`
              : `grid h-11 ${presets.length > 5 ? "grid-cols-7 gap-1" : "grid-cols-5 gap-1.5"} sm:gap-1.5`
          }
        >
          {presets.map((preset, idx) => {
            const amount = presetAmount(preset);
            const isAllIn = preset.kind === "allin";
            const isTimes = preset.kind === "times";
            const selected = presetPick === preset.label && amount === raiseTo;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setRaiseAmount(amount);
                  setPresetPick(preset.label);
                }}
                aria-pressed={selected}
                aria-label={`${preset.label} ${amount}`}
                title={
                  isTimes
                    ? `加注至 ${amount}（当前注 ${state.currentHighestBet} 的 ${preset.times} 倍）`
                    : `${avail.canBet ? "下注" : "加注至"} ${amount}`
                }
                className={`p3r-preset-btn p3r-chamfer-sm relative flex ${isRight ? "h-10" : "h-full"} min-w-0 flex-col items-center justify-center border px-0.5 leading-tight sm:px-1 ${
                  selected
                    ? "border-[#FFFFFF] bg-[#FFFFFF] text-[#000000]"
                    : isAllIn
                      ? "border-[#FF2A54] bg-[#2a0714] text-[#FF2A54]"
                      : isTimes
                        ? "border-[#015FCC] bg-[#031F64]/80 text-[#F8FAFC]"
                        : "border-[#3CE2FF]/45 bg-[#081428] text-[#F8FAFC]"
                }`}
              >
                <span className="pointer-events-none absolute right-1 top-0.5 hidden font-mono text-[9px] opacity-60 pointer-fine:inline">
                  {idx + 1}
                </span>
                <span className="whitespace-nowrap text-[11px] font-bold sm:text-sm">{preset.label}</span>
                <span
                  className={`p3r-preset-amt whitespace-nowrap font-mono text-[10px] font-bold tabular-nums sm:text-xs ${
                    selected ? "text-[#C4001A]" : "text-[#3CE2FF]"
                  }`}
                >
                  {amount}
                </span>
                <Haptic />
              </button>
            );
          })}
        </div>

        <div className="flex h-10 shrink-0 items-center gap-2">
          <input
            type="range"
            min={0}
            max={grid.last}
            step={1}
            value={grid.indexOf(raiseTo)}
            onChange={(e) => {
              setRaiseAmount(grid.at(Number(e.target.value)));
              setPresetPick(null);
            }}
            aria-label="下注金额"
            aria-valuetext={String(raiseTo)}
            className="p3r-slider min-w-0 flex-1 cursor-pointer"
          />
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => stepRaise(-1)}
              disabled={raiseTo <= avail.minBetOrRaiseTo}
              aria-label={`减少 ${chipUnit}`}
              title={`减少 ${chipUnit}`}
              className="relative flex h-9 w-9 items-center justify-center border border-[#7FA1C3]/40 bg-[#081428] text-[#F8FAFC] hover:border-[#00E5FF] disabled:opacity-35"
            >
              <Minus className="h-4 w-4" />
              <Haptic />
            </button>
            <input
              type="number"
              inputMode="numeric"
              min={avail.minBetOrRaiseTo}
              max={avail.maxBetOrRaiseTo}
              value={raiseAmount}
              onChange={(e) => {
                const v = Math.floor(Number(e.target.value));
                setRaiseAmount(Number.isNaN(v) ? avail.minBetOrRaiseTo : v);
                setPresetPick(null);
              }}
              onBlur={() => setRaiseAmount(raiseTo)}
              aria-label="下注金额（可直接输入）"
              className="w-20 sm:w-24 border border-[#00E5FF]/60 bg-[#040812] px-2 py-1.5 text-center font-mono text-sm font-bold tabular-nums text-[#00E5FF] focus:border-[#00E5FF] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => stepRaise(1)}
              disabled={raiseTo >= avail.maxBetOrRaiseTo}
              aria-label={`增加 ${chipUnit}`}
              title={`增加 ${chipUnit}`}
              className="relative flex h-9 w-9 items-center justify-center border border-[#7FA1C3]/40 bg-[#081428] text-[#F8FAFC] hover:border-[#00E5FF] disabled:opacity-35"
            >
              <Plus className="h-4 w-4" />
              <Haptic />
            </button>
          </div>
          {!isRight && !isFloat && modeSwitcher}
        </div>
      </div>
    ) : null;

  const statusEl = (
    <span
      className={`min-w-0 text-xs sm:text-sm ${
        isRight ? "line-clamp-2 short:line-clamp-1" : "truncate"
      } ${isMyTurn ? "font-bold text-[#00E5FF]" : "text-[#7FA1C3]"}`}
    >
      {statusText}
    </span>
  );

  const actionPanelEl = (
    <footer
      ref={panelRef}
      style={
        isFloat
          ? {
              transform: `translate3d(${floatOffset.x}px, ${floatOffset.y}px, 0)`,
              width: `min(${floatWidth}px, calc(100% - 24px))`,
            }
          : undefined
      }
      className={
        isFloat
          ? "p3r-glass p3r-chamfer pointer-events-auto absolute bottom-3 right-3 z-30 flex max-h-[calc(100%-16px)] flex-col gap-2 overflow-x-clip overflow-y-auto border border-[#00E5FF]/65 p-3 shadow-[5px_5px_0_#00E5FF]"
          : isRight
            ? "p3r-glass col-start-2 row-start-2 flex w-72 xl:w-80 flex-col gap-2.5 overflow-x-clip overflow-y-auto border-l border-[#00E5FF]/35 px-3.5 py-3.5"
            : "p3r-glass col-start-1 row-start-3 flex h-[calc(161px+max(0.75rem,env(safe-area-inset-bottom)))] flex-col overflow-x-clip border-t border-[#00E5FF]/40 px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6"
      }
    >
      {isFloat && (
        <div
          onPointerDown={handlePanelResizeStart}
          onDoubleClick={resetFloatWidth}
          title="左右拖动调整面板宽度，双击恢复默认"
          className="group absolute inset-y-0 left-0 z-10 flex w-2.5 cursor-ew-resize touch-none items-center justify-center"
        >
          <span className="h-10 w-1 bg-[#7FA1C3]/50 transition-colors group-hover:bg-[#00E5FF]" />
        </div>
      )}
      {isRight ? (
        <>
          <div className="flex shrink-0 items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center border border-[#7FA1C3]/30 bg-[#040812]/70 px-3 py-2">
              {statusEl}
            </div>
            {modeSwitcher}
          </div>
          {/* Landscape phones: the result goes here instead of under the board */}
          {state.street === "showdown" && state.showdownResults && (
            <div className="hidden space-y-0.5 border border-[#00E5FF]/45 bg-[#040812]/80 px-3 py-2 text-xs leading-relaxed text-[#F8FAFC] short:block">
              {resultLines}
            </div>
          )}
          <div className="flex-1" />
          {sizingEl}
        </>
      ) : (
        <div className="mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col gap-2">
          {/* Floating: the drag handle, with the layout switcher (and the status while sizing). */}
          {isFloat && (
            <div
              onPointerDown={handlePanelDragStart}
              title="按住可拖动操作面板位置"
              className="flex h-9 shrink-0 cursor-grab touch-none items-center justify-between gap-2 border border-[#1E62D0]/60 bg-[#040812]/85 px-2.5 active:cursor-grabbing"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <GripHorizontal className="h-4 w-4 shrink-0 text-[#00E5FF]" />
                {statusEl}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {(floatOffset.x !== 0 || floatOffset.y !== 0) && (
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={resetFloatPosition}
                    title="恢复默认右下角位置"
                    className="border border-[#7FA1C3]/40 bg-[#081428] px-1.5 py-0.5 text-[11px] text-[#F8FAFC] hover:border-[#00E5FF]"
                  >
                    归位
                  </button>
                )}
                {modeSwitcher}
              </div>
            </div>
          )}
          {(!isFloat || sizingEl) && (
            <div className="relative flex min-h-0 flex-1 flex-col justify-end">
              {sizingEl ?? (
                <>
                  <div
                    className={`flex h-full items-center justify-center px-2 text-center text-sm ${
                      isMyTurn ? "font-bold text-[#00E5FF]" : "text-[#7FA1C3]"
                    } ${!isFloat && modeSwitcher ? "sm:px-32" : ""}`}
                  >
                    <span className="line-clamp-2">{statusText}</span>
                  </div>
                  {!isFloat && modeSwitcher && (
                    <div className="absolute bottom-0 right-0 flex h-10 items-center">{modeSwitcher}</div>
                  )}
                </>
              )}
            </div>
          )}
          {actionButtonsEl}
        </div>
      )}
      {isRight && actionButtonsEl}
    </footer>
  );
  return (
    <div className={gridRootClass}>
      {/* Top Bar. Above the log panel (z-40), so its ⋯ menu and emote panel are not under it;
          below the dialogs (z-50). */}
      <header
        ref={headerRef}
        className="p3r-glass relative z-[45] col-span-full flex items-center justify-between gap-2 border-b border-[#00E5FF]/45 px-3 py-2 sm:py-2.5 sm:px-5"
      >
        <div ref={headerLeftRef} className="flex min-w-0 items-center gap-2 sm:gap-3">
          <div className="p3r-chamfer-sm flex shrink-0 items-center gap-1.5 border border-[#00E5FF]/70 bg-[#040812] px-2.5 py-1 text-sm sm:px-3 sm:text-base font-mono font-bold tabular-nums text-[#00E5FF] shadow-[2px_2px_0_#1E62D0]">
            <span>
              <span className="hidden sm:inline">房号 </span>
              {state.roomCode}
            </span>
            <button
              type="button"
              onClick={handleCopyInvite}
              title="复制邀请链接"
              className="p-0.5 text-[#7FA1C3] hover:text-[#F8FAFC]"
            >
              {copied ? (
                <Check className="h-4 w-4 text-[#00E5FF]" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
            </button>
          </div>

          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2 text-xs sm:text-sm text-[#F8FAFC]">
            <span className="p3r-chamfer-sm shrink-0 border border-[#7FA1C3]/40 bg-[#040812]/90 px-2 sm:px-2.5 py-0.5 font-mono font-bold tabular-nums">
              <span className="hidden sm:inline font-sans font-medium text-[#7FA1C3]">盲注 </span>
              {state.currentSmallBlind}/{state.currentBigBlind}
            </span>
            {state.config.enableBlindEscalation && (
              <span className="hidden border border-[#00E5FF]/50 bg-[#1E62D0]/30 px-2 py-0.5 font-mono text-xs font-bold text-[#00E5FF] sm:inline">
                Lv.{state.blindLevel}
              </span>
            )}
            {state.handNumber > 0 && (
              <span
                key={`hand-no-${state.handNumber}`}
                className="hidden font-mono text-[#7FA1C3] font-bold tabular-nums animate-deal sm:inline"
              >
                HAND #{state.handNumber}
              </span>
            )}
            {!socketConnected ? (
              <span className="inline-flex items-center gap-1 border border-[#FF2A54] bg-[#FF2A54]/25 px-2 py-0.5 text-xs font-bold text-[#FF2A54] animate-pulse">
                <WifiOff className="h-3.5 w-3.5" />
                重连中...
              </span>
            ) : rttMs !== null ? (
              <NetBadge rttMs={rttMs} />
            ) : null}
          </div>
        </div>

        <div
          ref={headerRightRef}
          className="relative z-10 flex shrink-0 items-center gap-1.5 bg-[#040812]/80"
        >
          {me && (
            <button
              type="button"
              onClick={() => onSetAway(!isAway)}
              title={isAway ? "回到游戏" : "暂离游戏（本局自动过牌/弃牌，下局暂不发牌）"}
              aria-label={isAway ? "回到游戏" : "暂离游戏"}
              className={`p3r-chamfer-sm nb-press inline-flex items-center gap-1 border px-2.5 py-1 text-xs font-bold ${
                isAway
                  ? "border-[#00E5FF] bg-[#00E5FF] text-[#040812]"
                  : "border-[#7FA1C3]/40 bg-[#081428] text-[#F8FAFC] hover:border-[#00E5FF]"
              }`}
            >
              <Coffee className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{isAway ? "回到游戏" : "暂离"}</span>
            </button>
          )}
          {canRebuyNow && (
            <button
              type="button"
              onClick={() => onRebuy(state.config.startingChips)}
              className={`p3r-chamfer-sm nb-press inline-flex items-center gap-0.5 border border-[#00E5FF] bg-[#00E5FF] px-2.5 py-1 text-xs font-black text-[#040812] shadow-[2px_2px_0_#1E62D0]${foldedCls}`}
            >
              <Plus className="h-3.5 w-3.5" />
              补码
            </button>
          )}
          {me && wideHeader && (
            <button
              type="button"
              onClick={() => (emoteOpen ? setEmoteOpen(false) : openEmotes())}
              title="表情与互动"
              aria-label="表情与互动"
              aria-expanded={emoteOpen}
              className={`p3r-chamfer-sm nb-press inline-flex items-center gap-1 border px-2.5 py-1 text-xs font-semibold ${
                emoteOpen
                  ? "border-[#00E5FF] bg-[#00E5FF] text-[#040812]"
                  : "border-[#7FA1C3]/40 bg-[#081428] text-[#F8FAFC] hover:border-[#00E5FF]"
              }`}
            >
              <Smile className={`h-3.5 w-3.5 ${emoteOpen ? "" : "text-[#00E5FF]"}`} />
              表情
            </button>
          )}
          <button
            type="button"
            title="更多操作"
            aria-label="更多操作"
            aria-expanded={menuOpen}
            onClick={() => {
              setEmoteOpen(false);
              setMenuOpen((v) => !v);
            }}
            className={`p3r-chamfer-sm nb-press relative inline-flex items-center gap-1 border p-1.5 ${
              menuOpen
                ? "border-[#00E5FF] bg-[#1E62D0] text-[#F8FAFC]"
                : "border-[#7FA1C3]/45 bg-[#081428] text-[#F8FAFC] hover:border-[#00E5FF]"
            }`}
          >
            <Ellipsis className="h-4 w-4" />
            {foldHeader && canRebuyNow && (
              <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rotate-45 border border-[#040812] bg-[#00E5FF]" />
            )}
          </button>
        </div>
        {menuOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
            <div className="fx-fade-up p3r-chamfer absolute right-2 top-full z-50 mt-1.5 max-h-[80dvh] w-60 overflow-y-auto border border-[#00E5FF]/65 bg-[#040812]/96 backdrop-blur-md p-1.5 shadow-[4px_4px_0_#00E5FF]">
              {[
                me
                  ? {
                      key: "away",
                      icon: Coffee,
                      label: isAway ? "回到游戏" : "暂离游戏",
                      run: () => onSetAway(!isAway),
                    }
                  : null,
                foldHeader && canRebuyNow
                  ? {
                      key: "rebuy",
                      icon: Plus,
                      label: `补码 +${state.config.startingChips}`,
                      run: () => onRebuy(state.config.startingChips),
                    }
                  : null,
                isHost && emptySeatCount > 0
                  ? { key: "bot", icon: Bot, label: "添加 1 个 Bot", run: () => onAddBots(1) }
                  : null,
                isHost && emptySeatCount > 1
                  ? {
                      key: "fill",
                      icon: Bot,
                      label: `用 Bot 填满（${emptySeatCount}）`,
                      run: () => onAddBots(emptySeatCount),
                    }
                  : null,
                isHost
                  ? {
                      key: "llm",
                      icon: Sparkles,
                      label: "添加 API 玩家（大模型）",
                      run: () => setShowLlmModal(true),
                    }
                  : null,
                isHost && hasBots && canModifyBetweenHands
                  ? { key: "clear", icon: Trash2, label: "清空所有 Bot / AI", run: onRemoveBots }
                  : null,
                isHost && (state.handNumber > 0 || state.phase !== "lobby") && !state.matchResult
                  ? { key: "stop", icon: Square, label: "停止游戏（弹出结算）", run: handleStopClick, danger: true }
                  : null,
                isHost && state.matchResult
                  ? { key: "reset", icon: Flag, label: "重置筹码 · 开始新一场", run: handleResetClick }
                  : null,
                isHost && state.handNumber > 0
                  ? {
                      key: "pause",
                      icon: state.phase === "paused" ? Play : Pause,
                      label: state.phase === "paused" ? "恢复自动下一局" : "暂停自动开局",
                      run: () => onSetPaused(state.phase !== "paused"),
                    }
                  : null,
                isHost
                  ? { key: "settings", icon: Settings, label: "房间设置", run: () => setShowSettings(true) }
                  : null,
                onOpenSeason ? { key: "season", icon: Trophy, label: "赛季排行榜", run: onOpenSeason } : null,
                {
                  key: "deck",
                  icon: Palette,
                  label: fourColor ? "改用双色牌" : "改用四色牌",
                  run: toggleFourColor,
                },
                {
                  key: "felt",
                  icon: PaintBucket,
                  label: feltFollow ? "氛围灯固定为电光青" : "氛围灯跟随筹码领先者",
                  run: toggleFeltFollow,
                },
                { key: "ledger", icon: History, label: "战绩流水", run: handleOpenLedger },
                { key: "replays", icon: Film, label: "Demo 回放", run: handleOpenReplays },
                {
                  key: "logs",
                  icon: ScrollText,
                  label: showLogs ? "关闭牌局日志" : "牌局日志",
                  run: () => setShowLogs((v) => !v),
                },
                { key: "leave", icon: LogOut, label: "离开房间", run: onLeave, danger: true },
              ]
                .filter((x): x is NonNullable<typeof x> => Boolean(x))
                .map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      void item.run();
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-[2px] px-3 py-2.5 text-left text-sm font-medium transition-colors hover:bg-[#1E62D0]/30 ${
                      "danger" in item && item.danger ? "text-[#FF2A54]" : "text-[#F8FAFC]"
                    }`}
                  >
                    <item.icon className="h-4 w-4 shrink-0" />
                    {item.label}
                  </button>
                ))}
              <div className="mt-1 border-t border-[#00E5FF]/30 px-1.5 pb-1 pt-2">
                <VolumeSlider s={sound} />
              </div>
            </div>
          </>
        )}
        {emoteOpen && me && wideHeader && (
          <EmotePicker
            players={state.players}
            myPlayerId={state.myPlayerId}
            target={emoteTarget}
            onTarget={setEmoteTarget}
            onSend={sendEmote}
            muted={emotesMuted}
            onToggleMuted={() => {
              setEmotesMuted((m) => {
                saveEmotesMuted(!m);
                return !m;
              });
            }}
            notice={emoteNotice}
            onClose={() => setEmoteOpen(false)}
          />
        )}
      </header>
      {emoteOpen && me && !wideHeader && (
        <EmotePicker
          sheet
          players={state.players}
          myPlayerId={state.myPlayerId}
          target={emoteTarget}
          onTarget={setEmoteTarget}
          onSend={sendEmote}
          muted={emotesMuted}
          onToggleMuted={() => {
            setEmotesMuted((m) => {
              saveEmotesMuted(!m);
              return !m;
            });
          }}
          notice={emoteNotice}
          onClose={() => setEmoteOpen(false)}
        />
      )}

      {/* Main Content */}
      <div
        ref={mainAreaRef}
        className="relative col-start-1 row-start-2 flex min-h-0 min-w-0 overflow-hidden"
      >
        {/* Table Area (P3R diagonal underwater geometry backdrop) */}
        <main className="relative flex-1 min-w-0 flex items-center justify-center p-2 sm:p-4 md:p-5 overflow-hidden">
          {/* Full-bleed diagonal P3R cobalt field split + parallel cyan seam */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 -z-20 bg-[#015FCC]/25"
            style={{ clipPath: "polygon(0 0, 68% 0, 36% 100%, 0 100%)" }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 -z-20 bg-[#3CE2FF]/45"
            style={{ clipPath: "polygon(69.1% 0, 69.35% 0, 37.35% 100%, 37.1% 100%)" }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 -z-20 bg-[#164BFA]/12"
            style={{ clipPath: "polygon(72.5% 0, 81% 0, 49% 100%, 40.5% 100%)" }}
          />
          {(!socketConnected || netDegraded) && (
            <div className="pointer-events-none absolute inset-x-0 top-2 z-30 flex justify-center px-3">
              {!socketConnected ? (
                <div className="flex items-center gap-2 rounded-full border border-rose-500/50 bg-rose-950/95 px-4 py-1.5 text-xs sm:text-sm font-semibold text-rose-100 shadow-xl">
                  <WifiOff className="h-4 w-4 shrink-0 animate-pulse" />
                  {serverRestarting
                    ? "服务器正在更新，马上自动恢复，牌局不会丢…"
                    : pending
                      ? `网络已断开，正在自动重连…你刚才的「${pending.label}」连上后会自动补发`
                      : "网络已断开，正在自动重连…（轮到你时倒计时仍在进行）"}
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-full border border-amber-500/50 bg-amber-950/95 px-4 py-1.5 text-xs sm:text-sm font-medium text-amber-100 shadow-xl">
                  <Wifi className="h-4 w-4 shrink-0 animate-pulse" />
                  网络不稳定，正在检测连接…
                </div>
              )}
            </div>
          )}
          {/* Narrow screens: the header has no room for it, so emotes open from the table's corner. */}
          {me && !wideHeader && (
            <button
              type="button"
              aria-label="表情与互动"
              aria-expanded={emoteOpen}
              onClick={() => (emoteOpen ? setEmoteOpen(false) : openEmotes())}
              className="absolute bottom-2 left-2 z-20 flex h-10 w-10 items-center justify-center nb-sm nb-press rounded-full bg-slate-900 text-amber-300 active:scale-95"
            >
              <Smile className="h-5 w-5" />
            </button>
          )}
          <div
            ref={tableRef}
            className="relative w-full max-w-5xl h-full min-h-[440px] sm:min-h-[520px] max-h-[820px] short:min-h-0 tight:min-h-0"
          >
            {/* P3R Tactical Arena (dynamic underwater geometry + radar HUD) */}
            <div className="p3r-arena-frame p3r-chamfer absolute inset-x-[6%] inset-y-[12%] p-2 sm:p-3">
              {/* Sharp white corner crosshair dots on arena perimeter */}
              <span aria-hidden className="pointer-events-none absolute left-1.5 top-1.5 h-1.5 w-1.5 bg-[#FFFFFF]" />
              <span aria-hidden className="pointer-events-none absolute right-1.5 bottom-1.5 h-1.5 w-1.5 bg-[#FFFFFF]" />
              <div
                className="p3r-arena p3r-chamfer relative h-full w-full flex flex-col items-center justify-center px-5 lg:pb-12 text-center overflow-hidden"
                style={{
                  borderColor: feltFollow
                    ? withAlpha(colorStyle(feltColor).accent, 0.45)
                    : undefined,
                }}
              >
                {/* Dynamic cobalt slanted sweep & structural geometric overlay */}
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-[6%_2%_4%_24%] bg-[#015FCC]/28"
                  style={{
                    clipPath: "polygon(40% 0, 100% 7%, 72% 100%, 0 90%)",
                    transform: "rotate(-5deg)",
                  }}
                />
                {/* Skewed architectural frame & diagonal cutline */}
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-[12%] border border-[#83A5FF]/20"
                  style={{ transform: "skewX(-14deg)" }}
                />
                {/* Underwater caustics, bubbles & radar rings SVG (kept low-opacity to keep cards legible) */}
                <svg
                  viewBox="0 0 1000 600"
                  preserveAspectRatio="xMidYMid slice"
                  aria-hidden
                  className="pointer-events-none absolute inset-0 h-full w-full"
                >
                  <g className="p3r-caustic-layer" opacity="0.28">
                    <ellipse cx="340" cy="180" rx="220" ry="70" fill="#3CE2FF" opacity="0.08" transform="rotate(-14 340 180)" />
                    <ellipse cx="670" cy="410" rx="240" ry="85" fill="#164BFA" opacity="0.14" transform="rotate(-14 670 410)" />
                  </g>
                  <g className="p3r-bubble-rise" opacity="0.35">
                    <circle cx="190" cy="440" r="5" fill="none" stroke="#8EF5FF" strokeWidth="1.2" />
                    <circle cx="235" cy="390" r="2.5" fill="#3CE2FF" opacity="0.6" />
                    <circle cx="810" cy="210" r="6" fill="none" stroke="#8EF5FF" strokeWidth="1" />
                    <circle cx="760" cy="470" r="3" fill="#3CE2FF" opacity="0.5" />
                    <circle cx="145" cy="185" r="3.5" fill="none" stroke="#FFFFFF" strokeWidth="1" opacity="0.45" />
                  </g>
                  <circle cx="500" cy="300" r="145" fill="none" stroke="#3CE2FF" strokeWidth="1" strokeDasharray="6 8" opacity="0.24" />
                  <circle cx="500" cy="300" r="238" fill="none" stroke="#83A5FF" strokeWidth="1" opacity="0.26" />
                  <circle cx="500" cy="300" r="345" fill="none" stroke="#00E5FF" strokeWidth="0.75" strokeDasharray="3 10" opacity="0.16" />
                  <line x1="80" y1="300" x2="920" y2="300" stroke="#83A5FF" strokeWidth="0.75" opacity="0.18" />
                  <line x1="500" y1="40" x2="500" y2="560" stroke="#83A5FF" strokeWidth="0.75" opacity="0.18" />
                  <line x1="80" y1="560" x2="430" y2="60" stroke="#FFFFFF" strokeWidth="1" opacity="0.14" />
                  <line x1="590" y1="560" x2="930" y2="40" stroke="#3CE2FF" strokeWidth="1" opacity="0.16" />
                  <path d="M 30 70 L 30 30 L 70 30" fill="none" stroke="#FFFFFF" strokeWidth="2" opacity="0.5" />
                  <path d="M 930 570 L 970 570 L 970 530" fill="none" stroke="#FFFFFF" strokeWidth="2" opacity="0.5" />
                </svg>

                {/* Pot row + board */}
                <div
                  ref={centerRef}
                  className="relative z-10 flex flex-col items-center"
                  style={{ transform: `translateY(${centerFit.dy}px) scale(${centerFit.s})` }}
                >
                {/* Street & Asymmetric POT Tactical Nameplate */}
                <div data-fx-avoid data-fit className="mb-3 flex flex-wrap items-center justify-center gap-2.5">
                  <span className="p3r-trapezoid-both inline-flex items-center border-b-2 border-[#3CE2FF] bg-[#015FCC] px-3.5 py-0.5 text-xs sm:text-sm font-black tracking-wide text-[#FFFFFF] shadow-[3px_3px_0_#040812]">
                    <span className="p3r-display italic tracking-tight">{STREET_LABELS[state.street].split(" (")[0]}</span>
                  </span>
                  <span
                    ref={potRef}
                    aria-hidden={state.totalPot > 0 ? undefined : true}
                    style={
                      state.street === "showdown"
                        ? { transitionDelay: `${transition?.showdownNew ? transition.payoutAt + 200 : 0}ms` }
                        : undefined
                    }
                    className={`relative isolate inline-flex items-stretch transition-opacity duration-500 ${
                      state.totalPot > 0 ? "" : "invisible"
                    } ${state.street === "showdown" ? "opacity-40" : ""}`}
                  >
                    {/* Red offset backing shard */}
                    <span
                      aria-hidden
                      className="p3r-trapezoid-both pointer-events-none absolute inset-0 -z-10 translate-x-[4px] translate-y-[4px] bg-[#C4001A]"
                    />
                    {/* Dual-tone asymmetric trapezoid nameplate */}
                    <span className="p3r-trapezoid-both inline-flex items-center overflow-hidden border border-[#FFFFFF] bg-[#040812]">
                      <span className="p3r-watermark inline-flex items-center bg-[#FFFFFF] pl-3 pr-2.5 py-0.5 text-base sm:text-xl font-black text-[#000000]">
                        POT
                      </span>
                      <span className="inline-flex items-center gap-1.5 px-3 py-0.5 text-lg sm:text-2xl font-mono font-black tabular-nums text-[#3CE2FF]">
                        <Coins className="h-3.5 w-3.5 text-[#FFFFFF]" />
                        <RollingNumber
                          key={state.handNumber}
                          value={state.totalPot}
                          durationMs={350}
                          className="tabular-nums text-[#FFFFFF]"
                        />
                      </span>
                    </span>
                  </span>
                  {isHost && state.handNumber > 0 && (
                    <button
                      type="button"
                      onClick={() => onSetPaused(state.phase !== "paused")}
                      title={state.phase === "paused" ? "恢复自动下一局" : "暂停自动开局"}
                      aria-label={state.phase === "paused" ? "恢复自动下一局" : "暂停自动开局"}
                      className={`p3r-chamfer-sm nb-press inline-flex items-center gap-1 border py-[3px] text-xs sm:text-sm font-semibold transition ${
                        compactPills ? "px-2" : "px-3"
                      } ${narrowTable && handInProgress ? "invisible" : ""} ${
                        state.phase === "paused"
                          ? "border-[#00E5FF] bg-[#00E5FF] text-[#040812]"
                          : "border-[#7FA1C3]/40 bg-[#081428] text-[#F8FAFC] hover:border-[#00E5FF]"
                      }`}
                    >
                      {state.phase === "paused" ? (
                        <Play className="h-3.5 w-3.5" />
                      ) : (
                        <Pause className="h-3.5 w-3.5" />
                      )}
                      {!compactPills && (state.phase === "paused" ? "恢复自动下一局" : "暂停自动开局")}
                    </button>
                  )}
                </div>

                {/* Community cards */}
                <div data-fx-avoid data-fit className="relative flex items-center justify-center gap-2 sm:gap-3">
                  {Array.from({ length: 5 }, (_, i) => {
                    const card = state.communityCards[i];
                    return card ? (
                      <Enter
                        key={`board-${state.handNumber}-${i}-${card}`}
                        fx={animate ? "fx-flip" : null}
                        style={{
                          animationDelay: `${
                            (transition?.boardDelay ?? 0) +
                            Math.max(0, i - prevBoardCount) * FX.boardStagger
                          }ms`,
                        }}
                      >
                        <PlayingCard
                          card={card}
                          size={boardSize}
                          fourColor={fourColor}
                          highlight={Boolean(boardBest?.includes(card))}
                          dimmed={Boolean(boardBest && !boardBest.includes(card))}
                          emphasisDelayMs={emphasisDelay}
                        />
                      </Enter>
                    ) : (
                      <div
                        key={`slot-${i}`}
                        className={`${BOARD_SLOT[boardSize]} p3r-chamfer-card border border-dashed border-[#00E5FF]/25 bg-[#040812]/35 ${
                          state.street === "waiting" ? "invisible" : ""
                        }`}
                      />
                    );
                  })}
                  {state.street === "waiting" && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-2 text-center text-sm font-semibold text-[#F8FAFC] sm:text-base">
                      {state.matchResult ? (
                        <>
                          <span>
                            {state.matchResult.reason === "last_survivor" && state.matchResult.championName
                              ? `本场对局已决出胜者：${state.matchResult.championName}`
                              : state.matchResult.reason === "player_busted"
                                ? "有玩家筹码归零出局，已生成终局结算"
                                : "本场游戏已停止，已生成终局结算"}
                          </span>
                          <button
                            type="button"
                            onClick={() => setDismissedMatchAt(null)}
                            className="p3r-skew inline-flex items-center border border-[#00E5FF] bg-[#00E5FF] px-3.5 py-1.5 text-xs font-black text-[#040812] shadow-[3px_3px_0_#1E62D0] hover:bg-[#F8FAFC]"
                          >
                            <span className="p3r-unskew gap-1.5">
                              <Flag className="h-3.5 w-3.5" />
                              查看终局结算
                            </span>
                          </button>
                        </>
                      ) : state.players.length < 2 ? (
                        <span className="text-[#7FA1C3]">等待更多好友加入（至少 2 人可开局）...</span>
                      ) : isHost ? (
                        <span className="text-[#00E5FF]">全员就绪，点击「开始第一局」</span>
                      ) : (
                        <span className="text-[#7FA1C3]">等待房主开始游戏...</span>
                      )}
                    </div>
                  )}
                </div>

                {/* Under the board: result or side pots */}
                <div className="pointer-events-none absolute left-1/2 top-full z-20 mt-2.5 flex w-max max-w-[min(32rem,92vw)] -translate-x-1/2 flex-col items-center">
                  {state.street !== "showdown" && state.pots.length > 1 && (
                    <div className="flex flex-wrap justify-center gap-2">
                      {state.pots.map((pot, idx) => (
                        <span
                          key={`pot-${idx}`}
                          className="p3r-trapezoid-both border-b-2 border-[#C4001A] bg-[#040812]/95 px-3 py-0.5 font-mono text-xs font-black tabular-nums text-[#FFFFFF] shadow-[2px_2px_0_#015FCC] sm:text-sm"
                        >
                          <span className="p3r-display mr-1 text-[#3CE2FF]">
                            {idx === 0 ? "MAIN" : `SIDE ${idx}`}
                          </span>
                          {pot.amount}
                        </span>
                      ))}
                    </div>
                  )}
                {/* Showdown Summary Banner */}
                {state.street === "showdown" && state.showdownResults && (
                  <Enter
                    key={`result-${state.handNumber}`}
                    fx={animate ? "fx-fade-up" : null}
                    style={
                      {
                        "--delay": `${transition?.showdownNew ? (boardBest ? transition.highlightAt : transition.payoutAt) : 0}ms`,
                      } as CSSProperties
                    }
                    className="p3r-trapezoid-both relative z-20 max-w-lg border-2 border-[#FFFFFF] bg-[#040812]/95 short:hidden px-5 py-2 text-xs sm:text-sm font-bold text-[#F8FAFC] shadow-[4px_4px_0_#C4001A]"
                  >
                    {resultLines}
                  </Enter>
                )}
                </div>
                </div>
              </div>
            </div>

            {/* Seated Players */}
            {seatSlots.map((slot) => (
              <div
                key={`seat-${slot.seatIndex}`}
                ref={(el) => {
                  if (el) seatEls.current.set(slot.seatIndex, el);
                  else seatEls.current.delete(slot.seatIndex);
                }}
                className={`absolute -translate-x-1/2 z-10 ${
                  slot.seatIndex === me?.seatIndex ? "" : "-translate-y-1/2"
                }`}
                style={{
                  // Keep side seats fully on screen on narrow phones.
                  left: `clamp(${seatHalfWidth(slot.seatIndex)}px, ${slot.xPct}%, calc(100% - ${seatHalfWidth(slot.seatIndex)}px))`,
                  // Your own seat sits on the bottom edge: it is the tallest block (big cards).
                  // The others never reach past the table's top or bottom edge (short screens).
                  ...(slot.seatIndex === me?.seatIndex
                    ? { bottom: "0.5%" }
                    : {
                        top: `clamp(${seatHalfHeight(slot.seatIndex)}px, ${slot.yPct}%, calc(100% - ${seatHalfHeight(slot.seatIndex)}px))`,
                      }),
                }}
              >
                <SeatBadge
                  player={slot.player}
                  seatIndex={slot.seatIndex}
                  isSelf={slot.player?.playerId === state.myPlayerId}
                  isDealer={state.dealerSeat === slot.seatIndex}
                  isSB={state.sbSeat === slot.seatIndex}
                  isBB={state.bbSeat === slot.seatIndex}
                  isActive={state.activeSeat === slot.seatIndex}
                  isWinner={
                    slot.player ? winnerIdSet.has(slot.player.playerId) : false
                  }
                  winAmount={
                    slot.player ? (winAmountByPlayer.get(slot.player.playerId) ?? 0) : 0
                  }
                  bigBlind={state.currentBigBlind}
                  countdown={state.activeSeat === slot.seatIndex ? turnClock : null}
                  canKick={
                    ((Boolean(isHost) && canModifyBetweenHands) || isAdmin) &&
                    Boolean(slot.player) &&
                    !slot.player?.leaving &&
                    slot.player?.playerId !== state.myPlayerId
                  }
                  onSit={
                    !slot.player && me && !me.leaving && canModifyBetweenHands
                      ? () => onChangeSeat(slot.seatIndex)
                      : undefined
                  }
                  fourColor={fourColor}
                  compact={state.config.maxPlayers >= 7 || (narrowTable && state.config.maxPlayers >= 5)}
                  handNumber={state.handNumber}
                  motion={motionFor(slot.seatIndex, slot.player?.playerId)}
                  handHint={slot.seatIndex === me?.seatIndex ? state.handHint : undefined}
                  equity={slot.player ? state.equity?.[slot.player.playerId] : undefined}
                  equityDelay={equityDelay}
                  onSelect={
                    slot.player && me && !slot.player.leaving
                      ? () => openEmotes(slot.player!.playerId === state.myPlayerId ? null : slot.player!.playerId)
                      : undefined
                  }
                  pendingLabel={
                    slot.player?.playerId === state.myPlayerId
                      ? pending?.label
                      : undefined
                  }
                  onKick={onKick}
                />
              </div>
            ))}

            <TableFx state={state} transition={transition} geom={geom} animate={animate} />
            <EmoteLayer geom={geom} players={state.players} myPlayerId={state.myPlayerId} muted={emotesMuted} />
          </div>
        </main>

        {/* Action Log Side Panel / Mobile Overlay */}
        {showLogs && (
          <aside className="p3r-glass absolute right-0 top-0 bottom-0 z-40 w-80 max-w-[90vw] border-l border-[#00E5FF]/60 flex flex-col shadow-[-4px_0_0_#00E5FF]">
            <div className="flex items-center justify-between border-b border-[#00E5FF]/35 px-4 py-3 text-sm font-bold text-[#F8FAFC]">
              <span className="p3r-display text-xs tracking-wider text-[#00E5FF]">TACTICAL LOG // 牌局日志</span>
              <button
                type="button"
                onClick={() => setShowLogs(false)}
                className="border border-[#7FA1C3]/40 px-2 py-0.5 text-xs text-[#7FA1C3] hover:border-[#00E5FF] hover:text-[#F8FAFC]"
              >
                关闭
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-2 text-xs sm:text-sm">
              {[...state.logs].reverse().map((log) => (
                <div
                  key={log.id}
                  className={`p3r-chamfer-sm border px-3 py-2 ${
                    log.kind === "win"
                      ? "border-[#00E5FF]/60 bg-[#00E5FF]/15 text-[#00E5FF] font-bold"
                      : log.kind === "street"
                        ? "border-[#1E62D0] bg-[#1E62D0]/25 text-[#F8FAFC] font-bold"
                        : log.kind === "system"
                          ? "border-[#7FA1C3]/20 bg-[#040812]/50 text-[#7FA1C3]"
                          : "border-[#7FA1C3]/25 bg-[#040812]/80 text-[#F8FAFC]"
                  }`}
                >
                  {log.text}
                </div>
              ))}
            </div>
          </aside>
        )}

        {effectiveMode === "float" && actionPanelEl}
      </div>

      {effectiveMode !== "float" && actionPanelEl}

      {showLedger && (
        <LedgerModal
          ledger={ledgerData}
          loading={ledgerLoading}
          onClose={() => setShowLedger(false)}
        />
      )}

      {showReplays && (
        <ReplayModal
          demos={demosList}
          loading={demosLoading}
          fourColor={fourColor}
          onRefresh={() => void refreshDemos()}
          onFetchDemo={onFetchDemo}
          onClose={() => setShowReplays(false)}
        />
      )}

      {showSettings && (
        <SettingsModal
          config={state.config}
          canEdit={canModifyBetweenHands}
          onSave={(patch) => {
            onUpdateConfig(patch);
            setShowSettings(false);
          }}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showLlmModal && isHost && (
        <LlmAgentsModal
          emptySeatCount={emptySeatCount}
          onFetchStatus={onFetchLlmStatus}
          onSaveConfig={onSaveLlmConfig}
          onAddAgents={onAddLlmAgents}
          onClose={() => setShowLlmModal(false)}
        />
      )}

      {showSettlement && state.matchResult && (
        <MatchSettlementModal
          settlement={state.matchResult}
          myPlayerId={state.myPlayerId}
          isHost={isHost}
          onResetMatch={onStopGame}
          onLeave={onLeave}
          onClose={() => setDismissedMatchAt(state.matchResult!.endedAt)}
        />
      )}

      {confirmAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setConfirmAction(null)}
        >
            <div
              className="p3r-chamfer p3r-glass w-full max-w-sm border border-[#00E5FF] p-5 shadow-[5px_5px_0_#00E5FF]"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="text-base font-bold text-[#F8FAFC]">
                {confirmAction === "stop_settle"
                  ? "停止游戏并生成结算"
                  : "重置筹码并回到准备状态"}
              </h3>
              <p className="mt-2 text-xs sm:text-sm leading-relaxed text-[#7FA1C3]">
                {confirmAction === "stop_settle"
                  ? "确定要停止当前游戏并为全员弹出结算面板吗？若牌局正在进行中将退回本局已下注筹码（可在结算面板再点「重置筹码 · 开始新一场」）。"
                  : `确定要将全员筹码重置为 ${state.config.startingChips} 并回到初始准备状态吗？`}
              </p>
              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmAction(null)}
                  className="p3r-chamfer-sm nb-press border border-[#7FA1C3]/40 bg-[#081428] px-4 py-2 text-xs sm:text-sm font-semibold text-[#F8FAFC] hover:border-[#00E5FF]"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const act = confirmAction;
                    setConfirmAction(null);
                    if (act === "stop_settle") onEndMatch();
                    else onStopGame();
                  }}
                  className={`p3r-chamfer-sm nb-press border px-4 py-2 text-xs sm:text-sm font-black ${
                    confirmAction === "stop_settle"
                      ? "border-[#FF2A54] bg-[#FF2A54] text-[#F8FAFC]"
                      : "border-[#00E5FF] bg-[#00E5FF] text-[#040812]"
                  }`}
                >
                  {confirmAction === "stop_settle" ? "确定停止并结算" : "确定重置筹码"}
                </button>
              </div>
            </div>
        </div>
      )}
    </div>
  );
}
