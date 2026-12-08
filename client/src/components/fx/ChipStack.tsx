/** Chip colour by size relative to the big blind, like casino denominations. */
function chipColor(amount: number, bigBlind: number): string {
  const bb = amount / Math.max(1, bigBlind);
  if (bb < 2) return "var(--color-sky-500)"; // blue
  if (bb < 10) return "var(--color-emerald-600)"; // green
  if (bb < 40) return "var(--color-rose-600)"; // red
  if (bb < 150) return "var(--color-violet-600)"; // purple
  return "var(--color-slate-800)"; // black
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
  const top = chipColor(amount, bigBlind);
  const palette = ["var(--color-amber-500)", "var(--color-sky-500)", "var(--color-emerald-600)", top];
  return (
    <div className="flex items-center gap-1 whitespace-nowrap">
      <span className="relative inline-block" style={{ width: 16, height: 16 + (n - 1) * 3 }}>
        {Array.from({ length: n }, (_, i) => (
          <span
            key={i}
            className="poker-chip absolute left-0"
            style={{
              bottom: i * 3,
              ["--chip" as string]: i === n - 1 ? top : palette[i % palette.length],
            }}
          />
        ))}
      </span>
      {showAmount && (
        <span className="rounded-sm bg-nb-ink px-1.5 py-px font-mono text-[11px] sm:text-xs font-bold text-amber-200">
          {amount}
        </span>
      )}
    </div>
  );
}
