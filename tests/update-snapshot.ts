// Explicit snapshot maintenance only; tests never run this file.
//
//   bun run test:update-snapshot
//     Rebuild classification-snapshot.json from the stored catalog fixture.
//
//   bun run test:update-snapshot -- --from-db
//     First refresh catalog.json and deck-15th-mizugen.json from app.db
//     opened read-only, then rebuild the snapshot. This does not run the
//     official sync and does not write decks or catalog rows.

import { Database } from "bun:sqlite";
import type { AbilityCardLike } from "../client/src/abilityParser";
import {
  buildClassificationSnapshot,
  type CatalogFixture,
  type DeckFixture,
} from "./classification";

const REPRESENTATIVE_RULE =
  "エネルギー以外を公式カタログ順（保存済みid昇順）に並べ、baseNumberごとに最初の印刷を代表とする";
const catalogPath = new URL("./fixtures/catalog.json", import.meta.url);
const deckPath = new URL("./fixtures/deck-15th-mizugen.json", import.meta.url);
const snapshotPath = new URL(
  "./fixtures/classification-snapshot.json",
  import.meta.url,
);

interface CardRow {
  id: number;
  cardNumber: string;
  baseNumber: string;
  name: string;
  kind: string;
  groupName: string;
  unitName: string;
  cost: number | null;
  costText: string;
  blade: number | null;
  liveScore: number | null;
  hearts: string;
  bladeHeart: string;
  text: string;
}

function toFixtureCard(row: CardRow): AbilityCardLike {
  return {
    id: row.id,
    cardNumber: row.cardNumber,
    baseNumber: row.baseNumber,
    name: row.name,
    kind: row.kind,
    groupName: row.groupName,
    unitName: row.unitName,
    cost: row.cost,
    costText: row.costText,
    blade: row.blade,
    liveScore: row.liveScore,
    hearts: JSON.parse(row.hearts) as number[],
    bladeHeart: row.bladeHeart,
    text: row.text,
  };
}

function formatCatalog(catalog: CatalogFixture): string {
  return [
    "{",
    `  "version": ${catalog.version},`,
    `  "representativeRule": ${JSON.stringify(catalog.representativeRule)},`,
    '  "cards": [',
    ...catalog.cards.map(
      (card, index) =>
        `    ${JSON.stringify(card)}${index + 1 < catalog.cards.length ? "," : ""}`,
    ),
    "  ]",
    "}",
    "",
  ].join("\n");
}

function formatDeck(deck: DeckFixture): string {
  return [
    "{",
    `  "version": ${deck.version},`,
    `  "name": ${JSON.stringify(deck.name)},`,
    '  "entries": [',
    ...deck.entries.map(
      (entry, index) =>
        `    ${JSON.stringify(entry)}${index + 1 < deck.entries.length ? "," : ""}`,
    ),
    "  ]",
    "}",
    "",
  ].join("\n");
}

function formatSnapshot(
  snapshot: ReturnType<typeof buildClassificationSnapshot>,
): string {
  return [
    "{",
    `  "version": ${snapshot.version},`,
    `  "representativeRule": ${JSON.stringify(snapshot.representativeRule)},`,
    `  "cards": ${snapshot.cards},`,
    `  "abilities": ${snapshot.abilities},`,
    `  "auto": ${snapshot.auto},`,
    `  "partial": ${snapshot.partial},`,
    `  "manual": ${snapshot.manual},`,
    `  "auditIssues": ${snapshot.auditIssues},`,
    '  "entries": [',
    ...snapshot.entries.map(
      (entry, index) =>
        `    ${JSON.stringify(entry)}${index + 1 < snapshot.entries.length ? "," : ""}`,
    ),
    "  ]",
    "}",
    "",
  ].join("\n");
}

const CARD_COLUMNS = `
  id,
  card_number AS cardNumber,
  base_number AS baseNumber,
  name,
  kind,
  group_name AS groupName,
  unit_name AS unitName,
  cost,
  cost_text AS costText,
  blade,
  live_score AS liveScore,
  hearts,
  blade_heart AS bladeHeart,
  text
`;

async function refreshFixturesFromDb(): Promise<CatalogFixture> {
  const db = new Database(new URL("../app.db", import.meta.url).pathname, {
    readonly: true,
  });
  try {
    const rows = db
      .query(`SELECT ${CARD_COLUMNS} FROM cards ORDER BY id ASC`)
      .all() as CardRow[];
    const seen = new Set<string>();
    const cards: AbilityCardLike[] = [];
    for (const row of rows) {
      if (row.kind === "エネルギー" || seen.has(row.baseNumber)) continue;
      seen.add(row.baseNumber);
      cards.push(toFixtureCard(row));
    }
    const catalog: CatalogFixture = {
      version: 1,
      representativeRule: REPRESENTATIVE_RULE,
      cards,
    };

    const deckRow = db
      .query("SELECT id, name FROM decks WHERE name = ?")
      .get("15th 水限") as { id: number; name: string } | null;
    if (!deckRow) throw new Error("保存デッキ「15th 水限」が見つかりません");
    const entryRows = db
      .query(
        `SELECT ${CARD_COLUMNS.split(",")
          .map((column) => `c.${column.trim()}`)
          .join(", ")}, dc.count AS count
         FROM deck_cards dc
         JOIN cards c ON c.id = dc.card_id
         WHERE dc.deck_id = ?
         ORDER BY c.id ASC`,
      )
      .all(deckRow.id) as Array<CardRow & { count: number }>;
    const deck: DeckFixture = {
      version: 1,
      name: deckRow.name,
      entries: entryRows.map((row) => ({
        count: row.count,
        card: toFixtureCard(row),
      })),
    };

    await Bun.write(catalogPath, formatCatalog(catalog));
    await Bun.write(deckPath, formatDeck(deck));
    return catalog;
  } finally {
    db.close();
  }
}

const catalog = process.argv.includes("--from-db")
  ? await refreshFixturesFromDb()
  : ((await Bun.file(catalogPath).json()) as CatalogFixture);
const snapshot = buildClassificationSnapshot(catalog);
await Bun.write(snapshotPath, formatSnapshot(snapshot));
console.log(
  `classification snapshot: cards=${snapshot.cards} abilities=${snapshot.abilities} ` +
    `auto=${snapshot.auto} partial=${snapshot.partial} manual=${snapshot.manual} ` +
    `auditIssues=${snapshot.auditIssues}`,
);
