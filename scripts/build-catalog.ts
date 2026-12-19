// 公式サイトからカードリストを取得して、ブラウザ用のカードデータ
// （public/data/catalog.db と catalog-meta.json）を作る・更新する。
//
//   bun run catalog
//
// ・前回のデータがあれば引き継ぎ、新しいカードの分だけ詳細を取りに行く
// ・取得に失敗したときは、今あるデータを一切変更しない
// ・内容が前回と同じなら、ファイルを書き換えない（無駄な更新履歴を作らない）

import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Actions } from "../server/src/actions";
import { refreshOptions } from "../server/src/sdk";
import { cardCount, catalogHash, makeCtx, openCatalogDb } from "./catalog-lib";

const outDir = join(import.meta.dir, "..", "public", "data");
const dbPath = join(outDir, "catalog.db");
const metaPath = join(outDir, "catalog-meta.json");
const workPath = join(outDir, "catalog.work.db");

mkdirSync(outDir, { recursive: true });
rmSync(workPath, { force: true });
const previousMeta = existsSync(metaPath)
  ? (JSON.parse(readFileSync(metaPath, "utf8")) as { hash: string; totalCards: number })
  : null;
if (existsSync(dbPath)) copyFileSync(dbPath, workPath);

// 初回は詳細の取得に時間がかかるため、制限時間を長めにする。
refreshOptions.timeoutMs = 45 * 60 * 1000;

const { sqlite, db } = openCatalogDb(workPath);
const ctx = makeCtx(sqlite, db);

console.log("公式サイトからカードリストを取得します…");
const result = (await Actions.syncCards.handler(ctx, {})) as {
  status: { state: string; lastError: string | null };
  totalCards: number;
};

if (result.status.state !== "ok") {
  console.error("取得に失敗しました。既存のデータはそのまま残します。");
  console.error(result.status.lastError ?? "(理由不明)");
  sqlite.close();
  rmSync(workPath, { force: true });
  process.exit(1);
}

const total = cardCount(sqlite);
if (previousMeta && total < previousMeta.totalCards * 0.8) {
  console.error(
    `カード数が大きく減っています（${previousMeta.totalCards} → ${total}）。異常とみなして中止します。`,
  );
  sqlite.close();
  rmSync(workPath, { force: true });
  process.exit(1);
}

const hash = catalogHash(sqlite);
if (previousMeta && previousMeta.hash === hash) {
  console.log(`変更なし（${total}枚）。ファイルは更新しません。`);
  sqlite.close();
  rmSync(workPath, { force: true });
  process.exit(0);
}

// 容量を小さくして書き出す。
sqlite.run("DELETE FROM deck_cards");
sqlite.run("DELETE FROM decks");
sqlite.close();
const compact = new Database(workPath);
compact.run("VACUUM");
compact.close();
renameSync(workPath, dbPath);
writeFileSync(
  metaPath,
  JSON.stringify({ hash, generatedAt: new Date().toISOString(), totalCards: total }, null, 2) + "\n",
);
console.log(`更新しました: ${total}枚（前回: ${previousMeta?.totalCards ?? "なし"}）`);
