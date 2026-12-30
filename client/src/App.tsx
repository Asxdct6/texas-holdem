import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ActionType,
  AddLlmAgentsPayload,
  AuthSessionAck,
  BasicAck,
  CreateRoomPayload,
  EmotePayload,
  HandDemo,
  HandDemoSummary,
  JoinRoomPayload,
  LeavePayload,
  LlmConfigInput,
  LlmProviderStatus,
  LlmStatusAck,
  PreAction,
  ResumedEvent,
  RoomConfig,
  RoomLedgerView,
  RoomListItem,
  RoomStateView,
} from "@holdem/shared";
import {
  clearPendingLeave,
  clearSession,
  loadPendingLeave,
  loadSavedSession,
  savePendingLeave,
  saveSession,
  socket,
} from "./socket";
import { setConnectionWanted, startNetMonitor, useNetStatus } from "./net";
import { authApi, cacheUser, loadCachedUser, type AuthUser } from "./auth";
import { fetchCertExpiresAt } from "./site";
import { AdminPanel, ChangePasswordModal } from "./components/AccountModals";
import { LinkScreen, LoginScreen, Splash } from "./components/AuthScreens";
import { Lobby } from "./components/Lobby";
import { PokerTableView } from "./components/PokerTableView";
import { ProfileModal, SeasonModal } from "./components/SocialModals";

const REQUEST_TIMEOUT_MS = 10000;

type Route = { kind: "main" } | { kind: "invite" | "reset"; code: string };

function parseRoute(): Route {
  const m = /^\/(invite|reset)\/([A-Za-z0-9_-]{10,64})\/?$/.exec(window.location.pathname);
  return m ? { kind: m[1] as "invite" | "reset", code: m[2] } : { kind: "main" };
}

type AuthState =
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "anon"; setupRequired: boolean; sharedEntrance?: boolean; notice?: string }
  | { status: "in"; user: AuthUser | null };

/**
 * Who is playing: a signed-in account (invite links + long-lived cookie), or a guest when the
 * server runs with accounts off. The game connects only after that is settled.
 */
export function App() {
  const [route, setRoute] = useState<Route>(parseRoute);
  // Signed in here before: straight to the lobby (and the game connection), checked meanwhile.
  const [auth, setAuthState] = useState<AuthState>(() => {
    const cached = loadCachedUser();
    return cached ? { status: "in", user: cached } : { status: "loading" };
  });
  /** Counts changes of who is signed in: a check answered after a newer change is dropped. */
  const authGen = useRef(0);
  const setAuth = useCallback((next: AuthState) => {
    authGen.current += 1;
    setAuthState(next);
  }, []);
  /** Whether this page already knows (or is finding out) who is signed in. */
  const checked = useRef(false);

  /** quiet: the page is already showing the cached account; only a definite answer changes it. */
  const check = useCallback(
    async (quiet = false) => {
      if (!quiet) setAuth({ status: "loading" });
      const gen = authGen.current;
      const res = await authApi.me();
      if (gen !== authGen.current) return;
      if (res.ok) {
        const user = res.authDisabled ? null : res.user;
        cacheUser(user);
        setAuth({ status: "in", user });
      } else if (res.status === 401) {
        cacheUser(null);
        setAuth({
          status: "anon",
          setupRequired: Boolean(res.setupRequired),
          sharedEntrance: Boolean(res.sharedEntrance),
          // It was showing this device's account: say why it is asking again.
          notice: quiet ? "登录已失效，请重新登录" : undefined,
        });
      } else if (!quiet) {
        setAuth({ status: "error", error: res.error });
      }
    },
    [setAuth],
  );

  useEffect(() => {
    if (route.kind !== "main" || checked.current) return;
    checked.current = true;
    void check(auth.status === "in");
    // Only once per page: signing in or out later says who it is without asking the server again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.kind, check]);

  // Stable: the game's connection effect depends on it.
  const signedOut = useCallback(
    (notice?: string) => {
      cacheUser(null);
      setAuth({ status: "anon", setupRequired: false, notice });
    },
    [setAuth],
  );

  const signedIn = (user: AuthUser) => {
    cacheUser(user);
    checked.current = true; // the server just said who this is
    setAuth({ status: "in", user });
    if (route.kind !== "main") {
      window.history.replaceState(null, "", "/");
      setRoute({ kind: "main" });
    }
  };

  if (route.kind !== "main") {
    return (
      <LinkScreen
        kind={route.kind}
        code={route.code}
        onSignedIn={signedIn}
        onCancel={() => {
          window.history.replaceState(null, "", "/");
          setRoute({ kind: "main" });
        }}
      />
    );
  }
  switch (auth.status) {
    case "loading":
      return <Splash />;
    case "error":
      return <Splash error={auth.error} onRetry={() => void check()} />;
    case "anon":
      return (
        <LoginScreen
          setupRequired={auth.setupRequired}
          sharedEntrance={auth.sharedEntrance}
          notice={auth.notice}
          onSignedIn={signedIn}
        />
      );
    case "in":
      return (
        <GameApp
          account={auth.user}
          onSignedOut={signedOut}
          onAccountChanged={(user) => {
            cacheUser(user);
            setAuth({ status: "in", user });
          }}
        />
      );
  }
}

function GameApp({
  account,
  onSignedOut,
  onAccountChanged,
}: {
  /** null: accounts are off on this server (guests pick a nickname). */
  account: AuthUser | null;
  onSignedOut: (notice?: string) => void;
  /** The account's own details changed (avatar, colour). */
  onAccountChanged: (user: AuthUser) => void;
}) {
  const [accountModal, setAccountModal] = useState<"admin" | "password" | "profile" | "season" | null>(null);
  const [certExpiresAt, setCertExpiresAt] = useState<number | null>(null);
  const [roomState, setRoomState] = useState<RoomStateView | null>(null);
  const [rooms, setRooms] = useState<RoomListItem[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const net = useNetStatus();
  const [error, setError] = useState<string | undefined>();
  const [toast, setToast] = useState<string | undefined>();
  /** This tab was replaced by another tab/device: don't silently steal the seat back. */
  const [replaced, setReplaced] = useState(false);
  const replacedRef = useRef(false);
  replacedRef.current = replaced;

  const queryRoomCode = new URLSearchParams(window.location.search)
    .get("room")
    ?.toUpperCase();
  const saved = loadSavedSession();

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? undefined : prev));
    }, 3000);
  }, []);

  const retryTimerRef = useRef<number | undefined>(undefined);

  /**
   * Re-attach this connection to our seat. Called on every (re)connect, including after
   * Socket.IO connection-state recovery: the server also rebinds recovered sockets itself,
   * and this request is idempotent, so doing both is a cheap safety net.
   */
  const attemptReconnect = useCallback(() => {
    window.clearTimeout(retryTimerRef.current);
    const s = loadSavedSession();
    if (!s || replacedRef.current) return;
    socket
      .timeout(12000)
      .emit(
        "room:reconnect",
        { roomCode: s.roomCode, sessionToken: s.sessionToken },
        (err: unknown, res: AuthSessionAck) => {
          if (err) {
            // Network timeout or transient glitch — retry without wiping session
            if (socket.connected) {
              retryTimerRef.current = window.setTimeout(attemptReconnect, 1500);
            }
            return;
          }
          if (!res?.ok) {
            // Session no longer valid (room closed, kicked, left): back to the lobby. Say why if
            // this page was in that room; an old session found on a fresh visit goes quietly.
            const here = new URLSearchParams(window.location.search).get("room")?.toUpperCase();
            clearSession();
            setRoomState(null);
            if (here === s.roomCode) {
              setError(`没能回到房间 ${s.roomCode}：${res?.error ?? "房间已不可用"}`);
            }
          }
        },
      );
  }, []);

  // Connect for as long as this player is signed in.
  useEffect(() => {
    setConnectionWanted(true);
    // Ask for our seat back in the packet that opens the connection: the table arrives a round
    // trip sooner. room:reconnect (attemptReconnect, on "connect") still follows as the check.
    // Without a seat on this page (signed in again, another browser), the first connection asks
    // for this account's seat if it is sitting empty: the server puts us back on it (room:resumed).
    // Not with a 离开 still to deliver, and not on later reconnects.
    let claim = true;
    socket.auth = (cb) => {
      const s = loadSavedSession();
      if (s && !replacedRef.current) {
        cb({ resume: { roomCode: s.roomCode, sessionToken: s.sessionToken } });
        return;
      }
      cb(claim && !replacedRef.current && !loadPendingLeave() ? { claim: true } : {});
    };
    const onFirstConnect = () => {
      claim = false;
    };
    socket.on("connect", onFirstConnect);
    socket.connect();
    const onConnectError = (err: Error) => {
      if (err.message === "unauthorized") onSignedOut("登录已失效，请重新登录");
    };
    const onEnded = () => {
      clearSession();
      onSignedOut("登录已失效：密码被改了、账号被管理员停用，或在别处退出了登录。请重新登录。");
    };
    socket.on("connect_error", onConnectError);
    socket.on("auth:ended", onEnded);
    return () => {
      socket.off("connect", onFirstConnect);
      socket.off("connect_error", onConnectError);
      socket.off("auth:ended", onEnded);
      setConnectionWanted(false);
      socket.disconnect();
      socket.auth = {};
    };
  }, [onSignedOut]);

  const handleLogout = async () => {
    await authApi.logout();
    clearSession();
    onSignedOut();
  };

  useEffect(() => {
    void fetchCertExpiresAt().then(setCertExpiresAt);
  }, []);

  const fetchRooms = useCallback(() => {
    if (!socket.connected) return;
    setRoomsLoading(true);
    socket
      .timeout(REQUEST_TIMEOUT_MS)
      .emit(
        "room:list",
        {},
        (err: unknown, res: { ok: boolean; rooms?: RoomListItem[] }) => {
          setRoomsLoading(false);
          if (!err && res?.ok && Array.isArray(res.rooms)) {
            setRooms(res.rooms);
          }
        },
      );
  }, []);

  useEffect(() => {
    startNetMonitor();

    const onConnect = () => {
      const pending = loadPendingLeave();
      if (pending) {
        const payload: LeavePayload = pending;
        socket.timeout(REQUEST_TIMEOUT_MS).emit("room:leave", payload, (err: unknown) => {
          if (!err) clearPendingLeave();
        });
      }
      attemptReconnect();
      fetchRooms();
    };

    // Signed in again while our seat sat empty: the server put us back on it.
    const onResumed = (r: ResumedEvent) => {
      if (!r?.roomCode || !r.sessionToken) return;
      replacedRef.current = false;
      setReplaced(false);
      saveSession({ roomCode: r.roomCode, sessionToken: r.sessionToken, nickname: r.nickname });
      window.history.replaceState(null, "", `?room=${r.roomCode}`);
      showToast(`已回到你在房间 ${r.roomCode} 的座位`);
    };

    const onState = (next: RoomStateView) => {
      setRoomState(next);
      setError(undefined);
    };

    const onRoomList = (next: RoomListItem[]) => {
      if (Array.isArray(next)) {
        setRooms(next);
        setRoomsLoading(false);
      }
    };

    const onKicked = (payload: { reason?: string }) => {
      clearSession();
      setRoomState(null);
      setError(payload?.reason ?? "你已被移出房间");
    };

    const onReplaced = (payload: { reason?: string }) => {
      setReplaced(true);
      setRoomState(null);
      setError(payload?.reason ?? "你在其他页面重新连接了房间");
    };

    socket.on("connect", onConnect);
    socket.on("room:state", onState);
    socket.on("room:list", onRoomList);
    socket.on("room:kicked", onKicked);
    socket.on("room:replaced", onReplaced);
    socket.on("room:resumed", onResumed);

    if (socket.connected) {
      onConnect();
    }

    return () => {
      window.clearTimeout(retryTimerRef.current);
      socket.off("connect", onConnect);
      socket.off("room:state", onState);
      socket.off("room:list", onRoomList);
      socket.off("room:kicked", onKicked);
      socket.off("room:replaced", onReplaced);
      socket.off("room:resumed", onResumed);
    };
  }, [attemptReconnect, fetchRooms, showToast]);

  const handleResumeHere = () => {
    setReplaced(false);
    replacedRef.current = false;
    setError(undefined);
    attemptReconnect();
  };

  const handleAuthAck =
    (nickname: string, fallbackError: string) =>
    (err: unknown, res: AuthSessionAck) => {
      setConnecting(false);
      if (err) {
        setError("连接服务器超时，请检查网络后重试");
        return;
      }
      if (!res?.ok || !res.roomCode || !res.sessionToken) {
        setError(res?.error ?? fallbackError);
        return;
      }
      setReplaced(false);
      saveSession({
        roomCode: res.roomCode,
        sessionToken: res.sessionToken,
        nickname,
      });
      window.history.replaceState(null, "", `?room=${res.roomCode}`);
    };

  const handleCreate = (payload: CreateRoomPayload) => {
    setConnecting(true);
    setError(undefined);
    socket
      .timeout(15000)
      .emit("room:create", payload, handleAuthAck(payload.nickname, "创建房间失败"));
  };

  const handleJoin = (payload: JoinRoomPayload) => {
    setConnecting(true);
    setError(undefined);
    socket
      .timeout(15000)
      .emit("room:join", payload, handleAuthAck(payload.nickname, "加入房间失败"));
  };

  /**
   * Sends a request and resolves with the server's ack: null when it did not answer in time, or
   * code "OFFLINE" when the link dropped first (the request may or may not have got through).
   * "STALE" rejections are expected on a slow link (the table moved on before our click
   * arrived) and are not shown as errors: the next room:state brings the client up to date.
   */
  const emitChecked = (event: string, payload?: unknown): Promise<BasicAck | null> =>
    new Promise((resolve) => {
      if (!socket.connected) {
        showToast("网络已断开，正在自动重连...");
        resolve(null);
        return;
      }
      socket
        .timeout(REQUEST_TIMEOUT_MS)
        .emit(event, payload ?? {}, (err: unknown, res: BasicAck) => {
          if (err) {
            if (!socket.connected) {
              // Dropped, not slow. An action is sent again by the table once it is back (the
              // banner says so), so only other requests need telling.
              if (event !== "game:action") showToast("网络已断开，正在自动重连...");
              resolve({ ok: false, code: "OFFLINE" });
              return;
            }
            showToast("网络延迟较高，请求响应超时，请稍候");
            resolve(null);
            return;
          }
          if (!res?.ok && res?.error && res.code !== "STALE") {
            showToast(res.error);
          }
          resolve(res ?? null);
        });
    });

  const handleLeave = () => {
    const finish = () => {
      clearSession();
      setRoomState(null);
      window.history.replaceState(null, "", "/");
    };
    // If the server cannot be told now (offline) or does not answer, keep the leave and send it
    // on the next connection: otherwise our seat stays at the table, folding every hand.
    const s = loadSavedSession();
    if (!socket.connected) {
      if (s) savePendingLeave({ roomCode: s.roomCode, sessionToken: s.sessionToken });
      finish();
      return;
    }
    const payload: LeavePayload = s ? { roomCode: s.roomCode, sessionToken: s.sessionToken } : {};
    // Back to the lobby on the answer, or after 5s without one. An answer that comes later still
    // counts: the leave got through, so there is nothing left to send again.
    let answered = false;
    let gaveUp = false;
    const timer = window.setTimeout(() => {
      if (answered) return;
      gaveUp = true;
      if (s) savePendingLeave({ roomCode: s.roomCode, sessionToken: s.sessionToken });
      finish();
    }, 5000);
    socket.emit("room:leave", payload, () => {
      answered = true;
      window.clearTimeout(timer);
      if (gaveUp) clearPendingLeave();
      else finish();
    });
  };

  const handleFetchLedger = (): Promise<RoomLedgerView | null> =>
    new Promise((resolve) => {
      socket
        .timeout(REQUEST_TIMEOUT_MS)
        .emit(
          "room:ledger",
          {},
          (
            err: unknown,
            res: { ok: boolean; ledger?: RoomLedgerView; error?: string },
          ) => {
            if (err) {
              showToast("获取战绩超时，请稍后重试");
              resolve(null);
              return;
            }
            if (res?.ok && res.ledger) resolve(res.ledger);
            else {
              if (res?.error) showToast(res.error);
              resolve(null);
            }
          },
        );
    });

  const handleFetchDemos = (): Promise<HandDemoSummary[]> =>
    new Promise((resolve) => {
      socket
        .timeout(REQUEST_TIMEOUT_MS)
        .emit(
          "room:demos",
          {},
          (
            err: unknown,
            res: { ok: boolean; demos?: HandDemoSummary[]; error?: string },
          ) => {
            if (err) {
              showToast("获取回放列表超时，请稍后重试");
              resolve([]);
              return;
            }
            if (res?.ok && Array.isArray(res.demos)) resolve(res.demos);
            else {
              if (res?.error) showToast(res.error);
              resolve([]);
            }
          },
        );
    });

  const handleFetchDemo = (id: string): Promise<HandDemo | null> =>
    new Promise((resolve) => {
      socket
        .timeout(REQUEST_TIMEOUT_MS)
        .emit(
          "room:demo_get",
          { id },
          (
            err: unknown,
            res: { ok: boolean; demo?: HandDemo; error?: string },
          ) => {
            if (err) {
              showToast("加载回放超时，请稍后重试");
              resolve(null);
              return;
            }
            if (res?.ok && res.demo) resolve(res.demo);
            else {
              if (res?.error) showToast(res.error);
              resolve(null);
            }
          },
        );
    });

  const emitLlmRequest = (
    event: string,
    payload: unknown,
    timeoutMsg: string,
  ): Promise<LlmStatusAck | null> =>
    new Promise((resolve) => {
      socket
        .timeout(REQUEST_TIMEOUT_MS)
        .emit(event, payload, (err: unknown, res: LlmStatusAck) => {
          if (err) {
            showToast(timeoutMsg);
            resolve(null);
            return;
          }
          if (!res?.ok) {
            if (res?.error) showToast(res.error);
            resolve(null);
            return;
          }
          resolve(res);
        });
    });

  const handleFetchLlmStatus = async (): Promise<LlmProviderStatus[] | null> => {
    const res = await emitLlmRequest("room:get_llm_status", {}, "读取 API 玩家状态超时");
    return res?.providers ?? null;
  };

  const handleSaveLlmConfig = async (
    configs: LlmConfigInput[],
  ): Promise<LlmProviderStatus[] | null> => {
    const res = await emitLlmRequest("room:set_llm_config", { configs }, "保存 API 配置超时");
    if (res?.ok) showToast("API 配置已保存");
    return res?.providers ?? null;
  };

  const handleAddLlmAgents = async (payload: AddLlmAgentsPayload): Promise<boolean> => {
    const res = await emitLlmRequest("room:add_llm_agents", payload, "添加 API 玩家超时");
    return Boolean(res?.ok);
  };

  return (
    <div className="relative h-full">
      {toast && (
        // Above the dialogs: some of these answer a button inside one.
        <div role="status" className="pointer-events-none fixed inset-x-4 top-16 z-[60] flex justify-center">
          <div className="fx-fade-up rounded-xl bg-hover px-4 py-2.5 text-sm font-medium shadow-float">
            {toast}
          </div>
        </div>
      )}

      {roomState ? (
        <PokerTableView
          state={roomState}
          socketConnected={net.connected}
          netDegraded={net.degraded}
          serverRestarting={net.restarting}
          rttMs={net.rttMs}
          onStartGame={(afterHand: number) => emitChecked("game:start", { afterHand })}
          onStopGame={() => emitChecked("game:stop")}
          onEndMatch={() => emitChecked("game:end_match")}
          onSetPaused={(paused: boolean) => emitChecked("game:toggle_pause", { paused })}
          onSetAway={(away: boolean) => emitChecked("game:set_away", { away })}
          onRevealHand={(reveal: boolean) => emitChecked("game:reveal_hand", { reveal })}
          onAction={(type: ActionType, amount: number | undefined, turnSeq: number) =>
            emitChecked("game:action", { type, amount, turnSeq })
          }
          onPreAction={(preAction: PreAction | null) =>
            emitChecked("game:preaction", { preAction })
          }
          onRebuy={(amount?: number) => emitChecked("game:rebuy", { amount })}
          onAddBots={(count: number) => emitChecked("room:add_bots", { count })}
          onRemoveBots={() => emitChecked("room:remove_bots")}
          onUpdateConfig={(
            patch: Partial<Omit<RoomConfig, "hasPassword">> & {
              password?: string | null;
            },
          ) => emitChecked("room:update_config", { config: patch })}
          onKick={(targetPlayerId: string) =>
            emitChecked("room:kick", { targetPlayerId })
          }
          isAdmin={Boolean(account?.isAdmin)}
          onChangeSeat={(seatIndex: number) => emitChecked("room:change_seat", { seatIndex })}
          onLeave={handleLeave}
          onFetchLedger={handleFetchLedger}
          onFetchDemos={handleFetchDemos}
          onFetchDemo={handleFetchDemo}
          onFetchLlmStatus={handleFetchLlmStatus}
          onSaveLlmConfig={handleSaveLlmConfig}
          onAddLlmAgents={handleAddLlmAgents}
          onEmote={(payload: EmotePayload) => emitChecked("room:emote", payload)}
          onOpenSeason={account ? () => setAccountModal("season") : undefined}
        />
      ) : (
        <Lobby
          initialRoomCode={queryRoomCode ?? saved?.roomCode ?? ""}
          hasInviteRoom={Boolean(queryRoomCode)}
          initialNickname={saved?.nickname ?? ""}
          account={account}
          certExpiresAt={certExpiresAt}
          rooms={rooms}
          roomsLoading={roomsLoading}
          onRefreshRooms={fetchRooms}
          onOpenAdmin={() => setAccountModal("admin")}
          // A shared entrance is many people: it keeps the default look.
          onOpenProfile={account && !account.isShared ? () => setAccountModal("profile") : undefined}
          onOpenSeason={account ? () => setAccountModal("season") : undefined}
          // A shared entrance's password is the admins' to change.
          onChangePassword={account?.isShared ? undefined : () => setAccountModal("password")}
          onLogout={handleLogout}
          connecting={connecting}
          error={error}
          onCreate={handleCreate}
          onJoin={handleJoin}
          onResume={replaced && saved ? handleResumeHere : undefined}
        />
      )}
      {account && accountModal === "admin" && (
        <AdminPanel me={account} onClose={() => setAccountModal(null)} />
      )}
      {account && accountModal === "password" && (
        <ChangePasswordModal user={account} onClose={() => setAccountModal(null)} />
      )}
      {account && accountModal === "profile" && (
        <ProfileModal user={account} onSaved={onAccountChanged} onClose={() => setAccountModal(null)} />
      )}
      {account && accountModal === "season" && (
        <SeasonModal me={account} onClose={() => setAccountModal(null)} />
      )}
    </div>
  );
}
