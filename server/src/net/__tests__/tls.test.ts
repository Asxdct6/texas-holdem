import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import tls from "node:tls";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { AuthSessionAck } from "@holdem/shared";
import { TLS_GROUPS, loadTls } from "../tls.js";
import {
  ack,
  bootServer,
  hasOpenssl,
  newCaDir,
  nextState,
  request,
  runCaScript,
  type ServerOptions,
} from "./kit.js";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function boot(extra: ServerOptions = {}) {
  const srv = await bootServer(extra);
  cleanups.push(srv.close);
  return srv;
}

it("without certificates the server stays plain HTTP", async () => {
  const srv = await boot();
  expect(srv.base.startsWith("http:")).toBe(true);
  expect((await request(`${srv.base}/api/health`)).json.ok).toBe(true);
  expect((await request(`${srv.base}/api/server-info`)).json).toEqual({ ok: true, certExpiresAt: null });
});

describe.skipIf(!hasOpenssl)("HTTPS with the private root on the same port", () => {
  let caDir = "";
  let ca: Buffer;
  const tempDirs: string[] = [];
  const tempCaDir = () => {
    const dir = newCaDir();
    tempDirs.push(dir);
    return dir;
  };

  beforeAll(() => {
    caDir = tempCaDir();
    runCaScript(caDir, "init", "127.0.0.1");
    runCaScript(caDir, "issue");
    ca = readFileSync(path.join(caDir, "ca.crt"));
  }, 30000);
  afterAll(() => {
    for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
  });

  it("makes a 2-year P-384 root limited to this IP and websites, and a server certificate Apple accepts", () => {
    const text = execFileSync("openssl", ["x509", "-in", path.join(caDir, "ca.crt"), "-noout", "-text"], {
      encoding: "utf8",
    });
    expect(text).toMatch(/Name Constraints: critical/);
    expect(text).toMatch(/IP:127\.0\.0\.1\/255\.255\.255\.255/);
    expect(text).toMatch(/DNS:invalid/);
    expect(text).toMatch(/TLS Web Server Authentication/);
    expect(text).toMatch(/ASN1 OID: secp384r1|NIST CURVE: P-384/); // a named curve, not explicit parameters
    expect(text).toMatch(/ecdsa-with-SHA384/);
    const root = new X509Certificate(ca);
    const rootDays = (Date.parse(root.validTo) - Date.parse(root.validFrom)) / 86_400_000;
    expect(rootDays).toBe(730);
    expect(root.subject).toMatch(/CN=Clown Major Root CA \(until \d{4}-\d{2}\)/);
    expect(readFileSync(path.join(caDir, "ca.key"), "utf8")).toMatch(/^-----BEGIN ENCRYPTED PRIVATE KEY-----/);

    const leaf = new X509Certificate(readFileSync(path.join(caDir, "server", "server.crt")));
    const days = (Date.parse(leaf.validTo) - Date.parse(leaf.validFrom)) / 86_400_000;
    expect(days).toBeLessThanOrEqual(825);
    expect(Date.parse(leaf.validTo)).toBeLessThan(Date.parse(root.validTo)); // never outlives the root
    expect(leaf.publicKey.asymmetricKeyDetails?.namedCurve).toBe("secp384r1");
    expect(leaf.subjectAltName).toBe("IP Address:127.0.0.1");
    expect(leaf.verify(root.publicKey)).toBe(true);
    expect(loadTls(path.join(caDir, "server"))!.weakKeys).toEqual([]);
  });

  it("negotiates TLS 1.3 with post-quantum hybrid or P-384 key exchange, never X25519 or P-256 alone", async () => {
    const srv = await boot({ tlsDir: path.join(caDir, "server") });
    const handshake = (opts: tls.ConnectionOptions) =>
      new Promise<{ ok: boolean; protocol?: string | null; group?: string }>((resolve) => {
        const socket = tls.connect({ host: "127.0.0.1", port: srv.port, ca, ...opts }, () => {
          const key = socket.getEphemeralKeyInfo() as { name?: string } | null;
          resolve({ ok: true, protocol: socket.getProtocol(), group: key?.name });
          socket.end();
        });
        socket.on("error", () => resolve({ ok: false }));
      });

    const hybrid = TLS_GROUPS.split(":")[0];
    const pqSupported = (() => {
      try {
        tls.createSecureContext({ ecdhCurve: hybrid });
        return true;
      } catch {
        return false;
      }
    })();
    if (pqSupported) expect(await handshake({ ecdhCurve: hybrid })).toMatchObject({ ok: true, protocol: "TLSv1.3" });
    // Devices without post-quantum support fall back to P-384.
    expect(await handshake({ ecdhCurve: "secp384r1" })).toMatchObject({ ok: true, group: "secp384r1" });
    expect(await handshake({ ecdhCurve: "X25519" })).toMatchObject({ ok: false });
    expect(await handshake({ ecdhCurve: "prime256v1" })).toMatchObject({ ok: false });
    expect(await handshake({ maxVersion: "TLSv1.2" })).toMatchObject({ ok: false });
  });

  it("rotate makes a new root and a server certificate only it vouches for, keeping the old one aside", () => {
    const dir = tempCaDir();
    runCaScript(dir, "init", "127.0.0.1");
    runCaScript(dir, "issue");
    const oldRoot = new X509Certificate(readFileSync(path.join(dir, "ca.crt")));
    const out = runCaScript(dir, "rotate");
    expect(out).toContain("重新安装");

    const newRoot = new X509Certificate(readFileSync(path.join(dir, "ca.crt")));
    expect(newRoot.fingerprint256).not.toBe(oldRoot.fingerprint256);
    const leaf = new X509Certificate(readFileSync(path.join(dir, "server", "server.crt")));
    expect(leaf.verify(newRoot.publicKey)).toBe(true);
    expect(leaf.verify(oldRoot.publicKey)).toBe(false);
    const [archived] = readdirSync(path.join(dir, "archive"));
    expect(existsSync(path.join(dir, "archive", archived, "ca.key"))).toBe(true);
    expect(readFileSync(path.join(dir, "archive", archived, "ca.crt"), "utf8")).toBe(oldRoot.toString());
  }, 30000);

  it("flags certificates made with 256-bit curves", () => {
    const dir = tempCaDir();
    execFileSync(
      "openssl",
      ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-subj", "/CN=old",
        "-days", "30", "-keyout", path.join(dir, "server.key"), "-out", path.join(dir, "server.crt")],
      { stdio: "pipe" },
    );
    expect(loadTls(dir)!.weakKeys).toEqual(["服务器证书：P-256"]);
  });

  it("speaks HTTPS to devices that trust the root, and shows plain HTTP the install page", async () => {
    const srv = await boot({ tlsDir: path.join(caDir, "server") });
    expect(srv.base.startsWith("https:")).toBe(true);
    const health = await request(`${srv.base}/api/health`, { ca });
    expect(health.json.ok).toBe(true);
    // Without the root the connection is refused.
    await expect(request(`${srv.base}/api/health`)).rejects.toThrow();
    // The lobby warns a month before the certificate expires.
    const leaf = new X509Certificate(readFileSync(path.join(caDir, "server", "server.crt")));
    const info = await request(`${srv.base}/api/server-info`, { ca });
    expect(info.json.certExpiresAt).toBe(Date.parse(leaf.validTo));

    const plain = `http://127.0.0.1:${srv.port}`;
    const page = await request(`${plain}/?room=ABC123`);
    expect(page.status).toBe(200);
    expect(page.text).toContain("先给这台设备装一次证书");
    // Nothing else over plain HTTP: no API, no game connection in clear text.
    for (const p of ["/api/server-info", "/socket.io/?EIO=4&transport=polling"]) {
      const res = await request(`${plain}${p}`);
      expect(res.json).toBeUndefined();
      expect(res.text).toContain("先给这台设备装一次证书");
    }
    expect((await request(`${plain}/api/health`)).json.ok).toBe(true); // the deploy check

    const profile = await request(`${plain}/ca/clown-major-root.mobileconfig`);
    expect(profile.headers["content-type"]).toMatch(/application\/x-apple-aspen-config/);
    const der = new X509Certificate(ca).raw.toString("base64");
    expect(profile.text.replace(/\s/g, "")).toContain(der);
    expect(profile.text).toContain("com.apple.security.root");
    // Named with the expiry, so an old root is easy to spot among installed profiles.
    const until = /until (\d{4}-\d{2})/.exec(new X509Certificate(ca).subject)![1];
    expect(profile.text).toContain(`Clown Major · 根证书（到 ${until}）`);
    expect(page.text).toContain(`「Clown Major Root CA (until ${until})」`);
    const crt = await request(`${plain}/ca/clown-major-root.crt`);
    expect(crt.text).toBe(ca.toString("utf8"));
    // The same guide over HTTPS, for setting up the next device.
    expect((await request(`${srv.base}/ca/`, { ca })).text).toContain(new X509Certificate(ca).fingerprint256);
  });

  it("forwards a browser that loaded a page over HTTPS straight there next time", async () => {
    const srv = await boot({ tlsDir: path.join(caDir, "server") });
    const plain = `http://127.0.0.1:${srv.port}`;
    // A page loaded over HTTPS proves the browser trusts the root: it gets a cookie tied to it.
    const page = await request(`${srv.base}/?room=ABC123`, { ca, headers: { accept: "text/html" } });
    const cookie = String(page.headers["set-cookie"]).split(";")[0];
    const marker = new X509Certificate(ca).fingerprint256.replace(/:/g, "").slice(0, 16).toLowerCase();
    expect(cookie).toBe(`holdem_tls=${marker}`);
    expect(String(page.headers["set-cookie"])).not.toMatch(/Secure/); // it has to reach plain HTTP
    // API calls do not set it, and requests over HTTPS keep the connection for a while.
    const api = await request(`${srv.base}/api/server-info`, { ca });
    expect(api.headers["set-cookie"]).toBeUndefined();
    expect(api.headers["keep-alive"]).toBe("timeout=120");

    const forwarded = await request(`${plain}/?room=ABC123`, { headers: { cookie } });
    expect(forwarded.status).toBe(302);
    expect(forwarded.headers.location).toBe(`https://127.0.0.1:${srv.port}/?room=ABC123`);
    // Without it, or with one from an older root, the install page probes first as before.
    expect((await request(`${plain}/`)).text).toContain("先给这台设备装一次证书");
    const stale = await request(`${plain}/`, { headers: { cookie: "holdem_tls=0123456789abcdef" } });
    expect(stale.text).toContain("先给这台设备装一次证书");
    // The install page itself and the deploy check are never forwarded.
    expect((await request(`${plain}/ca/`, { headers: { cookie } })).text).toContain("先给这台设备装一次证书");
    expect((await request(`${plain}/api/health`, { headers: { cookie } })).json.ok).toBe(true);
  });

  it("plays over wss", async () => {
    const srv = await boot({ tlsDir: path.join(caDir, "server") });
    const { socket, error } = await srv.connect(undefined, {}, ca);
    expect(error).toBeUndefined();
    const state = nextState(socket);
    expect((await ack<AuthSessionAck>(socket, "room:create", { nickname: "老王" })).ok).toBe(true);
    expect((await state).players[0].nickname).toBe("老王");
  });
});
