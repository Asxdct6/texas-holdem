import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { X509Certificate, createHash } from "node:crypto";
import { createSecureContext } from "node:tls";

/**
 * HTTPS with a private root certificate, on the same port as before (see scripts/tls/holdem-ca.sh).
 *
 * The data directory's `tls/` folder holds what the server needs: server.key + server.crt (signed
 * by the private root) and the root's public ca.crt, offered on the install page. Without those
 * files the server stays plain HTTP, as before.
 */
export interface TlsMaterial {
  key: Buffer;
  cert: Buffer;
  /** When the server certificate expires (ms since epoch). */
  certExpiresAt: number;
  /** The root every device installs, if present. */
  ca?: {
    pem: string;
    der: Buffer;
    /** SHA-256 fingerprint as shown by iOS / openssl ("AB:CD:..."). */
    fingerprint256: string;
    /** Its common name, as devices list it ("Clown Major Root CA (until 2028-12)"). */
    name: string;
  };
  /** Certificates whose key is no longer recommended (e.g. "服务器证书：P-256"), to warn about. */
  weakKeys: string[];
}

/**
 * Key exchange: hybrid post-quantum X25519MLKEM768 (Safari 26+, current Chrome, Edge, Firefox),
 * else P-384. Plain X25519 and P-256 are left out: the NSA advisory of December 2026 flags 256-bit
 * elliptic curves. Needs OpenSSL 3.5+ (bundled with Node.js 22.20+); older builds get P-384 only.
 */
export const TLS_GROUPS = "X25519MLKEM768:secp384r1";
const FALLBACK_GROUPS = "secp384r1";

function supportedGroups(): string {
  try {
    createSecureContext({ ecdhCurve: TLS_GROUPS });
    return TLS_GROUPS;
  } catch {
    console.warn(
      `[TLS] 这个 Node.js（OpenSSL ${process.versions.openssl}）不支持后量子混合密钥交换 X25519MLKEM768，只用 P-384`,
    );
    return FALLBACK_GROUPS;
  }
}

/** Keys still considered sound: P-384, P-521, RSA-3072+ (not P-256, Ed25519, RSA-2048). */
function weakKeyName(cert: X509Certificate): string | null {
  const key = cert.publicKey;
  const details = key.asymmetricKeyDetails ?? {};
  if (key.asymmetricKeyType === "ec") {
    const curve = details.namedCurve ?? "?";
    return curve === "secp384r1" || curve === "secp521r1" ? null : curve === "prime256v1" ? "P-256" : curve;
  }
  if (key.asymmetricKeyType === "rsa") {
    const bits = details.modulusLength ?? 0;
    return bits >= 3072 ? null : `RSA-${bits}`;
  }
  return key.asymmetricKeyType ?? "?";
}

function commonName(cert: X509Certificate): string {
  return /^CN=(.*)$/m.exec(cert.subject)?.[1] ?? "Clown Major Root CA";
}

export function loadTls(dir: string): TlsMaterial | null {
  const keyFile = path.join(dir, "server.key");
  const certFile = path.join(dir, "server.crt");
  if (!existsSync(keyFile) || !existsSync(certFile)) return null;
  const key = readFileSync(keyFile);
  const cert = readFileSync(certFile);
  const x509 = new X509Certificate(cert);
  const weakKeys: string[] = [];
  const weakLeaf = weakKeyName(x509);
  if (weakLeaf) weakKeys.push(`服务器证书：${weakLeaf}`);
  let ca: TlsMaterial["ca"];
  const caFile = path.join(dir, "ca.crt");
  if (existsSync(caFile)) {
    const pem = readFileSync(caFile, "utf8");
    const caCert = new X509Certificate(pem);
    ca = { pem, der: caCert.raw, fingerprint256: caCert.fingerprint256, name: commonName(caCert) };
    const weakRoot = weakKeyName(caCert);
    if (weakRoot) weakKeys.push(`根证书：${weakRoot}`);
  }
  return { key, cert, certExpiresAt: Date.parse(x509.validTo), ca, weakKeys };
}

/**
 * How long an idle keep-alive connection stays open (Node's default is 5s). Players are far away
 * (round trips of 400-700ms+): a new connection costs a TCP and a TLS round trip before the
 * request even leaves, so a click after a few seconds of reading or typing should find the
 * connection still there. Browsers keep idle connections for 2-5 minutes.
 */
export const KEEP_ALIVE_MS = 120_000;

/** Applies the keep-alive above to a server that answers requests. */
export function keepConnectionsOpen(server: http.Server): void {
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  // Kept above keepAliveTimeout, as Node recommends, so a reused connection is never cut mid-request.
  server.headersTimeout = KEEP_ALIVE_MS + 5_000;
}

/**
 * One port, both protocols: a TLS handshake (first byte 0x16) goes to the HTTPS server, anything
 * else to the plain HTTP one, which only offers the certificate install page and forwards devices
 * that already trust the root. Old http:// links and bookmarks keep working.
 */
export function createDualProtocolServer(
  tls: TlsMaterial,
  secureApp: http.RequestListener,
  plainApp: http.RequestListener,
): { front: net.Server; secure: https.Server; plain: http.Server } {
  const secure = https.createServer(
    // TLS 1.3 only: every browser since 2018-2019 has it, and it always negotiates fresh keys.
    { key: tls.key, cert: tls.cert, minVersion: "TLSv1.3", ecdhCurve: supportedGroups() },
    secureApp,
  );
  keepConnectionsOpen(secure);
  const plain = http.createServer(plainApp);
  const open = new Set<net.Socket>();
  // The front door accepts every connection, so its socket options are the ones that count:
  // - noDelay: http.createServer turns Nagle's algorithm off by default, net.createServer does not.
  //   With it on, a second small message (a table update right after an ack, a ping reply) waits
  //   for the player's ACK of the first: one more round trip, 400-700ms+ here.
  // - keepAlive: TCP probes keep home routers and mobile networks from dropping idle connections.
  const front = net.createServer({ noDelay: true, keepAlive: true, keepAliveInitialDelay: 30_000 }, (socket) => {
    open.add(socket);
    socket.once("close", () => open.delete(socket));
    // A connection that never says anything is dropped, like http's own header timeout.
    socket.setTimeout(15000, () => socket.destroy());
    socket.once("data", (chunk) => {
      socket.setTimeout(0);
      socket.pause();
      socket.unshift(chunk);
      (chunk[0] === 0x16 ? secure : plain).emit("connection", socket);
      process.nextTick(() => socket.resume());
    });
    socket.on("error", () => socket.destroy());
  });
  // Connections handed over to either server still count as the front door's: closing it ends
  // them too, instead of waiting for idle keep-alive connections to time out.
  const closeFront = front.close.bind(front);
  front.close = ((cb?: (err?: Error) => void) => {
    closeFront(cb);
    for (const socket of open) socket.destroy();
    return front;
  }) as typeof front.close;
  return { front, secure, plain };
}

/** An Apple configuration profile that installs the root (iPhone / iPad / Mac). */
export function renderMobileconfig(ca: NonNullable<TlsMaterial["ca"]>): string {
  const id = ca.fingerprint256.replace(/:/g, "").toLowerCase();
  const uuid = (salt: string) => {
    const h = createHash("sha256").update(salt + id).digest("hex");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`.toUpperCase();
  };
  const b64 = ca.der.toString("base64").replace(/.{1,64}/g, "\t\t\t$&\n");
  // iOS lists profiles by this name: with the expiry in it, an old root is easy to spot and delete.
  const until = /until ([0-9-]+)/.exec(ca.name)?.[1];
  const profileName = until ? `Clown Major · 根证书（到 ${until}）` : "Clown Major · 根证书";
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>PayloadContent</key>
	<array>
		<dict>
			<key>PayloadCertificateFileName</key>
			<string>clown-major-root.cer</string>
			<key>PayloadContent</key>
			<data>
${b64}			</data>
			<key>PayloadDescription</key>
			<string>Clown Major 的根证书</string>
			<key>PayloadDisplayName</key>
			<string>${xmlEscape(ca.name)}</string>
			<key>PayloadIdentifier</key>
			<string>clownmajor.root.${id.slice(0, 16)}.cert</string>
			<key>PayloadType</key>
			<string>com.apple.security.root</string>
			<key>PayloadUUID</key>
			<string>${uuid("cert")}</string>
			<key>PayloadVersion</key>
			<integer>1</integer>
		</dict>
	</array>
	<key>PayloadDescription</key>
	<string>让这台设备认出 Clown Major 的服务器并加密连接。这个证书只对本站地址有效。</string>
	<key>PayloadDisplayName</key>
	<string>${profileName}</string>
	<key>PayloadIdentifier</key>
	<string>clownmajor.root.${id.slice(0, 16)}</string>
	<key>PayloadRemovalDisallowed</key>
	<false/>
	<key>PayloadType</key>
	<string>Configuration</string>
	<key>PayloadUUID</key>
	<string>${uuid("profile")}</string>
	<key>PayloadVersion</key>
	<integer>1</integer>
</dict>
</plist>
`;
}

function xmlEscape(text: string): string {
  return text.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
