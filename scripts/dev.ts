// 自分のパソコンで動作確認するための簡易サーバー。
//   bun run build && bun run dev     → http://localhost:4173/
import { join } from "node:path";
const dist = join(import.meta.dir, "..", "dist");
Bun.serve({
  port: 4173,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    const file = Bun.file(join(dist, path === "/" ? "index.html" : path));
    return (await file.exists()) ? new Response(file) : new Response("not found", { status: 404 });
  },
});
console.log("http://localhost:4173/ で開けます（止めるときは Ctrl+C）");
