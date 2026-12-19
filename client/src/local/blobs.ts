// ブラウザの IndexedDB に小さなファイル（デッキのバックアップ）を保存する。
// IndexedDB が使えない環境（一部のプライベートモードなど）ではメモリ上に退避する。

import type { BlobStore } from "../../../server/src/sdk";
import { createMemoryBlobs } from "../../../server/src/memory-blobs";

const DB_NAME = "loveca-deck-builder";
const STORE = "blobs";

interface BlobRecord {
  key: string;
  bytes: Uint8Array;
  contentType: string;
  updatedAtMs: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE, { keyPath: "key" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function request<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = run(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export function createIndexedDbBlobs(): BlobStore {
  if (typeof indexedDB === "undefined") return createMemoryBlobs();
  const dbPromise = openDb();
  const fallback = createMemoryBlobs();
  let broken = false;
  dbPromise.catch(() => {
    broken = true;
  });

  const withDb = async <T>(
    use: (db: IDBDatabase) => Promise<T>,
    alt: () => Promise<T>,
  ): Promise<T> => {
    if (broken) return alt();
    try {
      return await use(await dbPromise);
    } catch {
      broken = true;
      return alt();
    }
  };

  const getRecord = (db: IDBDatabase, key: string) =>
    request(db, "readonly", (s) => s.get(key)) as Promise<BlobRecord | undefined>;

  return {
    put: (key, data, opts) =>
      withDb(
        async (db) => {
          const bytes =
            typeof data === "string" ? new TextEncoder().encode(data) : data;
          await request(db, "readwrite", (s) =>
            s.put({
              key,
              bytes,
              contentType: opts?.contentType ?? "application/octet-stream",
              updatedAtMs: Date.now(),
            } satisfies BlobRecord),
          );
        },
        () => fallback.put(key, data, opts),
      ),
    head: (key) =>
      withDb(
        async (db) => {
          const rec = await getRecord(db, key);
          return rec
            ? {
                size: rec.bytes.byteLength,
                contentType: rec.contentType,
                updatedAtMs: rec.updatedAtMs,
              }
            : null;
        },
        () => fallback.head(key),
      ),
    getUrl: (key) =>
      withDb(
        async (db) => {
          const rec = await getRecord(db, key);
          if (!rec) throw new Error(`blob not found: ${key}`);
          return URL.createObjectURL(
            new Blob([rec.bytes as BlobPart], { type: rec.contentType }),
          );
        },
        () => fallback.getUrl(key),
      ),
    list: (prefix) =>
      withDb(
        async (db) => {
          const all = (await request(db, "readonly", (s) =>
            s.getAll(),
          )) as BlobRecord[];
          return all
            .filter((r) => r.key.startsWith(prefix))
            .map((r) => ({
              key: r.key,
              size: r.bytes.byteLength,
              updatedAtMs: r.updatedAtMs,
            }));
        },
        () => fallback.list(prefix),
      ),
    delete: (key) =>
      withDb(
        async (db) => {
          await request(db, "readwrite", (s) => s.delete(key));
        },
        () => fallback.delete(key),
      ),
  };
}
