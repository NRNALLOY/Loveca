// 欲しいものリスト（アプリ全体で1つ）。この端末のブラウザ（localStorage）に保存する。
// 枚数・チェック（買った）・メモを覚える。バックアップの書き出し・読み込みにも含める。

import { useSyncExternalStore } from "react";

export interface WishItem {
  cardId: number;
  /** 買いたい枚数（1〜MAX_QTY）。0にするとリストから外れる。 */
  qty: number;
  /** 買ったらチェックを付ける。 */
  checked: boolean;
  memo: string;
  /** 入れた時刻（並び順に使う）。 */
  addedAt: number;
}

export const MAX_QTY = 99;
export const WISHLIST_KEY = "loveca-wishlist-v1";
/** 旧「買う予定のカード」（デッキごと）の保存場所。新しいリストへ移した後は使わない。 */
export const OLD_BUYLIST_KEY = "loveca-buylist-v1";

type OldBuyList = Record<string, Record<string, number>>;

/** 旧リスト（デッキごと）を、カードごとに枚数を合計した1つのリストにまとめる。 */
export function migrateOldBuyList(old: OldBuyList, now: number): WishItem[] {
  const sums = new Map<number, number>();
  for (const perDeck of Object.values(old)) {
    if (!perDeck || typeof perDeck !== "object") continue;
    for (const [id, qty] of Object.entries(perDeck)) {
      const cardId = Number(id);
      const n = Number(qty);
      if (!Number.isInteger(cardId) || cardId <= 0 || !Number.isFinite(n) || n <= 0) continue;
      sums.set(cardId, (sums.get(cardId) ?? 0) + Math.floor(n));
    }
  }
  return [...sums.entries()].map(([cardId, qty], i) => ({
    cardId,
    qty: Math.min(qty, MAX_QTY),
    checked: false,
    memo: "",
    addedAt: now + i,
  }));
}

/** 保存データ・バックアップの中身を、安全な形に整える（壊れた行は捨てる）。 */
export function sanitizeItems(raw: unknown): WishItem[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<number, WishItem>();
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const cardId = Number(r.cardId);
    const qty = Math.floor(Number(r.qty));
    if (!Number.isInteger(cardId) || cardId <= 0 || !Number.isFinite(qty) || qty <= 0) continue;
    if (byId.has(cardId)) continue;
    byId.set(cardId, {
      cardId,
      qty: Math.min(qty, MAX_QTY),
      checked: r.checked === true,
      memo: typeof r.memo === "string" ? r.memo.slice(0, 500) : "",
      addedAt: Number.isFinite(Number(r.addedAt)) ? Number(r.addedAt) : 0,
    });
  }
  return [...byId.values()];
}

/**
 * バックアップのリストを、いまの端末のリストに足す。
 * すでにあるカードは、いまの端末の内容を残す（上書きしない）。
 */
export function mergeWishItems(local: WishItem[], incoming: WishItem[]): { items: WishItem[]; added: number } {
  const have = new Set(local.map((i) => i.cardId));
  const extra = incoming.filter((i) => !have.has(i.cardId));
  return { items: [...local, ...extra], added: extra.length };
}

// ---- 保存と画面への反映 ---------------------------------------------------

let cache: WishItem[] | null = null;
const listeners = new Set<() => void>();

function read(): WishItem[] {
  try {
    const raw = localStorage.getItem(WISHLIST_KEY);
    if (raw !== null) return sanitizeItems(JSON.parse(raw));
    // 初めて開いたとき: 旧「買う予定のカード」を、消さずに新しいリストへ移す。
    const oldRaw = localStorage.getItem(OLD_BUYLIST_KEY);
    if (oldRaw) {
      const parsed = JSON.parse(oldRaw) as unknown;
      if (parsed && typeof parsed === "object") {
        const items = migrateOldBuyList(parsed as OldBuyList, Date.now());
        localStorage.setItem(WISHLIST_KEY, JSON.stringify(items));
        localStorage.removeItem(OLD_BUYLIST_KEY);
        return items;
      }
    }
  } catch {
    // 読めなければ空から始める。
  }
  return [];
}

function snapshot(): WishItem[] {
  if (cache === null) cache = read();
  return cache;
}

function commit(items: WishItem[]) {
  cache = items;
  try {
    localStorage.setItem(WISHLIST_KEY, JSON.stringify(items));
  } catch {
    // 保存できなくても、開いている間は使える。
  }
  for (const l of listeners) l();
  for (const l of editListeners) l();
}

/** 欲しいものリストが変わったときに呼ばれる（共通の置き場へ送るため）。 */
const editListeners = new Set<() => void>();
export function onWishEdited(cb: () => void): () => void {
  editListeners.add(cb);
  return () => editListeners.delete(cb);
}
/** 保存されたリストが端末に残っているか（消えていたら「全部消した」とは扱わない）。 */
export function hasStoredWish(): boolean {
  try {
    return localStorage.getItem(WISHLIST_KEY) !== null;
  } catch {
    return false;
  }
}
export function replaceWishItems(items: WishItem[]) {
  commit(sanitizeItems(items));
}

if (typeof window !== "undefined") {
  // 別のタブで変えたときも反映する。
  window.addEventListener("storage", (e) => {
    if (e.key === WISHLIST_KEY) {
      cache = null;
      for (const l of listeners) l();
    }
  });
}

export function getWishItems(): WishItem[] {
  return snapshot();
}

export function setWishQty(cardId: number, qty: number) {
  const items = snapshot();
  const n = Math.max(0, Math.min(MAX_QTY, Math.floor(qty)));
  const found = items.find((i) => i.cardId === cardId);
  if (n === 0) {
    if (found) commit(items.filter((i) => i.cardId !== cardId));
    return;
  }
  if (found) commit(items.map((i) => (i.cardId === cardId ? { ...i, qty: n } : i)));
  else commit([...items, { cardId, qty: n, checked: false, memo: "", addedAt: Date.now() }]);
}

export function setWishChecked(cardId: number, checked: boolean) {
  commit(snapshot().map((i) => (i.cardId === cardId ? { ...i, checked } : i)));
}

export function setWishMemo(cardId: number, memo: string) {
  commit(snapshot().map((i) => (i.cardId === cardId ? { ...i, memo: memo.slice(0, 500) } : i)));
}

export function clearCheckedWish() {
  commit(snapshot().filter((i) => !i.checked));
}

/** バックアップから読み込んだリストを足す。足した件数を返す。 */
export function mergeWishFromBackup(raw: unknown): number {
  const { items, added } = mergeWishItems(snapshot(), sanitizeItems(raw));
  if (added > 0) commit(items);
  return added;
}

export function useWishItems(): WishItem[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    snapshot,
    snapshot,
  );
}
