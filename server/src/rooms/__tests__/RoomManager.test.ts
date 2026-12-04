import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { io as ioc, type Socket } from "socket.io-client";
import type {
  AuthSessionAck,
  BasicAck,
  HandDemo,
  HandDemoSummary,
  RoomLedgerView,
  RoomListItem,
  RoomStateView,
} from "@holdem/shared";
import { createAppServer } from "../../index.js";

function emitAck<T>(
  socket: Socket,
  event: string,
  payload?: unknown,
): Promise<T> {
  return new Promise((resolve) => {
    socket.emit(event, payload, (res: T) => resolve(res));
  });
}

function waitForState(
  socket: Socket,
  predicate: (s: RoomStateView) => boolean,
): Promise<RoomStateView> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("room:state", handler);
      reject(new Error("Timed out waiting for room:state"));
    }, 4000);
    const handler = (state: RoomStateView) => {
      if (predicate(state)) {
        clearTimeout(timer);
        socket.off("room:state", handler);
        resolve(state);
      }
    };
    socket.on("room:state", handler);
  });
}

describe("RoomManager & Socket.IO Integration", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it("supports password room creation, anti-cheat card isolation, reconnect, and ledger persistence", async () => {
    const tmpData = mkdtempSync(path.join(tmpdir(), "holdem-test-"));
    const { server, io, roomManager, ledger, demos } = await createAppServer({
      auth: false,
      dataDir: tmpData,
      serveClient: false,
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const url = `http://127.0.0.1:${port}`;

    const sockets: Socket[] = [];
    cleanups.push(async () => {
      for (const s of sockets) s.disconnect();
      roomManager.destroy();
      await new Promise<void>((r) => io.close(() => r()));
      await Promise.all([ledger.flushAll(), demos.flushAll()]);
      rmSync(tmpData, { recursive: true, force: true });
    });

    const host = ioc(url, { transports: ["websocket"] });
    const p2 = ioc(url, { transports: ["websocket"] });
    sockets.push(host, p2);

    await Promise.all([
      new Promise<void>((r) => host.on("connect", r)),
      new Promise<void>((r) => p2.on("connect", r)),
    ]);

    const createAck = await emitAck<AuthSessionAck>(host, "room:create", {
      nickname: "房主小明",
      password: "secret",
      config: { maxPlayers: 6, startingChips: 1000, smallBlind: 5, bigBlind: 10 },
    });
    expect(createAck.ok).toBe(true);
    const roomCode = createAck.roomCode!;

    // Wrong password rejected
    const badJoin = await emitAck<AuthSessionAck>(p2, "room:join", {
      roomCode,
      nickname: "小红",
      password: "wrong",
    });
    expect(badJoin.ok).toBe(false);

    // Correct password succeeds
    const goodJoin = await emitAck<AuthSessionAck>(p2, "room:join", {
      roomCode,
      nickname: "小红",
      password: "secret",
    });
    expect(goodJoin.ok).toBe(true);

    // Start game
    const p2StatePromise = waitForState(
      p2,
      (s) => s.street === "preflop" && s.handNumber === 1,
    );
    const hostStatePromise = waitForState(
      host,
      (s) => s.street === "preflop" && s.handNumber === 1,
    );

    const startAck = await emitAck<BasicAck>(host, "game:start");
    expect(startAck.ok).toBe(true);

    const [hostState, p2State] = await Promise.all([
      hostStatePromise,
      p2StatePromise,
    ]);

    // Anti-cheat check: host sees only host's holeCards, p2 sees only p2's holeCards
    const hostSelf = hostState.players.find((p) => p.playerId === createAck.playerId)!;
    const hostOpp = hostState.players.find((p) => p.playerId === goodJoin.playerId)!;
    expect(hostSelf.holeCards).toHaveLength(2);
    expect(hostOpp.holeCards).toBeUndefined();

    const p2Self = p2State.players.find((p) => p.playerId === goodJoin.playerId)!;
    const p2Opp = p2State.players.find((p) => p.playerId === createAck.playerId)!;
    expect(p2Self.holeCards).toHaveLength(2);
    expect(p2Opp.holeCards).toBeUndefined();

    // Test disconnect + reconnect via sessionToken
    p2.disconnect();
    const p2Reconnected = ioc(url, { transports: ["websocket"] });
    sockets.push(p2Reconnected);
    await new Promise<void>((r) => p2Reconnected.on("connect", r));

    const reStatePromise = waitForState(
      p2Reconnected,
      (s) => s.players.some((p) => p.playerId === goodJoin.playerId && p.connected),
    );
    const reconnAck = await emitAck<AuthSessionAck>(
      p2Reconnected,
      "room:reconnect",
      { roomCode, sessionToken: goodJoin.sessionToken },
    );
    expect(reconnAck.ok).toBe(true);

    const reState = await reStatePromise;
    const reSelf = reState.players.find((p) => p.playerId === goodJoin.playerId)!;
    expect(reSelf.holeCards).toEqual(p2Self.holeCards);

    // Finish hand by folding active player
    const activePlayer = reState.players.find(
      (p) => p.seatIndex === reState.activeSeat,
    )!;
    const actorSocket =
      activePlayer.playerId === createAck.playerId ? host : p2Reconnected;

    const showdownPromise = waitForState(
      host,
      (s) => s.street === "showdown",
    );
    const foldAck = await emitAck<BasicAck>(actorSocket, "game:action", {
      type: "fold",
    });
    expect(foldAck.ok).toBe(true);
    await showdownPromise;

    // Check ledger has buyins + hand_result
    const ledgerRes = await emitAck<{ ok: boolean; ledger: RoomLedgerView }>(
      host,
      "room:ledger",
    );
    expect(ledgerRes.ok).toBe(true);
    expect(ledgerRes.ledger.summary).toHaveLength(2);
    expect(
      ledgerRes.ledger.entries.some((e) => e.type === "hand_result"),
    ).toBe(true);

    // Check recorded hand demo and full hole card reveal after hand finishes
    const demosRes = await emitAck<{ ok: boolean; demos: HandDemoSummary[] }>(
      host,
      "room:demos",
    );
    expect(demosRes.ok).toBe(true);
    expect(demosRes.demos).toHaveLength(1);
    expect(demosRes.demos[0].roomCode).toBe(roomCode);
    expect(demosRes.demos[0].handNumber).toBe(1);

    const demoGetRes = await emitAck<{ ok: boolean; demo: HandDemo }>(
      host,
      "room:demo_get",
      { id: demosRes.demos[0].id },
    );
    expect(demoGetRes.ok).toBe(true);
    expect(demoGetRes.demo.frames.length).toBeGreaterThanOrEqual(2);
    const firstFrame = demoGetRes.demo.frames[0];
    expect(
      firstFrame.players.find((p) => p.playerId === createAck.playerId)?.holeCards,
    ).toEqual(hostSelf.holeCards);
    expect(
      firstFrame.players.find((p) => p.playerId === goodJoin.playerId)?.holeCards,
    ).toEqual(p2Self.holeCards);
  });

  it("supports adding bots up to 9 players, automated bot turns, and one-click game restart", async () => {
    const tmpData = mkdtempSync(path.join(tmpdir(), "holdem-bot-test-"));
    const { server, io, roomManager, ledger } = await createAppServer({
      auth: false,
      dataDir: tmpData,
      serveClient: false,
      botDelayMs: 20,
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const url = `http://127.0.0.1:${port}`;

    const host = ioc(url, { transports: ["websocket"] });
    cleanups.push(async () => {
      host.disconnect();
      roomManager.destroy();
      await new Promise<void>((r) => io.close(() => r()));
      await ledger.flushAll();
      rmSync(tmpData, { recursive: true, force: true });
    });

    await new Promise<void>((r) => host.on("connect", r));

    const createAck = await emitAck<AuthSessionAck>(host, "room:create", {
      nickname: "SoloHost",
      config: { maxPlayers: 9, startingChips: 1000, smallBlind: 5, bigBlind: 10 },
    });
    expect(createAck.ok).toBe(true);

    const fillPromise = waitForState(host, (s) => s.players.length === 9);
    const addBotsAck = await emitAck<BasicAck>(host, "room:add_bots", {
      count: 8,
    });
    expect(addBotsAck.ok).toBe(true);

    const nineState = await fillPromise;
    const bots = nineState.players.filter((p) => p.isBot);
    expect(bots).toHaveLength(8);
    const allowedBotNames = new Set([
      "BOT-汰渍",
      "BOT-绷绷",
      "BOT-牢咔",
      "BOT-村叔",
      "BOT-猫入",
      "BOT-梅叔",
      "BOT-牢字",
      "BOT-泊位",
    ]);
    for (const b of bots) {
      expect(allowedBotNames.has(b.nickname)).toBe(true);
    }

    // Start hand #1 — bots act automatically until host's turn or showdown
    const startedPromise = waitForState(
      host,
      (s) =>
        s.handNumber === 1 &&
        (Boolean(s.availableActions) || s.street === "showdown"),
    );
    const startAck = await emitAck<BasicAck>(host, "game:start");
    expect(startAck.ok).toBe(true);
    const turnState = await startedPromise;
    expect(turnState.handNumber).toBe(1);

    // One-click restart resets handNumber back to 1 and restores stacks
    const restartPromise = waitForState(
      host,
      (s) => s.handNumber === 1 && s.street === "preflop",
    );
    const restartAck = await emitAck<BasicAck>(host, "game:restart");
    expect(restartAck.ok).toBe(true);
    const restarted = await restartPromise;
    expect(restarted.players).toHaveLength(9);

    // Stop game returns to lobby waiting state with chips reset, then can start fresh again
    const stopPromise = waitForState(
      host,
      (s) => s.phase === "lobby" && s.street === "waiting" && s.handNumber === 0,
    );
    const stopAck = await emitAck<BasicAck>(host, "game:stop");
    expect(stopAck.ok).toBe(true);
    const stopped = await stopPromise;
    expect(stopped.players).toHaveLength(9);
    expect(stopped.players.every((p) => p.chips === stopped.config.startingChips)).toBe(true);
  }, 15000);

  it("provides a persistent default room MAIN in room:list, promotes first joiner to host, and resets on empty", async () => {
    const tmpData = mkdtempSync(path.join(tmpdir(), "holdem-default-room-"));
    const { server, io, roomManager, ledger, demos } = await createAppServer({
      auth: false,
      dataDir: tmpData,
      serveClient: false,
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const url = `http://127.0.0.1:${port}`;

    const sockets: Socket[] = [];
    cleanups.push(async () => {
      for (const s of sockets) s.disconnect();
      roomManager.destroy();
      await new Promise<void>((r) => io.close(() => r()));
      await Promise.all([ledger.flushAll(), demos.flushAll()]);
      rmSync(tmpData, { recursive: true, force: true });
    });

    const p1 = ioc(url, { transports: ["websocket"] });
    const p2 = ioc(url, { transports: ["websocket"] });
    sockets.push(p1, p2);
    await Promise.all([
      new Promise<void>((r) => p1.on("connect", r)),
      new Promise<void>((r) => p2.on("connect", r)),
    ]);

    const initialList = await emitAck<{ ok: boolean; rooms: RoomListItem[] }>(
      p1,
      "room:list",
    );
    expect(initialList.ok).toBe(true);
    expect(initialList.rooms.some((r) => r.roomCode === "MAIN" && r.isDefault)).toBe(true);

    // Join default room MAIN without creating it; first joiner becomes host automatically
    const s1Promise = waitForState(p1, (s) => s.roomCode === "MAIN" && s.players.length === 1);
    const join1 = await emitAck<AuthSessionAck>(p1, "room:join", {
      roomCode: "MAIN",
      nickname: "一号好友",
    });
    expect(join1.ok).toBe(true);
    const s1 = await s1Promise;
    expect(s1.players[0].isHost).toBe(true);

    // Add a bot (only host can) and verify room:list shows MAIN with 2 players
    const botPromise = waitForState(p1, (s) => s.players.length === 2);
    const botAck = await emitAck<BasicAck>(p1, "room:add_bots", { count: 1 });
    expect(botAck.ok).toBe(true);
    await botPromise;

    // Also create a custom room via p2 and verify both appear with MAIN first
    const createAck = await emitAck<AuthSessionAck>(p2, "room:create", {
      nickname: "二号好友",
      password: "123",
    });
    expect(createAck.ok).toBe(true);

    const updatedList = await emitAck<{ ok: boolean; rooms: RoomListItem[] }>(
      p1,
      "room:list",
    );
    expect(updatedList.rooms).toHaveLength(2);
    expect(updatedList.rooms[0].roomCode).toBe("MAIN");
    expect(updatedList.rooms[0].isDefault).toBe(true);
    expect(updatedList.rooms[0].playerCount).toBe(2);
    expect(updatedList.rooms[0].botCount).toBe(1);
    expect(updatedList.rooms[1].roomCode).toBe(createAck.roomCode);
    expect(updatedList.rooms[1].hasPassword).toBe(true);

    // Leaving MAIN with bots resets MAIN to 0 players rather than deleting it
    const leaveAck = await emitAck<BasicAck>(p1, "room:leave");
    expect(leaveAck.ok).toBe(true);
    const afterLeaveList = await emitAck<{ ok: boolean; rooms: RoomListItem[] }>(
      p1,
      "room:list",
    );
    const mainAfter = afterLeaveList.rooms.find((r) => r.roomCode === "MAIN");
    expect(mainAfter).toBeDefined();
    expect(mainAfter!.playerCount).toBe(0);
    expect(mainAfter!.botCount).toBe(0);
  });
});
