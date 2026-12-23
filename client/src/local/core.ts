// ブラウザの中で動く「サーバー役」の中心部分。
// 画面からの依頼（getState / searchCards / createDeck など）を、
// サーバー用に書かれた同じ処理（server/src/actions.ts）でそのまま実行する。
// データベースは sql.js（ブラウザ内SQLite）。テストからも使えるよう、
// ブラウザ専用の部品（wasmの場所・IndexedDB）は外から受け取る。

import { drizzle } from "drizzle-orm/sql-js";
import type { Database, SqlJsStatic } from "sql.js";
import * as schema from "../../../server/src/schema";
import { Actions } from "../../../server/src/actions";
import type {
  ActionDef,
  BlobStore,
  Ctx,
  LocalDb,
  RefreshStatus,
} from "../../../server/src/sdk";

/** 順番に実行する（同時に走らせると読み書きが入れ違うため）操作。 */
const SERIAL_ACTIONS = new Set([
  "createDeck",
  "updateDeckContents",
  "updateDeckNote",
  "setDeckKeyCard",
  "updateDeck",
  "duplicateDeck",
  "deleteDeck",
  "restoreDeckBackup",
  "importDeck",
  "importDeckCode",
  "publishDeckCode",
  "syncCards",
]);

function makeDb(sqlDb: Database): LocalDb<typeof schema> {
  const db = drizzle(sqlDb, { schema }) as unknown as LocalDb<typeof schema>;
  db.batch = async (items) => {
    sqlDb.run("BEGIN");
    try {
      const out: unknown[] = [];
      for (const item of items) out.push(await item);
      sqlDb.run("COMMIT");
      return out;
    } catch (error) {
      sqlDb.run("ROLLBACK");
      throw error;
    }
  };
  return db;
}

export interface LocalRuntime {
  call(name: string, args: unknown): Promise<unknown>;
  /** ほかの保存と入れ違わないよう、ひとまとまりの読み書きを続けて行う。 */
  exclusive<T>(work: (run: (name: string, args: unknown) => Promise<unknown>) => Promise<T>): Promise<T>;
  /** テスト用: 同じ接続でデータベースへ直接アクセスする。 */
  db: LocalDb<typeof schema>;
}

export function createLocalRuntime(opts: {
  SQL: SqlJsStatic;
  catalogBytes: Uint8Array;
  blobs: BlobStore;
  invalidate: () => void;
}): LocalRuntime {
  const sqlDb = new opts.SQL.Database(opts.catalogBytes);
  // 前の版で作られたカードデータには、端末間でそろえるための欄がないので足す。
  const columns = (sqlDb.exec("PRAGMA table_info(decks)")[0]?.values ?? []).map((row) => row[1]);
  for (const name of ["sync_id", "sync_base"]) {
    if (columns.length > 0 && !columns.includes(name)) {
      sqlDb.run(`ALTER TABLE decks ADD COLUMN ${name} TEXT NOT NULL DEFAULT ''`);
    }
  }
  const db = makeDb(sqlDb);
  const refresh = new Map<string, RefreshStatus>();
  const ctx: Ctx = {
    db: <S extends Record<string, unknown>>() => db as unknown as LocalDb<S>,
    blobs: opts.blobs,
    invalidateQueries: opts.invalidate,
    refresh,
  };
  const actions = Actions as unknown as Record<string, ActionDef<any, any>>;
  let serial: Promise<unknown> = Promise.resolve();

  const run = async (name: string, args: unknown) => {
    const action = actions[name];
    if (!action) throw new Error(`未対応の操作です: ${name}`);
    const parsed = action.request.parse(args ?? {});
    const result = await action.handler(ctx, parsed);
    // サーバー通信と同じく、純粋なデータだけを返す。
    return JSON.parse(JSON.stringify(result ?? null));
  };

  return {
    db,
    exclusive(work) {
      const next = serial.then(() => work(run));
      serial = next.catch(() => undefined);
      return next;
    },
    call(name, args) {
      if (!SERIAL_ACTIONS.has(name)) return run(name, args);
      const next = serial.then(() => run(name, args));
      serial = next.catch(() => undefined);
      return next;
    },
  };
}
