import { useEffect, useRef, useState, type CSSProperties } from "react";
import { EMOTES, type EmoteEvent, type EmoteId, type PublicPlayerView } from "@holdem/shared";
import { socket } from "../socket";
import { colorStyle } from "../theme";
import type { TableGeometry } from "./fx/TableFx";
import { prefersReducedMotion } from "./fx/timeline";

// --- delivery ------------------------------------------------------------------------------------

type Listener = (e: EmoteEvent & { local?: boolean }) => void;
const listeners = new Set<Listener>();

/** Shows an emote at the table (an incoming one, or our own right away, before the server echoes it). */
export function showEmote(e: EmoteEvent & { local?: boolean }): void {
  for (const l of listeners) l(e);
}

socket.on("room:emote", (e: EmoteEvent) => {
  if (e && typeof e.id === "string" && e.id in EMOTES) showEmote(e);
});

const MUTE_KEY = "holdem_emotes_muted_v1";
export function loadEmotesMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}
export function saveEmotesMuted(muted: boolean): void {
  try {
    if (muted) localStorage.setItem(MUTE_KEY, "1");
    else localStorage.removeItem(MUTE_KEY);
  } catch {
    /* ignore */
  }
}

/** Same limit as the server (4 in any 6 s), so a click it would refuse is not sent. */
export function useEmoteThrottle() {
  const times = useRef<number[]>([]);
  return () => {
    const now = Date.now();
    times.current = times.current.filter((t) => now - t < 6000);
    if (times.current.length >= 4) return false;
    times.current.push(now);
    return true;
  };
}

// --- what a thrown item turns into when it lands ---------------------------------------------------

const IMPACT: Partial<Record<EmoteId, string>> = {
  tomato: "💥",
  egg: "🍳",
  rose: "💖",
  beer: "🍻",
  like: "✨",
  bomb: "💥",
};

const EMOTE_MS = 2600;
const FLIGHT_MS = 650;
const IMPACT_MS = 1300;

type Shown = { key: number; id: EmoteId; from: string; to?: string };
let nextKey = 1;

/**
 * Emotes over the table: emoji and phrases pop up over the sender's seat, thrown items fly from the
 * sender to the target and burst there. Purely decorative and short-lived; nothing is kept.
 */
export function EmoteLayer({
  geom,
  players,
  myPlayerId,
  muted,
}: {
  geom: TableGeometry | null;
  players: PublicPlayerView[];
  myPlayerId: string;
  muted: boolean;
}) {
  const [shown, setShown] = useState<Shown[]>([]);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  useEffect(() => {
    const timers = new Set<number>();
    const listener: Listener = (e) => {
      // Our own is shown when sent; the server's echo comes a round trip later.
      if (e.from === myPlayerId && !e.local) return;
      if (mutedRef.current && e.from !== myPlayerId) return;
      const item: Shown = { key: nextKey++, id: e.id, from: e.from, to: e.to };
      // One pop-up per sender at a time (a thrown item may overlap the next).
      setShown((s) => [
        ...s.filter((x) => !(x.from === item.from && EMOTES[x.id].kind !== "throw" && EMOTES[item.id].kind !== "throw")),
        item,
      ]);
      const life = EMOTES[e.id].kind === "throw" ? FLIGHT_MS + IMPACT_MS : EMOTE_MS;
      const t = window.setTimeout(() => {
        timers.delete(t);
        setShown((s) => s.filter((x) => x.key !== item.key));
      }, life + 50);
      timers.add(t);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      for (const t of timers) clearTimeout(t);
    };
  }, [myPlayerId]);

  if (!geom || shown.length === 0) return null;
  const seatOf = (playerId?: string) => {
    const p = playerId ? players.find((x) => x.playerId === playerId) : undefined;
    return p ? geom.seats[p.seatIndex] : undefined;
  };
  const still = prefersReducedMotion();

  return (
    <div className="pointer-events-none absolute inset-0 z-30">
      {shown.map((s) => {
        const emote = EMOTES[s.id];
        const from = seatOf(s.from);
        if (emote.kind === "throw") {
          const to = seatOf(s.to);
          if (!to) return null;
          const start = from ?? to;
          return (
            <div key={s.key}>
              {!still && from && (
                <span
                  className="fx-throw absolute text-3xl sm:text-4xl"
                  style={
                    {
                      left: start.center.x,
                      top: start.center.y,
                      "--dx": `${to.center.x - start.center.x}px`,
                      "--dy": `${to.center.y - start.center.y}px`,
                    } as CSSProperties
                  }
                >
                  {emote.text}
                </span>
              )}
              <span
                className="fx-impact absolute text-4xl sm:text-5xl"
                style={{ left: to.center.x, top: to.center.y, animationDelay: `${still || !from ? 0 : FLIGHT_MS}ms` }}
              >
                {IMPACT[s.id] ?? emote.text}
                <span className="absolute -right-3 -top-2 text-2xl sm:text-3xl">{emote.text}</span>
              </span>
            </div>
          );
        }
        if (!from) return null;
        const at = { left: from.center.x, top: from.center.y - from.height * 0.18 };
        const sender = players.find((p) => p.playerId === s.from);
        return emote.kind === "emoji" ? (
          <span key={s.key} className="fx-emote absolute text-5xl sm:text-6xl drop-shadow-lg" style={at}>
            {emote.text}
          </span>
        ) : (
          <span
            key={s.key}
            className="fx-emote p3r-glass absolute max-w-48 rounded-[2px] border-2 bg-[#081428]/95 px-3 py-1.5 text-center text-xs font-bold leading-snug text-[#F8FAFC] shadow-[3px_3px_0_#00E5FF] sm:max-w-56 sm:text-sm"
            style={{ ...at, borderColor: colorStyle(sender?.color).accent }}
          >
            {emote.text}
          </span>
        );
      })}
    </div>
  );
}

// --- picker ---------------------------------------------------------------------------------------

const ids = (kind: "emoji" | "phrase" | "throw") =>
  (Object.keys(EMOTES) as EmoteId[]).filter((id) => EMOTES[id].kind === kind);

/**
 * The emote panel: emoji and quick phrases go to the whole table; thrown items need a target, picked
 * here or by tapping someone's nameplate (which opens this panel with them chosen).
 */
export function EmotePicker({
  players,
  myPlayerId,
  target,
  onTarget,
  onSend,
  muted,
  onToggleMuted,
  notice,
  onClose,
  sheet = false,
}: {
  /** Phones and narrow screens: a sheet from the bottom edge instead of a panel under the header. */
  sheet?: boolean;
  players: PublicPlayerView[];
  myPlayerId: string;
  target: string | null;
  onTarget: (playerId: string | null) => void;
  onSend: (id: EmoteId, to?: string) => void;
  muted: boolean;
  onToggleMuted: () => void;
  notice?: string;
  onClose: () => void;
}) {
  const others = players.filter((p) => p.playerId !== myPlayerId && !p.leaving);
  const targetPlayer = others.find((p) => p.playerId === target);
  return (
    <>
      <div className={`fixed inset-0 z-40 ${sheet ? "bg-[#040812]/60 backdrop-blur-[1px]" : ""}`} onClick={onClose} />
      <div
        role="dialog"
        aria-label="表情与互动"
        className={
          sheet
            ? "p3r-glass fx-fade-up fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[75dvh] w-full max-w-md overflow-y-auto border border-b-0 border-[#00E5FF]/60 bg-[#081428]/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_0_#1E62D0]"
            : "p3r-glass fx-fade-up absolute right-2 top-full z-50 mt-1.5 w-[min(20rem,calc(100vw-1rem))] rounded-[2px] border border-[#00E5FF]/60 bg-[#081428]/95 p-3 shadow-[5px_5px_0_#1E62D0]"
        }
      >
        <div className="grid grid-cols-9 gap-0.5">
          {ids("emoji").map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => onSend(id)}
              className="rounded-[2px] py-1 text-2xl hover:bg-[#0b1a36] active:scale-90"
            >
              {EMOTES[id].text}
            </button>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-1.5">
          {ids("phrase").map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => onSend(id)}
              className="truncate rounded-[2px] border border-[#1E62D0]/50 bg-[#0b1a36] px-2 py-1.5 text-left text-xs font-semibold text-[#F8FAFC] hover:border-[#00E5FF] hover:text-[#00E5FF]"
            >
              {EMOTES[id].text}
            </button>
          ))}
        </div>

        <div className="mt-3 border-t border-[#00E5FF]/30 pt-2.5">
          <div className="mb-1.5 text-[11px] text-[#7FA1C3]">
            {others.length === 0 ? "桌上还没有别人" : "扔给谁？（也可以直接点对方的名牌）"}
          </div>
          {others.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {others.map((p) => (
                <button
                  key={p.playerId}
                  type="button"
                  onClick={() => onTarget(p.playerId === target ? null : p.playerId)}
                  className={`max-w-[7.5rem] truncate rounded-[2px] border px-2 py-0.5 text-xs font-bold ${
                    p.playerId === target
                      ? "border-[#00E5FF] bg-[#00E5FF] text-[#040812]"
                      : "border-[#1E62D0]/60 bg-[#0b1a36] text-[#F8FAFC] hover:border-[#00E5FF]"
                  }`}
                >
                  {p.avatar ? `${p.avatar} ` : ""}
                  {p.nickname}
                </button>
              ))}
            </div>
          )}
          <div className="mt-2 grid grid-cols-6 gap-0.5">
            {ids("throw").map((id) => (
              <button
                key={id}
                type="button"
                disabled={!targetPlayer}
                title={targetPlayer ? `扔给 ${targetPlayer.nickname}` : "先选一位玩家"}
                onClick={() => targetPlayer && onSend(id, targetPlayer.playerId)}
                className="rounded-[2px] py-1 text-2xl hover:bg-[#0b1a36] active:scale-90 disabled:opacity-30 disabled:hover:bg-transparent"
              >
                {EMOTES[id].text}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[#00E5FF]/30 pt-2 text-[11px]">
          <span className={notice ? "text-[#00E5FF]" : "text-[#7FA1C3]"}>{notice ?? "表情只是动画，不影响游戏"}</span>
          <button type="button" onClick={onToggleMuted} className="shrink-0 rounded-[2px] border border-transparent px-1.5 py-0.5 text-[#7FA1C3] hover:border-[#00E5FF]/40 hover:bg-[#0b1a36] hover:text-[#00E5FF]">
            {muted ? "显示别人的表情" : "屏蔽别人的表情"}
          </button>
        </div>
      </div>
    </>
  );
}
