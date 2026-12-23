// 共通のデッキ置き場: 端末と置き場をそろえる本体。
// 通信・保存・画面は外から受け取るので、テストでは2台の端末をまねて動かせる。

import { createPassphrase, decryptText, deriveKeys, encryptText, type VaultKeys } from "./syncCrypto";
import {
  deckHash,
  emptyDoc,
  planMerge,
  wishHash,
  type DeckBase,
  type LocalDeck,
  type RemovedDecks,
  type SyncDoc,
} from "./syncMerge";
import { sanitizeItems, type WishItem } from "./wishlist";

export const SYNC_KEY = "loveca-deck-sync-v1";

interface Saved {
  code: string;
  removed: RemovedDecks;
  wishBase: Record<string, string>;
  lastSyncedAt: number;
}

export interface SyncStatus {
  /** つながっているときの合言葉。 */
  code: string | null;
  phase: "off" | "idle" | "syncing" | "error";
  message: string;
  lastSyncedAt: number;
  /** 続けて通信できなかった回数（つながりは残っていて、自動でやり直す）。 */
  offlineCount: number;
}

export interface SyncDeps {
  baseUrl: string;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  exclusive: <T>(
    work: (run: (name: string, args: unknown) => Promise<unknown>) => Promise<T>,
  ) => Promise<T>;
  wish: { get: () => WishItem[]; stored: () => boolean; set: (items: WishItem[]) => void };
  /** 画面に、まだ保存していない編集が残っているか。 */
  busy: () => boolean;
  /** 置き場から届いた変更を反映した後に呼ぶ。 */
  onApplied: (result: { changedIds: number[]; deletedIds: number[]; copies: string[] }) => void;
  /** 複数のタブで同時に動かないようにする。 */
  lock?: <T>(work: () => Promise<T>) => Promise<T>;
}

class SyncError extends Error {
  constructor(
    message: string,
    readonly kind: "offline" | "gone" | "other" = "other",
  ) {
    super(message);
  }
}
const GONE_MESSAGE =
  "共通の置き場が見つかりません。別の端末で消されたか、合言葉が作り直されています。この端末のデッキは残っています。";

const parseBase = (text: string): DeckBase | null => {
  const [l, r] = text.split("|");
  return l && r ? { l, r } : null;
};

function readDoc(text: string): SyncDoc {
  const raw = JSON.parse(text) as Partial<SyncDoc> & { v?: number };
  if (raw.v !== 1) throw new SyncError("アプリを開き直して、最新の版にしてください。");
  if (!raw.decks || !raw.deleted || !raw.wish) throw new SyncError("置き場の中身を読み取れませんでした。");
  const wish: SyncDoc["wish"] = {};
  for (const item of sanitizeItems(Object.values(raw.wish))) wish[String(item.cardId)] = item;
  return { v: 1, decks: raw.decks, deleted: raw.deleted, wish };
}

export function createSyncEngine(deps: SyncDeps) {
  const listeners = new Set<() => void>();
  let status: SyncStatus = { code: null, phase: "off", message: "", lastSyncedAt: 0, offlineCount: 0 };
  let keys: { code: string; keys: VaultKeys } | null = null;
  // 置き場の中身の控え。変わっていなければ、もう一度受け取らない。
  let known: { code: string; version: number; doc: SyncDoc } | null = null;
  let firstRun = true;
  let queue: Promise<unknown> = Promise.resolve();

  const read = (): Saved | null => {
    try {
      const raw = JSON.parse(deps.storage.getItem(SYNC_KEY) ?? "null") as Partial<Saved> | null;
      if (!raw || typeof raw.code !== "string") return null;
      return {
        code: raw.code,
        removed: raw.removed ?? {},
        wishBase: raw.wishBase ?? {},
        lastSyncedAt: raw.lastSyncedAt ?? 0,
      };
    } catch {
      return null;
    }
  };
  const write = (saved: Saved | null) => {
    if (saved) deps.storage.setItem(SYNC_KEY, JSON.stringify(saved));
    else deps.storage.removeItem(SYNC_KEY);
  };
  const setStatus = (patch: Partial<SyncStatus>) => {
    status = { ...status, ...patch };
    for (const l of listeners) l();
  };
  const keysOf = async (code: string): Promise<VaultKeys> => {
    if (keys?.code !== code) keys = { code, keys: await deriveKeys(code) };
    return keys.keys;
  };

  const request = async (code: string, method: string, query = "", init: RequestInit = {}) => {
    const k = await keysOf(code);
    let res: Response;
    try {
      res = await deps.fetch(`${deps.baseUrl}/sync/v1/${k.id}${query}`, {
        ...init,
        method,
        headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${k.token}` },
      });
    } catch {
      throw new SyncError("今はつながりません。つながったときに自動でそろえます。", "offline");
    }
    if (res.status === 503 || res.status === 405) {
      throw new SyncError("共通の置き場の準備がまだできていません。");
    }
    if (res.status === 413) throw new SyncError("デッキの量が、保存できる上限を超えました。");
    if (res.status === 429) throw new SyncError("今日はこれ以上保存できません。明日また自動でそろえます。");
    return res;
  };
  const fetchRemote = async (code: string) => {
    const cached = known?.code === code ? known : null;
    const res = await request(code, "GET", cached ? `?since=${cached.version}` : "");
    if (res.status === 404) return null;
    if (!res.ok) throw new SyncError(`置き場から読み込めませんでした（${res.status}）。`);
    const body = (await res.json()) as { version: number; data?: string; unchanged?: boolean };
    if (body.unchanged && cached) return cached;
    let text: string;
    try {
      text = await decryptText(await keysOf(code), body.data ?? "");
    } catch {
      throw new SyncError("置き場の中身を読み取れませんでした。");
    }
    known = { code, version: body.version, doc: readDoc(text) };
    return known;
  };
  /** 保存できたら新しい版の番号。別の端末が先に保存していたら null。 */
  const put = async (code: string, version: number, doc: SyncDoc): Promise<number | null> => {
    const res = await request(code, "PUT", "", {
      headers: { "If-Match": String(version), "Content-Type": "text/plain" },
      body: await encryptText(await keysOf(code), JSON.stringify(doc)),
    });
    if (res.status === 409) return null;
    if (res.status === 404) throw new SyncError(GONE_MESSAGE, "gone");
    if (!res.ok) throw new SyncError(`置き場へ保存できませんでした（${res.status}）。`);
    return ((await res.json()) as { version: number }).version;
  };

  const syncOnce = async (code: string, creating: boolean): Promise<"done" | "busy"> => {
    for (let attempt = 0; attempt < 6; attempt++) {
      const found = await fetchRemote(code);
      if (!found && !creating) throw new SyncError(GONE_MESSAGE, "gone");
      const remote = found ?? { version: 0, doc: emptyDoc() };

      const step = await deps.exclusive(async (run) => {
        if (deps.busy()) return null;
        const saved = read();
        if (saved?.code !== code) throw new SyncError("");
        const load = async () =>
          ((await run("exportSyncDecks", {})) as { decks: Array<Omit<LocalDeck, "base"> & { syncBase: string }> })
            .decks.map((d): LocalDeck => ({ ...d, base: parseBase(d.syncBase) }));
        const plan = planMerge({
          local: await load(),
          removed: saved.removed,
          remote: remote.doc,
          wish: deps.wish.get(),
          wishBase: deps.wish.stored() ? saved.wishBase : {},
          retryPartial: firstRun,
          newId: () => crypto.randomUUID(),
        });
        const applied = (await run("applySyncDecks", {
          assign: plan.assign,
          upserts: plan.upserts,
          deletes: plan.deletes,
        })) as { changedIds: number[]; deletedIds: number[] };
        if (plan.wish) deps.wish.set(plan.wish);

        // 置き場の内容まで確認できたものに、「そろえた印」を付ける。
        const after = await load();
        const pushed = new Set(plan.pushed);
        const resolved = new Set(plan.resolved);
        const bases: Array<{ syncId: string; base: string }> = [];
        for (const d of after) {
          const R = remote.doc.decks[d.syncId];
          if (!R) continue;
          const old = d.base;
          const next = resolved.has(d.syncId)
            ? { l: "changed", r: deckHash(R) } // 端末側を残したので、まだ送る必要がある
            : pushed.has(d.syncId)
              ? old
              : { l: deckHash(d), r: deckHash(R) };
          if (next && (old?.l !== next.l || old.r !== next.r)) {
            bases.push({ syncId: d.syncId, base: `${next.l}|${next.r}` });
          }
        }
        const changed = applied.changedIds.length + applied.deletedIds.length > 0;
        if (bases.length > 0 || changed || plan.assign.length > 0) {
          await run("setSyncBases", { bases, refresh: changed });
        }
        const wish = deps.wish.get();
        const wishBase: Record<string, string> = {};
        for (const [key, item] of Object.entries(remote.doc.wish)) {
          const mine = wish.find((w) => String(w.cardId) === key);
          if (mine && wishHash(mine) === wishHash(item)) wishBase[key] = wishHash(item);
          else if (saved.wishBase[key] !== undefined) wishBase[key] = saved.wishBase[key];
        }
        write({ ...saved, wishBase });
        if (changed || plan.copies.length > 0) deps.onApplied({ ...applied, copies: plan.copies });
        return {
          plan,
          removed: Object.keys(saved.removed),
          // 送る内容の印。送っている間に編集されても、次回きちんと「変わった」と分かる。
          sent: after
            .filter((d) => plan.doc.decks[d.syncId])
            .map((d) => ({ syncId: d.syncId, l: deckHash(d), r: deckHash(plan.doc.decks[d.syncId]!) })),
        };
      });
      if (!step) return "busy";

      const { plan } = step;
      let version = remote.version;
      if (plan.push || !found) {
        const next = await put(code, remote.version, plan.doc);
        if (next === null) {
          known = null;
          continue; // 別の端末が先に保存した。読み直してからもう一度そろえる。
        }
        version = next;
        await deps.exclusive((run) =>
          run("setSyncBases", {
            bases: step.sent.map((x) => ({ syncId: x.syncId, base: `${x.l}|${x.r}` })),
          }),
        );
      }
      known = { code, version, doc: plan.doc };
      const saved = read();
      if (saved?.code === code) {
        const removed = { ...saved.removed };
        for (const id of step.removed) delete removed[id];
        const wishBase: Record<string, string> = {};
        for (const [key, item] of Object.entries(plan.doc.wish)) wishBase[key] = wishHash(item);
        write({ ...saved, removed, wishBase, lastSyncedAt: Date.now() });
      }
      firstRun = false;
      return "done";
    }
    throw new SyncError("ほかの端末と同時に保存しています。少し待って自動でそろえます。");
  };

  const locked = <T,>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(() => (deps.lock ? deps.lock(work) : work()));
    queue = next.catch(() => undefined);
    return next;
  };
  const fail = (error: unknown) => {
    const message = error instanceof Error ? error.message : "そろえられませんでした。";
    const offline = error instanceof SyncError && error.kind === "offline";
    if (message) setStatus({ phase: "error", message, offlineCount: offline ? status.offlineCount + 1 : 0 });
    return offline;
  };

  /** 置き場とそろえる。編集中で見送ったときは "busy"。 */
  const sync = (creating = false): Promise<"done" | "busy" | "off" | "error" | "offline"> =>
    locked(async () => {
      const saved = read();
      if (!saved) {
        setStatus({ code: null, phase: "off", message: "", lastSyncedAt: 0 });
        return "off";
      }
      setStatus({ code: saved.code, phase: "syncing" });
      try {
        const result = await syncOnce(saved.code, creating);
        setStatus({ phase: "idle", message: "", lastSyncedAt: read()?.lastSyncedAt ?? 0, offlineCount: 0 });
        return result;
      } catch (error) {
        return fail(error) ? "offline" : "error";
      }
    });

  const begin = async (code: string, creating: boolean) => {
    await locked(async () => {
      if (!creating) {
        // 先に合言葉を確かめ、間違っていたら何も変えない。
        if (!(await fetchRemote(code))) throw new SyncError("この合言葉の置き場は見つかりませんでした。");
      }
      if (read()) await deps.exclusive((run) => run("clearSyncMarks", {}));
      write({ code, removed: {}, wishBase: {}, lastSyncedAt: 0 });
      firstRun = true;
    });
    const result = await sync(creating);
    if (result === "error" || result === "offline") {
      const message = status.message;
      if (creating) {
        await leave();
        throw new Error(message);
      }
    }
  };
  const leave = () =>
    locked(async () => {
      write(null);
      known = null;
      await deps.exclusive((run) => run("clearSyncMarks", {}));
      setStatus({ code: null, phase: "off", message: "", lastSyncedAt: 0 });
    });
  const destroy = async (code: string) => {
    const res = await request(code, "DELETE");
    if (!res.ok) throw new SyncError(`置き場を消せませんでした（${res.status}）。`);
  };

  const initial = read();
  if (initial) {
    status = { code: initial.code, phase: "idle", message: "", lastSyncedAt: initial.lastSyncedAt, offlineCount: 0 };
  }

  return {
    sync: () => sync(),
    subscribe: (cb: () => void) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    getStatus: () => status,
    /** はじめて使う: 置き場を新しく作る。 */
    create: () => begin(createPassphrase(), true),
    /** 別の端末の合言葉でつなぐ。 */
    join: (code: string) => begin(code, false),
    /** この端末だけ外す（デッキは残る）。 */
    leave,
    /** 置き場のデータを全部消す（この端末のデッキは残る）。 */
    erase: async () => {
      const saved = read();
      if (!saved) return;
      await destroy(saved.code);
      await leave();
    },
    /** 合言葉を作り直す。新しい置き場へ移してから、古い置き場を消す。 */
    renew: async () => {
      const saved = read();
      if (!saved) return;
      // 先に古い置き場の最新の内容を受け取る。
      if ((await sync()) !== "done") throw new Error(status.message || "少し待ってからもう一度お試しください。");
      const code = createPassphrase();
      await locked(async () => {
        await put(code, 0, known?.doc ?? emptyDoc());
        const now = read();
        if (now) write({ ...now, code });
        known = null;
      });
      await sync();
      await destroy(saved.code);
    },
    /** 端末でデッキを消したことを覚えておき、次にそろえるとき置き場からも消す。 */
    deckRemoved: (syncId: string, syncBase: string) => {
      const saved = read();
      if (!saved || !syncId) return;
      const r = parseBase(syncBase)?.r ?? "";
      write({ ...saved, removed: { ...saved.removed, [syncId]: { at: Date.now(), r } } });
    },
  };
}
export type SyncEngine = ReturnType<typeof createSyncEngine>;
