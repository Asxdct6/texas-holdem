import { useRef, useState } from "react";
import {
  Bot,
  Home,
  KeyRound,
  ListFilter,
  Lock,
  LogIn,
  LogOut,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trophy,
  Users,
} from "lucide-react";
import type { CreateRoomPayload, JoinRoomPayload, RoomListItem } from "@holdem/shared";
import type { AuthUser } from "../auth";
import { shareableUrl } from "../site";
import { AvatarDot } from "./SocialModals";

/** The nickname this device last played under from a shared entrance. */
const NICKNAME_KEY = "holdem_nickname_v1";
function savedNickname(): string {
  try {
    return localStorage.getItem(NICKNAME_KEY) ?? "";
  } catch {
    return "";
  }
}

interface LobbyProps {
  initialRoomCode?: string;
  hasInviteRoom?: boolean;
  initialNickname?: string;
  /**
   * Signed-in account (its name is the nickname, except a shared entrance's: then each device picks
   * one); null when the server runs without accounts.
   */
  account?: AuthUser | null;
  /** HTTPS certificate expiry: a month before, everyone is told they will reinstall it. */
  certExpiresAt?: number | null;
  rooms: RoomListItem[];
  roomsLoading?: boolean;
  onRefreshRooms?: () => void;
  onOpenAdmin?: () => void;
  /** Avatar and colour (personal accounts). */
  onOpenProfile?: () => void;
  onOpenSeason?: () => void;
  onChangePassword?: () => void;
  onLogout?: () => void;
  connecting: boolean;
  error?: string;
  onCreate: (payload: CreateRoomPayload) => void;
  onJoin: (payload: JoinRoomPayload) => void;
  /** Shown when another tab/device took over this seat: take it back on this page. */
  onResume?: () => void;
}

export function Lobby({
  initialRoomCode = "",
  hasInviteRoom = false,
  initialNickname = "",
  account,
  certExpiresAt,
  rooms,
  roomsLoading = false,
  onRefreshRooms,
  onOpenAdmin,
  onOpenProfile,
  onOpenSeason,
  onChangePassword,
  onLogout,
  connecting,
  error,
  onCreate,
  onJoin,
  onResume,
}: LobbyProps) {
  const [tab, setTab] = useState<"list" | "create" | "join">(
    hasInviteRoom && initialRoomCode ? "join" : "list",
  );
  // Accounts off or a shared entrance: the player picks a nickname.
  const picksNickname = !account || Boolean(account.isShared);
  const [guestNickname, setNickname] = useState(() =>
    // A room session left by a personal account here would suggest that account's name.
    initialNickname || savedNickname(),
  );
  const nickname = picksNickname ? guestNickname : account!.name;
  const nicknameInputRef = useRef<HTMLInputElement>(null);
  const [localError, setLocalError] = useState<string | undefined>();
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [password, setPassword] = useState("");
  const [promptRoomCode, setPromptRoomCode] = useState<string | null>(null);
  const [roomPassword, setRoomPassword] = useState("");

  // Create room options
  const [maxPlayers, setMaxPlayers] = useState(6);
  const [startingChips, setStartingChips] = useState(1000);
  const [smallBlind, setSmallBlind] = useState(5);
  const [bigBlind, setBigBlind] = useState(10);
  const [enableBlindEscalation, setEnableBlindEscalation] = useState(false);
  const [blindEscalationHands, setBlindEscalationHands] = useState(10);
  const [allowRebuy, setAllowRebuy] = useState(true);
  const [actionTimeoutSec, setActionTimeoutSec] = useState(45);

  const persistNicknameIfNeeded = () => {
    if (picksNickname && nickname.trim()) {
      try {
        localStorage.setItem(NICKNAME_KEY, nickname.trim());
      } catch {
        /* private mode: asked again next time */
      }
    }
  };

  const ensureValidNickname = (): boolean => {
    if (picksNickname && !nickname.trim()) {
      setLocalError("请先输入你的玩家昵称");
      nicknameInputRef.current?.focus();
      return false;
    }
    setLocalError(undefined);
    return true;
  };

  // A personal account's own seat (its name is reserved: nobody else sits under it). Going back to
  // it works even when the room is full and needs no password: the server hands the seat back.
  const ownsSeatIn = (room: RoomListItem) =>
    Boolean(account && !account.isShared && room.playerNames.includes(account.name));

  const handleJoinFromList = (room: RoomListItem, suppliedPassword?: string) => {
    if (!ensureValidNickname()) return;
    if (room.hasPassword && suppliedPassword === undefined && !ownsSeatIn(room)) {
      setPromptRoomCode((prev) => (prev === room.roomCode ? null : room.roomCode));
      setRoomPassword("");
      return;
    }
    persistNicknameIfNeeded();
    onJoin({
      roomCode: room.roomCode,
      nickname,
      password: suppliedPassword || undefined,
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ensureValidNickname()) return;
    persistNicknameIfNeeded();
    if (tab === "create") {
      onCreate({
        nickname,
        password: password || undefined,
        config: {
          maxPlayers,
          startingChips,
          smallBlind,
          bigBlind: Math.max(bigBlind, smallBlind * 2),
          enableBlindEscalation,
          blindEscalationHands,
          allowRebuy,
          actionTimeoutSec,
        },
      });
    } else {
      onJoin({
        roomCode,
        nickname,
        password: password || undefined,
      });
    }
  };

  const shownError = localError || error;

  return (
    <div className="min-h-full flex items-center justify-center p-4 bg-transparent">
      <div className="w-full max-w-lg nb rounded-lg bg-slate-900 p-6 [--tw-shadow:6px_6px_0_var(--nb-ink)]">
        {account && (
          <div className="-mt-1 mb-4 flex items-center gap-2 border-b border-slate-800 pb-3 text-xs">
            {onOpenProfile ? (
              <button
                type="button"
                onClick={onOpenProfile}
                title="换头像和颜色"
                aria-label="换头像和颜色"
                className="flex min-w-0 items-center gap-2 rounded-lg py-0.5 pr-1.5 hover:bg-slate-800"
              >
                <AvatarDot name={account.name} avatar={account.avatar} color={account.color} />
                <span className="min-w-0 truncate font-semibold text-white">{account.name}</span>
              </button>
            ) : (
              <>
                <AvatarDot name={account.name} />
                <span className="min-w-0 truncate font-semibold text-white">{account.name}</span>
              </>
            )}
            {account.isAdmin && (
              <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                <ShieldCheck className="h-3 w-3" />
                管理员
              </span>
            )}
            {account.isShared && (
              <span className="shrink-0 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">公共账号</span>
            )}
            <div className="ml-auto flex items-center gap-1">
              {onOpenSeason && (
                <button type="button" onClick={onOpenSeason} title="赛季排行榜"
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-amber-200 hover:bg-slate-800 hover:text-amber-100">
                  <Trophy className="h-3.5 w-3.5" />
                  赛季
                </button>
              )}
              {account.isAdmin && onOpenAdmin && (
                <button type="button" onClick={onOpenAdmin} title="成员管理：邀请朋友、停用账号、重设密码"
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-slate-300 hover:bg-slate-800 hover:text-white">
                  <Users className="h-3.5 w-3.5" />
                  成员
                </button>
              )}
              {onChangePassword && (
                <button type="button" onClick={onChangePassword} title="修改密码" aria-label="修改密码"
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white">
                  <KeyRound className="h-4 w-4" />
                </button>
              )}
              {onLogout && (
                <button type="button" onClick={onLogout} title="退出登录" aria-label="退出登录"
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white">
                  <LogOut className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        )}
        <div className="mb-6 text-center">
          <div className="mx-auto mb-2 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-2xl font-bold">
            ♠
          </div>
          <h1 className="text-xl font-bold tracking-tight text-white">
            第二届Clown Major
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            仅限受邀好友 · 断线自动重连
          </p>
        </div>

        {certExpiresAt != null && <CertNotice expiresAt={certExpiresAt} />}

        <div className="mb-5 grid grid-cols-3 rounded-xl bg-slate-800/80 p-1">
          <button
            type="button"
            onClick={() => {
              setTab("list");
              setLocalError(undefined);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-md border-2 py-1.5 text-xs sm:text-sm font-bold transition ${
              tab === "list"
                ? "nb-sm bg-emerald-400 text-nb-ink"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <ListFilter className="h-4 w-4" />
            房间列表
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("create");
              setLocalError(undefined);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-md border-2 py-1.5 text-xs sm:text-sm font-bold transition ${
              tab === "create"
                ? "nb-sm bg-emerald-400 text-nb-ink"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <PlusCircle className="h-4 w-4" />
            创建房间
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("join");
              setLocalError(undefined);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-md border-2 py-1.5 text-xs sm:text-sm font-bold transition ${
              tab === "join"
                ? "nb-sm bg-emerald-400 text-nb-ink"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            <LogIn className="h-4 w-4" />
            输码加入
          </button>
        </div>

        {shownError && (
          <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            {shownError}
          </div>
        )}

        {onResume && (
          <button
            type="button"
            onClick={onResume}
            className="mb-4 w-full rounded-xl border border-emerald-500/40 bg-emerald-500/15 py-2.5 text-sm font-semibold text-emerald-200 hover:bg-emerald-500/25"
          >
            在此页面继续游戏
          </button>
        )}

        {picksNickname && tab === "list" && (
          <div className="mb-4">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-300">
                {account?.isShared ? "你的昵称" : "玩家昵称"}
              </span>
              <input
                ref={nicknameInputRef}
                type="text"
                maxLength={16}
                placeholder="输入你的昵称（如：老王），再点击下方房间入座"
                value={guestNickname}
                onChange={(e) => {
                  setNickname(e.target.value);
                  if (localError) setLocalError(undefined);
                }}
                className="w-full rounded-xl border border-slate-700 bg-slate-800/90 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </label>
          </div>
        )}

        {tab === "list" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>当前开放房间（{rooms.length}）</span>
              {onRefreshRooms && (
                <button
                  type="button"
                  onClick={onRefreshRooms}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-slate-300 hover:bg-slate-800 hover:text-white"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${roomsLoading ? "animate-spin" : ""}`} />
                  刷新
                </button>
              )}
            </div>

            {rooms.length === 0 ? (
              <div className="rounded-xl border border-slate-800 bg-slate-950/50 py-8 text-center text-xs text-slate-500">
                正在同步房间列表...
              </div>
            ) : (
              <div className="max-h-80 space-y-2.5 overflow-y-auto pr-1">
                {rooms.map((room) => {
                  const mine = ownsSeatIn(room);
                  const full = room.playerCount >= room.maxPlayers && !mine;
                  const statusLabel =
                    room.phase === "playing"
                      ? `第 ${room.handNumber} 局进行中`
                      : room.phase === "paused"
                        ? "已暂停"
                        : "等待开局";
                  const statusClass =
                    room.phase === "playing"
                      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                      : room.phase === "paused"
                        ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                        : "bg-slate-800 text-slate-300 border-slate-700";

                  return (
                    <div
                      key={room.roomCode}
                      className={`rounded-xl border p-3.5 transition ${
                        room.isDefault
                          ? "border-emerald-500/40 bg-emerald-950/25"
                          : "border-slate-800 bg-slate-950/60"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {room.isDefault ? (
                              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/20 px-2 py-0.5 text-xs font-semibold text-emerald-300">
                                <Home className="h-3.5 w-3.5" />
                                默认主桌
                              </span>
                            ) : (
                              <span className="font-mono text-sm font-bold tracking-wider text-white">
                                {room.roomCode}
                              </span>
                            )}
                            {room.isDefault && (
                              <span className="font-mono text-[11px] text-slate-400">
                                {room.roomCode}
                              </span>
                            )}
                            {room.hasPassword && (
                              <span
                                title="需要密码"
                                className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300"
                              >
                                <Lock className="h-3 w-3" />
                                密码
                              </span>
                            )}
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${statusClass}`}
                            >
                              {statusLabel}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                            <span>
                              人数{" "}
                              <strong className="text-slate-200">
                                {room.playerCount}/{room.maxPlayers}
                              </strong>
                              {room.botCount > 0 && (
                                <span className="ml-1 inline-flex items-center gap-0.5 text-[11px] text-sky-300">
                                  (<Bot className="h-3 w-3" />
                                  {room.botCount} Bot)
                                </span>
                              )}
                            </span>
                            <span>
                              盲注 {room.smallBlind}/{room.bigBlind}
                            </span>
                            <span>筹码 {room.startingChips}</span>
                          </div>

                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {room.playerNames.length === 0 ? (
                              <span className="text-[11px] text-slate-500">
                                暂无玩家在座 · 首位入座自动成为房主
                              </span>
                            ) : (
                              room.playerNames.map((name, idx) => (
                                <span
                                  key={`${name}-${idx}`}
                                  className={`rounded-md px-2 py-0.5 text-[11px] ${
                                    mine && name === account?.name
                                      ? "bg-amber-400 font-bold text-nb-ink"
                                      : "bg-slate-800/90 text-slate-300"
                                  }`}
                                >
                                  {mine && name === account?.name ? `${name}（你）` : name}
                                </span>
                              ))
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={connecting || full}
                          onClick={() => handleJoinFromList(room)}
                          className={`shrink-0 inline-flex items-center gap-1 nb-sm nb-press rounded-md px-3.5 py-1.5 text-xs font-bold text-nb-ink disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500 ${
                            mine ? "bg-amber-400 hover:bg-amber-300" : "bg-emerald-400 hover:bg-emerald-300"
                          }`}
                        >
                          <LogIn className="h-3.5 w-3.5" />
                          {mine ? "回到座位" : full ? "已满" : "入座"}
                        </button>
                      </div>

                      {promptRoomCode === room.roomCode && room.hasPassword && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleJoinFromList(room, roomPassword);
                          }}
                          className="mt-3 flex items-center gap-2 border-t border-slate-800 pt-2.5"
                        >
                          <input
                            type="password"
                            autoFocus
                            required
                            placeholder="输入房间密码"
                            value={roomPassword}
                            onChange={(e) => setRoomPassword(e.target.value)}
                            className="flex-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={connecting}
                            className="nb-sm nb-press rounded-md bg-emerald-400 px-3 py-1.5 text-xs font-bold text-nb-ink hover:bg-emerald-300 disabled:opacity-50"
                          >
                            确认
                          </button>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {picksNickname && (
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-300">{account?.isShared ? "你的昵称" : "玩家昵称"}</span>
              <input
                ref={nicknameInputRef}
                type="text"
                required
                maxLength={16}
                placeholder="输入你的昵称（如：老王）"
                value={guestNickname}
                onChange={(e) => {
                  setNickname(e.target.value);
                  if (localError) setLocalError(undefined);
                }}
                className="w-full rounded-xl border border-slate-700 bg-slate-800/90 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
              {account?.isShared && (
                <span className="block text-[11px] leading-relaxed text-slate-500">
                  用公共账号进来的，牌桌上显示这个昵称（带“游客”标记）；不能和已注册的账号重名。
                </span>
              )}
            </label>
          )}

          {tab === "join" && (
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-300">房间号</span>
              <input
                type="text"
                required
                maxLength={8}
                placeholder="输入 6 位房间号（如：A7K9M2）"
                value={roomCode}
                onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                className="w-full rounded-xl border border-slate-700 bg-slate-800/90 px-3.5 py-2.5 text-sm uppercase tracking-widest text-white placeholder:normal-case placeholder:tracking-normal placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </label>
          )}

          <label className="block space-y-1">
            <span className="flex items-center gap-1 text-xs font-medium text-slate-300">
              <Lock className="h-3.5 w-3.5 text-slate-400" />
              房间密码（可选）
            </span>
            <input
              type="password"
              placeholder={
                tab === "create" ? "留空则为无密码房间" : "若房间设了密码请填写"
              }
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-800/90 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </label>

          {tab === "create" && (
            <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5 text-xs">
              <div className="flex items-center gap-1.5 font-medium text-emerald-400">
                <Sparkles className="h-3.5 w-3.5" />
                房间规则设置（2–9 人）
              </div>
              <div className="space-y-1">
                <span className="text-slate-400">人数上限 (2–9 人)</span>
                <div className="grid grid-cols-8 gap-1">
                  {[2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setMaxPlayers(n)}
                      className={`rounded-lg py-1.5 font-semibold transition ${
                        maxPlayers === n
                          ? "nb-sm bg-emerald-400 text-nb-ink"
                          : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-slate-400">初始筹码</span>
                  <input
                    type="number"
                    min={100}
                    step={100}
                    value={startingChips}
                    onChange={(e) => setStartingChips(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">操作限时(秒)</span>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={actionTimeoutSec}
                    onChange={(e) => setActionTimeoutSec(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">小盲 (SB)</span>
                  <input
                    type="number"
                    min={1}
                    value={smallBlind}
                    onChange={(e) => {
                      const sb = Math.max(1, Number(e.target.value));
                      setSmallBlind(sb);
                      if (bigBlind < sb * 2) setBigBlind(sb * 2);
                    }}
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">大盲 (BB)</span>
                  <input
                    type="number"
                    min={2}
                    value={bigBlind}
                    onChange={(e) => setBigBlind(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white"
                  />
                </label>
                <label className="space-y-1 col-span-2">
                  <span className="text-slate-400">升盲间隔(手数，勾选开启升盲后生效)</span>
                  <input
                    type="number"
                    min={2}
                    max={100}
                    disabled={!enableBlindEscalation}
                    value={blindEscalationHands}
                    onChange={(e) =>
                      setBlindEscalationHands(Number(e.target.value))
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-white disabled:opacity-40"
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-4 pt-1">
                <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableBlindEscalation}
                    onChange={(e) => setEnableBlindEscalation(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  开启升盲
                </label>
                <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowRebuy}
                    onChange={(e) => setAllowRebuy(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  允许中途补码
                </label>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={connecting}
            className="nb nb-press w-full rounded-lg bg-emerald-400 py-3 text-sm font-bold text-nb-ink hover:bg-emerald-300 disabled:opacity-50"
          >
            {connecting
              ? "连接中..."
              : tab === "create"
                ? "创建并入座"
                : "加入房间"}
          </button>
        </form>
        )}
      </div>
    </div>
  );
}

/** The root certificate lives 2 years: when the new one comes, every device installs it again. */
function CertNotice({ expiresAt }: { expiresAt: number }) {
  const days = Math.floor((expiresAt - Date.now()) / 86_400_000);
  if (days >= 30) return null;
  const date = new Date(expiresAt).toLocaleDateString("zh-CN", { month: "long", day: "numeric" });
  return (
    <div role="status" className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-100">
      本站证书 {date} 到期（还有 {Math.max(days, 0)} 天），管理员会在这之前换新证书。换了以后，在每台设备上打开
      <span className="mx-1 font-mono text-amber-200 select-all">{shareableUrl("/")}</span>
      按提示重新安装一次（约 1 分钟），旧的可以删掉。
    </div>
  );
}
