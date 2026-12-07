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

  it("supports away mode (暂离游戏): auto-checks when free, folds on bet/raise, skips next hands until returning", async () => {
    const tmpData = mkdtempSync(path.join(tmpdir(), "holdem-away-test-"));
    const { server, io, roomManager, ledger, demos } = await createAppServer({
      auth: false,
      dataDir: tmpData,
      serveClient: false,
      preActionDelayMs: 20,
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
    const p3 = ioc(url, { transports: ["websocket"] });
    sockets.push(p1, p2, p3);
    await Promise.all([
      new Promise<void>((r) => p1.on("connect", r)),
      new Promise<void>((r) => p2.on("connect", r)),
      new Promise<void>((r) => p3.on("connect", r)),
    ]);

    const cAck = await emitAck<AuthSessionAck>(p1, "room:create", {
      nickname: "房主",
      config: { maxPlayers: 6, startingChips: 1000, smallBlind: 5, bigBlind: 10 },
    });
    const code = cAck.roomCode!;
    const j2 = await emitAck<AuthSessionAck>(p2, "room:join", { roomCode: code, nickname: "玩家二" });
    const j3 = await emitAck<AuthSessionAck>(p3, "room:join", { roomCode: code, nickname: "暂离者" });
    expect(j2.ok && j3.ok).toBe(true);

    const byId = new Map<string, Socket>([
      [cAck.playerId!, p1],
      [j2.playerId!, p2],
      [j3.playerId!, p3],
    ]);

    // Start hand #1; everyone checks/calls preflop to reach the flop where all bets start at 0
    let curPromise = waitForState(p1, (s) => s.handNumber === 1 && s.street === "preflop");
    expect((await emitAck<BasicAck>(p1, "game:start")).ok).toBe(true);
    let cur = await curPromise;

    while (cur.street === "preflop" && cur.activeSeat !== null) {
      const active = cur.players.find((p) => p.seatIndex === cur.activeSeat)!;
      const sock = byId.get(active.playerId)!;
      const stateNext = waitForState(p1, (s) => s.turnSeq > cur.turnSeq);
      // Wait for active player's availableActions via their socket, or send call/check safely
      const actionType = active.currentBet < cur.currentHighestBet ? "call" : "check";
      expect((await emitAck<BasicAck>(sock, "game:action", { type: actionType, turnSeq: cur.turnSeq })).ok).toBe(true);
      cur = await stateNext;
    }
    expect(cur.street).toBe("flop");

    // Player 3 ("暂离者") goes away on the flop
    const awayPromise = waitForState(p1, (s) =>
      s.players.some((p) => p.playerId === j3.playerId && p.away === true),
    );
    expect((await emitAck<BasicAck>(p3, "game:set_away", { away: true })).ok).toBe(true);
    cur = await awayPromise;

    // Play out the flop: check for active humans, expect j3 auto-checks if reached with 0 bet,
    // and once another human bets, j3 auto-folds on their next turn.
    let p3AutoChecked = false;
    let betPlaced = false;
    while (cur.street === "flop") {
      if (cur.activeSeat === null) break;
      const active = cur.players.find((p) => p.seatIndex === cur.activeSeat)!;
      if (active.playerId === j3.playerId) {
        const prevSeq = cur.turnSeq;
        cur = await waitForState(p1, (s) => s.turnSeq > prevSeq);
        const updatedP3 = cur.players.find((p) => p.playerId === j3.playerId)!;
        if (!betPlaced) {
          expect(updatedP3.status).toBe("playing");
          expect(updatedP3.lastAction).toBe("过牌");
          p3AutoChecked = true;
        } else {
          expect(updatedP3.status).toBe("folded");
        }
        continue;
      }
      const sock = byId.get(active.playerId)!;
      const nextP = waitForState(p1, (s) => s.turnSeq > cur.turnSeq);
      if (!betPlaced && cur.currentHighestBet === 0 && (p3AutoChecked || cur.players.find((p) => p.playerId === j3.playerId)!.status === "playing")) {
        // Place a bet once on flop (or after p3 checked / before p3 acts again) so p3 faces a bet or p1/p2 wrap flop
        if (p3AutoChecked || active.seatIndex < cur.players.find((p) => p.playerId === j3.playerId)!.seatIndex) {
          betPlaced = true;
          expect((await emitAck<BasicAck>(sock, "game:action", { type: "bet", amount: 20, turnSeq: cur.turnSeq })).ok).toBe(true);
        } else {
          expect((await emitAck<BasicAck>(sock, "game:action", { type: "check", turnSeq: cur.turnSeq })).ok).toBe(true);
        }
      } else {
        const actType = active.currentBet < cur.currentHighestBet ? "call" : "check";
        expect((await emitAck<BasicAck>(sock, "game:action", { type: actType, turnSeq: cur.turnSeq })).ok).toBe(true);
      }
      cur = await nextP;
    }

    // Finish hand #1 to showdown by checking/folding remaining streets if needed
    while (cur.street !== "showdown" && cur.street !== "waiting") {
      if (cur.activeSeat === null) {
        cur = await waitForState(p1, (s) => s.street === "showdown" || s.activeSeat !== null);
        continue;
      }
      const active = cur.players.find((p) => p.seatIndex === cur.activeSeat)!;
      if (active.playerId === j3.playerId) {
        const prevSeq = cur.turnSeq;
        cur = await waitForState(p1, (s) => s.turnSeq > prevSeq);
        continue;
      }
      const sock = byId.get(active.playerId)!;
      const nextP = waitForState(p1, (s) => s.turnSeq > cur.turnSeq);
      // Bet on turn if bet wasn't faced yet so j3 definitely faces a bet and folds
      if (!betPlaced && cur.currentHighestBet === 0) {
        betPlaced = true;
        expect((await emitAck<BasicAck>(sock, "game:action", { type: "bet", amount: 20, turnSeq: cur.turnSeq })).ok).toBe(true);
      } else {
        const actType = active.currentBet < cur.currentHighestBet ? "call" : "check";
        expect((await emitAck<BasicAck>(sock, "game:action", { type: actType, turnSeq: cur.turnSeq })).ok).toBe(true);
      }
      cur = await nextP;
    }
    expect(betPlaced).toBe(true);
    expect(cur.players.find((p) => p.playerId === j3.playerId)!.status).toBe("folded");

    // Start hand #2 while p3 is still away -> p3 must NOT be dealt cards
    const h2Promise = waitForState(p1, (s) => s.handNumber === 2 && s.street === "preflop");
    expect((await emitAck<BasicAck>(p1, "game:start", { afterHand: 1 })).ok).toBe(true);
    const h2 = await h2Promise;
    const p3InH2 = h2.players.find((p) => p.playerId === j3.playerId)!;
    expect(p3InH2.away).toBe(true);
    expect(p3InH2.status).toBe("sitting_out");
    expect(p3InH2.hasCards).toBe(false);

    // P2 folds in hand #2 so hand #2 ends, then p3 clicks "回到游戏" and gets dealt in hand #3
    const h2Active = h2.players.find((p) => p.seatIndex === h2.activeSeat)!;
    const showdown2 = waitForState(p1, (s) => s.handNumber === 2 && s.street === "showdown");
    expect((await emitAck<BasicAck>(byId.get(h2Active.playerId)!, "game:action", { type: "fold", turnSeq: h2.turnSeq })).ok).toBe(true);
    await showdown2;

    const backPromise = waitForState(p1, (s) =>
      s.players.some((p) => p.playerId === j3.playerId && !p.away && p.status === "sitting"),
    );
    expect((await emitAck<BasicAck>(p3, "game:set_away", { away: false })).ok).toBe(true);
    await backPromise;

    const h3Promise = waitForState(p1, (s) => s.handNumber === 3 && s.street === "preflop");
    expect((await emitAck<BasicAck>(p1, "game:start", { afterHand: 2 })).ok).toBe(true);
    const h3 = await h3Promise;
    const p3InH3 = h3.players.find((p) => p.playerId === j3.playerId)!;
    expect(p3InH3.away).toBeUndefined();
    expect(p3InH3.status).toBe("playing");
    expect(p3InH3.hasCards).toBe(true);
  }, 15000);

  it("supports manual show-hand (展示手牌) after folding or winning uncontested without leaking mid-hand", async () => {
    const tmpData = mkdtempSync(path.join(tmpdir(), "holdem-reveal-test-"));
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
    const p3 = ioc(url, { transports: ["websocket"] });
    sockets.push(p1, p2, p3);
    await Promise.all([
      new Promise<void>((r) => p1.on("connect", r)),
      new Promise<void>((r) => p2.on("connect", r)),
      new Promise<void>((r) => p3.on("connect", r)),
    ]);

    const cAck = await emitAck<AuthSessionAck>(p1, "room:create", { nickname: "A" });
    const code = cAck.roomCode!;
    const j2 = await emitAck<AuthSessionAck>(p2, "room:join", { roomCode: code, nickname: "B" });
    const j3 = await emitAck<AuthSessionAck>(p3, "room:join", { roomCode: code, nickname: "C" });
    const byId = new Map<string, Socket>([
      [cAck.playerId!, p1],
      [j2.playerId!, p2],
      [j3.playerId!, p3],
    ]);

    const h1Start = waitForState(p1, (s) => s.handNumber === 1 && s.street === "preflop");
    expect((await emitAck<BasicAck>(p1, "game:start")).ok).toBe(true);
    const s0 = await h1Start;

    // First actor folds mid-hand and queues show-after-hand
    const firstActor = s0.players.find((p) => p.seatIndex === s0.activeSeat)!;
    const firstSock = byId.get(firstActor.playerId)!;
    const afterFirstFold = waitForState(
      firstSock,
      (s) => s.turnSeq > s0.turnSeq && s.players.find((p) => p.playerId === firstActor.playerId)?.status === "folded",
    );
    expect((await emitAck<BasicAck>(firstSock, "game:action", { type: "fold", turnSeq: s0.turnSeq })).ok).toBe(true);
    const sAfterFold = await afterFirstFold;

    const myFoldedCards = sAfterFold.players.find((p) => p.playerId === firstActor.playerId)!.holeCards;
    expect(myFoldedCards).toHaveLength(2);

    // Queue reveal while hand is still active
    const selfQueuedP = waitForState(firstSock, (s) =>
      Boolean(s.players.find((p) => p.playerId === firstActor.playerId)?.showCards),
    );
    expect((await emitAck<BasicAck>(firstSock, "game:reveal_hand", { reveal: true })).ok).toBe(true);
    await selfQueuedP;

    // Anti-cheat: second actor still MUST NOT see firstActor's cards mid-hand
    const secondActor = sAfterFold.players.find((p) => p.seatIndex === sAfterFold.activeSeat)!;
    const secondSock = byId.get(secondActor.playerId)!;
    const oppCardsMidHand = (
      await new Promise<RoomStateView>((resolve) => {
        // Trigger a read via preAction no-op or wait briefly if already latest; simply check current state
        secondSock.emit("game:preaction", { preAction: null }, () => {});
        secondSock.once("room:state", resolve);
      })
    ).players.find((p) => p.playerId === firstActor.playerId);
    expect(oppCardsMidHand?.holeCards).toBeUndefined();
    expect(oppCardsMidHand?.showCards).toBeUndefined();

    // Second actor also folds -> uncontested win for remaining survivor (showdown)
    const showdownP = waitForState(secondSock, (s) => s.street === "showdown");
    expect((await emitAck<BasicAck>(secondSock, "game:action", { type: "fold", turnSeq: sAfterFold.turnSeq })).ok).toBe(true);
    const showdownView = await showdownP;

    // Now everyone sees firstActor's queued folded cards!
    expect(showdownView.players.find((p) => p.playerId === firstActor.playerId)?.holeCards).toEqual(myFoldedCards);

    // Meanwhile the uncontested winner's cards are still hidden until they manually click "展示手牌"
    const winnerId = showdownView.showdownResults![0].winnerIds[0];
    expect(showdownView.players.find((p) => p.playerId === winnerId)?.holeCards).toBeUndefined();

    const winnerSock = byId.get(winnerId)!;
    const winnerRevealedP = waitForState(secondSock, (s) =>
      Boolean(s.players.find((p) => p.playerId === winnerId)?.holeCards?.length),
    );
    expect((await emitAck<BasicAck>(winnerSock, "game:reveal_hand", { reveal: true })).ok).toBe(true);
    const revealedView = await winnerRevealedP;
    expect(revealedView.players.find((p) => p.playerId === winnerId)?.holeCards).toHaveLength(2);
    expect(revealedView.players.find((p) => p.playerId === winnerId)?.showCards).toBe(true);
  });

  it("auto-concludes match with celebration when only one survivor has chips left (instead of stalling) and supports manual game:end_match without celebration", async () => {
    const tmpData = mkdtempSync(path.join(tmpdir(), "holdem-match-end-"));
    const { server, io, roomManager, ledger, demos } = await createAppServer({
      auth: false,
      dataDir: tmpData,
      serveClient: false,
      nextHandDelayMs: 40,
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

    // 1) Test manual host game:end_match mid-hand: returns uncommitted pot chips, celebrate === false
    const cAck = await emitAck<AuthSessionAck>(p1, "room:create", {
      nickname: "房主甲",
      config: {
        maxPlayers: 6,
        startingChips: 100,
        smallBlind: 10,
        bigBlind: 20,
        allowRebuy: false,
      },
    });
    const code = cAck.roomCode!;
    const j2 = await emitAck<AuthSessionAck>(p2, "room:join", {
      roomCode: code,
      nickname: "玩家乙",
    });
    const byId = new Map<string, Socket>([
      [cAck.playerId!, p1],
      [j2.playerId!, p2],
    ]);

    const h1 = waitForState(p1, (s) => s.handNumber === 1 && s.street === "preflop");
    expect((await emitAck<BasicAck>(p1, "game:start")).ok).toBe(true);
    await h1;

    const endP = waitForState(p1, (s) => Boolean(s.matchResult));
    expect((await emitAck<BasicAck>(p1, "game:end_match")).ok).toBe(true);
    const manualEnded = await endP;
    expect(manualEnded.phase).toBe("lobby");
    expect(manualEnded.street).toBe("waiting");
    expect(manualEnded.matchResult?.reason).toBe("host_ended");
    expect(manualEnded.matchResult?.celebrate).toBe(false);
    expect(manualEnded.matchResult?.standings).toHaveLength(2);
    const totalManualChips = manualEnded.matchResult!.standings.reduce(
      (sum, r) => sum + r.finalChips,
      0,
    );
    expect(totalManualChips).toBe(200);

    // Reset via game:stop clears matchResult
    const resetP = waitForState(p1, (s) => !s.matchResult && s.handNumber === 0);
    expect((await emitAck<BasicAck>(p1, "game:stop")).ok).toBe(true);
    await resetP;

    // 2) Test automatic last_survivor settlement when one player wins all chips (SB=50, BB=100, start=100 -> all-in on blind post or single call!)
    expect(
      (
        await emitAck<BasicAck>(p1, "room:update_config", {
          config: { smallBlind: 50, bigBlind: 100, startingChips: 100, allowRebuy: false },
        })
      ).ok,
    ).toBe(true);

    let latestAuto: RoomStateView | undefined;
    const onAutoState = (s: RoomStateView) => {
      latestAuto = s;
    };
    p1.on("room:state", onAutoState);

    const startFresh = waitForState(p1, (s) => s.handNumber === 1 && s.street === "preflop");
    expect((await emitAck<BasicAck>(p1, "game:start")).ok).toBe(true);
    let cur = await startFresh;

    const waitNextAuto = (afterSeq: number): Promise<RoomStateView> =>
      new Promise((resolve, reject) => {
        if (latestAuto && (latestAuto.matchResult || latestAuto.turnSeq > afterSeq)) {
          return resolve(latestAuto);
        }
        const t = setTimeout(() => {
          p1.off("room:state", h);
          reject(new Error(`Timed out after turnSeq ${afterSeq}`));
        }, 6000);
        const h = (s: RoomStateView) => {
          if (s.matchResult || s.turnSeq > afterSeq) {
            clearTimeout(t);
            p1.off("room:state", h);
            resolve(s);
          }
        };
        p1.on("room:state", h);
      });

    // With 100 startingChips and 50/100 blinds, SB is already at 50 and BB is already All-in at 100,
    // so SB just calls or waits if all-in; play until matchResult fires (retrying only if exact split pot).
    while (!cur.matchResult) {
      if (cur.street === "preflop" && cur.activeSeat !== null) {
        const actor = cur.players.find((p) => p.seatIndex === cur.activeSeat)!;
        const prevSeq = cur.turnSeq;
        await emitAck<BasicAck>(byId.get(actor.playerId)!, "game:action", {
          type: "call",
          turnSeq: prevSeq,
        });
        cur = await waitNextAuto(prevSeq);
      } else {
        cur = await waitNextAuto(cur.turnSeq);
      }
    }
    p1.off("room:state", onAutoState);
    const autoSettled = cur;
    expect(autoSettled.phase).toBe("lobby");
    expect(autoSettled.street).toBe("waiting");
    expect(autoSettled.matchResult?.reason).toBe("last_survivor");
    expect(autoSettled.matchResult?.celebrate).toBe(true);
    expect(autoSettled.matchResult?.standings[0].finalChips).toBe(200);
    expect(autoSettled.matchResult?.standings[0].netProfit).toBe(100);
    expect(autoSettled.matchResult?.standings[0].isChampion).toBe(true);
    expect(autoSettled.matchResult?.standings[1].finalChips).toBe(0);
    expect(autoSettled.matchResult?.standings[1].netProfit).toBe(-100);
    expect(autoSettled.matchResult?.standings[0].handsWon).toBeGreaterThanOrEqual(1);
  }, 15000);

  it("lets host use away mode (暂离), keeps eliminated bots from blocking sole-survivor settlement under allowRebuy=true, and settles when busted loser leaves", async () => {
    const tmpData = mkdtempSync(path.join(tmpdir(), "holdem-sole-bots-test-"));
    const { server, io, roomManager, ledger, demos } = await createAppServer({
      auth: false,
      dataDir: tmpData,
      serveClient: false,
      botDelayMs: 15,
      preActionDelayMs: 15,
      nextHandDelayMs: 250,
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

    // Case A: allowRebuy=true (default) + 1 human + 1 bot -> eliminating bot still settles as sole survivor!
    const cAck = await emitAck<AuthSessionAck>(p1, "room:create", {
      nickname: "房主测试",
      config: {
        maxPlayers: 6,
        startingChips: 100,
        smallBlind: 50,
        bigBlind: 100,
        allowRebuy: true,
      },
    });
    expect(cAck.ok).toBe(true);
    expect((await emitAck<BasicAck>(p1, "room:add_bots", { count: 1 })).ok).toBe(true);

    // Host goes away and back pre-game cleanly
    expect((await emitAck<BasicAck>(p1, "game:set_away", { away: true })).ok).toBe(true);
    expect((await emitAck<BasicAck>(p1, "game:set_away", { away: false })).ok).toBe(true);

    let latestBotState: RoomStateView | undefined;
    const onBotRoomState = (s: RoomStateView) => {
      latestBotState = s;
    };
    p1.on("room:state", onBotRoomState);

    expect((await emitAck<BasicAck>(p1, "game:start")).ok).toBe(true);
    let botState = await new Promise<RoomStateView>((resolve) => {
      const check = () => {
        if (latestBotState && latestBotState.handNumber >= 1) return resolve(latestBotState);
        p1.once("room:state", () => setImmediate(check));
      };
      check();
    });

    const waitNextBotState = (afterSeq: number): Promise<RoomStateView> =>
      new Promise((resolve, reject) => {
        if (latestBotState && (latestBotState.matchResult || latestBotState.turnSeq > afterSeq)) {
          return resolve(latestBotState);
        }
        const t = setTimeout(() => {
          p1.off("room:state", h);
          reject(new Error(`Timed out after turnSeq ${afterSeq}`));
        }, 6000);
        const h = (s: RoomStateView) => {
          if (s.matchResult || s.turnSeq > afterSeq) {
            clearTimeout(t);
            p1.off("room:state", h);
            resolve(s);
          }
        };
        p1.on("room:state", h);
      });

    while (!botState.matchResult) {
      if (botState.street === "preflop" && botState.activeSeat === 0 && botState.availableActions) {
        const prevSeq = botState.turnSeq;
        await emitAck<BasicAck>(p1, "game:action", { type: "call", turnSeq: prevSeq });
        botState = await waitNextBotState(prevSeq);
      } else {
        botState = await waitNextBotState(botState.turnSeq);
      }
    }
    p1.off("room:state", onBotRoomState);
    expect(botState.matchResult.reason).toBe("last_survivor");
    expect(botState.matchResult.celebrate).toBe(true);
    expect(botState.matchResult.standings).toHaveLength(2);

    // Case B: two humans where loser leaves immediately after busting at showdown -> remaining winner still gets settlement
    const c2 = await emitAck<AuthSessionAck>(p2, "room:create", {
      nickname: "房主胜者",
      config: {
        maxPlayers: 4,
        startingChips: 100,
        smallBlind: 50,
        bigBlind: 100,
        allowRebuy: false,
      },
    });
    expect(c2.ok).toBe(true);

    const p3 = ioc(url, { transports: ["websocket"] });
    sockets.push(p3);
    await new Promise<void>((r) => p3.on("connect", r));
    const j3 = await emitAck<AuthSessionAck>(p3, "room:join", {
      roomCode: c2.roomCode!,
      nickname: "出局即走",
    });
    expect(j3.ok).toBe(true);

    const bySock = new Map<string, Socket>([
      [c2.playerId!, p2],
      [j3.playerId!, p3],
    ]);

    const sH1 = waitForState(p2, (s) => s.handNumber === 1 && s.street === "preflop");
    expect((await emitAck<BasicAck>(p2, "game:start")).ok).toBe(true);
    let cur2 = await sH1;

    while (cur2.street !== "showdown" && !cur2.matchResult) {
      if (cur2.activeSeat !== null) {
        const actor = cur2.players.find((p) => p.seatIndex === cur2.activeSeat)!;
        const nextP = waitForState(p2, (s) => s.turnSeq > cur2.turnSeq || s.street === "showdown" || Boolean(s.matchResult));
        await emitAck<BasicAck>(bySock.get(actor.playerId)!, "game:action", {
          type: "call",
          turnSeq: cur2.turnSeq,
        });
        cur2 = await nextP;
      } else {
        cur2 = await waitForState(p2, (s) => s.turnSeq > cur2.turnSeq || s.street === "showdown" || Boolean(s.matchResult));
      }
    }

    // If not a split pot, one player has 0 chips; make loser leave during showdown window!
    const busted = cur2.players.find((p) => p.chips === 0);
    const survivor = cur2.players.find((p) => p.chips > 0);
    if (busted && survivor && !cur2.matchResult) {
      const survivorSock = bySock.get(survivor.playerId)!;
      let latestMatch: RoomStateView | undefined;
      const onState = (s: RoomStateView) => {
        if (s.matchResult) latestMatch = s;
      };
      survivorSock.on("room:state", onState);
      await emitAck<BasicAck>(bySock.get(busted.playerId)!, "room:leave");
      const settled =
        latestMatch ?? (await waitForState(survivorSock, (s) => Boolean(s.matchResult)));
      survivorSock.off("room:state", onState);
      expect(settled.matchResult?.reason).toBe("last_survivor");
      expect(settled.matchResult?.standings).toHaveLength(2);
    }
  }, 20000);

  it("triggers settlement immediately whenever ANY single player busts out even in a 3+ player table", async () => {
    const tmpData = mkdtempSync(path.join(tmpdir(), "holdem-any-bust-test-"));
    const { server, io, roomManager, ledger, demos } = await createAppServer({
      auth: false,
      dataDir: tmpData,
      serveClient: false,
      botDelayMs: 15,
      nextHandDelayMs: 50,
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
    const p3 = ioc(url, { transports: ["websocket"] });
    sockets.push(p1, p2, p3);
    await Promise.all([
      new Promise<void>((r) => p1.on("connect", r)),
      new Promise<void>((r) => p2.on("connect", r)),
      new Promise<void>((r) => p3.on("connect", r)),
    ]);

    const cAck = await emitAck<AuthSessionAck>(p1, "room:create", {
      nickname: "一号",
      config: {
        maxPlayers: 6,
        startingChips: 100,
        smallBlind: 50,
        bigBlind: 100,
        allowRebuy: false,
      },
    });
    const code = cAck.roomCode!;
    const j2 = await emitAck<AuthSessionAck>(p2, "room:join", { roomCode: code, nickname: "二号" });
    const j3 = await emitAck<AuthSessionAck>(p3, "room:join", { roomCode: code, nickname: "三号" });
    const bySock = new Map<string, Socket>([
      [cAck.playerId!, p1],
      [j2.playerId!, p2],
      [j3.playerId!, p3],
    ]);

    let latest3: RoomStateView | undefined;
    const onState3 = (s: RoomStateView) => {
      latest3 = s;
    };
    p1.on("room:state", onState3);

    const start3P = waitForState(p1, (s) => s.handNumber >= 1 && s.street === "preflop");
    expect((await emitAck<BasicAck>(p1, "game:start")).ok).toBe(true);
    let cur = await start3P;

    const waitNext3 = (afterSeq: number): Promise<RoomStateView> =>
      new Promise((resolve, reject) => {
        if (latest3 && (latest3.matchResult || latest3.turnSeq > afterSeq)) {
          return resolve(latest3);
        }
        const t = setTimeout(() => {
          p1.off("room:state", h);
          reject(new Error(`Timed out after turnSeq ${afterSeq}`));
        }, 6000);
        const h = (s: RoomStateView) => {
          if (s.matchResult || s.turnSeq > afterSeq) {
            clearTimeout(t);
            p1.off("room:state", h);
            resolve(s);
          }
        };
        p1.on("room:state", h);
      });

    // Dealer folds preflop so SB (50) and BB (100, already all-in) fight; one busts while Dealer keeps 100!
    while (!cur.matchResult) {
      if (cur.street === "preflop" && cur.activeSeat !== null) {
        const actor = cur.players.find((p) => p.seatIndex === cur.activeSeat)!;
        const prevSeq = cur.turnSeq;
        const actionType =
          actor.seatIndex === cur.dealerSeat
            ? "fold"
            : actor.currentBet < cur.currentHighestBet
              ? "call"
              : "check";
        await emitAck<BasicAck>(bySock.get(actor.playerId)!, "game:action", {
          type: actionType,
          turnSeq: prevSeq,
        });
        cur = await waitNext3(prevSeq);
      } else {
        cur = await waitNext3(cur.turnSeq);
      }
    }
    p1.off("room:state", onState3);

    expect(cur.matchResult.reason).toBe("player_busted");
    expect(cur.matchResult.celebrate).toBe(true);
    expect(cur.matchResult.standings.some((r) => r.finalChips <= 0)).toBe(true);
    expect(cur.matchResult.standings.filter((r) => r.finalChips > 0).length).toBe(2);
  }, 20000);
});
