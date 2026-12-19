// AIシミュレーションの対戦記録の保存場所（この端末のブラウザの IndexedDB）。
// ログは1試合で数百行になるので、容量の小さい localStorage ではなく IndexedDB に入れる。
// 保存できない環境（プライベートモードなど）では、開いている間だけ覚えておく。

export interface SimRecord {
  id: string;
  /** 対戦が終わった日時（ISO 8601）。 */
  at: string;
  myDeck: string;
  oppDeck: string;
  /** 自分が先攻だったか。 */
  myFirst: boolean;
  result: "win" | "lose" | "draw";
  turns: number;
  /** 各ターンに何をしたかの記録（全文）。 */
  log: string[];
}

const DB_NAME = "loveca-sim-records";
const STORE = "records";

let dbPromise: Promise<IDBDatabase | null> | null = null;
const memory = new Map<string, SimRecord>();

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE, { keyPath: "id" });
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

/** 保存されている記録を新しい順に読む。 */
export async function loadSimRecords(): Promise<SimRecord[]> {
  const db = await openDb();
  let rows: SimRecord[] = [];
  if (db) {
    rows = await new Promise<SimRecord[]>((resolve) => {
      try {
        const request = db.transaction(STORE).objectStore(STORE).getAll();
        request.onsuccess = () => resolve((request.result ?? []) as SimRecord[]);
        request.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const [id, r] of memory) if (!byId.has(id)) byId.set(id, r);
  return [...byId.values()].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

export async function saveSimRecord(record: SimRecord): Promise<void> {
  memory.set(record.id, record);
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(record);
    await done(tx);
  } catch {
    // 保存できなくても、開いている間は記録が見られる。
  }
}

export async function deleteSimRecord(id: string): Promise<void> {
  memory.delete(id);
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(id);
    await done(tx);
  } catch {
    // 消せなかった場合は、次に開いたときにまた出る。
  }
}
