import { useState } from "react";
import { X } from "lucide-react";
import type { RoomConfig } from "@holdem/shared";

interface SettingsModalProps {
  config: RoomConfig;
  canEdit: boolean;
  onSave: (
    patch: Partial<Omit<RoomConfig, "hasPassword">> & {
      password?: string | null;
    },
  ) => void;
  onClose: () => void;
}

export function SettingsModal({
  config,
  canEdit,
  onSave,
  onClose,
}: SettingsModalProps) {
  const [maxPlayers, setMaxPlayers] = useState(config.maxPlayers);
  const [startingChips, setStartingChips] = useState(config.startingChips);
  const [smallBlind, setSmallBlind] = useState(config.smallBlind);
  const [bigBlind, setBigBlind] = useState(config.bigBlind);
  const [enableBlindEscalation, setEnableBlindEscalation] = useState(
    config.enableBlindEscalation,
  );
  const [blindEscalationHands, setBlindEscalationHands] = useState(
    config.blindEscalationHands,
  );
  const [allowRebuy, setAllowRebuy] = useState(config.allowRebuy);
  const [showHandHints, setShowHandHints] = useState(config.showHandHints ?? false);
  const [endAfterBusts, setEndAfterBusts] = useState(config.endAfterBusts ?? 1);
  // With n seats, n - 1 out is "one left": the choices stop short of it and end with 只剩一人 (0).
  const bustChoices = [...Array.from({ length: Math.max(0, maxPlayers - 2) }, (_, i) => i + 1), 0];
  const effectiveBusts = endAfterBusts <= 0 || endAfterBusts >= maxPlayers - 1 ? 0 : endAfterBusts;
  const [actionTimeoutSec, setActionTimeoutSec] = useState(
    config.actionTimeoutSec,
  );
  const [passwordMode, setPasswordMode] = useState<"keep" | "set" | "clear">(
    "keep",
  );
  const [newPassword, setNewPassword] = useState("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      maxPlayers,
      startingChips,
      smallBlind,
      bigBlind: Math.max(bigBlind, smallBlind * 2),
      enableBlindEscalation,
      blindEscalationHands,
      allowRebuy,
      showHandHints,
      endAfterBusts: effectiveBusts,
      actionTimeoutSec,
      ...(passwordMode === "set"
        ? { password: newPassword }
        : passwordMode === "clear"
          ? { password: null }
          : {}),
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#040812]/80 backdrop-blur-sm p-3">
      {/* At most the screen's height, the form scrolling inside: on a landscape phone it used to
          run off both ends, 保存设置 out of reach. */}
      <div className="p3r-glass flex max-h-[92dvh] w-full max-w-md flex-col rounded-[2px] border border-[#00E5FF]/55 bg-[#081428]/95 shadow-[6px_6px_0_#1E62D0]">
        <div className="flex items-center justify-between border-b border-[#00E5FF]/35 bg-[#040812]/80 px-5 py-3.5">
          <h2 className="p3r-display text-base font-extrabold tracking-wide text-[#F8FAFC]">
            房间规则设置
          </h2>
          <button
            onClick={onClose}
            aria-label="关闭设置面板"
            className="rounded-[2px] border border-transparent p-1.5 text-[#7FA1C3] hover:border-[#00E5FF]/50 hover:bg-[#0b1a36] hover:text-[#00E5FF]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="min-h-0 space-y-3.5 overflow-y-auto p-5 text-sm">
          {!canEdit && (
            <div className="border border-[#00E5FF]/50 bg-[#00E5FF]/10 px-3 py-2 text-xs text-[#00E5FF]">
              当前手牌正在进行中，请在摊牌/本局结束后保存修改。
            </div>
          )}

          <div className="space-y-1">
            <span className="p3r-display text-xs font-bold tracking-wider text-[#7FA1C3]">
              最大人数 (2–9 人)
            </span>
            <div className="grid grid-cols-8 gap-1">
              {[2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setMaxPlayers(n)}
                  className={`p3r-num rounded-[2px] border py-1.5 text-xs font-bold transition ${
                    maxPlayers === n
                      ? "border-[#00E5FF] bg-[#00E5FF] text-[#040812] shadow-[2px_2px_0_#1E62D0]"
                      : "border-[#1E62D0]/55 bg-[#0b1a36] text-[#F8FAFC] hover:border-[#00E5FF]"
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <span className="p3r-display text-xs font-bold tracking-wider text-[#7FA1C3]">
              出局几人后结束本场
            </span>
            <div className="flex flex-wrap gap-1">
              {bustChoices.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setEndAfterBusts(n)}
                  className={`p3r-num min-w-10 rounded-[2px] border px-2 py-1.5 text-xs font-bold transition ${
                    effectiveBusts === n
                      ? "border-[#00E5FF] bg-[#00E5FF] text-[#040812] shadow-[2px_2px_0_#1E62D0]"
                      : "border-[#1E62D0]/55 bg-[#0b1a36] text-[#F8FAFC] hover:border-[#00E5FF]"
                  }`}
                >
                  {n === 0 ? "只剩一人" : `${n} 人`}
                </button>
              ))}
            </div>
            <p className="text-[11px] leading-snug text-[#7FA1C3]">
              {effectiveBusts === 1
                ? "第一个人筹码归零就结算（默认）"
                : effectiveBusts === 0
                  ? "一直打到只剩一人，出局的人留在座位上观战"
                  : `出局满 ${effectiveBusts} 人就结算，出局的人留在座位上观战`}
              {allowRebuy ? "；补码回来就不算出局" : ""}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1 col-span-2">
              <span className="text-xs text-[#7FA1C3]">初始筹码</span>
              <input
                type="number"
                min={100}
                step={100}
                value={startingChips}
                onChange={(e) => setStartingChips(Number(e.target.value))}
                className="p3r-num w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#040812]/80 px-3 py-2 text-[#F8FAFC] focus:border-[#00E5FF] focus:outline-none"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-xs text-[#7FA1C3]">小盲 (SB)</span>
              <input
                type="number"
                min={1}
                value={smallBlind}
                onChange={(e) => {
                  const sb = Math.max(1, Number(e.target.value));
                  setSmallBlind(sb);
                  if (bigBlind < sb * 2) setBigBlind(sb * 2);
                }}
                className="p3r-num w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#040812]/80 px-3 py-2 text-[#F8FAFC] focus:border-[#00E5FF] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-[#7FA1C3]">大盲 (BB)</span>
              <input
                type="number"
                min={2}
                value={bigBlind}
                onChange={(e) => setBigBlind(Number(e.target.value))}
                className="p3r-num w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#040812]/80 px-3 py-2 text-[#F8FAFC] focus:border-[#00E5FF] focus:outline-none"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-xs text-[#7FA1C3]">行动倒计时(秒, 0=不限)</span>
              <input
                type="number"
                min={0}
                max={120}
                value={actionTimeoutSec}
                onChange={(e) => setActionTimeoutSec(Number(e.target.value))}
                className="p3r-num w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#040812]/80 px-3 py-2 text-[#F8FAFC] focus:border-[#00E5FF] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-[#7FA1C3]">升盲间隔(手数)</span>
              <input
                type="number"
                min={2}
                max={100}
                disabled={!enableBlindEscalation}
                value={blindEscalationHands}
                onChange={(e) =>
                  setBlindEscalationHands(Number(e.target.value))
                }
                className="p3r-num w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#040812]/80 px-3 py-2 text-[#F8FAFC] focus:border-[#00E5FF] focus:outline-none disabled:opacity-40"
              />
            </label>
          </div>

          <div className="flex flex-wrap gap-4 pt-1">
            <label className="flex items-center gap-2 text-xs text-[#F8FAFC] cursor-pointer">
              <input
                type="checkbox"
                checked={enableBlindEscalation}
                onChange={(e) => setEnableBlindEscalation(e.target.checked)}
                className="accent-[#00E5FF]"
              />
              开启自动升盲
            </label>
            <label className="flex items-center gap-2 text-xs text-[#F8FAFC] cursor-pointer">
              <input
                type="checkbox"
                checked={allowRebuy}
                onChange={(e) => setAllowRebuy(e.target.checked)}
                className="accent-[#00E5FF]"
              />
              允许中途补码 (Rebuy)
            </label>
            <label
              className="flex items-center gap-2 text-xs text-[#F8FAFC] cursor-pointer"
              title="从翻牌起，在每个人自己的名牌上显示当前牌型（只有本人看得到），如“一对 K · 同花听牌”"
            >
              <input
                type="checkbox"
                checked={showHandHints}
                onChange={(e) => setShowHandHints(e.target.checked)}
                className="accent-[#00E5FF]"
              />
              牌型提示（各自可见）
            </label>
          </div>

          <div className="space-y-2 border-t border-[#1E62D0]/40 pt-3">
            <div className="flex items-center justify-between text-xs text-[#7FA1C3]">
              <span>房间密码（当前{config.hasPassword ? "已设密码" : "无密码"}）</span>
              <div className="flex gap-1.5">
                {(["keep", "set", "clear"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPasswordMode(m)}
                    className={`rounded-[2px] border px-2 py-0.5 font-semibold ${
                      passwordMode === m
                        ? "border-[#00E5FF] bg-[#00E5FF] text-[#040812]"
                        : "border-[#1E62D0]/55 bg-[#0b1a36] text-[#7FA1C3]"
                    }`}
                  >
                    {m === "keep" ? "保持" : m === "set" ? "重设" : "清除"}
                  </button>
                ))}
              </div>
            </div>
            {passwordMode === "set" && (
              <input
                type="text"
                placeholder="输入新密码"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#040812]/80 px-3 py-2 text-[#F8FAFC] focus:border-[#00E5FF] focus:outline-none"
              />
            )}
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="p3r-skew p3r-wipe border border-[#1E62D0]/70 bg-[#0b1a36] px-4 py-2 font-bold text-[#F8FAFC] hover:border-[#00E5FF]"
            >
              <span className="p3r-unskew inline-block">取消</span>
            </button>
            <button
              type="submit"
              disabled={!canEdit}
              className="p3r-skew p3r-wipe border border-[#00E5FF] bg-[#00E5FF] px-4 py-2 font-black text-[#040812] shadow-[3px_3px_0_#1E62D0] disabled:opacity-40"
            >
              <span className="p3r-unskew inline-block">保存设置</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
