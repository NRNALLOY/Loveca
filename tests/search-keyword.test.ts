// Regression tests for the catalog keyword search (searchCards).
//
// Bug (reported 2026-12-18): searching 「ミア」 returned 314 cards instead
// of the 22 ミア・テイラー cards. Cause: the keyword haystack included the
// product / set name (expansionName), and 「プレミアムブースター」
// contains the substring 「ミア」 (プ・レ・**ミア**・ム), so every
// premium-booster card matched a name search for an unrelated member.
//
// Fix: cardMatchesKeyword (server/src/actions.ts) matches only the card's
// own fields — name, card number, card text, group name, unit name, role
// tags, blade heart, heart colors/counts, live score — and never the
// product/set name. Verified against the stored catalog (app.db) at fix
// time: 「ミア」 314 hits before → 22 hits after, all ミア・テイラー.
//
// Run with the rest of the baseline: bun test tests/

import { describe, expect, test } from "bun:test";
import {
  cardMatchesKeyword,
  type KeywordSearchTarget,
} from "../server/src/actions";
import { unknownWordsOf } from "../server/src/kana-readings";
import type { CatalogFixture } from "./classification";
import catalogJson from "./fixtures/catalog.json";

const catalog = catalogJson as unknown as CatalogFixture;

function target(
  overrides: Partial<KeywordSearchTarget> = {},
): KeywordSearchTarget {
  return {
    name: "高坂穂乃果",
    cardNumber: "PL!-pb1-001-N",
    text: "",
    groupName: "μ's",
    unitName: "Printemps",
    bladeHeart: "-",
    liveScore: null,
    hearts: [0, 0, 0, 0, 0, 0, 0],
    tags: [],
    ...overrides,
  };
}

describe("keyword search: ミア regression", () => {
  test("root cause: プレミアム contains the substring ミア", () => {
    // This is why the product/set name must stay out of the haystack.
    expect("プレミアム".includes("ミア")).toBe(true);
    expect("プレミアムブースター ラブライブ！".includes("ミア")).toBe(true);
  });

  test("a premium-booster card with no ミア in its own fields does not match", () => {
    // 高坂穂乃果 PL!-pb1-001 is a プレミアムブースター card; only its
    // (unsearched) product name contained ミア.
    expect(cardMatchesKeyword(target(), "ミア")).toBe(false);
  });

  test("ミア・テイラー herself matches by name", () => {
    const mia = target({
      name: "ミア・テイラー",
      cardNumber: "PL!N-bp3-011-R",
      groupName: "虹ヶ咲",
      unitName: "R3BIRTH",
    });
    expect(cardMatchesKeyword(mia, "ミア")).toBe(true);
    expect(cardMatchesKeyword(mia, "テイラー")).toBe(true);
    expect(cardMatchesKeyword(mia, "ミア・テイラー")).toBe(true);
  });

  test("a card whose text references ミア still matches (effect search kept)", () => {
    const referencing = target({
      name: "エマ・ヴェルデ",
      text: "自分のステージに「ミア・テイラー」がいる場合、スコアを＋1する。",
    });
    expect(cardMatchesKeyword(referencing, "ミア")).toBe(true);
  });

  test("fixture catalog: ミア returns exactly the ミア・テイラー cards", () => {
    const hits = catalog.cards.filter((card) =>
      cardMatchesKeyword(
        {
          name: card.name,
          cardNumber: card.cardNumber,
          text: card.text,
          groupName: card.groupName,
          unitName: card.unitName,
          bladeHeart: card.bladeHeart,
          liveScore: card.liveScore,
          hearts: card.hearts,
          tags: [],
        },
        "ミア",
      ),
    );
    expect(hits.length).toBe(22);
    expect(new Set(hits.map((card) => card.name))).toEqual(
      new Set(["ミア・テイラー"]),
    );
  });
});

describe("keyword search: other fields keep working", () => {
  test("card number, group and unit are searchable", () => {
    const mia = target({
      name: "ミア・テイラー",
      cardNumber: "PL!N-bp3-011-R",
      groupName: "虹ヶ咲",
      unitName: "R3BIRTH",
    });
    expect(cardMatchesKeyword(mia, "PL!N-bp3-011")).toBe(true);
    expect(cardMatchesKeyword(mia, "虹ヶ咲")).toBe(true);
    expect(cardMatchesKeyword(mia, "R3BIRTH")).toBe(true);
    // Case-insensitive: the pre-fix haystack lowercased only its last
    // segment, so lowercase Latin keywords never matched card numbers.
    expect(cardMatchesKeyword(mia, "pl!n-bp3-011")).toBe(true);
    expect(cardMatchesKeyword(mia, "r3birth")).toBe(true);
  });

  test("role tags, blade heart, heart words and live score are searchable", () => {
    const live = target({
      name: "テストライブ",
      bladeHeart: "青1",
      liveScore: 3,
      hearts: [0, 2, 0, 0, 0, 0, 0],
      tags: ["ドロー"],
    });
    expect(cardMatchesKeyword(live, "ドロー")).toBe(true);
    expect(cardMatchesKeyword(live, "青1")).toBe(true);
    expect(cardMatchesKeyword(live, "桃ハート2")).toBe(true);
    expect(cardMatchesKeyword(live, "スコア3")).toBe(true);
    expect(cardMatchesKeyword(live, "スコア4")).toBe(false);
  });

  test("multiple words are ANDed; blank keyword matches everything", () => {
    const mia = target({ name: "ミア・テイラー", groupName: "虹ヶ咲" });
    expect(cardMatchesKeyword(mia, "ミア 虹ヶ咲")).toBe(true);
    expect(cardMatchesKeyword(mia, "ミア 穂乃果")).toBe(false);
    expect(cardMatchesKeyword(mia, "")).toBe(true);
    expect(cardMatchesKeyword(mia, "  ")).toBe(true);
  });
});

describe("keyword search: 空白入りの名前", () => {
  const you = target({ name: "渡辺 曜", groupName: "Aqours", unitName: "CYaRon！" });

  test("「渡辺 曜」は、空白なし・半角空白・全角空白のどれでも見つかる", () => {
    for (const keyword of ["渡辺曜", "渡辺 曜", "渡辺　曜"]) {
      expect(cardMatchesKeyword(you, keyword)).toBe(true);
    }
  });

  test("空白なしの名前は、空白を入れて検索しても見つかる", () => {
    expect(cardMatchesKeyword(target({ name: "高海千歌" }), "高海 千歌")).toBe(true);
  });

  test("効果文の中の名前・英語の曲名も、空白なしで見つかる", () => {
    expect(cardMatchesKeyword(target({ text: "「渡辺 曜」がいる場合" }), "渡辺曜")).toBe(true);
    expect(cardMatchesKeyword(target({ name: "Snow halation" }), "snowhalation")).toBe(true);
  });

  test("別々の項目がつながって、無関係なカードに一致することはない", () => {
    expect(cardMatchesKeyword(you, "曜aqours")).toBe(false);
    expect(cardMatchesKeyword(you, "曜cyaron")).toBe(false);
  });
});

describe("keyword search: 英語の名前をカタカナで検索", () => {
  const song = (name: string) => target({ name, groupName: "Aqours", unitName: "" });

  test("曲名をカタカナ・ひらがな・途中の単語から見つけられる", () => {
    const snow = song("Snow halation");
    for (const keyword of ["スノーハレーション", "スノー ハレーション", "すのーはれーしょん", "スノハレ", "ハレーション"]) {
      expect(cardMatchesKeyword(snow, keyword)).toBe(true);
    }
    expect(cardMatchesKeyword(song("恋になりたいAQUARIUM"), "恋になりたいアクアリウム")).toBe(true);
    expect(cardMatchesKeyword(song("MIRAI TICKET"), "ミライチケット")).toBe(true);
    expect(cardMatchesKeyword(song("MY舞☆TONIGHT"), "マイ舞トゥナイト")).toBe(true);
  });

  test("伸ばし棒・小さい文字などの書き方の違いは気にしない", () => {
    for (const keyword of ["ハッピーパーティートレイン", "ハッピーパーティトレイン", "ハッピパーティートレイン"]) {
      expect(cardMatchesKeyword(song("HAPPY PARTY TRAIN"), keyword)).toBe(true);
    }
    for (const keyword of ["ミラクルウェーブ", "ミラクルウェイブ"]) {
      expect(cardMatchesKeyword(song("MIRACLE WAVE"), keyword)).toBe(true);
    }
  });

  test("ユニット名・グループ名もカタカナで見つけられる", () => {
    const you = target({ name: "渡辺 曜", groupName: "Aqours", unitName: "CYaRon！" });
    expect(cardMatchesKeyword(you, "シャロン")).toBe(true);
    expect(cardMatchesKeyword(you, "アクア 渡辺曜")).toBe(true);
    expect(cardMatchesKeyword(target(), "ミューズ")).toBe(true);
    expect(cardMatchesKeyword(target(), "アクア")).toBe(false);
  });

  test("単語の途中や1文字では一致させない（無関係なカードを混ぜない）", () => {
    expect(cardMatchesKeyword(song("Snow halation"), "レーション")).toBe(false);
    expect(cardMatchesKeyword(song("Snow halation"), "ス")).toBe(false);
    expect(cardMatchesKeyword(target({ unitName: "KALEIDOSCORE" }), "スコア")).toBe(false);
  });

  test("登録済みの単語だけでできた新しい曲名も見つけられる", () => {
    expect(cardMatchesKeyword(song("Dream Party Night"), "ドリームパーティーナイト")).toBe(true);
    expect(cardMatchesKeyword(song("Xyzzy Party"), "パーティー")).toBe(true);
  });

  test("テスト用カタログの英語名は、すべて読みが登録されている", () => {
    const missing = catalog.cards
      .filter((c) => c.kind !== "エネルギー")
      .flatMap((c) => [c.name, c.unitName, c.groupName].flatMap(unknownWordsOf));
    expect([...new Set(missing)]).toEqual([]);
  });
});
