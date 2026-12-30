import { useState, type CSSProperties } from "react";
import { Bot, Coffee, Crown, Eye, LogOut, Sparkles, Trophy, WifiOff, UserX } from "lucide-react";
import type { PlayerColor, PublicPlayerView } from "@holdem/shared";
import { PlayingCard } from "./PlayingCard";
import { Enter } from "./fx/Enter";
import { RollingNumber } from "./fx/RollingNumber";
import { NO_COLOR, colorStyle } from "../theme";
import { Emoji } from "./Emoji";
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
  /** When the pot reaches this seat, if it won: its stack starts counting to the new value. */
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
  /** Your own hand is named beside the table: no need for it on the plate, too. */
  hintBeside?: boolean;
  /** No room for your own cards to be bigger than the others'. */
  low?: boolean;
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
  hintBeside = false,
  low = false,
}: SeatBadgeProps) {
  if (!player) {
    const size = compact ? "w-20 sm:w-28 short:w-20 px-2 py-1.5" : "w-24 sm:w-34 short:w-24 px-3 py-2.5 short:py-1.5";
    const look = "rounded-xl bg-black/16 text-center text-xs font-medium transition-colors sm:text-sm short:text-xs";
    if (onSit) {
      return (
        <button
          type="button"
          onClick={onSit}
          title={`换到 ${seatIndex + 1} 号座位`}
          className={`${size} ${look} text-ivory/80 hover:bg-black/30 hover:text-ivory`}
        >
          空位 {seatIndex + 1}
          <span className="block text-[10px] font-normal text-gold-light">点击换座</span>
        </button>
      );
    }
    return <div className={`${size} ${look} text-ivory/45`}>空位 {seatIndex + 1}</div>;
  }

  const isFolded = player.status === "folded" || player.status === "sitting_out";
  /** Out of this hand: what is on the seat fades, the nameplate itself stays solid. */
  const dimmed = isFolded && !(player.showCards && player.holeCards?.length);
  /** On a gold or red plate everything is white. */
  const lit = isActive || isWinner;
  const tone = (cls: string) => (lit ? "text-white" : cls);
  const best = isWinner ? player.bestCards : undefined;
  const wonBB = isWinner ? winAmount / Math.max(1, bigBlind) : 0;

  const dealStyle = (idx: number): CSSProperties | undefined =>
    motion.dealFrom
      ? ({
          "--fx": `${motion.dealFrom.x}px`,
          "--fy": `${motion.dealFrom.y}px`,
          animationDelay: `${motion.dealDelays[idx]}ms`,
        } as CSSProperties)
      : undefined;
  const dealFx = motion.animate && motion.dealFrom ? "fx-deal" : null;
  const hasAvatar = Boolean(player.avatar || player.color);
  /** Labels on the plate's top edge: centred, but clear of the avatar on a phone's narrow plate. */
  const edgeLabelCls = `fx-fade-up absolute z-10 whitespace-nowrap ${
    hasAvatar ? "left-5 sm:left-1/2 sm:-translate-x-1/2" : "left-1/2 -translate-x-1/2"
  }`;

  return (
    <div
      className={`relative flex flex-col items-center ${
        // Landscape phones: your cards sit beside your nameplate, saving the table's height.
        isSelf ? "short:flex-row short:gap-1.5" : ""
      }`}
    >
      {/* Hole cards */}
      {/* Fixed height (the tallest thing it can hold), so a seat never changes size when cards
          are dealt, folded or turned over: the table layout around it stays put. */}
      <div
        className={`seat-cards mb-1 flex items-center justify-center ${
          !isSelf && player.holeCards?.length ? "fan-open" : "fan"
        } ${
          isSelf && !low ? "h-26 sm:h-31 short:mb-0 short:h-17 tight:h-20" : "h-13 sm:h-20 short:-mb-2 short:h-13"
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
                size={isSelf && !low ? "lg" : "reveal"}
                highlight={Boolean(best?.includes(c))}
                dimmed={dimmed || Boolean(best && !best.includes(c))}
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

      {/* Player nameplate */}
      <div
        data-pop={onSelect ? "emotes" : undefined}
        role={onSelect ? "button" : undefined}
        tabIndex={onSelect ? 0 : undefined}
        title={onSelect ? (isSelf ? "发表情" : `和 ${player.nickname} 互动`) : undefined}
        onClick={onSelect}
        onKeyDown={onSelect ? (e) => (e.key === "Enter" || e.key === " ") && onSelect() : undefined}
        style={isWinner ? { transitionDelay: `${motion.emphasisDelay}ms` } : undefined}
        className={`seat relative ${
          compact && !isSelf ? "is-compact w-[min(6.75rem,28vw)] sm:w-40 short:w-26" : "w-30 sm:w-48 short:w-28"
        } ${onSelect ? "cursor-pointer" : ""} ${
          isActive ? `is-active ${countdown?.urgent ? "is-urgent" : ""}` : isWinner ? "is-won" : dimmed ? "is-out" : ""
        }`}
      >
        {isActive && countdown && <CountdownBar key={countdown.deadline} clock={countdown} />}
        {isWinner && (
          <span
            // Not before the pot gets here: the chips would land on the number.
            style={{ animationDelay: `${motion.chipsDelay}ms` }}
            className={`${edgeLabelCls} seat-won disp inline-flex items-center gap-1 tabular-nums`}
          >
            <Trophy className="h-[0.8em] w-[0.8em]" strokeWidth={2.6} />
            {/* A phone's narrow plate has no room for the word next to the host's kick button. */}
            {wonBB >= 25 && <span className={isSelf ? "" : "hidden sm:inline short:hidden"}>暴赢</span>}
            {winAmount > 0 ? `+${winAmount}` : "获胜"}
          </span>
        )}
        {/* Landscape phones: the hand hint needs that corner, and you know who you are. */}
        <SeatFace
          name={player.nickname}
          avatar={player.avatar}
          color={player.color}
          className={isSelf ? "short:hidden" : ""}
        />
        {!isWinner && isSelf && handHint && !player.handName && !isFolded && (
          <span
            key={handHint}
            // Computers show it in the column beside the table.
            className={`${edgeLabelCls} -top-3.5 rounded-lg bg-well px-2.5 py-0.5 text-[11px] font-medium leading-4 text-gold-light sm:text-xs sm:leading-4 ${
              hintBeside ? "hidden" : ""
            }`}
          >
            {handHint}
          </span>
        )}
        {canKick && onKick && (
          <button
            type="button"
            title="移出房间"
            aria-label={`把 ${player.nickname} 移出房间`}
            onClick={(e) => {
              e.stopPropagation();
              onKick(player.playerId);
            }}
            // On the corner, so the row under it never shifts.
            className="absolute -right-3 -top-3.5 z-10 rounded-full bg-hover p-1.5 text-ivory shadow-[0_3px_0_#1c2523] transition-colors hover:bg-danger"
          >
            <UserX className="h-3.5 w-3.5" />
          </button>
        )}
        {/* Fixed height: the dealer button (20px) is taller than the name, and it moves every hand. */}
        <div className="seat-top flex h-5 items-center justify-between gap-1 transition-opacity duration-300">
          <div className="flex min-w-0 items-center gap-1">
            {player.isHost && (
              <span title="房主" className="shrink-0">
                <Crown className={`h-3 w-3 sm:h-3.5 sm:w-3.5 ${tone("text-gold-light")}`} />
              </span>
            )}
            {player.llmProvider ? (
              <span title={`${player.nickname}（大模型 API 玩家）`} className="shrink-0">
                <Sparkles
                  className={`h-3 w-3 sm:h-3.5 sm:w-3.5 ${tone(
                    player.llmProvider === "claude"
                      ? "text-[#d98a5f]"
                      : player.llmProvider === "openai"
                        ? "text-[#6fb99a]"
                        : "text-[#7fa6dc]",
                  )}`}
                />
              </span>
            ) : (
              player.isBot &&
              !player.nickname.startsWith("BOT-") && (
                <Bot className={`h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5 ${tone("text-muted")}`} />
              )
            )}
            <span className="seat-name truncate text-xs font-medium sm:text-sm short:text-xs">
              {player.nickname}
            </span>
            {player.guest && (
              <span
                title="用公共账号进来的，昵称是自己填的"
                className="shrink-0 rounded bg-white/12 px-1 text-[9px] font-medium leading-4 text-ivory/80"
              >
                游客
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {/* Away / showing cards: icons, not word tags, so the name keeps its room. */}
            {player.away && (
              <span title="暂离中：自动过牌/弃牌，下局不参加">
                <Coffee className={`h-3.5 w-3.5 ${tone("text-warn")}`} />
              </span>
            )}
            {player.showCards && (
              <span title={isSelf && player.holeCards?.length ? "已亮牌 / 本局结束后亮牌" : "主动亮牌"}>
                <Eye className={`h-3.5 w-3.5 ${tone("text-gold-light")}`} />
              </span>
            )}
            {player.leaving ? (
              <span title="已离开，本局结束后离座">
                <LogOut className={`h-3.5 w-3.5 ${tone("text-muted")}`} />
              </span>
            ) : (
              !player.connected && (
                <span title="已断线，等待重连">
                  <WifiOff className={`h-3.5 w-3.5 ${tone("text-loss")}`} />
                </span>
              )
            )}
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
          </div>
        </div>

        <div className="seat-well relative mt-0.5 flex h-5 items-center justify-between gap-1.5 transition-opacity duration-300 sm:h-7 short:h-5">
          <RollingNumber
            value={player.chips}
            delayMs={motion.chipsDelay}
            durationMs={isWinner ? 700 : 400}
            className={`seat-stack disp tabular-nums ${player.chips >= 10_000 ? "!text-base sm:!text-lg short:!text-base" : ""}`}
          />
          {player.handName ? (
            <span className={`seat-status font-semibold ${isWinner ? "" : "text-ivory"}`}>{player.handName}</span>
          ) : pendingLabel ? (
            <span className={`seat-status animate-pulse ${tone("text-gold-light")}`}>{pendingLabel}…</span>
          ) : isActive && player.llmProvider ? (
            <span className="seat-status animate-pulse">思考中…</span>
          ) : player.leaving ? (
            <span className="seat-status">已离开</span>
          ) : player.away ? (
            <span className={`seat-status ${tone("text-warn")}`}>暂离中</span>
          ) : player.chips <= 0 && player.status === "sitting_out" ? (
            <span className="seat-status text-loss">已出局</span>
          ) : equity !== undefined ? (
            <span
              key={equity}
              title={`胜率 ${equity}%：全下后赢下底池的机会（按大家都看得到的牌算）`}
              style={{ "--delay": `${equityDelay}ms` } as CSSProperties}
              className={`fx-fade-up shrink-0 whitespace-nowrap rounded-md px-1.5 text-[11px] font-semibold tabular-nums sm:text-xs short:text-[11px] ${
                equity >= 50 ? "bg-[#21432f] text-win" : equity >= 20 ? "bg-hover text-ivory" : "bg-[#54271f] text-loss"
              }`}
            >
              {/* Small nameplates: just the number. */}
              {compact && !isSelf ? "" : "胜率 "}
              {equity}%
            </span>
          ) : player.lastAction ? (
            <span
              className={`seat-status ${player.lastAction.includes("All-in") ? `font-semibold ${tone("text-loss")}` : ""}`}
            >
              {
                // "加注至 120" may only break before 至, so on a narrow plate it reads 加注.
                player.lastAction.replace("加注至 ", "加注\u200b至\u00a0")
              }
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/**
 * The disc on a nameplate. Computers: before the name. Phones: on the plate's corner, so no room is
 * taken from the name, and only for who chose an avatar or a colour.
 */
export function SeatFace({
  name,
  avatar,
  color,
  className = "",
}: {
  name: string;
  avatar?: string;
  color?: PlayerColor;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={`seat-face ${avatar || color ? "" : "max-sm:hidden short:hidden"} ${
        color && !avatar ? "text-ink" : ""
      } ${className}`}
      style={{ "--own": color ? colorStyle(color).accent : NO_COLOR } as CSSProperties}
    >
      {avatar ? (
        <Emoji>{avatar}</Emoji>
      ) : (
        // "BOT-猫入" and "AI-Claude" would all be a B or an A.
        [...name.replace(/^(BOT|AI)-(?=.)/, "")][0]
      )}
    </span>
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
    <div className="seat-clock">
      <div style={{ animation: `turn-clock ${clock.totalMs}ms linear -${elapsedMs}ms forwards` }} />
    </div>
  );
}
