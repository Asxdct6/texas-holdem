import path from "node:path";

/** Where everything the server keeps lives (a mounted volume in production). */
export function resolveDataDir(dataDir?: string): string {
  return path.resolve(dataDir ?? process.env.DATA_DIR ?? path.join(process.cwd(), "data"));
}
