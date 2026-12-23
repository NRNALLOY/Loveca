// Drizzle schema for the ラブカ deck builder.
//
// `cards` mirrors the official card list (one row per printing, keyed by the
// official card id) plus derived fields computed at sync time: group from the
// card-number prefix, role tags parsed from the card text, and the current
// ラブカポイント value. `decks`/`deck_cards` are the user's own decks.

import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const cards = sqliteTable("cards", {
  /** Official card id from the card-list API. */
  id: integer("id").primaryKey(),
  cardNumber: text("card_number").notNull(),
  /** Card number with the rarity suffix stripped; printings of one gameplay card share it. */
  baseNumber: text("base_number").notNull(),
  name: text("name").notNull(),
  /** メンバー / ライブ / エネルギー */
  kind: text("kind").notNull(),
  rare: text("rare").notNull().default(""),
  expansion: text("expansion").notNull().default(""),
  expansionName: text("expansion_name").notNull().default(""),
  /** Frame color as printed (桃/赤/黄/緑/青/紫/水/橙/白…). */
  color: text("color").notNull().default(""),
  /** Raw cost field: a number for members, an icon label (ドロー等) or "-" for lives. */
  costText: text("cost_text").notNull().default(""),
  cost: integer("cost"),
  /** Member blade count. */
  blade: integer("blade"),
  /** Blade-heart label, e.g. 青1 / ALL1 / 無2 ("-" = none). Lives from the list API attack field; members resolved from the official detail at sync (one call per base number). */
  bladeHeart: text("blade_heart").notNull().default(""),
  /** Hearts as JSON [無,桃,赤,黄,緑,青,紫]: provided (member) / required (live). */
  hearts: text("hearts").notNull().default("[0,0,0,0,0,0,0]"),
  heartText: text("heart_text").notNull().default(""),
  text: text("text").notNull().default(""),
  /** Picture path under the official card-image base. */
  picture: text("picture").notNull().default(""),
  /** μ's / Aqours / 虹ヶ咲 / Liella! / 蓮ノ空 / シリーズ共通 … derived from prefix. */
  groupName: text("group_name").notNull().default(""),
  /** Role tags parsed from the text, JSON string array. */
  tags: text("tags").notNull().default("[]"),
  /** Groups/units the text references, JSON string array. */
  refs: text("refs").notNull().default("[]"),
  /** ラブカポイント (0 = unrestricted). */
  points: integer("points").notNull().default(0),
  /** Unit (Printemps / CYaRon！ / スリーズブーケ …) from the official detail; "" = no unit. */
  unitName: text("unit_name").notNull().default(""),
  /** Live card score (0-10) from the official detail; null for non-lives / not yet synced. */
  liveScore: integer("live_score"),
  /** 1 once unit/score have been resolved from the official detail (unit may legitimately be ""). */
  detailSynced: integer("detail_synced").notNull().default(0),
  /** Cached official detail (work/unit/blade heart), JSON or null. */
  detail: text("detail"),
});

export const decks = sqliteTable("decks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  groupName: text("group_name").notNull().default(""),
  note: text("note").notNull().default(""),
  /** Deck Log (デッキログ) deck code this deck was imported from / issued as; "" = none. */
  deckCode: text("deck_code").notNull().default(""),
  /** When deckCode was imported/issued; edits after this diverge from the code's snapshot. */
  deckCodeIssuedAt: integer("deck_code_issued_at", { mode: "timestamp_ms" }),
  /** 端末をまたいで同じデッキを見分ける番号（共通のデッキ置き場用）。"" = まだ付いていない。 */
  syncId: text("sync_id").notNull().default(""),
  /** 前回そろえたときの内容の印 "端末側|置き場側"。 */
  syncBase: text("sync_base").notNull().default(""),
  /** Manually chosen key card (cards.id); null = automatic selection. */
  keyCardId: integer("key_card_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const deckCards = sqliteTable(
  "deck_cards",
  {
    deckId: integer("deck_id").notNull(),
    cardId: integer("card_id").notNull(),
    count: integer("count").notNull(),
  },
  (t) => [primaryKey({ columns: [t.deckId, t.cardId] })],
);
