import { promises as fs } from "node:fs";
import path from "node:path";
import type { HandDemo, HandDemoSummary } from "@holdem/shared";

export const MAX_SERVER_DEMOS = 100;

export class RoomDemoStore {
  private readonly file: string;
  private demos: HandDemo[] = [];
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(dataDir: string) {
    this.file = path.join(path.resolve(dataDir), "demos.json");
  }

  public async init(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    try {
      const raw = await fs.readFile(this.file, "utf8");
      const parsed = JSON.parse(raw) as HandDemo[];
      if (Array.isArray(parsed)) {
        this.demos = parsed
          .filter((d) => d && d.version === 1 && Array.isArray(d.frames))
          .slice(-MAX_SERVER_DEMOS);
      }
    } catch {
      this.demos = [];
    }
  }

  public addDemo(demo: HandDemo): void {
    this.demos.push(demo);
    if (this.demos.length > MAX_SERVER_DEMOS) {
      this.demos = this.demos.slice(-MAX_SERVER_DEMOS);
    }
    this.scheduleFlush();
  }

  public listSummaries(): HandDemoSummary[] {
    return [...this.demos].reverse().map((d) => ({
      id: d.id,
      roomCode: d.roomCode,
      handNumber: d.handNumber,
      timestamp: d.timestamp,
      maxPlayers: d.maxPlayers,
      smallBlind: d.smallBlind,
      bigBlind: d.bigBlind,
      summary: d.summary,
      totalPot: d.totalPot,
      playerCount: d.frames[0]?.players.length ?? 0,
      frameCount: d.frames.length,
    }));
  }

  public getDemo(id: string): HandDemo | undefined {
    return this.demos.find((d) => d.id === id);
  }

  public async flushAll(): Promise<void> {
    await this.writeQueue;
  }

  private scheduleFlush(): void {
    const snapshot = JSON.stringify(this.demos);
    this.writeQueue = this.writeQueue
      .catch(() => undefined)
      .then(async () => {
        await fs.mkdir(path.dirname(this.file), { recursive: true });
        const tmp = `${this.file}.tmp`;
        await fs.writeFile(tmp, snapshot, "utf8");
        await fs.rename(tmp, this.file);
      })
      .catch((err) => {
        console.error("[Demos] Failed writing demos.json:", err);
      });
  }
}
