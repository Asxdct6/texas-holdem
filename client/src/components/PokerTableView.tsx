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
  Copy,
  Ellipsis,
  Eye,
  Film,
  Flag,
  GripVertical,
  History,
  LogOut,
  PaintBucket,
  Palette,
  PanelBottom,
  PanelRight,
  Pause,
  PictureInPicture2,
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
  Users,
  Wifi,
  WifiOff,
  X,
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
import { Dialog } from "./Dialog";
import { LogText, PlayingCard } from "./PlayingCard";
import { chipUnitFor, raiseGrid } from "./betSizing";
import { SeatBadge, type SeatMotion, type TurnClock } from "./SeatBadge";
import { TableStats } from "./TableStats";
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
import { Key, Pad, type MenuItem } from "./Pad";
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
import { DEFAULT_COLOR, colorStyle, leaderColor } from "../theme";
import { sfx } from "../utils/sound";
import { buzz, useTurnAlert, useWakeLock } from "../utils/attention";
import { useClickAway } from "../utils/clickAway";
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
  // The board of a portrait phone goes between the upper two of each side: keep that gap open.
  9: [
    [50, 88],
    [16, 80],
    [9, 55.5],
    [14, 22],
    [35, 10],
    [65, 10],
    [86, 22],
    [91, 55.5],
    [84, 80],
  ],
};

/** With the floating panel in the lower right corner, only two seats fit on that side. */
const CORNER_LAYOUTS: Record<number, Array<[number, number]>> = {
  ...SEAT_LAYOUTS,
  8: [
    [50, 88],
    [16, 76],
    [9, 47],
    [19, 17],
    [47, 10],
    [73, 11],
    [91, 47],
    [86, 76],
  ],
  9: [
    [50, 88],
    [16, 80],
    [9, 50],
    [14, 20],
    [35, 10],
    [54, 10],
    [74, 10],
    [91, 50],
    [87, 80],
  ],
};
/** The floating panel at its tallest (on your turn), and how far it hangs from the corner. */
const FLOAT_TALL = 202;
const FLOAT_MARGIN = 16;

/** Nine seats on a landscape phone: three down each side need the table's whole height. */
const NINE_SEATS_LOW: Array<[number, number]> = [
  [50, 88],
  [15, 81],
  [9, 48],
  [14, 10],
  [36, 10],
  [64, 10],
  [86, 10],
  [91, 48],
  [85, 81],
];

const STREET_LABELS: Record<RoomStateView["street"], string> = {
  waiting: "等待开局",
  preflop: "翻牌前",
  flop: "翻牌",
  turn: "转牌",
  river: "河牌",
  showdown: "摊牌",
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
/** Two lines of the log: with less room than that in the column, it opens over the table. */
const LOG_MIN_HEIGHT = 64;
const PANEL_MODE_KEY = "holdem_panel_mode_v1";
const PANEL_FLOAT_POS_KEY = "holdem_panel_float_pos_v1";
/** The floating panel's width (px), set by dragging its left edge. */
const PANEL_FLOAT_WIDTH_KEY = "holdem_panel_float_width_v1";
const FLOAT_WIDTH_DEFAULT = 460;
const FLOAT_WIDTH_MIN = 440;
const FLOAT_WIDTH_MAX = 720;

type PanelMode = "float" | "bottom" | "right";

/** Screens the action panel docks beside the table by default: wide ones and landscape phones. */
const DOCK_QUERY =
  "(min-width: 1024px), (orientation: landscape) and (min-width: 768px), (orientation: landscape) and (min-width: 640px) and (max-height: 600px)";
/** Tablets and computers, where plates and figures are bigger (the `roomy` variant in index.css). */
const ROOMY_QUERY = "(min-width: 40rem) and (min-height: 601px)";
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

/** Half the size of a bet on the table (chips + amount), plus a little air; bigger where there is room. */
const BET_HALF_SMALL = { w: 30, h: 13 };
const BET_HALF_LARGE = { w: 40, h: 16 };
type Half = typeof BET_HALF_SMALL;

/** How far a bet may move from its usual spot to find a free one, nearest first. */
const BET_NUDGES: Point[] = [];
for (let y = -120; y <= 120; y += 4) {
  for (let x = -240; x <= 240; x += 4) BET_NUDGES.push({ x, y });
}
BET_NUDGES.sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));

function betOverlaps(p: Point, half: Half, r: Rect): boolean {
  return p.x + half.w > r.x && p.x - half.w < r.x + r.w && p.y + half.h > r.y && p.y - half.h < r.y + r.h;
}

/**
 * Where a seat's bet sits: just outside the seat block, on the way to the middle of the table.
 * If that lands on the board, the pot row, the host buttons, a seat or another seat's bet (narrow
 * screens), it moves to the nearest free spot.
 */
function betSpot(
  seat: Rect,
  deck: Point,
  taken: Rect[],
  otherBets: Rect[],
  area: { w: number; h: number },
  half: Half,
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
  // Clear of the seat whichever way it lies: a bet is wider than it is tall.
  const clear = Math.abs(ux) * half.w + Math.abs(uy) * half.h + 8;
  const along = Math.min(exit + clear, dist * 0.8);
  const spot = { x: center.x + ux * along, y: center.y + uy * along };
  const nearestFree = (rects: Rect[]): Point | undefined => {
    for (const n of BET_NUDGES) {
      const c = { x: spot.x + n.x, y: spot.y + n.y };
      if (
        c.x >= half.w &&
        c.x <= area.w - half.w &&
        c.y >= half.h &&
        c.y <= area.h - half.h &&
        !rects.some((r) => betOverlaps(c, half, r))
      )
        return c;
    }
  };
  return nearestFree([...taken, ...otherBets]) ?? nearestFree(taken) ?? spot;
}

/**
 * An empty place on the board: the exact size of the card that lands in it (PlayingCard's sm/md),
 * so the row keeps its height from the first card to the river.
 */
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
    <kbd className="ml-1 hidden rounded-md bg-black/25 px-1.5 py-1 font-sans text-[10px] font-semibold leading-none opacity-70 pointer-fine:inline-block">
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
    r(a.width) === r(b.width) &&
    r(a.height) === r(b.height) &&
    pt(a.pot, b.pot) &&
    pt(a.deck, b.deck) &&
    pt(a.beyond, b.beyond) &&
    r(a.underBoard) === r(b.underBoard)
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
  const landscapePhone = useMedia("(orientation: landscape) and (max-height: 600px)");
  const columnFits = useMedia("(min-width: 1200px) and (min-height: 601px)");
  const xlScreen = useMedia("(min-width: 1280px)");
  // The felt takes the chip leader's colour, fading over when the lead changes hands.
  const feltColor = feltFollow ? leaderColor(state.players) : DEFAULT_COLOR;
  const feltStyle = useMemo(() => {
    const [center, middle, edge] = colorStyle(feltColor).felt;
    return { "--felt-c": center, "--felt-m": middle, "--felt-e": edge } as CSSProperties;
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
  const [confirmAction, setConfirmAction] = useState<
    "stop_settle" | "reset_chips" | "clear_bots" | "leave" | null
  >(null);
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
  // Default: floating on computers (it covers a corner of the felt, which a big screen can spare);
  // on phones and tablets, beside the table where there is room, else under it: floating there
  // would sit on your own seat.
  const effectiveMode: PanelMode = !canFloat
    ? "bottom"
    : (panelMode ?? (floatByDefault ? "float" : dockByDefault ? "right" : "bottom"));

  /**
   * Computers: what the header says elsewhere goes into a column of blocks beside the table. With the
   * action panel on the other side too, only a wide screen has room for both.
   */
  const sideColumn = columnFits && (xlScreen || effectiveMode !== "right");
  /** The log is always there in what the column has left over; with too little of that, it opens over the table. */
  const logSpaceRef = useRef<HTMLDivElement>(null);
  const [logFits, setLogFits] = useState(false);
  useLayoutEffect(() => {
    const space = logSpaceRef.current;
    if (!space) return;
    const measure = () => setLogFits(space.clientHeight >= LOG_MIN_HEIGHT);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(space);
    return () => ro.disconnect();
  }, [sideColumn]);
  const logInColumn = sideColumn && logFits;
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
    if (!header || !left || !right) return setFoldHeader(false); // the column is there instead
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
  }, [measureHeader, sideColumn]);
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

  // The floating panel where it belongs, in the lower right corner: the seats make room for it (at
  // its tallest, so they stay put when it grows on your turn). Moved elsewhere, it is on its own.
  const panelInCorner =
    effectiveMode === "float" && !landscapePhone && Math.hypot(floatOffset.x, floatOffset.y) < 12;

  // Build clockwise seat list rotated so `me` is at index 0 (bottom center)
  const seatSlots = useMemo(() => {
    const max = Math.max(2, Math.min(9, state.config.maxPlayers));
    const anchorSeat = me?.seatIndex ?? 0;
    const bySeat = new Map(state.players.map((p) => [p.seatIndex, p]));
    const preset =
      max === 9 && landscapePhone ? NINE_SEATS_LOW : (panelInCorner ? CORNER_LAYOUTS : SEAT_LAYOUTS)[max];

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
  }, [state.config.maxPlayers, state.players, me?.seatIndex, landscapePhone, panelInCorner]);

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
  /** Seats with chips in front of them, earliest first. */
  const betOrder = useRef<number[]>([]);
  const [geom, setGeom] = useState<TableGeometry | null>(null);
  const [, setResizeTick] = useState(0);
  useEffect(() => {
    const el = tableRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setResizeTick((t) => t + 1));
    ro.observe(el);
    if (mainAreaRef.current) ro.observe(mainAreaRef.current);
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
    const outer = mainAreaRef.current?.getBoundingClientRect() ?? box;
    const beyond = { x: outer.right - box.right, y: outer.bottom - box.bottom };
    // Where no bet may lie: the pot and the board, and the floating panel in its corner.
    const middle = [...el.querySelectorAll<HTMLElement>("[data-fx-avoid]")]
      .map((n) => local(n.getBoundingClientRect()))
      .filter((r) => r.w > 0 && r.h > 0);
    const boardBottom = Math.max(0, ...middle.map((r) => r.y + r.h));
    if (panelInCorner)
      middle.push({
        x: box.width + beyond.x - FLOAT_MARGIN - floatWidth,
        y: box.height + beyond.y - FLOAT_MARGIN - FLOAT_TALL,
        w: floatWidth,
        h: FLOAT_TALL,
      });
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
    const taken = [...middle, ...seatRects.map(([, r]) => r)];
    // Bets are placed in the order they were made, so a later one never moves those already out.
    // The order outlives the bets: they start from the same spots when they are swept to the pot.
    const live = state.players.filter((p) => p.currentBet > 0).map((p) => p.seatIndex);
    if (live.length > 0) {
      betOrder.current = [...new Set([...betOrder.current.filter((s) => live.includes(s)), ...live])];
    }
    const rank = (seat: number) => (betOrder.current.includes(seat) ? betOrder.current.indexOf(seat) : 99);
    const bets: Rect[] = [];
    const half = window.matchMedia(ROOMY_QUERY).matches ? BET_HALF_LARGE : BET_HALF_SMALL;
    for (const [seat, r] of [...seatRects].sort(([a], [b]) => rank(a) - rank(b))) {
      const bet = betSpot(r, deck, taken, bets, area, half);
      if (rank(seat) < 99) bets.push({ x: bet.x - half.w, y: bet.y - half.h, w: 2 * half.w, h: 2 * half.h });
      seats[seat] = {
        center: { x: r.x + r.w / 2, y: r.y + r.h / 2 },
        width: r.w,
        height: r.h,
        bet,
      };
    }
    let pot = { x: deck.x, y: box.height * 0.42 };
    if (potRef.current) {
      const r = potRef.current.getBoundingClientRect();
      pot = { x: r.left - box.left + r.width / 2, y: r.top - box.top + r.height / 2 };
    }
    const own = seatRects.find(([seat]) => seat === me?.seatIndex)?.[1];
    const underBoard = (own ? own.y : box.height) - boardBottom;
    const next: TableGeometry = { width: box.width, height: box.height, seats, pot, deck, beyond, underBoard };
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
  /** A short window with the panel along its bottom: your own cards are as small as everyone's. */
  const lowTable = !narrowTable && !landscapePhone && geom !== null && geom.height < 500;
  // Below this the pause button in the pot row is just its icon, so the row stays narrow.
  const compactPills = (geom?.width ?? window.innerWidth) < 760;
  const boardSize = narrowTable ? "sm" : "md";
  // Seven to nine players round a narrow table leave room for the pot only: anything beside it would
  // shrink the board as the pot grows. The cards tell the street, and pausing is in the ⋯ menu.
  const potOnly = narrowTable && state.config.maxPlayers >= 7;
  const waiting = state.street === "waiting";
  const handInProgress =
    state.street === "preflop" ||
    state.street === "flop" ||
    state.street === "turn" ||
    state.street === "river";
  const seatHalfHeight = (seatIndex: number) =>
    Math.ceil((geom?.seats[seatIndex]?.height ?? 116) / 2) + 2;
  const seatHalfWidth = (seatIndex: number) =>
    Math.ceil((geom?.seats[seatIndex]?.width ?? 120) / 2) + 4;
  /** Where a seat's centre goes: never off the table, nor under the panel in its corner. */
  const seatPlace = ({ seatIndex, xPct, yPct }: (typeof seatSlots)[number], offset: number): CSSProperties => {
    const own = seatIndex === me?.seatIndex;
    const halfW = seatHalfWidth(seatIndex);
    const halfH = seatHalfHeight(seatIndex);
    let x = `${xPct}%`;
    let y = `${yPct}%`;
    if (panelInCorner && geom) {
      if (own) {
        // Left of the panel, but no further than a third of the way in.
        const taken = floatWidth + FLOAT_MARGIN + 8 + halfW - geom.beyond.x;
        x = `max(36%, min(${x}, calc(100% - ${Math.round(taken)}px)))`;
      } else if (xPct > 75) {
        // Above it, one over the other: `above` counts from the lowest seat on that side.
        const above = seatSlots.length - 1 - offset;
        const taken = FLOAT_TALL + FLOAT_MARGIN + 8 + halfH - geom.beyond.y + above * (2 * halfH + 8);
        y = `min(${y}, calc(100% - ${Math.round(taken)}px))`;
      }
    }
    return {
      // Side seats stay fully on screen on narrow phones.
      left: `clamp(${halfW}px, ${x}, calc(100% - ${halfW}px))`,
      // Your own seat sits on the bottom edge: it is the tallest block (big cards).
      // The others never reach past the table's top or bottom edge (short screens), with room above
      // for a winner's raised cards.
      ...(own ? { bottom: "0.5%" } : { top: `clamp(${halfH + 6}px, ${y}, calc(100% - ${halfH}px))` }),
    };
  };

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

  useClickAway("menu", menuOpen, () => setMenuOpen(false));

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
  const resultLines = (state.showdownResults ?? []).map((res, idx) => {
    const names = res.winnerIds
      .map((id) => state.players.find((p) => p.playerId === id)?.nickname ?? id)
      .join("、");
    return (
      <div key={`res-${idx}`} className="tabular-nums text-muted">
        {state.showdownResults!.length > 1 && `${idx === 0 ? "主池" : `边池 ${idx}`}：`}
        <span className="font-semibold text-gold-light">{names}</span>{" "}
        {/* In one piece: after a long name it takes a line of its own. */}
        <span className="inline-block">
          {res.winnerIds.length > 1 ? "平分 " : "赢得 "}
          <span className="font-semibold text-ivory">{res.potAmount}</span>
          {res.winningHandName ? ` · ${res.winningHandName}` : null}
        </span>
      </div>
    );
  });

  const sidePots =
    state.street !== "showdown" && state.pots.length > 1 ? (
      <span className="tabular-nums text-ivory/70">
        主池 <span className="font-semibold text-ivory">{state.pots[0].amount}</span>
        <span className="ml-2.5">边池</span>{" "}
        <span className="font-semibold text-ivory">
          {state.pots
            .slice(1)
            .map((pot) => pot.amount)
            .join(" · ")}
        </span>
      </span>
    ) : null;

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
        ? "你已暂离：本局自动过牌/弃牌，下局不参加"
        : "你已暂离，下局不参加"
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
            : "即将自动开始下一局…"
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

  // How far the floating panel can go from its corner (16px in) without leaving the table area. The
  // panel is far taller on your turn, so this follows both sizes. Only where it is shown is held
  // inside; where you put it is kept, and it goes back there once it is small again.
  const [floatRoom, setFloatRoom] = useState({ x: Infinity, y: Infinity });
  useLayoutEffect(() => {
    const area = mainAreaRef.current;
    const box = panelRef.current;
    if (effectiveMode !== "float" || !area || !box || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const x = Math.max(0, area.clientWidth - box.offsetWidth - 24);
      const y = Math.max(0, area.clientHeight - box.offsetHeight - 24);
      setFloatRoom((prev) => (prev.x === x && prev.y === y ? prev : { x, y }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(area);
    ro.observe(box);
    return () => ro.disconnect();
  }, [effectiveMode]);
  const floatAt = {
    x: Math.min(4, Math.max(-floatRoom.x, floatOffset.x)),
    y: Math.min(4, Math.max(-floatRoom.y, floatOffset.y)),
  };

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
      origX: floatAt.x,
      origY: floatAt.y,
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
      if (typing || document.querySelector('[aria-modal="true"]')) return;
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
  /** The button whose request is in flight: held down, while the others fade. */
  const pendingCls = (...types: ActionType[]) =>
    pending && types.includes(pending.type) ? " !opacity-100 animate-pulse [--lip:2px]" : "";
  const emptySeatCount = Math.max(0, state.config.maxPlayers - state.players.length);
  const hasBots = state.players.some((p) => p.isBot);
  const canRebuyNow =
    state.config.allowRebuy &&
    me &&
    (canModifyBetweenHands ||
      (me.status !== "playing" && me.status !== "allin"));
  /** Out of chips: 补码 is the way back in, so it stands out. */
  const needsChips = Boolean(canRebuyNow && me && me.chips <= 0);

  const gridRootClass = `grid h-full select-none bg-ink text-ivory ${
    sideColumn
      ? effectiveMode === "right"
        ? "grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[minmax(0,1fr)]"
        : effectiveMode === "bottom"
          ? "grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto]"
          : "grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)]"
      : effectiveMode === "right"
        ? "grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_minmax(0,1fr)]"
        : effectiveMode === "bottom"
          ? "grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto]"
          : "grid-cols-1 grid-rows-[auto_minmax(0,1fr)]"
  }`;

  const modeSwitcher = canFloat ? (
    <div className="seg shrink-0" onPointerDown={(e) => e.stopPropagation()}>
      {(
        [
          { key: "float", label: "操作面板浮动", icon: PictureInPicture2 },
          { key: "bottom", label: "操作面板放下边", icon: PanelBottom },
          { key: "right", label: "操作面板放右边", icon: PanelRight },
        ] as const
      ).map((item) => (
        <button
          key={item.key}
          type="button"
          title={item.label}
          aria-label={item.label}
          aria-pressed={effectiveMode === item.key}
          onClick={() => selectPanelMode(item.key)}
          className="!px-1.5 !py-1"
        >
          <item.icon className="h-3.5 w-3.5" />
        </button>
      ))}
    </div>
  ) : null;

  const isFloat = effectiveMode === "float";
  const isRight = effectiveMode === "right";

  /** Who won. It comes in once the cards it is about have been turned over. */
  const resultEl = (className: string) =>
    state.street === "showdown" && resultLines.length > 0 ? (
      <Enter
        key={`result-${state.handNumber}`}
        fx={animate ? "fx-fade-up" : null}
        style={
          {
            "--delay": `${transition?.showdownNew ? (boardBest ? transition.highlightAt : transition.payoutAt) : 0}ms`,
          } as CSSProperties
        }
        className={className}
      >
        {resultLines}
      </Enter>
    ) : null;
  /** It goes under the board. Where it does not fit there, in the panel: on portrait phones, where
      opponents' cards take that room, and where your own come too close (23px a line; the rest is its
      padding and how far your cards rise when they win). */
  const resultInPanel =
    (narrowTable && effectiveMode === "bottom") ||
    (geom !== null && geom.underBoard < 55 + 23 * resultLines.length);

  const resultCls = "shrink-0 rounded-xl bg-well px-3 py-2 text-[13px] leading-relaxed short:text-xs short:leading-relaxed";

  /** One button of the action row; beside the table they sit in two columns. */
  const actionCls = `btn h-12 min-w-0 px-2 tabular-nums ${isRight ? "short:h-11" : ""}`;
  const wholeRow = isRight ? "col-span-2" : "col-span-3";
  const preActionCls = `${actionCls} btn-plain text-[13px] sm:text-sm`;

  const hasActions =
    isAway ||
    Boolean(isMyTurn && avail) ||
    (isHost && canModifyBetweenHands) ||
    canShowAtShowdown ||
    canPreSelectShow ||
    canPreAct ||
    preActionExecuting;
  // Fixed heights: the row is as tall whatever is in it (and the panel under the table as a whole),
  // so the table never moves.
  const actionButtonsEl = !hasActions ? null : (
    <div
      className={`grid shrink-0 gap-2 ${
        isRight ? "h-[104px] grid-cols-2 content-end short:h-24" : "h-12"
      } ${
        isRight
          ? ""
          : isAway
            ? isHost && canModifyBetweenHands
              ? "grid-cols-2"
              : "grid-cols-1"
            : "grid-cols-[1fr_1.15fr_1.45fr]"
      }`}
    >
      {isAway ? (
        <>
          <button
            type="button"
            disabled={!socketConnected}
            onClick={() => onSetAway(false)}
            className={`${actionCls} act btn-gold ${isRight ? "col-span-2" : ""}`}
          >
            <Coffee className="h-4 w-4" />
            回到游戏
            <Haptic />
          </button>
          {isHost && canModifyBetweenHands && (
            <button
              type="button"
              disabled={eligibleNextCount < 2}
              onClick={() => onStartGame(state.handNumber)}
              className={`${actionCls} act btn-plain ${isRight ? "col-span-2" : ""}`}
            >
              <Play className="h-4 w-4 fill-current" />
              {state.handNumber === 0 ? "开始第一局" : "立即下一局"}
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
            className={`${actionCls} act btn-danger${pendingCls("fold")}`}
          >
            {pending?.type === "fold"
              ? "弃牌…"
              : // Under the table the status line gives way to the sizes: the seconds left go here.
                `弃牌${effectiveMode === "bottom" && showSizing && remainSec !== null ? ` ${remainSec}s` : ""}`}
            <Kbd k="F" />
            <Haptic />
          </button>
          {avail.canCheck ? (
            <button
              type="button"
              disabled={actionsLocked}
              onClick={() => handleActionClick("check")}
              className={`${actionCls} act btn-call${pendingCls("check")}`}
            >
              {pending?.type === "check" ? "过牌…" : "过牌"}
              <Kbd k="C" />
              <Haptic />
            </button>
          ) : (
            <button
              type="button"
              disabled={actionsLocked}
              onClick={() => handleActionClick("call")}
              className={`${actionCls} act ${avail.isAllInCall ? "btn-danger" : "btn-call"}${pendingCls("call")}`}
            >
              {avail.isAllInCall ? "All-in" : "跟注"} {avail.callAmount}
              {pending?.type === "call" ? "…" : ""}
              <Kbd k="C" />
              <Haptic />
            </button>
          )}
          {avail.canBet || avail.canRaise ? (
            <button
              type="button"
              disabled={actionsLocked}
              onClick={() => handleActionClick(avail.canBet ? "bet" : "raise", raiseTo)}
              className={`${actionCls} act ${isRight ? "col-span-2" : ""} ${
                raiseTo >= avail.maxBetOrRaiseTo ? "btn-danger" : "btn-gold"
              }${pendingCls("bet", "raise")}`}
            >
              {pending && (pending.type === "bet" || pending.type === "raise")
                ? `${pending.label}…`
                : raiseTo >= avail.maxBetOrRaiseTo
                  ? `All-in ${avail.maxBetOrRaiseTo}`
                  : avail.canBet
                    ? `下注 ${raiseTo}`
                    : `加注至 ${raiseTo}`}
              <Kbd k="R" />
              <Haptic />
            </button>
          ) : (
            <div
              className={`flex items-center justify-center rounded-xl bg-well text-sm text-faint ${
                isRight ? "col-span-2 h-12" : ""
              }`}
            >
              不可加注
            </div>
          )}
        </>
      ) : isHost && canModifyBetweenHands ? (
        <>
          <button
            type="button"
            disabled={eligibleNextCount < 2}
            onClick={() => onStartGame(state.handNumber)}
            className={`${actionCls} act btn-gold ${canShowAtShowdown ? "col-span-2" : wholeRow}`}
          >
            <Play className="h-4 w-4 fill-current" />
            {state.handNumber === 0 ? "开始第一局" : "立即下一局"}
            <Haptic />
          </button>
          {canShowAtShowdown && (
            <button
              type="button"
              disabled={!socketConnected || Boolean(me?.showCards)}
              onClick={() => onRevealHand(true)}
              className={`${actionCls} act btn-plain ${isRight ? "col-span-2" : ""}`}
            >
              <Eye className="h-4 w-4" />
              {me?.showCards ? "已展示手牌" : "展示手牌"}
              <Haptic />
            </button>
          )}
        </>
      ) : canShowAtShowdown ? (
        <button
          type="button"
          disabled={!socketConnected || Boolean(me?.showCards)}
          onClick={() => onRevealHand(true)}
          className={`${actionCls} act btn-plain ${wholeRow}`}
        >
          <Eye className="h-4 w-4" />
          {me?.showCards ? "已展示手牌" : "展示手牌"}
          <Haptic />
        </button>
      ) : canPreSelectShow ? (
        <button
          type="button"
          disabled={!socketConnected}
          aria-pressed={Boolean(me?.showCards)}
          onClick={() => onRevealHand(!me?.showCards)}
          className={`${preActionCls} ${wholeRow}`}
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
              aria-pressed={selected}
              onClick={() => togglePreAction(pre)}
              title="预选操作：轮到你时由服务器立即执行，省去一次网络往返"
              className={`${preActionCls} ${isRight && pre.kind === "call_any" ? "col-span-2" : ""}`}
            >
              <span
                className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded ${
                  selected ? "bg-gold text-white" : "bg-well"
                }`}
              >
                {selected && <Check className="h-3 w-3" strokeWidth={3} />}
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
        className={`flex shrink-0 flex-col gap-2 ${isRight ? "mt-auto" : isFloat ? "h-20" : "h-[92px]"} ${
          actionsLocked ? "pointer-events-none opacity-50" : ""
        }`}
      >
        <div
          className={`grid gap-1.5 ${
            isRight
              ? presets.length > 5
                ? "grid-cols-4"
                : "grid-cols-3"
              : `${isFloat ? "h-9" : "h-11"} ${presets.length > 5 ? "grid-cols-7 max-sm:gap-1" : "grid-cols-5"}`
          }`}
        >
          {presets.map((preset, idx) => {
            const amount = presetAmount(preset);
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
                title={`${
                  preset.kind === "times"
                    ? `加注至 ${amount}（当前注 ${state.currentHighestBet} 的 ${preset.times} 倍）`
                    : `${avail.canBet ? "下注" : "加注至"} ${amount}`
                }，快捷键 ${idx + 1}`}
                className={`bet-size relative flex min-w-0 flex-col items-center justify-center whitespace-nowrap px-0.5 ${
                  isRight ? "h-10" : "h-full"
                }`}
              >
                <small>{preset.label}</small>
                <b
                  className={`disp tabular-nums ${preset.kind === "allin" ? "text-loss" : ""} ${
                    // Seven side by side on a phone: five figures need a smaller size.
                    amount >= 10_000 ? "!text-[0.875rem]" : ""
                  }`}
                >
                  {amount}
                </b>
                <Haptic />
              </button>
            );
          })}
        </div>

        <div className={`flex shrink-0 items-center gap-3 ${isFloat ? "h-9" : "h-10"}`}>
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
            style={{ "--fill": `${grid.last ? (grid.indexOf(raiseTo) / grid.last) * 100 : 100}%` } as CSSProperties}
            className="range min-w-0 flex-1 cursor-pointer"
          />
          <div className="flex h-9 shrink-0 items-stretch overflow-hidden rounded-xl bg-well">
            <button
              type="button"
              onClick={() => stepRaise(-1)}
              disabled={raiseTo <= avail.minBetOrRaiseTo}
              aria-label={`减少 ${chipUnit}`}
              title={`减少 ${chipUnit}`}
              className="relative flex w-9 items-center justify-center text-ivory transition-colors hover:bg-hover disabled:opacity-30"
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
              className="disp no-spin w-16 bg-transparent text-center text-xl tabular-nums text-gold-light outline-none sm:w-18"
            />
            <button
              type="button"
              onClick={() => stepRaise(1)}
              disabled={raiseTo >= avail.maxBetOrRaiseTo}
              aria-label={`增加 ${chipUnit}`}
              title={`增加 ${chipUnit}`}
              className="relative flex w-9 items-center justify-center text-ivory transition-colors hover:bg-hover disabled:opacity-30"
            >
              <Plus className="h-4 w-4" />
              <Haptic />
            </button>
          </div>
          {!isRight && !isFloat && modeSwitcher}
        </div>
      </div>
    ) : null;

  const statusTone = isMyTurn ? "font-semibold text-gold-light" : "text-muted";
  const statusEl = (
    <span
      className={`min-w-0 text-[13px] tabular-nums sm:text-sm ${
        isRight ? "line-clamp-2 !leading-[18px]" : "truncate"
      } ${statusTone}`}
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
              transform: `translate3d(${floatAt.x}px, ${floatAt.y}px, 0)`,
              width: `min(${floatWidth}px, calc(100% - 32px))`,
            }
          : undefined
      }
      className={
        isFloat
          ? // Above the open log: its buttons must stay in reach.
            "panel pointer-events-auto absolute bottom-4 right-4 z-[42] flex max-h-[calc(100%-20px)] flex-col overflow-x-clip overflow-y-auto p-3"
          : isRight
            ? `${sideColumn ? "col-start-3 row-start-1" : "col-start-2 row-start-2"} flex w-72 flex-col gap-2.5 overflow-x-clip overflow-y-auto bg-panel px-3.5 py-3.5 xl:w-80 short:gap-1 short:py-2`
            : `${sideColumn ? "col-start-2 row-start-2" : "col-start-1 row-start-3"} flex h-[calc(161px+max(0.75rem,env(safe-area-inset-bottom)))] flex-col overflow-x-clip bg-panel px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6`
      }
    >
      {isFloat && (
        <div
          onPointerDown={handlePanelResizeStart}
          onDoubleClick={resetFloatWidth}
          title="左右拖动调整面板宽度，双击恢复默认"
          className="group absolute inset-y-0 left-0 z-10 flex w-2 cursor-ew-resize touch-none items-center justify-center"
        >
          <span className="h-10 w-1 rounded-full bg-gold opacity-0 transition-opacity group-hover:opacity-100" />
        </div>
      )}
      {isRight ? (
        <>
          <div className="flex min-h-9 shrink-0 items-center justify-between gap-2 short:min-h-8">
            {statusEl}
            {modeSwitcher}
          </div>
          {/* Landscape phones: the side pots go here instead of under the board. */}
          {sidePots && <div className="hidden shrink-0 text-xs short:block">{sidePots}</div>}
          {resultInPanel && resultEl(resultCls)}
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
              className="flex h-7 shrink-0 cursor-grab touch-none items-center justify-between gap-2 pl-1 active:cursor-grabbing"
            >
              <div className="flex min-w-0 items-center gap-2">
                <GripVertical className="h-4 w-4 shrink-0 text-faint" />
                {statusEl}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {(floatOffset.x !== 0 || floatOffset.y !== 0) && (
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={resetFloatPosition}
                    title="恢复默认右下角位置"
                    className="rounded-lg px-2 py-1 text-xs text-muted transition-colors hover:bg-hover hover:text-ivory"
                  >
                    归位
                  </button>
                )}
                {modeSwitcher}
              </div>
            </div>
          )}
          {isFloat && resultInPanel && resultEl(resultCls)}
          {(!isFloat || sizingEl) && (
            <div className="relative flex min-h-0 flex-1 flex-col justify-end">
              {sizingEl ?? (
                <>
                  <div
                    className={`flex h-full flex-col items-center justify-center gap-1.5 px-2 text-center text-sm tabular-nums ${statusTone} ${
                      modeSwitcher ? "sm:px-32" : ""
                    }`}
                  >
                    {resultInPanel && resultEl("text-[15px] leading-snug")}
                    <span className={`line-clamp-2 ${resultInPanel && state.street === "showdown" ? "text-xs" : ""}`}>
                      {statusText}
                    </span>
                  </div>
                  {modeSwitcher && (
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

  const paused = state.phase === "paused";
  /** In the column these are a single click, among others: they ask first. */
  const askFirst = (action: "clear_bots" | "leave", run: () => void) => () =>
    sideColumn && me ? setConfirmAction(action) : run();
  const botItems: MenuItem[] = [
    {
      key: "bot",
      icon: Bot,
      label: "添加 1 个 Bot",
      short: "加 Bot",
      run: () => onAddBots(1),
      off: emptySeatCount < 1 && "没有空位了",
    },
    {
      key: "fill",
      icon: sideColumn ? Users : Bot, // as a key it is next to 加 Bot
      label: `用 Bot 填满（${emptySeatCount}）`,
      short: "填满",
      run: () => onAddBots(emptySeatCount),
      off: emptySeatCount < 2 && (emptySeatCount ? "只剩 1 个空位，点「加 Bot」就行" : "没有空位了"),
    },
    {
      key: "llm",
      icon: Sparkles,
      label: "添加 API 玩家（大模型）",
      short: "加 AI",
      run: () => setShowLlmModal(true),
    },
    {
      key: "clear",
      icon: Trash2,
      label: "清空所有 Bot / AI",
      short: "清空",
      run: askFirst("clear_bots", onRemoveBots),
      off: hasBots ? !canModifyBetweenHands && "这一局结束后才能清空 Bot / AI" : "现在没有 Bot / AI",
    },
  ];
  const matchItems: MenuItem[] = [
    {
      key: "pause",
      icon: paused ? Play : Pause,
      label: paused ? "恢复自动下一局" : "暂停自动开局",
      short: paused ? "恢复开局" : "暂停开局",
      run: () => onSetPaused(!paused),
      off: state.handNumber < 1 && "开局以后才能暂停",
    },
    { key: "settings", icon: Settings, label: "房间设置", short: "房间设置", run: () => setShowSettings(true) },
    state.matchResult
      ? {
          key: "reset",
          icon: Flag,
          label: "重置筹码 · 开始新一场",
          short: "开新一场",
          run: () => setConfirmAction("reset_chips"),
        }
      : {
          key: "stop",
          icon: Square,
          label: "停止游戏（弹出结算）",
          short: "停止游戏",
          run: () => setConfirmAction("stop_settle"),
          danger: true,
          off: state.handNumber < 1 && state.phase === "lobby" && "游戏还没开始",
        },
  ];
  const recordItems: MenuItem[] = [
    { key: "ledger", icon: History, label: "战绩流水", short: "战绩", run: handleOpenLedger },
    { key: "replays", icon: Film, label: "Demo 回放", short: "回放", run: handleOpenReplays },
    ...(logInColumn
      ? []
      : [
          {
            key: "logs",
            icon: ScrollText,
            label: showLogs ? "关闭牌局日志" : "牌局日志",
            short: "日志",
            run: () => setShowLogs((v) => !v),
            on: showLogs,
          },
        ]),
    ...(onOpenSeason
      ? [{ key: "season", icon: Trophy, label: "赛季排行榜", short: "赛季", run: onOpenSeason }]
      : []),
  ];
  const lookItems: MenuItem[] = [
    {
      key: "deck",
      icon: Palette,
      label: fourColor ? "改用双色牌" : "改用四色牌",
      short: "四色牌",
      run: toggleFourColor,
      on: fourColor,
    },
    {
      key: "felt",
      icon: PaintBucket,
      label: feltFollow ? "桌布固定为经典绿" : "桌布跟随筹码领先者",
      short: "桌布",
      run: toggleFeltFollow,
      on: feltFollow,
    },
  ];
  const awayItem: MenuItem = {
    key: "away",
    icon: Coffee,
    label: isAway ? "回到游戏" : "暂离游戏",
    short: isAway ? "回来" : "暂离",
    run: () => onSetAway(!isAway),
  };
  const emoteItem: MenuItem = {
    key: "emotes",
    icon: Smile,
    label: "表情与互动",
    short: "表情",
    run: () => (emoteOpen ? setEmoteOpen(false) : openEmotes()),
  };
  const rebuyItem: MenuItem = {
    key: "rebuy",
    icon: Plus,
    label: `补码 +${state.config.startingChips}`,
    short: "补码",
    run: () => onRebuy(state.config.startingChips),
    off: !canRebuyNow && "这一局结束或弃牌后才能补码",
  };
  const leaveItem: MenuItem = {
    key: "leave",
    icon: LogOut,
    label: "离开房间",
    short: "离开",
    run: askFirst("leave", onLeave),
    danger: true,
  };
  const confirm =
    confirmAction &&
    {
      stop_settle: {
        title: "停止游戏并生成结算",
        text: "确定要停止当前游戏并为全员弹出结算面板吗？若牌局正在进行中将退回本局已下注筹码（可在结算面板再点「重置筹码 · 开始新一场」）。",
        yes: "停止并结算",
        run: onEndMatch,
      },
      reset_chips: {
        title: "重置筹码并回到准备状态",
        text: `确定要将全员筹码重置为 ${state.config.startingChips} 并回到初始准备状态吗？`,
        yes: "重置筹码",
        run: onStopGame,
      },
      clear_bots: {
        title: "清空所有 Bot / AI",
        text: `房间里的 ${state.players.filter((p) => p.isBot).length} 个 Bot / AI 都会离开。`,
        yes: "清空",
        run: onRemoveBots,
      },
      leave: {
        title: "离开房间",
        text: `座位和筹码都不会保留${
          me?.status === "playing" && !canModifyBetweenHands ? "，正在进行的这一局算弃牌" : ""
        }。只是想歇一会儿的话，点「暂离」就行。`,
        yes: "离开",
        run: onLeave,
      },
    }[confirmAction];

  /** Phones and small windows: the ⋯ menu, in groups. Computers have it all in the column. */
  const menuGroups = [
    [...(me ? [awayItem] : []), ...(foldHeader ? [rebuyItem] : [])],
    isHost ? botItems : [],
    isHost ? matchItems : [],
    recordItems,
    lookItems,
    [leaveItem],
  ]
    .map((group) => group.filter((item) => !item.off))
    .filter((group) => group.length > 0);

  const emotePickerProps = {
    players: state.players,
    myPlayerId: state.myPlayerId,
    target: emoteTarget,
    onTarget: setEmoteTarget,
    onSend: sendEmote,
    muted: emotesMuted,
    onToggleMuted: () => {
      saveEmotesMuted(!emotesMuted);
      setEmotesMuted(!emotesMuted);
    },
    notice: emoteNotice,
    onClose: () => setEmoteOpen(false),
  };
  const headerBtn = "btn btn-sm btn-plain h-9";
  const toggleMenu = () => {
    setEmoteOpen(false);
    setMenuOpen((v) => !v);
  };
  const menuEl = menuOpen && (
    <div
      data-pop="menu"
      className="panel fx-fade-up absolute right-2 top-full z-50 mt-2 max-h-[80dvh] w-60 space-y-2 overflow-y-auto p-2 sm:right-5"
    >
      {menuGroups.map((group) => (
        <div key={group[0].key} className="rounded-xl bg-well p-1">
          {group.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setMenuOpen(false);
                void item.run();
              }}
              className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-hover ${
                item.danger ? "text-loss" : "text-ivory"
              }`}
            >
              <item.icon className={`h-4 w-4 shrink-0 ${item.danger ? "" : "text-muted"}`} />
              {item.label}
            </button>
          ))}
        </div>
      ))}
      <div className="px-1">
        <VolumeSlider s={sound} />
      </div>
    </div>
  );
  const netEl = !socketConnected ? (
    <span className="inline-flex shrink-0 animate-pulse items-center gap-1 font-medium text-loss">
      <WifiOff className="h-3.5 w-3.5" />
      重连中…
    </span>
  ) : rttMs !== null ? (
    <NetBadge rttMs={rttMs} beside={sideColumn} />
  ) : null;

  /** Latest first: what the players did, with each new street and each win as a block of its own. */
  const logLines = [...state.logs].reverse().map((log) => (
    <div
      key={log.id}
      className={`px-2.5 text-[13px] leading-snug tabular-nums text-pretty ${
        log.kind === "win"
          ? "my-1 rounded-lg bg-crown py-2 font-medium text-gold-light"
          : log.kind === "street"
            ? "my-1 rounded-lg bg-ink py-2 font-medium text-ivory"
            : log.kind === "system"
              ? "py-1 text-faint"
              : "py-1 text-muted"
      }`}
    >
      <LogText text={log.text} fourColor={fourColor} />
    </div>
  ));

  /** In words, "" while there is none; null in a room without hints. */
  const myHand =
    me && state.config.showHandHints
      ? (state.street === "showdown" && me.handName) || state.handHint || ""
      : null;
  /** Computers: a column of blocks beside the table. Like the header, above the open log (z-40). */
  const columnEl = (
    <aside className="relative z-[45] col-start-1 row-span-full row-start-1 flex w-60 flex-col gap-[clamp(0.5rem,1.4vh,0.75rem)] bg-panel p-3 pb-4 low:pb-3.5">
      <TableStats state={state} street={STREET_LABELS[state.street]} hand={myHand} />
      <div ref={logSpaceRef} className="min-h-0 flex-1">
        {logInColumn && (
          <section aria-label="牌局日志" className="tile h-full">
            {/* The last line in view fades out: there is more below. */}
            <div className="h-full overflow-y-auto p-1.5 pb-5 [mask-image:linear-gradient(#000_calc(100%-1.5rem),transparent)]">
              {logLines}
            </div>
          </section>
        )}
      </div>
      {isHost && <Pad name="房主" rows={[matchItems, botItems]} />}
      <Pad name="记录、外观与声音" rows={[recordItems, lookItems]} aside={<VolumeSlider s={sound} bare />} />
      <div className="grid auto-cols-fr grid-flow-col gap-2">
        {me && (
          <>
            <Key
              big
              item={awayItem}
              tone="btn-call"
              title={isAway ? "回到游戏" : "暂离游戏（本局自动过牌/弃牌，下局不参加）"}
            />
            <Key
              big
              item={emoteItem}
              tone={needsChips ? "btn-plain" : "btn-gold"}
              data-pop="emotes"
              aria-expanded={emoteOpen}
            />
            {state.config.allowRebuy && (
              <Key
                big
                item={rebuyItem}
                tone={needsChips ? "btn-gold" : "btn-plain"}
                face={
                  state.config.startingChips < 100_000 && (
                    <span className="disp text-[13px] leading-5 low:leading-4">+{state.config.startingChips}</span>
                  )
                }
              />
            )}
          </>
        )}
        <Key big item={leaveItem} tone="btn-danger" />
      </div>
      <div className="tile flex items-center justify-between gap-2 whitespace-nowrap px-3 py-2.5 text-[13px]">
        <button
          type="button"
          onClick={handleCopyInvite}
          title="复制邀请链接"
          className="flex items-center gap-2 transition-colors hover:text-white"
        >
          <span className="text-muted">房号</span>
          <span className="disp text-lg leading-none">{state.roomCode}</span>
          {copied ? <Check className="h-4 w-4 text-win" /> : <Copy className="h-4 w-4 text-muted" />}
        </button>
        {netEl}
      </div>
      {emoteOpen && me && <EmotePicker {...emotePickerProps} />}
    </aside>
  );

  return (
    <div className={gridRootClass}>
      {/* Above the log panel (z-40), so the ⋯ menu is not under it; below the dialogs (z-50). */}
      {sideColumn ? (
        columnEl
      ) : (
        <header
          ref={headerRef}
          className="relative z-[45] col-span-full flex items-center justify-between gap-2 bg-panel px-3 py-2 shadow-block sm:px-5 short:py-1.5"
        >
          <div ref={headerLeftRef} className="flex min-w-0 items-center gap-2.5 sm:gap-4">
            <button
              type="button"
              onClick={handleCopyInvite}
              title="复制邀请链接"
              className={`${headerBtn} shrink-0 gap-2`}
            >
              <span className="disp text-base">{state.roomCode}</span>
              {copied ? <Check className="h-4 w-4 text-win" /> : <Copy className="h-4 w-4 text-muted" />}
            </button>

            <div className="flex min-w-0 items-center gap-2.5 text-[13px] tabular-nums text-muted sm:gap-4 sm:text-sm">
              <span className="shrink-0">
                <span className="hidden sm:inline">盲注 </span>
                <span className="font-semibold text-ivory">
                  {state.currentSmallBlind}/{state.currentBigBlind}
                </span>
              </span>
              {state.config.enableBlindEscalation && (
                <span className="hidden shrink-0 sm:inline">
                  级别 <span className="font-semibold text-ivory">{state.blindLevel}</span>
                </span>
              )}
              {state.handNumber > 0 && (
                <span
                  key={`hand-no-${state.handNumber}`}
                  className="animate-deal hidden shrink-0 sm:inline-block"
                >
                  第 <span className="font-semibold text-ivory">{state.handNumber}</span> 局
                </span>
              )}
              {netEl}
            </div>
          </div>

          <div ref={headerRightRef} className="relative z-10 flex shrink-0 items-center gap-2">
            {me && (
              <button
                type="button"
                onClick={() => onSetAway(!isAway)}
                title={isAway ? "回到游戏" : "暂离游戏（本局自动过牌/弃牌，下局不参加）"}
                aria-label={isAway ? "回到游戏" : "暂离游戏"}
                className={`${headerBtn} ${isAway ? "text-gold-light" : ""}`}
              >
                <Coffee className="h-4 w-4" />
                <span className="hidden sm:inline">{isAway ? "回到游戏" : "暂离"}</span>
              </button>
            )}
            {canRebuyNow && (
              <button
                type="button"
                onClick={() => onRebuy(state.config.startingChips)}
                className={`btn btn-sm h-9 ${needsChips ? "btn-gold" : "btn-plain"}${foldedCls}`}
              >
                <Plus className="h-4 w-4" />
                补码
              </button>
            )}
            <button
              type="button"
              data-pop="menu"
              title="更多操作"
              aria-label="更多操作"
              aria-expanded={menuOpen}
              onClick={toggleMenu}
              className={headerBtn}
            >
              <Ellipsis className="h-5 w-5" />
              {foldHeader && needsChips && (
                <span className="absolute -right-1 -top-1 h-3 w-3 rounded-full bg-gold-light" />
              )}
            </button>
          </div>
          {menuEl}
        </header>
      )}
      {emoteOpen && me && !sideColumn && <EmotePicker sheet {...emotePickerProps} />}

      {/* Main Content */}
      <div
        ref={mainAreaRef}
        className={`felt flex min-h-0 min-w-0 overflow-hidden ${sideColumn ? "col-start-2 row-start-1" : "col-start-1 row-start-2"}`}
        style={feltStyle}
      >
        <main className="relative flex min-w-0 flex-1 items-center justify-center overflow-hidden p-2 sm:p-4 md:p-5">
          {(!socketConnected || netDegraded) && (
            <div className="pointer-events-none absolute inset-x-0 top-2 z-30 flex justify-center px-3">
              <div
                className={`flex items-center gap-2 rounded-2xl bg-panel px-4 py-2 text-xs font-medium shadow-float sm:text-sm ${
                  socketConnected ? "text-warn" : "text-loss"
                }`}
              >
                {socketConnected ? (
                  <>
                    <Wifi className="h-4 w-4 shrink-0 animate-pulse" />
                    网络不稳定，正在检测连接…
                  </>
                ) : (
                  <>
                    <WifiOff className="h-4 w-4 shrink-0 animate-pulse" />
                    {serverRestarting
                      ? "服务器正在更新，马上自动恢复，牌局不会丢…"
                      : pending
                        ? `网络已断开，正在自动重连…你刚才的「${pending.label}」连上后会自动补发`
                        : "网络已断开，正在自动重连…（轮到你时倒计时仍在进行）"}
                  </>
                )}
              </div>
            </div>
          )}
          {/* The header has no room for it, so there emotes open from the table's corner. */}
          {me && !sideColumn && (
            <button
              type="button"
              aria-label="表情与互动"
              aria-expanded={emoteOpen}
              onClick={() => (emoteOpen ? setEmoteOpen(false) : openEmotes())}
              className="btn btn-plain absolute bottom-2 left-2 z-20 h-10 w-10 px-0 tight:bottom-1 tight:left-1 tight:h-9 tight:w-9"
            >
              <Smile className="h-5 w-5" />
            </button>
          )}
          <div
            ref={tableRef}
            className="relative w-full max-w-5xl h-full min-h-[430px] max-h-[820px] 2xl:max-h-[900px] 2xl:max-w-6xl short:min-h-0 tight:min-h-0"
          >
            {/* The middle of the table */}
            <div className="absolute inset-x-[6%] inset-y-[12%] flex flex-col items-center justify-center px-8 text-center lg:pb-12 short:pb-0">
              {/* Pot row + board */}
              <div
                ref={centerRef}
                className="relative z-10 flex flex-col items-center"
                style={{ transform: `translateY(${centerFit.dy}px) scale(${centerFit.s})` }}
              >
                {/* The pot in the middle; the street on its left, the host's pause on its right. */}
                <div
                  data-fx-avoid
                  data-fit
                  className="mb-2.5 grid grid-cols-[1fr_auto_1fr] items-center gap-2.5 sm:mb-3.5 short:mb-2"
                >
                  <span
                    className={`col-start-1 row-start-1 justify-self-end text-[13px] font-medium text-ivory/80 sm:text-sm ${
                      waiting || sideColumn ? "invisible" : ""
                    } ${potOnly ? "hidden" : ""}`}
                  >
                    {STREET_LABELS[state.street]}
                  </span>
                  <span
                    ref={potRef}
                    aria-hidden={state.totalPot > 0 ? undefined : true}
                    title="底池"
                    style={
                      state.street === "showdown"
                        ? { transitionDelay: `${transition?.showdownNew ? transition.payoutAt + 200 : 0}ms` }
                        : undefined
                    }
                    className={`pot disp col-start-2 row-start-1 inline-flex items-center gap-2.5 transition-opacity duration-500 ${
                      state.totalPot > 0 ? "" : "invisible"
                    } ${state.street === "showdown" ? "opacity-40" : ""}`}
                  >
                    <span
                      aria-hidden
                      className="poker-chip"
                      style={{ "--chip": "#c98a1f", "--d": "24px" } as CSSProperties}
                    />
                    <RollingNumber
                      key={state.handNumber}
                      value={state.totalPot}
                      durationMs={350}
                      className="tabular-nums"
                    />
                  </span>
                  {/* Nothing in the middle yet: only a pause that is on shows, in the pot's place. */}
                  {isHost && state.handNumber > 0 && (waiting ? state.phase === "paused" : !potOnly) && (
                    <button
                      type="button"
                      onClick={() => onSetPaused(state.phase !== "paused")}
                      title={state.phase === "paused" ? "恢复自动下一局" : "暂停自动开局"}
                      aria-label={state.phase === "paused" ? "恢复自动下一局" : "暂停自动开局"}
                      className={`row-start-1 inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-xs font-semibold transition-colors ${
                        waiting ? "col-start-2 justify-self-center" : "col-start-3 justify-self-start"
                      } ${narrowTable && handInProgress ? "invisible" : ""} ${
                        state.phase === "paused"
                          ? "bg-gold text-white hover:brightness-110"
                          : "bg-black/20 text-ivory/70 hover:bg-black/35 hover:text-ivory"
                      }`}
                    >
                      {state.phase === "paused" ? (
                        <>
                          <Play className="h-3.5 w-3.5 fill-current" />
                          {(waiting || !compactPills) && "已暂停"}
                        </>
                      ) : (
                        <Pause className="h-3.5 w-3.5 fill-current" strokeWidth={0} />
                      )}
                    </button>
                  )}
                </div>

                {/* Community cards */}
                <div
                  data-fx-avoid
                  data-fit
                  className={`place relative flex items-center justify-center gap-1.5 sm:gap-2.5 ${waiting ? "bg-transparent" : ""}`}
                >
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
                        className={`slot ${BOARD_SLOT[boardSize]} ${
                          waiting ? "invisible" : ""
                        }`}
                      />
                    );
                  })}
                  {waiting && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-2 text-center text-sm text-ivory/80 sm:text-base">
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
                            className="btn btn-plain"
                          >
                            <Flag className="h-4 w-4" />
                            查看终局结算
                          </button>
                        </>
                      ) : state.players.length < 2 ? (
                        "等待更多好友加入，至少 2 人就能开始"
                      ) : isHost ? (
                        `人到齐了就点「${state.handNumber === 0 ? "开始第一局" : "立即下一局"}」`
                      ) : (
                        "等待房主开始游戏…"
                      )}
                    </div>
                  )}
                </div>

                {/* Under the board: side pots or the result; else the name printed on the felt */}
                <div className="pointer-events-none absolute left-1/2 top-full z-20 mt-3 flex w-max max-w-[min(32rem,92vw)] -translate-x-1/2 flex-col items-center">
                  <span
                    aria-hidden
                    className={`felt-print absolute left-1/2 top-0.5 -translate-x-1/2 text-[11px] transition-opacity duration-500 sm:top-8 sm:text-base lg:top-18 short:hidden ${
                      state.street === "showdown" || sidePots ? "opacity-0" : ""
                    }`}
                  >
                    Clown Major
                  </span>
                  {sidePots && (
                    <div className={`tile rounded-xl px-3 py-1 text-xs sm:text-[13px] ${isRight ? "short:hidden" : ""}`}>
                      {sidePots}
                    </div>
                  )}
                  {!resultInPanel && resultEl("tile px-5 py-2.5 text-[13px] leading-relaxed sm:text-sm")}
                </div>
              </div>
            </div>

            {/* Seated Players */}
            {seatSlots.map((slot, offset) => (
              <div
                key={`seat-${slot.seatIndex}`}
                ref={(el) => {
                  if (el) seatEls.current.set(slot.seatIndex, el);
                  else seatEls.current.delete(slot.seatIndex);
                }}
                className={`absolute -translate-x-1/2 ${
                  // Where seats crowd (small phones), your own cards lie on top.
                  slot.seatIndex === me?.seatIndex ? "z-[11]" : "z-10 -translate-y-1/2"
                }`}
                style={seatPlace(slot, offset)}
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
                  hintBeside={sideColumn}
                  low={lowTable}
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

        {showLogs && !logInColumn && (
          <aside className="absolute inset-y-0 right-0 z-40 flex w-80 max-w-[90vw] flex-col bg-panel px-3 shadow-float">
            <div className="flex shrink-0 items-center justify-between py-1.5 pl-1">
              <h2 className="disp text-xl">牌局日志</h2>
              <button
                type="button"
                onClick={() => setShowLogs(false)}
                aria-label="关闭牌局日志"
                className="btn btn-icon"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {/* The floating panel covers the end of the list: room to scroll it clear. */}
            <div className={`flex-1 overflow-y-auto ${isFloat ? "pb-56" : "pb-4"}`}>{logLines}</div>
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

      {confirm && (
        <Dialog
          title={confirm.title}
          width="max-w-sm"
          backdropCloses
          onClose={() => setConfirmAction(null)}
          footer={
            <>
              <button type="button" onClick={() => setConfirmAction(null)} className="btn btn-plain">
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmAction(null);
                  confirm.run();
                }}
                className={`btn ${confirmAction === "reset_chips" ? "btn-gold" : "btn-danger"}`}
              >
                {confirm.yes}
              </button>
            </>
          }
        >
          <p className="leading-relaxed text-muted">{confirm.text}</p>
        </Dialog>
      )}
    </div>
  );
}
