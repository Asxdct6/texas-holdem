import { useSyncExternalStore } from "react";
import type { PingAck } from "@holdem/shared";
import { socket } from "./socket";

/**
 * Network health + server clock sync.
 *
 * - Clock sync: every ping returns the server's wall clock. Using the lowest-RTT sample of the
 *   last few (the one least distorted by queueing), we estimate the offset between this device's
 *   clock and the server's, so turn countdowns are right even if the device clock is off.
 * - Slow vs dead: on a long-distance link the RTT can spike past a second for a while. A late
 *   answer is still an answer: a slow ping only shows the "unstable" banner, and is counted with
 *   its real RTT when it arrives. "Late" is judged against how this link usually is: on one that
 *   always takes 4 s, a 4 s answer is normal and the banner stays away. Only when nothing at all
 *   has come from the server for DEAD_AFTER_MS (our pings unanswered, and Engine.IO's own 10 s
 *   server pings missing too) is the link treated as dead and a reconnect forced (Engine.IO
 *   alone would wait ~25 s).
 * - Server restarts (deploys): the server says so before going away, so the banner can say
 *   "back in a moment" instead of "connection lost"; the rooms survive the restart.
 */

/** The last minute of pings: what the latency panel shows to tell a jumpy line from a busy server. */
export interface NetStats {
  count: number;
  min: number;
  median: number;
  max: number;
  /** Pings that took longer than SLOW_AFTER_MS, or never came back, in the last minute. */
  slow: number;
}

export interface NetStatus {
  connected: boolean;
  /** Latest measured round-trip time in ms, or null before the first sample. */
  rttMs: number | null;
  /** True while a ping is overdue but the socket still claims to be connected. */
  degraded: boolean;
  /** The server announced a restart (deploy) and we have not reconnected since. */
  restarting: boolean;
  stats: NetStats | null;
  /** The server's own hold-up lately (ms), from its ping answers; null before the first one. */
  serverLagMs: number | null;
  /** "websocket", or "polling" when this network blocks WebSockets (slower and jumpier). */
  transport: string | null;
}

const PING_INTERVAL_MS = 5000;
/** A ping unanswered this long: show "unstable" (nothing else happens); later on a slow link. */
const SLOW_AFTER_MS = 3500;
/** Nothing received from the server for this long while waiting on a ping: reconnect. */
const DEAD_AFTER_MS = 15000;
const CLOCK_SAMPLES = 8;
const STATS_WINDOW_MS = 60_000;

let status: NetStatus = {
  connected: socket.connected,
  rttMs: null,
  degraded: false,
  restarting: false,
  stats: null,
  serverLagMs: null,
  transport: null,
};
const listeners = new Set<() => void>();

function update(patch: Partial<NetStatus>): void {
  status = { ...status, ...patch };
  for (const l of listeners) l();
}

let clockOffsetMs = 0;
const clockSamples: Array<{ rtt: number; offset: number }> = [];

/** Current time on the server's clock (ms since epoch). Use this for anything the server timed. */
export function serverNow(): number {
  return Date.now() + clockOffsetMs;
}

function addClockSample(rtt: number, offset: number): void {
  clockSamples.push({ rtt, offset });
  if (clockSamples.length > CLOCK_SAMPLES) clockSamples.shift();
  let best = clockSamples[0];
  for (const s of clockSamples) if (s.rtt < best.rtt) best = s;
  clockOffsetMs = best.offset;
}

const samples: Array<{ at: number; rtt: number }> = [];
const slowAt: number[] = [];

function computeStats(): NetStats | null {
  const cutoff = performance.now() - STATS_WINDOW_MS;
  while (samples.length && samples[0].at < cutoff) samples.shift();
  while (slowAt.length && slowAt[0] < cutoff) slowAt.shift();
  if (samples.length === 0) return null;
  const sorted = samples.map((s) => s.rtt).sort((a, b) => a - b);
  return {
    count: sorted.length,
    min: sorted[0],
    median: sorted[Math.floor(sorted.length / 2)],
    max: sorted[sorted.length - 1],
    slow: slowAt.length,
  };
}

function engineTransport(): string | null {
  const engine = (socket.io as unknown as { engine?: { transport?: { name?: string } } }).engine;
  return engine?.transport?.name ?? null;
}

/** When we last received anything from the server (performance.now()). */
let lastHeardAt = performance.now();
/** When the ping in flight was sent, or null. */
let pingSentAt: number | null = null;
/** Bumped on every (re)connect: an answer to a ping from an older connection is ignored. */
let pingGen = 0;

function heard(): void {
  lastHeardAt = performance.now();
}

function forceReconnect(): void {
  // Closing the transport (not socket.disconnect()) keeps it a "transport close", which is
  // eligible for Socket.IO connection-state recovery and triggers automatic reconnection.
  const engine = (socket.io as unknown as { engine?: { close(): void } }).engine;
  engine?.close();
}

export function pingNow(): void {
  if (!socket.connected || pingSentAt !== null) return;
  const t0 = performance.now();
  const wall0 = Date.now();
  const gen = pingGen;
  pingSentAt = t0;
  socket.emit("net:ping", (ack?: PingAck) => {
    if (gen !== pingGen) return;
    pingSentAt = null;
    heard();
    const rtt = performance.now() - t0;
    if (typeof ack?.t === "number") {
      // The server stamped its clock roughly half-way through the round trip.
      addClockSample(rtt, ack.t - (wall0 + rtt / 2));
    }
    samples.push({ at: performance.now(), rtt: Math.round(rtt) });
    if (rtt > SLOW_AFTER_MS) slowAt.push(performance.now());
    update({
      rttMs: Math.round(rtt),
      degraded: false,
      stats: computeStats(),
      serverLagMs: typeof ack?.lag === "number" ? ack.lag : status.serverLagMs,
      transport: engineTransport(),
    });
  });
}

/**
 * When the ping in flight counts as late: SLOW_AFTER_MS, or more on a link whose usual round trip
 * (the last minute's median) is long, so a steady 4 s link does not flash the banner every ping
 * while a jump from 0.7 s to 4 s still shows it.
 */
function slowAfterMs(): number {
  const usual = status.stats?.median;
  return usual ? Math.max(SLOW_AFTER_MS, Math.round(usual * 1.5 + 1000)) : SLOW_AFTER_MS;
}

/** Once a second: is the ping in flight late (slow link), or has the server gone silent (dead)? */
function checkLink(): void {
  if (!socket.connected || pingSentAt === null) return;
  const now = performance.now();
  if (now - pingSentAt > slowAfterMs() && !status.degraded) update({ degraded: true });
  if (now - lastHeardAt > DEAD_AFTER_MS) {
    pingSentAt = null;
    slowAt.push(now); // never answered
    forceReconnect();
  }
}

let started = false;
/** False while signed out: nothing (coming back to the tab, a restart) reconnects the socket. */
let connectionWanted = false;

export function setConnectionWanted(wanted: boolean): void {
  connectionWanted = wanted;
}

export function startNetMonitor(): void {
  if (started) return;
  started = true;

  socket.on("connect", () => {
    pingGen += 1;
    pingSentAt = null;
    heard();
    update({ connected: true, degraded: false, restarting: false, transport: engineTransport() });
    // Started on long-polling (WebSockets failed at first): show the switch when it happens.
    const engine = (socket.io as unknown as { engine?: { on(ev: string, fn: () => void): void } }).engine;
    engine?.on("upgrade", () => update({ transport: engineTransport() }));
    // A quick burst gives a usable clock offset within ~1s of (re)connecting.
    pingNow();
    window.setTimeout(pingNow, 700);
    window.setTimeout(pingNow, 1400);
  });
  socket.on("disconnect", (reason) => {
    pingGen += 1;
    if (pingSentAt !== null && connectionWanted) slowAt.push(performance.now()); // never answered
    pingSentAt = null;
    update({ connected: false, degraded: false });
    // A server shutting down may close us "on purpose", which Socket.IO does not retry by itself.
    if (reason === "io server disconnect" && status.restarting && connectionWanted) {
      window.setTimeout(() => socket.connect(), 1000);
    }
  });
  // Anything from the server shows the link is alive: its own heartbeat, or any event.
  socket.io.on("ping", heard);
  socket.onAny(heard);
  socket.on("server:restarting", () => update({ restarting: true }));

  window.setInterval(pingNow, PING_INTERVAL_MS);
  window.setInterval(checkLink, 1000);

  // Coming back to the tab / network: check the link right away instead of waiting.
  const wake = () => {
    if (document.visibilityState === "hidden" || !connectionWanted) return;
    if (!socket.connected && !socket.active) socket.connect();
    else pingNow();
  };
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);
  window.addEventListener("focus", wake);

  if (socket.connected) pingNow();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useNetStatus(): NetStatus {
  return useSyncExternalStore(subscribe, () => status);
}
