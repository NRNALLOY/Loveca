// 共通のデッキ置き場: 端末のデッキと置き場のデッキの突き合わせ（計算だけ。通信も保存もしない）。
//
// 「前回そろえたときの内容」を覚えておき、どちらが変わったかで決める。
//   - 片方だけ変わった → 変わった方に合わせる（端末の時計のずれに影響されない）
//   - 両方変わった → 新しい方を残し、もう片方は「控え」として別のデッキに残す
//   - 消したデッキ → 相手側がその後変えていなければ、相手側でも消す

import type { WishItem } from "./wishlist";

export interface SyncDeckData {
  name: string;
  groupName: string;
  note: string;
  deckCode: string;
  keyCardNumber: string;
  deckCodeIssuedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  entries: Array<{ cardNumber: string; count: number }>;
}
export interface LocalDeck extends SyncDeckData {
  id: number;
  syncId: string;
  /** 前回そろえたときの内容の印。デッキと一緒に保存するので、食い違わない。 */
  base: DeckBase | null;
}
/** l: そろえた直後の端末側、r: そのときの置き場側。 */
export interface DeckBase {
  l: string;
  r: string;
}
export interface SyncDoc {
  v: 1;
  decks: Record<string, SyncDeckData>;
  deleted: Record<string, number>;
  wish: Record<string, WishItem>;
}
/** この端末で消したデッキ（r: 消したときに分かっていた置き場側の内容）。 */
export type RemovedDecks = Record<string, { at: number; r: string }>;

export const emptyDoc = (): SyncDoc => ({ v: 1, decks: {}, deleted: {}, wish: {} });

/** 内容を短い印にする（比べるためだけに使う）。 */
function digest(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(36) + "." + (a >>> 0).toString(36);
}

function recipeText(d: SyncDeckData): string {
  return d.entries
    .map((e) => `${e.cardNumber}x${e.count}`)
    .sort()
    .join(",");
}
/** 日時を除いた、デッキの中身の印。 */
export function deckHash(d: SyncDeckData): string {
  return digest(
    JSON.stringify([d.name, d.groupName, d.note, d.deckCode, d.keyCardNumber, d.deckCodeIssuedAt, recipeText(d)]),
  );
}
export function wishHash(w: WishItem): string {
  return digest(JSON.stringify([w.qty, w.checked, w.memo]));
}

export function deckDataOf(d: SyncDeckData): SyncDeckData {
  return {
    name: d.name,
    groupName: d.groupName,
    note: d.note,
    deckCode: d.deckCode,
    keyCardNumber: d.keyCardNumber,
    deckCodeIssuedAt: d.deckCodeIssuedAt,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    entries: d.entries.map((e) => ({ cardNumber: e.cardNumber, count: e.count })),
  };
}

const time = (d: SyncDeckData) => Date.parse(d.updatedAt ?? "") || 0;
const COPY_SUFFIX = "（控え）";
const copyOf = (d: SyncDeckData): SyncDeckData => ({
  ...deckDataOf(d),
  name: d.name.slice(0, 80 - COPY_SUFFIX.length) + COPY_SUFFIX,
});

export interface MergePlan {
  /** 端末のデッキに付ける共通の番号。 */
  assign: Array<{ id: number; syncId: string }>;
  /** 端末側に書き込むデッキ。 */
  upserts: Array<{ syncId: string; data: SyncDeckData }>;
  /** 端末側で消すデッキ。 */
  deletes: string[];
  /** 控えとして残したデッキの名前。 */
  copies: string[];
  /** 置き場の新しい中身。 */
  doc: SyncDoc;
  /** 置き場へ送る必要があるか。 */
  push: boolean;
  /** 端末から送るデッキの番号。 */
  pushed: string[];
  /** 両方変わっていて端末側を残した番号（置き場側の変更は確認済みにする）。 */
  resolved: string[];
  /** 端末側の新しい欲しいものリスト（変わらなければ null）。 */
  wish: WishItem[] | null;
}

export function planMerge(input: {
  local: LocalDeck[];
  removed: RemovedDecks;
  remote: SyncDoc;
  wish: WishItem[];
  /** 欲しいものリストの、前回そろえたときの印（カードごと）。 */
  wishBase: Record<string, string>;
  /** カードデータが古くて取り込みきれなかったデッキを、もう一度取り込むか。 */
  retryPartial?: boolean;
  newId: () => string;
}): MergePlan {
  const { removed, remote, wishBase, newId } = input;
  const plan: MergePlan = {
    assign: [],
    upserts: [],
    deletes: [],
    copies: [],
    doc: { v: 1, decks: { ...remote.decks }, deleted: { ...remote.deleted }, wish: { ...remote.wish } },
    push: false,
    pushed: [],
    resolved: [],
    wish: null,
  };

  // 番号のないデッキ: 名前とレシピが同じものが置き場にあれば同じデッキとみなす。
  const local = new Map<string, LocalDeck>();
  for (const d of input.local) if (d.syncId && !local.has(d.syncId)) local.set(d.syncId, d);
  const spare = new Map<string, string[]>();
  for (const [id, d] of Object.entries(remote.decks)) {
    if (local.has(id) || id in removed) continue;
    const key = `${d.name}\n${recipeText(d)}`;
    spare.set(key, [...(spare.get(key) ?? []), id]);
  }
  for (const d of input.local) {
    if (d.syncId && local.get(d.syncId) === d) continue;
    const syncId = spare.get(`${d.name}\n${recipeText(d)}`)?.shift() ?? newId();
    plan.assign.push({ id: d.id, syncId });
    local.set(syncId, d);
  }

  const addCopy = (d: SyncDeckData) => {
    const copy = copyOf(d);
    const syncId = newId();
    plan.upserts.push({ syncId, data: copy });
    plan.copies.push(copy.name);
    plan.doc.decks[syncId] = copy;
    plan.push = true;
  };
  const sendLocal = (id: string, d: SyncDeckData) => {
    plan.doc.decks[id] = deckDataOf(d);
    delete plan.doc.deleted[id];
    plan.pushed.push(id);
    plan.push = true;
  };

  for (const id of new Set([...local.keys(), ...Object.keys(remote.decks)])) {
    let L = local.get(id);
    const R = remote.decks[id];
    const B = L?.base ?? null;
    // 別のタブで消したデッキが、このタブにだけ残っている場合。
    if (L && id in removed && B && deckHash(L) === B.l) {
      plan.deletes.push(id);
      L = undefined;
    }
    if (L && R) {
      const hl = deckHash(L);
      const hr = deckHash(R);
      if (hl === hr) continue;
      if (B && hl === B.l && hr === B.r && !input.retryPartial) continue;
      if (B && hl === B.l) plan.upserts.push({ syncId: id, data: R });
      else if (B && hr === B.r) sendLocal(id, L);
      else {
        // レシピもメモも同じ（名前などだけの違い）なら、控えは作らない。
        const keepBoth = recipeText(L) !== recipeText(R) || L.note !== R.note;
        if (time(L) >= time(R)) {
          sendLocal(id, L);
          plan.resolved.push(id);
          if (keepBoth) addCopy(R);
        } else {
          plan.upserts.push({ syncId: id, data: R });
          if (keepBoth) addCopy(L);
        }
      }
    } else if (L) {
      if (id in remote.deleted && B && deckHash(L) === B.l) plan.deletes.push(id);
      else sendLocal(id, L);
    } else if (R) {
      const gone = removed[id];
      if (gone && (gone.r === "" || deckHash(R) === gone.r)) {
        delete plan.doc.decks[id];
        plan.doc.deleted[id] = gone.at;
        plan.push = true;
      } else {
        plan.upserts.push({ syncId: id, data: R });
      }
    }
  }

  // 欲しいものリスト（カードごと）
  const mine = new Map(input.wish.map((w) => [String(w.cardId), w]));
  const next = new Map(mine);
  let wishChanged = false;
  for (const key of new Set([...mine.keys(), ...Object.keys(remote.wish)])) {
    const L = mine.get(key);
    const R = remote.wish[key];
    const B = wishBase[key];
    const hl = L && wishHash(L);
    const hr = R && wishHash(R);
    if (hl === hr) continue;
    if (R && (hl === B || (!L && hr !== B))) {
      next.set(key, R);
      wishChanged = true;
    } else if (!R && L && hl === B) {
      next.delete(key);
      wishChanged = true;
    } else {
      if (L) plan.doc.wish[key] = L;
      else delete plan.doc.wish[key];
      plan.push = true;
    }
  }
  if (wishChanged) plan.wish = [...next.values()].sort((a, b) => a.addedAt - b.addedAt);
  return plan;
}
