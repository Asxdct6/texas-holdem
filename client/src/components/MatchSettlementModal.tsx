import type { CSSProperties } from "react";
import { Bot, Crown, Flag, LogOut, RotateCcw, Trophy, X } from "lucide-react";
import type { MatchSettlement } from "@holdem/shared";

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
  const cx = ((i % 2 === 0 ? 1 : -1) * (20 + (i * 19) % 70));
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
  const champion =
    settlement.standings.find((s) => s.isChampion) ?? settlement.standings[0];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm">
      <div
        className={`relative flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl ${
          celebrate
            ? "fx-champion-pop border-amber-400/70 bg-gradient-to-b from-amber-950/55 via-slate-900 to-slate-950 shadow-[0_0_60px_rgba(251,191,36,0.28)]"
            : "border-slate-700 bg-slate-900"
        }`}
      >
        {/* Confetti overlay ONLY when automatic last-survivor win */}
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
          className={`relative z-20 flex items-center justify-between border-b px-5 py-4 ${
            celebrate ? "border-amber-400/30" : "border-slate-800"
          }`}
        >
          <div className="flex items-center gap-3">
            {celebrate ? (
              <div className="winner-glow flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-amber-300/80 bg-gradient-to-br from-amber-400 to-yellow-300 text-slate-950 shadow-lg">
                <Trophy className="h-6 w-6" />
              </div>
            ) : (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-700 bg-slate-800 text-slate-300">
                <Flag className="h-5 w-5" />
              </div>
            )}
            <div>
              <h2 className="text-base sm:text-lg font-bold text-white">
                {celebrate ? "本场决胜 · 终局结算" : "本场游戏已结束 · 终局结算"}
              </h2>
              <p className="text-xs text-slate-400">
                {celebrate && settlement.championName
                  ? `仅剩 ${settlement.championName} 存活 · 共进行 ${settlement.handCount} 局`
                  : `房主手动结束游戏 · 共进行 ${settlement.handCount} 局`}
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

        {/* Champion banner ONLY when celebrate === true */}
        {celebrate && champion && (
          <div className="relative z-20 mx-5 mt-4 rounded-2xl border border-amber-400/50 bg-gradient-to-r from-amber-500/20 via-yellow-500/15 to-emerald-500/15 px-4 py-3.5 shadow-inner">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Crown className="h-6 w-6 text-amber-300" />
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-200/80">
                    最终胜者（唯一存活）
                  </div>
                  <div className="text-lg font-extrabold text-amber-200">
                    {champion.nickname}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-4 text-right font-mono">
                <div>
                  <div className="text-[11px] text-slate-400">最终筹码</div>
                  <div className="text-base font-extrabold text-white">
                    {champion.finalChips}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">净盈亏</div>
                  <div
                    className={`text-base font-extrabold ${
                      champion.netProfit >= 0 ? "text-emerald-300" : "text-rose-300"
                    }`}
                  >
                    {champion.netProfit > 0 ? `+${champion.netProfit}` : champion.netProfit}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">胜场/总场</div>
                  <div className="text-base font-bold text-amber-200">
                    {champion.handsWon}/{champion.handsPlayed}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Rankings Table */}
        <div className="relative z-20 flex-1 overflow-y-auto p-5">
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="bg-slate-800/80 text-slate-300">
                <tr>
                  <th className="px-3 py-2.5">排名</th>
                  <th className="px-3 py-2.5">玩家</th>
                  <th className="px-3 py-2.5 text-right">最终筹码</th>
                  <th className="px-3 py-2.5 text-right">总带入</th>
                  <th className="px-3 py-2.5 text-right">净盈亏</th>
                  <th className="px-3 py-2.5 text-right">胜场/总场次</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {settlement.standings.map((row) => {
                  const isMe = row.playerId === myPlayerId;
                  const winRate =
                    row.handsPlayed > 0
                      ? Math.round((row.handsWon / row.handsPlayed) * 100)
                      : 0;
                  return (
                    <tr
                      key={row.playerId}
                      className={
                        row.isChampion && celebrate
                          ? "bg-amber-500/10"
                          : isMe
                            ? "bg-sky-500/10"
                            : "hover:bg-slate-800/35"
                      }
                    >
                      <td className="px-3 py-2.5 font-mono font-bold text-slate-200 whitespace-nowrap">
                        {rankBadge(row.rank)}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-100">
                          {row.isBot && <Bot className="h-3.5 w-3.5 shrink-0 text-cyan-400" />}
                          <span>{row.nickname}</span>
                          {isMe && (
                            <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                              你
                            </span>
                          )}
                          {row.isChampion && celebrate && (
                            <span className="rounded bg-amber-400/25 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                              胜者
                            </span>
                          )}
                          {!row.isChampion && row.finalChips <= 0 && (
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                              出局
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-bold text-white">
                        {row.finalChips}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-400">
                        {row.totalBuyIn}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono font-extrabold ${
                          row.netProfit > 0
                            ? "text-emerald-400"
                            : row.netProfit < 0
                              ? "text-rose-400"
                              : "text-slate-400"
                        }`}
                      >
                        {row.netProfit > 0 ? `+${row.netProfit}` : row.netProfit}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-300 whitespace-nowrap">
                        {row.handsWon}/{row.handsPlayed}
                        <span className="ml-1 text-[11px] text-slate-500">({winRate}%)</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Footer */}
        <div className="relative z-20 flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 bg-slate-900/95 px-5 py-3.5">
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
