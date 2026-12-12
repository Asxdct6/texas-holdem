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
    <div className="relative isolate min-h-full flex items-center justify-center p-4 bg-transparent overflow-hidden">
      {/* Full-bleed diagonal P3R split behind lobby */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-20 bg-[#015FCC]/30"
        style={{ clipPath: "polygon(0 0, 68% 0, 36% 100%, 0 100%)" }}
      />
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-20 bg-[#3CE2FF]/50"
        style={{ clipPath: "polygon(69.1% 0, 69.35% 0, 37.35% 100%, 37.1% 100%)" }}
      />
      <div className="p3r-glass relative w-full max-w-lg rounded-[2px] border-2 border-[#FFFFFF]/85 bg-[#040812]/90 p-6 shadow-[8px_8px_0_#C4001A]">
        <span aria-hidden className="pointer-events-none absolute -top-1 -left-1 h-2 w-2 bg-[#FFFFFF]" />
        <span aria-hidden className="pointer-events-none absolute -bottom-1 -right-1 h-2 w-2 bg-[#3CE2FF]" />
        {account && (
          <div className="-mt-1 mb-4 flex items-center gap-2 border-b border-[#00E5FF]/30 pb-3 text-xs">
            {onOpenProfile ? (
              <button
                type="button"
                onClick={onOpenProfile}
                title="换头像和颜色"
                aria-label="换头像和颜色"
                className="flex min-w-0 items-center gap-2 rounded-[2px] border border-transparent py-0.5 pr-1.5 hover:border-[#00E5FF]/40 hover:bg-[#0b1a36]"
              >
                <AvatarDot name={account.name} avatar={account.avatar} color={account.color} />
                <span className="min-w-0 truncate font-bold text-[#F8FAFC]">{account.name}</span>
              </button>
            ) : (
              <>
                <AvatarDot name={account.name} />
                <span className="min-w-0 truncate font-bold text-[#F8FAFC]">{account.name}</span>
              </>
            )}
            {account.isAdmin && (
              <span className="inline-flex items-center gap-0.5 rounded-[2px] border border-[#00E5FF]/50 bg-[#00E5FF]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#00E5FF]">
                <ShieldCheck className="h-3 w-3" />
                管理员
              </span>
            )}
            {account.isShared && (
              <span className="shrink-0 rounded-[2px] border border-[#1E62D0]/60 bg-[#1E62D0]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#7FA1C3]">
                公共账号
              </span>
            )}
            <div className="ml-auto flex items-center gap-1">
              {onOpenSeason && (
                <button type="button" onClick={onOpenSeason} title="赛季排行榜"
                  className="inline-flex items-center gap-1 rounded-[2px] border border-transparent px-2 py-1.5 font-semibold text-[#00E5FF] hover:border-[#00E5FF]/50 hover:bg-[#0b1a36]">
                  <Trophy className="h-3.5 w-3.5" />
                  赛季
                </button>
              )}
              {account.isAdmin && onOpenAdmin && (
                <button type="button" onClick={onOpenAdmin} title="成员管理：邀请朋友、停用账号、重设密码"
                  className="inline-flex items-center gap-1 rounded-[2px] border border-transparent px-2 py-1.5 font-semibold text-[#F8FAFC] hover:border-[#00E5FF]/50 hover:bg-[#0b1a36]">
                  <Users className="h-3.5 w-3.5" />
                  成员
                </button>
              )}
              {onChangePassword && (
                <button type="button" onClick={onChangePassword} title="修改密码" aria-label="修改密码"
                  className="rounded-[2px] border border-transparent p-1.5 text-[#7FA1C3] hover:border-[#00E5FF]/50 hover:bg-[#0b1a36] hover:text-[#00E5FF]">
                  <KeyRound className="h-4 w-4" />
                </button>
              )}
              {onLogout && (
                <button type="button" onClick={onLogout} title="退出登录" aria-label="退出登录"
                  className="rounded-[2px] border border-transparent p-1.5 text-[#7FA1C3] hover:border-[#FF2A54]/60 hover:bg-[#0b1a36] hover:text-[#FF2A54]">
                  <LogOut className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        )}
        <div className="mb-6 text-center relative">
          <div className="p3r-skew mx-auto mb-2.5 inline-flex h-12 w-12 items-center justify-center border-2 border-[#FFFFFF] bg-[#015FCC] text-[#FFFFFF] shadow-[4px_4px_0_#C4001A] text-2xl font-bold">
            <span className="p3r-unskew">♠</span>
          </div>
          <h1 className="p3r-display text-2xl font-black tracking-tight text-[#FFFFFF]">
            第二届Clown Major
          </h1>
          <p className="mt-1 text-xs font-semibold text-[#3CE2FF]">
            仅限受邀好友 · 断线自动重连
          </p>
        </div>

        {certExpiresAt != null && <CertNotice expiresAt={certExpiresAt} />}

        <div className="mb-5 grid grid-cols-3 gap-1.5 border border-[#015FCC]/75 bg-[#040812]/90 p-1">
          <button
            type="button"
            onClick={() => {
              setTab("list");
              setLocalError(undefined);
            }}
            className={`p3r-skew p3r-wipe flex items-center justify-center border py-1.5 text-xs sm:text-sm font-black transition ${
              tab === "list"
                ? "border-[#FFFFFF] bg-[#FFFFFF] text-[#000000] shadow-[3px_3px_0_#C4001A]"
                : "border-transparent text-[#3CE2FF] hover:text-[#FFFFFF]"
            }`}
          >
            <span className="p3r-unskew flex items-center gap-1.5">
              <ListFilter className="h-4 w-4" />
              房间列表
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("create");
              setLocalError(undefined);
            }}
            className={`p3r-skew p3r-wipe flex items-center justify-center border py-1.5 text-xs sm:text-sm font-black transition ${
              tab === "create"
                ? "border-[#FFFFFF] bg-[#FFFFFF] text-[#000000] shadow-[3px_3px_0_#C4001A]"
                : "border-transparent text-[#3CE2FF] hover:text-[#FFFFFF]"
            }`}
          >
            <span className="p3r-unskew flex items-center gap-1.5">
              <PlusCircle className="h-4 w-4" />
              创建房间
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("join");
              setLocalError(undefined);
            }}
            className={`p3r-skew p3r-wipe flex items-center justify-center border py-1.5 text-xs sm:text-sm font-black transition ${
              tab === "join"
                ? "border-[#FFFFFF] bg-[#FFFFFF] text-[#000000] shadow-[3px_3px_0_#C4001A]"
                : "border-transparent text-[#3CE2FF] hover:text-[#FFFFFF]"
            }`}
          >
            <span className="p3r-unskew flex items-center gap-1.5">
              <LogIn className="h-4 w-4" />
              输码加入
            </span>
          </button>
        </div>

        {shownError && (
          <div className="mb-4 border border-[#FF2A54] bg-[#2a0714]/85 px-3.5 py-2.5 text-xs text-[#ffe4ea]">
            {shownError}
          </div>
        )}

        {onResume && (
          <button
            type="button"
            onClick={onResume}
            className="p3r-skew p3r-wipe mb-4 w-full border border-[#00E5FF] bg-[#00E5FF]/15 py-2.5 text-sm font-bold text-[#00E5FF] hover:bg-[#00E5FF]/25"
          >
            <span className="p3r-unskew inline-block">在此页面继续游戏</span>
          </button>
        )}

        {picksNickname && tab === "list" && (
          <div className="mb-4">
            <label className="block space-y-1">
              <span className="text-xs font-bold text-[#7FA1C3]">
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
                className="w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#040812]/85 px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder:text-[#7FA1C3]/60 focus:border-[#00E5FF] focus:outline-none"
              />
            </label>
          </div>
        )}

        {tab === "list" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-[#7FA1C3]">
              <span className="p3r-num">当前开放房间（{rooms.length}）</span>
              {onRefreshRooms && (
                <button
                  type="button"
                  onClick={onRefreshRooms}
                  className="inline-flex items-center gap-1 rounded-[2px] border border-transparent px-2 py-1 text-[#7FA1C3] hover:border-[#00E5FF]/40 hover:bg-[#0b1a36] hover:text-[#00E5FF]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${roomsLoading ? "animate-spin" : ""}`} />
                  刷新
                </button>
              )}
            </div>

            {rooms.length === 0 ? (
              <div className="border border-[#1E62D0]/45 bg-[#040812]/65 py-8 text-center text-xs text-[#7FA1C3]">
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
                      ? "border-[#00E5FF]/50 bg-[#00E5FF]/15 text-[#00E5FF]"
                      : room.phase === "paused"
                        ? "border-[#FF2A54]/50 bg-[#FF2A54]/15 text-[#FF2A54]"
                        : "border-[#1E62D0]/50 bg-[#0b1a36] text-[#7FA1C3]";

                  return (
                    <div
                      key={room.roomCode}
                      className={`border p-3.5 transition ${
                        room.isDefault
                          ? "border-[#00E5FF]/60 bg-[#0b1a36]/85 shadow-[3px_3px_0_#1E62D0]"
                          : "border-[#1E62D0]/45 bg-[#040812]/70"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {room.isDefault ? (
                              <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#00E5FF]/50 bg-[#00E5FF]/15 px-2 py-0.5 text-xs font-bold text-[#00E5FF]">
                                <Home className="h-3.5 w-3.5" />
                                默认主桌
                              </span>
                            ) : (
                              <span className="p3r-num text-sm font-bold tracking-wider text-[#F8FAFC]">
                                {room.roomCode}
                              </span>
                            )}
                            {room.isDefault && (
                              <span className="p3r-num text-[11px] text-[#7FA1C3]">
                                {room.roomCode}
                              </span>
                            )}
                            {room.hasPassword && (
                              <span
                                title="需要密码"
                                className="inline-flex items-center gap-0.5 rounded-[2px] border border-[#FF2A54]/50 bg-[#FF2A54]/15 px-1.5 py-0.5 text-[10px] text-[#FF2A54]"
                              >
                                <Lock className="h-3 w-3" />
                                密码
                              </span>
                            )}
                            <span
                              className={`p3r-num rounded-[2px] border px-1.5 py-0.5 text-[10px] font-semibold ${statusClass}`}
                            >
                              {statusLabel}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#7FA1C3]">
                            <span>
                              人数{" "}
                              <strong className="p3r-num text-[#F8FAFC]">
                                {room.playerCount}/{room.maxPlayers}
                              </strong>
                              {room.botCount > 0 && (
                                <span className="p3r-num ml-1 inline-flex items-center gap-0.5 text-[11px] text-[#00E5FF]">
                                  (<Bot className="h-3 w-3" />
                                  {room.botCount} Bot)
                                </span>
                              )}
                            </span>
                            <span className="p3r-num">
                              盲注 {room.smallBlind}/{room.bigBlind}
                            </span>
                            <span className="p3r-num">筹码 {room.startingChips}</span>
                          </div>

                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {room.playerNames.length === 0 ? (
                              <span className="text-[11px] text-[#7FA1C3]">
                                暂无玩家在座 · 首位入座自动成为房主
                              </span>
                            ) : (
                              room.playerNames.map((name, idx) => (
                                <span
                                  key={`${name}-${idx}`}
                                  className={`rounded-[2px] border px-2 py-0.5 text-[11px] ${
                                    mine && name === account?.name
                                      ? "border-[#00E5FF] bg-[#00E5FF] font-bold text-[#040812]"
                                      : "border-[#1E62D0]/45 bg-[#0b1a36] text-[#F8FAFC]"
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
                          className={`p3r-skew p3r-wipe shrink-0 inline-flex items-center border px-3.5 py-1.5 text-xs font-black shadow-[3px_3px_0_#C4001A] disabled:cursor-not-allowed disabled:border-[#1E62D0]/30 disabled:bg-[#0b1a36] disabled:text-[#7FA1C3]/60 disabled:shadow-none ${
                            mine
                              ? "border-[#FFFFFF] bg-[#015FCC] text-[#FFFFFF]"
                              : "border-[#FFFFFF] bg-[#FFFFFF] text-[#000000]"
                          }`}
                        >
                          <span className="p3r-unskew inline-flex items-center gap-1">
                            <LogIn className="h-3.5 w-3.5" />
                            {mine ? "回到座位" : full ? "已满" : "入座"}
                          </span>
                        </button>
                      </div>

                      {promptRoomCode === room.roomCode && room.hasPassword && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleJoinFromList(room, roomPassword);
                          }}
                          className="mt-3 flex items-center gap-2 border-t border-[#1E62D0]/40 pt-2.5"
                        >
                          <input
                            type="password"
                            autoFocus
                            required
                            placeholder="输入房间密码"
                            value={roomPassword}
                            onChange={(e) => setRoomPassword(e.target.value)}
                            className="flex-1 rounded-[2px] border border-[#1E62D0]/65 bg-[#040812]/90 px-3 py-1.5 text-xs text-[#F8FAFC] placeholder:text-[#7FA1C3]/60 focus:border-[#00E5FF] focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={connecting}
                            className="p3r-skew p3r-wipe border border-[#00E5FF] bg-[#00E5FF] px-3 py-1.5 text-xs font-black text-[#040812] shadow-[2px_2px_0_#1E62D0] disabled:opacity-50"
                          >
                            <span className="p3r-unskew inline-block">确认</span>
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
              <span className="text-xs font-bold text-[#7FA1C3]">{account?.isShared ? "你的昵称" : "玩家昵称"}</span>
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
                className="w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#040812]/85 px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder:text-[#7FA1C3]/60 focus:border-[#00E5FF] focus:outline-none"
              />
              {account?.isShared && (
                <span className="block text-[11px] leading-relaxed text-[#7FA1C3]">
                  用公共账号进来的，牌桌上显示这个昵称（带“游客”标记）；不能和已注册的账号重名。
                </span>
              )}
            </label>
          )}

          {tab === "join" && (
            <label className="block space-y-1">
              <span className="text-xs font-bold text-[#7FA1C3]">房间号</span>
              <input
                type="text"
                required
                maxLength={8}
                placeholder="输入 6 位房间号（如：A7K9M2）"
                value={roomCode}
                onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                className="p3r-num w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#040812]/85 px-3.5 py-2.5 text-sm uppercase tracking-widest text-[#F8FAFC] placeholder:normal-case placeholder:tracking-normal placeholder:text-[#7FA1C3]/60 focus:border-[#00E5FF] focus:outline-none"
              />
            </label>
          )}

          <label className="block space-y-1">
            <span className="flex items-center gap-1 text-xs font-bold text-[#7FA1C3]">
              <Lock className="h-3.5 w-3.5 text-[#00E5FF]" />
              房间密码（可选）
            </span>
            <input
              type="password"
              placeholder={
                tab === "create" ? "留空则为无密码房间" : "若房间设了密码请填写"
              }
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#040812]/85 px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder:text-[#7FA1C3]/60 focus:border-[#00E5FF] focus:outline-none"
            />
          </label>

          {tab === "create" && (
            <div className="space-y-3 border border-[#1E62D0]/55 bg-[#040812]/70 p-3.5 text-xs">
              <div className="p3r-display flex items-center gap-1.5 font-bold text-[#00E5FF]">
                <Sparkles className="h-3.5 w-3.5" />
                房间规则设置（2–9 人）
              </div>
              <div className="space-y-1">
                <span className="text-[#7FA1C3]">人数上限 (2–9 人)</span>
                <div className="grid grid-cols-8 gap-1">
                  {[2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setMaxPlayers(n)}
                      className={`p3r-num rounded-[2px] border py-1.5 font-bold transition ${
                        maxPlayers === n
                          ? "border-[#00E5FF] bg-[#00E5FF] text-[#040812] shadow-[2px_2px_0_#1E62D0]"
                          : "border-[#1E62D0]/55 bg-[#0b1a36] text-[#F8FAFC] hover:border-[#00E5FF]"
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-[#7FA1C3]">初始筹码</span>
                  <input
                    type="number"
                    min={100}
                    step={100}
                    value={startingChips}
                    onChange={(e) => setStartingChips(Number(e.target.value))}
                    className="p3r-num w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#0b1a36] px-2.5 py-1.5 text-[#F8FAFC] focus:border-[#00E5FF] focus:outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[#7FA1C3]">操作限时(秒)</span>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={actionTimeoutSec}
                    onChange={(e) => setActionTimeoutSec(Number(e.target.value))}
                    className="p3r-num w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#0b1a36] px-2.5 py-1.5 text-[#F8FAFC] focus:border-[#00E5FF] focus:outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[#7FA1C3]">小盲 (SB)</span>
                  <input
                    type="number"
                    min={1}
                    value={smallBlind}
                    onChange={(e) => {
                      const sb = Math.max(1, Number(e.target.value));
                      setSmallBlind(sb);
                      if (bigBlind < sb * 2) setBigBlind(sb * 2);
                    }}
                    className="p3r-num w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#0b1a36] px-2.5 py-1.5 text-[#F8FAFC] focus:border-[#00E5FF] focus:outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[#7FA1C3]">大盲 (BB)</span>
                  <input
                    type="number"
                    min={2}
                    value={bigBlind}
                    onChange={(e) => setBigBlind(Number(e.target.value))}
                    className="p3r-num w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#0b1a36] px-2.5 py-1.5 text-[#F8FAFC] focus:border-[#00E5FF] focus:outline-none"
                  />
                </label>
                <label className="space-y-1 col-span-2">
                  <span className="text-[#7FA1C3]">升盲间隔(手数，勾选开启升盲后生效)</span>
                  <input
                    type="number"
                    min={2}
                    max={100}
                    disabled={!enableBlindEscalation}
                    value={blindEscalationHands}
                    onChange={(e) =>
                      setBlindEscalationHands(Number(e.target.value))
                    }
                    className="p3r-num w-full rounded-[2px] border border-[#1E62D0]/65 bg-[#0b1a36] px-2.5 py-1.5 text-[#F8FAFC] focus:border-[#00E5FF] focus:outline-none disabled:opacity-40"
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-4 pt-1">
                <label className="flex items-center gap-1.5 text-[#F8FAFC] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableBlindEscalation}
                    onChange={(e) => setEnableBlindEscalation(e.target.checked)}
                    className="accent-[#00E5FF]"
                  />
                  开启升盲
                </label>
                <label className="flex items-center gap-1.5 text-[#F8FAFC] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowRebuy}
                    onChange={(e) => setAllowRebuy(e.target.checked)}
                    className="accent-[#00E5FF]"
                  />
                  允许中途补码
                </label>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={connecting}
            style={{ "--wipe-color": "#FFFFFF", "--wipe-text": "#000000" } as React.CSSProperties}
            className="p3r-skew p3r-wipe w-full border border-[#3CE2FF] bg-[#3CE2FF] py-3 text-sm font-black text-[#000000] shadow-[5px_5px_0_#C4001A] disabled:opacity-50"
          >
            <span className="p3r-unskew inline-block">
              {connecting
                ? "连接中..."
                : tab === "create"
                  ? "创建并入座"
                  : "加入房间"}
            </span>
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
    <div role="status" className="mb-4 border border-[#00E5FF]/50 bg-[#00E5FF]/10 px-3.5 py-2.5 text-xs leading-relaxed text-[#F8FAFC]">
      本站证书 {date} 到期（还有 {Math.max(days, 0)} 天），管理员会在这之前换新证书。换了以后，在每台设备上打开
      <span className="mx-1 font-mono text-[#00E5FF] select-all">{shareableUrl("/")}</span>
      按提示重新安装一次（约 1 分钟），旧的可以删掉。
    </div>
  );
}
