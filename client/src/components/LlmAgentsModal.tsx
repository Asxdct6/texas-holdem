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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3">
      <div className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b-2 border-nb-ink px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-300" />
            <h2 className="text-base font-semibold text-white">添加 API 玩家（大模型）</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 space-y-3 overflow-y-auto p-5 text-sm">
          <p className="text-xs leading-relaxed text-slate-400">
            API 玩家每次轮到行动时会直接请求对应大模型接口做独立决策（不走本地 Bot 逻辑）。
            优先读取服务端环境变量，也可在下方展开临时覆盖 Key、模型或代理地址（Key 仅保存在服务端内存）。
          </p>

          {emptySeatCount <= 0 && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              当前牌桌已满座，可先保存 API 配置，或踢出空位后再添加玩家。
            </div>
          )}

          {loading ? (
            <div className="py-8 text-center text-xs text-slate-400">正在读取服务端配置状态…</div>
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
                    className={`rounded-xl border bg-slate-950/70 transition ${
                      isSelected ? accent.border : "border-slate-800"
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
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                            isSelected
                              ? "border-emerald-400 bg-emerald-500 text-slate-950"
                              : "border-slate-600 bg-slate-900"
                          }`}
                        >
                          {isSelected && <Check className="h-3 w-3 stroke-[3]" />}
                        </span>
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.5 text-xs font-bold ${accent.badge}`}
                        >
                          {st.label}
                        </span>
                        <span className="truncate font-mono text-xs text-slate-300">
                          {d.model || st.activeModel}
                        </span>
                      </button>

                      <div className="flex shrink-0 items-center gap-2">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            effectiveConfigured
                              ? "bg-emerald-500/15 text-emerald-300"
                              : "bg-amber-500/15 text-amber-300"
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
                          className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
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
                      <div className="space-y-2 border-t border-slate-800/80 px-3.5 py-3 text-xs">
                        <label className="block space-y-1">
                          <div className="flex items-center justify-between text-slate-400">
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
                                className="text-[11px] text-rose-300 hover:underline"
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
                            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
                          />
                        </label>

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <label className="block space-y-1">
                            <span className="text-slate-400">模型 (Model)</span>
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
                              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
                            />
                          </label>
                          <label className="block space-y-1">
                            <span className="text-slate-400">接口地址 (Base URL)</span>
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
                              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white focus:border-emerald-500 focus:outline-none"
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

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 px-5 py-3.5">
          {hasDirtyConfig && (
            <button
              type="button"
              disabled={submitting}
              onClick={handleSaveOnly}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              仅保存配置
            </button>
          )}
          <button
            type="button"
            disabled={submitting || emptySeatCount <= 0}
            onClick={() => handleAddSelected(["claude", "openai", "deepseek"])}
            className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
          >
            一键全加（3 家）
          </button>
          <button
            type="button"
            disabled={submitting || emptySeatCount <= 0 || chosenProviders.length === 0}
            onClick={() => handleAddSelected(chosenProviders)}
            className="nb-sm nb-press rounded-lg bg-emerald-400 px-4 py-1.5 text-xs font-bold text-nb-ink disabled:opacity-50"
          >
            {submitting ? "处理中…" : `添加选中（${chosenProviders.length}）`}
          </button>
        </div>
      </div>
    </div>
  );
}
