import { useState, type CSSProperties } from "react";
import { Bot, Coffee, Crown, Eye, LogOut, Sparkles, Trophy, WifiOff, UserX } from "lucide-react";
import type { PublicPlayerView } from "@holdem/shared";
import { PlayingCard } from "./PlayingCard";
import { Enter } from "./fx/Enter";
import { RollingNumber } from "./fx/RollingNumber";
import { colorStyle } from "../theme";
import { serverNow } from "../net";

export interface SeatMotion {
  /** Cards mounting from now on may animate (false on the very first render of the table). */
  animate: boolean;
  /** Offset from this seat to the dealing point, in px. */
  dealFrom: { x: number; y: number } | null;
  /** Deal delay for this seat's first and second card. */
  dealDelays: [number, number];
  /** Delay before this seat's hand flips face up, if it is revealed in this update. */
  revealDelay: number;
  /** When the winning-hand highlight lands (showdown). */
  emphasisDelay: number;
  /** When this seat's stack starts counting to its new value. */
  chipsDelay: number;
}

interface SeatBadgeProps {
  player?: PublicPlayerView;
  seatIndex: number;
  isSelf: boolean;
  isDealer: boolean;
  isSB: boolean;
  isBB: boolean;
  isActive: boolean;
  isWinner: boolean;
  winAmount?: number;
  bigBlind?: number;
  /** The turn clock, on the seat whose turn it is. */
  countdown: TurnClock | null;
  canKick: boolean;
  fourColor: boolean;
  compact?: boolean;
  /** Part of the card keys so a fresh deal re-mounts (and re-animates) the cards. */
  handNumber: number;
  /** Own action sent but not yet confirmed by the server (shown optimistically). */
  pendingLabel?: string;
  motion: SeatMotion;
  /** Your own hand in words ("一对 K · 同花听牌"), shown on your nameplate. */
  handHint?: string;
  /** All-in runout: this hand's chance to win from here (percent). */
  equity?: number;
  /** When it may show (after the board cards it is about, ms). */
  equityDelay?: number;
  /** Tapping the nameplate (emotes: throw something at them, or pick one for yourself). */
  onSelect?: () => void;
  onKick?: (playerId: string) => void;
  /** An empty seat you may move to (between hands). */
  onSit?: () => void;
}

export function SeatBadge({
  player,
  seatIndex,
  isSelf,
  isDealer,
  isSB,
  isBB,
  isActive,
  isWinner,
  winAmount = 0,
  bigBlind = 10,
  countdown,
  canKick,
  fourColor,
  compact = false,
  handNumber,
  pendingLabel,
  motion,
  handHint,
  equity,
  equityDelay = 0,
  onSelect,
  onKick,
  onSit,
}: SeatBadgeProps) {
  if (!player) {
    const size = compact ? "w-20 sm:w-28 short:w-20 px-2 py-1.5" : "w-24 sm:w-34 short:w-24 px-3 py-2.5 short:py-1.5";
    const look = "p3r-chamfer-sm border border-dashed text-center text-xs sm:text-sm short:text-xs font-medium transition-colors";
    if (onSit) {
      return (
        <button
          type="button"
          onClick={onSit}
          title={`换到 ${seatIndex + 1} 号座位`}
          className={`${size} ${look} border-[#00E5FF]/45 bg-[#081428]/70 text-[#7FA1C3] hover:border-[#00E5FF] hover:bg-[#1E62D0]/25 hover:text-[#F8FAFC]`}
        >
          空位 {seatIndex + 1}
          <span className="block text-[10px] font-normal text-[#00E5FF]/85">点击换座</span>
        </button>
      );
    }
    return (
      <div className={`${size} ${look} border-[#7FA1C3]/25 bg-[#040812]/60 text-[#7FA1C3]/75`}>
        空位 {seatIndex + 1}
      </div>
    );
  }

  const isFolded = player.status === "folded" || player.status === "sitting_out";
  const best = isWinner ? player.bestCards : undefined;
  const wonBB = isWinner ? winAmount / Math.max(1, bigBlind) : 0;
  const winGlowClass = !isWinner
    ? ""
    : wonBB >= 25
      ? "winner-glow-big border-[#00E5FF] bg-[#0B1A36]/95"
      : wonBB >= 8
        ? "winner-glow border-[#00E5FF] bg-[#0B1A36]/90"
        : "winner-glow-soft border-[#00E5FF]/85 bg-[#0B1A36]/90";

  const dealStyle = (idx: number): CSSProperties | undefined =>
    motion.dealFrom
      ? ({
          "--fx": `${motion.dealFrom.x}px`,
          "--fy": `${motion.dealFrom.y}px`,
          animationDelay: `${motion.dealDelays[idx]}ms`,
        } as CSSProperties)
      : undefined;
  const dealFx = motion.animate && motion.dealFrom ? "fx-deal" : null;

  return (
    <div
      className={`relative flex flex-col items-center transition-[opacity,filter] duration-300 ${
        // Landscape phones: your cards sit beside your nameplate, saving the table's height.
        isSelf ? "short:flex-row short:gap-1.5" : ""
      } ${
        isFolded && !(player.showCards && player.holeCards?.length)
          ? "p3r-folded"
          : isFolded
            ? "opacity-90"
            : "opacity-100"
      }`}
    >
      {/* Hole cards */}
      {/* Fixed height (the tallest thing it can hold), so a seat never changes size when cards
          are dealt, folded or turned over: the table layout around it stays put. */}
      <div
        className={`mb-1 flex items-center justify-center gap-1 ${
          isSelf ? "h-26 sm:h-31 short:mb-0 short:h-17 tight:h-20" : "h-13 sm:h-20 short:-mb-2 short:h-13"
        }`}
      >
        {player.holeCards && player.holeCards.length > 0 ? (
          player.holeCards.map((c, idx) => (
            <Enter
              key={`${player.playerId}-${handNumber}-card-${idx}`}
              // Your own cards arrive with the deal; anyone else's are being turned over.
              fx={motion.animate ? (isSelf ? dealFx : "fx-flip") : null}
              style={
                isSelf
                  ? dealStyle(idx)
                  : { animationDelay: `${motion.revealDelay + idx * 90}ms` }
              }
            >
              <PlayingCard
                card={c}
                size={isSelf ? "lg" : "reveal"}
                highlight={Boolean(best?.includes(c))}
                dimmed={Boolean(best && !best.includes(c))}
                emphasisDelayMs={motion.emphasisDelay}
                fourColor={fourColor}
              />
            </Enter>
          ))
        ) : player.hasCards ? (
          [0, 1].map((idx) => (
            <Enter
              key={`${player.playerId}-${handNumber}-back-${idx}`}
              fx={dealFx}
              style={dealStyle(idx)}
            >
              <PlayingCard faceDown size="xs" />
            </Enter>
          ))
        ) : null}
      </div>

      {/* Player nameplate (asymmetric P3R layered polygon HUD) */}
      <div
        role={onSelect ? "button" : undefined}
        tabIndex={onSelect ? 0 : undefined}
        title={onSelect ? (isSelf ? "发表情" : `和 ${player.nickname} 互动`) : undefined}
        onClick={onSelect}
        onKeyDown={onSelect ? (e) => (e.key === "Enter" || e.key === " ") && onSelect() : undefined}
        style={
          isWinner
            ? {
                transitionDelay: `${motion.emphasisDelay}ms`,
                animationDelay: `${motion.emphasisDelay}ms`,
              }
            : undefined
        }
        className={`relative isolate ${
          compact && !isSelf
            ? "w-[108px] sm:w-36 short:w-24 px-2 sm:px-2.5 py-1.5 pt-2"
            : "w-30 sm:w-44 short:w-28 px-3 py-2 pt-2.5 short:px-2 short:py-1.5"
        } transition-[transform,filter] duration-200 ${onSelect ? "cursor-pointer" : ""}`}
      >
        {/* Red / Cobalt asymmetric offset polygon underlay */}
        <span
          aria-hidden
          className={`pointer-events-none absolute inset-0 -z-20 translate-x-[-4px] translate-y-[4px] transition-colors ${
            isActive
              ? countdown?.urgent
                ? "bg-[#FF2A54]"
                : "bg-[#C4001A]"
              : isWinner
                ? "bg-[#C4001A]"
                : isSelf
                  ? "bg-[#015FCC]"
                  : "bg-[#02060F]"
          }`}
          style={{
            clipPath: "polygon(0 6px, 100% 0, calc(100% - 10px) 100%, 4px 100%)",
          }}
        />
        {/* Main asymmetric glass polygon surface */}
        <span
          aria-hidden
          className={`p3r-glass pointer-events-none absolute inset-0 -z-10 border-t-2 border-l-2 transition-colors ${
            isActive
              ? countdown?.urgent
                ? "border-[#FF2A54] bg-[#2a0714]/92 active-turn-urgent"
                : "border-[#F8FAFC] bg-[#031F64]/95 active-turn-glow"
              : isWinner
                ? `border-[#00E5FF] bg-[#015FCC]/90 ${winGlowClass}`
                : isSelf
                  ? "border-[#00E5FF] bg-[#081538]/92"
                  : "border-[#7FA1C3]/65 bg-[#040812]/90"
          }`}
          style={{
            clipPath: "polygon(0 0, 100% 0, calc(100% - 10px) 100%, 0 100%)",
          }}
        />
        {/* 2px white/cyan right-edge tactical accent polyline */}
        <svg
          viewBox="0 0 100 60"
          preserveAspectRatio="none"
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10 h-full w-full"
        >
          <polyline
            points="0,59 90,59 99,1"
            fill="none"
            stroke={
              isActive
                ? countdown?.urgent
                  ? "#FF2A54"
                  : "#00E5FF"
                : isWinner
                  ? "#F8FAFC"
                  : isSelf
                    ? "#00E5FF"
                    : "#7FA1C3"
            }
            strokeWidth="2"
            opacity={isActive || isWinner || isSelf ? "0.95" : "0.45"}
          />
        </svg>
        {/* 5px crisp corner crosshair tick */}
        <span
          aria-hidden
          className={`pointer-events-none absolute -top-[2px] -left-[2px] h-1.5 w-1.5 ${
            isActive && countdown?.urgent ? "bg-[#FF2A54]" : "bg-[#F8FAFC]"
          }`}
        />
        {/* Top dynamic countdown energy bar */}
        {isActive && countdown && <CountdownBar key={countdown.deadline} clock={countdown} />}
        {isWinner && (
          <span
            style={{ animationDelay: `${motion.emphasisDelay}ms` }}
            className={`fx-fade-up p3r-skew absolute left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1 whitespace-nowrap border border-[#000000] bg-[#FFFFFF] font-black text-[#000000] shadow-[3px_3px_0_#C4001A] ${
              wonBB >= 25
                ? "-top-[19px] px-2.5 py-px text-xs sm:text-[13px]"
                : "-top-4 px-2 py-px text-[10px] sm:text-[11px]"
            }`}
          >
            <span className="p3r-unskew gap-1">
              <Trophy className={`text-[#C4001A] ${wonBB >= 25 ? "h-3.5 w-3.5" : "h-3 w-3"}`} />
              <span className="p3r-display tabular-nums">
                {wonBB >= 25 && winAmount > 0 ? `暴赢 +${winAmount}` : "WIN"}
              </span>
            </span>
          </span>
        )}
        {/* Avatar on the corner: sharp chamfered tactical frame */}
        {(player.avatar || player.color) && (
          <span
            aria-hidden
            className="p3r-chamfer-sm absolute -left-2 -top-2 z-10 flex h-6 w-6 items-center justify-center border bg-[#040812] text-[13px] font-bold leading-none text-[#F8FAFC] shadow-[2px_2px_0_#02060F]"
            style={{ borderColor: colorStyle(player.color).accent }}
          >
            {player.avatar ?? [...player.nickname][0]}
          </span>
        )}
        {!isWinner && isSelf && handHint && !player.handName && !isFolded && (
          <span
            key={handHint}
            className="fx-fade-up p3r-chamfer-sm absolute -top-4 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap border border-[#00E5FF]/80 bg-[#081428] px-2 py-px text-[10px] font-bold text-[#00E5FF] shadow-[2px_2px_0_#02060F] sm:text-[11px]"
          >
            {handHint}
          </span>
        )}
        {/* Fixed height: the dealer button (20px) is taller than the name, and it moves every hand. */}
        <div className="flex h-5 items-center justify-between gap-0.5 sm:gap-1">
          <div className="flex items-center gap-0.5 sm:gap-1 min-w-0">
            {player.isHost && (
              <Crown className="h-3 w-3 sm:h-3.5 sm:w-3.5 shrink-0 text-amber-400" />
            )}
            {player.llmProvider ? (
              <span
                title={`${player.nickname}（大模型 API 玩家）`}
                className="shrink-0"
              >
                <Sparkles
                  className={`h-3 w-3 sm:h-3.5 sm:w-3.5 ${
                    player.llmProvider === "claude"
                      ? "text-orange-400"
                      : player.llmProvider === "openai"
                        ? "text-emerald-400"
                        : "text-sky-400"
                  }`}
                />
              </span>
            ) : (
              player.isBot &&
              !player.nickname.startsWith("BOT-") && (
                <Bot className="h-3 w-3 sm:h-3.5 sm:w-3.5 shrink-0 text-cyan-400" />
              )
            )}
            <span className="truncate text-[11px] sm:text-sm short:text-xs font-bold tracking-tight sm:tracking-normal text-[#F8FAFC]">
              {player.nickname}
            </span>
            {player.guest && (
              <span
                title="用公共账号进来的，昵称是自己填的"
                className="shrink-0 rounded bg-slate-700/90 px-1 text-[9px] font-medium leading-4 text-slate-300"
              >
                游客
              </span>
            )}
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {/* Away / showing cards: icons, not word tags, so the name keeps its room. */}
            {player.away && (
              <span title="暂离中：自动过牌/弃牌，下局暂不发牌">
                <Coffee className="h-3.5 w-3.5 text-amber-300" />
              </span>
            )}
            {player.showCards && (
              <span title={isSelf && player.holeCards?.length ? "已亮牌 / 本局结束后亮牌" : "主动亮牌"}>
                <Eye className="h-3.5 w-3.5 text-sky-300" />
              </span>
            )}
            {player.leaving ? (
              <span title="已离开，本局结束后离座">
                <LogOut className="h-3.5 w-3.5 text-slate-400" />
              </span>
            ) : (
              !player.connected && (
                <span title="已断线，等待重连">
                  <WifiOff className="h-3.5 w-3.5 text-rose-400" />
                </span>
              )
            )}
            {isDealer && (
              <span
                title="庄家按钮 (Dealer)"
                className="p3r-skew inline-flex h-4 w-4 sm:h-5 sm:w-5 shrink-0 items-center justify-center border border-[#000000] bg-[#FFFFFF] shadow-[2px_2px_0_#C4001A]"
              >
                <span className="p3r-unskew p3r-display text-[10px] sm:text-[11px] font-black leading-none text-[#000000]">
                  D
                </span>
              </span>
            )}
            {isSB && (
              <span className="p3r-skew border border-[#3CE2FF] bg-[#015FCC] px-1 py-0.5 font-mono text-[9px] font-black leading-none text-[#FFFFFF]">
                <span className="p3r-unskew">SB</span>
              </span>
            )}
            {isBB && (
              <span className="p3r-skew border border-[#FFFFFF] bg-[#FFFFFF] px-1 py-0.5 font-mono text-[9px] font-black leading-none text-[#000000] shadow-[1px_1px_0_#C4001A]">
                <span className="p3r-unskew">BB</span>
              </span>
            )}
            {canKick && onKick && (
              <button
                type="button"
                title="移出房间"
                onClick={(e) => {
                  e.stopPropagation();
                  onKick(player.playerId);
                }}
                // Compact nameplates have no room for it in the row: it sits on the corner.
                className={
                  compact && !isSelf
                    ? "p3r-chamfer-sm absolute -right-2 -top-2 z-10 border border-[#FF2A54]/70 bg-[#040812] p-1 text-[#FF2A54] shadow-[2px_2px_0_#02060F] hover:bg-[#FF2A54] hover:text-[#F8FAFC]"
                    : "ml-0.5 p-0.5 text-[#7FA1C3] hover:bg-[#FF2A54]/20 hover:text-[#FF2A54]"
                }
              >
                <UserX className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="mt-1 flex items-center justify-between gap-1 border-t border-[#F8FAFC]/25 pt-1 text-xs sm:text-sm short:text-xs pr-1">
          <RollingNumber
            value={player.chips}
            delayMs={motion.chipsDelay}
            durationMs={isWinner ? 700 : 400}
            className="font-mono text-sm sm:text-base short:text-sm font-extrabold tabular-nums text-[#F8FAFC]"
          />
          {player.handName ? (
            <span className="truncate text-[10px] sm:text-xs short:text-[10px] font-bold text-[#00E5FF]">
              {player.handName}
            </span>
          ) : pendingLabel ? (
            <span className="truncate text-[10px] sm:text-xs short:text-[10px] font-semibold italic text-[#00E5FF] animate-pulse">
              {pendingLabel}…
            </span>
          ) : isActive && player.llmProvider ? (
            <span className="truncate text-[10px] sm:text-xs short:text-[10px] font-semibold italic text-[#00E5FF] animate-pulse">
              API 思考中…
            </span>
          ) : player.leaving ? (
            <span className="truncate text-[10px] sm:text-xs short:text-[10px] font-medium text-[#7FA1C3]">
              已离开
            </span>
          ) : player.away ? (
            <span className="truncate text-[10px] sm:text-xs short:text-[10px] font-medium text-amber-300">
              暂离中
            </span>
          ) : player.chips <= 0 && player.status === "sitting_out" ? (
            <span className="truncate text-[10px] sm:text-xs short:text-[10px] font-bold text-[#FF2A54]">
              已出局
            </span>
          ) : equity !== undefined ? (
            <span
              key={equity}
              title={`胜率 ${equity}%：全下后赢下底池的机会（按大家都看得到的牌算）`}
              style={{ "--delay": `${equityDelay}ms` } as CSSProperties}
              className={`fx-fade-up shrink-0 whitespace-nowrap border px-1 text-[10px] sm:text-xs short:text-[10px] font-extrabold tabular-nums ${
                equity >= 50
                  ? "border-[#00E5FF]/60 bg-[#00E5FF]/15 text-[#00E5FF]"
                  : equity >= 20
                    ? "border-[#7FA1C3]/50 bg-[#040812]/70 text-[#F8FAFC]"
                    : "border-[#FF2A54]/60 bg-[#FF2A54]/15 text-[#FF2A54]"
              }`}
            >
              {/* Small nameplates: just the number. */}
              {compact && !isSelf ? "" : "胜率 "}
              {equity}%
            </span>
          ) : player.lastAction ? (
            <span className="truncate text-[10px] sm:text-xs short:text-[10px] font-medium text-[#7FA1C3]">
              {player.lastAction}
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export interface TurnClock {
  /** When the turn runs out, on the server's clock. */
  deadline: number;
  /** The whole turn's length. */
  totalMs: number;
  /** The last quarter: the bar turns red. */
  urgent: boolean;
}

/**
 * The turn clock's bar. The browser runs it from where the turn is now down to empty in a single
 * animation of its transform: nothing is re-rendered or laid out again frame by frame (its width
 * used to be set 5 times a second and animated, a layout of the page on every frame). A new turn
 * (deadline) mounts a new bar.
 */
function CountdownBar({ clock }: { clock: TurnClock }) {
  // How much of the turn had gone by when it mounted; later renders keep the same style, so the
  // animation runs on undisturbed.
  const [elapsedMs] = useState(() =>
    Math.round(Math.min(clock.totalMs, Math.max(0, clock.totalMs - (clock.deadline - serverNow())))),
  );
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 h-[3px] overflow-hidden bg-[#040812]">
      <div
        className={`h-full w-full origin-left ${clock.urgent ? "bg-[#FF2A54]" : "bg-[#00E5FF]"}`}
        style={{ animation: `turn-clock ${clock.totalMs}ms linear -${elapsedMs}ms forwards` }}
      />
    </div>
  );
}
