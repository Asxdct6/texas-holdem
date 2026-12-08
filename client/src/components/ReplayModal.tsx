import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Coins,
  Download,
  Film,
  Pause,
  Play,
  RefreshCw,
  SkipBack,
  SkipForward,
  Upload,
  X,
} from "lucide-react";
import type { HandDemo, HandDemoSummary } from "@holdem/shared";
import { PlayingCard } from "./PlayingCard";

interface ReplayModalProps {
  demos: HandDemoSummary[];
  loading: boolean;
  fourColor: boolean;
  onRefresh: () => void;
  onFetchDemo: (id: string) => Promise<HandDemo | null>;
  onClose: () => void;
}

const REPLAY_SEAT_LAYOUTS: Record<number, Array<[number, number]>> = {
  2: [
    [50, 84],
    [50, 14],
  ],
  3: [
    [50, 84],
    [16, 28],
    [84, 28],
  ],
  4: [
    [50, 84],
    [12, 50],
    [50, 14],
    [88, 50],
  ],
  5: [
    [50, 84],
    [13, 62],
    [23, 18],
    [77, 18],
    [87, 62],
  ],
  6: [
    [50, 84],
    [12, 66],
    [12, 28],
    [50, 14],
    [88, 28],
    [88, 66],
  ],
  7: [
    [50, 84],
    [15, 70],
    [10, 38],
    [28, 14],
    [72, 14],
    [90, 38],
    [85, 70],
  ],
  8: [
    [50, 84],
    [16, 73],
    [10, 46],
    [19, 18],
    [50, 12],
    [81, 18],
    [90, 46],
    [84, 73],
  ],
  9: [
    [50, 84],
    [18, 74],
    [10, 50],
    [15, 22],
    [36, 12],
    [64, 12],
    [85, 22],
    [90, 50],
    [82, 74],
  ],
};

const STREET_LABELS: Record<string, string> = {
  waiting: "等待",
  preflop: "翻前",
  flop: "翻牌圈",
  turn: "转牌圈",
  river: "河牌圈",
  showdown: "结算",
};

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

  const seatNodes = useMemo(() => {
    if (!activeDemo || !currentFrame) return [];
    const players = currentFrame.players;
    const count = Math.max(2, Math.min(9, players.length));
    const layout = REPLAY_SEAT_LAYOUTS[count] ?? REPLAY_SEAT_LAYOUTS[9];
    return players.map((p, idx) => {
      const [xPct, yPct] = layout[idx] ?? [50, 50];
      return { player: p, xPct, yPct };
    });
  }, [activeDemo, currentFrame]);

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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2 sm:p-4 backdrop-blur-xs">
      <div className="w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-nb-ink px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2.5">
            {activeDemo ? (
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  setActiveDemo(null);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                <ArrowLeft className="h-4 w-4" />
                返回列表
              </button>
            ) : (
              <Film className="h-5 w-5 text-emerald-400" />
            )}
            <div>
              <h2 className="text-sm sm:text-base font-semibold text-white">
                {activeDemo
                  ? `Demo 回放 · 房间 ${activeDemo.roomCode} 第 ${activeDemo.handNumber} 局`
                  : "牌局 Demo 回放（服务器保留最近 100 场）"}
              </h2>
              {activeDemo && (
                <p className="text-[11px] text-slate-400">
                  盲注 {activeDemo.smallBlind}/{activeDemo.bigBlind} ·{" "}
                  {new Date(activeDemo.timestamp).toLocaleString()}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {activeDemo ? (
              <button
                type="button"
                onClick={() => triggerDemoDownload(activeDemo)}
                className="inline-flex items-center gap-1.5 rounded-md nb-sm nb-press bg-emerald-400 px-3 py-1.5 text-xs font-bold text-nb-ink hover:bg-emerald-300"
              >
                <Download className="h-3.5 w-3.5" />
                下载本地
              </button>
            ) : (
              <>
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
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  <Upload className="h-3.5 w-3.5 text-sky-400" />
                  导入本地 Demo
                </button>
                <button
                  type="button"
                  onClick={onRefresh}
                  title="刷新列表"
                  className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
                >
                  <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        {activeDemo && currentFrame ? (
          <div className="flex flex-1 flex-col min-h-0 overflow-y-auto p-3 sm:p-5 gap-3">
            {/* Mini Oval Replay Table */}
            <div className="relative mx-auto w-full max-w-3xl h-[360px] sm:h-[430px] shrink-0">
              <div className="poker-rail absolute inset-x-[9%] inset-y-[15%] rounded-[999px] p-2.5 sm:p-3.5">
                <div className="poker-felt relative h-full w-full rounded-[999px] border border-emerald-300/25 flex flex-col items-center justify-center px-4 text-center">
                  <div className="mb-1.5 flex items-center gap-2">
                    <span className="rounded-full bg-black/45 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-200">
                      {STREET_LABELS[currentFrame.street] ?? currentFrame.street}
                    </span>
                    {currentFrame.totalPot > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/25 border border-amber-400/45 px-2.5 py-0.5 text-xs font-mono font-bold text-amber-300">
                        <Coins className="h-3.5 w-3.5" />
                        底池 {currentFrame.totalPot}
                      </span>
                    )}
                  </div>

                  {currentFrame.pots.length > 1 && (
                    <div className="mb-1.5 flex flex-wrap justify-center gap-1">
                      {currentFrame.pots.map((pot, idx) => (
                        <span
                          key={`rpot-${idx}`}
                          className="rounded bg-black/45 px-1.5 py-0.5 text-[10px] font-mono text-amber-200"
                        >
                          {idx === 0 ? "主池" : `边池${idx}`} {pot.amount}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center justify-center gap-1.5 min-h-[3.8rem] sm:min-h-[4.6rem]">
                    {currentFrame.communityCards.map((card, i) => (
                      <PlayingCard
                        key={`rcard-${i}-${card}`}
                        card={card}
                        size="sm"
                        fourColor={fourColor}
                        highlight={Boolean(winningBestCards?.includes(card))}
                      />
                    ))}
                  </div>

                  {currentFrame.showdownResults && (
                    <div className="mt-1.5 rounded-lg border border-emerald-400/40 bg-black/70 px-3 py-1 text-[11px] text-emerald-200">
                      {activeDemo.summary}
                    </div>
                  )}
                </div>
              </div>

              {seatNodes.map(({ player, xPct, yPct }) => {
                const isWinner = winnerIds.has(player.playerId);
                const isActive = currentFrame.activeSeat === player.seatIndex;
                const isDealer = activeDemo.dealerSeat === player.seatIndex;
                const isSB = activeDemo.sbSeat === player.seatIndex;
                const isBB = activeDemo.bbSeat === player.seatIndex;
                const isFolded = player.status === "folded";

                return (
                  <div
                    key={`rseat-${player.seatIndex}`}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center ${
                      isFolded ? "opacity-50" : ""
                    }`}
                    style={{ left: `${xPct}%`, top: `${yPct}%` }}
                  >
                    {player.holeCards && (
                      <div className="mb-1 flex gap-0.5">
                        {player.holeCards.map((c, idx) => (
                          <PlayingCard
                            key={`rh-${player.playerId}-${idx}`}
                            card={c}
                            size="xs"
                            fourColor={fourColor}
                            highlight={
                              isWinner &&
                              Boolean(player.bestCards?.includes(c))
                            }
                          />
                        ))}
                      </div>
                    )}
                    <div
                      className={`w-24 sm:w-30 rounded-lg border-2 px-2 py-1 text-[11px] shadow-sm ${
                        isWinner
                          ? "border-emerald-400 bg-emerald-950/90"
                          : isActive
                            ? "border-amber-400 bg-slate-900/95"
                            : "border-slate-700 bg-slate-900/90"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate font-bold text-white">
                          {player.nickname}
                        </span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          {isDealer && (
                            <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-amber-400 text-[9px] font-black text-slate-950">
                              D
                            </span>
                          )}
                          {isSB && (
                            <span className="rounded bg-sky-500/30 px-1 text-[9px] text-sky-200">
                              SB
                            </span>
                          )}
                          {isBB && (
                            <span className="rounded bg-purple-500/30 px-1 text-[9px] text-purple-200">
                              BB
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-1 text-[10px]">
                        <span className="font-mono font-bold text-amber-300">
                          {player.chips}
                        </span>
                        <span className="truncate text-slate-300">
                          {player.handName ?? player.lastAction ?? ""}
                        </span>
                      </div>
                    </div>
                    {player.currentBet > 0 && (
                      <div className="mt-0.5 rounded-full bg-slate-950/90 border border-amber-400/50 px-1.5 text-[10px] font-mono text-amber-300">
                        {player.currentBet}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Playback Controls */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-amber-200">
                  {currentFrame.caption}
                </span>
                <span className="font-mono text-slate-400">
                  步骤 {stepIdx + 1} / {totalSteps}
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
                className="w-full cursor-pointer accent-emerald-500"
              />

              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPlaying(false);
                    setStepIdx(0);
                  }}
                  title="回到首步"
                  className="rounded-lg bg-slate-800 p-2 text-slate-200 hover:bg-slate-700"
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
                  className="rounded-lg bg-slate-800 p-2 text-slate-200 hover:bg-slate-700"
                >
                  <ChevronLeft className="h-4 w-4" />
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
                  className="inline-flex items-center gap-1.5 rounded-md nb-sm nb-press bg-emerald-400 px-4 py-2 text-xs font-bold text-nb-ink hover:bg-emerald-300"
                >
                  {playing ? (
                    <>
                      <Pause className="h-4 w-4" />
                      暂停
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4 fill-current" />
                      {stepIdx >= totalSteps - 1 ? "重播" : "播放"}
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlaying(false);
                    setStepIdx((s) => Math.min(totalSteps - 1, s + 1));
                  }}
                  title="下一步"
                  className="rounded-lg bg-slate-800 p-2 text-slate-200 hover:bg-slate-700"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlaying(false);
                    setStepIdx(Math.max(0, totalSteps - 1));
                  }}
                  title="跳至结算"
                  className="rounded-lg bg-slate-800 p-2 text-slate-200 hover:bg-slate-700"
                >
                  <SkipForward className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setSpeed((s) => (s === 1 ? 2 : s === 2 ? 0.5 : 1))
                  }
                  className="ml-2 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 font-mono text-xs text-slate-200 hover:bg-slate-700"
                >
                  {speed}x
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
            {importError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                {importError}
              </div>
            )}

            {loading && demos.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-400">
                正在加载 Demo 列表...
              </div>
            ) : demos.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-400">
                暂无已完成的牌局 Demo。打完一手牌后会自动保存（服务器最多保留最近 100 场），也可以点击右上角「导入本地 Demo」播放本地文件。
              </div>
            ) : (
              <div className="space-y-2">
                {demos.map((d) => (
                  <div
                    key={d.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 hover:border-slate-700"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
                        <span className="rounded bg-slate-800 px-2 py-0.5 font-mono font-bold text-emerald-300">
                          {d.roomCode} · 第 {d.handNumber} 局
                        </span>
                        <span className="text-slate-400">
                          盲注 {d.smallBlind}/{d.bigBlind}
                        </span>
                        <span className="text-slate-500">
                          {d.playerCount} 人 · {d.frameCount} 步
                        </span>
                      </div>
                      <div className="truncate text-xs text-slate-200">
                        {d.summary}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {new Date(d.timestamp).toLocaleString()}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        disabled={loadingDemoId === d.id}
                        onClick={() => handleOpenDemo(d.id)}
                        className="inline-flex items-center gap-1 rounded-md nb-sm nb-press bg-emerald-400 px-3 py-1.5 text-xs font-bold text-nb-ink hover:bg-emerald-300 disabled:opacity-50"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        回放
                      </button>
                      <button
                        type="button"
                        disabled={loadingDemoId === d.id}
                        onClick={() => handleDownloadById(d.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        下载本地
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
