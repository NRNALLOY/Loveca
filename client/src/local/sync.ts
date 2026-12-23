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

let hooks: Pick<SyncDeps, "busy" | "onApplied"> = { busy: () => false, onApplied: () => {} };
let applyingWish = false;

export const syncEngine = createSyncEngine({
  baseUrl: DECKLOG_RELAY,
  fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }),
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
    return (await navigator.locks.request("loveca-deck-sync", work)) as Awaited<ReturnType<typeof work>>;
  },
});

export function setSyncHooks(next: typeof hooks) {
  hooks = next;
}

let timer: ReturnType<typeof setTimeout> | undefined;
function schedule(delay: number) {
  if (!syncEngine.getStatus().code) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    void syncEngine.sync().then((result) => {
      if (result === "busy") schedule(1000);
    });
  }, delay);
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
    if (DECK_ACTIONS.has(name)) schedule(AFTER_EDIT_MS);
  });
  onWishEdited(() => {
    if (!applyingWish) schedule(AFTER_EDIT_MS);
  });
  // 画面に戻ってきたとき・離れるとき・電波が戻ったときは、すぐそろえる。
  document.addEventListener("visibilitychange", () => schedule(0));
  window.addEventListener("online", () => schedule(0));
  window.addEventListener("storage", (e) => {
    if (e.key === SYNC_KEY) void syncEngine.sync();
  });
  setInterval(() => {
    if (document.visibilityState === "visible") schedule(0);
  }, POLL_MS);
  schedule(0);
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(syncEngine.subscribe, syncEngine.getStatus, syncEngine.getStatus);
}
