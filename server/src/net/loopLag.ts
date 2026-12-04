import { monitorEventLoopDelay } from "node:perf_hooks";

/**
 * How long the server's event loop was held up recently: the time between a message arriving and
 * the server getting to it. Sent with every ping answer, so a player whose latency jumps can tell
 * the server apart from the network (see the latency panel at the table).
 */
const RESOLUTION_MS = 10;
const WINDOW_MS = 10_000;

let histogram: ReturnType<typeof monitorEventLoopDelay> | undefined;
let lastWindowMaxMs = 0;

function start(): void {
  if (histogram) return;
  histogram = monitorEventLoopDelay({ resolution: RESOLUTION_MS });
  histogram.enable();
  setInterval(() => {
    lastWindowMaxMs = toLag(histogram!.max);
    histogram!.reset();
  }, WINDOW_MS).unref();
}

/** The histogram counts its own sampling interval: an idle loop reads ~RESOLUTION_MS, not 0. */
function toLag(ns: number): number {
  return Math.max(0, Math.round(ns / 1e6 - RESOLUTION_MS));
}

/** The longest hold-up (ms) in the last 10-20 seconds. */
export function loopLagMs(): number {
  start();
  return Math.max(lastWindowMaxMs, toLag(histogram!.max));
}
