import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ADMIN_RECOVERY_TRIGGER,
  AuthError,
  AuthService,
  AuthStore,
  FIRST_ADMIN_FILE,
  SESSION_TTL_MS,
  SHARED_LOGIN_MAX_PER_IP,
  SHARED_LOGIN_MAX_TOTAL,
} from "../AuthService.js";

const dirs: string[] = [];
const services: AuthService[] = [];
afterEach(async () => {
  while (services.length) await services.pop()!.flush(); // let background saves finish
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function setup(clock = { t: Date.parse("2026-12-04T00:00:00Z") }) {
  const dir = mkdtempSync(path.join(tmpdir(), "holdem-auth-"));
  dirs.push(dir);
  const make = () => {
    const service = new AuthService(new AuthStore(dir), () => clock.t);
    services.push(service);
    return service;
  };
  return { dir, clock, make, auth: make() };
}

async function withAdmin() {
  const ctx = setup();
  const first = ctx.auth.bootstrap()!;
  const admin = await ctx.auth.register(first.code, "老王", "admin-pass");
  return { ...ctx, admin };
}

async function rejects(p: Promise<unknown> | (() => unknown), code: string) {
  try {
    await (typeof p === "function" ? p() : p);
  } catch (err) {
    expect(err).toBeInstanceOf(AuthError);
    expect((err as AuthError).code).toBe(code);
    return;
  }
  expect.fail(`expected ${code}`);
}

describe("AuthService", () => {
  it("bootstraps the first admin from a one-time link written to the data dir", async () => {
    const { dir, auth } = setup();
    expect(auth.hasUsers()).toBe(false);
    const first = auth.bootstrap()!;
    const file = path.join(dir, FIRST_ADMIN_FILE);
    expect(readFileSync(file, "utf8")).toContain(`/invite/${first.code}`);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(auth.peekInvite(first.code)).toMatchObject({ kind: "register", admin: true });

    const { user } = await auth.register(first.code, "老王", "admin-pass");
    expect(user.isAdmin).toBe(true);
    expect(existsSync(file)).toBe(false); // used: the file goes away
    await rejects(auth.register(first.code, "别人", "123456"), "BAD_INVITE"); // single use
    expect(auth.bootstrap()).toBeNull();
  });

  it("registers friends through invites; names are unique however they are typed", async () => {
    const { auth, admin } = await withAdmin();
    const inv = auth.createInvite(admin.user);
    expect(auth.peekInvite(inv.code)).toMatchObject({ kind: "register", admin: false, invitedBy: "老王" });
    await rejects(auth.register(inv.code, "BOT-小明", "123456"), "BAD_NAME");
    await rejects(auth.register(inv.code, "小明", "12345"), "BAD_PASSWORD");
    await rejects(auth.register(inv.code, "  老王 ", "123456"), "NAME_TAKEN");
    const { user } = await auth.register(inv.code, "Ａｌｉｃｅ", "123456"); // full-width letters
    expect(user).toMatchObject({ name: "Alice", isAdmin: false });

    const inv2 = auth.createInvite(admin.user);
    await rejects(auth.register(inv2.code, "alice", "123456"), "NAME_TAKEN");
    await rejects(() => auth.createInvite(user), "FORBIDDEN");
    expect(auth.listInvites().map((i) => i.id)).toHaveLength(1);
  });

  it("invites expire after 7 days", async () => {
    const { auth, admin, clock } = await withAdmin();
    const inv = auth.createInvite(admin.user);
    clock.t += 7 * 86_400_000 + 1;
    expect(auth.peekInvite(inv.code)).toBeNull();
    await rejects(auth.register(inv.code, "小明", "123456"), "BAD_INVITE");
  });

  it("logs in, and slows down guessing", async () => {
    const { auth } = await withAdmin();
    const ok = await auth.login("老王", "admin-pass", "1.1.1.1");
    expect(auth.authenticate(ok.token)?.user.name).toBe("老王");
    await rejects(auth.login("老王", "wrong", "1.1.1.1"), "BAD_LOGIN");
    await rejects(auth.login("没这人", "whatever", "1.1.1.1"), "BAD_LOGIN");
    for (let i = 0; i < 8; i++) await rejects(auth.login("老王", "wrong", "2.2.2.2"), "BAD_LOGIN");
    // 10 failures for this name now (from two addresses): even the right password waits.
    await rejects(auth.login("老王", "wrong", "3.3.3.3"), "BAD_LOGIN");
    await rejects(auth.login("老王", "admin-pass", "4.4.4.4"), "RATE_LIMITED");
  });

  it("keeps a device signed in while it is used; a session idle for 180 days ends", async () => {
    const { auth, clock } = await withAdmin();
    const { token } = await auth.login("老王", "admin-pass", "ip");
    for (let day = 0; day < 300; day += 30) {
      clock.t += 30 * 86_400_000;
      expect(auth.authenticate(token)).not.toBeNull();
    }
    clock.t += SESSION_TTL_MS + 1;
    expect(auth.authenticate(token)).toBeNull();
  });

  it("saves accounts owner-only, with no usable secret in the file", async () => {
    const { dir, auth, admin, make } = await withAdmin();
    const inv = auth.createInvite(admin.user);
    await auth.flush();
    const file = path.join(dir, "users.json");
    const body = readFileSync(file, "utf8");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(body).not.toContain(admin.token);
    expect(body).not.toContain(inv.code);
    expect(body).not.toContain("admin-pass");

    const again = make(); // restart
    expect(again.authenticate(admin.token)?.user.name).toBe("老王");
    expect(again.peekInvite(inv.code)).not.toBeNull();
  });

  it("disabling someone signs them out everywhere; at least one admin always remains", async () => {
    const { auth, admin } = await withAdmin();
    const inv = auth.createInvite(admin.user, { admin: true });
    const bob = await auth.register(inv.code, "Bob", "bob-pass");
    expect(bob.user.isAdmin).toBe(true);

    expect(auth.updateUser(admin.user, bob.user.id, { disabled: true })).toBe(true);
    expect(auth.authenticate(bob.token)).toBeNull();
    await rejects(auth.login("Bob", "bob-pass", "ip"), "DISABLED");
    await rejects(() => auth.updateUser(admin.user, admin.user.id, { isAdmin: false }), "SELF");
    await rejects(() => auth.updateUser(admin.user, admin.user.id, { disabled: true }), "SELF");

    auth.updateUser(admin.user, bob.user.id, { disabled: false });
    const bobAgain = await auth.login("Bob", "bob-pass", "ip");
    // Bob may demote 老王 only while Bob stays an admin himself.
    auth.updateUser(bobAgain.user, admin.user.id, { isAdmin: false });
    await rejects(() => auth.updateUser(bobAgain.user, bobAgain.user.id, { isAdmin: false }), "SELF");
  });

  it("a reset link sets a new password and ends the old sessions", async () => {
    const { auth, admin } = await withAdmin();
    const inv = auth.createInvite(admin.user);
    const amy = await auth.register(inv.code, "Amy", "old-pass");
    const link = auth.createResetLink(admin.user, amy.user.id);
    expect(auth.peekInvite(link.code)).toMatchObject({ kind: "reset", userName: "Amy" });
    await rejects(auth.register(link.code, "Eve", "123456"), "BAD_INVITE"); // not a sign-up link

    const after = await auth.resetPassword(link.code, "new-pass");
    expect(auth.authenticate(amy.token)).toBeNull();
    expect(auth.authenticate(after.token)?.user.name).toBe("Amy");
    await rejects(auth.login("Amy", "old-pass", "ip"), "BAD_LOGIN");
    await auth.login("Amy", "new-pass", "ip");
    await rejects(auth.resetPassword(link.code, "again1"), "BAD_INVITE");
  });

  it("changing the password keeps this device and signs out the others", async () => {
    const { auth } = await withAdmin();
    const a = await auth.login("老王", "admin-pass", "ip");
    const b = await auth.login("老王", "admin-pass", "ip");
    const here = auth.authenticate(a.token)!;
    await rejects(auth.changePassword(here.user.id, "nope", "brand-new", here.sessionId), "BAD_LOGIN");
    await auth.changePassword(here.user.id, "admin-pass", "brand-new", here.sessionId);
    expect(auth.authenticate(a.token)).not.toBeNull();
    expect(auth.authenticate(b.token)).toBeNull();
  });

  it("a shared entrance: many devices sign in with it, and only admins manage it", async () => {
    const { auth, admin } = await withAdmin();
    const friend = await auth.register(auth.createInvite(admin.user).code, "小明", "ming-pass");
    await rejects(auth.createSharedAccount(friend.user, "大家", "shared-pass"), "FORBIDDEN");
    expect(auth.hasSharedEntrance()).toBe(false);
    const shared = await auth.createSharedAccount(admin.user, "大家", "shared-pass");
    expect(shared).toMatchObject({ name: "大家", isAdmin: false, isShared: true });
    expect(auth.hasSharedEntrance()).toBe(true);
    await rejects(auth.createSharedAccount(admin.user, "小明", "shared-pass"), "NAME_TAKEN");

    const a = await auth.login("大家", "shared-pass", "ip1");
    const b = await auth.login("大家", "shared-pass", "ip2");
    expect(a.user.isShared).toBe(true);
    expect(auth.listUsers().find((u) => u.id === shared.id)!.devices).toBe(2);

    // Nobody signed in with it can lock the others out; it is never an admin; no reset links.
    const here = auth.authenticate(a.token)!;
    await rejects(auth.changePassword(here.user.id, "shared-pass", "mine-now", here.sessionId), "SHARED");
    await rejects(() => auth.updateUser(admin.user, shared.id, { isAdmin: true }), "SHARED");
    await rejects(() => auth.createResetLink(admin.user, shared.id), "SHARED");
    await rejects(auth.setSharedPassword(admin.user, friend.user.id, "whatever"), "NOT_SHARED");
    await rejects(auth.setSharedPassword(friend.user, shared.id, "whatever"), "FORBIDDEN");

    // A new password from an admin signs every device out.
    await auth.setSharedPassword(admin.user, shared.id, "next-pass");
    expect(auth.authenticate(a.token)).toBeNull();
    expect(auth.authenticate(b.token)).toBeNull();
    await rejects(auth.login("大家", "shared-pass", "ip3"), "BAD_LOGIN");
    expect((await auth.login("大家", "next-pass", "ip3")).user.isShared).toBe(true);

    auth.updateUser(admin.user, shared.id, { disabled: true });
    expect(auth.hasSharedEntrance()).toBe(false);
    await rejects(auth.login("大家", "next-pass", "ip3"), "DISABLED");
  });

  it("a shared account allows more typos, counted apart from personal logins", async () => {
    const { auth, admin, clock } = await withAdmin();
    await rejects(auth.createSharedAccount(admin.user, "大家", "short1"), "BAD_PASSWORD"); // 8 at least
    await auth.createSharedAccount(admin.user, "大家", "shared-pass");
    const typos = (n: number, ip: (i: number) => string) =>
      Promise.all(Array.from({ length: n }, (_, i) => rejects(auth.login("大家", "wrong", ip(i)), "BAD_LOGIN")));

    // A table of friends behind one Wi-Fi typing it wrong: well past the personal limit of 10...
    await typos(SHARED_LOGIN_MAX_PER_IP - 1, () => "9.9.9.9");
    expect((await auth.login("大家", "shared-pass", "9.9.9.9")).user.isShared).toBe(true);
    // ...and those typos never held up a personal login from there.
    expect((await auth.login("老王", "admin-pass", "9.9.9.9")).user.name).toBe("老王");

    // One address guessing on: it waits, others still get in.
    await typos(SHARED_LOGIN_MAX_PER_IP, () => "6.6.6.6");
    await rejects(auth.login("大家", "shared-pass", "6.6.6.6"), "RATE_LIMITED");
    expect((await auth.login("大家", "shared-pass", "7.7.7.7")).user.isShared).toBe(true);

    // Guessing from everywhere: every new device waits; signing in did not wipe the count.
    const left = SHARED_LOGIN_MAX_TOTAL - (2 * SHARED_LOGIN_MAX_PER_IP - 1);
    await typos(left, (i) => `10.0.${Math.floor(i / 20)}.${i % 20}`);
    await rejects(auth.login("大家", "shared-pass", "8.8.8.8"), "RATE_LIMITED");
    expect((await auth.login("老王", "admin-pass", "8.8.8.8")).user.name).toBe("老王");
    clock.t += 15 * 60 * 1000 + 1;
    expect((await auth.login("大家", "shared-pass", "8.8.8.8")).user.isShared).toBe(true);
  }, 30000);

  it("guests from a shared entrance pick any nickname but an account's", async () => {
    const { auth } = await withAdmin();
    expect(auth.guestName("  阿强 ")).toBe("阿强");
    await rejects(() => auth.guestName("老王"), "NAME_TAKEN");
    await rejects(() => auth.guestName("老\u200b王"), "NAME_TAKEN"); // an invisible character
    await rejects(() => auth.guestName("ＢＯＴ-1"), "BAD_NAME"); // full-width letters
    await rejects(() => auth.guestName("   "), "BAD_NAME");
    await rejects(() => auth.guestName("一二三四五六七八九十一二三四五六七"), "BAD_NAME");
  });

  it("writes a new admin link when the recovery file is dropped in the data dir", async () => {
    const { dir, make } = await withAdmin();
    writeFileSync(path.join(dir, ADMIN_RECOVERY_TRIGGER), "");
    const restarted = make();
    const rec = restarted.bootstrap()!;
    expect(rec).not.toBeNull();
    expect(existsSync(path.join(dir, ADMIN_RECOVERY_TRIGGER))).toBe(false);
    const { user } = await restarted.register(rec.code, "救火队员", "123456");
    expect(user.isAdmin).toBe(true);
  });
});
