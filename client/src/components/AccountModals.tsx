import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Copy, Link2, ShieldCheck, X } from "lucide-react";
import {
  authApi,
  copyText,
  relativeTime,
  type AdminOverview,
  type AuthUser,
  type MemberSummary,
} from "../auth";
import { shareableUrl } from "../site";

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b-2 border-nb-ink px-5 py-3.5">
          <h2 className="text-base font-semibold text-white">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto p-5 text-sm">{children}</div>
      </div>
    </div>
  );
}

const inputClass =
  "w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-white focus:border-emerald-500 focus:outline-none";

export function ChangePasswordModal({ user, onClose }: { user: AuthUser; onClose: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);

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
    <Modal title="修改密码" onClose={onClose}>
      {done ? (
        <div className="space-y-4">
          <p className="text-emerald-300">密码已修改。其他设备上的登录已退出，下次用新密码登录。</p>
          <button type="button" onClick={onClose} className="rounded-md nb-sm nb-press bg-emerald-400 px-4 py-2 font-bold text-nb-ink">
            好的
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <input type="hidden" name="username" autoComplete="username" value={user.name} readOnly />
          {error && <p className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</p>}
          <label className="block space-y-1">
            <span className="text-xs text-slate-400">当前密码</span>
            <input type="password" autoComplete="current-password" required value={current}
              onChange={(e) => setCurrent(e.target.value)} className={inputClass} />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-slate-400">新密码（至少 6 位）</span>
            <input type="password" autoComplete="new-password" required minLength={6} value={next}
              onChange={(e) => setNext(e.target.value)} className={inputClass} />
          </label>
          <label className="block space-y-1">
            <span className="text-xs text-slate-400">再输一次新密码</span>
            <input type="password" autoComplete="new-password" required minLength={6} value={confirm}
              onChange={(e) => setConfirm(e.target.value)} className={inputClass} />
          </label>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="nb-sm nb-press rounded-md bg-slate-800 px-4 py-2 font-semibold text-slate-300 hover:bg-slate-700">
              取消
            </button>
            <button type="submit" disabled={busy} className="rounded-md nb-sm nb-press bg-emerald-400 px-4 py-2 font-bold text-nb-ink hover:bg-emerald-300 disabled:opacity-50">
              {busy ? "保存中…" : "保存"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/** A link ready to hand over: shown in full, with a copy button. */
function LinkBox({ url, note }: { url: string; note: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
      <div className="whitespace-pre-wrap break-all font-mono text-xs text-emerald-100 select-all">{url}</div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-[11px] text-emerald-200/70">{note}</span>
        <button
          type="button"
          onClick={async () => {
            if (await copyText(url)) {
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            }
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded-md nb-sm nb-press bg-emerald-400 px-2.5 py-1 text-xs font-bold text-nb-ink hover:bg-emerald-300"
        >
          <Copy className="h-3.5 w-3.5" />
          {copied ? "已复制" : "复制"}
        </button>
      </div>
    </div>
  );
}

const DAY = 86_400_000;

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

  return (
    <Modal title="成员管理" onClose={onClose}>
      {error && <p className="mb-3 rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-200" role="alert">{error}</p>}
      {certDays !== null && certDays < 30 && (
        <p className="mb-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
          服务器证书 {certDays < 0 ? "已经过期" : `还有 ${certDays} 天到期`}：请在保管根证书的电脑上运行
          <code className="mx-1">scripts/tls/holdem-ca.sh rotate</code>换新证书并部署。换好后每个人要按安装页提示重新装一次，大厅里已经在提醒大家。
        </p>
      )}

      <section className="space-y-2">
        <h3 className="font-semibold text-white">邀请新朋友</h3>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={newInvite}
            className="inline-flex items-center gap-1.5 rounded-md nb-sm nb-press bg-emerald-400 px-3.5 py-2 font-bold text-nb-ink hover:bg-emerald-300 disabled:opacity-50"
          >
            <Link2 className="h-4 w-4" />
            生成邀请链接
          </button>
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-300">
            <input type="checkbox" checked={makeAdmin} onChange={(e) => setMakeAdmin(e.target.checked)} className="accent-emerald-500" />
            注册后成为管理员
          </label>
        </div>
        {invite && (
          <LinkBox
            url={invite.url}
            note={`7 天内有效，只能注册一个账号${invite.admin ? "（管理员）" : ""}`}
          />
        )}
      </section>

      {data && <SharedEntrances users={data.users.filter((u) => u.isShared)} busy={busy} now={now} run={run} />}

      {data && data.invites.length > 0 && (
        <section className="mt-5 space-y-2">
          <h3 className="font-semibold text-white">还没用的邀请（{data.invites.length}）</h3>
          <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800">
            {data.invites.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs text-slate-300">
                <span>
                  {i.createdByName ?? "服务器"} {relativeTime(i.createdAt, now)}生成 · {relativeTime(i.expiresAt, now)}过期
                  {i.admin && <span className="ml-1 text-amber-300">· 管理员</span>}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run(() => authApi.revokeInvite(i.id))}
                  className="shrink-0 rounded-md bg-slate-800 px-2 py-1 text-slate-300 hover:bg-slate-700"
                >
                  作废
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-5 space-y-2">
        <h3 className="font-semibold text-white">成员{data ? `（${data.users.filter((u) => !u.isShared).length}）` : ""}</h3>
        {!data ? (
          <p className="text-xs text-slate-500">加载中…</p>
        ) : (
          <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800">
            {data.users.filter((u) => !u.isShared).map((m) => {
              const self = m.id === me.id;
              return (
                <li key={m.id} className="px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`font-semibold ${m.disabled ? "text-slate-500 line-through" : "text-white"}`}>{m.name}</span>
                    {m.isAdmin && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                        <ShieldCheck className="h-3 w-3" />
                        管理员
                      </span>
                    )}
                    {self && <span className="rounded bg-slate-700 px-1.5 py-0.5 text-[10px] text-slate-300">你</span>}
                    {m.disabled && <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-300">已停用</span>}
                    <span className="ml-auto text-[11px] text-slate-500">最近上线 {relativeTime(m.lastSeenAt, now)}</span>
                  </div>
                  {!self && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                      {!m.disabled && (
                        <button type="button" disabled={busy} onClick={() => newResetLink(m)}
                          className="rounded-md bg-slate-800 px-2 py-1 text-slate-300 hover:bg-slate-700">
                          重设密码链接
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          if (!m.disabled && !window.confirm(`停用「${m.name}」？他会立刻被退出登录，之后不能再登录，直到你恢复。`)) return;
                          void run(() => authApi.updateUser(m.id, { disabled: !m.disabled }));
                        }}
                        className={`rounded-md px-2 py-1 ${m.disabled ? "bg-emerald-700/40 text-emerald-200" : "bg-rose-900/40 text-rose-200"} hover:brightness-125`}
                      >
                        {m.disabled ? "恢复" : "停用"}
                      </button>
                      {!m.disabled && (
                        <button type="button" disabled={busy}
                          onClick={() => run(() => authApi.updateUser(m.id, { isAdmin: !m.isAdmin }))}
                          className="rounded-md bg-slate-800 px-2 py-1 text-slate-300 hover:bg-slate-700">
                          {m.isAdmin ? "取消管理员" : "设为管理员"}
                        </button>
                      )}
                    </div>
                  )}
                  {resetFor?.userId === m.id && (
                    <LinkBox url={resetFor.url} note="24 小时内有效，发给他本人；设好新密码后旧的登录都会退出" />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </Modal>
  );
}

const smallInput =
  "min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none";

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
    <section className="mt-5 space-y-2">
      <h3 className="font-semibold text-white">公共账号</h3>
      <p className="text-xs leading-relaxed text-slate-400">
        大家用同一个账号和密码登录，进来后各自填昵称，按游客入座。适合不想登录个人账号的设备。密码只有管理员能改；改了以后，所有用它登录的设备都会退出。
      </p>
      {users.length > 0 && (
        <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800">
          {users.map((m) => (
            <li key={m.id} className="px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`font-semibold ${m.disabled ? "text-slate-500 line-through" : "text-white"}`}>{m.name}</span>
                {m.disabled ? (
                  <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-300">已停用</span>
                ) : (
                  <span className="text-[11px] text-slate-400">{m.devices ?? 0} 台设备已登录</span>
                )}
                <span className="ml-auto text-[11px] text-slate-500">最近登录 {relativeTime(m.lastSeenAt, now)}</span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                {!m.disabled && (
                  <button type="button" disabled={busy}
                    onClick={() => { setPwFor(pwFor === m.id ? null : m.id); setNewPassword(""); }}
                    className="rounded-md bg-slate-800 px-2 py-1 text-slate-300 hover:bg-slate-700">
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
                  className={`rounded-md px-2 py-1 ${m.disabled ? "bg-emerald-700/40 text-emerald-200" : "bg-rose-900/40 text-rose-200"} hover:brightness-125`}
                >
                  {m.disabled ? "恢复" : "停用"}
                </button>
              </div>
              {pwFor === m.id && (
                <form onSubmit={(e) => changePassword(e, m)} className="mt-2 flex gap-1.5">
                  <input type="text" required minLength={8} maxLength={128} autoComplete="off" aria-label="新密码"
                    placeholder="新密码（至少 8 位）" value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
                    className={smallInput} />
                  <button type="submit" disabled={busy}
                    className="shrink-0 rounded-md nb-sm nb-press bg-emerald-400 px-3 py-1.5 text-xs font-bold text-nb-ink hover:bg-emerald-300 disabled:opacity-50">
                    保存
                  </button>
                </form>
              )}
              {share?.userId === m.id && <LinkBox url={share.text} note="新密码已生效，把这段发到群里" />}
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={create} className="grid grid-cols-2 gap-1.5">
        <input type="text" required maxLength={16} autoComplete="off" aria-label="公共账号名"
          placeholder="账号名（如 clown）" value={name} onChange={(e) => setName(e.target.value)} className={smallInput} />
        <input type="text" required minLength={8} maxLength={128} autoComplete="off" aria-label="公共账号密码"
          placeholder="密码（至少 8 位）" value={password} onChange={(e) => setPassword(e.target.value)} className={smallInput} />
        <button type="submit" disabled={busy}
          className="col-span-2 rounded-md nb-sm nb-press bg-emerald-400 px-3 py-1.5 text-xs font-bold text-nb-ink hover:bg-emerald-300 disabled:opacity-50">
          新建公共账号
        </button>
      </form>
      {share && share.userId === null && <LinkBox url={share.text} note="把这段发到群里；密码之后可以在这里改" />}
    </section>
  );
}
