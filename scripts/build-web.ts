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
// 縮小版のカード画像（あれば）を dist/img に配置する。
const thumbs = join(root, ".cache", "img");
if (existsSync(thumbs)) cpSync(thumbs, join(dist, "img"), { recursive: true });

// ホーム画面に追加したときのアイコン等の指定。Bun のビルドが「部品」と誤解して
// 探しに行かないよう、ビルド後の index.html に書き足す。
const homeScreenTags = `    <!-- ホーム画面に追加したときのアイコン・名前・全画面表示の設定 -->
    <link rel="manifest" href="./manifest.webmanifest" />
    <link rel="apple-touch-icon" href="./icons/apple-touch-icon.png" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-title" content="ラブカ" />
    <meta name="theme-color" content="#fff0f5" />
    <!-- 一人回し画面の文字（Google Fonts） -->
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Dela+Gothic+One&family=M+PLUS+Rounded+1c:wght@400;500;700;800&display=swap" />
`;
const indexPath = join(dist, "index.html");
const indexHtml = await Bun.file(indexPath).text();
if (!indexHtml.includes("<title>")) throw new Error("index.html に <title> が見つかりません");
writeFileSync(indexPath, indexHtml.replace("<title>", homeScreenTags.trimStart() + "<title>"));
// GitHub Pages がファイル名を勝手に加工しないようにする印。
writeFileSync(join(dist, ".nojekyll"), "");

const hasCatalog = existsSync(join(dist, "data", "catalog.db"));
console.log(
  hasCatalog
    ? "ビルド完了（カードデータあり）"
    : "ビルド完了（カードデータなし: bun run catalog で作成してください）",
);
