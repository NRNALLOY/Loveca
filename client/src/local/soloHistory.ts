// 一人回しの「戻る」履歴の保存場所（ブラウザの IndexedDB）。
// 回数の制限なく戻れるよう、1アクションごとに1件ずつ保存する。
// （localStorage は約5MBまでしか入らないため、履歴には使わない）

const DB_NAME = "loveca-solo-history";
const STORE = "snapshots";

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}

/** 保存されている履歴を古い順に読む。 */
export async function loadSoloHistory<T>(): Promise<T[]> {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const request = db.transaction(STORE).objectStore(STORE).getAll();
      request.onsuccess = () => resolve((request.result ?? []) as T[]);
      request.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

/** 履歴の index 番目（0 から）を保存する。 */
export async function saveSoloSnapshot(index: number, snapshot: unknown): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(snapshot, index);
    await done(tx);
  } catch {
    // 保存できなくても対戦は続けられる。
  }
}

/** 履歴を length 件だけ残し、それより新しい分を消す。 */
export async function trimSoloHistory(length: number): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(IDBKeyRange.lowerBound(length));
    await done(tx);
  } catch {
    // 保存できなくても対戦は続けられる。
  }
}

export async function clearSoloHistory(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).clear();
    await done(tx);
  } catch {
    // 保存できなくても対戦は続けられる。
  }
}
