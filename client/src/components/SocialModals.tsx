import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { Check } from "lucide-react";
import { AVATARS, PLAYER_COLORS, type PlayerColor, type SeasonOverview, type SeasonView } from "@holdem/shared";
import { authApi, type AuthUser } from "../auth";
import { COLOR_STYLES, DEFAULT_COLOR, NO_COLOR, colorStyle } from "../theme";
import { Dialog } from "./Dialog";
import { Emoji } from "./Emoji";
import { SeatFace } from "./SeatBadge";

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
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-bold leading-none ${color ? "text-ink" : "text-ivory"} ${className}`}
      style={{ background: color ? colorStyle(color).accent : NO_COLOR }}
    >
      {avatar ? <Emoji double="text-[2.4em]">{avatar}</Emoji> : [...name][0]}
    </span>
  );
}

/** In view however far the dialog is scrolled: it may answer a tap at its very end. */
const ERROR = "note note-loss sticky top-0 z-10 mb-4 shadow-card last:mb-0";

/** The cloth in a player's colour, for the `felt` class. */
const feltStyle = (color: PlayerColor | undefined): CSSProperties => {
  const [center, middle, edge] = colorStyle(color).felt;
  return { "--felt-c": center, "--felt-m": middle, "--felt-e": edge, transitionDuration: "300ms" } as CSSProperties;
};

/** The picked one is a gold block; what is on it moves up by half its lower edge. */
const AVATAR_BUTTON =
  "flex aspect-square items-center justify-center rounded-xl bg-well leading-none transition-colors hover:bg-hover aria-pressed:bg-gold aria-pressed:pb-1 aria-pressed:shadow-[inset_0_-4px_0_var(--color-gold-dark)]";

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
    <Dialog
      title="头像与颜色"
      width="max-w-lg short:max-w-3xl"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="btn btn-plain">
            取消
          </button>
          <button type="button" disabled={busy} onClick={save} className="btn btn-gold">
            {busy ? "保存中…" : "保存"}
          </button>
        </>
      }
    >
      {error && <p className={ERROR} role="alert">{error}</p>}
      {/* Landscape phones: the preview stays in sight beside what you pick from. */}
      <div className="grid gap-7 short:grid-cols-[15rem_1fr] short:gap-6">
        <div className="self-start short:sticky short:top-0">
          {/* Your nameplate on the felt, as the others will see it (the same pieces as in SeatBadge). */}
          <div className="felt flex h-28 items-center justify-center rounded-2xl" style={feltStyle(color)}>
            {/* The margin makes up for its lower edge, which is drawn outside its box. */}
            <div className="seat relative mb-[5px] w-30 sm:w-48 short:w-28">
              <SeatFace name={user.name} avatar={avatar} color={color} />
              <div className="seat-top flex h-5 items-center">
                <span className="seat-name truncate text-xs font-medium sm:text-sm short:text-xs">{user.name}</span>
              </div>
              <div className="seat-well mt-0.5 flex h-5 items-center sm:h-7 short:h-5">
                <span className="seat-stack disp tabular-nums">1000</span>
              </div>
            </div>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-pretty text-muted">
            头像显示在你的名牌上。谁的筹码最多，桌布就换成谁的颜色（换成柔和的同色系，不会太抢眼）。
          </p>
        </div>

        <div className="min-w-0 space-y-7 short:space-y-4">
          <section>
            <h3 className="disp mb-2 text-lg">头像</h3>
            <div className="grid grid-cols-7 gap-1.5 sm:grid-cols-10 short:grid-cols-[repeat(auto-fill,minmax(2rem,1fr))] short:gap-1">
              <button
                type="button"
                onClick={() => setAvatar(undefined)}
                title="不用头像（显示名字的第一个字）"
                aria-pressed={avatar === undefined}
                className={`${AVATAR_BUTTON} text-xl font-bold aria-pressed:text-white`}
              >
                {[...user.name][0]}
              </button>
              {AVATARS.map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => setAvatar(a)}
                  aria-pressed={avatar === a}
                  className={`${AVATAR_BUTTON} text-2xl short:text-[22px]`}
                >
                  {a}
                </button>
              ))}
            </div>
          </section>

          <section>
            <h3 className="disp mb-2 text-lg">颜色</h3>
            {/* On computers the ten colours stand in the ten columns of the avatars. */}
            <div className="grid grid-cols-5 gap-x-1.5 gap-y-3 sm:grid-cols-10 short:max-[50rem]:grid-cols-5">
              {PLAYER_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c === DEFAULT_COLOR ? undefined : c)}
                  aria-pressed={(color ?? DEFAULT_COLOR) === c}
                  className="group flex flex-col items-center gap-1.5 rounded-xl text-xs text-muted transition-colors hover:text-ivory aria-pressed:text-gold-light"
                >
                  <span
                    className="felt flex h-10.5 w-full items-center justify-center rounded-xl text-ivory group-aria-pressed:pb-1 group-aria-pressed:shadow-[inset_0_-4px_0_var(--color-gold-light)] short:h-8"
                    style={feltStyle(c)}
                  >
                    <Check className="hidden h-5 w-5 group-aria-pressed:block" strokeWidth={3} />
                  </span>
                  {COLOR_STYLES[c].label}
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </Dialog>
  );
}

const day = (ts: number) => {
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
};

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/** Phones leave out the last column: this one ends the slab. */
const LAST_ON_PHONES = "max-sm:rounded-r-xl max-sm:pr-3.5";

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
    <Dialog
      title="赛季排行榜"
      subtitle={season && `${day(season.startedAt)} 开始${season.endedAt ? ` · ${day(season.endedAt)} 结束` : ""}`}
      width="max-w-xl"
      onClose={onClose}
    >
      {error && <p className={ERROR} role="alert">{error}</p>}
      {!data || !season ? (
        !error && <p className="text-muted">加载中…</p>
      ) : (
        <>
          {seasons.length > 1 ? (
            <div className="seg max-w-full overflow-x-auto">
              {seasons.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setShownId(s.id)}
                  aria-pressed={s.id === season.id}
                  className="h-9 shrink-0 whitespace-nowrap px-3 outline-offset-1"
                >
                  {s.name}
                  {s.id === data.current.id && <span className="font-normal"> · 进行中</span>}
                </button>
              ))}
            </div>
          ) : (
            <h3 className="text-base font-semibold">{season.name}</h3>
          )}

          {season.players.length === 0 ? (
            <p className="slab mt-3 py-8 text-center leading-relaxed text-balance text-muted">
              还没有记录。两位以上登录了个人账号的玩家同桌，打完的每一局都会计入。
            </p>
          ) : (
            // On phones the columns stand close, so that names have room.
            <table className="slabs mt-3 whitespace-nowrap text-right max-sm:[&_tr>*+*]:pl-0 sm:[&_tr>:nth-child(n+3)]:pl-5">
              <thead>
                <tr>
                  <th className="text-left">名次</th>
                  <th className="text-left">玩家</th>
                  <th>盈亏</th>
                  <th title="本场自动结算时（出局人数到了房主的设定，或只剩一人）筹码第一的场次">冠军</th>
                  <th className={LAST_ON_PHONES}>场次</th>
                  <th className="hidden sm:table-cell">胜局</th>
                </tr>
              </thead>
              <tbody className="text-[13px] text-muted">
                {season.players.map((p, i) => (
                  <tr key={p.userId} className={i === 0 ? "is-top" : ""}>
                    <td className={`disp text-left text-base ${i === 0 ? "text-gold-light" : ""}`}>{i + 1}</td>
                    <td className="w-full max-w-0 whitespace-normal text-left">
                      <div className="flex items-center gap-2.5">
                        <AvatarDot name={p.name} avatar={p.avatar} color={p.color} className="h-7 w-7 text-sm max-[350px]:hidden" />
                        <span className="text-sm font-medium text-ivory wrap-anywhere">
                          {p.name}
                          {p.userId === me.id && <span className="tag ml-1.5">你</span>}
                        </span>
                      </div>
                    </td>
                    <td className={`disp text-base sm:text-lg ${p.net > 0 ? "text-win" : p.net < 0 ? "text-loss" : ""}`}>
                      {signed(p.net)}
                    </td>
                    <td className={p.titles > 0 ? "text-ivory" : ""}>{p.titles}</td>
                    <td className={LAST_ON_PHONES}>{p.matches}</td>
                    <td className="hidden sm:table-cell">
                      {p.handsWon}/{p.hands}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <div className="mt-3 space-y-1 text-xs leading-relaxed text-balance text-faint">
            <p>按筹码盈亏排名。只算个人账号之间的对局：公共账号的游客和 Bot 不计入，只有你一个人对 Bot 的局也不算。</p>
            <p>
              本场自动结算时（出局人数到了房主的设定，或只剩一人），筹码第一的人记一次冠军；房主手动停止的场次不评冠军。
            </p>
          </div>

          {me.isAdmin && season.id === data.current.id && (
            <section className="mt-7">
              <h3 className="flex items-center gap-2">
                <span className="disp text-lg">新赛季</span>
                <span className="tag">管理员</span>
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-balance text-muted">
                本赛季的排名会存档（随时能在上面翻看），新赛季从零开始。正在进行的对局，之后的手牌计入新赛季。
              </p>
              <div className="mt-3 flex gap-2 max-[350px]:flex-col">
                <input
                  type="text"
                  maxLength={20}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder={`名称（默认 第 ${data.current.id + 1} 赛季）`}
                  aria-label="新赛季名称"
                  className="field min-w-0 flex-1"
                />
                <button type="button" disabled={busy} onClick={startNext} className="btn btn-plain shrink-0">
                  开启新赛季
                </button>
              </div>
            </section>
          )}
        </>
      )}
    </Dialog>
  );
}
