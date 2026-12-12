import { useEffect, useState } from "react";
import { Check, ChevronDown, ChevronUp, KeyRound, Sparkles, X } from "lucide-react";
import type {
  AddLlmAgentsPayload,
  LlmConfigInput,
  LlmProvider,
  LlmProviderStatus,
} from "@holdem/shared";

interface LlmAgentsModalProps {
  emptySeatCount: number;
  onFetchStatus: () => Promise<LlmProviderStatus[] | null>;
  onSaveConfig: (configs: LlmConfigInput[]) => Promise<LlmProviderStatus[] | null>;
  onAddAgents: (payload: AddLlmAgentsPayload) => Promise<boolean>;
  onClose: () => void;
}

interface DraftFields {
  apiKey: string;
  clearKey: boolean;
  model: string;
  baseUrl: string;
}

const PROVIDER_ACCENTS: Record<
  LlmProvider,
  { badge: string; border: string; hint: string }
> = {
  claude: {
    badge: "bg-orange-500/20 text-orange-300 border-orange-500/40",
    border: "border-orange-500/40",
    hint: "环境变量 ANTHROPIC_API_KEY",
  },
  openai: {
    badge: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
    border: "border-emerald-500/40",
    hint: "环境变量 OPENAI_API_KEY",
  },
  deepseek: {
    badge: "bg-sky-500/20 text-sky-300 border-sky-500/40",
    border: "border-sky-500/40",
    hint: "环境变量 DEEPSEEK_API_KEY",
  },
};

export function LlmAgentsModal({
  emptySeatCount,
  onFetchStatus,
  onSaveConfig,
  onAddAgents,
  onClose,
}: LlmAgentsModalProps) {
  const [statuses, setStatuses] = useState<LlmProviderStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [selected, setSelected] = useState<Record<LlmProvider, boolean>>({
    claude: true,
    openai: true,
    deepseek: true,
  });
  const [expanded, setExpanded] = useState<Record<LlmProvider, boolean>>({
    claude: false,
    openai: false,
    deepseek: false,
  });
  const [drafts, setDrafts] = useState<Record<LlmProvider, DraftFields>>({
    claude: { apiKey: "", clearKey: false, model: "", baseUrl: "" },
    openai: { apiKey: "", clearKey: false, model: "", baseUrl: "" },
    deepseek: { apiKey: "", clearKey: false, model: "", baseUrl: "" },
  });

  const applyStatuses = (list: LlmProviderStatus[]) => {
    setStatuses(list);
    setDrafts((prev) => {
      const next = { ...prev };
      for (const s of list) {
        next[s.provider] = {
          apiKey: "",
          clearKey: false,
          model: s.activeModel,
          baseUrl: s.activeBaseUrl,
        };
      }
      return next;
    });
  };

  useEffect(() => {
    let active = true;
    void onFetchStatus().then((list) => {
      if (!active) return;
      if (list) {
        applyStatuses(list);
        // Auto-select already-configured providers when at least one is configured
        const anyConfigured = list.some((s) => s.configured);
        if (anyConfigured) {
          setSelected({
            claude: list.find((s) => s.provider === "claude")?.configured ?? false,
            openai: list.find((s) => s.provider === "openai")?.configured ?? false,
            deepseek: list.find((s) => s.provider === "deepseek")?.configured ?? false,
          });
        }
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
    // Run once on modal open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const buildConfigs = (): LlmConfigInput[] => {
    return statuses.map((s) => {
      const d = drafts[s.provider];
      const out: LlmConfigInput = { provider: s.provider };
      if (d.clearKey) {
        out.apiKey = "";
      } else if (d.apiKey.trim()) {
        out.apiKey = d.apiKey.trim();
      }
      if (d.model.trim() !== s.activeModel) {
        out.model = d.model.trim();
      }
      if (d.baseUrl.trim() !== s.activeBaseUrl) {
        out.baseUrl = d.baseUrl.trim();
      }
      return out;
    });
  };

  const hasDirtyConfig = statuses.some((s) => {
    const d = drafts[s.provider];
    return (
      d.clearKey ||
      d.apiKey.trim().length > 0 ||
      d.model.trim() !== s.activeModel ||
      d.baseUrl.trim() !== s.activeBaseUrl
    );
  });

  const chosenProviders = statuses
    .map((s) => s.provider)
    .filter((p) => selected[p]);

  const handleSaveOnly = async () => {
    if (submitting) return;
    setSubmitting(true);
    const updated = await onSaveConfig(buildConfigs());
    if (updated) applyStatuses(updated);
    setSubmitting(false);
  };

  const handleAddSelected = async (providersToAdd: LlmProvider[]) => {
    if (submitting || providersToAdd.length === 0 || emptySeatCount <= 0) return;
    setSubmitting(true);
    const ok = await onAddAgents({
      providers: providersToAdd,
      configs: hasDirtyConfig ? buildConfigs() : undefined,
    });
    setSubmitting(false);
    if (ok) onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#040812]/80 backdrop-blur-sm p-3">
      <div className="p3r-glass flex max-h-[92dvh] w-full max-w-lg flex-col rounded-[2px] border border-[#00E5FF]/55 bg-[#081428]/95 shadow-[6px_6px_0_#1E62D0]">
        <div className="flex items-center justify-between border-b border-[#00E5FF]/35 bg-[#040812]/80 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#00E5FF]" />
            <h2 className="p3r-display text-base font-extrabold tracking-wide text-[#F8FAFC]">
              添加 API 玩家（大模型）
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭 API 玩家面板"
            className="rounded-[2px] border border-transparent p-1.5 text-[#7FA1C3] hover:border-[#00E5FF]/50 hover:bg-[#0b1a36] hover:text-[#00E5FF]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 space-y-3 overflow-y-auto p-5 text-sm">
          <p className="text-xs leading-relaxed text-[#7FA1C3]">
            API 玩家每次轮到行动时会直接请求对应大模型接口做独立决策（不走本地 Bot 逻辑）。
            优先读取服务端环境变量，也可在下方展开临时覆盖 Key、模型或代理地址（Key 仅保存在服务端内存）。
          </p>

          {emptySeatCount <= 0 && (
            <div className="border border-[#00E5FF]/50 bg-[#00E5FF]/10 px-3 py-2 text-xs text-[#00E5FF]">
              当前牌桌已满座，可先保存 API 配置，或踢出空位后再添加玩家。
            </div>
          )}

          {loading ? (
            <div className="py-8 text-center text-xs text-[#7FA1C3]">正在读取服务端配置状态…</div>
          ) : (
            <div className="space-y-2.5">
              {statuses.map((st) => {
                const p = st.provider;
                const d = drafts[p];
                const accent = PROVIDER_ACCENTS[p];
                const isSelected = selected[p];
                const isExpanded = expanded[p];
                const effectiveConfigured =
                  d.apiKey.trim().length > 0 || (st.configured && !d.clearKey);

                return (
                  <div
                    key={p}
                    className={`rounded-[2px] border bg-[#040812]/75 transition ${
                      isSelected ? accent.border : "border-[#1E62D0]/45"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          setSelected((prev) => ({ ...prev, [p]: !prev[p] }))
                        }
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[2px] border ${
                            isSelected
                              ? "border-[#00E5FF] bg-[#00E5FF] text-[#040812]"
                              : "border-[#1E62D0]/70 bg-[#0b1a36]"
                          }`}
                        >
                          {isSelected && <Check className="h-3 w-3 stroke-[3]" />}
                        </span>
                        <span
                          className={`shrink-0 rounded-[2px] border px-1.5 py-0.5 text-xs font-bold ${accent.badge}`}
                        >
                          {st.label}
                        </span>
                        <span className="truncate font-mono text-xs text-[#F8FAFC]/85">
                          {d.model || st.activeModel}
                        </span>
                      </button>

                      <div className="flex shrink-0 items-center gap-2">
                        <span
                          className={`rounded-[2px] border px-1.5 py-0.5 text-[10px] font-semibold ${
                            effectiveConfigured
                              ? "border-[#00E5FF]/45 bg-[#00E5FF]/12 text-[#00E5FF]"
                              : "border-[#FF2A54]/45 bg-[#FF2A54]/12 text-[#FF2A54]"
                          }`}
                        >
                          {d.apiKey.trim()
                            ? "待保存新 Key"
                            : st.hasOverrideKey && !d.clearKey
                              ? "临时 Key 已就绪"
                              : st.hasEnvKey && !d.clearKey
                                ? "环境变量已就绪"
                                : "未配置 Key"}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setExpanded((prev) => ({ ...prev, [p]: !prev[p] }))
                          }
                          className="inline-flex items-center gap-1 rounded-[2px] border border-[#1E62D0]/60 bg-[#0b1a36] px-2 py-1 text-[11px] text-[#7FA1C3] hover:border-[#00E5FF] hover:text-[#00E5FF]"
                        >
                          <KeyRound className="h-3 w-3" />
                          配置
                          {isExpanded ? (
                            <ChevronUp className="h-3 w-3" />
                          ) : (
                            <ChevronDown className="h-3 w-3" />
                          )}
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="space-y-2 border-t border-[#1E62D0]/35 px-3.5 py-3 text-xs">
                        <label className="block space-y-1">
                          <div className="flex items-center justify-between text-[#7FA1C3]">
                            <span>API Key（{accent.hint}）</span>
                            {st.hasOverrideKey && !d.clearKey && (
                              <button
                                type="button"
                                onClick={() =>
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [p]: { ...prev[p], apiKey: "", clearKey: true },
                                  }))
                                }
                                className="text-[11px] text-[#FF2A54] hover:underline"
                              >
                                清除临时 Key
                              </button>
                            )}
                          </div>
                          <input
                            type="password"
                            autoComplete="off"
                            value={d.apiKey}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [p]: {
                                  ...prev[p],
                                  apiKey: e.target.value,
                                  clearKey: false,
                                },
                              }))
                            }
                            placeholder={
                              st.configured && !d.clearKey
                                ? "服务端已配置（留空则保持当前 Key）"
                                : "输入 API Key..."
                            }
                            className="w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#0b1a36] px-2.5 py-1.5 font-mono text-xs text-[#F8FAFC] focus:border-[#00E5FF] focus:outline-none"
                          />
                        </label>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <label className="block space-y-1">
                            <span className="text-[#7FA1C3]">模型 (Model)</span>
                            <input
                              type="text"
                              value={d.model}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [p]: { ...prev[p], model: e.target.value },
                                }))
                              }
                              placeholder={st.defaultModel}
                              className="w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#0b1a36] px-2.5 py-1.5 font-mono text-xs text-[#F8FAFC] focus:border-[#00E5FF] focus:outline-none"
                            />
                          </label>
                          <label className="block space-y-1">
                            <span className="text-[#7FA1C3]">接口地址 (Base URL)</span>
                            <input
                              type="text"
                              value={d.baseUrl}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [p]: { ...prev[p], baseUrl: e.target.value },
                                }))
                              }
                              placeholder={st.defaultBaseUrl}
                              className="w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#0b1a36] px-2.5 py-1.5 font-mono text-xs text-[#F8FAFC] focus:border-[#00E5FF] focus:outline-none"
                            />
                          </label>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#00E5FF]/35 bg-[#040812]/80 px-5 py-3.5">
          {hasDirtyConfig && (
            <button
              type="button"
              disabled={submitting}
              onClick={handleSaveOnly}
              className="p3r-skew p3r-wipe border border-[#1E62D0]/70 bg-[#0b1a36] px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] hover:border-[#00E5FF] disabled:opacity-50"
            >
              <span className="p3r-unskew inline-block">仅保存配置</span>
            </button>
          )}
          <button
            type="button"
            disabled={submitting || emptySeatCount <= 0}
            onClick={() => handleAddSelected(["claude", "openai", "deepseek"])}
            className="p3r-skew p3r-wipe border border-[#00E5FF]/60 bg-[#1E62D0]/25 px-3 py-1.5 text-xs font-bold text-[#00E5FF] hover:bg-[#1E62D0]/45 disabled:opacity-50"
          >
            <span className="p3r-unskew inline-block">一键全加（3 家）</span>
          </button>
          <button
            type="button"
            disabled={submitting || emptySeatCount <= 0 || chosenProviders.length === 0}
            onClick={() => handleAddSelected(chosenProviders)}
            className="p3r-skew p3r-wipe border border-[#00E5FF] bg-[#00E5FF] px-4 py-1.5 text-xs font-black text-[#040812] shadow-[3px_3px_0_#1E62D0] disabled:opacity-50"
          >
            <span className="p3r-unskew inline-block">
              {submitting ? "处理中…" : `添加选中（${chosenProviders.length}）`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
