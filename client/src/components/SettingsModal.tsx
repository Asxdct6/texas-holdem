import { useId, useState, type ReactNode } from "react";
import type { RoomConfig } from "@holdem/shared";
import { Dialog } from "./Dialog";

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

const SECTION = "space-y-4";
const ROW = "flex items-center justify-between gap-4";
/** A picker is too wide to share a line with its name on a phone. */
const PICK_ROW = "flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4";
const PICK = "h-9 flex-auto px-2 tabular-nums whitespace-nowrap";
const NUMBER = "field tabular-nums";

/** One setting: its name and a word about it on the left, its control on the right. */
function Row({
  name,
  hint,
  title,
  children,
}: {
  name: string;
  hint?: string;
  title?: string;
  children: ReactNode;
}) {
  return (
    <label className={ROW} title={title}>
      <span className="min-w-0">
        {name}
        {hint && <span className="mt-0.5 block text-xs text-muted">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function SettingsModal({
  config,
  canEdit,
  onSave,
  onClose,
}: SettingsModalProps) {
  const formId = useId();
  const smallBlindId = useId();
  const bigBlindId = useId();
  const escalationId = useId();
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
    <Dialog
      title="房间设置"
      onClose={onClose}
      footer={
        <>
          {!canEdit && <span className="mr-auto text-xs text-warn">本局结束后才能保存</span>}
          <button type="button" onClick={onClose} className="btn btn-plain">
            取消
          </button>
          <button type="submit" form={formId} disabled={!canEdit} className="btn btn-gold">
            保存设置
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-8">
        <section className={SECTION}>
          <div className={PICK_ROW}>
            <span>最大人数</span>
            <div role="group" aria-label="最大人数" className="seg sm:w-80">
              {[2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={maxPlayers === n}
                  onClick={() => setMaxPlayers(n)}
                  className={PICK}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className={PICK_ROW}>
              <span>出局几人后结束本场</span>
              <div role="group" aria-label="出局几人后结束本场" className="seg sm:w-80">
                {bustChoices.map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={effectiveBusts === n}
                    onClick={() => setEndAfterBusts(n)}
                    className={PICK}
                  >
                    {n === 0 ? "只剩一人" : n}
                  </button>
                ))}
              </div>
            </div>
            <p className="mt-2 text-xs text-muted">
              {effectiveBusts === 1
                ? "第一个人筹码归零就结算（默认）"
                : effectiveBusts === 0
                  ? "一直打到只剩一人，出局的人留在座位上观战"
                  : `出局满 ${effectiveBusts} 人就结算，出局的人留在座位上观战`}
              {allowRebuy && (
                <>
                  ；<span className="inline-block">补码回来就不算出局</span>
                </>
              )}
            </p>
          </div>
        </section>

        <section className={SECTION}>
          <Row name="初始筹码">
            <input
              type="number"
              min={100}
              step={100}
              value={startingChips}
              onChange={(e) => setStartingChips(Number(e.target.value))}
              className={`${NUMBER} w-44 shrink-0 sm:w-80`}
            />
          </Row>
          <div className={ROW}>
            <span>
              <label htmlFor={smallBlindId}>小盲</label> / <label htmlFor={bigBlindId}>大盲</label>
            </span>
            <span className="flex w-44 shrink-0 items-center gap-2 text-faint sm:w-80">
              <input
                id={smallBlindId}
                type="number"
                min={1}
                value={smallBlind}
                onChange={(e) => {
                  const sb = Math.max(1, Number(e.target.value));
                  setSmallBlind(sb);
                  if (bigBlind < sb * 2) setBigBlind(sb * 2);
                }}
                className={NUMBER}
              />
              /
              <input
                id={bigBlindId}
                type="number"
                min={2}
                value={bigBlind}
                onChange={(e) => setBigBlind(Number(e.target.value))}
                className={NUMBER}
              />
            </span>
          </div>
          <div className={ROW}>
            <label htmlFor={escalationId}>自动升盲</label>
            <label
              className={`ml-auto flex items-center gap-2 ${enableBlindEscalation ? "text-muted" : "text-faint"}`}
            >
              每
              <input
                type="number"
                aria-label="升盲间隔（局）"
                min={2}
                max={100}
                disabled={!enableBlindEscalation}
                value={blindEscalationHands}
                onChange={(e) =>
                  setBlindEscalationHands(Number(e.target.value))
                }
                className={`${NUMBER} w-18`}
              />
              局
            </label>
            <input
              id={escalationId}
              type="checkbox"
              role="switch"
              checked={enableBlindEscalation}
              onChange={(e) => setEnableBlindEscalation(e.target.checked)}
              className="switch"
            />
          </div>
        </section>

        <section className={SECTION}>
          <Row name="行动倒计时" hint="每次行动最多几秒，填 0 不限时">
            <input
              type="number"
              min={0}
              max={120}
              value={actionTimeoutSec}
              onChange={(e) => setActionTimeoutSec(Number(e.target.value))}
              className={`${NUMBER} w-20 shrink-0`}
            />
          </Row>
          <Row name="允许中途补码" hint="弃牌或本局结束后，可以再加一份初始筹码">
            <input
              type="checkbox"
              role="switch"
              checked={allowRebuy}
              onChange={(e) => setAllowRebuy(e.target.checked)}
              className="switch"
            />
          </Row>
          <Row
            name="牌型提示"
            hint="如“一对 K · 同花听牌”，只有本人看得到"
            title="从翻牌起，在每个人自己的名牌上显示当前牌型（只有本人看得到），如“一对 K · 同花听牌”"
          >
            <input
              type="checkbox"
              role="switch"
              checked={showHandHints}
              onChange={(e) => setShowHandHints(e.target.checked)}
              className="switch"
            />
          </Row>
        </section>

        <section className={SECTION}>
          <div className={ROW}>
            <span>
              房间密码
              <span className="mt-0.5 block text-xs text-muted">
                当前{config.hasPassword ? "已设密码" : "无密码"}
              </span>
            </span>
            <div role="group" aria-label="房间密码" className="seg shrink-0">
              {(["keep", "set", "clear"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={passwordMode === m}
                  onClick={() => setPasswordMode(m)}
                  className="h-9 px-3"
                >
                  {m === "keep" ? "保持" : m === "set" ? "重设" : "清除"}
                </button>
              ))}
            </div>
          </div>
          {passwordMode === "set" && (
            <input
              type="text"
              aria-label="新密码"
              placeholder="输入新密码"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="field"
            />
          )}
        </section>
      </form>
    </Dialog>
  );
}
