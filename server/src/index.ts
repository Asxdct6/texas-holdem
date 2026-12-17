import { checkDesktop,guardDesktop } from './clientPolicy.js';
import { worker, hasCheckpoint, startFarm, transport } from './farm.js';
import http from "node:http";
import type net from "node:net";
import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import compression from "compression";
import express from "express";
import { Server } from "socket.io";
import type { PingAck } from "@holdem/shared";
import {
  installLatencySimulation,
  readLatencySimFromEnv,
  type LatencySimOptions,
} from "./net/latencySim.js";
import { AuthService, AuthStore } from "./auth/AuthService.js";
import {
  authRoutes,
  disconnectSessions,
  handshakeFromHere,
  installSocketAuth,
  readCookie,
} from "./auth/http.js";
import { renderInstallPage } from "./net/installPage.js";
import { loopLagMs } from "./net/loopLag.js";
import {
  createDualProtocolServer,
  keepConnectionsOpen,
  loadTls,
  renderMobileconfig,
  type TlsMaterial,
} from "./net/tls.js";
import { RoomManager, type RoomManagerOptions } from "./rooms/RoomManager.js";
import { resolveDataDir } from "./storage/dataDir.js";
import { RoomDemoStore } from "./storage/demos.js";
import { RoomLedgerStore } from "./storage/ledger.js";
import { RoomStore } from "./storage/rooms.js";
import { SeasonStore } from "./storage/seasons.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Loads `.env` from cwd, server/, or repo root without overriding explicit env vars. */
function loadLocalEnvFiles(): void {
  if (process.env.VITEST) return;
  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(__dirname, "../../.env"),
    path.resolve(__dirname, "../../../.env"),
  ];
  const seen = new Set<string>();
  for (const file of candidates) {
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    try {
      const content = readFileSync(file, "utf8");
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const stripped = line.startsWith("export ") ? line.slice(7).trim() : line;
        const eq = stripped.indexOf("=");
        if (eq <= 0) continue;
        const key = stripped.slice(0, eq).trim();
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || process.env[key] !== undefined) continue;
        let val = stripped.slice(eq + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        process.env[key] = val;
      }
    } catch {
      // Ignore unreadable optional .env
    }
  }
}

loadLocalEnvFiles();

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? "0.0.0.0";

export async function createAppServer(
  options?: {
    dataDir?: string;
    serveClient?: boolean;
    /** Development/test only: simulate a high-latency link. */
    simulateLatency?: LatencySimOptions;
    /** Save open rooms in the data directory and restore them on start. Default true. */
    persistRooms?: boolean;
    /**
     * Accounts: only signed-in players can play (invite links, see auth/AuthService.ts).
     * Default on; AUTH=off turns it off.
     */
    auth?: boolean;
    /**
     * Where server.key / server.crt / ca.crt are (default: `tls/` in the data directory). With
     * them the port speaks HTTPS, and plain HTTP only offers the certificate install page.
     */
    tlsDir?: string;
  } & RoomManagerOptions,
) {
  const dataDir = resolveDataDir(options?.dataDir);
  const app = express();
  app.disable("x-powered-by");
  app.use(['/api/auth/login','/api/auth/register','/api/hall/exchange'],(req,res,next)=>{
    const issue=checkDesktop(req.headers);
    if(issue){res.status(issue.code==='UPDATE_REQUIRED'?426:503).json(issue);return}
    next();
  });
  app.use(compression());
  app.use(express.json({ limit: "64kb" }));

  const ledger = new RoomLedgerStore(dataDir);
  await ledger.init();
  const demos = new RoomDemoStore(dataDir);
  await demos.init();

  const authOn = options?.auth ?? process.env.AUTH !== "off";
  const auth = authOn ? new AuthService(new AuthStore(dataDir)) : undefined;
  // The season leaderboard counts personal accounts: nothing to count without accounts.
  const seasons = auth ? new SeasonStore(dataDir) : undefined;

  const tls = loadTls(options?.tlsDir ?? process.env.TLS_DIR ?? path.join(dataDir, "tls"));
  let server: net.Server;
  let ioServer: http.Server;
  const plainApp = express();
  if (tls) {
    const dual = createDualProtocolServer(tls, app, plainApp);
    server = dual.front;
    ioServer = dual.secure;
  } else {
    ioServer = http.createServer(app);
    keepConnectionsOpen(ioServer);
    server = ioServer;
  }

  const io = new Server(ioServer, {
    // With accounts the session cookie opens the socket: a page on another site must not.
    allowRequest: auth ? (req, cb) => cb(null, handshakeFromHere(req)) : undefined,
    cors:
      process.env.NODE_ENV === "production"
        ? undefined
        : { origin: "*", methods: ["GET", "POST"] },
    // Server-side liveness: a vanished client is marked offline within ~25s. Fast detection on the
    // client side is done by the app-level net:ping heartbeat (see client/src/net.ts), which forces
    // a reconnect after two missed pings; recovery makes such reconnects cheap.
    pingInterval: 10000,
    pingTimeout: 15000,
    connectTimeout: 45000,
    connectionStateRecovery: {
      maxDisconnectionDuration: 2 * 60 * 1000,
      skipMiddlewares: process.env.NODE_ENV!=='production' && !(process.env.HALL_CLIENT_MANIFEST||process.env.HALL_CLIENT_VERSION),
    },
    // Compress table updates. A room:state is 3-5 KB of JSON (3-4 TCP packets), but each one is
    // nearly the previous one again; with the compression window kept between messages it comes
    // to ~200 B, one packet. On a long, lossy link every packet is a chance to lose one and wait
    // a retransmission (a second or more at 700ms round trips), so fewer packets = fewer spikes.
    // An 8 KB window holds the previous update; memory is ~100 KB per connection. (With the window
    // kept, ws compresses every message, small ones too: its size threshold only applies without.)
    perMessageDeflate: {
      serverMaxWindowBits: 13,
      zlibDeflateOptions: { memLevel: 7 },
    },
  });

  const simulateLatency =
    options?.simulateLatency ??
    (process.env.NODE_ENV === "production" ? undefined : readLatencySimFromEnv());
  if (simulateLatency) {
    installLatencySimulation(io, simulateLatency);
  }

  const link=transport();
  if (worker && seasons) {
    const hand = seasons.recordHand.bind(seasons), match = seasons.recordMatch.bind(seasons);
    const demo = demos.addDemo.bind(demos);
    seasons.recordHand = value => { hand(value); if(value)link.journal.push(["hand",value]); };
    seasons.recordMatch = value => { match(value); link.journal.push(["match",value]); };
    demos.addDemo = value => { demo(value); link.journal.push(["demo",value]); };
  }
  const roomManager = new RoomManager(worker ? link as unknown as Server : io, ledger, {
    noDefault: worker || hasCheckpoint(dataDir),
    botDelayMs: options?.botDelayMs,
    turnGraceMs: options?.turnGraceMs,
    preActionDelayMs: options?.preActionDelayMs,
    nextHandDelayMs: options?.nextHandDelayMs,
    llmDecider: options?.llmDecider,
    llmTimeoutMs: options?.llmTimeoutMs,
    store: worker || hasCheckpoint(dataDir) || options?.persistRooms === false ? undefined : new RoomStore(dataDir),
    demos,
    guestName: auth ? (raw) => auth.guestName(raw) : undefined,
    seasons,
  });
  guardDesktop(io.of('/'),code=>roomManager.inProgress(code));
  if (auth) installSocketAuth(io, auth);
  const stats=startFarm("holdem",io,dataDir,roomManager,(socket) => {
    // A connection restored by Socket.IO recovery skips the auth middleware: make sure the
    // session it was opened with still exists (not logged out or disabled meanwhile).
    if (auth && socket.recovered && !auth.isSessionActive(socket.data.sessionId)) {
      socket.emit("auth:ended");
      socket.disconnect(true);
      return;
    }
    // Heartbeat + clock sync: the client estimates its offset to the server clock from the
    // lowest-RTT samples, so turn countdowns don't depend on the player's device clock.
    socket.on("net:ping", (cb?: (ack: PingAck) => void) => {
      if (typeof cb === "function") cb({ t: Date.now(), lag: loopLagMs() });
    });
    roomManager.registerSocket(socket);
  },link,([type,value])=>{
    if(type==="hand")seasons?.recordHand(value);
    if(type==="match")seasons?.recordMatch(value);
    if(type==="demo")demos.addDemo(value);
  });

  const health: express.RequestHandler = (_req, res) => {
    res.json({
      ok: true,
      rooms: roomManager.getRoomCount() + (stats().remoteRooms ?? 0), cluster:stats(),
      uptimeSec: Math.round(process.uptime()),
      memMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      loopLagMs: loopLagMs(),
      players: io.sockets.sockets.size,
    });
  };
  app.get("/api/health", health);
  // What the page needs to know about the site itself (the lobby warns before the certificate
  // expires: everyone installs the next one).
  app.get("/api/server-info", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ ok: true, certExpiresAt: tls?.certExpiresAt ?? null });
  });

  app.use(
    "/api",
    authRoutes(auth, {
      onSessionsEnded: (match) => disconnectSessions(io, match),
      adminExtras: () => ({ certExpiresAt: tls?.certExpiresAt ?? null }),
      onProfileChanged: (user) => roomManager.applyProfile(user),
      seasons,
    }),
  );

  // The certificate install page: on plain HTTP for every page once HTTPS is on (devices that
  // already trust the root are forwarded), and at /ca/ over HTTPS to set up another device.
  installCertificatePages(app, tls);
  const trusted = trustMarker(tls);
  if (trusted) app.use(rememberTrust(trusted));
  if (tls) {
    plainApp.disable("x-powered-by");
    plainApp.get("/api/health", health);
    installCertificatePages(plainApp, tls);
    if (trusted) plainApp.use(forwardTrusted(trusted));
    plainApp.use((_req, res) => sendInstallPage(res, tls));
  }

  // Serve built Vite frontend in production
  const clientDistDir = path.resolve(__dirname, "../../client/dist");
  const assetsDir = path.join(clientDistDir, "assets") + path.sep;
  if ((options?.serveClient ?? true) && existsSync(clientDistDir)) {
    app.use(
      express.static(clientDistDir, {
        maxAge: "7d",
        etag: true,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "no-cache");
          } else if (filePath.startsWith(assetsDir)) {
            // Vite names these after their content: a new build means a new name, so a browser
            // never needs to ask again (not even on reload, where 7 days would still revalidate).
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          }
        },
      }),
    );

    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api") || req.path.startsWith("/socket.io")) {
        return next();
      }
      res.sendFile(path.join(clientDistDir, "index.html"));
    });
  }

  if (auth && !worker) {
    const first = auth.bootstrap();
    if (first) {
      console.log(
        `[Auth] 还没有管理员：一次性的管理员邀请链接已写入 ${first.file}（在服务器上查看）`,
      );
      if (process.env.NODE_ENV !== "production") {
        console.log(`[Auth] 开发环境：http://localhost:5173/invite/${first.code}`);
      }
    }
  } else {
    console.log("[Auth] 账号功能已关闭（AUTH=off）：任何人都可以进入");
  }
  if (tls) {
    const days = Math.floor((tls.certExpiresAt - Date.now()) / 86_400_000);
    const msg = `[TLS] HTTPS 已启用，服务器证书还有 ${days} 天到期`;
    if (days < 30) {
      console.warn(`${msg}：请尽快在保管根证书的电脑上运行 scripts/tls/holdem-ca.sh rotate 换新证书`);
    } else console.log(msg);
    if (tls.weakKeys.length > 0) {
      console.warn(
        `[TLS] 证书的密钥已不推荐使用（${tls.weakKeys.join("，")}）：请用新版 scripts/tls/holdem-ca.sh rotate 换成 P-384`,
      );
    }
  } else if (auth && process.env.NODE_ENV === "production") {
    console.warn("[TLS] 没有找到证书，登录信息以明文传输。见 README「HTTPS」");
  }

  return { app, server, io, roomManager, ledger, demos, auth, tls, seasons };
}

/**
 * A browser that has loaded a page over HTTPS trusts the root. It gets a cookie saying so (tied to
 * the root, so a new root starts over), and from then on an http:// link or bookmark forwards it
 * straight to https:// instead of first loading the install page and probing for the certificate:
 * at 700ms a round trip that probe and the second page load cost several seconds every visit.
 * Not Secure on purpose: it has to reach the plain-HTTP side. It holds nothing secret.
 */
const TRUST_COOKIE = "holdem_tls";

function trustMarker(tls: TlsMaterial | null): string | null {
  return tls?.ca ? tls.ca.fingerprint256.replace(/:/g, "").slice(0, 16).toLowerCase() : null;
}

function rememberTrust(marker: string): express.RequestHandler {
  return (req, res, next) => {
    const isPage = req.method === "GET" && (req.headers.accept ?? "").includes("text/html");
    if (isPage && readCookie(req.headers.cookie, TRUST_COOKIE) !== marker) {
      res.append(
        "Set-Cookie",
        `${TRUST_COOKIE}=${marker}; Path=/; Max-Age=${2 * 366 * 86_400}; HttpOnly; SameSite=Lax`,
      );
    }
    next();
  };
}

function forwardTrusted(marker: string): express.RequestHandler {
  return (req, res, next) => {
    const host = req.headers.host;
    if (
      (req.method === "GET" || req.method === "HEAD") &&
      host &&
      readCookie(req.headers.cookie, TRUST_COOKIE) === marker
    ) {
      res.set("Cache-Control", "no-store").redirect(302, `https://${host}${req.originalUrl}`);
      return;
    }
    next();
  };
}

function sendInstallPage(res: express.Response, tls: TlsMaterial | null): void {
  res
    .status(200)
    .type("html")
    .set("Cache-Control", "no-store")
    .send(renderInstallPage({ fingerprint256: tls?.ca?.fingerprint256, caName: tls?.ca?.name }));
}

function installCertificatePages(target: express.Express, tls: TlsMaterial | null): void {
  if (!tls) return;
  target.get(["/ca", "/ca/"], (_req, res) => sendInstallPage(res, tls));
  target.get("/ca/clown-major-root.mobileconfig", (_req, res) => {
    if (!tls.ca) return void res.status(404).end();
    res
      .type("application/x-apple-aspen-config")
      .set("Cache-Control", "no-store")
      .send(renderMobileconfig(tls.ca));
  });
  target.get("/ca/clown-major-root.crt", (_req, res) => {
    if (!tls.ca) return void res.status(404).end();
    res
      .type("application/x-x509-ca-cert")
      .set("Content-Disposition", 'attachment; filename="clown-major-root.crt"')
      .set("Cache-Control", "no-store")
      .send(tls.ca.pem);
  });
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  createAppServer()
    .then(({ server, io, roomManager, ledger, auth, tls, seasons }) => {
      if(worker)return;
      server.listen(PORT, HOST, () => {
        console.log(
          `[Holdem Server] listening on ${tls ? "https" : "http"}://${HOST}:${PORT} (NODE_ENV=${process.env.NODE_ENV ?? "development"})`,
        );
      });

      // `docker compose up` (every deploy) stops the old container with SIGTERM: save the open
      // rooms so the new one picks them up, then drop the connections (clients reconnect on
      // their own and get their seats back).
      let shuttingDown = false;
      const shutdown = async () => {
        if (shuttingDown) return;
        shuttingDown = true;
        setTimeout(() => process.exit(0), 5000).unref(); // never outlive Docker's grace period
        try {
          await roomManager.saveForShutdown();
        } catch (err) {
          console.error("[Holdem Server] could not save rooms:", err);
        }
        roomManager.destroy();
        await ledger.flushAll();
        await auth?.flush();
        await seasons?.flush();
        if (tls) server.close();
        io.close(() => process.exit(0));
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
    })
    .catch((err) => {
      console.error("Failed to start server:", err);
      process.exit(1);
    });
}
