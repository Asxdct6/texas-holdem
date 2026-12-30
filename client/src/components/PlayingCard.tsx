import type { Card } from "@holdem/shared";

/** Four colours: a glance tells the suits apart (diamonds are not hearts, clubs are not spades). */
const FOUR_COLOR: Record<string, string> = {
  s: "#23262c",
  h: "#c5302f",
  d: "#cd7c10",
  c: "#2a72b5",
};

const TWO_COLOR: Record<string, string> = {
  s: "#23262c",
  h: "#c5302f",
  d: "#c5302f",
  c: "#23262c",
};

interface PlayingCardProps {
  card?: Card;
  faceDown?: boolean;
  size?: "xs" | "reveal" | "sm" | "md" | "lg";
  /** Part of the winning five: raised, on a gold edge. */
  highlight?: boolean;
  /** Not part of the winning five: pushed back. */
  dimmed?: boolean;
  /** Delay before highlight/dim take effect (so they land on cue at showdown). */
  emphasisDelayMs?: number;
  fourColor?: boolean;
}

/** Box, corners and rank size; the suit scales with the rank. */
const SIZE_CLASSES: Record<NonNullable<PlayingCardProps["size"]>, string> = {
  xs: "w-9 h-13 sm:w-11 sm:h-15 short:w-7 short:h-10 rounded-[5px] text-[19px] sm:text-[23px] short:text-[15px]",
  /** Opponent's hand turned face up: stays compact on phones. */
  reveal:
    "w-9 h-13 sm:w-14 sm:h-20 short:w-9 short:h-13 rounded-[5px] sm:rounded-lg short:rounded-[5px] text-[19px] sm:text-[29px] short:text-[19px]",
  sm: "w-12 h-17 sm:w-14 sm:h-20 short:w-12 short:h-17 rounded-md sm:rounded-lg short:rounded-md text-[25px] sm:text-[29px] short:text-[25px]",
  md: "w-15 h-22 sm:w-20 sm:h-28 short:w-12 short:h-17 rounded-lg short:rounded-md text-[31px] sm:text-[41px] short:text-[25px]",
  lg: "w-18 h-26 sm:w-22 sm:h-31 short:w-12 short:h-17 tight:w-14 tight:h-20 rounded-lg short:rounded-md text-[37px] sm:text-[45px] short:text-[25px] tight:text-[29px]",
};

const SUIT_PATHS: Record<string, string> = {
  s: "M32 6C21 18 10 27 10 38c0 7.5 5.8 13 12.8 13 3.8 0 6.8-1.8 8.4-4.4-.5 5.5-2.6 9.5-7.2 11.4h16c-4.6-1.9-6.7-5.9-7.2-11.4 1.6 2.6 4.6 4.4 8.4 4.4C48.2 51 54 45.5 54 38 54 27 43 18 32 6z",
  h: "M32 55C32 55 9 40 9 23c0-8.3 6.5-14 13.8-14 4.4 0 8 2.3 9.2 5.8C33.2 11.3 36.8 9 41.2 9 48.5 9 55 14.7 55 23c0 17-23 32-23 32z",
  d: "M32 5c5.5 10 13 19.3 21 27-8 7.7-15.5 17-21 27-5.5-10-13-19.3-21-27 8-7.7 15.5-17 21-27z",
  c: "M20.5 19a11.5 11.5 0 1 1 23 0a11.5 11.5 0 1 1-23 0zM8 36a11.5 11.5 0 1 1 23 0a11.5 11.5 0 1 1-23 0zM33 36a11.5 11.5 0 1 1 23 0a11.5 11.5 0 1 1-23 0zM28 27h8l4.5 31h-17z",
};

export function SuitIcon({ suit, className }: { suit: string; className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden className={className} fill="currentColor">
      <path d={SUIT_PATHS[suit] ?? SUIT_PATHS.s} />
    </svg>
  );
}

/** A card inside a line of text (the log). */
function InlineCard({ card, fourColor }: { card: Card; fourColor: boolean }) {
  return (
    <span
      className="mr-1 inline-flex items-center gap-px rounded-[3px] bg-[#f6f3ea] px-1 text-[0.92em] font-semibold leading-[1.4]"
      style={{ color: (fourColor ? FOUR_COLOR : TWO_COLOR)[card[1]] }}
    >
      {card[0] === "T" ? "10" : card[0]}
      <SuitIcon suit={card[1]} className="h-[0.85em] w-[0.85em]" />
    </span>
  );
}

/**
 * A line of the server's log, or of a replay, as shown: cards as little cards instead of "Ks 9d",
 * no dashes around it, and no 发牌, which players are not to read.
 */
export function LogText({ text, fourColor }: { text: string; fourColor: boolean }) {
  const line = text
    .replace(/^--- (.*) ---$/, "$1")
    .replace("局发牌", "局开始")
    .replace("下局暂不发牌", "下局不参加")
    .replace("下局恢复发牌", "下局参加")
    .replace(/展示了手牌（(.*)）$/, "展示了手牌：$1");
  // Cards only come after these words: a name may look like one.
  const from = line.search(/[翻转河]牌圈：|展示了手牌：/);
  if (from < 0) return <>{line}</>;
  return (
    <>
      {line.slice(0, from)}
      {/* Every odd part is a card. */}
      {line
        .slice(from)
        .split(/([2-9TJQKA][shdc])\b/)
        .map((part, i) =>
          i % 2 ? <InlineCard key={i} card={part as Card} fourColor={fourColor} /> : part.trim(),
        )}
    </>
  );
}

export function PlayingCard({
  card,
  faceDown = false,
  size = "md",
  highlight = false,
  dimmed = false,
  emphasisDelayMs = 0,
  fourColor = true,
}: PlayingCardProps) {
  const sizeCls = SIZE_CLASSES[size];

  if (faceDown || !card) {
    return (
      <div className={`${sizeCls} select-none bg-[#ddd7c8] p-[2px] shadow-card sm:p-[3px]`}>
        <div className="card-back h-full w-full rounded-[3px]" />
      </div>
    );
  }

  const rank = card[0] === "T" ? "10" : card[0];
  const suit = card[1];

  return (
    <div
      style={{
        color: (fourColor ? FOUR_COLOR : TWO_COLOR)[suit],
        transitionDelay: `${emphasisDelayMs}ms`,
      }}
      className={`pcard ${sizeCls} relative select-none overflow-hidden bg-[#f6f3ea] leading-none transition-[translate,box-shadow] duration-300 ${
        highlight ? "is-win" : ""
      }`}
    >
      <span className={`absolute left-[9%] top-[7%] text-[1.1em] leading-[0.95] ${rank === "10" ? "tracking-[-0.06em]" : ""}`}>
        {rank}
      </span>
      <SuitIcon
        suit={suit}
        className={`absolute bottom-[6%] right-[7%] h-[1.15em] w-[1.15em] ${
          // Landscape phones: the nameplate covers the lower edge of an opponent's cards.
          size === "reveal" ? "short:bottom-[22%]" : ""
        }`}
      />
      {/* Pushed back by a shade over it, not by fading: the felt never shows through a card. */}
      <span
        aria-hidden
        style={{ transitionDelay: `${emphasisDelayMs}ms` }}
        className={`absolute inset-0 bg-ink transition-opacity duration-300 ${dimmed ? "opacity-50" : "opacity-0"}`}
      />
    </div>
  );
}
