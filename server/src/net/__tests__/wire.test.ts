import { afterEach, expect, it } from "vitest";
import type { PingAck } from "@holdem/shared";
import { ack, bootServer, request } from "./kit.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

type Wire = {
  _extensions: Record<string, { params?: Record<string, unknown> }>;
  _socket: { bytesRead: number };
};
const wireOf = (socket: { io: unknown }) =>
  (socket.io as { engine: { transport: { ws: Wire } } }).engine.transport.ws;

it("compresses table updates on the wire, keeping the window between messages", async () => {
  const srv = await bootServer();
  cleanups.push(srv.close);
  const { socket } = await srv.connect();
  const ws = wireOf(socket);
  // Negotiated: the server keeps an 8 KB window (enough to point back at the previous update).
  expect(ws._extensions["permessage-deflate"]?.params?.server_max_window_bits).toBe(13);

  let payload = 0;
  let states = 0;
  socket.io.engine.on("packet", (p: { type: string; data?: unknown }) => {
    if (p.type === "message" && String(p.data).includes('"room:state"')) {
      payload += Buffer.byteLength(String(p.data));
      states += 1;
    }
  });
  const before = ws._socket.bytesRead;
  await ack(socket, "room:create", { nickname: "老王" });
  await ack(socket, "room:add_bots", { count: 5 });
  await ack(socket, "game:start");
  for (let i = 0; i < 50 && states < 3; i++) await new Promise((r) => setTimeout(r, 20));
  expect(states).toBeGreaterThanOrEqual(3);
  // Several KB of JSON per update, a small fraction of it on the wire.
  expect(payload / states).toBeGreaterThan(2000);
  expect(ws._socket.bytesRead - before).toBeLessThan(payload * 0.4);
});

it("tells players how long the server itself was held up", async () => {
  const srv = await bootServer();
  cleanups.push(srv.close);
  const { socket } = await srv.connect();
  const pong = await new Promise<PingAck>((r) => socket.emit("net:ping", r));
  expect(typeof pong.t).toBe("number");
  expect(pong.lag).toBeGreaterThanOrEqual(0);
  expect(pong.lag).toBeLessThan(1000);
  const health = await request(`${srv.base}/api/health`);
  expect(health.json).toMatchObject({ ok: true, players: 1 });
  expect(typeof health.json.loopLagMs).toBe("number");
});
