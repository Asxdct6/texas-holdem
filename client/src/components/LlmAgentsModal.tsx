import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import type {
  AddLlmAgentsPayload,
  LlmConfigInput,
  LlmProvider,
  LlmProviderStatus,
} from "@holdem/shared";
import { Dialog } from "./Dialog";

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

/** The server's environment variable for each provider's key. */
const ENV_KEYS: Record<LlmProvider, string> = {
  claude: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
};

const FIELD = "field mt-1.5 text-sm text-ellipsis";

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
    <Dialog
      title="添加 API 玩家（大模型）"
      onClose={onClose}
      footer={
        <>
          {/* At the top of the row, level with the labels of the others: their thick edge makes them taller. */}
          {hasDirtyConfig && (
            <button
              type="button"
              disabled={submitting}
              onClick={handleSaveOnly}
              className="btn btn-ghost -ml-2 mr-auto self-start px-2"
            >
              保存配置
            </button>
          )}
          <button
            type="button"
            disabled={submitting || emptySeatCount <= 0}
            onClick={() => handleAddSelected(["claude", "openai", "deepseek"])}
            className="btn btn-plain max-[350px]:px-2"
          >
            全部添加
          </button>
          <button
            type="button"
            disabled={submitting || emptySeatCount <= 0 || chosenProviders.length === 0}
            onClick={() => handleAddSelected(chosenProviders)}
            className="btn btn-gold max-[350px]:px-2"
          >
            {submitting ? "处理中…" : `添加选中 (${chosenProviders.length})`}
          </button>
        </>
      }
    >
      <p className="text-xs leading-relaxed text-muted">
        轮到 API 玩家时，由对应的大模型自己决定怎么打。
        <span className="block">
          Key 默认取服务器环境变量，也可以在下面临时填写，
          <span className="inline-block">只存在服务器内存里。</span>
        </span>
      </p>

      {emptySeatCount <= 0 && (
        <p className="note note-warn mt-3">房间已满座，可先保存配置，有空位再添加。</p>
      )}

      {loading ? (
        <p className="py-10 text-center text-muted">正在读取配置…</p>
      ) : (
        <div className="mt-4 space-y-3">
          {statuses.map((st) => {
            const p = st.provider;
            const d = drafts[p];
            const isSelected = selected[p];
            const isExpanded = expanded[p];
            const newKey = d.apiKey.trim().length > 0;
            const effectiveConfigured = newKey || (st.configured && !d.clearKey);

            return (
              <div key={p} className="tile">
                <div className="flex items-center pr-2">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-3.5 pl-4">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() =>
                        setSelected((prev) => ({ ...prev, [p]: !prev[p] }))
                      }
                      className="check"
                    />
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="disp text-lg leading-6">{st.label}</span>
                        <span className={`tag ${effectiveConfigured ? "tag-win" : ""}`}>
                          {newKey ? "新 Key 待保存" : effectiveConfigured ? "已配置" : "未配置"}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-muted">
                        {d.model || st.activeModel}
                        {effectiveConfigured &&
                          !newKey &&
                          (st.hasOverrideKey ? " · 临时 Key" : " · 环境变量")}
                      </span>
                    </span>
                  </label>
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() =>
                      setExpanded((prev) => ({ ...prev, [p]: !prev[p] }))
                    }
                    className="btn btn-sm btn-ghost h-9 px-2"
                  >
                    配置
                    <ChevronDown
                      className={`-mr-[3px] h-3.5 w-3.5 transition-transform ${isExpanded ? "rotate-180" : ""}`}
                    />
                  </button>
                </div>

                {isExpanded && (
                  <div className="space-y-4 px-4 pb-4 pt-1 text-xs text-muted">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor={`llm-key-${p}`}>API Key</label>
                        {st.hasOverrideKey && !d.clearKey && (
                          <button
                            type="button"
                            onClick={() =>
                              setDrafts((prev) => ({
                                ...prev,
                                [p]: { ...prev[p], apiKey: "", clearKey: true },
                              }))
                            }
                            className="btn btn-sm btn-ghost -my-1.5 -mr-2.5 text-loss"
                          >
                            清除临时 Key
                          </button>
                        )}
                      </div>
                      <input
                        id={`llm-key-${p}`}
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
                            ? "已配置，留空就保持不变"
                            : "输入 API Key"
                        }
                        className={FIELD}
                      />
                      <p className="mt-1.5 text-faint">环境变量 {ENV_KEYS[p]}</p>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <label className="block">
                        模型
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
                          className={FIELD}
                        />
                      </label>
                      <label className="block">
                        接口地址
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
                          className={FIELD}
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
    </Dialog>
  );
}
