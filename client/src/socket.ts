import { io, type Socket } from "socket.io-client";

const STORAGE_KEY = "holdem_session_v1";

export interface SavedSession {
  roomCode: string;
  sessionToken: string;
  nickname: string;
}

export function loadSavedSession(): SavedSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedSession;
    if (parsed?.roomCode && parsed?.sessionToken) return parsed;
  } catch {
    // ignore
  }
  return null;
}

export function saveSession(session: SavedSession): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    // ignore
  }
}

export function clearSession(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

const PENDING_LEAVE_KEY = "holdem_pending_leave_v1";

/**
 * A 离开 that could not get through (offline, or no answer in time). Kept until the server has
 * answered it, so a seat is not left behind at the table when the network drops at that moment.
 */
export function loadPendingLeave(): { roomCode: string; sessionToken: string } | null {
  try {
    const raw = localStorage.getItem(PENDING_LEAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { roomCode?: string; sessionToken?: string };
    if (parsed?.roomCode && parsed?.sessionToken) {
      return { roomCode: parsed.roomCode, sessionToken: parsed.sessionToken };
    }
  } catch {
    // ignore
  }
  return null;
}

export function savePendingLeave(leave: { roomCode: string; sessionToken: string }): void {
  try {
    localStorage.setItem(PENDING_LEAVE_KEY, JSON.stringify(leave));
  } catch {
    // ignore
  }
}

export function clearPendingLeave(): void {
  try {
    localStorage.removeItem(PENDING_LEAVE_KEY);
  } catch {
    // ignore
  }
}

// Connected by the app once it knows who is playing (signed in, or accounts are off).
export const socket: Socket = io({
  autoConnect: false,
  transports: ["websocket", "polling"],
  // Fall back to HTTP long-polling if WebSockets are blocked on the player's network
  // (without this, socket.io-client v4.8 only ever tries the first transport).
  tryAllTransports: true,
  timeout: 20000,
  reconnection: true,
  reconnectionAttempts: Infinity,
  // Reconnect quickly: a player on the clock can't afford a long back-off.
  reconnectionDelay: 500,
  reconnectionDelayMax: 2500,
  randomizationFactor: 0.3,
});
