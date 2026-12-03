import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { X509Certificate, createHash } from "node:crypto";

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
  };
}

export function loadTls(dir: string): TlsMaterial | null {
  const keyFile = path.join(dir, "server.key");
  const certFile = path.join(dir, "server.crt");
  if (!existsSync(keyFile) || !existsSync(certFile)) return null;
  const key = readFileSync(keyFile);
  const cert = readFileSync(certFile);
  const x509 = new X509Certificate(cert);
  let ca: TlsMaterial["ca"];
  const caFile = path.join(dir, "ca.crt");
  if (existsSync(caFile)) {
    const pem = readFileSync(caFile, "utf8");
    const caCert = new X509Certificate(pem);
    ca = { pem, der: caCert.raw, fingerprint256: caCert.fingerprint256 };
  }
  return { key, cert, certExpiresAt: Date.parse(x509.validTo), ca };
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
  const secure = https.createServer({ key: tls.key, cert: tls.cert }, secureApp);
  const plain = http.createServer(plainApp);
  const open = new Set<net.Socket>();
  const front = net.createServer((socket) => {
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
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>PayloadContent</key>
	<array>
		<dict>
			<key>PayloadCertificateFileName</key>
			<string>holdem-root.cer</string>
			<key>PayloadContent</key>
			<data>
${b64}			</data>
			<key>PayloadDescription</key>
			<string>好友德州扑克的根证书</string>
			<key>PayloadDisplayName</key>
			<string>Holdem Friends Root CA</string>
			<key>PayloadIdentifier</key>
			<string>holdem.friends.root.${id.slice(0, 16)}.cert</string>
			<key>PayloadType</key>
			<string>com.apple.security.root</string>
			<key>PayloadUUID</key>
			<string>${uuid("cert")}</string>
			<key>PayloadVersion</key>
			<integer>1</integer>
		</dict>
	</array>
	<key>PayloadDescription</key>
	<string>让这台设备认出好友德州扑克的服务器并加密连接。这个证书只对本站地址有效。</string>
	<key>PayloadDisplayName</key>
	<string>好友德州 · 根证书</string>
	<key>PayloadIdentifier</key>
	<string>holdem.friends.root.${id.slice(0, 16)}</string>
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
