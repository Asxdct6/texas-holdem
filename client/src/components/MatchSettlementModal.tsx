import { Fragment, type CSSProperties } from "react";
import { Bot, Flag, LogOut, RotateCcw, Trophy } from "lucide-react";
import type { MatchHighlight, MatchSettlement } from "@holdem/shared";
import { Dialog } from "./Dialog";

interface MatchSettlementModalProps {
  settlement: MatchSettlement;
  myPlayerId: string;
  isHost: boolean;
  onResetMatch: () => void;
  onLeave: () => void;
  onClose: () => void;
}

const CONFETTI_COLORS = ["bg-gold-light", "bg-ivory", "bg-win", "bg-danger", "bg-call"];

/** Falls to the left and right of the winner's name; behind it, if the name is that long. */
const CONFETTI_PIECES = Array.from({ length: 18 }, (_, i) => ({
  left: (i % 2 === 0 ? 3 : 73) + ((i * 7) % 24),
  cx: (i % 4 < 2 ? 1 : -1) * (6 + ((i * 11) % 18)),
  cy: 110 + ((i * 23) % 100),
  rot: (i % 2 === 0 ? 1 : -1) * (200 + i * 30),
  delay: (i % 6) * 90,
  dur: 1500 + (i % 5) * 220,
  color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
  circle: i % 3 === 0,
}));

/** "本场之最": what each award is called (the server picks who gets it and words the detail). */
const HIGHLIGHT_TITLE: Record<MatchHighlight["key"], string> = {
  biggest_pot: "最大底池",
  suckout: "天选之子",
  best_hand: "最大牌型",
  steals: "偷鸡王",
  streak: "最长连胜",
  aggressor: "火力最猛",
  worst_hand: "最痛一手",
};

/** The numbers that matter less than the net result; phones show them under the name instead. */
const QUIET_CELL = "hidden whitespace-nowrap text-right text-muted sm:table-cell";

function signed(n: number): string {
  return n > 0 ? `+${n}` : `${n}`;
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
    <Dialog
      title="终局结算"
      subtitle={
        // Long names wrap here instead of hiding why the match ended.
        <span className="block whitespace-normal text-pretty">
          共进行 {settlement.handCount} 局 ·{" "}
          {settlement.reason === "last_survivor" && settlement.championName
            ? `仅剩 ${settlement.championName} 存活`
            : settlement.reason === "player_busted"
              ? multiOut
                ? `${outOrder.length} 人筹码归零出局`
                : `${bustedNames || "有玩家"} 筹码归零出局`
              : "房主停止了本场游戏"}
        </span>
      }
      icon={celebrate ? <Trophy className="h-5 w-5" /> : <Flag className="h-5 w-5" />}
      width="max-w-2xl"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn btn-plain">
            关闭
          </button>
          {isHost ? (
            <button type="button" onClick={onResetMatch} className="btn btn-gold">
              <RotateCcw className="h-4 w-4" />
              重置筹码 · 开始新一场
            </button>
          ) : (
            <button type="button" onClick={onLeave} className="btn btn-plain">
              <LogOut className="h-4 w-4 text-loss" />
              离开房间
            </button>
          )}
        </>
      }
    >
      {/* The prize: a gold block when the match ended by itself, a plain one when the host stopped it. */}
      {(winners.length > 0 || losers.length > 0) && (
        <div
          className={`tile relative mb-5 overflow-hidden px-3.5 py-4 text-center text-[13px] tabular-nums short:flex short:items-center short:justify-between short:gap-6 short:py-3 short:text-left ${
            celebrate
              ? "fx-champion-pop bg-crown text-ivory/75 shadow-[0_5px_0_var(--color-crown-dark)]"
              : "text-muted"
          }`}
        >
          {/* Confetti ONLY when automatic bust / sole-survivor end */}
          {celebrate && (
            <div aria-hidden className="pointer-events-none absolute inset-0 short:inset-x-[36%]">
              {CONFETTI_PIECES.map((c, idx) => (
                <span
                  key={idx}
                  className={`fx-confetti absolute top-0 ${
                    c.circle ? "h-2 w-2 rounded-full" : "h-3 w-2 rounded-[2px]"
                  } ${c.color}`}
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

          <div data-settlement-spotlight="winner" className="relative short:max-w-[60%] short:shrink-0">
            <p className={celebrate ? "text-gold-light" : ""}>本场胜者</p>
            <div className="mt-1 short:mt-0 short:flex short:items-baseline short:gap-3">
              <p className="text-balance text-[1.75rem] font-bold leading-tight text-ivory wrap-anywhere short:text-2xl">
                {winners.length > 1
                  ? winners.map((w) => w.nickname).join("、")
                  : primaryWinner.nickname}
              </p>
              <p className="disp mt-1 text-5xl leading-none text-gold-light [text-shadow:var(--cut)] short:mt-0 short:text-4xl">
                {signed(primaryWinner.netProfit)}
              </p>
            </div>
          </div>

          <div className="relative mt-3 space-y-1 wrap-anywhere short:mt-0 short:text-right">
            <p className="*:inline-block">
              <span>最终筹码 {primaryWinner.finalChips} ·</span>{" "}
              <span>
                赢下 {primaryWinner.handsWon}/{primaryWinner.handsPlayed} 局
              </span>
            </p>
            {losers.length > 0 && (
              <p data-settlement-spotlight="loser">
                {multiOut ? (
                  <>
                    先后出局：
                    {/* The arrow stays with the name before it, so no line starts with one. */}
                    {outOrder.map((r, i) => (
                      <Fragment key={r.playerId}>
                        <span className="inline-block">
                          <span className="text-ivory">{r.nickname}</span>
                          {i < outOrder.length - 1 && " →"}
                        </span>{" "}
                      </Fragment>
                    ))}
                  </>
                ) : (
                  <>
                    {bustedRows.length > 0 ? "出局" : "垫底"}{" "}
                    <span className="text-ivory">{losers.map((l) => l.nickname).join("、")}</span>{" "}
                    <span className="text-loss">{signed(losers[0].netProfit)}</span>
                  </>
                )}
              </p>
            )}
          </div>
        </div>
      )}

      <table className="slabs text-left">
        <thead className="hidden sm:table-header-group">
          <tr className="[&>th:nth-child(n+3)]:text-right">
            <th>排名</th>
            <th>玩家</th>
            <th>胜场</th>
            <th>胜率</th>
            <th>总带入</th>
            <th>最终筹码</th>
            <th>净盈亏</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const isMe = row.playerId === myPlayerId;
            const winRow = isWinner(row);
            const loseRow = isLoser(row);
            const winRate =
              row.handsPlayed > 0 ? Math.round((row.handsWon / row.handsPlayed) * 100) : 0;
            return (
              <tr
                key={row.playerId}
                data-settlement-role={loseRow ? "loser" : winRow ? "winner" : "normal"}
                className={`sm:align-baseline ${winRow ? "is-top" : ""}`}
              >
                <td className={`disp ${winRow ? "text-gold-light" : "text-faint"}`}>{row.rank}</td>
                <td className="w-full max-w-0">
                  <div className="flex min-w-0 items-baseline gap-1.5 [&>.tag]:self-center">
                    {row.isBot && <Bot className="h-3.5 w-3.5 shrink-0 self-center text-faint" />}
                    <span className="min-w-0 truncate font-medium">{row.nickname}</span>
                    {isMe && <span className="tag">你</span>}
                    {winRow && (
                      <span title="胜者" className="tag tag-gold">
                        胜者
                      </span>
                    )}
                    {loseRow && (
                      <span
                        title={row.finalChips <= 0 ? "败者·出局" : "败者·垫底"}
                        className="tag"
                      >
                        {row.finalChips <= 0 ? "出局" : "垫底"}
                      </span>
                    )}
                  </div>
                  {/* Phones: the quieter numbers go under the name. */}
                  <div className="mt-0.5 text-xs text-muted *:inline-block sm:hidden">
                    <span>筹码 {row.finalChips} ·</span> <span>带入 {row.totalBuyIn} ·</span>{" "}
                    <span>
                      胜 {row.handsWon}/{row.handsPlayed}
                    </span>
                  </div>
                </td>
                <td className={QUIET_CELL}>
                  {row.handsWon}/{row.handsPlayed}
                </td>
                <td className={QUIET_CELL}>{winRate}%</td>
                <td className={QUIET_CELL}>{row.totalBuyIn}</td>
                <td className={QUIET_CELL}>{row.finalChips}</td>
                <td
                  className={`disp whitespace-nowrap text-right text-lg leading-5 max-sm:pl-0 ${
                    row.netProfit > 0
                      ? "text-win"
                      : row.netProfit < 0
                        ? "text-loss"
                        : "text-muted"
                  }`}
                >
                  {signed(row.netProfit)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {settlement.highlights && settlement.highlights.length > 0 && (
        <section data-settlement-highlights className="mt-6">
          <h3 className="disp text-lg">本场之最</h3>
          <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            {settlement.highlights.map((h) => {
              const title = HIGHLIGHT_TITLE[h.key];
              if (!title) return null;
              return (
                <div key={h.key} className="slab min-w-0">
                  <div className="text-xs text-muted">{title}</div>
                  <div className="mt-1 flex min-w-0 items-center gap-1.5">
                    <span className="min-w-0 truncate font-medium">{h.nickname}</span>
                    {h.playerId === myPlayerId && <span className="tag">你</span>}
                  </div>
                  {/* Wide screens: into the padding on its right, so that the longest one stays on one line. */}
                  <div className="mt-0.5 text-pretty text-xs leading-relaxed text-faint sm:-mr-2">
                    {h.detail}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </Dialog>
  );
}
