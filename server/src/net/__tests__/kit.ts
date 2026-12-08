/** Helpers for tests that talk to a real server over HTTP(S) and Socket.IO. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { io as ioc, type Socket } from "socket.io-client";
import type { RoomStateView } from "@holdem/shared";
import { createAppServer } from "../../index.js";

export interface Res {
  status: number;
  headers: http.IncomingHttpHeaders;
  text: string;
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export function request(
  url: string,
  opts: { method?: string; body?: unknown; headers?: Record<string, string>; ca?: Buffer } = {},
): Promise<Res> {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith("https:") ? https : http;
    const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const req = lib.request(
      url,
      {
        method: opts.method ?? (body ? "POST" : "GET"),
        headers: { ...(body ? { "content-type": "application/json" } : {}), ...opts.headers },
        ca: opts.ca,
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (text += c));
        res.on("end", () => {
          let json: unknown;
          try {
            json = JSON.parse(text);
          } catch {
            json = undefined;
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json });
        });
      },
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

export type ServerOptions = Parameters<typeof createAppServer>[0];

/** Boots a server on a free port with its own data directory; call `close` after the test. */
export async function bootServer(extra: ServerOptions = {}) {
  const dataDir = mkdtempSync(path.join(tmpdir(), "holdem-http-it-"));
  // Guests unless a test turns accounts on (auth.http.test.ts).
  const app = await createAppServer({ dataDir, serveClient: false, auth: false, ...extra });
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
  const port = (app.server.address() as { port: number }).port;
  const base = `${app.tls ? "https" : "http"}://127.0.0.1:${port}`;
  const sockets: Socket[] = [];

  const close = async () => {
    for (const s of sockets) s.disconnect();
    app.roomManager.destroy();
    await new Promise<void>((r) => app.io.close(() => r()));
    if (app.tls) await new Promise<void>((r) => app.server.close(() => r()));
    await app.ledger.flushAll();
    await app.auth?.flush();
    await app.seasons?.flush();
    rmSync(dataDir, { recursive: true, force: true });
  };

  /** Connects a socket; resolves once connected or rejected by the server. */
  const connect = (cookie?: string, headers: Record<string, string> = {}, ca?: Buffer) =>
    new Promise<{ socket: Socket; error?: Error }>((resolve) => {
      const socket = ioc(base, {
        transports: ["websocket"],
        forceNew: true,
        reconnection: false,
        extraHeaders: { ...(cookie ? { cookie } : {}), ...headers },
        ca,
      } as Parameters<typeof ioc>[1]);
      sockets.push(socket);
      socket.once("connect", () => resolve({ socket }));
      socket.once("connect_error", (error) => resolve({ socket, error }));
    });

  return { app, base, port, dataDir, connect, close };
}

export function ack<T = { ok: boolean; error?: string }>(socket: Socket, event: string, payload?: unknown) {
  return new Promise<T>((r) => socket.emit(event, payload ?? {}, r));
}

export function nextState(socket: Socket, pred: (s: RoomStateView) => boolean = () => true) {
  return new Promise<RoomStateView>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("no room:state")), 4000);
    const h = (s: RoomStateView) => {
      if (!pred(s)) return;
      clearTimeout(t);
      socket.off("room:state", h);
      resolve(s);
    };
    socket.on("room:state", h);
  });
}

// --- The private root (needs openssl, as on the CI runner and macOS) ---

export const hasOpenssl = (() => {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const caScript = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../scripts/tls/holdem-ca.sh");

/** Runs scripts/tls/holdem-ca.sh on a CA directory, non-interactively. */
export function runCaScript(dir: string, ...args: string[]): string {
  const env = { ...process.env, HOLDEM_CA_DIR: dir, HOLDEM_CA_PASS: "test-pass" };
  try {
    return execFileSync("bash", [caScript, ...args], { env, stdio: "pipe", encoding: "utf8" });
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    throw new Error(`holdem-ca.sh ${args[0]} failed:\n${e.stdout}\n${e.stderr}`);
  }
}

/** A fresh empty directory for a CA (the caller removes it). */
export function newCaDir(): string {
  return mkdtempSync(path.join(tmpdir(), "holdem-ca-"));
}
