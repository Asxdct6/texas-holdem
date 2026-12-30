import { useRef, useState, type ReactNode } from "react";
import { KeyRound, Lock, LogOut, RefreshCw, Trophy, Users } from "lucide-react";
import type { CreateRoomPayload, JoinRoomPayload, RoomListItem } from "@holdem/shared";
import type { AuthUser } from "../auth";
import { shareableUrl } from "../site";
import { Brand } from "./Brand";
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

const TABS = [
  ["list", "房间列表"],
  ["create", "创建房间"],
  ["join", "输码加入"],
] as const;

/** The narrowest phones have no room for its icon beside a name. */
const ACCOUNT_BUTTON = "btn btn-ghost px-2 text-[13px] font-medium max-[350px]:[&_svg]:hidden";
const PICK = "h-9 px-0 tabular-nums";
/** A group of settings, set apart from the one before it. */
const GROUP = "space-y-3 pt-4";
const NUMBER = "field tabular-nums";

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
      setLocalError("请先输入你的昵称");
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

  // One gold button at a time, for what the player most likely wants: their own seat, else the main
  // room; neither while taking the game over here or typing a room's password comes first.
  const goldRoom =
    onResume || promptRoomCode ? undefined : (rooms.find(ownsSeatIn) ?? rooms.find((r) => r.isDefault))?.roomCode;

  const nicknameField = (
    <TextRow label="你的昵称">
      <input
        ref={nicknameInputRef}
        type="text"
        required={tab !== "list"}
        maxLength={16}
        placeholder={tab === "list" ? "先填昵称，再选房间入座" : "如：老王"}
        value={guestNickname}
        onChange={(e) => {
          setNickname(e.target.value);
          if (localError) setLocalError(undefined);
        }}
        className="field"
      />
    </TextRow>
  );

  return (
    // The panel hangs at a fixed height, the one that centres its longest tab: centred itself, it
    // would jump whenever a tab of another length is picked.
    <div className="felt felt-quiet min-h-full p-3 pb-6 sm:px-4 sm:pt-[max(0.75rem,calc(50vh-24rem))]">
      <div className="panel mx-auto max-w-lg text-sm short:max-w-3xl">
        {account && (
          <div className="flex items-center justify-between gap-2 pl-4 pr-1.5 pt-2.5 sm:pl-6 sm:pr-3.5 sm:pt-3">
            <AccountName account={account} onOpenProfile={onOpenProfile} />
            <div className="flex shrink-0 items-center">
              {onOpenSeason && (
                <button type="button" onClick={onOpenSeason} title="赛季排行榜" className={ACCOUNT_BUTTON}>
                  <Trophy className="h-4 w-4" />
                  赛季
                </button>
              )}
              {account.isAdmin && onOpenAdmin && (
                <button
                  type="button"
                  onClick={onOpenAdmin}
                  title="成员管理：邀请朋友、停用账号、重设密码"
                  className={ACCOUNT_BUTTON}
                >
                  <Users className="h-4 w-4" />
                  成员
                </button>
              )}
              {onChangePassword && (
                <button type="button" onClick={onChangePassword} title="修改密码" aria-label="修改密码" className="btn btn-icon p-2.5">
                  <KeyRound className="h-4 w-4" />
                </button>
              )}
              {onLogout && (
                <button type="button" onClick={onLogout} title="退出登录" aria-label="退出登录" className="btn btn-icon p-2.5">
                  <LogOut className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* On a landscape phone the name stands beside the rooms: above them, it would fill the screen. */}
        <div className="p-4 pt-5 sm:p-6 short:grid short:grid-cols-[12rem_minmax(0,1fr)] short:gap-6 short:pt-4">
          <div className="short:sticky short:top-5 short:self-start">
            <Brand note="仅限受邀好友 · 断线自动重连" />
          </div>

          <div className="mt-5 space-y-4 short:mt-0">
            {certExpiresAt != null && <CertNotice expiresAt={certExpiresAt} />}

            <div className="seg grid grid-cols-3">
              {TABS.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={tab === key}
                  onClick={() => {
                    setTab(key);
                    setLocalError(undefined);
                  }}
                  className={`${PICK} text-[15px]`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* In view however far the rooms are scrolled: it may answer a tap on one of the last. */}
            {shownError && (
              <div role="alert" className="note note-loss sticky top-3 z-10 text-pretty shadow-card">
                {shownError}
              </div>
            )}

            {onResume && (
              <button
                type="button"
                onClick={onResume}
                className={`btn h-12 w-full text-base ${tab === "list" ? "btn-gold" : "btn-plain"}`}
              >
                在此页面继续游戏
              </button>
            )}

            {tab === "list" ? (
              <>
                {picksNickname && nicknameField}
                <div>
                  <div className="mb-1 flex min-h-9 items-center text-xs text-muted">
                    {rooms.length > 0 && `当前开放 ${rooms.length} 个房间`}
                    {onRefreshRooms && (
                      <button
                        type="button"
                        onClick={onRefreshRooms}
                        className="btn btn-ghost -mr-2 ml-auto h-9 px-2 py-0 text-xs font-normal"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${roomsLoading ? "animate-spin" : ""}`} />
                        刷新
                      </button>
                    )}
                  </div>

                  {rooms.length === 0 ? (
                    <div className="tile py-10 text-center text-xs text-faint">正在同步房间列表…</div>
                  ) : (
                    <ul className="space-y-3">
                      {rooms.map((room) => {
                        const mine = ownsSeatIn(room);
                        const full = room.playerCount >= room.maxPlayers && !mine;
                        const [dot, status] =
                          room.phase === "playing"
                            ? ["bg-win", `第 ${room.handNumber} 局进行中`]
                            : room.phase === "paused"
                              ? ["bg-warn", "已暂停"]
                              : ["bg-faint", "等待开局"];

                        return (
                          <li key={room.roomCode} className="tile px-4 py-3.5">
                            {/* The button sits beside all three lines, on a phone only beside the first. */}
                            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5">
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                <span className="disp inline-flex items-center gap-2 text-xl leading-6">
                                  {room.isDefault ? "主房间" : room.roomCode}
                                  {room.hasPassword && (
                                    <span role="img" title="需要密码" aria-label="需要密码">
                                      <Lock className="h-4 w-4 text-muted" />
                                    </span>
                                  )}
                                </span>
                                <span className="inline-flex items-center gap-1.5 text-xs tabular-nums text-muted">
                                  <span className={`h-2 w-2 rounded-full ${dot}`} />
                                  {status}
                                </span>
                              </div>

                              <button
                                type="button"
                                disabled={connecting || full}
                                onClick={() => handleJoinFromList(room)}
                                className={`btn md:row-span-3 md:min-w-22 ${
                                  room.roomCode === goldRoom && !full ? "btn-gold" : "btn-plain"
                                }`}
                              >
                                {mine ? "回到座位" : full ? "已满" : "入座"}
                              </button>

                              <div className="col-span-2 flex flex-wrap gap-x-4 gap-y-0.5 text-[13px] tabular-nums text-muted md:col-span-1">
                                <span>
                                  人数{" "}
                                  <Num>
                                    {room.playerCount}/{room.maxPlayers}
                                  </Num>
                                  {room.botCount > 0 && ` (${room.botCount} Bot)`}
                                </span>
                                <span>
                                  盲注{" "}
                                  <Num>
                                    {room.smallBlind}/{room.bigBlind}
                                  </Num>
                                </span>
                                <span>
                                  筹码 <Num>{room.startingChips}</Num>
                                </span>
                              </div>

                              <div className="col-span-2 text-xs leading-relaxed text-faint md:col-span-1">
                                {room.playerNames.length === 0
                                  ? "还没有人，第一个入座的当房主"
                                  : room.playerNames.map((name, idx) => (
                                      <span key={`${name}-${idx}`} className="whitespace-nowrap">
                                        {mine && name === account?.name ? (
                                          <span className="text-ivory">{name}（你）</span>
                                        ) : (
                                          name
                                        )}
                                        {idx < room.playerNames.length - 1 && "、"}
                                      </span>
                                    ))}
                              </div>
                            </div>

                            {promptRoomCode === room.roomCode && room.hasPassword && (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  handleJoinFromList(room, roomPassword);
                                }}
                                className="mt-3 flex gap-2"
                              >
                                <input
                                  type="password"
                                  autoFocus
                                  required
                                  placeholder="输入房间密码"
                                  value={roomPassword}
                                  onChange={(e) => setRoomPassword(e.target.value)}
                                  className="field"
                                />
                                <button type="submit" disabled={connecting} className="btn btn-gold md:min-w-22">
                                  确认
                                </button>
                              </form>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-3">
                {picksNickname && (
                  <div>
                    {nicknameField}
                    {account?.isShared && (
                      <p className="mt-1.5 text-xs leading-relaxed text-faint">
                        别人看到的是这个昵称（带“游客”标记），
                        <span className="inline-block">不能和已注册的账号重名。</span>
                      </p>
                    )}
                  </div>
                )}

                {tab === "join" && (
                  <TextRow label="房间号">
                    <input
                      type="text"
                      required
                      maxLength={8}
                      placeholder="6 位，如 A7K9M2"
                      value={roomCode}
                      onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                      className="field uppercase tabular-nums tracking-widest placeholder:normal-case placeholder:tracking-normal"
                    />
                  </TextRow>
                )}

                <TextRow label="房间密码">
                  <input
                    type="password"
                    placeholder={tab === "create" ? "可选，留空就没有密码" : "没有密码就不用填"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="field"
                  />
                </TextRow>

                {tab === "create" && (
                  <>
                    <div className={GROUP}>
                      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                        最大人数
                        <div role="group" aria-label="最大人数" className="seg grid grid-cols-8 md:w-80">
                          {[2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                            <button
                              key={n}
                              type="button"
                              aria-pressed={maxPlayers === n}
                              onClick={() => setMaxPlayers(n)}
                              className={PICK}
                            >
                              {n}
                            </button>
                          ))}
                        </div>
                      </div>
                      <Setting label="初始筹码">
                        <input
                          type="number"
                          min={100}
                          step={100}
                          value={startingChips}
                          onChange={(e) => setStartingChips(Number(e.target.value))}
                          className={`${NUMBER} w-44 md:w-80`}
                        />
                      </Setting>
                      <Setting label="小盲 / 大盲">
                        <span className="flex w-44 items-center gap-2 md:w-80">
                          <input
                            type="number"
                            aria-label="小盲"
                            min={1}
                            value={smallBlind}
                            onChange={(e) => {
                              const sb = Math.max(1, Number(e.target.value));
                              setSmallBlind(sb);
                              if (bigBlind < sb * 2) setBigBlind(sb * 2);
                            }}
                            className={NUMBER}
                          />
                          /
                          <input
                            type="number"
                            aria-label="大盲"
                            min={2}
                            value={bigBlind}
                            onChange={(e) => setBigBlind(Number(e.target.value))}
                            className={NUMBER}
                          />
                        </span>
                      </Setting>
                      <Setting label="自动升盲">
                        {/* First here, so that a tap on the label switches it; drawn last. */}
                        <input
                          type="checkbox"
                          role="switch"
                          checked={enableBlindEscalation}
                          onChange={(e) => setEnableBlindEscalation(e.target.checked)}
                          className="switch order-last ml-2"
                        />
                        <span className={enableBlindEscalation ? "" : "text-faint"}>每</span>
                        <input
                          type="number"
                          aria-label="每几局升一次盲注"
                          min={2}
                          max={100}
                          disabled={!enableBlindEscalation}
                          value={blindEscalationHands}
                          onChange={(e) => setBlindEscalationHands(Number(e.target.value))}
                          className={`${NUMBER} w-18`}
                        />
                        <span className={enableBlindEscalation ? "" : "text-faint"}>局</span>
                      </Setting>
                    </div>

                    <div className={GROUP}>
                      <Setting label="行动倒计时" hint="最多几秒，填 0 不限时">
                        <input
                          type="number"
                          min={0}
                          max={120}
                          value={actionTimeoutSec}
                          onChange={(e) => setActionTimeoutSec(Number(e.target.value))}
                          className={`${NUMBER} w-20`}
                        />
                      </Setting>
                      <Setting label="允许中途补码">
                        <input
                          type="checkbox"
                          role="switch"
                          checked={allowRebuy}
                          onChange={(e) => setAllowRebuy(e.target.checked)}
                          className="switch"
                        />
                      </Setting>
                    </div>
                  </>
                )}

                <button type="submit" disabled={connecting} className="btn btn-gold mt-3 h-12 w-full text-base">
                  {connecting ? "连接中…" : tab === "create" ? "创建并入座" : "加入房间"}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Who is signed in; a personal account opens its avatar and colour. */
function AccountName({ account, onOpenProfile }: { account: AuthUser; onOpenProfile?: () => void }) {
  const role = account.isAdmin ? "管理员" : account.isShared ? "公共账号" : undefined;
  const name = (
    <>
      <AvatarDot name={account.name} avatar={account.avatar} color={account.color} className="h-9 w-9 text-base" />
      <span className="min-w-0 text-left leading-tight">
        <span className="block truncate font-medium text-ivory">{account.name}</span>
        {role && <span className="block truncate text-[11px] font-normal text-faint">{role}</span>}
      </span>
    </>
  );
  if (!onOpenProfile) return <div className="flex min-w-0 items-center gap-2.5">{name}</div>;
  return (
    <button
      type="button"
      onClick={onOpenProfile}
      title="换头像和颜色"
      aria-label="换头像和颜色"
      className="btn btn-ghost -ml-[7px] min-w-0 gap-2.5 px-1.5 py-0.5"
    >
      {name}
    </button>
  );
}

/** A line to fill in: its label, then the field. */
function TextRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-3">
      <span className="w-16 shrink-0">{label}</span>
      <span className="min-w-0 flex-1 md:max-w-80">{children}</span>
    </label>
  );
}

/** One setting: its name on the left, its control on the right. */
function Setting({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex min-h-9 cursor-pointer items-center justify-between gap-4">
      <span>
        {label}
        {hint && <span className="ml-2 text-xs text-faint">{hint}</span>}
      </span>
      <span className="flex items-center gap-2 text-muted">{children}</span>
    </label>
  );
}

function Num({ children }: { children: ReactNode }) {
  return <span className="font-medium text-ivory">{children}</span>;
}

/** The root certificate lives 2 years: when the new one comes, every device installs it again. */
function CertNotice({ expiresAt }: { expiresAt: number }) {
  const days = Math.floor((expiresAt - Date.now()) / 86_400_000);
  if (days >= 30) return null;
  const date = new Date(expiresAt).toLocaleDateString("zh-CN", { month: "long", day: "numeric" });
  return (
    <div role="status" className="note">
      <span className="font-medium text-warn">
        本站证书 {date} 到期（还有 {Math.max(days, 0)} 天）
      </span>
      ，管理员会在这之前换新证书。换了以后，在每台设备上打开{" "}
      <span className="inline-block max-w-full break-words text-ivory select-all">{shareableUrl("/")}</span>{" "}
      按提示重新安装一次（约 1 分钟），旧的可以删掉。
    </div>
  );
}
