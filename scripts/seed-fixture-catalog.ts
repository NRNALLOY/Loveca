// 【開発確認用】公式サイトに接続できない環境で動作確認するために、
// tests/fixtures/catalog.json から仮のカードデータを作る。本番では使わない。
//   bun scripts/seed-fixture-catalog.ts [出力先フォルダ]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as schema from "../server/src/schema";
import catalog from "../tests/fixtures/catalog.json";
import { cardCount, catalogHash, openCatalogDb } from "./catalog-lib";

const outDir = process.argv[2] ?? join(import.meta.dir, "..", ".dev-data");
mkdirSync(outDir, { recursive: true });
const dbPath = join(outDir, "catalog.db");
rmSync(dbPath, { force: true });
const { sqlite, db } = openCatalogDb(dbPath);

type FixtureCard = (typeof catalog.cards)[number];
const rows = catalog.cards.map((c: FixtureCard) => ({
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
const hash = catalogHash(sqlite);
const total = cardCount(sqlite);
sqlite.close();
writeFileSync(
  join(outDir, "catalog-meta.json"),
  JSON.stringify({ hash, generatedAt: new Date().toISOString(), totalCards: total }) + "\n",
);
console.log(`仮データを作成: ${total}枚 → ${outDir}`);
