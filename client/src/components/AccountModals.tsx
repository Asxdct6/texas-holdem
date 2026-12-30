import { Fragment, useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { Check, CircleCheck, Copy, Link2 } from "lucide-react";
import {
  authApi,
  copyText,
  relativeTime,
  type AdminOverview,
  type AuthUser,
  type MemberSummary,
} from "../auth";
import { shareableUrl } from "../site";
import { Dialog } from "./Dialog";
import { AvatarDot } from "./SocialModals";

const LABEL = "mb-1.5 block text-xs text-muted";

export function ChangePasswordModal({ user, onClose }: { user: AuthUser; onClose: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);
  const formId = useId();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next !== confirm) return setError("两次输入的新密码不一样");
    setBusy(true);
    setError(undefined);
    const res = await authApi.changePassword(current, next);
    setBusy(false);
    if (res.ok) setDone(true);
    else setError(res.error);
  };

  return (
    <Dialog
      title="修改密码"
      width={done ? "max-w-sm" : "max-w-sm short:max-w-2xl"}
      onClose={onClose}
      footer={
        done ? (
          <button type="button" onClick={onClose} className="btn btn-gold">
            好的
          </button>
        ) : (
          <>
            <button type="button" onClick={onClose} className="btn btn-plain">
              取消
            </button>
            <button type="submit" form={formId} disabled={busy} className="btn btn-gold">
              {busy ? "保存中…" : "保存"}
            </button>
          </>
        )
      }
    >
      {done ? (
        <div className="flex gap-3">
          <CircleCheck className="h-5 w-5 shrink-0 text-win" />
          <div>
            <p className="font-medium">密码已修改</p>
            <p className="mt-1 leading-relaxed text-muted">其他设备上的登录已退出，下次用新密码登录。</p>
          </div>
        </div>
      ) : (
        // Landscape phones: the three fields side by side, or the last one would be out of sight.
        <form id={formId} onSubmit={submit} className="grid gap-4 short:grid-cols-3">
          <input type="hidden" name="username" autoComplete="username" value={user.name} readOnly />
          {error && <p className="note note-loss short:col-span-3" role="alert">{error}</p>}
          <label className="block">
            <span className={LABEL}>当前密码</span>
            <input type="password" autoComplete="current-password" required value={current}
              onChange={(e) => setCurrent(e.target.value)} className="field" />
          </label>
          <label className="block">
            <span className={LABEL}>新密码（至少 6 位）</span>
            <input type="password" autoComplete="new-password" required minLength={6} value={next}
              onChange={(e) => setNext(e.target.value)} className="field" />
          </label>
          <label className="block">
            <span className={LABEL}>再输一次新密码</span>
            <input type="password" autoComplete="new-password" required minLength={6} value={confirm}
              onChange={(e) => setConfirm(e.target.value)} className="field" />
          </label>
        </form>
      )}
    </Dialog>
  );
}

/** A link ready to hand over: shown in full, with a copy button. Lies on a tile or a slab. */
function LinkBox({
  url,
  note,
  main = false,
  className,
}: {
  url: string;
  note: string;
  /** Copying it is what the dialog is about now: the gold button. */
  main?: boolean;
  className: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={className}>
      <code className="field block select-all whitespace-pre-wrap wrap-anywhere text-[13px] leading-relaxed">
        {/* Browsers do not break a link after a slash by themselves: they would cut the code in two. */}
        {url.match(/[^/]*\/+|[^/]+/g)?.map((part, i) => (
          <Fragment key={i}>
            {part}
            <wbr />
          </Fragment>
        ))}
      </code>
      <div className="mt-2.5 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <span className="text-xs leading-relaxed text-muted sm:mb-(--lip)">
          {/* On a phone it wraps at the punctuation, not inside a word. */}
          {note.match(/[^，；]+[，；]?/g)?.map((part) => (
            <span key={part} className="inline-block">
              {part}
            </span>
          ))}
        </span>
        <button
          type="button"
          onClick={async () => {
            if (await copyText(url)) {
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            }
          }}
          className={`btn min-w-24 shrink-0 ${main ? "btn-gold" : "btn-plain"}`}
        >
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
          {copied ? "已复制" : "复制"}
        </button>
      </div>
    </div>
  );
}

const DAY = 86_400_000;

/** What can be done with a row: quiet text buttons, a finger tall. */
const ROW_BUTTON = "btn btn-sm btn-ghost h-9 font-medium";

/** One account: who it is on the left, what can be done with it at the right edge. */
function AccountRow({
  account: m,
  tags,
  detail,
  actions,
  children,
}: {
  account: MemberSummary;
  tags?: ReactNode;
  detail: ReactNode;
  actions?: ReactNode;
  /** Under the row: a form, a link to hand over. */
  children?: ReactNode;
}) {
  return (
    <li className="slab">
      <div className="flex gap-3">
        <AvatarDot
          name={m.name}
          avatar={m.avatar}
          color={m.color}
          className={`mt-px h-9 w-9 text-base max-[350px]:hidden ${m.disabled ? "opacity-40" : ""}`}
        />
        {/* On phones the actions do not fit beside the name: they wrap under it. The buttons hang out by
            their padding, so that it is their text that lines up with the name and the right edge. */}
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="min-w-0 sm:flex-1">
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span className={`font-medium text-balance wrap-anywhere ${m.disabled ? "text-faint" : ""}`}>{m.name}</span>
              {tags}
              {m.disabled && <span className="tag tag-loss">已停用</span>}
            </div>
            <p className="mt-0.5 text-xs tabular-nums text-faint">{detail}</p>
          </div>
          {actions && <div className="-mx-2.5 -my-2 flex flex-wrap">{actions}</div>}
        </div>
      </div>
      {children}
    </li>
  );
}

export function AdminPanel({ me, onClose }: { me: AuthUser; onClose: () => void }) {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [error, setError] = useState<string>();
  const [makeAdmin, setMakeAdmin] = useState(false);
  const [invite, setInvite] = useState<{ url: string; admin: boolean } | null>(null);
  const [resetFor, setResetFor] = useState<{ userId: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await authApi.overview();
    if (res.ok) setData(res);
    else setError(res.error);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(true);
    setError(undefined);
    const res = await fn();
    setBusy(false);
    if (!res.ok) setError(res.error);
    await load();
    return res.ok;
  };

  const newInvite = async () => {
    setBusy(true);
    setError(undefined);
    const res = await authApi.createInvite(makeAdmin);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setInvite({ url: shareableUrl(`/invite/${res.code}`), admin: makeAdmin });
    await load();
  };

  const newResetLink = async (m: MemberSummary) => {
    setBusy(true);
    setError(undefined);
    const res = await authApi.resetLink(m.id);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setResetFor({ userId: m.id, url: shareableUrl(`/reset/${res.code}`) });
  };

  const now = Date.now();
  const certDays = data?.certExpiresAt ? Math.floor((data.certExpiresAt - now) / DAY) : null;
  const members = data?.users.filter((u) => !u.isShared) ?? [];

  return (
    <Dialog title="成员管理" width="max-w-xl" onClose={onClose}>
      <div className="space-y-7 short:space-y-5">
        {/* In view however far the list is scrolled: it may answer a button at its end. It sticks right
            under the title, over the dialog's own padding. */}
        {error && <p className="note note-loss sticky -top-3 z-10 shadow-card" role="alert">{error}</p>}
        {certDays !== null && certDays < 30 && (
          <div className="note note-warn">
            <p className="font-medium">服务器证书{certDays < 0 ? "已经过期" : `还有 ${certDays} 天到期`}</p>
            <p className="mt-0.5 text-pretty text-ivory/75">
              请在保管根证书的电脑上运行 <code className="inline-block text-ivory">scripts/tls/holdem-ca.sh rotate</code>{" "}
              换新证书并部署。换好后每个人要按安装页提示重新装一次，大厅里已经在提醒大家。
            </p>
          </div>
        )}

        <section>
          <h3 className="disp text-lg">邀请新朋友</h3>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1">
            {/* With a link made, copying it is the main action: the gold moves there. */}
            <button type="button" disabled={busy} onClick={newInvite} className={`btn ${invite ? "btn-plain" : "btn-gold"}`}>
              <Link2 className="h-4 w-4" />
              生成邀请链接
            </button>
            {/* Level with the button's face, not with its thick edge. */}
            <label className="mb-(--lip) flex cursor-pointer items-center gap-2 py-1.5 text-[13px] text-muted">
              <input
                type="checkbox"
                checked={makeAdmin}
                onChange={(e) => setMakeAdmin(e.target.checked)}
                className="check"
              />
              注册后成为管理员
            </label>
          </div>
          {invite && (
            <LinkBox
              url={invite.url}
              note={`7 天内有效，只能注册一个账号${invite.admin ? "（管理员）" : ""}`}
              main
              className="tile mt-4 p-3.5"
            />
          )}

          {data && data.invites.length > 0 && (
            <>
              <h4 className={`${LABEL} mt-5`}>还没用的邀请（{data.invites.length}）</h4>
              <ul className="space-y-1.5">
                {data.invites.map((i) => (
                  <li key={i.id} className="slab flex items-center justify-between gap-3 py-1 pr-1">
                    <span className="flex flex-wrap items-center gap-x-1.5 py-1">
                      <span className="font-medium wrap-anywhere">{i.createdByName ?? "服务器"}</span>
                      <span className="text-xs tabular-nums text-faint">
                        {relativeTime(i.createdAt, now)}生成，{relativeTime(i.expiresAt, now)}过期
                      </span>
                      {i.admin && <span className="tag">管理员</span>}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => run(() => authApi.revokeInvite(i.id))}
                      className={`${ROW_BUTTON} text-loss`}
                    >
                      作废
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section>
          <h3 className="disp mb-2.5 text-lg">成员{data ? `（${members.length}）` : ""}</h3>
          {!data ? (
            <p className="text-muted">加载中…</p>
          ) : (
            <ul className="space-y-1.5">
              {members.map((m) => {
                const self = m.id === me.id;
                return (
                  <AccountRow
                    key={m.id}
                    account={m}
                    tags={
                      <>
                        {m.isAdmin && <span className="tag">管理员</span>}
                        {self && <span className="tag">你</span>}
                      </>
                    }
                    detail={`最近上线 ${relativeTime(m.lastSeenAt, now)}`}
                    actions={
                      !self && (
                        <>
                          {!m.disabled && (
                            <>
                              <button type="button" disabled={busy} onClick={() => newResetLink(m)} className={ROW_BUTTON}>
                                重设密码链接
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => run(() => authApi.updateUser(m.id, { isAdmin: !m.isAdmin }))}
                                className={ROW_BUTTON}
                              >
                                {m.isAdmin ? "取消管理员" : "设为管理员"}
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              if (!m.disabled && !window.confirm(`停用「${m.name}」？他会立刻被退出登录，之后不能再登录，直到你恢复。`)) return;
                              void run(() => authApi.updateUser(m.id, { disabled: !m.disabled }));
                            }}
                            className={`${ROW_BUTTON} ${m.disabled ? "" : "text-loss"}`}
                          >
                            {m.disabled ? "恢复" : "停用"}
                          </button>
                        </>
                      )
                    }
                  >
                    {resetFor?.userId === m.id && (
                      <LinkBox
                        url={resetFor.url}
                        note="24 小时内有效，发给他本人；设好新密码后旧的登录都会退出"
                        className="mt-2.5"
                      />
                    )}
                  </AccountRow>
                );
              })}
            </ul>
          )}
        </section>

        {data && <SharedEntrances users={data.users.filter((u) => u.isShared)} busy={busy} now={now} run={run} />}
      </div>
    </Dialog>
  );
}

/** What to post in the group chat for a shared entrance. */
function shareText(name: string, password: string): string {
  return `第二届Clown Major 公共入口\n${shareableUrl("/")}\n账号：${name}\n密码：${password}\n登录后填你自己的昵称就能玩。`;
}

/**
 * Shared entrances: one name and password for everyone, each device then picks a nickname and sits
 * as a guest. Admins make them, change their password (signing every device out) and disable them.
 */
function SharedEntrances({
  users,
  busy,
  now,
  run,
}: {
  users: MemberSummary[];
  busy: boolean;
  now: number;
  run: (fn: () => Promise<{ ok: boolean; error?: string }>) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [pwFor, setPwFor] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [share, setShare] = useState<{ userId: string | null; text: string } | null>(null);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (await run(() => authApi.createShared(n, password))) {
      setShare({ userId: null, text: shareText(n, password) });
      setName("");
      setPassword("");
    }
  };

  const changePassword = async (e: React.FormEvent, m: MemberSummary) => {
    e.preventDefault();
    if (!window.confirm(`改「${m.name}」的密码？所有用它登录的设备会立刻退出，要用新密码重新登录。`)) return;
    if (await run(() => authApi.setSharedPassword(m.id, newPassword))) {
      setShare({ userId: m.id, text: shareText(m.name, newPassword) });
      setPwFor(null);
      setNewPassword("");
    }
  };

  return (
    <section>
      <h3 className="disp text-lg">公共账号</h3>
      <p className="mb-3 mt-1 text-xs leading-relaxed text-pretty text-muted">
        大家用同一个账号和密码登录，进来后各自填昵称，按游客入座。适合不想登录个人账号的设备。密码只有管理员能改；改了以后，所有用它登录的设备都会退出。
      </p>
      {users.length > 0 && (
        <ul className="space-y-1.5">
          {users.map((m) => (
            <AccountRow
              key={m.id}
              account={m}
              detail={`${m.disabled ? "" : `${m.devices ?? 0} 台设备已登录 · `}最近登录 ${relativeTime(m.lastSeenAt, now)}`}
              actions={
                <>
                  {!m.disabled && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => { setPwFor(pwFor === m.id ? null : m.id); setNewPassword(""); }}
                      className={ROW_BUTTON}
                    >
                      改密码
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (!m.disabled && !window.confirm(`停用公共账号「${m.name}」？所有用它登录的设备会立刻退出，直到你恢复。`)) return;
                      void run(() => authApi.updateUser(m.id, { disabled: !m.disabled }));
                    }}
                    className={`${ROW_BUTTON} ${m.disabled ? "" : "text-loss"}`}
                  >
                    {m.disabled ? "恢复" : "停用"}
                  </button>
                </>
              }
            >
              {pwFor === m.id && (
                <form onSubmit={(e) => changePassword(e, m)} className="mt-2.5 flex gap-2">
                  <input type="text" required minLength={8} maxLength={128} autoComplete="off" aria-label="新密码"
                    placeholder="新密码（至少 8 位）" value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
                    className="field min-w-0 flex-1" />
                  <button type="submit" disabled={busy} className="btn btn-plain shrink-0">
                    保存
                  </button>
                </form>
              )}
              {share?.userId === m.id && (
                <LinkBox url={share.text} note="新密码已生效，把这段发到群里" className="mt-2.5" />
              )}
            </AccountRow>
          ))}
        </ul>
      )}
      <form onSubmit={create} className="tile mt-4 grid gap-2 p-3.5 sm:grid-cols-[1fr_1fr_auto]">
        <input type="text" required maxLength={16} autoComplete="off" aria-label="公共账号名"
          placeholder="账号名（如 clown）" value={name} onChange={(e) => setName(e.target.value)} className="field" />
        <input type="text" required minLength={8} maxLength={128} autoComplete="off" aria-label="公共账号密码"
          placeholder="密码（至少 8 位）" value={password} onChange={(e) => setPassword(e.target.value)} className="field" />
        <button type="submit" disabled={busy} className="btn btn-plain">
          新建公共账号
        </button>
      </form>
      {share && share.userId === null && (
        <LinkBox url={share.text} note="把这段发到群里；密码之后可以在这里改" className="tile mt-4 p-3.5" />
      )}
    </section>
  );
}
