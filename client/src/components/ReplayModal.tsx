import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  LoaderCircle,
  Pause,
  Play,
  RefreshCw,
  SkipBack,
  SkipForward,
  Trophy,
  Upload,
} from "lucide-react";
import type { HandDemo, HandDemoSummary, ReplayPlayerSnapshot } from "@holdem/shared";
import { Dialog } from "./Dialog";
import { LogText, PlayingCard } from "./PlayingCard";
import { SeatFace } from "./SeatBadge";
import { ChipStack } from "./fx/ChipStack";
import { colorStyle } from "../theme";

interface ReplayModalProps {
  demos: HandDemoSummary[];
  loading: boolean;
  fourColor: boolean;
  onRefresh: () => void;
  onFetchDemo: (id: string) => Promise<HandDemo | null>;
  onClose: () => void;
}

type Spot = [x: number, y: number];

/**
 * Where the seats go, in % of the table, clockwise from the bottom as at the real table.
 *
 * Phones held upright have their own places: the five board cards take nearly the whole width, so
 * the seats at the sides leave a band free for them (`board` is its middle, in %). The more seats,
 * the smaller the cards (`cards`, 1 is full size).
 */
const SEAT_LAYOUTS: Record<number, { wide: Spot[]; phone: Spot[]; board: number; cards: number }> = {
  2: {
    wide: [[50, 100], [50, 0]],
    phone: [[50, 100], [50, 0]],
    board: 50,
    cards: 1,
  },
  3: {
    wide: [[50, 100], [16, 26], [84, 26]],
    phone: [[50, 100], [26, 0], [74, 0]],
    board: 50,
    cards: 1,
  },
  4: {
    wide: [[50, 100], [10, 50], [50, 0], [90, 50]],
    phone: [[50, 100], [0, 18], [50, 0], [100, 18]],
    board: 50.5,
    cards: 1,
  },
  5: {
    wide: [[50, 100], [12, 66], [22, 17], [78, 17], [88, 66]],
    phone: [[50, 100], [0, 80], [26, 0], [74, 0], [100, 80]],
    board: 46,
    cards: 1,
  },
  6: {
    wide: [[50, 100], [12, 72], [12, 28], [50, 0], [88, 28], [88, 72]],
    phone: [[50, 100], [0, 84], [0, 18], [50, 0], [100, 18], [100, 84]],
    board: 48,
    cards: 1,
  },
  7: {
    wide: [[50, 100], [15, 82], [9, 46], [29, 0], [71, 0], [91, 46], [85, 82]],
    phone: [[50, 100], [0, 89], [0, 39], [26, 0], [74, 0], [100, 39], [100, 89]],
    board: 57,
    cards: 0.82,
  },
  8: {
    wide: [[50, 100], [16, 84], [9, 50], [13, 17], [50, 0], [87, 17], [91, 50], [84, 84]],
    phone: [[50, 100], [0, 89], [0, 39], [0, 0], [50, 0], [100, 0], [100, 39], [100, 89]],
    board: 57,
    cards: 0.82,
  },
  9: {
    wide: [[50, 100], [17, 86], [9, 50], [11, 17], [37, 0], [63, 0], [89, 17], [91, 50], [83, 86]],
    phone: [[50, 100], [0, 100], [0, 65], [0, 35], [26, 0], [74, 0], [100, 35], [100, 65], [100, 100]],
    board: 50.5,
    cards: 0.65,
  },
};

const STREET_LABELS: Record<string, string> = {
  waiting: "等待",
  preflop: "翻牌前",
  flop: "翻牌",
  turn: "转牌",
  river: "河牌",
  showdown: "摊牌",
};

const SPEEDS = [0.5, 1, 2] as const;

function triggerDemoDownload(demo: HandDemo): void {
  const json = JSON.stringify(demo, null, 2);
  const blob = new Blob([json], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `holdem-demo-${demo.roomCode}-h${demo.handNumber}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** "12/30 22:14", with the year only when it is not this one (an old file). */
function shortTime(timestamp: number): string {
  const d = new Date(timestamp);
  return d.toLocaleString("zh-CN", {
    year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const [FELT_C, FELT_M, FELT_E] = colorStyle(undefined).felt;
const FELT = { "--felt-c": FELT_C, "--felt-m": FELT_M, "--felt-e": FELT_E } as CSSProperties;

/** What one player, or several sharing it, won in all pots together. */
interface ResultLine {
  key: string;
  names: string;
  split: boolean;
  amount: number;
  handName?: string;
}

/** "老王 赢得 2480 · 同花": in a flex row only the names get shorter. */
function Result({ line, withHand }: { line: ResultLine; withHand: boolean }) {
  return (
    <>
      <span className="truncate font-semibold text-gold-light">{line.names}</span>
      <span className="shrink-0 whitespace-pre">
        {line.split ? " 平分 " : " 赢得 "}
        <span className="font-semibold text-ivory">{line.amount}</span>
        {withHand && line.handName ? ` · ${line.handName}` : null}
      </span>
    </>
  );
}

/**
 * The result under the board (which moves up for it) where the felt is high enough: for one or two
 * lines, and for three or four. Elsewhere only the line below the felt says it.
 */
const RESULT_ROOM = [
  "roomy:md:[@container(min-height:30.5rem)]:-translate-y-[calc(50%+var(--lift))] roomy:md:[@container(min-height:30.5rem)]:[&>.tile]:block",
  "roomy:md:[@container(min-height:33.25rem)]:-translate-y-[calc(50%+var(--lift))] roomy:md:[@container(min-height:33.25rem)]:[&>.tile]:block",
];

/** Where a bet lies: next to its seat, towards the middle. */
function betSpot([x, y]: Spot): string {
  if (y === 100) return "bottom-full left-1/2 mb-1 -translate-x-1/2";
  if (y === 0) {
    return `top-full mt-3 -translate-x-1/2 [@container(max-height:29rem)]:mt-2 ${
      x < 50 ? "left-3/4" : x > 50 ? "left-1/4" : "left-1/2"
    }`;
  }
  // Level with the board, which comes close to the nameplates: beside the cards instead.
  if (y > 40 && y < 60) return `bottom-20 ${x < 50 ? "left-1/2 ml-13" : "right-1/2 mr-13"}`;
  const height = y < 25 ? "-bottom-4" : y > 70 ? "bottom-14" : "bottom-8";
  return `${height} ${x < 50 ? "left-full ml-2.5" : "right-full mr-2.5"}`;
}

/** On landscape phones, what the player bet or won: at the nameplate, clear of the pot and the board. */
function edgeSpot([x, y]: Spot): string {
  if (x === 50) return "short:left-full short:top-1/2 short:ml-2 short:translate-x-0 short:-translate-y-1/2";
  if (y > 0) return "short:top-auto short:bottom-full short:-mb-0.5";
  const end = Math.abs(x - 50) > 20 ? "" : x < 50 ? "short:-left-8" : "short:left-full";
  return `short:top-full short:mt-1.5 ${end}`;
}

/** As at the table, but with everyone's cards face up: afterwards they are known. */
function ReplaySeat({
  player,
  wide,
  phone,
  bet,
  bigBlind,
  fourColor,
  isActive,
  isWinner,
  won,
  isDealer,
  isSB,
  isBB,
}: {
  player: ReplayPlayerSnapshot;
  wide: Spot;
  phone: Spot;
  bet: number;
  bigBlind: number;
  fourColor: boolean;
  isActive: boolean;
  isWinner: boolean;
  won: number;
  isDealer: boolean;
  isSB: boolean;
  isBB: boolean;
}) {
  const best = isWinner ? player.bestCards : undefined;
  const folded = player.status === "folded";
  const status = (player.handName ?? player.lastAction ?? "").replace("加注至", "加注");
  return (
    <div
      style={
        {
          "--x": `${wide[0]}%`,
          "--y": `${wide[1]}%`,
          "--px": `${phone[0]}%`,
          "--py": `${phone[1]}%`,
        } as CSSProperties
      }
      className={`absolute left-[clamp(var(--w),var(--l),100%-var(--w))] top-[clamp(var(--h),var(--t),100%-var(--h))] flex -translate-x-1/2 -translate-y-1/2 flex-col items-center [--l:var(--px)] [--t:var(--py)] md:[--l:var(--x)] md:[--t:var(--y)] short:gap-1 short:[--l:var(--x)] short:[--t:var(--y)] ${
        wide[0] < 30 ? "short:flex-row-reverse" : "short:flex-row"
      }`}
    >
      {player.holeCards && (
        <div className="seat-cards h-[calc(4px+52px*var(--cards)-var(--tuck))] [clip-path:inset(-2rem_-2rem_0)] sm:h-[calc(4px+60px*var(--cards)-var(--tuck))] short:h-auto short:[clip-path:none]">
          <div className="fan-open flex [zoom:var(--cards)]">
            {player.holeCards.map((c, idx) => (
              <PlayingCard
                key={`rh-${player.playerId}-${idx}`}
                card={c}
                size="xs"
                fourColor={fourColor}
                highlight={Boolean(best?.includes(c))}
                dimmed={folded || Boolean(best && !best.includes(c))}
              />
            ))}
          </div>
        </div>
      )}

      <div
        className={`seat is-compact relative w-[min(6.5rem,32cqw)] sm:w-40 short:w-[min(6.5rem,14.5cqw)] ${
          isWinner ? "is-won" : isActive ? "is-active" : folded ? "is-out" : ""
        }`}
      >
        {isWinner && won > 0 && (
          <span
            className={`seat-won disp left-1/2 inline-flex -translate-x-1/2 items-center gap-1 whitespace-nowrap tabular-nums max-sm:-top-4.5 max-sm:text-[14px] short:text-[14px] ${edgeSpot(wide)}`}
          >
            <Trophy className="h-[0.8em] w-[0.8em]" strokeWidth={2.6} />+{won}
          </span>
        )}
        <SeatFace name={player.nickname} />
        <div className="seat-top flex h-5 items-center justify-between gap-1 transition-opacity duration-300 short:h-4.5">
          <span className="seat-name truncate text-xs font-medium sm:text-sm short:text-xs">
            {player.nickname}
          </span>
          <span className="flex shrink-0 items-center gap-1">
            {isSB && (
              <span title="小盲" className="token">
                SB
              </span>
            )}
            {isBB && (
              <span title="大盲" className="token token-bb">
                BB
              </span>
            )}
            {isDealer && (
              <span title="庄家" className="token token-d">
                D
              </span>
            )}
          </span>
        </div>
        <div
          className={`seat-well mt-0.5 flex h-5 items-center justify-between gap-1.5 transition-opacity duration-300 sm:h-7 short:h-4.5 ${
            isActive ? "bg-black/36" : ""
          }`}
        >
          <span
            className={`seat-stack disp tabular-nums ${
              player.chips >= 10_000 ? "text-[1rem] sm:text-[1.125rem] short:text-[1rem]" : ""
            }`}
          >
            {player.chips}
          </span>
          {/* It starts with a place to break: what does not fit is not shown at all, never half of it. */}
          <span
            className={`seat-status ${
              player.handName
                ? `font-semibold ${isWinner ? "" : "text-ivory"}`
                : player.lastAction?.startsWith("All-in") && !isActive
                  ? "font-semibold text-loss"
                  : ""
            }`}
          >
            {`\u200b${status}`}
          </span>
        </div>
        {bet > 0 && (
          <div className={`absolute left-1/2 hidden -translate-x-1/2 [zoom:0.8] short:block ${edgeSpot(wide)}`}>
            <ChipStack amount={bet} bigBlind={bigBlind} />
          </div>
        )}
      </div>

      {/* Phones held upright have no room for the chips. */}
      {bet > 0 && (
        <div className={`absolute hidden md:block short:hidden ${betSpot(wide)}`}>
          <ChipStack amount={bet} bigBlind={bigBlind} />
        </div>
      )}
    </div>
  );
}

export function ReplayModal({
  demos,
  loading,
  fourColor,
  onRefresh,
  onFetchDemo,
  onClose,
}: ReplayModalProps) {
  const [activeDemo, setActiveDemo] = useState<HandDemo | null>(null);
  const [loadingDemoId, setLoadingDemoId] = useState<string | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);
  const [importError, setImportError] = useState<string | undefined>();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const totalSteps = activeDemo?.frames.length ?? 0;
  const currentFrame = activeDemo?.frames[stepIdx];

  useEffect(() => {
    if (!playing || !activeDemo) return;
    if (stepIdx >= activeDemo.frames.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setStepIdx((s) => Math.min(activeDemo.frames.length - 1, s + 1));
    }, Math.round(1150 / speed));
    return () => window.clearTimeout(timer);
  }, [playing, stepIdx, activeDemo, speed]);

  const handleOpenDemo = async (id: string) => {
    setLoadingDemoId(id);
    setImportError(undefined);
    const demo = await onFetchDemo(id);
    setLoadingDemoId(null);
    if (demo && demo.frames.length > 0) {
      setActiveDemo(demo);
      setStepIdx(0);
      setPlaying(true);
    }
  };

  const handleDownloadById = async (id: string) => {
    setLoadingDemoId(id);
    const demo = await onFetchDemo(id);
    setLoadingDemoId(null);
    if (demo) {
      triggerDemoDownload(demo);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImportError(undefined);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as HandDemo;
      if (
        !parsed ||
        parsed.version !== 1 ||
        !Array.isArray(parsed.frames) ||
        parsed.frames.length === 0
      ) {
        setImportError("文件格式无效，请选择从本系统导出的 Demo JSON 文件");
        return;
      }
      setActiveDemo(parsed);
      setStepIdx(0);
      setPlaying(false);
    } catch {
      setImportError("无法解析 Demo 文件，请检查文件是否损坏");
    }
  };

  const seats = currentFrame?.players.length ?? 0;
  const layout = SEAT_LAYOUTS[Math.max(2, Math.min(9, seats))];

  const seatNodes = useMemo(() => {
    if (!activeDemo || !currentFrame) return [];
    return currentFrame.players.map((player, idx) => ({
      player,
      wide: layout.wide[idx] ?? [50, 50],
      phone: layout.phone[idx] ?? [50, 50],
    }));
  }, [activeDemo, currentFrame, layout]);

  const winnerIds = useMemo(() => {
    const set = new Set<string>();
    for (const r of currentFrame?.showdownResults ?? []) {
      for (const id of r.winnerIds) set.add(id);
    }
    return set;
  }, [currentFrame?.showdownResults]);

  const winningBestCards = useMemo(() => {
    if (!currentFrame?.showdownResults || currentFrame.street !== "showdown") {
      return undefined;
    }
    const id = currentFrame.showdownResults[0]?.winnerIds[0];
    return currentFrame.players.find((p) => p.playerId === id)?.bestCards;
  }, [currentFrame]);

  // One line per winner: a big all-in makes many pots, and most go to the same player.
  const resultLines = useMemo(() => {
    const lines = new Map<string, ResultLine>();
    for (const r of currentFrame?.showdownResults ?? []) {
      const key = [...r.winnerIds].sort().join();
      const line = lines.get(key);
      if (line) {
        line.amount += r.potAmount;
        continue;
      }
      lines.set(key, {
        key,
        names: r.winnerIds
          .map((id) => currentFrame?.players.find((p) => p.playerId === id)?.nickname ?? id)
          .join("、"),
        split: r.winnerIds.length > 1,
        amount: r.potAmount,
        handName: r.winningHandName,
      });
    }
    return [...lines.values()];
  }, [currentFrame]);

  const about =
    activeDemo &&
    `盲注 ${activeDemo.smallBlind}/${activeDemo.bigBlind} · ${shortTime(activeDemo.timestamp)}`;
  const playLabel = playing ? "暂停" : stepIdx >= totalSteps - 1 ? "重播" : "播放";
  const results = currentFrame?.showdownResults;
  // Not once the hand is settled: the winning cards rise into that line.
  const sidePots = results ? [] : (currentFrame?.pots.slice(1) ?? []);
  const split = currentFrame && sidePots.length > 0 && (
    <>
      <span>
        主池 <span className="font-semibold text-ivory">{currentFrame.pots[0].amount}</span>
      </span>
      <span>
        边池{" "}
        <span className="font-semibold text-ivory">
          {sidePots.map((pot) => pot.amount).join(" · ")}
        </span>
      </span>
    </>
  );
  const wonBy = (id: string) =>
    (results ?? []).reduce((sum, r) => sum + (r.payouts?.[id] ?? 0), 0);

  const list = (
    <>
      {importError && <div className="note note-loss mb-1.5">{importError}</div>}

      {loading && demos.length === 0 ? (
        <div className="py-12 text-center text-muted">正在加载 Demo 列表…</div>
      ) : demos.length === 0 ? (
        <div className="py-12 text-center leading-relaxed text-muted">
          还没有可以回放的对局。打完一局会自动保存（最多保留最近 100
          场），也可以从右上角导入本地 Demo 文件。
        </div>
      ) : (
        <ul className="space-y-1.5">
          {demos.map((d) => {
            const isOpen =
              activeDemo?.timestamp === d.timestamp && activeDemo.handNumber === d.handNumber;
            const isLoading = loadingDemoId === d.id;
            return (
              <li
                key={d.id}
                className={`slab flex items-center p-0 pr-1 transition-colors ${
                  isOpen ? "is-top" : "hover:bg-raised"
                }`}
              >
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => handleOpenDemo(d.id)}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-xl py-2.5 pl-3.5 pr-1 text-left"
                >
                  <span className={`shrink-0 ${isOpen ? "text-gold-light" : "text-muted"}`}>
                    {isLoading ? (
                      <LoaderCircle className="h-4 w-4 animate-spin" />
                    ) : (
                      <Play className="h-4 w-4 fill-current" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1 tabular-nums">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className={`disp text-base leading-5 ${isOpen ? "text-gold-light" : ""}`}>
                        <span className="sr-only">回放</span>第 {d.handNumber} 局
                      </span>
                      <span className={`shrink-0 text-xs ${isOpen ? "text-muted" : "text-faint"}`}>
                        {shortTime(d.timestamp)}
                      </span>
                    </span>
                    <span
                      title={d.summary}
                      className="mt-0.5 block truncate text-[13px] leading-5 text-muted"
                    >
                      {d.summary}
                    </span>
                    {/* In a narrow column the last parts wrap out of sight, never half of one. */}
                    <span
                      className={`mt-0.5 flex h-4 flex-wrap gap-x-1 overflow-hidden text-xs ${
                        isOpen ? "text-muted" : "text-faint"
                      }`}
                    >
                      <span>{d.roomCode}</span>
                      <span>
                        · 盲注 {d.smallBlind}/{d.bigBlind}
                      </span>
                      <span>· {d.playerCount} 人</span>
                      <span>· {d.frameCount} 步</span>
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => handleDownloadById(d.id)}
                  title="下载到本地"
                  aria-label={`下载第 ${d.handNumber} 局到本地`}
                  className="btn btn-icon p-2.5"
                >
                  <Download className="h-4 w-4" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );

  return (
    <Dialog
      title={activeDemo ? `第 ${activeDemo.handNumber} 局 · ${activeDemo.roomCode}` : "Demo 回放"}
      subtitle={
        activeDemo ? (
          <span className="short:hidden">{about}</span>
        ) : (
          "服务器保留最近 100 场"
        )
      }
      icon={
        activeDemo && (
          <button
            type="button"
            onClick={() => {
              setPlaying(false);
              setActiveDemo(null);
            }}
            title="返回列表"
            aria-label="返回列表"
            className="btn btn-icon -top-1.5 -ml-2.5 -mr-1.5 short:top-0"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
        )
      }
      tools={
        <div className="flex h-9 items-center gap-1 self-start max-sm:-mx-2">
          {/* Landscape phones have no height for a second line under the title. */}
          {about && (
            <span className="mr-2 hidden whitespace-nowrap text-xs tabular-nums text-muted short:inline">
              {about}
            </span>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="导入本地 Demo"
            aria-label="导入本地 Demo"
            className={`btn btn-ghost max-sm:px-2 ${activeDemo ? "hidden lg:inline-flex" : ""}`}
          >
            <Upload className="h-4 w-4" />
            <span className="hidden sm:inline">导入本地 Demo</span>
          </button>
          <button
            type="button"
            onClick={onRefresh}
            title="刷新列表"
            aria-label="刷新列表"
            className={`btn btn-icon ${activeDemo ? "hidden lg:inline-flex" : ""}`}
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
          {activeDemo && (
            <button
              type="button"
              onClick={() => triggerDemoDownload(activeDemo)}
              title="下载到本地"
              aria-label="下载到本地"
              className="btn btn-ghost max-sm:px-2"
            >
              <Download className="h-4 w-4" />
              <span className="hidden sm:inline">下载</span>
            </button>
          )}
        </div>
      }
      // Beside the list no way back is needed: hidden with its box, whose gap would indent the title.
      width={`lg:max-w-6xl lg:[&>:first-child>span]:hidden ${activeDemo ? "max-w-4xl" : "max-w-2xl"}`}
      onClose={onClose}
    >
      {/* Wide screens: the list on the left, the player on the right. Elsewhere one at a time.
          The heights are the dialog's own room (its title bar and the space around it taken off),
          so the player always fits it whole, controls included. */}
      <div className="-mx-5 -mb-5 -mt-3 lg:flex lg:h-[min(41.875rem,calc(100dvh-6.125rem))]">
        <div
          className={`px-5 pb-5 pt-3 lg:block lg:w-72 lg:shrink-0 lg:overflow-y-auto lg:pr-3 xl:w-80 ${
            activeDemo ? "hidden" : ""
          }`}
        >
          {list}
        </div>

        {activeDemo && currentFrame ? (
          <div className="flex h-[min(44rem,calc(100dvh-5.625rem))] min-w-0 flex-1 flex-col sm:h-[min(41.875rem,calc(100dvh-6.125rem))] max-lg:short:h-[calc(100dvh-5rem)] lg:h-auto">
            {/* z-20: over the shadow under the title bar, so the felt begins at a clean edge. */}
            <div
              className="felt z-20 min-h-0 flex-1 overflow-hidden px-3 pb-3 pt-4.5 roomy:px-4 roomy:pb-4 roomy:pt-6 short:py-2.5"
              style={FELT}
            >
              {/* --w and --h: half a seat's size, which keeps it on the felt. --tuck: where the felt is
                  low, so much of the hole cards is hidden behind the nameplate. */}
              <div
                style={{ "--k": layout.cards, "--board": `${layout.board}%` } as CSSProperties}
                className="relative mx-auto h-full w-full max-w-4xl [--cards:var(--k)] [--h:calc(27px+26px*var(--cards)-var(--tuck)/2)] [--tuck:clamp(0px,(400px-100cqh)/4,22px)] [--w:min(52px,16cqw)] [container-type:size] sm:[--h:calc(31px+30px*var(--cards)-var(--tuck)/2)] sm:[--w:80px] md:[--cards:1] md:[--tuck:clamp(0px,(460px-100cqh)/3,24px)] short:[--cards:1] short:[--h:23px] short:[--w:calc(31px+min(52px,7.25cqw))]"
              >
                <div
                  // --z: how large all this is drawn. --lift: what the result's lines (20px each) need
                  // to stay clear of the bottom seat (249px: that seat with its cards raised, half of
                  // this block, the gaps).
                  style={
                    { "--lift": `max(0px, ${249 + 20 * resultLines.length}px - 50cqh)` } as CSSProperties
                  }
                  className={`absolute inset-x-0 top-[var(--board)] flex -translate-y-1/2 flex-col items-center transition-[translate] duration-300 [--z:calc(var(--k)*0.92)] max-md:portrait:[@container(max-height:21rem)]:[--z:calc(var(--k)*0.8)] md:top-1/2 roomy:md:[--z:1] roomy:md:[@container(max-width:46rem)_or_(max-height:29rem)]:[--z:0.82] short:top-[51%] short:[--z:1] short:[@container(max-height:14rem)_or_(max-width:40rem)]:[--z:0.8] short:[@container(max-height:12.5rem)]:[--z:0.73]! ${
                    results ? (RESULT_ROOM[Math.ceil(resultLines.length / 2) - 1] ?? "") : ""
                  }`}
                >
                  {/* The pot in the middle, the street on its left; its split after an all-in on its
                      right, in two short lines: everywhere else a seat or a bet may be in the way.
                      (-my-4: when it needs a third line, the board still stays where it is.)
                      On phones held upright the split has its place under the board, and from seven
                      seats on, when nameplates flank the pot, the street is above it. */}
                  <div className="mb-[calc(10px*var(--z))] grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2.5 md:max-w-[calc(76cqw-13.5rem)] short:max-w-[calc(76cqw-11.5rem)]">
                    <span
                      className={`justify-self-end text-[13px] font-medium text-ivory/85 sm:text-sm short:text-[13px] ${
                        seats > 6
                          ? "max-md:portrait:absolute max-md:portrait:bottom-full max-md:portrait:mb-1 max-md:portrait:justify-self-center"
                          : ""
                      }`}
                    >
                      {STREET_LABELS[currentFrame.street] ?? currentFrame.street}
                    </span>
                    <span
                      title="底池"
                      className={`pot disp col-start-2 inline-flex items-center gap-2 text-[length:calc(16px+12px*var(--z))] tabular-nums transition-opacity duration-300 roomy:md:text-[length:calc(44px*var(--z)-8px)] ${
                        currentFrame.totalPot > 0 ? "" : "invisible"
                      } ${results ? "opacity-40" : ""}`}
                    >
                      <span
                        aria-hidden
                        className={`poker-chip ${
                          seats > 6 && currentFrame.totalPot >= 100_000 ? "max-md:portrait:hidden" : ""
                        }`}
                        style={{ "--chip": "#c98a1f", "--d": "24px" } as CSSProperties}
                      />
                      {currentFrame.totalPot}
                    </span>
                    {split && (
                      <span className="-my-4 hidden flex-col text-xs leading-4 tabular-nums text-ivory/85 md:flex short:flex short:text-[11px] short:leading-[13px]">
                        {split}
                      </span>
                    )}
                  </div>

                  <div className="place flex gap-1 [zoom:var(--z)] sm:gap-2 short:gap-1.5 short:p-1.5">
                    {Array.from({ length: 5 }, (_, i) => {
                      const card = currentFrame.communityCards[i];
                      return card ? (
                        <PlayingCard
                          key={`rcard-${i}-${card}`}
                          card={card}
                          size="sm"
                          fourColor={fourColor}
                          highlight={Boolean(winningBestCards?.includes(card))}
                          dimmed={Boolean(winningBestCards && !winningBestCards.includes(card))}
                        />
                      ) : (
                        // The same box as the card that lands in it: the row keeps its size.
                        <div
                          key={`rslot-${i}`}
                          className="slot h-17 w-12 sm:h-20 sm:w-14 short:h-17 short:w-12"
                        />
                      );
                    })}
                  </div>

                  {results ? (
                    <div className="tile absolute top-full mt-2.5 hidden max-w-[calc(76cqw-11rem)] px-4 py-1.5 text-[13px] leading-5 tabular-nums text-muted">
                      {resultLines.map((line) => (
                        <div key={line.key} className="flex justify-center">
                          <Result line={line} withHand />
                        </div>
                      ))}
                    </div>
                  ) : split ? (
                    <span
                      className={`absolute top-full mt-1 flex flex-wrap justify-center gap-x-2 text-center text-[11px] leading-[13px] tabular-nums text-ivory/85 md:hidden short:hidden ${
                        seats > 8 ? "max-w-[34cqw]" : "max-w-[90cqw]"
                      }`}
                    >
                      {split}
                    </span>
                  ) : (
                    <span
                      aria-hidden
                      className={`felt-print absolute top-full mt-2 text-[11px] sm:text-base roomy:mt-2.5 roomy:md:[@container(max-height:33rem)]:hidden short:hidden ${
                        seats > 8 ? "max-md:hidden" : ""
                      }`}
                    >
                      Clown Major
                    </span>
                  )}
                </div>

                {seatNodes.map(({ player, wide, phone }) => (
                  <ReplaySeat
                    key={`rseat-${player.seatIndex}`}
                    player={player}
                    wide={wide}
                    phone={phone}
                    // Swept into the pot by then, as at the table.
                    bet={results ? 0 : player.currentBet}
                    bigBlind={activeDemo.bigBlind}
                    fourColor={fourColor}
                    isActive={currentFrame.activeSeat === player.seatIndex}
                    isWinner={winnerIds.has(player.playerId)}
                    won={wonBy(player.playerId)}
                    isDealer={activeDemo.dealerSeat === player.seatIndex}
                    isSB={activeDemo.sbSeat === player.seatIndex}
                    isBB={activeDemo.bbSeat === player.seatIndex}
                  />
                ))}
              </div>
            </div>

            {/* What happens in this step, and the transport. One row on landscape phones. */}
            <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-3 md:gap-x-4 md:px-5 short:flex-nowrap short:gap-x-4 short:py-1">
              <div className="flex w-full min-w-0 items-baseline justify-between gap-3 short:order-2 short:w-auto short:flex-1">
                <span
                  className={`min-w-0 truncate font-medium ${
                    results ? "max-md:hidden short:hidden" : ""
                  }`}
                >
                  <LogText text={currentFrame.caption} fourColor={fourColor} />
                </span>
                {/* Phones: the result pot by pot is too long, so by winner, as at the real table. */}
                {results && (
                  <span className="min-w-0 truncate tabular-nums text-muted md:hidden short:inline">
                    {resultLines.map((line, i) => (
                      <Fragment key={line.key}>
                        {i > 0 && "，"}
                        <Result line={line} withHand={resultLines.length === 1} />
                      </Fragment>
                    ))}
                  </span>
                )}
                <span className="shrink-0 text-xs tabular-nums text-muted">
                  {stepIdx + 1} / {totalSteps}
                </span>
              </div>

              <input
                type="range"
                min={0}
                max={Math.max(0, totalSteps - 1)}
                value={stepIdx}
                onChange={(e) => {
                  setPlaying(false);
                  setStepIdx(Number(e.target.value));
                }}
                aria-label="回放进度"
                style={
                  {
                    "--fill": `${totalSteps > 1 ? (stepIdx / (totalSteps - 1)) * 100 : 100}%`,
                  } as CSSProperties
                }
                className="range w-full min-w-0 cursor-pointer md:order-2 md:w-auto md:flex-1 short:order-3 short:w-20 short:flex-none max-sm:short:hidden md:short:w-28"
              />

              {/* A row of its own on phones; else its halves go to both sides of the slider. */}
              <div className="flex w-full items-center justify-between md:contents short:contents">
                <div className="-ml-2 flex items-center max-[350px]:-ml-1 max-[350px]:[&>.btn-icon]:px-1 md:order-1 short:order-1">
                  <button
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setStepIdx(0);
                    }}
                    title="回到首步"
                    className="btn btn-icon"
                  >
                    <SkipBack className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setStepIdx((s) => Math.max(0, s - 1));
                    }}
                    title="上一步"
                    className="btn btn-icon"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (stepIdx >= totalSteps - 1) {
                        setStepIdx(0);
                        setPlaying(true);
                      } else {
                        setPlaying((p) => !p);
                      }
                    }}
                    aria-label={playLabel}
                    className="btn btn-gold mx-1 h-10 max-md:px-3"
                  >
                    {playing ? (
                      <Pause className="h-4 w-4 fill-current" />
                    ) : (
                      <Play className="h-4 w-4 fill-current" />
                    )}
                    <span className="hidden md:inline">{playLabel}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setStepIdx((s) => Math.min(totalSteps - 1, s + 1));
                    }}
                    title="下一步"
                    className="btn btn-icon"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setStepIdx(Math.max(0, totalSteps - 1));
                    }}
                    title="跳至结算"
                    className="btn btn-icon"
                  >
                    <SkipForward className="h-4 w-4" />
                  </button>
                </div>

                <div
                  role="group"
                  aria-label="播放速度"
                  className="seg max-md:[&>button]:min-w-8 max-md:[&>button]:px-1.5 max-md:[&>button]:py-1.5 md:order-3 short:order-4"
                >
                  {SPEEDS.map((v) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={speed === v}
                      onClick={() => setSpeed(v)}
                      className="tabular-nums"
                    >
                      {v}x
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div
            className="felt z-20 hidden min-w-0 flex-1 flex-col items-center justify-center text-center lg:flex"
            style={FELT}
          >
            <span aria-hidden className="felt-print text-xl">
              Clown Major
            </span>
            {(loadingDemoId || demos.length > 0) && (
              <span className="mt-3 text-ivory/85">
                {loadingDemoId ? "正在载入…" : "从左边选一局开始回放"}
              </span>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
