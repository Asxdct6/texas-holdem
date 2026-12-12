import { X } from "lucide-react";
import type { RoomLedgerView } from "@holdem/shared";

interface LedgerModalProps {
  ledger: RoomLedgerView | null;
  loading: boolean;
  onClose: () => void;
}

export function LedgerModal({ ledger, loading, onClose }: LedgerModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#040812]/80 backdrop-blur-sm p-3">
      <div className="p3r-glass flex max-h-[86vh] w-full max-w-2xl flex-col rounded-[2px] border border-[#00E5FF]/55 bg-[#081428]/95 shadow-[6px_6px_0_#1E62D0]">
        <div className="flex items-center justify-between border-b border-[#00E5FF]/35 bg-[#040812]/80 px-5 py-3.5">
          <div>
            <h2 className="p3r-display text-base font-extrabold tracking-wide text-[#F8FAFC]">
              房间战绩与筹码流水
            </h2>
            <p className="text-xs text-[#7FA1C3]">
              实时记录带入、补码及每手净盈亏
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="关闭战绩面板"
            className="rounded-[2px] border border-transparent p-1.5 text-[#7FA1C3] transition-colors hover:border-[#00E5FF]/50 hover:bg-[#0b1a36] hover:text-[#00E5FF]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-5">
          {loading && !ledger ? (
            <div className="py-10 text-center text-sm text-[#7FA1C3]">
              正在加载流水...
            </div>
          ) : !ledger ? (
            <div className="py-10 text-center text-sm text-[#7FA1C3]">
              暂无流水记录
            </div>
          ) : (
            <>
              <div>
                <h3 className="p3r-display mb-2 text-xs font-bold uppercase tracking-wider text-[#00E5FF]">
                  玩家盈亏榜
                </h3>
                <div className="overflow-x-auto border border-[#1E62D0]/55 bg-[#040812]/70">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead className="p3r-display border-b border-[#00E5FF]/35 bg-[#0b1a36] text-[11px] tracking-wider text-[#7FA1C3]">
                      <tr>
                        <th className="px-3 py-2">玩家</th>
                        <th className="px-3 py-2 text-right">总带入</th>
                        <th className="px-3 py-2 text-right">当前筹码</th>
                        <th className="px-3 py-2 text-right">净盈亏</th>
                        <th className="px-3 py-2 text-right">胜/局</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E62D0]/25">
                      {ledger.summary.map((row) => (
                        <tr key={row.playerId} className="hover:bg-[#0b1a36]/55">
                          <td className="px-3 py-2 font-semibold text-[#F8FAFC]">
                            {row.nickname}
                          </td>
                          <td className="p3r-num px-3 py-2 text-right text-[#7FA1C3]">
                            {row.totalBuyIn}
                          </td>
                          <td className="p3r-num px-3 py-2 text-right font-semibold text-[#F8FAFC]">
                            {row.currentChips}
                          </td>
                          <td
                            className={`p3r-num px-3 py-2 text-right font-bold ${
                              row.netProfit > 0
                                ? "text-[#00E5FF]"
                                : row.netProfit < 0
                                  ? "text-[#FF2A54]"
                                  : "text-[#7FA1C3]"
                            }`}
                          >
                            {row.netProfit > 0
                              ? `+${row.netProfit}`
                              : row.netProfit}
                          </td>
                          <td className="p3r-num px-3 py-2 text-right text-[#7FA1C3]">
                            {row.handsWon}/{row.handsPlayed}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h3 className="p3r-display mb-2 text-xs font-bold uppercase tracking-wider text-[#00E5FF]">
                  近期流水明细（最新在前）
                </h3>
                {ledger.entries.length === 0 ? (
                  <p className="text-xs text-[#7FA1C3]">暂无明细</p>
                ) : (
                  <div className="space-y-2">
                    {ledger.entries.slice(0, 40).map((entry) => (
                      <div
                        key={entry.id}
                        className="border border-[#1E62D0]/45 bg-[#0b1a36]/80 px-3.5 py-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2 text-[#F8FAFC]">
                          <span className="font-semibold">
                            {entry.handNumber ? `第 ${entry.handNumber} 局 · ` : ""}
                            {entry.summary}
                          </span>
                          <span className="p3r-num shrink-0 text-[11px] text-[#7FA1C3]">
                            {new Date(entry.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                        {entry.deltas.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {entry.deltas.map((d) => (
                              <span
                                key={`${entry.id}-${d.playerId}`}
                                className={`p3r-num rounded-[2px] border px-1.5 py-0.5 text-[11px] font-semibold ${
                                  d.delta > 0
                                    ? "border-[#00E5FF]/45 bg-[#00E5FF]/12 text-[#00E5FF]"
                                    : d.delta < 0
                                      ? "border-[#FF2A54]/45 bg-[#FF2A54]/12 text-[#FF2A54]"
                                      : "border-[#1E62D0]/40 bg-[#040812]/60 text-[#7FA1C3]"
                                }`}
                              >
                                {d.nickname}{" "}
                                {d.delta > 0 ? `+${d.delta}` : d.delta}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
