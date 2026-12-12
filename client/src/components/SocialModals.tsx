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
      className={`p3r-chamfer-sm inline-flex shrink-0 items-center justify-center border-2 bg-[#040812] font-bold leading-none text-[#F8FAFC] ${className}`}
      style={{ borderColor: colorStyle(color).accent }}
    >
      {avatar ?? [...name][0]}
    </span>
  );
}

const feltPreview = (color: PlayerColor | undefined): CSSProperties => {
  const [c, m] = colorStyle(color).felt;
  return {
    background: `radial-gradient(ellipse at 50% 45%, color-mix(in oklab, color-mix(in oklab, ${c} 40%, ${m}) 70%, #081428), #040812)`,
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
      {error && <p className="mb-3 border border-[#FF2A54] bg-[#2a0714]/85 px-3 py-2 text-xs text-[#ffe4ea]">{error}</p>}
      <div className="flex items-center gap-3 border border-[#1E62D0]/55 bg-[#040812]/80 p-3">
        <div className="p3r-glass relative border border-[#00E5FF] bg-[#081428] px-4 py-2 shadow-[3px_3px_0_#00E5FF]">
          <span className="absolute -left-2.5 -top-2.5">
            <AvatarDot name={user.name} avatar={avatar} color={color} />
          </span>
          <div className="pl-3 text-sm font-bold text-[#F8FAFC]">{user.name}</div>
          <div className="p3r-num pl-3 text-sm font-extrabold text-[#00E5FF]">1000</div>
        </div>
        <div className="h-14 flex-1 border-2 border-[#00E5FF]/45 outline-1 outline-[#1E62D0] transition-all" style={feltPreview(color)} />
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-[#7FA1C3]">
        头像显示在你的名牌左上角。谁的筹码最多，竞技场就换成谁的色调。
      </p>

      <h3 className="p3r-display mt-4 mb-1.5 text-xs font-bold text-[#00E5FF]">头像</h3>
      <div className="grid grid-cols-8 gap-1">
        <button
          type="button"
          onClick={() => setAvatar(undefined)}
          title="不用头像（显示名字的第一个字）"
          className={`flex aspect-square items-center justify-center rounded-[2px] border text-sm font-bold ${
            avatar === undefined
              ? "border-[#00E5FF] bg-[#00E5FF]/20 text-[#00E5FF]"
              : "border-[#1E62D0]/45 bg-[#0b1a36] text-[#F8FAFC] hover:border-[#00E5FF]/60"
          }`}
        >
          {[...user.name][0]}
        </button>
        {AVATARS.map((a) => (
          <button
            key={a}
            type="button"
            onClick={() => setAvatar(a)}
            className={`flex aspect-square items-center justify-center rounded-[2px] border text-xl ${
              avatar === a
                ? "border-[#00E5FF] bg-[#00E5FF]/20"
                : "border-[#1E62D0]/45 bg-[#0b1a36] hover:border-[#00E5FF]/60"
            }`}
          >
            {a}
          </button>
        ))}
      </div>

      <h3 className="p3r-display mt-4 mb-1.5 text-xs font-bold text-[#00E5FF]">颜色</h3>
      <div className="grid grid-cols-5 gap-1.5">
        {PLAYER_COLORS.map((c) => {
          const st = COLOR_STYLES[c];
          const picked = (color ?? "sky") === c;
          return (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c === "sky" ? undefined : c)}
              className={`flex flex-col items-center gap-1 rounded-[2px] border px-1 py-1.5 text-[11px] ${
                picked
                  ? "border-[#00E5FF] bg-[#00E5FF]/15 text-[#00E5FF] shadow-[2px_2px_0_#1E62D0]"
                  : "border-[#1E62D0]/45 bg-[#0b1a36] text-[#F8FAFC] hover:border-[#00E5FF]/60"
              }`}
            >
              <span className="flex h-6 w-full overflow-hidden border border-[#1E62D0]/45">
                <span className="w-1/3" style={{ background: st.accent }} />
                <span className="flex-1" style={feltPreview(c)} />
              </span>
              {st.label}
            </button>
          );
        })}
      </div>

      <div className="mt-5 flex justify-end gap-2.5">
        <button type="button" onClick={onClose} className="p3r-skew p3r-wipe border border-[#1E62D0]/70 bg-[#0b1a36] px-4 py-2 font-bold text-[#F8FAFC] hover:border-[#00E5FF]">
          <span className="p3r-unskew inline-block">取消</span>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={save}
          className="p3r-skew p3r-wipe border border-[#00E5FF] bg-[#00E5FF] px-4 py-2 font-black text-[#040812] shadow-[2px_2px_0_#1E62D0] disabled:opacity-50"
        >
          <span className="p3r-unskew inline-block">{busy ? "保存中…" : "保存"}</span>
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
      {error && <p className="mb-3 border border-[#FF2A54] bg-[#2a0714]/85 px-3 py-2 text-xs text-[#ffe4ea]" role="alert">{error}</p>}
      {!data || !season ? (
        <p className="text-xs text-[#7FA1C3]">{error ? "" : "加载中…"}</p>
      ) : (
        <>
          {seasons.length > 1 && (
            <div className="-mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1 pb-1">
              {seasons.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setShownId(s.id)}
                  className={`p3r-skew shrink-0 border px-3 py-1 text-xs font-bold ${
                    s.id === season.id
                      ? "border-[#00E5FF] bg-[#00E5FF] text-[#040812] shadow-[2px_2px_0_#1E62D0]"
                      : "border-[#1E62D0]/55 bg-[#0b1a36] text-[#F8FAFC] hover:border-[#00E5FF]"
                  }`}
                >
                  <span className="p3r-unskew inline-block">
                    {s.name}
                    {s.id === data.current.id && (
                      <span className={`ml-1 ${s.id === season.id ? "text-[#040812]/80" : "text-[#00E5FF]"}`}>
                        · 进行中
                      </span>
                    )}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h3 className="p3r-display flex items-center gap-1.5 text-base font-extrabold text-[#F8FAFC]">
              <Trophy className="h-4 w-4 text-[#00E5FF]" />
              {season.name}
            </h3>
            <span className="p3r-num text-[11px] text-[#7FA1C3]">
              {day(season.startedAt)} 开始{season.endedAt ? ` · ${day(season.endedAt)} 结束` : ""}
            </span>
          </div>

          {season.players.length === 0 ? (
            <p className="border border-[#1E62D0]/45 bg-[#040812]/70 px-3 py-6 text-center text-xs leading-relaxed text-[#7FA1C3]">
              还没有记录。两位以上登录了个人账号的玩家同桌，打完的每一局都会计入。
            </p>
          ) : (
            <div className="overflow-hidden border border-[#1E62D0]/55 bg-[#040812]/70">
              <table className="w-full text-left text-xs sm:text-sm [&_td]:px-2 [&_td]:py-2 [&_th]:px-2 [&_th]:py-1.5 [&_th]:font-bold [&_th]:whitespace-nowrap">
                <thead className="p3r-display border-b border-[#00E5FF]/35 bg-[#0b1a36] text-[11px] tracking-wider text-[#7FA1C3] sm:text-xs">
                  <tr>
                    <th className="w-8">#</th>
                    <th>玩家</th>
                    <th className="text-right">盈亏</th>
                    <th className="text-right" title="本场自动结算时（出局人数到了房主的设定，或只剩一人）筹码第一的场次">冠军</th>
                    <th className="text-right">场次</th>
                    <th className="hidden text-right sm:table-cell">胜局</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E62D0]/25">
                  {season.players.map((p, i) => {
                    const mine = p.userId === me.id;
                    return (
                      <tr key={p.userId} className={mine ? "bg-[#1E62D0]/20" : i === 0 ? "bg-[#00E5FF]/10" : "hover:bg-[#0b1a36]/55"}>
                        <td className="p3r-num font-bold text-[#F8FAFC]">
                          {i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : i + 1}
                        </td>
                        <td className="w-full max-w-0">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <AvatarDot name={p.name} avatar={p.avatar} color={p.color} className="h-6 w-6 text-xs" />
                            <span className="min-w-0 truncate font-semibold text-[#F8FAFC]">{p.name}</span>
                            {mine && (
                              <span className="shrink-0 rounded-[2px] border border-[#00E5FF]/50 bg-[#1E62D0]/30 px-1 text-[10px] font-bold text-[#00E5FF]">
                                你
                              </span>
                            )}
                          </div>
                        </td>
                        <td
                          className={`p3r-num whitespace-nowrap text-right font-extrabold ${
                            p.net > 0 ? "text-[#00E5FF]" : p.net < 0 ? "text-[#FF2A54]" : "text-[#7FA1C3]"
                          }`}
                        >
                          {signed(p.net)}
                        </td>
                        <td className="p3r-num text-right text-[#00E5FF]">
                          {p.titles > 0 ? (
                            <span className="inline-flex items-center gap-0.5">
                              <Crown className="h-3 w-3" />
                              {p.titles}
                            </span>
                          ) : (
                            <span className="text-[#7FA1C3]/50">0</span>
                          )}
                        </td>
                        <td className="p3r-num text-right text-[#F8FAFC]">{p.matches}</td>
                        <td className="p3r-num hidden whitespace-nowrap text-right text-[#7FA1C3] sm:table-cell">
                          {p.handsWon}/{p.hands}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-2 text-[11px] leading-relaxed text-[#7FA1C3]">
            按筹码盈亏排名。只算个人账号之间的对局：公共账号的游客和 Bot 不计入，只有你一个人对 Bot 的局也不算。本场自动结算时（出局人数到了房主的设定，或只剩一人），筹码第一的人记一次冠军；房主手动停止的场次不评冠军。
          </p>

          {me.isAdmin && season.id === data.current.id && (
            <section className="mt-4 border border-[#00E5FF]/45 bg-[#040812]/70 p-3">
              <h4 className="p3r-display text-xs font-bold text-[#00E5FF]">管理员：开启新赛季</h4>
              <p className="mt-1 text-[11px] leading-relaxed text-[#7FA1C3]">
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
                  className="min-w-0 flex-1 rounded-[2px] border border-[#1E62D0]/65 bg-[#0b1a36] px-2.5 py-1.5 text-xs text-[#F8FAFC] placeholder:text-[#7FA1C3]/60 focus:border-[#00E5FF] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={startNext}
                  className="p3r-skew p3r-wipe shrink-0 border border-[#00E5FF] bg-[#00E5FF] px-3 py-1.5 text-xs font-black text-[#040812] shadow-[2px_2px_0_#1E62D0] disabled:opacity-50"
                >
                  <span className="p3r-unskew inline-block">开启新赛季</span>
                </button>
              </div>
            </section>
          )}
        </>
      )}
    </Modal>
  );
}
