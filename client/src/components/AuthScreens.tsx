import { useEffect, useState, type ReactNode } from "react";
import { KeyRound, LogIn, UserPlus } from "lucide-react";
import { authApi, type AuthUser, type InviteInfo } from "../auth";

const inputClass =
  "w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#040812]/85 px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder:text-[#7FA1C3]/60 focus:border-[#00E5FF] focus:outline-none";
const primaryButton =
  "p3r-skew p3r-wipe inline-flex w-full items-center justify-center border border-[#3CE2FF] bg-[#3CE2FF] py-3 text-sm font-black text-[#000000] shadow-[5px_5px_0_#C4001A] disabled:opacity-50";

export function AuthCard({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="relative isolate flex min-h-full items-center justify-center bg-transparent p-4 overflow-hidden">
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-20 bg-[#015FCC]/30"
        style={{ clipPath: "polygon(0 0, 68% 0, 36% 100%, 0 100%)" }}
      />
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-20 bg-[#3CE2FF]/50"
        style={{ clipPath: "polygon(69.1% 0, 69.35% 0, 37.35% 100%, 37.1% 100%)" }}
      />
      <div className="p3r-glass relative w-full max-w-sm rounded-[2px] border-2 border-[#FFFFFF]/85 bg-[#040812]/90 p-6 shadow-[8px_8px_0_#C4001A]">
        <div className="mb-5 text-center">
          <div className="p3r-skew mx-auto mb-2.5 inline-flex h-12 w-12 items-center justify-center border-2 border-[#FFFFFF] bg-[#015FCC] text-2xl font-bold text-[#FFFFFF] shadow-[4px_4px_0_#C4001A]">
            <span className="p3r-unskew">♠</span>
          </div>
          <h1 className="p3r-display text-2xl font-black tracking-tight text-[#FFFFFF]">{title}</h1>
          {subtitle && <p className="mt-1 text-xs font-semibold text-[#3CE2FF]">{subtitle}</p>}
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
      className={`mb-4 border px-3.5 py-2.5 text-xs leading-relaxed ${
        tone === "error"
          ? "border-[#FF2A54] bg-[#2a0714]/85 text-[#ffe4ea]"
          : "border-[#00E5FF]/55 bg-[#00E5FF]/10 text-[#F8FAFC]"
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
              <span className="p3r-unskew inline-block">重试</span>
            </button>
          )}
        </>
      ) : (
        <p className="text-center text-sm text-[#7FA1C3]">正在连接…</p>
      )}
    </AuthCard>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-bold text-[#7FA1C3]">{label}</span>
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
          <span className="p3r-unskew inline-flex items-center gap-2">
            <LogIn className="h-4 w-4" />
            {busy ? "登录中…" : "登录"}
          </span>
        </button>
      </form>
      <p className="mt-4 text-center text-xs leading-relaxed text-[#7FA1C3]">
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
          <span className="p3r-unskew inline-block">去登录</span>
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
          <span className="p3r-unskew inline-flex items-center gap-2">
            {kind === "invite" ? <UserPlus className="h-4 w-4" /> : <KeyRound className="h-4 w-4" />}
            {busy ? "请稍候…" : kind === "invite" ? "注册并进入" : "保存并进入"}
          </span>
        </button>
      </form>
      {kind === "invite" && (
        <p className="mt-4 text-center text-xs leading-relaxed text-[#7FA1C3]">
          这台设备会一直保持登录。换手机或电脑时，用这个昵称和密码登录。
        </p>
      )}
    </AuthCard>
  );
}
