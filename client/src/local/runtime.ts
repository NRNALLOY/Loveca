// ブラウザ専用の起動処理: ブラウザ内SQLite（sql.js）を立ち上げ、
// カードデータ（data/catalog.db）を読み込んで、サーバー役を用意する。

import initSqlJs from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm.wasm";
import { createIndexedDbBlobs } from "./blobs";
import { createLocalRuntime, type LocalRuntime } from "./core";
import { queryClient } from "./queryClient";

let booting: Promise<LocalRuntime> | null = null;

export class CatalogMissingError extends Error {
  constructor() {
    super("カードデータ（data/catalog.db）がまだ公開されていません。");
    this.name = "CatalogMissingError";
  }
}

export async function fetchCatalogMeta(): Promise<{
  hash: string;
  generatedAt: string;
  totalCards: number;
}> {
  const res = await fetch("./data/catalog-meta.json", { cache: "no-store" });
  if (!res.ok) throw new CatalogMissingError();
  return res.json();
}

async function boot(): Promise<LocalRuntime> {
  const [SQL, meta] = await Promise.all([
    initSqlJs({ locateFile: () => wasmUrl }),
    fetchCatalogMeta(),
  ]);
  const res = await fetch(`./data/catalog.db?v=${encodeURIComponent(meta.hash)}`);
  if (!res.ok) throw new CatalogMissingError();
  const catalogBytes = new Uint8Array(await res.arrayBuffer());
  return createLocalRuntime({
    SQL,
    catalogBytes,
    blobs: createIndexedDbBlobs(),
    invalidate: () => {
      void queryClient.invalidateQueries();
    },
  });
}

export function runtime(): Promise<LocalRuntime> {
  booting ??= boot().catch((error) => {
    booting = null;
    throw error;
  });
  return booting;
}

type ActionListener = (name: string, result: unknown) => void;
const actionListeners = new Set<ActionListener>();
/** 操作が終わるたびに呼ばれる（共通の置き場へ送るため）。 */
export function onAction(cb: ActionListener): () => void {
  actionListeners.add(cb);
  return () => actionListeners.delete(cb);
}

export async function callAction(name: string, args: unknown): Promise<unknown> {
  const result = await (await runtime()).call(name, args);
  for (const l of actionListeners) l(name, result);
  return result;
}
