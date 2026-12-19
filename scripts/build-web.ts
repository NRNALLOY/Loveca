// 公開用のファイル一式（dist/）を作る。
//   bun run build
// dist/ の中身をそのまま無料のホームページ置き場（GitHub Pages など）に置けば動く。
import tailwind from "bun-plugin-tailwind";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const dist = join(root, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const result = await Bun.build({
  entrypoints: [join(root, "client", "index.html")],
  outdir: dist,
  target: "browser",
  minify: true,
  splitting: true,
  publicPath: "./",
  loader: { ".wasm": "file", ".png": "file" },
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [tailwind],
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

// カードデータ（public/）をそのまま配置する。
const publicDir = join(root, "public");
if (existsSync(publicDir)) cpSync(publicDir, dist, { recursive: true });
// GitHub Pages がファイル名を勝手に加工しないようにする印。
writeFileSync(join(dist, ".nojekyll"), "");

const hasCatalog = existsSync(join(dist, "data", "catalog.db"));
console.log(
  hasCatalog
    ? "ビルド完了（カードデータあり）"
    : "ビルド完了（カードデータなし: bun run catalog で作成してください）",
);
