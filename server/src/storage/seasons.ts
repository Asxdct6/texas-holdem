import { promises as fs, readFileSync, renameSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import type { SeasonPlayerView, SeasonView } from "@holdem/shared";
import type { SeasonHandResult, SeasonMatchResult } from "../engine/PokerTable.js";

interface SeasonPlayerRecord {
  name: string;
  matches: number;
  titles: number;
  net: number;
  hands: number;
  handsWon: number;
  bestMatch?: number;
  lastPlayedAt: number;
}

interface SeasonRecord {
  id: number;
  name: string;
  startedAt: number;
  endedAt?: number;
  /** By account id. */
  players: Record<string, SeasonPlayerRecord>;
}

interface SeasonFile {
  v: 1;
  current: SeasonRecord;
  past: SeasonRecord[];
}

const MAX_NAME = 20;

/**
 * The season leaderboard (personal accounts only), in `seasons.json` in the data directory. A
 * season runs until an admin starts the next one; earlier seasons are kept, newest first.
 * Chips are counted as each hand ends, matches and titles when a match is settled.
 */
export class SeasonStore {
  readonly file: string;
  private data: SeasonFile;
  private writing: Promise<void> = Promise.resolve();

  constructor(
    dataDir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.file = path.join(dataDir, "seasons.json");
    this.data = this.load();
  }

  private load(): SeasonFile {
    let raw: string;
    try {
      raw = readFileSync(this.file, "utf8");
    } catch {
      return { v: 1, current: newSeason(1, undefined, this.now()), past: [] };
    }
    try {
      const parsed = JSON.parse(raw) as SeasonFile;
      if (parsed?.v !== 1 || !parsed.current || typeof parsed.current.players !== "object") {
        throw new Error("unknown format");
      }
      return { v: 1, current: parsed.current, past: Array.isArray(parsed.past) ? parsed.past : [] };
    } catch (err) {
      // Keep the unreadable file for a person to look at; start a fresh season meanwhile.
      const aside = `${this.file}.bad-${Date.now()}`;
      console.error(`[Seasons] Cannot read ${this.file} (${String(err)}); moved to ${aside}`);
      try {
        renameSync(this.file, aside);
      } catch {
        /* ignore */
      }
      return { v: 1, current: newSeason(1, undefined, this.now()), past: [] };
    }
  }

  recordHand(results: SeasonHandResult[] | undefined): void {
    if (!results?.length) return;
    const at = this.now();
    for (const r of results) {
      const p = this.player(r.userId, r.name, at);
      p.hands += 1;
      if (r.won) p.handsWon += 1;
      p.net += r.delta;
    }
    this.persist();
  }

  recordMatch(results: SeasonMatchResult[]): void {
    if (results.length === 0) return;
    const at = this.now();
    for (const r of results) {
      const p = this.player(r.userId, r.name, at);
      if (r.newMatch) p.matches += 1;
      if (r.newTitle) p.titles += 1;
      p.bestMatch = p.bestMatch === undefined ? r.matchNet : Math.max(p.bestMatch, r.matchNet);
    }
    this.persist();
  }

  /** Closes the current season and opens the next (an admin's call). */
  startNewSeason(rawName: unknown): SeasonView {
    const at = this.now();
    const ended = { ...this.data.current, endedAt: at };
    const name = typeof rawName === "string" ? rawName.trim().slice(0, MAX_NAME) : "";
    this.data = {
      v: 1,
      current: newSeason(ended.id + 1, name || undefined, at),
      past: [ended, ...this.data.past],
    };
    this.persist();
    return toView(this.data.current);
  }

  /** Every season, players ranked; `decorate` adds what the accounts look like (avatar, colour). */
  overview(decorate?: (userId: string) => Pick<SeasonPlayerView, "avatar" | "color">): {
    current: SeasonView;
    past: SeasonView[];
  } {
    return {
      current: toView(this.data.current, decorate),
      past: this.data.past.map((s) => toView(s, decorate)),
    };
  }

  flush(): Promise<void> {
    return this.writing.catch(() => undefined);
  }

  private player(userId: string, name: string, at: number): SeasonPlayerRecord {
    const players = this.data.current.players;
    const p = (players[userId] ??= {
      name,
      matches: 0,
      titles: 0,
      net: 0,
      hands: 0,
      handsWon: 0,
      lastPlayedAt: at,
    });
    p.name = name;
    p.lastPlayedAt = at;
    return p;
  }

  private persist(): void {
    const body = JSON.stringify(this.data);
    this.writing = this.writing
      .catch(() => undefined)
      .then(async () => {
        await fs.mkdir(path.dirname(this.file), { recursive: true });
        const tmp = `${this.file}.${randomBytes(4).toString("hex")}.tmp`;
        await fs.writeFile(tmp, body, "utf8");
        await fs.rename(tmp, this.file);
      })
      .catch((err) => console.error("[Seasons] Failed saving:", err));
  }
}

function newSeason(id: number, name: string | undefined, at: number): SeasonRecord {
  return { id, name: name ?? `第 ${id} 赛季`, startedAt: at, players: {} };
}

function toView(
  s: SeasonRecord,
  decorate?: (userId: string) => Pick<SeasonPlayerView, "avatar" | "color">,
): SeasonView {
  const players: SeasonPlayerView[] = Object.entries(s.players).map(([userId, p]) => ({
    userId,
    name: p.name,
    ...decorate?.(userId),
    matches: p.matches,
    titles: p.titles,
    net: p.net,
    hands: p.hands,
    handsWon: p.handsWon,
    bestMatch: p.bestMatch ?? 0,
    lastPlayedAt: p.lastPlayedAt,
  }));
  players.sort((a, b) => b.net - a.net || b.titles - a.titles || b.matches - a.matches || b.hands - a.hands);
  return { id: s.id, name: s.name, startedAt: s.startedAt, endedAt: s.endedAt, players };
}
