import type { RoomLedgerView } from "@holdem/shared";
import { Dialog } from "./Dialog";

interface LedgerModalProps {
  ledger: RoomLedgerView | null;
  loading: boolean;
  onClose: () => void;
}

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);
const tone = (n: number) => (n > 0 ? "text-win" : n < 0 ? "text-loss" : "text-muted");

/** Columns a phone has no room for: it shows them under the player's name instead. */
const WIDE = "hidden text-right sm:table-cell";

export function LedgerModal({ ledger, loading, onClose }: LedgerModalProps) {
  return (
    <Dialog
      title="战绩流水"
      subtitle="带入、补码和每局的净盈亏"
      width="max-w-xl"
      onClose={onClose}
    >
      {!ledger ? (
        <p className="slab py-10 text-center text-muted">
          {loading ? "正在加载流水…" : "暂无流水记录"}
        </p>
      ) : (
        <>
          <table className="slabs">
            <thead>
              <tr className="align-baseline">
                <th className="disp pl-0 text-left text-lg text-ivory">玩家盈亏榜</th>
                <th className={WIDE}>胜/局</th>
                <th className={WIDE}>总带入</th>
                <th className="text-right">当前筹码</th>
                <th className="text-right">净盈亏</th>
              </tr>
            </thead>
            <tbody>
              {/* The server lists the best first. */}
              {ledger.summary.map((row) => (
                <tr
                  key={row.playerId}
                  className={`sm:align-baseline ${
                    row.netProfit > 0 && row.netProfit === ledger.summary[0].netProfit ? "is-top" : ""
                  }`}
                >
                  <td className="font-medium wrap-anywhere">
                    {row.nickname}
                    <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs font-normal text-muted sm:hidden">
                      <span>带入 {row.totalBuyIn}</span>
                      <span>
                        胜 {row.handsWon}/{row.handsPlayed}
                      </span>
                    </span>
                  </td>
                  <td className={`${WIDE} text-muted`}>
                    {row.handsWon}/{row.handsPlayed}
                  </td>
                  <td className={`${WIDE} text-muted`}>{row.totalBuyIn}</td>
                  <td className="text-right">{row.currentChips}</td>
                  <td className={`disp text-right text-lg leading-5 ${tone(row.netProfit)}`}>
                    {signed(row.netProfit)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3 className="disp mt-6 text-lg">
            近期流水 <span className="ml-1 font-sans text-xs font-normal text-muted">最新在前</span>
          </h3>
          {ledger.entries.length === 0 ? (
            <p className="slab mt-1 text-muted">暂无明细</p>
          ) : (
            <ul className="mt-1 space-y-1">
              {ledger.entries.slice(0, 40).map((entry) => (
                <li key={entry.id} className="slab">
                  <p className="wrap-anywhere">
                    {entry.handNumber ? (
                      <span className="text-muted">第 {entry.handNumber} 局 · </span>
                    ) : null}
                    {entry.summary}
                  </p>
                  <div className="mt-1 flex justify-between gap-4 text-xs tabular-nums">
                    <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-0.5 text-muted wrap-anywhere">
                      {entry.deltas.map((d) => (
                        <span key={`${entry.id}-${d.playerId}`}>
                          {d.nickname}{" "}
                          <span className={`font-medium ${tone(d.delta)}`}>{signed(d.delta)}</span>
                        </span>
                      ))}
                    </div>
                    <span className="shrink-0 text-faint">
                      {new Date(entry.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Dialog>
  );
}
