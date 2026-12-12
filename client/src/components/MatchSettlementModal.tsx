import type { CSSProperties } from "react";
import { Bot, Crown, Flag, LogOut, RotateCcw, Trophy, X } from "lucide-react";
import type { MatchHighlight, MatchSettlement } from "@holdem/shared";

interface MatchSettlementModalProps {
  settlement: MatchSettlement;
  myPlayerId: string;
  isHost: boolean;
  onResetMatch: () => void;
  onLeave: () => void;
  onClose: () => void;
}

const CONFETTI_PIECES = Array.from({ length: 24 }, (_, i) => {
  const left = 4 + ((i * 37) % 92);
  const cx = (i % 2 === 0 ? 1 : -1) * (20 + ((i * 19) % 70));
  const cy = 140 + ((i * 23) % 130);
  const rot = (i % 2 === 0 ? 1 : -1) * (220 + i * 35);
  const delay = (i % 6) * 80;
  const dur = 1600 + (i % 5) * 260;
  const colors = [
    "bg-amber-300",
    "bg-slate-200",
    "bg-emerald-300",
    "bg-amber-400",
    "bg-sky-300",
    "bg-rose-300",
  ];
  return {
    left,
    cx,
    cy,
    rot,
    delay,
    dur,
    color: colors[i % colors.length],
    circle: i % 3 === 0,
  };
});

/** "本场之最": how each award is shown (the server picks who gets it and words the detail). */
const HIGHLIGHT_META: Record<MatchHighlight["key"], { emoji: string; title: string }> = {
  biggest_pot: { emoji: "💰", title: "最大底池" },
  suckout: { emoji: "🍀", title: "天选之子" },
  best_hand: { emoji: "🃏", title: "最大牌型" },
  steals: { emoji: "🥷", title: "偷鸡王" },
  streak: { emoji: "🔥", title: "最长连胜" },
  aggressor: { emoji: "⚡", title: "火力最猛" },
  worst_hand: { emoji: "💔", title: "最痛一手" },
};

function rankBadge(rank: number): string {
  if (rank === 1) return "🥇 #1";
  if (rank === 2) return "🥈 #2";
  if (rank === 3) return "🥉 #3";
  return `#${rank}`;
}

export function MatchSettlementModal({
  settlement,
  myPlayerId,
  isHost,
  onResetMatch,
  onLeave,
  onClose,
}: MatchSettlementModalProps) {
  const celebrate = settlement.celebrate;
  const rows = settlement.standings;

  const bustedRows = rows.filter((r) => r.finalChips <= 0);
  const minChips = rows.length > 0 ? Math.min(...rows.map((r) => r.finalChips)) : 0;
  const minNet = rows.length > 0 ? Math.min(...rows.map((r) => r.netProfit)) : 0;
  const maxChips = rows.length > 0 ? Math.max(...rows.map((r) => r.finalChips)) : 0;
  const maxNet = rows.length > 0 ? Math.max(...rows.map((r) => r.netProfit)) : 0;

  const isWinner = (r: (typeof rows)[number]) =>
    r.isChampion ||
    (r.finalChips === maxChips &&
      r.netProfit === maxNet &&
      (r.netProfit > 0 || bustedRows.length > 0));

  const isLoser = (r: (typeof rows)[number]) =>
    r.finalChips <= 0 ||
    (bustedRows.length === 0 &&
      r.netProfit < 0 &&
      r.finalChips === minChips &&
      r.netProfit === minNet);

  const winners = rows.filter(isWinner);
  const losers = rows.filter(isLoser);
  const primaryWinner = winners[0] ?? rows[0];
  const bustedNames = bustedRows.map((r) => r.nickname).join("、");
  // Several out: the ranking lists them last-out first, so reversed it is the order they went out.
  const outOrder = [...bustedRows].reverse();
  const multiOut = outOrder.length > 1;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#040812]/85 backdrop-blur-sm p-3">
      <div
        className={`relative flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-[2px] border-2 border-[#FFFFFF] bg-[#081538]/95 ${
          celebrate ? "fx-champion-pop shadow-[8px_8px_0_#D63232]" : "shadow-[8px_8px_0_#015FCC]"
        }`}
      >
        {/* Confetti overlay ONLY when automatic bust / sole-survivor end */}
        {celebrate && (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-64 overflow-hidden">
            {CONFETTI_PIECES.map((c, idx) => (
              <span
                key={idx}
                className={`fx-confetti absolute top-2 ${
                  c.circle ? "h-2.5 w-2.5 rounded-full" : "h-3.5 w-2 rounded-[1px]"
                } ${c.color} border border-nb-ink`}
                style={
                  {
                    left: `${c.left}%`,
                    "--cx": `${c.cx}px`,
                    "--cy": `${c.cy}px`,
                    "--rot": `${c.rot}deg`,
                    "--delay": `${c.delay}ms`,
                    "--dur": `${c.dur}ms`,
                  } as CSSProperties
                }
              />
            ))}
          </div>
        )}

        {/* Header */}
        <div
          className="relative z-20 flex items-center justify-between gap-2 border-b border-[#00E5FF]/35 bg-[#040812]/80 px-4 py-3 sm:px-5 sm:py-4"
        >
          <div className="flex min-w-0 items-center gap-3">
            {celebrate ? (
              <div className="p3r-skew flex h-11 w-11 shrink-0 items-center justify-center bg-[#00E5FF] text-[#040812] shadow-[3px_3px_0_#1E62D0]">
                <Trophy className="p3r-unskew h-6 w-6" />
              </div>
            ) : (
              <div className="p3r-skew flex h-10 w-10 shrink-0 items-center justify-center border border-[#1E62D0]/70 bg-[#0b1a36] text-[#00E5FF]">
                <Flag className="p3r-unskew h-5 w-5" />
              </div>
            )}
            <div className="min-w-0">
              <h2 className="p3r-display text-base sm:text-lg font-extrabold tracking-wide text-[#F8FAFC]">
                {settlement.reason === "last_survivor"
                  ? "本场决胜 · 终局结算"
                  : settlement.reason === "player_busted"
                    ? "玩家出局 · 终局结算"
                    : "本场游戏已停止 · 终局结算"}
              </h2>
              <p className="text-xs text-[#7FA1C3]">
                {settlement.reason === "last_survivor" && settlement.championName
                  ? `仅剩 ${settlement.championName} 存活 · 共进行 ${settlement.handCount} 局`
                  : settlement.reason === "player_busted"
                    ? `${bustedNames || "有玩家"} 筹码归零出局 · 共进行 ${settlement.handCount} 局`
                    : `房主停止了本场游戏 · 共进行 ${settlement.handCount} 局`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭结算面板"
            className="rounded-[2px] border border-transparent p-1.5 text-[#7FA1C3] transition-colors hover:border-[#00E5FF]/50 hover:bg-[#0b1a36] hover:text-[#00E5FF]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Spotlights and table scroll together (landscape phones have little height). */}
        <div className="relative z-20 min-h-0 flex-1 overflow-y-auto">
          {/* Winner & Loser Dual Spotlight (with EXTRA emphasis on Losers) */}
          {(winners.length > 0 || losers.length > 0) && (
            <div className="relative z-20 mx-3 mt-3 grid grid-cols-1 gap-2.5 sm:mx-5 sm:mt-4 sm:grid-cols-2 sm:gap-3">
              {/* Winner Spotlight (True P3R inverted white card + crimson hard offset shadow) */}
              {primaryWinner && (
                <div
                  data-settlement-spotlight="winner"
                  className="relative overflow-hidden border-2 border-[#FFFFFF] bg-[#FFFFFF] px-4 py-3 text-[#040812] shadow-[6px_6px_0_#D63232]"
                >
                  <span
                    aria-hidden
                    className="p3r-watermark pointer-events-none absolute -bottom-2 -right-2 text-5xl text-[#015FCC]/12"
                  >
                    WINNER
                  </span>
                  <div className="relative flex items-center justify-between gap-2">
                    <span className="p3r-skew inline-flex items-center gap-1.5 bg-[#040812] px-2.5 py-0.5 text-[11px] font-black text-[#FFFFFF] shadow-[2px_2px_0_#C4001A]">
                      <span className="p3r-unskew inline-flex items-center gap-1.5">
                        <Crown className="h-3.5 w-3.5 text-[#3CE2FF]" />
                        本场胜者
                      </span>
                    </span>
                    <span className="p3r-num text-xs font-bold text-[#015FCC]">
                      {primaryWinner.handsWon}/{primaryWinner.handsPlayed} 胜
                    </span>
                  </div>
                  <div className="relative mt-2 flex items-baseline justify-between gap-2">
                    <div className="truncate text-lg font-black text-[#000000]">
                      {winners.length > 1
                        ? winners.map((w) => w.nickname).join("、")
                        : primaryWinner.nickname}
                    </div>
                    <div className="p3r-num shrink-0 text-base font-black text-[#C4001A]">
                      {primaryWinner.netProfit > 0
                        ? `+${primaryWinner.netProfit}`
                        : primaryWinner.netProfit}
                    </div>
                  </div>
                  <div className="relative mt-0.5 text-[11px] font-semibold text-[#031F64]">
                    最终筹码{" "}
                    <span className="p3r-num font-black text-[#000000]">
                      {primaryWinner.finalChips}
                    </span>
                  </div>
                </div>
              )}

              {/* Loser Spotlight — crisp crimson/dark P3R contrast card */}
              {losers.length > 0 && (
                <div
                  data-settlement-spotlight="loser"
                  className="relative overflow-hidden border-2 border-[#FF2A54] bg-[#C4001A] px-4 py-3 text-[#FFFFFF] shadow-[6px_6px_0_#000000]"
                >
                  <span
                    aria-hidden
                    className="p3r-watermark pointer-events-none absolute -bottom-2 -right-2 text-5xl text-[#000000]/22"
                  >
                    DEFEAT
                  </span>
                  <div className="relative flex items-center justify-between gap-2">
                    <span className="p3r-skew inline-flex items-center gap-1.5 bg-[#000000] px-2.5 py-0.5 text-[11px] font-black text-[#FFFFFF]">
                      <span className="p3r-unskew inline-flex items-center gap-1.5">
                        <span>🚻</span>
                        {multiOut
                          ? `淘汰出局 · ${outOrder.length} 人`
                          : bustedRows.length > 0
                            ? "本场败者 · 淘汰出局"
                            : "本场败者 · 垫底"}
                      </span>
                    </span>
                    {!multiOut && (
                      <span className="p3r-num text-xs font-bold text-[#FFFFFF]/90">
                        {losers[0].handsWon}/{losers[0].handsPlayed} 胜
                      </span>
                    )}
                  </div>
                  {multiOut ? (
                    <>
                      <div className="relative mt-2 text-base font-black leading-snug text-[#FFFFFF]">
                        {outOrder.map((r) => r.nickname).join(" → ")}
                      </div>
                      <div className="relative mt-0.5 text-[11px] text-[#FFFFFF]/85">
                        按出局先后，最先出局的 {outOrder[0].nickname} 垫底
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="relative mt-2 flex items-baseline justify-between gap-2">
                        <div className="truncate text-lg font-black text-[#FFFFFF]">
                          {losers.map((l) => l.nickname).join("、")}
                        </div>
                        <div className="p3r-num shrink-0 text-base font-black text-[#FFFFFF]">
                          {losers[0].netProfit > 0
                            ? `+${losers[0].netProfit}`
                            : losers[0].netProfit}
                        </div>
                      </div>
                      <div className="relative mt-0.5 text-[11px] text-[#FFFFFF]/85">
                        最终筹码{" "}
                        <span className="p3r-num font-black text-[#FFFFFF]">
                          {losers[0].finalChips}
                        </span>
                        {bustedRows.length > 0 && "（已归零阵亡）"}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Rankings Table */}
          <div className="relative p-3 sm:p-5">
            <div className="overflow-x-auto border border-[#1E62D0]/55 bg-[#040812]/70">
              <table className="w-full text-left text-xs sm:text-sm [&_td]:px-2 [&_td]:py-2 sm:[&_td]:px-3 sm:[&_td]:py-2.5 [&_th]:px-2 [&_th]:py-2 [&_th]:whitespace-nowrap sm:[&_th]:px-3 sm:[&_th]:py-2.5">
                <thead className="p3r-display border-b border-[#00E5FF]/35 bg-[#0b1a36] text-[11px] tracking-wider text-[#7FA1C3]">
                  <tr>
                    <th>排名</th>
                    <th>玩家</th>
                    <th className="text-right">
                      <span className="sm:hidden">筹码</span>
                      <span className="hidden sm:inline">最终筹码</span>
                    </th>
                    <th className="hidden text-right sm:table-cell">总带入</th>
                    <th className="text-right">
                      <span className="sm:hidden">盈亏</span>
                      <span className="hidden sm:inline">净盈亏</span>
                    </th>
                    <th className="text-right">
                      <span className="sm:hidden">胜/局</span>
                      <span className="hidden sm:inline">胜场/总场次</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E62D0]/25">
                  {rows.map((row) => {
                    const isMe = row.playerId === myPlayerId;
                    const winRow = isWinner(row);
                    const loseRow = isLoser(row);
                    const winRate =
                      row.handsPlayed > 0
                        ? Math.round((row.handsWon / row.handsPlayed) * 100)
                        : 0;
                    return (
                      <tr
                        key={row.playerId}
                        data-settlement-role={loseRow ? "loser" : winRow ? "winner" : "normal"}
                        className={
                          loseRow
                            ? "border-l-4 border-l-[#FF2A54] bg-[#2a0714]/60"
                            : winRow
                              ? "border-l-4 border-l-[#00E5FF] bg-[#00E5FF]/10"
                              : isMe
                                ? "bg-[#1E62D0]/15"
                                : "hover:bg-[#0b1a36]/55"
                        }
                      >
                        <td className="p3r-num font-bold whitespace-nowrap">
                          <span className={loseRow ? "text-[#FF2A54]" : winRow ? "text-[#00E5FF]" : "text-[#F8FAFC]"}>
                            {rankBadge(row.rank)}
                          </span>
                        </td>
                        <td className="max-w-0 w-full">
                          <div className="flex min-w-0 items-center gap-1.5 font-semibold text-[#F8FAFC]">
                            {row.isBot && <Bot className="h-3.5 w-3.5 shrink-0 text-[#00E5FF]" />}
                            <span
                              className={`min-w-0 truncate ${
                                loseRow ? "font-extrabold text-[#ffe4ea]" : winRow ? "font-extrabold text-[#F8FAFC]" : ""
                              }`}
                            >
                              {row.nickname}
                            </span>
                            {isMe && (
                              <span className="shrink-0 rounded-[2px] border border-[#00E5FF]/45 bg-[#1E62D0]/30 px-1.5 py-0.5 text-[10px] font-bold text-[#00E5FF]">
                                你
                              </span>
                            )}
                            {/* Phones: just the emblem; the words join from sm up. */}
                            {winRow && (
                              <span
                                title="胜者"
                                className="inline-flex shrink-0 items-center gap-0.5 rounded-[2px] bg-[#00E5FF] px-1 py-0.5 text-[10px] font-black text-[#040812] sm:px-1.5"
                              >
                                👑<span className="hidden sm:inline"> 胜者</span>
                              </span>
                            )}
                            {loseRow && (
                              <span
                                title={row.finalChips <= 0 ? "败者·出局" : "败者·垫底"}
                                className="inline-flex shrink-0 items-center gap-0.5 rounded-[2px] bg-[#FF2A54] px-1 py-0.5 text-[10px] font-black text-[#F8FAFC] sm:px-1.5"
                              >
                                🚻
                                <span className="hidden sm:inline">
                                  {row.finalChips <= 0 ? "败者·出局" : "败者·垫底"}
                                </span>
                              </span>
                            )}
                          </div>
                        </td>
                        <td
                          className={`p3r-num text-right font-bold ${
                            loseRow
                              ? "text-[#FF2A54] font-black"
                              : winRow
                                ? "text-[#00E5FF]"
                                : "text-[#F8FAFC]"
                          }`}
                        >
                          {row.finalChips}
                        </td>
                        <td className="p3r-num hidden text-right text-[#7FA1C3] sm:table-cell">
                          {row.totalBuyIn}
                        </td>
                        <td
                          className={`p3r-num text-right font-extrabold whitespace-nowrap ${
                            loseRow
                              ? "text-[#FF2A54]"
                              : row.netProfit > 0
                                ? "text-[#00E5FF]"
                                : row.netProfit < 0
                                  ? "text-[#FF2A54]"
                                  : "text-[#7FA1C3]"
                          }`}
                        >
                          {row.netProfit > 0 ? `+${row.netProfit}` : row.netProfit}
                        </td>
                        <td className="p3r-num text-right text-[#F8FAFC]/85 whitespace-nowrap">
                          {row.handsWon}/{row.handsPlayed}
                          <span className="ml-1 hidden text-[11px] text-[#7FA1C3] sm:inline">({winRate}%)</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {settlement.highlights && settlement.highlights.length > 0 && (
            <div data-settlement-highlights className="relative px-3 pb-3 sm:px-5 sm:pb-5">
              <h3 className="p3r-display mb-2 text-xs font-bold tracking-wider text-[#7FA1C3] sm:text-sm">本场之最</h3>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {settlement.highlights.map((h) => {
                  const meta = HIGHLIGHT_META[h.key];
                  if (!meta) return null;
                  const mine = h.playerId === myPlayerId;
                  return (
                    <div
                      key={h.key}
                      className={`border px-2.5 py-2 ${
                        mine
                          ? "border-[#00E5FF] bg-[#00E5FF]/10 shadow-[2px_2px_0_#00E5FF]"
                          : "border-[#1E62D0]/45 bg-[#0b1a36]/85"
                      }`}
                    >
                      <div className="flex items-center gap-1 text-[11px] font-semibold text-[#7FA1C3]">
                        <span className="text-base leading-none">{meta.emoji}</span>
                        {meta.title}
                      </div>
                      <div className="mt-1 flex min-w-0 items-center gap-1 text-sm font-bold text-[#F8FAFC]">
                        <span className="min-w-0 truncate">{h.nickname}</span>
                        {mine && (
                          <span className="shrink-0 rounded-[2px] border border-[#00E5FF]/45 bg-[#1E62D0]/30 px-1 text-[10px] font-bold text-[#00E5FF]">
                            你
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] leading-snug text-[#7FA1C3]">{h.detail}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="relative z-20 flex flex-wrap items-center justify-end gap-2.5 border-t border-[#00E5FF]/35 bg-[#040812]/85 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="p3r-skew p3r-wipe border border-[#1E62D0]/70 bg-[#0b1a36] px-4 py-2 text-xs sm:text-sm font-bold text-[#F8FAFC] hover:border-[#FFFFFF]"
          >
            <span className="p3r-unskew inline-block">关闭</span>
          </button>
          {isHost ? (
            <button
              type="button"
              onClick={onResetMatch}
              style={{ "--wipe-color": "#FFFFFF", "--wipe-text": "#000000" } as React.CSSProperties}
              className="p3r-skew p3r-wipe inline-flex items-center border border-[#3CE2FF] bg-[#3CE2FF] px-4 py-2 text-xs sm:text-sm font-black text-[#000000] shadow-[4px_4px_0_#C4001A]"
            >
              <span className="p3r-unskew inline-flex items-center gap-1.5">
                <RotateCcw className="h-4 w-4" />
                重置筹码 · 开始新一场
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onLeave}
              style={{ "--wipe-color": "#FFFFFF", "--wipe-text": "#C4001A" } as React.CSSProperties}
              className="p3r-skew p3r-wipe inline-flex items-center border border-[#FF2A54] bg-[#C4001A] px-4 py-2 text-xs sm:text-sm font-black text-[#FFFFFF] shadow-[4px_4px_0_#000000]"
            >
              <span className="p3r-unskew inline-flex items-center gap-1.5">
                <LogOut className="h-4 w-4" />
                离开房间
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
