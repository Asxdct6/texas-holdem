import { useEffect, useState, type ReactNode } from "react";
import { KeyRound, LogIn, UserPlus } from "lucide-react";
import { authApi, type AuthUser, type InviteInfo } from "../auth";

const inputClass =
  "w-full rounded-xl border border-slate-700 bg-slate-800/90 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none";
const primaryButton =
  "inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-3 text-sm font-semibold text-white shadow-lg shadow-emerald-950/50 transition hover:bg-emerald-500 active:scale-[0.99] disabled:opacity-50";

export function AuthCard({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-full items-center justify-center bg-[radial-gradient(circle_at_top,_#064e3b_0%,_#020617_60%)] p-4">
      <div className="w-full max-w-sm rounded-2xl border border-emerald-500/20 bg-slate-900/90 p-6 shadow-2xl backdrop-blur-md">
        <div className="mb-5 text-center">
          <div className="mx-auto mb-2 inline-flex h-12 w-12 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-2xl font-bold text-emerald-400">
            ♠
          </div>
          <h1 className="text-xl font-bold tracking-tight text-white">{title}</h1>
          {subtitle && <p className="mt-1 text-xs text-slate-400">{subtitle}</p>}
        </div>
        {children}
      </div>
    </div>
  );
}

export function Notice({ tone = "error", children }: { tone?: "error" | "info"; children: ReactNode }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`mb-4 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
        tone === "error"
          ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
          : "border-amber-500/30 bg-amber-500/10 text-amber-100"
      }`}
    >
      {children}
    </div>
  );
}

export function Splash({ error, onRetry }: { error?: string; onRetry?: () => void }) {
  return (
    <AuthCard title="第二届Clown Major">
      {error ? (
        <>
          <Notice>{error}</Notice>
          {onRetry && (
            <button type="button" onClick={onRetry} className={primaryButton}>
              重试
            </button>
          )}
        </>
      ) : (
        <p className="text-center text-sm text-slate-400">正在连接…</p>
      )}
    </AuthCard>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-slate-300">{label}</span>
      {children}
    </label>
  );
}

export function LoginScreen({
  setupRequired,
  sharedEntrance,
  notice,
  onSignedIn,
}: {
  setupRequired: boolean;
  /** A shared entrance exists (unknown after logging out: asked here). */
  sharedEntrance?: boolean;
  notice?: string;
  onSignedIn: (user: AuthUser) => void;
}) {
  const [shared, setShared] = useState(sharedEntrance);
  useEffect(() => {
    if (sharedEntrance !== undefined) return;
    let live = true;
    void authApi.me().then((res) => {
      if (live && !res.ok) setShared(Boolean(res.sharedEntrance));
    });
    return () => {
      live = false;
    };
  }, [sharedEntrance]);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    const res = await authApi.login(name, password);
    setBusy(false);
    if (res.ok) onSignedIn(res.user);
    else setError(res.error);
  };

  return (
    <AuthCard title="第二届Clown Major" subtitle="仅限受邀好友 · 登录后开始游戏">
      {notice && <Notice tone="info">{notice}</Notice>}
      {setupRequired && (
        <Notice tone="info">
          还没有管理员账号。第一个管理员的邀请链接在服务器数据目录的
          <code className="mx-1 text-amber-200">first-admin-invite.txt</code>
          里，请有服务器权限的人查看。
        </Notice>
      )}
      {error && <Notice>{error}</Notice>}
      <form onSubmit={submit} className="space-y-4">
        <Field label="昵称">
          <input
            name="username"
            autoComplete="username"
            required
            maxLength={16}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputClass}
          />
        </Field>
        <Field label="密码">
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={inputClass}
          />
        </Field>
        <button type="submit" disabled={busy} className={primaryButton}>
          <LogIn className="h-4 w-4" />
          {busy ? "登录中…" : "登录"}
        </button>
      </form>
      <p className="mt-4 text-center text-xs leading-relaxed text-slate-500">
        {shared ? (
          <>
            没有个人账号？用群里发的公共账号登录，进来后再填你自己的昵称；也可以向管理员要一个邀请链接。
          </>
        ) : (
          <>还没有账号？请向管理员要一个邀请链接。</>
        )}
        <br />
        忘了密码也找管理员，他可以发你一个重设密码的链接。
      </p>
    </AuthCard>
  );
}

/** Shared by the invite (new account) and reset (new password) links. */
export function LinkScreen({
  kind,
  code,
  onSignedIn,
  onCancel,
}: {
  kind: "invite" | "reset";
  code: string;
  onSignedIn: (user: AuthUser) => void;
  onCancel: () => void;
}) {
  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [loadError, setLoadError] = useState<string>();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let alive = true;
    void authApi.invite(code).then((res) => {
      if (!alive) return;
      const expected = kind === "invite" ? "register" : "reset";
      if (res.ok && res.invite.kind === expected) setInfo(res.invite);
      else setLoadError(res.ok ? "这个链接不能这样用" : res.error);
    });
    return () => {
      alive = false;
    };
  }, [code, kind]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      setError("两次输入的密码不一样");
      return;
    }
    setBusy(true);
    setError(undefined);
    const res = kind === "invite" ? await authApi.register(code, name, password) : await authApi.reset(code, password);
    setBusy(false);
    if (res.ok) onSignedIn(res.user);
    else setError(res.error);
  };

  const title = kind === "invite" ? "加入第二届Clown Major" : "设置新密码";
  if (loadError) {
    return (
      <AuthCard title={title}>
        <Notice>{loadError}</Notice>
        <button type="button" onClick={onCancel} className={primaryButton}>
          去登录
        </button>
      </AuthCard>
    );
  }
  if (!info) return <Splash />;

  return (
    <AuthCard
      title={title}
      subtitle={
        kind === "invite"
          ? `${info.invitedBy ?? "管理员"} 邀请你加入${info.admin ? "，注册后你将成为管理员" : ""}`
          : `为「${info.userName ?? ""}」设置一个新密码，其他设备上的登录会退出`
      }
    >
      {error && <Notice>{error}</Notice>}
      <form onSubmit={submit} className="space-y-4">
        {kind === "invite" ? (
          <Field label="昵称（游戏里显示的名字，最多 16 个字）">
            <input
              name="username"
              autoComplete="username"
              required
              maxLength={16}
              placeholder="如：老王"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={inputClass}
            />
          </Field>
        ) : (
          // Lets password managers file the new password under the right name.
          <input type="hidden" name="username" autoComplete="username" value={info.userName ?? ""} readOnly />
        )}
        <Field label="密码（至少 6 位）">
          <input
            name="new-password"
            type="password"
            autoComplete="new-password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={inputClass}
          />
        </Field>
        <Field label="再输一次密码">
          <input
            name="confirm-password"
            type="password"
            autoComplete="new-password"
            required
            minLength={6}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className={inputClass}
          />
        </Field>
        <button type="submit" disabled={busy} className={primaryButton}>
          {kind === "invite" ? <UserPlus className="h-4 w-4" /> : <KeyRound className="h-4 w-4" />}
          {busy ? "请稍候…" : kind === "invite" ? "注册并进入" : "保存并进入"}
        </button>
      </form>
      {kind === "invite" && (
        <p className="mt-4 text-center text-xs leading-relaxed text-slate-500">
          这台设备会一直保持登录。换手机或电脑时，用这个昵称和密码登录。
        </p>
      )}
    </AuthCard>
  );
}
