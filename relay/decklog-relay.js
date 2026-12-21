// ---------------------------------------------------------------------------
// デッキログ中継係（Cloudflare Workers 用）
//
// アプリ（https://nrnalloy.github.io/Loveca/）からの問い合わせを受け取り、
// ブシロード公式デッキログに代わりに問い合わせて、結果をアプリに返す。
//
// 安全のため、次の条件をすべて満たすものだけを中継する。
//   - 送り元がこのアプリ（または手元での確認用 localhost）であること
//   - POST であること
//   - 問い合わせ先がデッキログの決まった場所（読み込み view と、発行 create／check／publish）であること
//
// このファイルの中身を、Cloudflare の管理画面（Edit code）にそのまま貼り付けて使う。
// ---------------------------------------------------------------------------

const DECKLOG = "https://decklog.bushiroad.com";

// 中継を許可する送り元
const ALLOWED_ORIGINS = [
  "https://nrnalloy.github.io",
  "http://localhost:4173",
];

// 中継を許可する問い合わせ先（デッキの読み込み・発行）
// referer は、デッキログ側に「どの画面からの問い合わせか」として伝える値
const ROUTES = [
  {
    pattern: /^\/system\/app\/api\/view\/([A-Z0-9]{4,10})$/,
    referer: (m) => `${DECKLOG}/view/${m[1]}`,
  },
  // 発行：発行用の合言葉の取得 → 構築チェック → 発行
  {
    pattern: /^\/system\/app\/api\/create\/$/,
    referer: () => `${DECKLOG}/create?c=11`,
  },
  {
    pattern: /^\/system\/app\/api\/check\/11$/,
    referer: () => `${DECKLOG}/create?c=11`,
  },
  {
    pattern: /^\/system\/app\/api\/publish\/11$/,
    referer: () => `${DECKLOG}/create?c=11`,
  },
];

const MAX_BODY = 100000; // 送れる中身の上限（文字数）

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function jsonResponse(status, data, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const allowed = ALLOWED_ORIGINS.includes(origin);
    const cors = allowed ? corsHeaders(origin) : { Vary: "Origin" };

    // 動作確認用：ブラウザでこの中継係のURLを開くと「ok」と表示される
    if (request.method === "GET" && url.pathname === "/") {
      return new Response("ok", { headers: { "Content-Type": "text/plain" } });
    }

    // ブラウザが本番の問い合わせの前に送る「確認」
    if (request.method === "OPTIONS") {
      return new Response(null, { status: allowed ? 204 : 403, headers: cors });
    }

    if (!allowed) {
      return jsonResponse(403, { error: "origin not allowed" }, cors);
    }
    if (request.method !== "POST") {
      return jsonResponse(405, { error: "method not allowed" }, cors);
    }

    let route = null;
    let match = null;
    for (const r of ROUTES) {
      match = url.pathname.match(r.pattern);
      if (match) {
        route = r;
        break;
      }
    }
    if (!route) {
      return jsonResponse(404, { error: "path not allowed" }, cors);
    }

    let body = await request.text();
    if (body.length > MAX_BODY) {
      return jsonResponse(413, { error: "body too large" }, cors);
    }
    if (!body.trim()) body = "{}";
    try {
      JSON.parse(body);
    } catch {
      return jsonResponse(400, { error: "body must be JSON" }, cors);
    }

    let upstream;
    try {
      upstream = await fetch(`${DECKLOG}${url.pathname}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/plain, */*",
          Referer: route.referer(match),
          Origin: DECKLOG,
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
        },
        body,
      });
    } catch {
      return jsonResponse(502, { error: "decklog unreachable" }, cors);
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        "Content-Type":
          upstream.headers.get("Content-Type") || "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        ...cors,
      },
    });
  },
};
