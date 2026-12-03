import {
  promises as fs,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type { TableSnapshot } from "../engine/PokerTable.js";

/** One room as saved to disk: the table plus what the room manager keeps around it. */
export interface RoomSnapshot {
  table: TableSnapshot;
  password?: string;
  /** sessionToken -> playerId, so players reclaim their seats after a restart. */
  sessions: Array<[string, string]>;
  lastActivityAt: number;
}

interface RoomsFile {
  v: 1;
  savedAt: number;
  rooms: RoomSnapshot[];
}

/**
 * Open rooms, saved to `rooms.json` in the data directory so they survive a server restart (every
 * deploy recreates the container). Holds hole cards, the deck, passwords and session tokens: the
 * file is written owner-only, next to the ledger.
 */
export class RoomStore {
  private readonly file: string;
  private writing: Promise<void> = Promise.resolve();

  constructor(dataDir?: string) {
    const dir = path.resolve(
      dataDir ?? process.env.DATA_DIR ?? path.join(process.cwd(), "data"),
    );
    this.file = path.join(dir, "rooms.json");
  }

  /** Rooms saved by the previous run, or null. A file that can't be read is set aside. */
  public load(): { savedAt: number; rooms: RoomSnapshot[] } | null {
    let raw: string;
    try {
      raw = readFileSync(this.file, "utf8");
    } catch {
      return null; // first start
    }
    try {
      const parsed = JSON.parse(raw) as RoomsFile;
      if (parsed?.v !== 1 || !Array.isArray(parsed.rooms)) throw new Error("unknown format");
      return { savedAt: Number(parsed.savedAt) || 0, rooms: parsed.rooms };
    } catch (err) {
      const aside = `${this.file}.bad-${Date.now()}`;
      console.error(`[RoomStore] Cannot read ${this.file} (${String(err)}); moved to ${aside}`);
      try {
        renameSync(this.file, aside);
      } catch {
        /* ignore */
      }
      return null;
    }
  }

  /** Saves in the background; writes never overlap and the last one wins. */
  public save(rooms: RoomSnapshot[]): Promise<void> {
    const body = this.serialize(rooms);
    this.writing = this.writing
      .catch(() => undefined)
      .then(async () => {
        await fs.mkdir(path.dirname(this.file), { recursive: true });
        const tmp = `${this.file}.tmp`;
        await fs.writeFile(tmp, body, { encoding: "utf8", mode: 0o600 });
        await fs.rename(tmp, this.file);
      })
      .catch((err) => {
        console.error("[RoomStore] Failed saving rooms:", err);
      });
    return this.writing;
  }

  /** Resolves once background writes are done (so a final save is not overwritten). */
  public idle(): Promise<void> {
    return this.writing.catch(() => undefined);
  }

  /** Saves right now (shutdown). Call after `idle()`. */
  public saveSync(rooms: RoomSnapshot[]): void {
    const body = this.serialize(rooms);
    mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp-sync`;
    writeFileSync(tmp, body, { encoding: "utf8", mode: 0o600 });
    renameSync(tmp, this.file);
  }

  private serialize(rooms: RoomSnapshot[]): string {
    const file: RoomsFile = { v: 1, savedAt: Date.now(), rooms };
    return JSON.stringify(file);
  }
}
