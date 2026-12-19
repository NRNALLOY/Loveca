// カードデータ（catalog.db）を作る・更新するための共通部品。Bun専用。
import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { createHash } from "node:crypto";
import * as schema from "../server/src/schema";
import { createMemoryBlobs } from "../server/src/memory-blobs";
import type { Ctx, LocalDb, RefreshStatus } from "../server/src/sdk";

export function openCatalogDb(path: string) {
  const sqlite = new Database(path, { create: true });
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: new URL("../drizzle", import.meta.url).pathname });
  return { sqlite, db };
}

export function makeCtx(sqlite: Database, db: ReturnType<typeof drizzle>): Ctx {
  const localDb = db as unknown as LocalDb<typeof schema>;
  localDb.batch = async (items) => {
    sqlite.run("BEGIN");
    try {
      const out: unknown[] = [];
      for (const item of items) out.push(await item);
      sqlite.run("COMMIT");
      return out;
    } catch (error) {
      sqlite.run("ROLLBACK");
      throw error;
    }
  };
  return {
    db: <S extends Record<string, unknown>>() => localDb as unknown as LocalDb<S>,
    blobs: createMemoryBlobs(),
    executePrivileged: async () => {
      throw new Error("not available");
    },
    invalidateQueries() {},
    refresh: new Map<string, RefreshStatus>(),
  };
}

/** カード表の中身から指紋（ハッシュ）を作る。中身が同じなら同じ値になる。 */
export function catalogHash(sqlite: Database): string {
  const rows = sqlite.query("SELECT * FROM cards ORDER BY id").all();
  return createHash("sha256").update(JSON.stringify(rows)).digest("hex").slice(0, 16);
}

export function cardCount(sqlite: Database): number {
  const row = sqlite.query("SELECT COUNT(*) AS n FROM cards").get() as { n: number };
  return row.n;
}
