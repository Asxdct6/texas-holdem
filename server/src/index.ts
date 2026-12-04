import http from "node:http";
import type net from "node:net";
import path from "node:path";
import { existsSync } from "node:fs";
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
import { renderInstallPage } from "./net/installPage.js";
import {
  createDualProtocolServer,
  loadTls,
  renderMobileconfig,
  type TlsMaterial,
} from "./net/tls.js";
import { RoomManager, type RoomManagerOptions } from "./rooms/RoomManager.js";
import { resolveDataDir } from "./storage/dataDir.js";
import { RoomLedgerStore } from "./storage/ledger.js";
import { RoomStore } from "./storage/rooms.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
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
     * Where server.key / server.crt / ca.crt are (default: `tls/` in the data directory). With
     * them the port speaks HTTPS, and plain HTTP only offers the certificate install page.
     */
    tlsDir?: string;
  } & RoomManagerOptions,
) {
  const dataDir = resolveDataDir(options?.dataDir);
  const app = express();
  app.disable("x-powered-by");
  app.use(compression());
  app.use(express.json({ limit: "64kb" }));

  const ledger = new RoomLedgerStore(dataDir);
  await ledger.init();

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
    server = ioServer;
  }

  const io = new Server(ioServer, {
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
      skipMiddlewares: true,
    },
    perMessageDeflate: false, // saves CPU/RAM on 2C2G servers
  });

  const simulateLatency =
    options?.simulateLatency ??
    (process.env.NODE_ENV === "production" ? undefined : readLatencySimFromEnv());
  if (simulateLatency) {
    installLatencySimulation(io, simulateLatency);
  }

  const roomManager = new RoomManager(io, ledger, {
    botDelayMs: options?.botDelayMs,
    turnGraceMs: options?.turnGraceMs,
    preActionDelayMs: options?.preActionDelayMs,
    store: options?.persistRooms === false ? undefined : new RoomStore(dataDir),
  });
  io.on("connection", (socket) => {
    // Heartbeat + clock sync: the client estimates its offset to the server clock from the
    // lowest-RTT samples, so turn countdowns don't depend on the player's device clock.
    socket.on("net:ping", (cb?: (ack: PingAck) => void) => {
      if (typeof cb === "function") cb({ t: Date.now() });
    });
    roomManager.registerSocket(socket);
  });

  const health: express.RequestHandler = (_req, res) => {
    res.json({
      ok: true,
      rooms: roomManager.getRoomCount(),
      uptimeSec: Math.round(process.uptime()),
      memMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    });
  };
  app.get("/api/health", health);
  // What the page needs to know about the site itself (the lobby warns before the certificate
  // expires: everyone installs the next one).
  app.get("/api/server-info", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ ok: true, certExpiresAt: tls?.certExpiresAt ?? null });
  });

  // The certificate install page: on plain HTTP for every page once HTTPS is on (devices that
  // already trust the root are forwarded), and at /ca/ over HTTPS to set up another device.
  installCertificatePages(app, tls);
  if (tls) {
    plainApp.disable("x-powered-by");
    plainApp.get("/api/health", health);
    installCertificatePages(plainApp, tls);
    plainApp.use((_req, res) => sendInstallPage(res, tls));
  }

  // Serve built Vite frontend in production
  const clientDistDir = path.resolve(__dirname, "../../client/dist");
  if ((options?.serveClient ?? true) && existsSync(clientDistDir)) {
    app.use(
      express.static(clientDistDir, {
        maxAge: "7d",
        etag: true,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "no-cache");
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
  }

  return { app, server, io, roomManager, ledger, tls };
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
    .then(({ server, io, roomManager, ledger, tls }) => {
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
