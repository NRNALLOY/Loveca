// カード画像の縮小版（WebP）を作る。
//   bun run images
// 公式サイトの画像（1枚約430KB）を、幅192/256/384pxの軽い画像にして .cache/img に保存する。
// すでにあるものは作り直さない（毎日の実行では新しいカードだけ処理する）。
// 失敗した画像は飛ばす（その画像は画面側が公式の画像を表示するので困らない）。
import sharp from "sharp";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { THUMB_WIDTHS, thumbKey } from "../server/src/image-keys";

const root = join(import.meta.dir, "..");
const outRoot = join(root, ".cache", "img");
const IMAGE_BASE =
  process.env.IMAGE_BASE_URL ?? "https://llofficial-cardgame.com/wordpress/wp-content/images/cardlist/";
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const QUALITY: Record<number, number> = { 192: 72, 256: 75, 384: 78 };
const CONCURRENCY = 6;
// 1回の実行で処理する最大枚数（初回は何回かに分けて作る。時間切れ防止）。
const MAX_PER_RUN = Number(process.env.IMAGES_MAX ?? 1200);

const widths = Object.values(THUMB_WIDTHS);
for (const w of widths) mkdirSync(join(outRoot, String(w)), { recursive: true });

const db = new Database(join(root, "public", "data", "catalog.db"), { readonly: true });
const pictures = (
  db.query("select distinct picture from cards where picture is not null and picture != ''").all() as {
    picture: string;
  }[]
).map((r) => r.picture);

const todo = pictures.filter((p) =>
  widths.some((w) => !existsSync(join(outRoot, String(w), thumbKey(p)))),
);
console.log(`カード画像 ${pictures.length} 枚中、未作成 ${todo.length} 枚`);
const batch = todo.slice(0, MAX_PER_RUN);

async function download(picture: string): Promise<Uint8Array> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(IMAGE_BASE + encodeURI(picture), {
        headers: { "User-Agent": UA, Referer: "https://llofficial-cardgame.com/cardlist/" },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    } catch (error) {
      lastError = error;
      await Bun.sleep(600 * attempt);
    }
  }
  throw lastError;
}

let added = 0;
let failed = 0;
let next = 0;
async function worker() {
  while (next < batch.length) {
    const picture = batch[next++]!;
    try {
      const source = await download(picture);
      for (const w of widths) {
        const out = await sharp(source).resize({ width: w }).webp({ quality: QUALITY[w] ?? 75 }).toBuffer();
        await Bun.write(join(outRoot, String(w), thumbKey(picture)), out);
      }
      added++;
    } catch (error) {
      failed++;
      if (failed <= 10) console.warn(`  失敗: ${picture} (${String(error)})`);
    }
    if ((added + failed) % 100 === 0) console.log(`  進行 ${added + failed}/${batch.length}`);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
console.log(`作成 ${added} 枚 / 失敗 ${failed} 枚 / 残り ${Math.max(0, todo.length - batch.length)} 枚`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `added=${added}\n`);
