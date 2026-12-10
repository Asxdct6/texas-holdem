import { afterEach, describe, expect, it } from "vitest";
import type { AvailableActions, LlmStatusAck } from "@holdem/shared";
import {
  buildPokerPrompt,
  extractJsonObject,
  LlmConfigStore,
  normalizeLlmDecision,
  type LlmDecisionContext,
} from "../LlmAgent.js";
import { bootServer, emitAck, waitForState } from "./harness.js";

const SAMPLE_AVAIL: AvailableActions = {
  canFold: true,
  canCheck: false,
  canCall: true,
  callAmount: 20,
  canBet: false,
  canRaise: true,
  minBetOrRaiseTo: 40,
  maxBetOrRaiseTo: 980,
  isAllInCall: false,
};

describe("LlmAgent unit helpers", () => {
  const envBackup = { ...process.env };
  afterEach(() => {
    for (const key of [
      "ANTHROPIC_API_KEY",
      "CLAUDE_API_KEY",
      "ANTHROPIC_MODEL",
      "OPENAI_API_KEY",
      "OPENAI_MODEL",
      "OPENAI_BASE_URL",
      "DEEPSEEK_API_KEY",
      "DEEPSEEK_MODEL",
    ]) {
      if (envBackup[key] === undefined) delete process.env[key];
      else process.env[key] = envBackup[key];
    }
  });

  it("reads env config, supports runtime overrides, and never exposes raw keys", () => {
    process.env.OPENAI_API_KEY = "sk-env-secret";
    process.env.DEEPSEEK_API_KEY = "ds-env-secret";
    const store = new LlmConfigStore();

    let status = store.getStatus();
    expect(status.find((s) => s.provider === "claude")?.configured).toBe(false);
    expect(status.find((s) => s.provider === "openai")).toMatchObject({
      configured: true,
      hasEnvKey: true,
      hasOverrideKey: false,
    });
    expect(JSON.stringify(status)).not.toContain("sk-env-secret");
    expect(JSON.stringify(status)).not.toContain("ds-env-secret");

    store.update([
      {
        provider: "claude",
        apiKey: "sk-ant-override",
        model: "claude-sonnet-4-20250514",
        baseUrl: "https://relay.example.com/",
      },
    ]);
    status = store.getStatus();
    expect(status.find((s) => s.provider === "claude")).toMatchObject({
      configured: true,
      hasEnvKey: false,
      hasOverrideKey: true,
      activeBaseUrl: "https://relay.example.com",
    });
    expect(JSON.stringify(status)).not.toContain("sk-ant-override");

    // Clearing override key restores unconfigured state when env is absent
    store.update([{ provider: "claude", apiKey: "" }]);
    expect(store.getStatus().find((s) => s.provider === "claude")?.configured).toBe(false);

    expect(() =>
      store.update([{ provider: "openai", baseUrl: "ftp://bad.example.com" }]),
    ).toThrow(/http/);
  });

  it("extracts JSON from plain, fenced, and reasoning-tagged responses", () => {
    expect(extractJsonObject('{"action":"call","reason":"底池赔率合适"}')).toEqual({
      action: "call",
      reason: "底池赔率合适",
    });
    expect(
      extractJsonObject('```json\n{"action":"raise","amount":90,"reason":"顶对价值加注"}\n```'),
    ).toEqual({
      action: "raise",
      amount: 90,
      reason: "顶对价值加注",
    });
    expect(
      extractJsonObject('<think>分析对手范围...</think>\n{"action":"fold","reason":"弃牌"}'),
    ).toEqual({
      action: "fold",
      reason: "弃牌",
    });
  });

  it("normalizes and validates LLM actions strictly against AvailableActions", () => {
    expect(normalizeLlmDecision({ action: "call" }, SAMPLE_AVAIL)).toEqual({
      type: "call",
      reason: undefined,
    });
    expect(normalizeLlmDecision({ action: "raise", amount: 15 }, SAMPLE_AVAIL)).toEqual({
      type: "raise",
      amount: 40,
      reason: undefined,
    });
    expect(normalizeLlmDecision({ action: "bet", amount: 5000 }, SAMPLE_AVAIL)).toEqual({
      type: "raise",
      amount: 980,
      reason: undefined,
    });
    expect(normalizeLlmDecision({ action: "allin" }, SAMPLE_AVAIL)).toEqual({
      type: "raise",
      amount: 980,
      reason: undefined,
    });
    expect(() => normalizeLlmDecision({ action: "check" }, SAMPLE_AVAIL)).toThrow(/check/);
    expect(() => normalizeLlmDecision({ action: "banana" }, SAMPLE_AVAIL)).toThrow(/无效动作/);
  });

  it("builds poker prompt with only the active LLM's own hole cards", () => {
    const ctx: LlmDecisionContext = {
      provider: "deepseek",
      nickname: "AI-DeepSeek",
      seatIndex: 1,
      holeCards: ["As", "Kd"],
      communityCards: ["Ah", "7c", "2s"],
      street: "flop",
      handNumber: 3,
      smallBlind: 5,
      bigBlind: 10,
      totalPot: 60,
      currentHighestBet: 20,
      dealerSeat: 0,
      sbSeat: 1,
      bbSeat: 0,
      players: [
        {
          playerId: "h1",
          nickname: "Host",
          seatIndex: 0,
          chips: 980,
          currentBet: 20,
          totalBetInHand: 30,
          status: "playing",
          connected: true,
          isHost: true,
          totalBuyIn: 1000,
          hasCards: true,
        },
        {
          playerId: "llm-1",
          nickname: "AI-DeepSeek",
          seatIndex: 1,
          chips: 990,
          currentBet: 0,
          totalBetInHand: 10,
          status: "playing",
          connected: true,
          isHost: false,
          isBot: true,
          llmProvider: "deepseek",
          totalBuyIn: 1000,
          hasCards: true,
          holeCards: ["As", "Kd"],
        },
      ],
      recentLogs: [{ id: "3-1", timestamp: 1, handNumber: 3, text: "Host 下注 20", kind: "action" }],
      avail: SAMPLE_AVAIL,
      chips: 990,
    };
    const prompt = buildPokerPrompt(ctx);
    expect(prompt).toContain("As Kd");
    expect(prompt).toContain("Ah 7c 2s");
    expect(prompt).toContain("Host 下注 20");
    expect(prompt).toContain("raise (total street target 40..980)");
  });
});

describe("RoomManager LLM API players integration", () => {
  let closeServer: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await closeServer?.();
    closeServer = undefined;
  });

  it("lets host configure/add Claude, OpenAI, and DeepSeek, runs separate LLM decider, and falls back safely on API error", async () => {
    const seenCalls: Array<{ provider: string; nickname: string; holeCards: string[] }> = [];
    const srv = await bootServer({
      botDelayMs: 10,
      nextHandDelayMs: 5000,
      llmDecider: async (ctx) => {
        seenCalls.push({
          provider: ctx.provider,
          nickname: ctx.nickname,
          holeCards: [...ctx.holeCards],
        });
        // Verify anti-cheat: opponent hole cards are never exposed in ctx.players
        for (const p of ctx.players) {
          if (p.seatIndex !== ctx.seatIndex) {
            expect(p.holeCards).toBeUndefined();
          }
        }
        // Simulate DeepSeek API throwing an error to verify safe check/fold fallback (never BotPlayer)
        if (ctx.provider === "deepseek") {
          throw new Error("模拟 API 限流 429");
        }
        if (ctx.avail.canCheck) return { type: "check" };
        if (ctx.avail.canCall) return { type: "call" };
        return { type: "fold" };
      },
    });
    closeServer = srv.close;

    const host = await srv.connect();
    const guest = await srv.connect();

    expect(
      (await emitAck(host.socket, "room:create", { nickname: "Host" })).ok,
    ).toBe(true);
    const roomCode = host.state.roomCode;
    expect(
      (await emitAck(guest.socket, "room:join", { roomCode, nickname: "Guest" })).ok,
    ).toBe(true);

    // Non-host cannot configure or add LLM players
    const guestAdd = await emitAck(guest.socket, "room:add_llm_agents", {
      providers: ["claude"],
    });
    expect(guestAdd.ok).toBe(false);

    // Missing API key is rejected cleanly
    const missingKey = await emitAck(host.socket, "room:add_llm_agents", {
      providers: ["claude"],
    });
    expect(missingKey.ok).toBe(false);
    expect(missingKey.error).toContain("Claude");

    // Host configures keys and adds Claude, OpenAI, DeepSeek
    const addRes = await emitAck<LlmStatusAck>(host.socket, "room:add_llm_agents", {
      providers: ["claude", "openai", "deepseek"],
      configs: [
        { provider: "claude", apiKey: "test-claude-key" },
        { provider: "openai", apiKey: "test-openai-key" },
        { provider: "deepseek", apiKey: "test-deepseek-key" },
      ],
    });
    expect(addRes.ok).toBe(true);
    expect(addRes.providers?.every((p) => p.configured)).toBe(true);

    const statusRes = await emitAck<LlmStatusAck>(host.socket, "room:get_llm_status", {});
    expect(statusRes.ok).toBe(true);
    expect(JSON.stringify(statusRes)).not.toContain("test-claude-key");

    const seatedState = await waitForState(
      host,
      (s) => s.players.some((p) => p.llmProvider === "deepseek"),
    );
    expect(seatedState.players.map((p) => p.nickname)).toEqual(
      expect.arrayContaining(["AI-Claude", "AI-OpenAI", "AI-DeepSeek"]),
    );

    // Start hand and let LLM players act (human folds/checks as needed until LLM calls happen)
    expect((await emitAck(host.socket, "game:start", { afterHand: 0 })).ok).toBe(true);

    // Drive human turns until DeepSeek has been invoked and logged its fallback, or hand ends
    for (let step = 0; step < 30; step++) {
      const s = host.state;
      if (s.logs.some((l) => l.text.includes("AI-DeepSeek API 异常"))) break;
      if (s.street === "showdown" || s.street === "waiting") break;
      if (s.availableActions) {
        const actType = s.availableActions.canCheck ? "check" : "call";
        await emitAck(host.socket, "game:action", { type: actType, turnSeq: s.turnSeq });
      } else if (guest.state.availableActions) {
        const gs = guest.state;
        const actType = gs.availableActions!.canCheck ? "check" : "call";
        await emitAck(guest.socket, "game:action", { type: actType, turnSeq: gs.turnSeq });
      }
      await new Promise((r) => setTimeout(r, 40));
    }

    await waitForState(
      host,
      (s) => s.logs.some((l) => l.text.includes("AI-DeepSeek API 异常")),
      5000,
    );

    expect(seenCalls.length).toBeGreaterThan(0);
    for (const c of seenCalls) {
      expect(c.holeCards).toHaveLength(2);
    }
    const dsLog = host.state.logs.find((l) => l.text.includes("AI-DeepSeek API 异常"));
    expect(dsLog?.text).toContain("模拟 API 限流 429");
  });
});
