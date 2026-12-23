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
// もう1つの役目：共通のデッキ置き場（/sync/v1/…）
//   - 合言葉から作った番号と鍵を知っている端末だけが読み書きできる
//   - 中身は端末側で暗号化されて届くので、ここでは読めない（管理者も読めない）
//   - 保存には D1 データベースを使う。設定（Bindings）で DB という名前でつなぐ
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
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, If-Match",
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

// ---------------------------------------------------------------------------
// 共通のデッキ置き場
// ---------------------------------------------------------------------------

const SYNC_MAX_DATA = 1000000; // 1人分の中身の上限（文字数）
const SYNC_MAX_WRITES_PER_DAY = 1000; // 1人が1日に保存できる回数
const SYNC_MAX_VAULTS = 300; // 置き場の数の上限（無料枠を守るため）
const SYNC_MAX_NEW_PER_DAY = 40; // 1日に新しく作れる置き場の数

let readyDb = null;

async function ensureTable(db) {
  if (readyDb === db) return;
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS vaults (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, version INTEGER NOT NULL, data TEXT NOT NULL, created_day TEXT NOT NULL, write_day TEXT NOT NULL, writes INTEGER NOT NULL)",
    )
    .run();
  readyDb = db;
}

async function sha256Hex(text) {
  const bytes = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
  );
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function handleSync(request, url, env, cors) {
  const reply = (status, data) =>
    jsonResponse(status, data, { "Cache-Control": "no-store", ...cors });
  const db = env && env.DB;
  if (!db) return reply(503, { error: "storage not configured" });
  await ensureTable(db);

  const match = url.pathname.match(/^\/sync\/v1\/([a-f0-9]{32})$/);
  if (!match) return reply(404, { error: "path not allowed" });
  const id = match[1];
  const auth = (request.headers.get("Authorization") || "").match(/^Bearer ([a-f0-9]{64})$/);
  if (!auth) return reply(401, { error: "token required" });
  const tokenHash = await sha256Hex(auth[1]);

  const row = await db
    .prepare("SELECT token_hash, version, write_day, writes FROM vaults WHERE id = ?")
    .bind(id)
    .first();
  if (row && row.token_hash !== tokenHash) return reply(403, { error: "wrong token" });

  if (request.method === "GET") {
    if (!row) return reply(404, { error: "not found" });
    // 前回から変わっていなければ、中身は送らない。
    if (url.searchParams.get("since") === String(row.version)) {
      return reply(200, { version: row.version, unchanged: true });
    }
    const full = await db
      .prepare("SELECT version, data FROM vaults WHERE id = ?")
      .bind(id)
      .first();
    if (!full) return reply(404, { error: "not found" });
    return reply(200, { version: full.version, data: full.data });
  }

  if (request.method === "DELETE") {
    await db.prepare("DELETE FROM vaults WHERE id = ? AND token_hash = ?").bind(id, tokenHash).run();
    return reply(200, { ok: true });
  }

  if (request.method === "PUT") {
    const base = Number(request.headers.get("If-Match"));
    if (!Number.isInteger(base) || base < 0) return reply(400, { error: "If-Match required" });
    const data = await request.text();
    if (data.length > SYNC_MAX_DATA) return reply(413, { error: "data too large" });
    if (!/^[A-Za-z0-9+/=]+$/.test(data)) return reply(400, { error: "bad data" });
    const today = new Date().toISOString().slice(0, 10);

    if (!row) {
      // 別の端末で消された置き場を、知らずに作り直さない。
      if (base !== 0) return reply(404, { error: "not found" });
      const count = await db
        .prepare(
          "SELECT COUNT(*) AS total, SUM(CASE WHEN created_day = ? THEN 1 ELSE 0 END) AS today FROM vaults",
        )
        .bind(today)
        .first();
      if (count.total >= SYNC_MAX_VAULTS || (count.today || 0) >= SYNC_MAX_NEW_PER_DAY) {
        return reply(429, { error: "too many vaults" });
      }
      const made = await db
        .prepare(
          "INSERT INTO vaults (id, token_hash, version, data, created_day, write_day, writes) VALUES (?, ?, 1, ?, ?, ?, 1) ON CONFLICT(id) DO NOTHING",
        )
        .bind(id, tokenHash, data, today, today)
        .run();
      return made.meta.changes === 1
        ? reply(200, { version: 1 })
        : reply(409, { error: "version conflict" });
    }

    if (row.version !== base) return reply(409, { error: "version conflict" });
    const writes = row.write_day === today ? row.writes : 0;
    if (writes >= SYNC_MAX_WRITES_PER_DAY) return reply(429, { error: "too many writes" });
    // 読んだ後に別の端末が保存していたら、書かずに知らせる（上書き防止）。
    const saved = await db
      .prepare(
        "UPDATE vaults SET data = ?, version = version + 1, write_day = ?, writes = ? WHERE id = ? AND version = ?",
      )
      .bind(data, today, writes + 1, id, base)
      .run();
    return saved.meta.changes === 1
      ? reply(200, { version: base + 1 })
      : reply(409, { error: "version conflict" });
  }

  return reply(405, { error: "method not allowed" });
}

export default {
  async fetch(request, env) {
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
    if (url.pathname.startsWith("/sync/")) {
      try {
        return await handleSync(request, url, env, cors);
      } catch {
        return jsonResponse(500, { error: "storage error" }, cors);
      }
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
