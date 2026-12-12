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
  emerald: { label: "电光青", accent: "#00E5FF", felt: ["#0B1E3D", "#081428", "#040812"] },
  teal: { label: "深海青", accent: "#22D3EE", felt: ["#0B1E3D", "#081428", "#040812"] },
  sky: { label: "苍穹蓝", accent: "#38BDF8", felt: ["#0B1E3D", "#081428", "#040812"] },
  blue: { label: "钴蓝", accent: "#1E62D0", felt: ["#0D2247", "#081428", "#040812"] },
  indigo: { label: "夜靛", accent: "#6366F1", felt: ["#0F1E46", "#081428", "#040812"] },
  violet: { label: "暗紫", accent: "#A78BFA", felt: ["#141B42", "#081428", "#040812"] },
  rose: { label: "霓虹粉", accent: "#FB7185", felt: ["#191638", "#081428", "#040812"] },
  crimson: { label: "绯红", accent: "#FF2A54", felt: ["#1E1232", "#081428", "#040812"] },
  amber: { label: "金珀", accent: "#FBBF24", felt: ["#131C3A", "#081428", "#040812"] },
  slate: { label: "钛银", accent: "#7FA1C3", felt: ["#0C1830", "#081428", "#040812"] },
};

export const DEFAULT_COLOR: PlayerColor = "sky";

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
