import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { RoomStateView } from "@holdem/shared";
import { ChipStack } from "./ChipStack";
import { Enter } from "./Enter";
import { FX, prefersReducedMotion, type Transition } from "./timeline";

export interface Point {
  x: number;
  y: number;
}

export interface SeatGeometry {
  /** Centre of the whole seat block (cards + nameplate), relative to the table container. */
  center: Point;
  width: number;
  height: number;
  /** Where this seat's bet sits: just outside the seat block, towards the middle. */
  bet: Point;
}

export interface TableGeometry {
  width: number;
  height: number;
  seats: Record<number, SeatGeometry>;
  /** Centre of the pot display. */
  pot: Point;
  /** Where cards are dealt from / mucked to. */
  deck: Point;
}

type Flight = {
  id: number;
  kind: "chips" | "muck";
  from: Point;
  to: Point;
  delay: number;
  duration: number;
  amount?: number;
  showAmount?: boolean;
  endOpacity: number;
  endScale: number;
};

type Bubble = { id: number; playerId: string; text: string; tone: string };
type Float = {
  id: number;
  playerId: string;
  text: string;
  delay: number;
  isSelf: boolean;
  scale: number;
};
type WinnerBurst = {
  id: number;
  playerId: string;
  delay: number;
  isSelf: boolean;
  scale: number;
};

/** 0..1 continuous effect scale based on BB won (~1 BB -> ~0.1, ~15 BB -> ~0.55, 100+ BB -> 1). */
function computeWinScale(amount: number, bigBlind: number): number {
  const bb = Math.max(1, bigBlind);
  const wonBB = Math.max(0, amount) / bb;
  return Math.min(1, Math.max(0, Math.log10(1 + wonBB / 2) / Math.log10(51)));
}

const SPARKLE_COLORS = [
  "bg-amber-300",
  "bg-yellow-200",
  "bg-emerald-300",
  "bg-amber-400",
  "bg-white",
];

let nextId = 1;

export function logSeq(id: string): number {
  const n = Number(id.split("-").pop());
  return Number.isFinite(n) ? n : 0;
}

function bubbleTone(text: string): string {
  if (text.startsWith("All-in")) return "border-rose-400/70 bg-rose-600 text-white";
  if (text.startsWith("弃牌")) return "border-slate-500/70 bg-slate-700 text-slate-100";
  if (text.startsWith("过牌")) return "border-sky-300/70 bg-sky-600 text-white";
  if (text.startsWith("跟注")) return "border-emerald-300/70 bg-emerald-600 text-white";
  return "border-amber-200/80 bg-amber-500 text-slate-950"; // bet / raise
}

/** Turns a log line like "老王 跟注 All-in (900)" into the bubble text for 老王. */
export function parseActionLog(
  text: string,
  players: RoomStateView["players"],
): { playerId: string; label: string } | null {
  const owner = players
    .filter((p) => text.startsWith(`${p.nickname} `))
    .sort((a, b) => b.nickname.length - a.nickname.length)[0];
  if (!owner) return null;
  let label = text.slice(owner.nickname.length + 1).trim();
  label = label
    .replace(/^跟注 All-in \((\d+)\)$/, "All-in $1")
    .replace(/^All-in 至 (\d+)$/, "All-in $1");
  return { playerId: owner.playerId, label };
}

/**
 * Motion layer over the table: bets in front of players, chips swept into the pot and paid to
 * the winners, folded cards going to the muck, and a short bubble for every action.
 * Driven by the difference between two consecutive states; never delays the state itself.
 */
export function TableFx({
  state,
  transition,
  geom,
  animate,
}: {
  state: RoomStateView;
  transition: Transition | null;
  geom: TableGeometry | null;
  animate: boolean;
}) {
  const [flights, setFlights] = useState<Flight[]>([]);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [floats, setFloats] = useState<Float[]>([]);
  const [bursts, setBursts] = useState<WinnerBurst[]>([]);
  const timers = useRef<number[]>([]);

  useEffect(
    () => () => {
      timers.current.forEach((t) => window.clearTimeout(t));
    },
    [],
  );

  const later = (ms: number, fn: () => void) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  // Spawn effects in a layout effect: they render in the same frame as the new state, so a
  // bet never blinks out before the chip that replaces it is on screen.
  useLayoutEffect(() => {
    if (!transition || !geom || !animate || prefersReducedMotion() || document.hidden) return;
    const { prev, cur } = transition;
    const seatOf = (seat: number) => geom.seats[seat];
    const newFlights: Flight[] = [];

    if (transition.collect) {
      for (const p of prev.players) {
        const g = seatOf(p.seatIndex);
        if (p.currentBet <= 0 || !g) continue;
        newFlights.push({
          id: nextId++,
          kind: "chips",
          from: g.bet,
          to: geom.pot,
          delay: 0,
          duration: FX.collectMs,
          amount: p.currentBet,
          endOpacity: 0,
          endScale: 0.8,
        });
      }
    }

    if (transition.sameHand) {
      for (const p of cur.players) {
        if (p.playerId === cur.myPlayerId) continue;
        const before = prev.players.find((q) => q.playerId === p.playerId);
        const g = seatOf(p.seatIndex);
        if (!g || !before?.hasCards || p.hasCards || p.status !== "folded") continue;
        newFlights.push({
          id: nextId++,
          kind: "muck",
          from: { x: g.center.x, y: g.center.y - g.height * 0.2 },
          to: geom.deck,
          delay: 0,
          duration: 420,
          endOpacity: 0,
          endScale: 0.5,
        });
      }
    }

    if (transition.showdownNew) {
      const won = new Map<string, number>();
      for (const r of cur.showdownResults ?? []) {
        for (const [pid, amt] of Object.entries(r.payouts)) {
          won.set(pid, (won.get(pid) ?? 0) + amt);
        }
      }
      const newFloats: Float[] = [];
      const newBursts: WinnerBurst[] = [];
      for (const [pid, amount] of won) {
        const p = cur.players.find((q) => q.playerId === pid);
        const g = p && seatOf(p.seatIndex);
        if (!g || amount <= 0) continue;
        const hitDelay = transition.payoutAt + FX.payoutMs - 80;
        const isSelf = pid === cur.myPlayerId;
        const scale = computeWinScale(amount, cur.currentBigBlind);
        newFlights.push({
          id: nextId++,
          kind: "chips",
          from: geom.pot,
          to: g.center,
          delay: transition.payoutAt,
          duration: FX.payoutMs,
          amount,
          showAmount: true,
          endOpacity: 0,
          endScale: 0.95 + scale * 0.45,
        });
        newFloats.push({
          id: nextId++,
          playerId: pid,
          text: `+${amount}`,
          delay: hitDelay,
          isSelf,
          scale,
        });
        newBursts.push({
          id: nextId++,
          playerId: pid,
          delay: hitDelay,
          isSelf,
          scale,
        });
      }
      if (newFloats.length) {
        setFloats((f) => [...f, ...newFloats]);
        const ids = new Set(newFloats.map((f) => f.id));
        const last = Math.max(...newFloats.map((f) => f.delay)) + FX.floatMs + 250;
        later(last, () => setFloats((f) => f.filter((x) => !ids.has(x.id))));
      }
      if (newBursts.length) {
        setBursts((b) => [...b, ...newBursts]);
        const ids = new Set(newBursts.map((b) => b.id));
        const last = Math.max(...newBursts.map((b) => b.delay)) + 1150;
        later(last, () => setBursts((b) => b.filter((x) => !ids.has(x.id))));
      }
    }

    // One bubble per new action in the log (covers timeouts and pre-selected actions too).
    const seen = Math.max(0, ...prev.logs.map((l) => logSeq(l.id)));
    const fresh: Bubble[] = [];
    for (const log of cur.logs) {
      if (log.kind !== "action" || logSeq(log.id) <= seen) continue;
      const parsed = parseActionLog(log.text, cur.players);
      // Your own action already shows on the button you pressed and as your bet; a bubble
      // there would sit right on top of your chips.
      if (!parsed || parsed.playerId === cur.myPlayerId) continue;
      fresh.push({
        id: nextId++,
        playerId: parsed.playerId,
        text: parsed.label,
        tone: bubbleTone(parsed.label),
      });
    }
    if (fresh.length) {
      const owners = new Set(fresh.map((b) => b.playerId));
      // keep only the latest bubble per player
      const latest = [...new Map(fresh.map((b) => [b.playerId, b])).values()];
      setBubbles((bs) => [...bs.filter((b) => !owners.has(b.playerId)), ...latest]);
      const ids = new Set(latest.map((b) => b.id));
      later(FX.bubbleMs + 50, () => setBubbles((bs) => bs.filter((b) => !ids.has(b.id))));
    }

    if (newFlights.length) {
      setFlights((f) => [...f, ...newFlights]);
      const ids = new Set(newFlights.map((f) => f.id));
      const last = Math.max(...newFlights.map((f) => f.delay + f.duration)) + 60;
      later(last, () => setFlights((f) => f.filter((x) => !ids.has(x.id))));
    }
    // Driven by state changes only; transition/geom are read as of this state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  if (!geom) return null;

  const bb = state.currentBigBlind;
  const showBets = state.street !== "showdown" && state.street !== "waiting";
  const playerSeat = (pid: string) =>
    state.players.find((p) => p.playerId === pid)?.seatIndex;

  return (
    <div className="pointer-events-none absolute inset-0 z-20">
      {/* Bets in front of each player; a new or bigger bet slides out from the seat */}
      {showBets &&
        state.players.map((p) => {
          const g = geom.seats[p.seatIndex];
          if (!g || p.currentBet <= 0) return null;
          return (
            <div
              key={`bet-${p.playerId}`}
              className="absolute"
              style={{ left: g.bet.x, top: g.bet.y }}
            >
              <Enter
                key={`${state.handNumber}-${state.street}-${p.currentBet}`}
                fx={animate ? "fx-chip-in" : null}
                className="-translate-x-1/2 -translate-y-1/2"
                style={
                  {
                    "--fx": `${g.center.x - g.bet.x}px`,
                    "--fy": `${g.center.y - g.bet.y}px`,
                  } as CSSProperties
                }
              >
                <ChipStack amount={p.currentBet} bigBlind={bb} />
              </Enter>
            </div>
          );
        })}

      {flights.map((f) => (
        <div
          key={f.id}
          className="fx-fly absolute"
          style={
            {
              left: f.from.x,
              top: f.from.y,
              "--dx": `${f.to.x - f.from.x}px`,
              "--dy": `${f.to.y - f.from.y}px`,
              "--dur": `${f.duration}ms`,
              "--delay": `${f.delay}ms`,
              "--end-opacity": f.endOpacity,
              "--end-scale": f.endScale,
            } as CSSProperties
          }
        >
          {f.kind === "chips" ? (
            <ChipStack amount={f.amount ?? 0} bigBlind={bb} showAmount={Boolean(f.showAmount)} />
          ) : (
            <div className="flex -space-x-3">
              <div className="h-9 w-6 rounded-sm border border-indigo-300/60 bg-gradient-to-br from-indigo-700 to-slate-950 -rotate-12" />
              <div className="h-9 w-6 rounded-sm border border-indigo-300/60 bg-gradient-to-br from-indigo-700 to-slate-950 rotate-6" />
            </div>
          )}
        </div>
      ))}

      {bubbles.map((b) => {
        const seat = playerSeat(b.playerId);
        const g = seat === undefined ? undefined : geom.seats[seat];
        if (!g) return null;
        return (
          <div
            key={b.id}
            className={`fx-bubble absolute whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs sm:text-sm font-bold shadow-lg ${b.tone}`}
            // Bubble hangs above the seat; near the top edge it overlaps the (empty) card area instead.
            style={{ left: g.center.x, top: Math.max(30, g.center.y - g.height / 2 - 4) }}
          >
            {b.text}
          </div>
        );
      })}

      {bursts.map((burst) => {
        const seat = playerSeat(burst.playerId);
        const g = seat === undefined ? undefined : geom.seats[seat];
        if (!g) return null;
        const sc = burst.scale;
        const particleCount = Math.round(6 + sc * 22);
        const baseRadius = Math.round(44 + sc * 92);
        const ringPx = Math.round(66 + sc * 86);
        const ringScale = Number((1.45 + sc * 0.95).toFixed(2));
        const sparkleScale = Number((0.78 + sc * 0.72).toFixed(2));
        const ringCount = sc >= 0.7 ? 3 : sc >= 0.32 ? 2 : 1;
        return (
          <div
            key={burst.id}
            className="pointer-events-none absolute"
            style={{ left: g.center.x, top: g.center.y }}
          >
            {Array.from({ length: ringCount }, (_, rIdx) => {
              const size = Math.round(ringPx + rIdx * (22 + sc * 18));
              return (
                <div
                  key={`ring-${rIdx}`}
                  className={`fx-win-ring absolute rounded-full ${
                    rIdx === 1
                      ? "border-2 border-emerald-300/85 shadow-[0_0_26px_rgba(52,211,153,0.65)]"
                      : "border-2 border-amber-300/95 shadow-[0_0_28px_rgba(251,191,36,0.85)]"
                  }`}
                  style={
                    {
                      width: `${size}px`,
                      height: `${size}px`,
                      "--delay": `${burst.delay + rIdx * 110}ms`,
                      "--ring-scale": String(ringScale),
                    } as CSSProperties
                  }
                />
              );
            })}
            {Array.from({ length: particleCount }, (_, i) => {
              const angle = (i / particleCount) * Math.PI * 2 + (i % 2 === 0 ? 0.12 : -0.08);
              const dist = baseRadius + (i % 3) * (12 + Math.round(sc * 14));
              const sx = Math.round(Math.cos(angle) * dist);
              const sy = Math.round(Math.sin(angle) * dist);
              const rot = (i % 2 === 0 ? 1 : -1) * (120 + i * 25);
              const color = SPARKLE_COLORS[i % SPARKLE_COLORS.length];
              const largeParticle = sc >= 0.6 && i % 2 === 0;
              const sizeClass = largeParticle
                ? i % 4 === 0
                  ? "h-3.5 w-3.5 rounded-full"
                  : "h-3 w-2 rounded-[2px]"
                : i % 3 === 0
                  ? "h-2.5 w-2.5 rounded-full"
                  : "h-2 w-1.5 rounded-[2px]";
              return (
                <span
                  key={i}
                  className={`fx-sparkle absolute ${sizeClass} ${color} shadow-[0_0_8px_rgba(251,191,36,0.85)]`}
                  style={
                    {
                      "--sx": `${sx}px`,
                      "--sy": `${sy}px`,
                      "--rot": `${rot}deg`,
                      "--sparkle-scale": String(sparkleScale),
                      "--delay": `${burst.delay + (i % 3) * 35}ms`,
                    } as CSSProperties
                  }
                />
              );
            })}
          </div>
        );
      })}

      {floats.map((f) => {
        const seat = playerSeat(f.playerId);
        const g = seat === undefined ? undefined : geom.seats[seat];
        if (!g) return null;
        const sc = f.scale;
        const fontPx = Math.round(13 + sc * 15);
        const popScale = Number((1.08 + sc * 0.34).toFixed(2));
        return (
          <div
            key={f.id}
            className={`fx-float-up absolute inline-flex items-center gap-1 whitespace-nowrap rounded-full border font-mono font-black ${
              f.isSelf || sc >= 0.65
                ? "border-amber-200 bg-gradient-to-r from-amber-400 to-yellow-300 text-slate-950 shadow-[0_4px_24px_rgba(251,191,36,0.75)]"
                : "border-amber-300/75 bg-slate-900/95 text-amber-300 shadow-[0_4px_16px_rgba(0,0,0,0.85)]"
            }`}
            style={
              {
                left: g.center.x,
                top: g.center.y,
                fontSize: `${fontPx}px`,
                padding: `${Math.round(2 + sc * 5)}px ${Math.round(9 + sc * 11)}px`,
                "--pop-scale": String(popScale),
                "--delay": `${f.delay}ms`,
              } as CSSProperties
            }
          >
            <span>🏆</span>
            <span>{f.text}</span>
          </div>
        );
      })}
    </div>
  );
}
