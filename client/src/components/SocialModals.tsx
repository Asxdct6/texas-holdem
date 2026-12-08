import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { Crown, Trophy } from "lucide-react";
import { AVATARS, PLAYER_COLORS, type PlayerColor, type SeasonOverview, type SeasonView } from "@holdem/shared";
import { authApi, type AuthUser } from "../auth";
import { COLOR_STYLES, colorStyle } from "../theme";
import { Modal } from "./AccountModals";

/** A round avatar in the player's colour (the initial when no avatar is picked). */
export function AvatarDot({
  name,
  avatar,
  color,
  className = "h-7 w-7 text-sm",
}: {
  name: string;
  avatar?: string;
  color?: PlayerColor;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full border-2 bg-slate-900 font-bold leading-none text-white ${className}`}
      style={{ borderColor: colorStyle(color).accent }}
    >
      {avatar ?? [...name][0]}
    </span>
  );
}

const feltPreview = (color: PlayerColor | undefined): CSSProperties => {
  const [c, m] = colorStyle(color).felt;
  return {
    background: `color-mix(in oklab, color-mix(in oklab, ${c} 40%, ${m}) 72%, var(--color-slate-800))`,
  };
};

/** Avatar and colour of a personal account. */
export function ProfileModal({
  user,
  onSaved,
  onClose,
}: {
  user: AuthUser;
  onSaved: (user: AuthUser) => void;
  onClose: () => void;
}) {
  const [avatar, setAvatar] = useState<string | undefined>(user.avatar);
  const [color, setColor] = useState<PlayerColor | undefined>(user.color);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const save = async () => {
    setBusy(true);
    setError(undefined);
    const res = await authApi.updateProfile({ avatar: avatar ?? null, color: color ?? null });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    onSaved(res.user);
    onClose();
  };

  return (
    <Modal title="头像与颜色" onClose={onClose}>
      {error && <p className="mb-3 rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</p>}
      <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
        <div className="nb relative rounded-lg bg-slate-900 px-4 py-2">
          <span className="absolute -left-2.5 -top-2.5">
            <AvatarDot name={user.name} avatar={avatar} color={color} />
          </span>
          <div className="pl-3 text-sm font-bold text-white">{user.name}</div>
          <div className="pl-3 font-mono text-sm font-extrabold text-amber-300">1000</div>
        </div>
        <div className="h-14 flex-1 rounded-[999px] border-[3px] border-nb-ink outline-2 outline-[oklch(23%_0.012_55)] transition-all" style={feltPreview(color)} />
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
        头像显示在你的名牌左上角。谁的筹码最多，桌布就换成谁的颜色（换成柔和的同色系，不会太抢眼）。
      </p>

      <h3 className="mt-4 mb-1.5 text-xs font-semibold text-slate-300">头像</h3>
      <div className="grid grid-cols-8 gap-1">
        <button
          type="button"
          onClick={() => setAvatar(undefined)}
          title="不用头像（显示名字的第一个字）"
          className={`flex aspect-square items-center justify-center rounded-lg text-sm font-bold ${
            avatar === undefined ? "bg-emerald-600/30 ring-2 ring-emerald-400 text-white" : "bg-slate-800 text-slate-300 hover:bg-slate-700"
          }`}
        >
          {[...user.name][0]}
        </button>
        {AVATARS.map((a) => (
          <button
            key={a}
            type="button"
            onClick={() => setAvatar(a)}
            className={`flex aspect-square items-center justify-center rounded-lg text-xl ${
              avatar === a ? "bg-emerald-600/30 ring-2 ring-emerald-400" : "bg-slate-800 hover:bg-slate-700"
            }`}
          >
            {a}
          </button>
        ))}
      </div>

      <h3 className="mt-4 mb-1.5 text-xs font-semibold text-slate-300">颜色</h3>
      <div className="grid grid-cols-5 gap-1.5">
        {PLAYER_COLORS.map((c) => {
          const st = COLOR_STYLES[c];
          const picked = (color ?? "emerald") === c;
          return (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c === "emerald" ? undefined : c)}
              className={`flex flex-col items-center gap-1 rounded-lg px-1 py-1.5 text-[11px] ${
                picked ? "nb-sm bg-slate-700 text-white" : "border-2 border-transparent bg-slate-800 text-slate-300 hover:bg-slate-700"
              }`}
            >
              <span className="flex h-6 w-full overflow-hidden rounded-md">
                <span className="w-1/3" style={{ background: st.accent }} />
                <span className="flex-1" style={feltPreview(c)} />
              </span>
              {st.label}
            </button>
          );
        })}
      </div>

      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="nb-sm nb-press rounded-md bg-slate-800 px-4 py-2 font-semibold text-slate-300 hover:bg-slate-700">
          取消
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={save}
          className="rounded-md nb-sm nb-press bg-emerald-400 px-4 py-2 font-bold text-nb-ink hover:bg-emerald-300 disabled:opacity-50"
        >
          {busy ? "保存中…" : "保存"}
        </button>
      </div>
    </Modal>
  );
}

const day = (ts: number) => {
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
};

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/** The season leaderboard; admins also start the next season here. */
export function SeasonModal({ me, onClose }: { me: AuthUser; onClose: () => void }) {
  const [data, setData] = useState<SeasonOverview | null>(null);
  const [error, setError] = useState<string>();
  const [shownId, setShownId] = useState<number | null>(null);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await authApi.season();
    if (res.ok) {
      setData({ current: res.current, past: res.past });
      setError(undefined);
    } else setError(res.error);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const startNext = async () => {
    if (!data) return;
    const name = newName.trim() || `第 ${data.current.id + 1} 赛季`;
    if (!window.confirm(`结束「${data.current.name}」，开启「${name}」？\n本赛季的排名会存档，新赛季从零开始计算。`)) return;
    setBusy(true);
    const res = await authApi.startSeason(name);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setNewName("");
    setShownId(null);
    await load();
  };

  const seasons = data ? [data.current, ...data.past] : [];
  const season: SeasonView | undefined = seasons.find((s) => s.id === shownId) ?? data?.current;

  return (
    <Modal title="赛季排行榜" onClose={onClose}>
      {error && <p className="mb-3 rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-200" role="alert">{error}</p>}
      {!data || !season ? (
        <p className="text-xs text-slate-500">{error ? "" : "加载中…"}</p>
      ) : (
        <>
          {seasons.length > 1 && (
            <div className="-mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1 pb-1">
              {seasons.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setShownId(s.id)}
                  className={`shrink-0 rounded-md px-3 py-1 text-xs font-semibold ${
                    s.id === season.id ? "nb-sm bg-amber-400 text-nb-ink" : "border-2 border-transparent bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  {s.name}
                  {s.id === data.current.id && <span className="ml-1 text-emerald-300">· 进行中</span>}
                </button>
              ))}
            </div>
          )}

          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-base font-bold text-white">
              <Trophy className="h-4 w-4 text-amber-400" />
              {season.name}
            </h3>
            <span className="text-[11px] text-slate-400">
              {day(season.startedAt)} 开始{season.endedAt ? ` · ${day(season.endedAt)} 结束` : ""}
            </span>
          </div>

          {season.players.length === 0 ? (
            <p className="rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-6 text-center text-xs leading-relaxed text-slate-500">
              还没有记录。两位以上登录了个人账号的玩家同桌，打完的每一局都会计入。
            </p>
          ) : (
            <div className="overflow-hidden rounded-xl border border-slate-800">
              <table className="w-full text-left text-xs sm:text-sm [&_td]:px-2 [&_td]:py-2 [&_th]:px-2 [&_th]:py-1.5 [&_th]:font-medium [&_th]:whitespace-nowrap">
                <thead className="bg-slate-800/80 text-[11px] text-slate-400 sm:text-xs">
                  <tr>
                    <th className="w-8">#</th>
                    <th>玩家</th>
                    <th className="text-right">盈亏</th>
                    <th className="text-right" title="本场自动结算时（出局人数到了房主的设定，或只剩一人）筹码第一的场次">冠军</th>
                    <th className="text-right">场次</th>
                    <th className="hidden text-right sm:table-cell">胜局</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {season.players.map((p, i) => {
                    const mine = p.userId === me.id;
                    return (
                      <tr key={p.userId} className={mine ? "bg-sky-500/10" : i === 0 ? "bg-amber-500/10" : ""}>
                        <td className="font-mono font-bold text-slate-300">
                          {i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : i + 1}
                        </td>
                        <td className="w-full max-w-0">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <AvatarDot name={p.name} avatar={p.avatar} color={p.color} className="h-6 w-6 text-xs" />
                            <span className="min-w-0 truncate font-semibold text-slate-100">{p.name}</span>
                            {mine && <span className="shrink-0 rounded bg-sky-500/25 px-1 text-[10px] font-bold text-sky-200">你</span>}
                          </div>
                        </td>
                        <td
                          className={`whitespace-nowrap text-right font-mono font-extrabold ${
                            p.net > 0 ? "text-emerald-400" : p.net < 0 ? "text-rose-400" : "text-slate-400"
                          }`}
                        >
                          {signed(p.net)}
                        </td>
                        <td className="text-right font-mono text-amber-200">
                          {p.titles > 0 ? (
                            <span className="inline-flex items-center gap-0.5">
                              <Crown className="h-3 w-3" />
                              {p.titles}
                            </span>
                          ) : (
                            <span className="text-slate-600">0</span>
                          )}
                        </td>
                        <td className="text-right font-mono text-slate-300">{p.matches}</td>
                        <td className="hidden whitespace-nowrap text-right font-mono text-slate-400 sm:table-cell">
                          {p.handsWon}/{p.hands}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
            按筹码盈亏排名。只算个人账号之间的对局：公共账号的游客和 Bot 不计入，只有你一个人对 Bot 的局也不算。本场自动结算时（出局人数到了房主的设定，或只剩一人），筹码第一的人记一次冠军；房主手动停止的场次不评冠军。
          </p>

          {me.isAdmin && season.id === data.current.id && (
            <section className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
              <h4 className="text-xs font-semibold text-amber-200">管理员：开启新赛季</h4>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                本赛季的排名会存档（随时能在上面翻看），新赛季从零开始。正在进行的对局，之后的手牌计入新赛季。
              </p>
              <div className="mt-2 flex gap-1.5">
                <input
                  type="text"
                  maxLength={20}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder={`新赛季名称（默认 第 ${data.current.id + 1} 赛季）`}
                  aria-label="新赛季名称"
                  className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={startNext}
                  className="nb-sm nb-press shrink-0 rounded-md bg-amber-400 px-3 py-1.5 text-xs font-bold text-nb-ink hover:bg-amber-300 disabled:opacity-50"
                >
                  开启新赛季
                </button>
              </div>
            </section>
          )}
        </>
      )}
    </Modal>
  );
}
