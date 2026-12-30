import type { CSSProperties } from "react";

interface ChipTone {
  /** Body. */
  chip: string;
  /** Edge spots, where the usual ivory would not show on the body. */
  spot?: string;
}

const WHITE: ChipTone = { chip: "#e4dece", spot: "#3f6fa6" };
const RED: ChipTone = { chip: "#a8362f" };
const BLUE: ChipTone = { chip: "#2f5f9b" };
const BLACK: ChipTone = { chip: "#26292c" };
const PURPLE: ChipTone = { chip: "#6b4a94" };

/** Chip colour by size relative to the big blind, like casino denominations. */
function chipTone(amount: number, bigBlind: number): ChipTone {
  const bb = amount / Math.max(1, bigBlind);
  if (bb < 2) return WHITE;
  if (bb < 10) return RED;
  if (bb < 40) return BLUE;
  if (bb < 150) return BLACK;
  return PURPLE;
}

function chipCount(amount: number, bigBlind: number): number {
  const bb = amount / Math.max(1, bigBlind);
  return bb < 2 ? 1 : bb < 10 ? 2 : bb < 40 ? 3 : 4;
}

/** A small stack of chips with the amount next to it. */
export function ChipStack({
  amount,
  bigBlind,
  showAmount = true,
}: {
  amount: number;
  bigBlind: number;
  showAmount?: boolean;
}) {
  const n = chipCount(amount, bigBlind);
  const top = chipTone(amount, bigBlind);
  const below = [WHITE, RED, BLUE];
  return (
    <div className="flex items-center gap-1.5 whitespace-nowrap">
      <span className="relative inline-block" style={{ width: 16, height: 16 + (n - 1) * 3 }}>
        {Array.from({ length: n }, (_, i) => {
          const tone = i === n - 1 ? top : below[i % below.length];
          return (
            <span
              key={i}
              className="poker-chip absolute left-0"
              style={{ bottom: i * 3, "--chip": tone.chip, "--spot": tone.spot } as CSSProperties}
            />
          );
        })}
      </span>
      {showAmount && <span className="bet-amount disp tabular-nums">{amount}</span>}
    </div>
  );
}
