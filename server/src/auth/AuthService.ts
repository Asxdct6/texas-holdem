import {
  createHash,
  randomBytes,
  randomUUID,
  scrypt as scryptCb,
  timingSafeEqual,
  type ScryptOptions,
} from "node:crypto";
import {
  existsSync,
  mkdirSync,
  promises as fs,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { isAvatar, isPlayerColor, type PlayerColor } from "@holdem/shared";

/**
 * Accounts for the friend circle: an admin hands out invite links, each friend picks a name and a
 * password once, and a long-lived cookie keeps them signed in on that device.
 *
 * users.json (owner-only, next to the rooms) holds password hashes and only *hashes* of session
 * tokens and invite codes: a copy of the file signs nobody in.
 */

export interface PublicUser {
  id: string;
  name: string;
  isAdmin: boolean;
  /**
   * A shared entrance: everyone who knows its password signs in with it, and each device then
   * plays under a nickname of its own (a guest seat, not tied to the account).
   */
  isShared: boolean;
  /** Picked by the player (personal accounts; a shared entrance keeps the default look). */
  avatar?: string;
  color?: PlayerColor;
}

interface UserRecord extends Omit<PublicUser, "isShared"> {
  hallSubject?: string;
  shared?: boolean;
  passwordHash: string;
  createdAt: number;
  invitedBy?: string;
  disabled?: boolean;
  lastSeenAt?: number;
}

interface InviteRecord {
  id: string;
  codeHash: string;
  /** register: a new account; reset: a new password for `userId`. */
  kind: "register" | "reset";
  admin: boolean;
  userId?: string;
  /** null: made by the server itself (first admin, recovery). */
  createdBy: string | null;
  createdAt: number;
  expiresAt: number;
  usedAt?: number;
}

interface SessionRecord {
  id: string;
  tokenHash: string;
  userId: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
}

interface AuthFile {
  v: 1;
  users: UserRecord[];
  invites: InviteRecord[];
  sessions: SessionRecord[];
}

export class AuthError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
  ) {
    super(message);
  }
}

const DAY = 24 * 60 * 60 * 1000;
export const SESSION_TTL_MS = 180 * DAY;
/** A session used again after this long gets its 180 days restarted. */
const SESSION_RENEW_AFTER_MS = DAY;
const INVITE_TTL_MS = 7 * DAY;
const RESET_TTL_MS = DAY;
const FIRST_ADMIN_TTL_MS = 30 * DAY;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 10;
/**
 * A shared account is typed by many people, often several behind one Wi-Fi: its wrong passwords
 * count apart from personal logins and may reach these before new devices have to wait.
 */
export const SHARED_LOGIN_MAX_PER_IP = 30;
export const SHARED_LOGIN_MAX_TOTAL = 100;
/** More guesses allowed, so a longer password. */
const SHARED_PASSWORD_MIN = 8;
const NAME_MAX = 16;
const PASSWORD_MIN = 6;
const PASSWORD_MAX = 128;

export const FIRST_ADMIN_FILE = "first-admin-invite.txt";
/** Create this (empty) file in the data dir and restart: a new admin invite is written. */
export const ADMIN_RECOVERY_TRIGGER = "admin-recovery";

// --- passwords ------------------------------------------------------------------------------

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

function scrypt(password: string, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, n, r, p, saltB64, keyB64] = stored.split("$");
  if (algo !== "scrypt" || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, "base64");
  const key = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return timingSafeEqual(key, expected);
}

/** Checked against when the name is unknown, so a wrong name costs as long as a wrong password. */
let dummyHash: Promise<string> | undefined;

// --- names ----------------------------------------------------------------------------------

export function cleanName(raw: unknown): string {
  return String(raw ?? "")
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const nameKey = (name: string) => cleanName(name).toLowerCase();

function checkName(name: string): void {
  if (!name) throw new AuthError("BAD_NAME", "请填写昵称");
  if ([...name].length > NAME_MAX) throw new AuthError("BAD_NAME", `昵称最多 ${NAME_MAX} 个字`);
  if (/^bot[-_ ]/i.test(name)) throw new AuthError("BAD_NAME", "“BOT-”开头的名字留给机器人");
}

function checkPassword(password: unknown, min = PASSWORD_MIN): asserts password is string {
  if (typeof password !== "string" || password.length < min) {
    throw new AuthError("BAD_PASSWORD", `${min === PASSWORD_MIN ? "" : "公共账号的"}密码至少 ${min} 位`);
  }
  if (password.length > PASSWORD_MAX) throw new AuthError("BAD_PASSWORD", "密码太长了");
}

// --- tokens ---------------------------------------------------------------------------------

const newSecret = (bytes: number) => randomBytes(bytes).toString("base64url");
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

// --- storage --------------------------------------------------------------------------------

export class AuthStore {
  readonly file: string;
  private writing: Promise<void> = Promise.resolve();

  constructor(readonly dataDir: string) {
    this.file = path.join(dataDir, "users.json");
  }

  load(): AuthFile {
    let raw: string;
    try {
      raw = readFileSync(this.file, "utf8");
    } catch {
      return { v: 1, users: [], invites: [], sessions: [] };
    }
    const parsed = JSON.parse(raw) as AuthFile; // a broken file must stop the server, not wipe accounts
    if (parsed?.v !== 1 || !Array.isArray(parsed.users)) {
      throw new Error(`[Auth] ${this.file}: unknown format`);
    }
    return {
      v: 1,
      users: parsed.users,
      invites: parsed.invites ?? [],
      sessions: parsed.sessions ?? [],
    };
  }

  save(data: AuthFile): Promise<void> {
    const body = JSON.stringify(data, null, 1);
    this.writing = this.writing
      .catch(() => undefined)
      .then(async () => {
        await fs.mkdir(this.dataDir, { recursive: true });
        const tmp = `${this.file}.${randomBytes(4).toString("hex")}.tmp`;
        await fs.writeFile(tmp, body, { encoding: "utf8", mode: 0o600 });
        await fs.rename(tmp, this.file);
      })
      .catch((err) => console.error("[Auth] Failed saving users:", err));
    return this.writing;
  }

  idle(): Promise<void> {
    return this.writing.catch(() => undefined);
  }
}

// --- service --------------------------------------------------------------------------------

export interface UserSummary extends PublicUser {
  disabled: boolean;
  createdAt: number;
  lastSeenAt?: number;
  invitedByName?: string;
  /** Devices signed in right now (shown for shared entrances: how far the password has spread). */
  devices: number;
}

export interface InviteSummary {
  id: string;
  admin: boolean;
  createdAt: number;
  expiresAt: number;
  createdByName?: string;
}

export interface InviteInfo {
  kind: "register" | "reset";
  admin: boolean;
  invitedBy?: string;
  /** reset links: whose password. */
  userName?: string;
  expiresAt: number;
}

export interface SignedIn {
  user: PublicUser;
  token: string;
}

export class AuthService {
  private data: AuthFile;
  private failures = new Map<string, number[]>();

  constructor(
    private readonly store: AuthStore,
    private readonly now: () => number = Date.now,
  ) {
    this.data = store.load();
    this.prune();
  }

  // --- reading ---

  hasUsers(): boolean {
    return this.data.users.length > 0;
  }

  /** The session a cookie token belongs to, sliding its expiry forward if it was idle a day. */
  authenticate(token: string | undefined): { user: PublicUser; sessionId: string; renewed: boolean } | null {
    if (!token) return null;
    const hash = sha256(token);
    const now = this.now();
    const session = this.data.sessions.find((s) => s.tokenHash === hash);
    if (!session || session.expiresAt <= now) return null;
    const user = this.userById(session.userId);
    if (!user || user.disabled) return null;
    let renewed = false;
    if (now - session.lastSeenAt > SESSION_RENEW_AFTER_MS) {
      session.lastSeenAt = now;
      session.expiresAt = now + SESSION_TTL_MS;
      user.lastSeenAt = now;
      renewed = true;
      this.persist();
    }
    return { user: toPublic(user), sessionId: session.id, renewed };
  }

  isSessionActive(sessionId: string | undefined): boolean {
    if (!sessionId) return false;
    const s = this.data.sessions.find((x) => x.id === sessionId);
    if (!s || s.expiresAt <= this.now()) return false;
    const user = this.userById(s.userId);
    return Boolean(user && !user.disabled);
  }

  peekInvite(code: string): InviteInfo | null {
    const invite = this.findInvite(code);
    if (!invite) return null;
    return {
      kind: invite.kind,
      admin: invite.admin,
      invitedBy: invite.createdBy ? this.userById(invite.createdBy)?.name : undefined,
      userName: invite.userId ? this.userById(invite.userId)?.name : undefined,
      expiresAt: invite.expiresAt,
    };
  }

  listUsers(): UserSummary[] {
    const now = this.now();
    return this.data.users.map((u) => ({
      ...toPublic(u),
      disabled: Boolean(u.disabled),
      createdAt: u.createdAt,
      lastSeenAt: u.lastSeenAt,
      invitedByName: u.invitedBy ? this.userById(u.invitedBy)?.name : undefined,
      devices: this.data.sessions.filter((s) => s.userId === u.id && s.expiresAt > now).length,
    }));
  }

  /**
   * A personal account's avatar and colour (see @holdem/shared social.ts); null takes one away. A
   * shared entrance keeps the default look: it is many people.
   */
  updateProfile(userId: string, patch: { avatar?: unknown; color?: unknown }): PublicUser {
    const user = this.userById(userId);
    if (!user || user.disabled) throw new AuthError("NOT_FOUND", "找不到这个账号", 404);
    if (user.shared) throw new AuthError("SHARED", "公共账号使用默认头像和颜色，不能修改");
    if (patch.avatar !== undefined) {
      if (patch.avatar !== null && !isAvatar(patch.avatar)) throw new AuthError("BAD_AVATAR", "没有这个头像");
      user.avatar = patch.avatar ?? undefined;
    }
    if (patch.color !== undefined) {
      if (patch.color !== null && !isPlayerColor(patch.color)) throw new AuthError("BAD_COLOR", "没有这个颜色");
      user.color = patch.color ?? undefined;
    }
    this.persist();
    return toPublic(user);
  }

  /** How an account looks at the table (for the season leaderboard). */
  profileOf(userId: string): { avatar?: string; color?: PlayerColor } {
    const u = this.userById(userId);
    return u && !u.shared ? { avatar: u.avatar, color: u.color } : {};
  }

  /** Is there a shared entrance anyone can use (the login page then says so)? */
  hasSharedEntrance(): boolean {
    return this.data.users.some((u) => u.shared && !u.disabled);
  }

  /**
   * The nickname a guest from a shared entrance plays under: cleaned like account names, and never
   * the name of an account, so nobody sits down as someone else.
   */
  guestName(raw: unknown): string {
    const name = cleanName(raw);
    if (!name) throw new AuthError("BAD_NAME", "请输入你的昵称");
    checkName(name);
    if (this.userByName(name)) {
      throw new AuthError("NAME_TAKEN", `“${name}”是已注册账号的名字，请换一个昵称`);
    }
    return name;
  }

  listInvites(): InviteSummary[] {
    const now = this.now();
    return this.data.invites
      .filter((i) => i.kind === "register" && !i.usedAt && i.expiresAt > now)
      .map((i) => ({
        id: i.id,
        admin: i.admin,
        createdAt: i.createdAt,
        expiresAt: i.expiresAt,
        createdByName: i.createdBy ? this.userById(i.createdBy)?.name : undefined,
      }));
  }

  // --- signing in ---

  async register(code: string, rawName: unknown, password: unknown): Promise<SignedIn> {
    const invite = this.findInvite(code);
    if (!invite || invite.kind !== "register") {
      throw new AuthError("BAD_INVITE", "邀请链接无效、已用过或已过期，请向管理员要一个新的");
    }
    const name = cleanName(rawName);
    checkName(name);
    checkPassword(password);
    if (this.userByName(name)) throw new AuthError("NAME_TAKEN", "这个昵称已经有人用了，换一个吧");
    const passwordHash = await hashPassword(password);
    // Re-check after the await: the invite or the name may have been taken meanwhile.
    if (invite.usedAt || this.userByName(name)) {
      throw new AuthError("BAD_INVITE", "邀请链接刚刚被用掉了，请向管理员要一个新的");
    }
    const now = this.now();
    const user: UserRecord = {
      id: randomUUID(),
      name,
      isAdmin: invite.admin,
      passwordHash,
      createdAt: now,
      lastSeenAt: now,
      invitedBy: invite.createdBy ?? undefined,
    };
    this.data.users.push(user);
    invite.usedAt = now;
    if (invite.createdBy === null) this.clearFirstAdminFile();
    return this.startSession(user);
  }

  async resetPassword(code: string, password: unknown): Promise<SignedIn> {
    const invite = this.findInvite(code);
    const user = invite?.kind === "reset" && invite.userId ? this.userById(invite.userId) : undefined;
    if (!invite || !user || user.disabled) {
      throw new AuthError("BAD_INVITE", "重设密码链接无效、已用过或已过期，请向管理员要一个新的");
    }
    checkPassword(password);
    user.passwordHash = await hashPassword(password);
    invite.usedAt = this.now();
    // Whoever knew the old password is signed out everywhere.
    this.data.sessions = this.data.sessions.filter((s) => s.userId !== user.id);
    return this.startSession(user);
  }

  /** Never match by display name or inherit an existing web account's permissions. */
  hallLogin(subject: string, display: string): SignedIn {
    let user = this.data.users.find(u => u.hallSubject === subject);
    if (!user) {
      if (!this.data.users.some(u => u.isAdmin && !u.disabled))
        throw new AuthError("SETUP", "请先初始化德扑管理员", 503);
      const base = [...cleanName(display)].slice(0, 10).join("") || "玩家";
      let name = "厅·" + base;
      while (this.userByName(name)) name = "厅·" + base + randomUUID().slice(0,4);
      user = { id: randomUUID(), name, passwordHash: "", hallSubject: subject,
        isAdmin: false, createdAt: this.now() };
      this.data.users.push(user);
    }
    if (user.disabled || user.isAdmin || user.shared)
      throw new AuthError("DISABLED", "该档案无法通过大厅登录", 403);
    return this.startSession(user);
  }

  async login(rawName: unknown, password: unknown, ip: string): Promise<SignedIn> {
    const name = cleanName(rawName);
    const user = name ? this.userByName(name) : undefined;
    // [key, limit]: per address and per name. A shared account's typos neither lock everyone out
    // after 10 nor block personal logins from the same address.
    const shared = Boolean(user?.shared);
    const ipKey = shared ? `shared-ip:${ip}` : `ip:${ip}`;
    const nameKeyed = `name:${nameKey(name)}`;
    const limits: Array<[string, number]> = shared
      ? [[ipKey, SHARED_LOGIN_MAX_PER_IP], [nameKeyed, SHARED_LOGIN_MAX_TOTAL]]
      : [[ipKey, LOGIN_MAX_FAILURES], [nameKeyed, LOGIN_MAX_FAILURES]];
    if (limits.some(([k, max]) => this.recentFailures(k) >= max)) {
      throw new AuthError("RATE_LIMITED", "尝试次数太多，请 15 分钟后再试", 429);
    }
    const ok =
      typeof password === "string" &&
      password.length <= PASSWORD_MAX &&
      (user
        ? await verifyPassword(password, user.passwordHash)
        : await verifyPassword(password, await (dummyHash ??= hashPassword("not-a-password"))).then(() => false));
    if (!ok || !user) {
      for (const [k] of limits) this.recordFailure(k);
      throw new AuthError("BAD_LOGIN", "昵称或密码不对", 401);
    }
    if (user.disabled) throw new AuthError("DISABLED", "这个账号已被管理员停用", 403);
    this.failures.delete(ipKey);
    // Someone who knows a shared password signing in does not wipe a stranger's guesses at it.
    if (!shared) this.failures.delete(nameKeyed);
    return this.startSession(user);
  }

  logout(token: string | undefined): string | undefined {
    if (!token) return undefined;
    const hash = sha256(token);
    const session = this.data.sessions.find((s) => s.tokenHash === hash);
    if (!session) return undefined;
    this.data.sessions = this.data.sessions.filter((s) => s !== session);
    this.persist();
    return session.id;
  }

  async changePassword(userId: string, current: unknown, next: unknown, keepSessionId: string): Promise<void> {
    const user = this.userById(userId);
    if (!user) throw new AuthError("UNAUTHENTICATED", "请先登录", 401);
    // Otherwise one person could lock everyone else out of the shared entrance.
    if (user.shared) throw new AuthError("SHARED", "公共账号的密码只能由管理员修改", 403);
    if (typeof current !== "string" || !(await verifyPassword(current, user.passwordHash))) {
      throw new AuthError("BAD_LOGIN", "当前密码不对", 400);
    }
    checkPassword(next);
    user.passwordHash = await hashPassword(next);
    // Other devices sign in again with the new password.
    this.data.sessions = this.data.sessions.filter((s) => s.userId !== user.id || s.id === keepSessionId);
    this.persist();
  }

  // --- admin ---

  createInvite(by: PublicUser, opts: { admin?: boolean } = {}): { code: string; expiresAt: number } {
    this.requireAdmin(by);
    return this.addInvite({ kind: "register", admin: Boolean(opts.admin), createdBy: by.id, ttl: INVITE_TTL_MS });
  }

  /** A shared entrance (see PublicUser.isShared), made by an admin with a password to pass around. */
  async createSharedAccount(by: PublicUser, rawName: unknown, password: unknown): Promise<PublicUser> {
    this.requireAdmin(by);
    const name = cleanName(rawName);
    checkName(name);
    checkPassword(password, SHARED_PASSWORD_MIN);
    if (this.userByName(name)) throw new AuthError("NAME_TAKEN", "这个名字已经有人用了，换一个吧");
    const passwordHash = await hashPassword(password);
    if (this.userByName(name)) throw new AuthError("NAME_TAKEN", "这个名字已经有人用了，换一个吧");
    const now = this.now();
    const user: UserRecord = {
      id: randomUUID(),
      name,
      isAdmin: false,
      shared: true,
      passwordHash,
      createdAt: now,
      invitedBy: by.id,
    };
    this.data.users.push(user);
    this.persist();
    return toPublic(user);
  }

  /** New password for a shared entrance: every device signed in with it is signed out. */
  async setSharedPassword(by: PublicUser, userId: string, password: unknown): Promise<void> {
    this.requireAdmin(by);
    const user = this.userById(userId);
    if (!user) throw new AuthError("NOT_FOUND", "找不到这个账号", 404);
    if (!user.shared) throw new AuthError("NOT_SHARED", "个人账号请发重设密码链接，由本人设置");
    checkPassword(password, SHARED_PASSWORD_MIN);
    user.passwordHash = await hashPassword(password);
    this.data.sessions = this.data.sessions.filter((s) => s.userId !== user.id);
    this.persist();
  }

  createResetLink(by: PublicUser, userId: string): { code: string; expiresAt: number; userName: string } {
    this.requireAdmin(by);
    const user = this.userById(userId);
    if (!user) throw new AuthError("NOT_FOUND", "找不到这个成员", 404);
    if (user.hallSubject) throw new AuthError("HALL", "大厅账号请在大厅重置密码");
    if (user.shared) throw new AuthError("SHARED", "公共账号由管理员直接改密码");
    if (user.disabled) throw new AuthError("DISABLED", "先恢复这个账号，再重设密码");
    // Only the newest reset link works.
    this.data.invites = this.data.invites.filter((i) => !(i.kind === "reset" && i.userId === userId && !i.usedAt));
    const link = this.addInvite({ kind: "reset", admin: false, userId, createdBy: by.id, ttl: RESET_TTL_MS });
    return { ...link, userName: user.name };
  }

  revokeInvite(by: PublicUser, inviteId: string): void {
    this.requireAdmin(by);
    const before = this.data.invites.length;
    this.data.invites = this.data.invites.filter((i) => i.id !== inviteId || Boolean(i.usedAt));
    if (this.data.invites.length === before) throw new AuthError("NOT_FOUND", "邀请不存在或已被使用", 404);
    this.persist();
  }

  /** Returns true when the user's sessions were ended (their open connections should be closed). */
  updateUser(by: PublicUser, userId: string, patch: { disabled?: unknown; isAdmin?: unknown }): boolean {
    this.requireAdmin(by);
    const user = this.userById(userId);
    if (!user) throw new AuthError("NOT_FOUND", "找不到这个成员", 404);
    const disabled = typeof patch.disabled === "boolean" ? patch.disabled : Boolean(user.disabled);
    const isAdmin = typeof patch.isAdmin === "boolean" ? patch.isAdmin : user.isAdmin;
    if (user.hallSubject && isAdmin) throw new AuthError("HALL", "大厅档案仅用于游戏");
    if (user.shared && isAdmin) throw new AuthError("SHARED", "公共账号不能当管理员");
    if (user.id === by.id && (disabled || !isAdmin)) {
      throw new AuthError("SELF", "不能停用自己或取消自己的管理员身份，请让另一位管理员操作");
    }
    const adminsLeft = this.data.users.filter(
      (u) => u.isAdmin && !u.disabled && u.id !== user.id,
    ).length + (isAdmin && !disabled ? 1 : 0);
    if (adminsLeft === 0) throw new AuthError("LAST_ADMIN", "至少要保留一位可用的管理员");
    user.disabled = disabled || undefined;
    user.isAdmin = isAdmin;
    const revoked = disabled;
    if (revoked) this.data.sessions = this.data.sessions.filter((s) => s.userId !== user.id);
    this.persist();
    return revoked;
  }

  // --- first admin / recovery ---

  /**
   * With no accounts yet, or when the recovery trigger file is present, writes a one-time admin
   * invite link to the data directory (read it on the server; it is not logged, since deploy logs
   * of a public repository are public). Returns the file written, if any.
   */
  bootstrap(): { file: string; code: string } | null {
    const trigger = path.join(this.store.dataDir, ADMIN_RECOVERY_TRIGGER);
    const recovery = existsSync(trigger);
    if (this.hasUsers() && !recovery) {
      this.clearFirstAdminFile();
      return null;
    }
    // Only the newest server-made invite works.
    this.data.invites = this.data.invites.filter((i) => i.createdBy !== null || Boolean(i.usedAt));
    const { code } = this.addInvite({ kind: "register", admin: true, createdBy: null, ttl: FIRST_ADMIN_TTL_MS });
    const file = path.join(this.store.dataDir, FIRST_ADMIN_FILE);
    mkdirSync(this.store.dataDir, { recursive: true });
    writeFileSync(
      file,
      [
        "第二届Clown Major：管理员邀请链接（只能用一次，30 天内有效）",
        "在浏览器打开下面的地址（把“服务器地址”换成平时访问的 IP:端口），注册后就是管理员：",
        "",
        `  http://服务器地址/invite/${code}`,
        "",
        "注册成功后这个文件会自动删除。",
        "",
      ].join("\n"),
      { encoding: "utf8", mode: 0o600 },
    );
    if (recovery) rmSync(trigger, { force: true });
    return { file, code };
  }

  /** Waits for pending writes (shutdown). */
  flush(): Promise<void> {
    return this.store.idle();
  }

  // --- internals ---

  private startSession(user: UserRecord): SignedIn {
    const token = newSecret(32);
    const now = this.now();
    this.data.sessions.push({
      id: randomUUID(),
      tokenHash: sha256(token),
      userId: user.id,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: now + (user.hallSubject ? 8 * 3600000 : SESSION_TTL_MS),
    });
    user.lastSeenAt = now;
    this.persist();
    return { user: toPublic(user), token };
  }

  private addInvite(opts: {
    kind: InviteRecord["kind"];
    admin: boolean;
    userId?: string;
    createdBy: string | null;
    ttl: number;
  }): { code: string; expiresAt: number } {
    const code = newSecret(16);
    const now = this.now();
    const expiresAt = now + opts.ttl;
    this.data.invites.push({
      id: randomUUID(),
      codeHash: sha256(code),
      kind: opts.kind,
      admin: opts.admin,
      userId: opts.userId,
      createdBy: opts.createdBy,
      createdAt: now,
      expiresAt,
    });
    this.persist();
    return { code, expiresAt };
  }

  private findInvite(code: string): InviteRecord | undefined {
    if (typeof code !== "string" || code.length < 10 || code.length > 64) return undefined;
    const hash = sha256(code);
    const now = this.now();
    return this.data.invites.find((i) => i.codeHash === hash && !i.usedAt && i.expiresAt > now);
  }

  private requireAdmin(by: PublicUser): void {
    const user = this.userById(by.id);
    if (!user?.isAdmin || user.disabled) throw new AuthError("FORBIDDEN", "只有管理员可以这样做", 403);
  }

  private userById(id: string): UserRecord | undefined {
    return this.data.users.find((u) => u.id === id);
  }

  private userByName(name: string): UserRecord | undefined {
    const key = nameKey(name);
    return this.data.users.find((u) => nameKey(u.name) === key);
  }

  private recentFailures(key: string): number {
    const since = this.now() - LOGIN_WINDOW_MS;
    const list = (this.failures.get(key) ?? []).filter((t) => t > since);
    if (list.length) this.failures.set(key, list);
    else this.failures.delete(key);
    return list.length;
  }

  private recordFailure(key: string): void {
    const list = this.failures.get(key) ?? [];
    list.push(this.now());
    this.failures.set(key, list);
  }

  private clearFirstAdminFile(): void {
    rmSync(path.join(this.store.dataDir, FIRST_ADMIN_FILE), { force: true });
  }

  private prune(): void {
    const now = this.now();
    this.data.sessions = this.data.sessions.filter((s) => s.expiresAt > now);
    // Keep used invites for a while (who invited whom), drop stale ones.
    this.data.invites = this.data.invites.filter((i) => (i.usedAt ?? i.expiresAt) > now - 30 * DAY);
  }

  private persist(): void {
    void this.store.save(this.data);
  }
}

function toPublic(u: UserRecord): PublicUser {
  const pub: PublicUser = { id: u.id, name: u.name, isAdmin: u.isAdmin, isShared: Boolean(u.shared) };
  if (!u.shared) {
    if (u.avatar) pub.avatar = u.avatar;
    if (u.color) pub.color = u.color;
  }
  return pub;
}
