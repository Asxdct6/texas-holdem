import type { PlayerColor, PublicPlayerView } from "@holdem/shared";

export interface ColorStyle {
  label: string;
  /** Bright tone: avatar rings, swatches. */
  accent: string;
  /** The felt in this colour: centre, middle, edge of its radial gradient. Muted on purpose. */
  felt: [string, string, string];
}

/**
 * Personal colours. The classic green felt is "emerald"; the others are the same depth and much less
 * saturated, so a table that changes colour never shouts.
 */
export const COLOR_STYLES: Record<PlayerColor, ColorStyle> = {
  emerald: { label: "翡翠绿", accent: "#34d399", felt: ["#146c43", "#0d4b2f", "#072d1c"] },
  teal: { label: "青绿", accent: "#2dd4bf", felt: ["hsl(178 42% 24%)", "hsl(180 46% 16%)", "hsl(182 50% 9%)"] },
  sky: { label: "天蓝", accent: "#38bdf8", felt: ["hsl(199 42% 27%)", "hsl(201 46% 18%)", "hsl(204 50% 10%)"] },
  blue: { label: "湖蓝", accent: "#60a5fa", felt: ["hsl(218 36% 30%)", "hsl(220 40% 20%)", "hsl(222 44% 11%)"] },
  indigo: { label: "靛青", accent: "#818cf8", felt: ["hsl(236 26% 32%)", "hsl(237 28% 21%)", "hsl(240 32% 12%)"] },
  violet: { label: "紫罗兰", accent: "#a78bfa", felt: ["hsl(270 22% 31%)", "hsl(270 24% 20%)", "hsl(272 28% 11%)"] },
  rose: { label: "玫瑰", accent: "#fb7185", felt: ["hsl(338 24% 30%)", "hsl(338 26% 19%)", "hsl(340 30% 11%)"] },
  crimson: { label: "绯红", accent: "#f87171", felt: ["hsl(356 36% 29%)", "hsl(356 40% 19%)", "hsl(356 44% 10%)"] },
  amber: { label: "琥珀", accent: "#fbbf24", felt: ["hsl(34 34% 26%)", "hsl(32 38% 17%)", "hsl(30 42% 9%)"] },
  slate: { label: "石墨", accent: "#94a3b8", felt: ["hsl(215 12% 27%)", "hsl(215 14% 18%)", "hsl(217 18% 10%)"] },
};

export const DEFAULT_COLOR: PlayerColor = "emerald";

export function colorStyle(color: PlayerColor | undefined): ColorStyle {
  return COLOR_STYLES[color ?? DEFAULT_COLOR] ?? COLOR_STYLES[DEFAULT_COLOR];
}

/**
 * The felt follows whoever has the most money at the table (stack plus what they have in this
 * hand, so a bet does not flip it mid-hand). A tie goes to the lower seat. Players without a colour
 * of their own (guests, bots) count as the classic green.
 */
export function leaderColor(players: PublicPlayerView[]): PlayerColor {
  let best: PublicPlayerView | undefined;
  for (const p of players) {
    if (p.leaving) continue;
    const money = p.chips + p.totalBetInHand;
    const bestMoney = best ? best.chips + best.totalBetInHand : -1;
    if (money > bestMoney || (money === bestMoney && best && p.seatIndex < best.seatIndex)) best = p;
  }
  return best?.color ?? DEFAULT_COLOR;
}

/** "#rrggbb" with an alpha, for borders and glows. */
export function withAlpha(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
