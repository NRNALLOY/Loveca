// 共通のデッキ置き場: ブラウザでの配線（いつそろえるか・画面への反映）。

import { useSyncExternalStore } from "react";
import { DECKLOG_RELAY } from "../../../server/src/actions";
import { onAction, runtime } from "./runtime";
import { createSyncEngine, SYNC_KEY, type SyncDeps, type SyncStatus } from "./syncEngine";
import { getWishItems, hasStoredWish, onWishEdited, replaceWishItems } from "./wishlist";

/** 置き場へ送る必要がある操作。 */
const DECK_ACTIONS = new Set([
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
]);
const AFTER_EDIT_MS = 2500;
const POLL_MS = 120_000;
/** 通信できなかったとき、次に試すまでの時間（だんだん長くする）。 */
const RETRY_MS = [1500, 3000, 6000, 15_000, 30_000];
/** 途中の通信。画面に戻ったとき、固まった通信を打ち切ってやり直すために覚えておく。 */
const inFlight = new Set<AbortController>();

let hooks: Pick<SyncDeps, "busy" | "onApplied"> = { busy: () => false, onApplied: () => {} };
let applyingWish = false;

export const syncEngine = createSyncEngine({
  baseUrl: DECKLOG_RELAY,
  fetch: async (url, init) => {
    const controller = new AbortController();
    const limit = setTimeout(() => controller.abort(), 20_000);
    inFlight.add(controller);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      // 中身まで受け取ってから渡す（途中で切れたときも「通信の失敗」として扱う）。
      return new Response(await res.arrayBuffer(), { status: res.status, headers: res.headers });
    } finally {
      clearTimeout(limit);
      inFlight.delete(controller);
    }
  },
  storage: {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
    removeItem: (key) => localStorage.removeItem(key),
  },
  exclusive: async (work) => (await runtime()).exclusive(work),
  wish: {
    get: getWishItems,
    stored: hasStoredWish,
    set: (items) => {
      applyingWish = true;
      try {
        replaceWishItems(items);
      } finally {
        applyingWish = false;
      }
    },
  },
  busy: () => hooks.busy(),
  onApplied: (result) => hooks.onApplied(result),
  lock: async (work) => {
    if (!navigator.locks) return work();
    type Result = Awaited<ReturnType<typeof work>>;
    let entered = false;
    try {
      // 裏で止まったページが順番を持ったままなら、待ち続けずに進む
      // （置き場側で版を確かめているので、上書きにはならない）。
      return (await navigator.locks.request(
        "loveca-deck-sync",
        { signal: AbortSignal.timeout(8000) },
        () => {
          entered = true;
          return work();
        },
      )) as Result;
    } catch (error) {
      if (entered) throw error;
      return work();
    }
  },
});

export function setSyncHooks(next: typeof hooks) {
  hooks = next;
}

let timer: ReturnType<typeof setTimeout> | undefined;
/** まだ送っていない変更があるか。 */
let unsent = false;
function schedule(delay: number) {
  if (!syncEngine.getStatus().code) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    unsent = false;
    void syncEngine.sync().then((result) => {
      if (result === "busy") {
        unsent = true;
        schedule(1000);
      } else if (result === "offline" && document.visibilityState === "visible") {
        const count = syncEngine.getStatus().offlineCount;
        schedule(RETRY_MS[Math.min(count, RETRY_MS.length) - 1] ?? 1500);
      }
    });
  }, delay);
}
/** 画面に戻ってきたとき: 離れている間に固まった通信を打ち切り、すぐつなぎ直す。 */
function resume() {
  for (const controller of inFlight) controller.abort();
  schedule(0);
}
function edited() {
  unsent = true;
  schedule(AFTER_EDIT_MS);
}

let started = false;
/** デッキの読み直しが終わってから1回だけ呼ぶ。以後は自動でそろえる。 */
export function startSync() {
  if (started) return;
  started = true;
  onAction((name, result) => {
    if (name === "deleteDeck") {
      const removed = result as { syncId?: string; syncBase?: string } | null;
      syncEngine.deckRemoved(removed?.syncId ?? "", removed?.syncBase ?? "");
    }
    if (DECK_ACTIONS.has(name)) edited();
  });
  onWishEdited(() => {
    if (!applyingWish) edited();
  });
  // 画面に戻ってきたとき・電波が戻ったときは、すぐそろえる。
  // 離れるときは通信が途中で切れやすいので、送っていない変更があるときだけ送る。
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") resume();
    else if (unsent) schedule(0);
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) resume();
  });
  window.addEventListener("online", resume);
  window.addEventListener("storage", (e) => {
    if (e.key === SYNC_KEY) void syncEngine.sync();
  });
  setInterval(() => {
    if (document.visibilityState === "visible") schedule(0);
  }, POLL_MS);
  schedule(0);
}

/** 端末の空きが減っても、合言葉とデッキを消さないようブラウザに頼む。 */
export function keepStorage() {
  void navigator.storage?.persist?.().catch(() => false);
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(syncEngine.subscribe, syncEngine.getStatus, syncEngine.getStatus);
}
