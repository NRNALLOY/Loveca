import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { queryClient } from "./local/queryClient";
import "./theme.css";

const rootEl = document.querySelector<HTMLElement>("[data-generated-space-root]");
if (!rootEl) {
  throw new Error("missing generated space root element");
}

// カードデータがまだ公開されていない（初回の準備前）ときは、理由を表示して止まる。
const catalogReady = await fetch("./data/catalog-meta.json", { cache: "no-store" })
  .then((res) => res.ok)
  .catch(() => false);

if (!catalogReady) {
  const box = document.createElement("div");
  box.style.cssText = "max-width:32rem;margin:3rem auto;padding:0 1rem;line-height:1.7";
  box.innerHTML =
    '<h1 style="font-size:1.25rem;font-weight:900">カードデータを準備中です</h1>' +
    "<p>まだカードデータ（data/catalog.db）が公開されていません。</p>" +
    "<p>README の「最初の1回だけ」の手順で、カードデータの作成を実行してください。</p>";
  rootEl.replaceChildren(box);
} else {
  createRoot(rootEl).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </StrictMode>,
  );
}
