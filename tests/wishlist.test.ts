import { describe, expect, test } from "bun:test";
import { mergeWishItems, migrateOldBuyList, sanitizeItems } from "../client/src/local/wishlist";

describe("欲しいものリスト: 旧データの移しかえ", () => {
  test("同じカードが複数のデッキにあれば、枚数を合計して1行にする", () => {
    const items = migrateOldBuyList({ "1": { "10": 2, "11": 1 }, "2": { "10": 3 } }, 1000);
    expect(items.map((i) => [i.cardId, i.qty]).sort()).toEqual([
      [10, 5],
      [11, 1],
    ]);
    expect(items.every((i) => !i.checked && i.memo === "")).toBe(true);
  });
  test("壊れた行は捨て、空でも落ちない", () => {
    expect(migrateOldBuyList({}, 0)).toEqual([]);
    expect(migrateOldBuyList({ "1": { x: 2, "5": 0, "6": -1, "7": 2 } }, 0).map((i) => i.cardId)).toEqual([7]);
  });
});

describe("欲しいものリスト: バックアップ", () => {
  test("読み込みは、すでにあるカードを上書きしない", () => {
    const local = sanitizeItems([{ cardId: 1, qty: 2, checked: true, memo: "A", addedAt: 1 }]);
    const incoming = sanitizeItems([
      { cardId: 1, qty: 9, checked: false, memo: "B", addedAt: 2 },
      { cardId: 2, qty: 1, checked: false, memo: "", addedAt: 3 },
    ]);
    const { items, added } = mergeWishItems(local, incoming);
    expect(added).toBe(1);
    expect(items.find((i) => i.cardId === 1)).toMatchObject({ qty: 2, memo: "A", checked: true });
    expect(items.map((i) => i.cardId)).toEqual([1, 2]);
  });
  test("sanitize: 不正な値を除き、枚数に上限を付ける", () => {
    const items = sanitizeItems([
      { cardId: 1, qty: 500 },
      { cardId: "x", qty: 1 },
      { cardId: 3, qty: 0 },
      null,
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]!.qty).toBe(99);
  });
});
