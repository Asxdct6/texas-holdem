/** Chip colour by size relative to the big blind, like casino denominations. */
function chipColor(amount: number, bigBlind: number): string {
  const bb = amount / Math.max(1, bigBlind);
  if (bb < 2) return "#00E5FF";
  if (bb < 10) return "#1E62D0";
  if (bb < 40) return "#FF2A54";
  if (bb < 150) return "#818CF8";
  return "#0B1A36";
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
  const palette = ["#00E5FF", "#1E62D0", "#FF2A54", top];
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
        <span className="p3r-chamfer-sm border border-[#00E5FF]/65 bg-[#040812]/95 px-2 py-px font-mono text-[11px] sm:text-xs font-bold tabular-nums text-[#F8FAFC] shadow-[2px_2px_0_#00E5FF]">
          {amount}
        </span>
      )}
    </div>
  );
}
