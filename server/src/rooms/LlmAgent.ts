import type {
  ActionLogEntry,
  ActionType,
  AvailableActions,
  Card,
  LlmConfigInput,
  LlmProvider,
  LlmProviderStatus,
  PublicPlayerView,
  Street,
} from "@holdem/shared";

export const LLM_PROVIDERS: readonly LlmProvider[] = ["claude", "openai", "deepseek"];

interface ProviderSpec {
  provider: LlmProvider;
  label: string;
  defaultNickname: string;
  envKeys: string[];
  envModels: string[];
  envBaseUrls: string[];
  defaultModel: string;
  defaultBaseUrl: string;
}

const PROVIDER_SPECS: Record<LlmProvider, ProviderSpec> = {
  claude: {
    provider: "claude",
    label: "Claude",
    defaultNickname: "AI-Claude",
    envKeys: ["ANTHROPIC_API_KEY", "CLAUDE_API_KEY"],
    envModels: ["ANTHROPIC_MODEL", "CLAUDE_MODEL"],
    envBaseUrls: ["ANTHROPIC_BASE_URL", "CLAUDE_BASE_URL"],
    defaultModel: "claude-haiku-5-5",
    defaultBaseUrl: "https://api.anthropic.com",
  },
  openai: {
    provider: "openai",
    label: "OpenAI",
    defaultNickname: "AI-OpenAI",
    envKeys: ["OPENAI_API_KEY"],
    envModels: ["OPENAI_MODEL"],
    envBaseUrls: ["OPENAI_BASE_URL"],
    defaultModel: "gpt-6-luna",
    defaultBaseUrl: "https://api.openai.com/v1",
  },
  deepseek: {
    provider: "deepseek",
    label: "DeepSeek",
    defaultNickname: "AI-DeepSeek",
    envKeys: ["DEEPSEEK_API_KEY"],
    envModels: ["DEEPSEEK_MODEL"],
    envBaseUrls: ["DEEPSEEK_BASE_URL"],
    defaultModel: "deepseek-flash",
    defaultBaseUrl: "https://api.deepseek.com",
  },
};

export function isLlmProvider(value: unknown): value is LlmProvider {
  return value === "claude" || value === "openai" || value === "deepseek";
}

export function llmDefaultNickname(provider: LlmProvider): string {
  return PROVIDER_SPECS[provider].defaultNickname;
}

export function llmProviderLabel(provider: LlmProvider): string {
  return PROVIDER_SPECS[provider].label;
}

function firstEnv(names: string[]): string | undefined {
  for (const name of names) {
    const v = process.env[name]?.trim();
    if (v) return v;
  }
  return undefined;
}

interface ProviderOverride {
  apiKey?: string;
  model?: string;
  baseUrl?: string;
}

/**
 * Holds optional host-provided runtime overrides for Claude / OpenAI / DeepSeek on top of
 * environment variables. API keys are kept strictly in server memory and never echoed back.
 */
export class LlmConfigStore {
  private overrides = new Map<LlmProvider, ProviderOverride>();

  public update(inputs: LlmConfigInput[]): void {
    for (const input of inputs) {
      if (!isLlmProvider(input?.provider)) continue;
      const cur: ProviderOverride = { ...(this.overrides.get(input.provider) ?? {}) };

      if (input.apiKey !== undefined) {
        const key = input.apiKey.trim();
        if (key === "") delete cur.apiKey;
        else cur.apiKey = key;
      }
      if (input.model !== undefined) {
        const model = input.model.trim();
        if (model === "") delete cur.model;
        else cur.model = model;
      }
      if (input.baseUrl !== undefined) {
        const rawUrl = input.baseUrl.trim().replace(/\/+$/, "");
        if (rawUrl === "") {
          delete cur.baseUrl;
        } else {
          let parsed: URL;
          try {
            parsed = new URL(rawUrl);
          } catch {
            throw new Error(`${PROVIDER_SPECS[input.provider].label} Base URL 格式无效`);
          }
          if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            throw new Error(`${PROVIDER_SPECS[input.provider].label} Base URL 仅支持 http/https`);
          }
          cur.baseUrl = rawUrl;
        }
      }

      if (!cur.apiKey && !cur.model && !cur.baseUrl) {
        this.overrides.delete(input.provider);
      } else {
        this.overrides.set(input.provider, cur);
      }
    }
  }

  public resolve(provider: LlmProvider): {
    apiKey?: string;
    model: string;
    baseUrl: string;
  } {
    const spec = PROVIDER_SPECS[provider];
    const ov = this.overrides.get(provider);
    const apiKey = ov?.apiKey || firstEnv(spec.envKeys);
    const model = ov?.model || firstEnv(spec.envModels) || spec.defaultModel;
    const baseUrl = (
      ov?.baseUrl ||
      firstEnv(spec.envBaseUrls) ||
      spec.defaultBaseUrl
    ).replace(/\/+$/, "");
    return { apiKey, model, baseUrl };
  }

  public getStatus(): LlmProviderStatus[] {
    return LLM_PROVIDERS.map((provider) => {
      const spec = PROVIDER_SPECS[provider];
      const ov = this.overrides.get(provider);
      const hasEnvKey = Boolean(firstEnv(spec.envKeys));
      const hasOverrideKey = Boolean(ov?.apiKey);
      const resolved = this.resolve(provider);
      return {
        provider,
        label: spec.label,
        defaultModel: spec.defaultModel,
        defaultBaseUrl: spec.defaultBaseUrl,
        configured: hasEnvKey || hasOverrideKey,
        hasEnvKey,
        hasOverrideKey,
        activeModel: resolved.model,
        activeBaseUrl: resolved.baseUrl,
      };
    });
  }
}

export interface LlmDecisionContext {
  provider: LlmProvider;
  nickname: string;
  seatIndex: number;
  holeCards: Card[];
  communityCards: Card[];
  street: Street;
  handNumber: number;
  smallBlind: number;
  bigBlind: number;
  totalPot: number;
  currentHighestBet: number;
  dealerSeat: number | null;
  sbSeat: number | null;
  bbSeat: number | null;
  players: PublicPlayerView[];
  recentLogs: ActionLogEntry[];
  avail: AvailableActions;
  chips: number;
}

export interface LlmDecisionResult {
  type: ActionType;
  amount?: number;
  reason?: string;
}

const SYSTEM_PROMPT = `You are an expert No-Limit Texas Hold'em player competing at a live table against human players and other AI models.
Decide the single best legal action based on hand strength, position, pot odds, stack depth (SPR), board texture, and opponent betting history.

Rules:
1. Return ONLY a single valid JSON object (no markdown fences, no extra prose):
   {"action":"fold|check|call|bet|raise","amount":123,"reason":"简短中文思路"}
2. "amount" is REQUIRED only when action is "bet" or "raise", and MUST be an integer representing your TOTAL street bet target between minBetOrRaiseTo and maxBetOrRaiseTo (inclusive). Omit "amount" or set null for fold/check/call.
3. Only choose an action allowed by availableActions.`;

function positionLabel(
  seatIndex: number,
  dealerSeat: number | null,
  sbSeat: number | null,
  bbSeat: number | null,
): string {
  const tags: string[] = [];
  if (seatIndex === dealerSeat) tags.push("BTN");
  if (seatIndex === sbSeat) tags.push("SB");
  if (seatIndex === bbSeat) tags.push("BB");
  return tags.length > 0 ? tags.join("/") : `Seat${seatIndex + 1}`;
}

export function buildPokerPrompt(ctx: LlmDecisionContext): string {
  const me = ctx.players.find((p) => p.seatIndex === ctx.seatIndex);
  const myPos = positionLabel(ctx.seatIndex, ctx.dealerSeat, ctx.sbSeat, ctx.bbSeat);

  const seatLines = ctx.players
    .filter((p) => !p.leaving)
    .map((p) => {
      const pos = positionLabel(p.seatIndex, ctx.dealerSeat, ctx.sbSeat, ctx.bbSeat);
      const selfTag = p.seatIndex === ctx.seatIndex ? " [YOU]" : "";
      const last = p.lastAction ? `, last=${p.lastAction}` : "";
      return `- Seat ${p.seatIndex + 1} (${pos}) ${p.nickname}${selfTag}: chips=${p.chips}, streetBet=${p.currentBet}, totalInHand=${p.totalBetInHand}, status=${p.status}${last}`;
    })
    .join("\n");

  const handLogs = ctx.recentLogs
    .filter((l) => l.handNumber === ctx.handNumber)
    .slice(-14)
    .map((l) => `- ${l.text}`)
    .join("\n");

  const legal: string[] = [];
  if (ctx.avail.canFold) legal.push("fold");
  if (ctx.avail.canCheck) legal.push("check");
  if (ctx.avail.canCall) {
    legal.push(
      `call (additional=${ctx.avail.callAmount}${ctx.avail.isAllInCall ? ", ALL-IN" : ""})`,
    );
  }
  if (ctx.avail.canBet) {
    legal.push(
      `bet (total street target ${ctx.avail.minBetOrRaiseTo}..${ctx.avail.maxBetOrRaiseTo})`,
    );
  }
  if (ctx.avail.canRaise) {
    legal.push(
      `raise (total street target ${ctx.avail.minBetOrRaiseTo}..${ctx.avail.maxBetOrRaiseTo})`,
    );
  }

  return `Hand #${ctx.handNumber} | Street: ${ctx.street} | Blinds: ${ctx.smallBlind}/${ctx.bigBlind}
Your Seat: ${ctx.nickname} (${myPos}), remainingChips=${ctx.chips}, yourStreetBet=${me?.currentBet ?? 0}, yourTotalBetInHand=${me?.totalBetInHand ?? 0}
Your Hole Cards: ${ctx.holeCards.join(" ")}
Community Cards: ${ctx.communityCards.length > 0 ? ctx.communityCards.join(" ") : "(none yet)"}
Total Pot: ${ctx.totalPot} | Current Highest Street Bet: ${ctx.currentHighestBet}

Players at Table:
${seatLines}

Recent Actions This Hand:
${handLogs || "(none yet)"}

Legal Actions Now:
${legal.map((x) => `* ${x}`).join("\n")}

Respond with JSON only.`;
}

/** Strips reasoning tags / markdown code fences and extracts the JSON object containing an action. */
export function extractJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();

  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = fenceMatch ? [fenceMatch[1].trim(), cleaned] : [cleaned];

  for (const text of candidates) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try extracting the outermost JSON object below
    }

    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        const parsed = JSON.parse(text.slice(start, end + 1));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // Continue
      }
    }
  }

  throw new Error("API 返回内容无法解析为 JSON 决策");
}

/** Validates and normalizes a parsed LLM JSON decision against the engine's AvailableActions. */
export function normalizeLlmDecision(
  parsed: Record<string, unknown>,
  avail: AvailableActions,
): LlmDecisionResult {
  const rawAction = String(parsed.action ?? parsed.type ?? "")
    .trim()
    .toLowerCase();
  const reason = typeof parsed.reason === "string" ? parsed.reason.trim().slice(0, 80) : undefined;

  let action: ActionType;
  if (rawAction === "fold" && avail.canFold) {
    action = "fold";
  } else if (rawAction === "check") {
    if (!avail.canCheck) {
      throw new Error("API 选择了 check，但当前需要跟注或弃牌");
    }
    action = "check";
  } else if (rawAction === "call") {
    if (avail.canCall) action = "call";
    else if (avail.canCheck) action = "check";
    else throw new Error("API 选择了 call，但当前无法跟注");
  } else if (rawAction === "bet" || rawAction === "raise" || rawAction === "allin" || rawAction === "all_in") {
    if (avail.canBet) action = "bet";
    else if (avail.canRaise) action = "raise";
    else if (avail.canCall) {
      return { type: "call", reason };
    } else {
      throw new Error(`API 选择了 ${rawAction}，但当前无法下注或加注`);
    }

    const rawAmt =
      rawAction === "allin" || rawAction === "all_in"
        ? avail.maxBetOrRaiseTo
        : Number(parsed.amount);
    const amount = Number.isFinite(rawAmt)
      ? Math.max(avail.minBetOrRaiseTo, Math.min(avail.maxBetOrRaiseTo, Math.round(rawAmt)))
      : avail.minBetOrRaiseTo;
    return { type: action, amount, reason };
  } else {
    throw new Error(`API 返回了无效动作: ${rawAction || "(空)"}`);
  }

  return { type: action, reason };
}

function claudeMessagesUrl(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, "");
  return clean.endsWith("/v1") ? `${clean}/messages` : `${clean}/v1/messages`;
}

function openAiChatUrl(provider: LlmProvider, baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, "");
  if (clean.endsWith("/chat/completions")) return clean;
  if (clean.endsWith("/v1")) return `${clean}/chat/completions`;
  return provider === "deepseek" ? `${clean}/chat/completions` : `${clean}/v1/chat/completions`;
}

async function callClaudeApi(
  apiKey: string,
  model: string,
  baseUrl: string,
  prompt: string,
  signal: AbortSignal,
): Promise<string> {
  const res = await fetch(claudeMessagesUrl(baseUrl), {
    method: "POST",
    signal,
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: 1024,
      temperature: 0.4,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: prompt }],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Claude HTTP ${res.status}${errText ? `: ${errText.slice(0, 140)}` : ""}`);
  }

  const data = (await res.json()) as {
    content?: Array<{ type?: string; text?: string }>;
  };
  const text = data.content?.find((b) => b.type === "text" && typeof b.text === "string")?.text;
  if (!text) throw new Error("Claude 返回内容为空");
  return text;
}

async function callOpenAiCompatibleApi(
  provider: LlmProvider,
  apiKey: string,
  model: string,
  baseUrl: string,
  prompt: string,
  signal: AbortSignal,
): Promise<string> {
  const url = openAiChatUrl(provider, baseUrl);
  const isReasoning = /(?:^|\/)(?:o1|o3|o4|deepseek-reasoner)/i.test(model);

  const send = async (useExtras: boolean) => {
    const body: Record<string, unknown> = {
      model,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ],
      max_tokens: 2048,
    };
    if (!isReasoning) body.temperature = 0.4;
    if (useExtras && !isReasoning) body.response_format = { type: "json_object" };
    if (useExtras && provider === "deepseek") body.reasoning_effort = "low";

    return fetch(url, {
      method: "POST",
      signal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });
  };

  let res = await send(true);
  // Some OpenAI-compatible relays reject response_format; retry once without it on 400.
  if (res.status === 400 && !isReasoning) {
    res = await send(false);
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `${PROVIDER_SPECS[provider].label} HTTP ${res.status}${errText ? `: ${errText.slice(0, 140)}` : ""}`,
    );
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error(`${PROVIDER_SPECS[provider].label} 返回内容为空`);
  return text;
}

export const DEFAULT_LLM_TIMEOUT_MS = 20_000;

/**
 * Calls the configured external LLM API (Claude / OpenAI / DeepSeek) to pick a poker action.
 * Never falls back to heuristic BotPlayer logic; throws on missing key, timeout, or invalid output.
 */
export async function decideLlmAction(
  ctx: LlmDecisionContext,
  configStore: LlmConfigStore,
  options?: { timeoutMs?: number; signal?: AbortSignal },
): Promise<LlmDecisionResult> {
  const { apiKey, model, baseUrl } = configStore.resolve(ctx.provider);
  if (!apiKey) {
    throw new Error(`未配置 ${PROVIDER_SPECS[ctx.provider].label} API Key`);
  }

  const timeoutMs =
    options?.timeoutMs ??
    Math.max(2000, Number(process.env.LLM_TIMEOUT_MS ?? DEFAULT_LLM_TIMEOUT_MS) || DEFAULT_LLM_TIMEOUT_MS);

  const timeoutCtrl = new AbortController();
  const timer = setTimeout(() => timeoutCtrl.abort(new Error("API 请求超时")), timeoutMs);
  const onParentAbort = () => timeoutCtrl.abort(options?.signal?.reason);
  options?.signal?.addEventListener("abort", onParentAbort, { once: true });

  try {
    const prompt = buildPokerPrompt(ctx);
    const rawText =
      ctx.provider === "claude"
        ? await callClaudeApi(apiKey, model, baseUrl, prompt, timeoutCtrl.signal)
        : await callOpenAiCompatibleApi(
            ctx.provider,
            apiKey,
            model,
            baseUrl,
            prompt,
            timeoutCtrl.signal,
          );

    const parsed = extractJsonObject(rawText);
    return normalizeLlmDecision(parsed, ctx.avail);
  } catch (err) {
    if (timeoutCtrl.signal.aborted && !options?.signal?.aborted) {
      throw new Error(`${PROVIDER_SPECS[ctx.provider].label} API 响应超时（>${Math.round(timeoutMs / 1000)}s）`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener("abort", onParentAbort);
  }
}
