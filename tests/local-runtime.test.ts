// ブラウザ内サーバー役（sql.js + 既存のアクション）が、
// 検索・デッキ作成・バックアップ復元を正しくこなせるかの確認。
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import initSqlJs from "sql.js";
import * as schema from "../server/src/schema";
import catalog from "./fixtures/catalog.json";
import { createLocalRuntime } from "../client/src/local/core";
import { createMemoryBlobs } from "../server/src/memory-blobs";
import { openCatalogDb } from "../scripts/catalog-lib";

async function makeCatalogBytes(): Promise<Uint8Array> {
  const dir = mkdtempSync(join(tmpdir(), "loveca-"));
  const path = join(dir, "catalog.db");
  const { sqlite, db } = openCatalogDb(path);
  const rows = catalog.cards.map((c) => ({
    id: c.id,
    cardNumber: c.cardNumber,
    baseNumber: c.baseNumber,
    name: c.name,
    kind: c.kind,
    groupName: c.groupName,
    unitName: c.unitName ?? "",
    cost: c.cost,
    costText: c.costText,
    blade: c.blade,
    liveScore: c.liveScore,
    hearts: JSON.stringify(c.hearts),
    bladeHeart: c.bladeHeart,
    text: c.text,
    detailSynced: 1,
  }));
  for (let i = 0; i < rows.length; i += 50) {
    db.insert(schema.cards).values(rows.slice(i, i + 50)).run();
  }
  sqlite.close();
  const bytes = new Uint8Array(readFileSync(path));
  rmSync(dir, { recursive: true, force: true });
  return bytes;
}

describe("ブラウザ内サーバー役", () => {
  test("検索・デッキ作成・編集・バックアップ復元", async () => {
    const SQL = await initSqlJs();
    const bytes = await makeCatalogBytes();
    const blobs = createMemoryBlobs();
    let invalidated = 0;
    const rt = createLocalRuntime({
      SQL,
      catalogBytes: bytes,
      blobs,
      invalidate: () => {
        invalidated += 1;
      },
    });

    const state0 = (await rt.call("getState", {})) as any;
    expect(state0.totalCards).toBe(catalog.cards.length);
    expect(state0.decks).toEqual([]);

    const found = (await rt.call("searchCards", { keyword: "上原歩夢" })) as any;
    expect(found.cards.length).toBeGreaterThan(0);
    expect(
      found.cards.every((c: any) => JSON.stringify(c).includes("上原歩夢")),
    ).toBe(true);

    const imgs = (await rt.call("getCardImages", {
      ids: [found.cards[0].id],
      size: "small",
    })) as any;
    expect(imgs.images).toHaveLength(1);

    const members = catalog.cards.filter((c) => c.kind === "メンバー").slice(0, 3);
    const created = (await rt.call("createDeck", {
      name: "テストデッキ",
      entries: members.map((m) => ({ cardId: m.id, count: 2 })),
    })) as any;
    expect(created.name).toBe("テストデッキ");
    const deck = (await rt.call("getDeck", { id: created.id })) as any;
    expect(deck.entries.reduce((a: number, e: any) => a + e.count, 0)).toBe(6);

    await rt.call("updateDeckContents", {
      deckId: created.id,
      entries: members.map((m) => ({ cardId: m.id, count: 4 })),
      note: "メモ",
    });
    const state1 = (await rt.call("getState", {})) as any;
    expect(state1.decks).toHaveLength(1);
    expect(state1.decks[0].memberCount).toBe(12);
    expect(state1.deckBackup).not.toBeNull();
    expect(invalidated).toBeGreaterThan(0);

    // ページを開き直した想定: カードだけ入った新しいDB + 残っているバックアップ
    const rt2 = createLocalRuntime({
      SQL,
      catalogBytes: bytes,
      blobs,
      invalidate: () => {},
    });
    const fresh = (await rt2.call("getState", {})) as any;
    expect(fresh.decks).toEqual([]);
    expect(fresh.deckBackup).not.toBeNull();
    const backupText = await (await fetch(fresh.deckBackup.url)).text();
    const restored = (await rt2.call("restoreDeckBackup", {
      backup: backupText,
    })) as any;
    expect(restored.restored).toBe(1);
    expect(restored.restoredNames).toEqual(["テストデッキ"]);
    const after = (await rt2.call("getState", {})) as any;
    expect(after.decks).toHaveLength(1);
    expect(after.decks[0].memberCount).toBe(12);

    const dup = (await rt2.call("duplicateDeck", {
      id: after.decks[0].id,
      name: "コピー",
    })) as any;
    await rt2.call("deleteDeck", { id: after.decks[0].id });
    const last = (await rt2.call("getState", {})) as any;
    expect(last.decks.map((d: any) => d.name)).toEqual(["コピー"]);
    expect(typeof dup.id).toBe("number");
  });

  test("カード番号の貼り付け取り込みと、画像URLは公式サイトの住所", async () => {
    const SQL = await initSqlJs();
    const bytes = await makeCatalogBytes();
    const rt = createLocalRuntime({
      SQL,
      catalogBytes: bytes,
      blobs: createMemoryBlobs(),
      invalidate: () => {},
    });
    const [m1, m2] = catalog.cards.filter((c) => c.kind === "メンバー");
    expect(m1 && m2).toBeTruthy();
    const imported = (await rt.call("importDeck", {
      name: "貼り付けデッキ",
      text: `${m1!.cardNumber} 3枚\n${m2!.cardNumber} 2\nXX-0000-ZZ 4`,
    })) as any;
    expect(imported.imported).toBe(5);
    expect(imported.unmatched).toEqual(["XX-0000-ZZ 4"]);
    expect("imagesReady" in imported).toBe(false);
    const state = (await rt.call("getState", {})) as any;
    expect(state.decks.map((d: any) => d.name)).toEqual(["貼り付けデッキ"]);

    // 画像: 絵の登録があるカードは縮小版の住所（と予備の公式住所）、無いカードは null。
    rt.db
      .update(schema.cards)
      .set({ picture: "test/sample 1.png" })
      .where(eq(schema.cards.id, m1!.id))
      .run();
    const out = (await rt.call("getCardImages", {
      ids: [m1!.id, m2!.id],
      size: "large",
    })) as any;
    expect(out.images).toEqual([
      {
        id: m1!.id,
        url: "./img/384/test_sample_1.webp",
        fallbackUrl:
          "https://llofficial-cardgame.com/wordpress/wp-content/images/cardlist/test/sample%201.png",
      },
      { id: m2!.id, url: null, fallbackUrl: null },
    ]);
  });
});

describe("縮小画像の名前", () => {
  test("サイズごとの住所と、記号の置き換え", async () => {
    const { thumbKey, thumbPath } = await import("../server/src/image-keys");
    expect(thumbKey("PBLS02/PL!S-pb2-000-R.png")).toBe("PBLS02_PL_S-pb2-000-R.webp");
    expect(thumbPath("a/b c.png", "small")).toBe("./img/192/a_b_c.webp");
    expect(thumbPath("a/b c.png", "medium")).toBe("./img/256/a_b_c.webp");
  });
});
