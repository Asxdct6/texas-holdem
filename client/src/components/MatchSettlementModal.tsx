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
    "bg-yellow-200",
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm">
      <div
        className={`relative flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl ${
          celebrate
            ? "fx-champion-pop border-amber-400/70 bg-gradient-to-b from-amber-950/55 via-slate-900 to-slate-950 shadow-[0_0_60px_rgba(251,191,36,0.28)]"
            : "border-slate-700 bg-slate-900"
        }`}
      >
        {/* Confetti overlay ONLY when automatic bust / sole-survivor end */}
        {celebrate && (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-64 overflow-hidden">
            {CONFETTI_PIECES.map((c, idx) => (
              <span
                key={idx}
                className={`fx-confetti absolute top-2 ${
                  c.circle ? "h-2.5 w-2.5 rounded-full" : "h-3 w-1.5 rounded-[2px]"
                } ${c.color} shadow-[0_0_8px_rgba(251,191,36,0.65)]`}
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
          className={`relative z-20 flex items-center justify-between gap-2 border-b px-4 py-3 sm:px-5 sm:py-4 ${
            celebrate ? "border-amber-400/30" : "border-slate-800"
          }`}
        >
          <div className="flex min-w-0 items-center gap-3">
            {celebrate ? (
              <div className="winner-glow flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-amber-300/80 bg-gradient-to-br from-amber-400 to-yellow-300 text-slate-950 shadow-lg">
                <Trophy className="h-6 w-6" />
              </div>
            ) : (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-slate-300">
                <Flag className="h-5 w-5" />
              </div>
            )}
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-white">
                {settlement.reason === "last_survivor"
                  ? "本场决胜 · 终局结算"
                  : settlement.reason === "player_busted"
                    ? "玩家出局 · 终局结算"
                    : "本场游戏已停止 · 终局结算"}
              </h2>
              <p className="text-xs text-slate-400">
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
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Spotlights and table scroll together (landscape phones have little height). */}
        <div className="relative z-20 min-h-0 flex-1 overflow-y-auto">
          {/* Winner & Loser Dual Spotlight (with EXTRA emphasis on Losers) */}
          {(winners.length > 0 || losers.length > 0) && (
            <div className="relative z-20 mx-3 mt-3 grid grid-cols-1 gap-2.5 sm:mx-5 sm:mt-4 sm:grid-cols-2 sm:gap-3">
              {/* Winner Spotlight */}
              {primaryWinner && (
                <div
                  data-settlement-spotlight="winner"
                  className="rounded-2xl border border-amber-400/60 bg-gradient-to-br from-amber-500/20 via-emerald-900/25 to-slate-950/90 px-4 py-3 shadow-[0_0_24px_rgba(251,191,36,0.18)]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/60 bg-amber-400/20 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-200">
                      <Crown className="h-3.5 w-3.5 text-amber-300" />
                      本场胜者
                    </span>
                    <span className="font-mono text-xs text-amber-200/80">
                      {primaryWinner.handsWon}/{primaryWinner.handsPlayed} 胜
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline justify-between gap-2">
                    <div className="truncate text-base font-extrabold text-amber-100">
                      {winners.length > 1
                        ? winners.map((w) => w.nickname).join("、")
                        : primaryWinner.nickname}
                    </div>
                    <div className="shrink-0 font-mono text-sm font-extrabold text-emerald-300">
                      {primaryWinner.netProfit > 0
                        ? `+${primaryWinner.netProfit}`
                        : primaryWinner.netProfit}
                    </div>
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    最终筹码{" "}
                    <span className="font-mono font-bold text-white">
                      {primaryWinner.finalChips}
                    </span>
                  </div>
                </div>
              )}

              {/* Loser Spotlight — extra crimson highlight! */}
              {losers.length > 0 && (
                <div
                  data-settlement-spotlight="loser"
                  className="rounded-2xl border-2 border-rose-500/85 bg-gradient-to-br from-rose-600/35 via-rose-950/85 to-slate-950 px-4 py-3 shadow-[0_0_32px_rgba(244,63,94,0.38)] ring-1 ring-inset ring-rose-400/40"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-2.5 py-0.5 text-[11px] font-black text-white shadow">
                      <span>🚻</span>
                      {multiOut
                        ? `淘汰出局 · ${outOrder.length} 人`
                        : bustedRows.length > 0
                          ? "本场败者 · 淘汰出局"
                          : "本场败者 · 垫底"}
                    </span>
                    {!multiOut && (
                      <span className="font-mono text-xs font-bold text-rose-200/90">
                        {losers[0].handsWon}/{losers[0].handsPlayed} 胜
                      </span>
                    )}
                  </div>
                  {multiOut ? (
                    <>
                      <div className="mt-2 text-base font-black leading-snug text-rose-100">
                        {outOrder.map((r) => r.nickname).join(" → ")}
                      </div>
                      <div className="mt-0.5 text-[11px] text-rose-200/80">
                        按出局先后，最先出局的 {outOrder[0].nickname} 垫底
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="mt-2 flex items-baseline justify-between gap-2">
                        <div className="truncate text-base font-black text-rose-100">
                          {losers.map((l) => l.nickname).join("、")}
                        </div>
                        <div className="shrink-0 font-mono text-sm font-black text-rose-300">
                          {losers[0].netProfit > 0
                            ? `+${losers[0].netProfit}`
                            : losers[0].netProfit}
                        </div>
                      </div>
                      <div className="mt-0.5 text-[11px] text-rose-200/80">
                        最终筹码{" "}
                        <span className="font-mono font-black text-rose-300">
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
            <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60">
              <table className="w-full text-left text-xs sm:text-sm [&_td]:px-2 [&_td]:py-2 sm:[&_td]:px-3 sm:[&_td]:py-2.5 [&_th]:px-2 [&_th]:py-2 [&_th]:whitespace-nowrap sm:[&_th]:px-3 sm:[&_th]:py-2.5">
                <thead className="bg-slate-800/80 text-slate-300">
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
                <tbody className="divide-y divide-slate-800/80">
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
                            ? "border-l-4 border-l-rose-500 bg-gradient-to-r from-rose-600/35 via-rose-950/55 to-rose-950/20 ring-1 ring-inset ring-rose-500/45"
                            : winRow
                              ? "border-l-4 border-l-amber-400 bg-gradient-to-r from-amber-500/20 via-emerald-500/10 to-transparent"
                              : isMe
                                ? "bg-sky-500/10"
                                : "hover:bg-slate-800/35"
                        }
                      >
                        <td className="font-mono font-bold whitespace-nowrap">
                          <span className={loseRow ? "text-rose-300" : winRow ? "text-amber-300" : "text-slate-200"}>
                            {rankBadge(row.rank)}
                          </span>
                        </td>
                        <td className="max-w-0 w-full">
                          <div className="flex min-w-0 items-center gap-1.5 font-semibold text-slate-100">
                            {row.isBot && <Bot className="h-3.5 w-3.5 shrink-0 text-cyan-400" />}
                            <span
                              className={`min-w-0 truncate ${
                                loseRow ? "font-extrabold text-rose-100" : winRow ? "font-extrabold text-amber-100" : ""
                              }`}
                            >
                              {row.nickname}
                            </span>
                            {isMe && (
                              <span className="shrink-0 rounded bg-sky-500/25 px-1.5 py-0.5 text-[10px] font-bold text-sky-200">
                                你
                              </span>
                            )}
                            {/* Phones: just the emblem; the words join from sm up. */}
                            {winRow && (
                              <span
                                title="胜者"
                                className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-400/25 border border-amber-300/50 px-1 py-0.5 text-[10px] font-extrabold text-amber-200 sm:px-1.5"
                              >
                                👑<span className="hidden sm:inline"> 胜者</span>
                              </span>
                            )}
                            {loseRow && (
                              <span
                                title={row.finalChips <= 0 ? "败者·出局" : "败者·垫底"}
                                className="inline-flex shrink-0 items-center gap-0.5 rounded bg-rose-600 px-1 py-0.5 text-[10px] font-black text-white shadow-sm sm:px-1.5"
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
                          className={`text-right font-mono font-bold ${
                            loseRow
                              ? "text-rose-300 font-black"
                              : winRow
                                ? "text-amber-200"
                                : "text-white"
                          }`}
                        >
                          {row.finalChips}
                        </td>
                        <td className="hidden text-right font-mono text-slate-400 sm:table-cell">
                          {row.totalBuyIn}
                        </td>
                        <td
                          className={`text-right font-mono font-extrabold whitespace-nowrap ${
                            loseRow
                              ? "text-rose-400"
                              : row.netProfit > 0
                                ? "text-emerald-400"
                                : row.netProfit < 0
                                  ? "text-rose-400"
                                  : "text-slate-400"
                          }`}
                        >
                          {row.netProfit > 0 ? `+${row.netProfit}` : row.netProfit}
                        </td>
                        <td className="text-right font-mono text-slate-300 whitespace-nowrap">
                          {row.handsWon}/{row.handsPlayed}
                          <span className="ml-1 hidden text-[11px] text-slate-500 sm:inline">({winRate}%)</span>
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
              <h3 className="mb-2 text-xs font-bold tracking-wide text-slate-300 sm:text-sm">本场之最</h3>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {settlement.highlights.map((h) => {
                  const meta = HIGHLIGHT_META[h.key];
                  if (!meta) return null;
                  const mine = h.playerId === myPlayerId;
                  return (
                    <div
                      key={h.key}
                      className={`rounded-xl border px-2.5 py-2 ${
                        mine ? "border-sky-400/50 bg-sky-500/10" : "border-slate-700/80 bg-slate-800/45"
                      }`}
                    >
                      <div className="flex items-center gap-1 text-[11px] font-semibold text-slate-400">
                        <span className="text-base leading-none">{meta.emoji}</span>
                        {meta.title}
                      </div>
                      <div className="mt-1 flex min-w-0 items-center gap-1 text-sm font-bold text-white">
                        <span className="min-w-0 truncate">{h.nickname}</span>
                        {mine && (
                          <span className="shrink-0 rounded bg-sky-500/25 px-1 text-[10px] font-bold text-sky-200">你</span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] leading-snug text-slate-400">{h.detail}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="relative z-20 flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 bg-slate-900/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs sm:text-sm font-medium text-slate-200 hover:bg-slate-700"
          >
            关闭
          </button>
          {isHost ? (
            <button
              type="button"
              onClick={onResetMatch}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs sm:text-sm font-semibold text-white shadow hover:bg-emerald-500"
            >
              <RotateCcw className="h-4 w-4" />
              重置筹码 · 开始新一场
            </button>
          ) : (
            <button
              type="button"
              onClick={onLeave}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600/80 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-rose-500"
            >
              <LogOut className="h-4 w-4" />
              离开房间
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
