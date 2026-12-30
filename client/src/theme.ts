import type { PlayerColor, PublicPlayerView } from "@holdem/shared";

export interface ColorStyle {
  label: string;
  /** The colour itself: avatar discs, swatches, speech bubbles. */
  accent: string;
  /** The felt in this colour: centre, middle, edge of its radial gradient. */
  felt: [string, string, string];
}

/**
 * Personal colours. The classic green felt is "emerald"; the others have its lightness and about its
 * strength of colour (measured in OKLCH), so a table that changes colour is neither louder nor muddier.
 */
export const COLOR_STYLES: Record<PlayerColor, ColorStyle> = {
  emerald: { label: "翡翠绿", accent: "#4fb286", felt: ["#1a6848", "#104a32", "#082b1d"] },
  teal: { label: "青绿", accent: "#4cb3a9", felt: ["#196462", "#0c4846", "#062a29"] },
  sky: { label: "天蓝", accent: "#5fadd4", felt: ["#245f7b", "#164459", "#0a2735"] },
  blue: { label: "湖蓝", accent: "#6f9bd9", felt: ["#3a5889", "#273e64", "#15243c"] },
  indigo: { label: "靛青", accent: "#8b91d9", felt: ["#4f4e84", "#373660", "#1e1e39"] },
  violet: { label: "紫罗兰", accent: "#a892d8", felt: ["#644779", "#473157", "#291a33"] },
  rose: { label: "玫瑰", accent: "#d98197", felt: ["#7b3f55", "#592b3c", "#341721"] },
  crimson: { label: "绯红", accent: "#d26a63", felt: ["#803a37", "#5c2624", "#351312"] },
  amber: { label: "琥珀", accent: "#d9a94f", felt: ["#714d22", "#513514", "#2f1d08"] },
  slate: { label: "石墨", accent: "#99a4b4", felt: ["#4b535c", "#343a41", "#1c2024"] },
};

export const DEFAULT_COLOR: PlayerColor = "emerald";

/** The avatar disc of someone who chose no colour. */
export const NO_COLOR = "#5f6b66";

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
