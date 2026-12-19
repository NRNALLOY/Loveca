// Muse専用部品（@hatch/space-sdk）の代わりになる、最小限の自前実装。
//
// アクション（サーバー側の処理）の書き方はそのままに、
//  - ブラウザの中（sql.js）
//  - カード一覧の作成スクリプト（bun:sqlite）
// のどちらでも同じコードが動くようにするための土台です。

import { z } from "zod";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";

export { z };

/** drizzle のDB。バッチ処理（まとめて実行）だけ自前で足している。 */
export type LocalDb<S extends Record<string, unknown> = Record<string, unknown>> =
  BaseSQLiteDatabase<"sync", unknown, S> & {
    batch(items: readonly unknown[]): Promise<unknown[]>;
  };

export interface BlobHead {
  size: number;
  contentType: string;
  updatedAtMs: number;
}

export interface BlobListItem {
  key: string;
  size: number;
  updatedAtMs: number;
}

/** 小さなファイル置き場（デッキのバックアップなど）。 */
export interface BlobStore {
  put(
    key: string,
    data: Uint8Array | string,
    opts?: { contentType?: string },
  ): Promise<void>;
  head(key: string): Promise<BlobHead | null>;
  getUrl(key: string): Promise<string>;
  list(prefix: string): Promise<BlobListItem[]>;
  delete(key: string): Promise<void>;
}

export const refreshStatusSchema = z.object({
  state: z.enum(["idle", "ok", "error"]),
  lastSuccessAt: z.number().nullable(),
  lastError: z.string().nullable(),
});
export type RefreshStatus = z.infer<typeof refreshStatusSchema>;

export interface Ctx {
  db<S extends Record<string, unknown>>(): LocalDb<S>;
  blobs: BlobStore;
  executePrivileged(contract: unknown, request: unknown): Promise<any>;
  /** 画面側のデータを取り直させる。 */
  invalidateQueries(): void;
  refresh: Map<string, RefreshStatus>;
}

export interface ActionDef<Req extends z.ZodType, Res extends z.ZodType> {
  description?: string;
  privileged?: unknown[];
  request: Req;
  response: Res;
  handler(ctx: Ctx, args: z.output<Req>): Promise<z.input<Res>> | z.input<Res>;
}

export function defineAction<Req extends z.ZodType, Res extends z.ZodType>(
  def: ActionDef<Req, Res>,
): ActionDef<Req, Res> {
  return def;
}

export type ActionsModule = Record<string, ActionDef<any, any>>;

export function refreshStatus(ctx: Ctx, key: string): RefreshStatus {
  return (
    ctx.refresh.get(key) ?? { state: "idle", lastSuccessAt: null, lastError: null }
  );
}

/** カード一覧の作成スクリプトなど、時間のかかる取得で制限時間を延ばすための設定。 */
export const refreshOptions: { timeoutMs?: number } = {};

/** 取得→保存を行い、結果の状態を記録する。失敗時は保存せず例外を投げる。 */
export async function refreshData<Row>(
  ctx: Ctx,
  key: string,
  opts: {
    label: string;
    timeoutMs: number;
    fetch: (signal: AbortSignal) => Promise<Row[]>;
    save: (rows: Row[]) => Promise<void>;
  },
): Promise<RefreshStatus> {
  try {
    const rows = await opts.fetch(
      AbortSignal.timeout(refreshOptions.timeoutMs ?? opts.timeoutMs),
    );
    await opts.save(rows);
    const ok: RefreshStatus = {
      state: "ok",
      lastSuccessAt: Date.now(),
      lastError: null,
    };
    ctx.refresh.set(key, ok);
    return ok;
  } catch (error) {
    const failed: RefreshStatus = {
      state: "error",
      lastSuccessAt: ctx.refresh.get(key)?.lastSuccessAt ?? null,
      lastError: error instanceof Error ? error.message : String(error),
    };
    ctx.refresh.set(key, failed);
    throw error;
  }
}
