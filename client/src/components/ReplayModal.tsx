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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#040812]/82 backdrop-blur-sm p-2 sm:p-4">
      <div className="p3r-glass flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-[2px] border border-[#00E5FF]/55 bg-[#081428]/95 shadow-[6px_6px_0_#1E62D0]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#00E5FF]/35 bg-[#040812]/80 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2.5">
            {activeDemo ? (
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  setActiveDemo(null);
                }}
                className="p3r-skew p3r-wipe inline-flex items-center border border-[#1E62D0]/70 bg-[#0b1a36] px-2.5 py-1.5 text-xs font-bold text-[#F8FAFC] hover:border-[#00E5FF]"
              >
                <span className="p3r-unskew inline-flex items-center gap-1">
                  <ArrowLeft className="h-4 w-4" />
                  返回列表
                </span>
              </button>
            ) : (
              <Film className="h-5 w-5 text-[#00E5FF]" />
            )}
            <div>
              <h2 className="p3r-display text-sm sm:text-base font-extrabold tracking-wide text-[#F8FAFC]">
                {activeDemo
                  ? `Demo 回放 · 房间 ${activeDemo.roomCode} 第 ${activeDemo.handNumber} 局`
                  : "牌局 Demo 回放（服务器保留最近 100 场）"}
              </h2>
              {activeDemo && (
                <p className="p3r-num text-[11px] text-[#7FA1C3]">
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
                className="p3r-skew p3r-wipe inline-flex items-center border border-[#00E5FF] bg-[#00E5FF] px-3 py-1.5 text-xs font-black text-[#040812] shadow-[2px_2px_0_#1E62D0]"
              >
                <span className="p3r-unskew inline-flex items-center gap-1.5">
                  <Download className="h-3.5 w-3.5" />
                  下载本地
                </span>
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
                  className="p3r-skew p3r-wipe inline-flex items-center border border-[#1E62D0]/70 bg-[#0b1a36] px-3 py-1.5 text-xs font-bold text-[#F8FAFC] hover:border-[#00E5FF]"
                >
                  <span className="p3r-unskew inline-flex items-center gap-1">
                    <Upload className="h-3.5 w-3.5 text-[#00E5FF]" />
                    导入本地 Demo
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onRefresh}
                  title="刷新列表"
                  className="rounded-[2px] border border-[#1E62D0]/70 bg-[#0b1a36] p-1.5 text-[#7FA1C3] hover:border-[#00E5FF] hover:text-[#00E5FF]"
                >
                  <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭回放面板"
              className="rounded-[2px] border border-transparent p-1.5 text-[#7FA1C3] hover:border-[#00E5FF]/50 hover:bg-[#0b1a36] hover:text-[#00E5FF]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        {activeDemo && currentFrame ? (
          <div className="flex flex-1 flex-col min-h-0 overflow-y-auto p-3 sm:p-5 gap-3">
            {/* Mini P3R Tactical Replay Arena */}
            <div className="relative mx-auto w-full max-w-3xl h-[360px] sm:h-[430px] shrink-0">
              <div className="p3r-arena-frame p-2 sm:p-3 absolute inset-x-[9%] inset-y-[15%]">
                <div className="p3r-arena relative h-full w-full border border-[#00E5FF]/40 flex flex-col items-center justify-center px-4 text-center">
                  <div className="mb-1.5 flex items-center gap-2">
                    <span className="p3r-skew border border-[#00E5FF]/50 bg-[#040812]/80 px-2.5 py-0.5 text-[11px] font-bold text-[#00E5FF]">
                      <span className="p3r-unskew inline-block">
                        {STREET_LABELS[currentFrame.street] ?? currentFrame.street}
                      </span>
                    </span>
                    {currentFrame.totalPot > 0 && (
                      <span className="p3r-num inline-flex items-center gap-1 border border-[#00E5FF] bg-[#040812]/85 px-2.5 py-0.5 text-xs font-extrabold text-[#F8FAFC] shadow-[2px_2px_0_#00E5FF]">
                        <Coins className="h-3.5 w-3.5 text-[#00E5FF]" />
                        POT {currentFrame.totalPot}
                      </span>
                    )}
                  </div>

                  {currentFrame.pots.length > 1 && (
                    <div className="mb-1.5 flex flex-wrap justify-center gap-1">
                      {currentFrame.pots.map((pot, idx) => (
                        <span
                          key={`rpot-${idx}`}
                          className="p3r-num border border-[#1E62D0]/70 bg-[#040812]/80 px-1.5 py-0.5 text-[10px] text-[#7FA1C3]"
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
                    <div className="mt-1.5 border border-[#00E5FF]/60 bg-[#040812]/85 px-3 py-1 text-[11px] font-semibold text-[#00E5FF] shadow-[2px_2px_0_#1E62D0]">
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
                      isFolded ? "p3r-folded" : ""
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
                      className={`p3r-glass w-24 sm:w-30 border px-2 py-1 text-[11px] ${
                        isWinner
                          ? "border-[#00E5FF] bg-[#0b1a36] shadow-[3px_3px_0_#00E5FF]"
                          : isActive
                            ? "border-[#00E5FF] bg-[#0b1a36]/95 shadow-[2px_2px_0_#00E5FF]"
                            : "border-[#1E62D0]/60 bg-[#040812]/85"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate font-bold text-[#F8FAFC]">
                          {player.nickname}
                        </span>
                        <div className="flex items-center gap-0.5 shrink-0">
                          {isDealer && (
                            <span className="inline-flex h-3.5 w-3.5 rotate-45 items-center justify-center border border-[#040812] bg-[#00E5FF] text-[8px] font-black text-[#040812]">
                              <span className="-rotate-45">D</span>
                            </span>
                          )}
                          {isSB && (
                            <span className="rounded-[2px] border border-[#00E5FF]/50 bg-[#1E62D0]/40 px-1 text-[9px] text-[#00E5FF]">
                              SB
                            </span>
                          )}
                          {isBB && (
                            <span className="rounded-[2px] border border-[#FF2A54]/60 bg-[#FF2A54]/20 px-1 text-[9px] text-[#FF2A54]">
                              BB
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-1 text-[10px]">
                        <span className="p3r-num font-bold text-[#00E5FF]">
                          {player.chips}
                        </span>
                        <span className="truncate text-[#7FA1C3]">
                          {player.handName ?? player.lastAction ?? ""}
                        </span>
                      </div>
                    </div>
                    {player.currentBet > 0 && (
                      <div className="p3r-num mt-0.5 border border-[#00E5FF]/70 bg-[#040812]/90 px-1.5 text-[10px] font-bold text-[#00E5FF]">
                        {player.currentBet}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Playback Controls */}
            <div className="border border-[#1E62D0]/55 bg-[#040812]/80 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#00E5FF]">
                  {currentFrame.caption}
                </span>
                <span className="p3r-num text-[#7FA1C3]">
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
                className="p3r-slider w-full cursor-pointer"
              />

              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPlaying(false);
                    setStepIdx(0);
                  }}
                  title="回到首步"
                  className="border border-[#1E62D0]/60 bg-[#0b1a36] p-2 text-[#F8FAFC] hover:border-[#00E5FF] hover:text-[#00E5FF]"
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
                  className="border border-[#1E62D0]/60 bg-[#0b1a36] p-2 text-[#F8FAFC] hover:border-[#00E5FF] hover:text-[#00E5FF]"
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
                  className="p3r-skew p3r-wipe inline-flex items-center border border-[#00E5FF] bg-[#00E5FF] px-4 py-2 text-xs font-black text-[#040812] shadow-[2px_2px_0_#1E62D0]"
                >
                  <span className="p3r-unskew inline-flex items-center gap-1.5">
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
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlaying(false);
                    setStepIdx((s) => Math.min(totalSteps - 1, s + 1));
                  }}
                  title="下一步"
                  className="border border-[#1E62D0]/60 bg-[#0b1a36] p-2 text-[#F8FAFC] hover:border-[#00E5FF] hover:text-[#00E5FF]"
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
                  className="border border-[#1E62D0]/60 bg-[#0b1a36] p-2 text-[#F8FAFC] hover:border-[#00E5FF] hover:text-[#00E5FF]"
                >
                  <SkipForward className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setSpeed((s) => (s === 1 ? 2 : s === 2 ? 0.5 : 1))
                  }
                  className="p3r-num ml-2 border border-[#1E62D0]/60 bg-[#0b1a36] px-2.5 py-1.5 text-xs font-bold text-[#00E5FF] hover:border-[#00E5FF]"
                >
                  {speed}x
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
            {importError && (
              <div className="border border-[#FF2A54] bg-[#2a0714]/80 px-3.5 py-2.5 text-xs text-[#ffe4ea]">
                {importError}
              </div>
            )}

            {loading && demos.length === 0 ? (
              <div className="py-12 text-center text-sm text-[#7FA1C3]">
                正在加载 Demo 列表...
              </div>
            ) : demos.length === 0 ? (
              <div className="py-12 text-center text-sm text-[#7FA1C3]">
                暂无已完成的牌局 Demo。打完一手牌后会自动保存（服务器最多保留最近 100 场），也可以点击右上角「导入本地 Demo」播放本地文件。
              </div>
            ) : (
              <div className="space-y-2">
                {demos.map((d) => (
                  <div
                    key={d.id}
                    className="flex flex-wrap items-center justify-between gap-3 border border-[#1E62D0]/45 bg-[#0b1a36]/80 px-4 py-3 hover:border-[#00E5FF]/60"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm">
                        <span className="p3r-num border border-[#00E5FF]/45 bg-[#040812] px-2 py-0.5 font-bold text-[#00E5FF]">
                          {d.roomCode} · 第 {d.handNumber} 局
                        </span>
                        <span className="p3r-num text-[#7FA1C3]">
                          盲注 {d.smallBlind}/{d.bigBlind}
                        </span>
                        <span className="p3r-num text-[#7FA1C3]/80">
                          {d.playerCount} 人 · {d.frameCount} 步
                        </span>
                      </div>
                      <div className="truncate text-xs text-[#F8FAFC]">
                        {d.summary}
                      </div>
                      <div className="p3r-num text-[11px] text-[#7FA1C3]/80">
                        {new Date(d.timestamp).toLocaleString()}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        disabled={loadingDemoId === d.id}
                        onClick={() => handleOpenDemo(d.id)}
                        className="p3r-skew p3r-wipe inline-flex items-center border border-[#00E5FF] bg-[#00E5FF] px-3 py-1.5 text-xs font-black text-[#040812] shadow-[2px_2px_0_#1E62D0] disabled:opacity-50"
                      >
                        <span className="p3r-unskew inline-flex items-center gap-1">
                          <Play className="h-3.5 w-3.5 fill-current" />
                          回放
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={loadingDemoId === d.id}
                        onClick={() => handleDownloadById(d.id)}
                        className="p3r-skew p3r-wipe inline-flex items-center border border-[#1E62D0]/70 bg-[#040812] px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] hover:border-[#00E5FF] disabled:opacity-50"
                      >
                        <span className="p3r-unskew inline-flex items-center gap-1">
                          <Download className="h-3.5 w-3.5" />
                          下载本地
                        </span>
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
