import { useEffect, useState, type ReactNode } from "react";
import { authApi, type AuthUser, type InviteInfo } from "../auth";
import { Brand } from "./Brand";

const primaryButton = "btn btn-gold h-12 w-full text-base";

/**
 * The house's name, then a form or a message. On a landscape phone they stand side by side:
 * one above the other, the form would start below the screen.
 */
export function AuthCard({ note, children }: { note?: string; children?: ReactNode }) {
  return (
    <div className="felt felt-quiet flex min-h-full items-center justify-center p-3 sm:p-4">
      <div
        className={`panel w-full max-w-sm p-6 text-sm sm:p-8 ${
          children ? "short:grid short:max-w-2xl short:grid-cols-[13rem_minmax(0,1fr)] short:items-center short:gap-6 short:p-5" : ""
        }`}
      >
        <Brand note={note} />
        {children && <div className="mt-6 space-y-4 short:mt-0 short:space-y-3">{children}</div>}
      </div>
    </div>
  );
}

export function Notice({ tone = "error", children }: { tone?: "error" | "info"; children: ReactNode }) {
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`note text-pretty ${tone === "error" ? "note-loss" : ""}`}>
      {children}
    </div>
  );
}

export function Splash({ error, onRetry }: { error?: string; onRetry?: () => void }) {
  if (!error) return <AuthCard note="正在连接…" />;
  return (
    <AuthCard>
      <Notice>{error}</Notice>
      {onRetry && (
        <button type="button" onClick={onRetry} className={primaryButton}>
          重试
        </button>
      )}
    </AuthCard>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs text-muted">{label}</span>
      {children}
    </label>
  );
}

/** The small print under a form. */
function Hint({ children }: { children: ReactNode }) {
  return <p className="text-xs leading-relaxed text-faint">{children}</p>;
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
    <AuthCard note="仅限受邀好友 · 登录后开始游戏">
      {notice && <Notice tone="info">{notice}</Notice>}
      {setupRequired && (
        <Notice tone="info">
          还没有管理员账号。第一个管理员的邀请链接在服务器数据目录的
          <code className="mx-1 font-sans text-ivory">first-admin-invite.txt</code>
          里，请有服务器权限的人查看。
        </Notice>
      )}
      {error && <Notice>{error}</Notice>}
      <form onSubmit={submit} className="space-y-4 short:space-y-3">
        <Field label="昵称">
          <input
            name="username"
            autoComplete="username"
            required
            maxLength={16}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="field"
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
            className="field"
          />
        </Field>
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? "登录中…" : "登录"}
        </button>
      </form>
      <Hint>
        {shared ? (
          <>
            没有账号？用群里发的公共账号登录，再填自己的昵称；
            <span className="inline-block">也可以找管理员要一个邀请链接。</span>
          </>
        ) : (
          "没有账号？找管理员要一个邀请链接。"
        )}
        <br />
        忘了密码？找管理员要一个重设密码的链接。
      </Hint>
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

  if (loadError) {
    return (
      <AuthCard note={kind === "invite" ? undefined : "设置新密码"}>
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
      note={
        kind === "invite"
          ? `${info.invitedBy ?? "管理员"} 邀请你加入${info.admin ? "，注册后你将成为管理员" : ""}`
          : `为「${info.userName ?? ""}」设置一个新密码，其他设备上的登录会退出`
      }
    >
      {error && <Notice>{error}</Notice>}
      <form onSubmit={submit} className="space-y-4 short:space-y-3">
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
              className="field"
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
            className="field"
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
            className="field"
          />
        </Field>
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? "请稍候…" : kind === "invite" ? "注册并进入" : "保存并进入"}
        </button>
      </form>
      {kind === "invite" && (
        <Hint>
          这台设备会一直保持登录。
          <span className="inline-block">换手机或电脑时，用这个昵称和密码登录。</span>
        </Hint>
      )}
    </AuthCard>
  );
}
