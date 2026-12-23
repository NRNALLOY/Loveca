// 共通のデッキ置き場: 本物の置き場プログラム（relay）と、2台の端末をまねた通しのテスト。
import { Database } from "bun:sqlite";
import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import initSqlJs from "sql.js";
import relay from "../relay/decklog-relay.js";
import { createLocalRuntime } from "../client/src/local/core";
import {
  createPassphrase,
  decryptText,
  deriveKeys,
  encryptText,
  formatPassphrase,
  parsePassphrase,
} from "../client/src/local/syncCrypto";
import { createSyncEngine } from "../client/src/local/syncEngine";
import type { WishItem } from "../client/src/local/wishlist";
import { openCatalogDb } from "../scripts/catalog-lib";
import { createMemoryBlobs } from "../server/src/memory-blobs";
import * as schema from "../server/src/schema";
import catalog from "./fixtures/catalog.json";

const ORIGIN = "https://nrnalloy.github.io";
const SQL = await initSqlJs();
const bytes = (() => {
  const dir = mkdtempSync(join(tmpdir(), "loveca-sync-"));
  const { sqlite, db } = openCatalogDb(join(dir, "c.db"));
  // カード一覧はテスト全体で使い回されるので、ほかのテストと同じ内容にそろえる。
  const rows = catalog.cards.map((c) => ({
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
  for (let i = 0; i < rows.length; i += 50) db.insert(schema.cards).values(rows.slice(i, i + 50)).run();
  sqlite.close();
  const out = new Uint8Array(readFileSync(join(dir, "c.db")));
  rmSync(dir, { recursive: true, force: true });
  return out;
})();

/** Cloudflare の D1 と同じ使い方ができる、テスト用の置き場。 */
function fakeD1() {
  const db = new Database(":memory:");
  const statement = (sql: string, args: any[] = []): any => ({
    bind: (...next: any[]) => statement(sql, next),
    first: async () => db.query(sql).get(...args) ?? null,
    run: async () => ({ meta: { changes: db.query(sql).run(...args).changes } }),
  });
  return { db, prepare: (sql: string) => statement(sql) };
}

let env: { DB?: ReturnType<typeof fakeD1> };
let online = true;
const call = (url: string, init: RequestInit = {}, origin = ORIGIN): Promise<Response> => {
  if (!online) return Promise.reject(new TypeError("offline"));
  return relay.fetch(
    new Request(url, { ...init, headers: { ...(init.headers as Record<string, string>), Origin: origin } }),
    env,
  );
};

function device(blobs = createMemoryBlobs(), store = new Map<string, string>()) {
  const rt = createLocalRuntime({ SQL, catalogBytes: bytes, blobs, invalidate: () => {} });
  let wish: WishItem[] = [];
  const d = {
    rt,
    blobs,
    store,
    busy: false,
    applied: [] as any[],
    beforeFetch: null as null | ((init?: RequestInit) => Promise<void>),
    get wish() {
      return wish;
    },
    set wish(items: WishItem[]) {
      wish = items;
    },
    engine: null as unknown as ReturnType<typeof createSyncEngine>,
    decks: async () => {
      const { decks } = (await rt.call("exportSyncDecks", {})) as any;
      return decks as any[];
    },
    names: async () => (await d.decks()).map((x) => x.name).sort(),
    add: async (name: string, count = 2, card = 0) =>
      ((await rt.call("createDeck", {
        name,
        entries: [{ cardId: catalog.cards[card]!.id, count }],
      })) as any).id as number,
    edit: async (name: string, count: number) => {
      const deck = (await d.decks()).find((x) => x.name === name);
      await rt.call("updateDeckContents", {
        deckId: deck.id,
        entries: [{ cardId: catalog.cards[0]!.id, count }],
      });
    },
    remove: async (name: string) => {
      const deck = (await d.decks()).find((x) => x.name === name);
      const r = (await rt.call("deleteDeck", { id: deck.id })) as any;
      d.engine.deckRemoved(r.syncId, r.syncBase);
    },
    count: async (name: string) => (await d.decks()).find((x) => x.name === name)?.entries[0]?.count,
  };
  d.engine = createSyncEngine({
    baseUrl: "https://relay.test",
    fetch: async (url, init) => {
      const hook = d.beforeFetch;
      if (hook) await hook(init);
      return call(url, init);
    },
    storage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
      removeItem: (k) => void store.delete(k),
    },
    exclusive: (work) => rt.exclusive(work),
    wish: { get: () => wish, stored: () => true, set: (items) => (wish = items) },
    busy: () => d.busy,
    onApplied: (r) => d.applied.push(r),
  });
  return d;
}
/** ページを開き直した端末（控えからデッキを読み直す）。 */
async function reopen(d: ReturnType<typeof device>) {
  const next = device(d.blobs, d.store);
  const state = (await next.rt.call("getState", {})) as any;
  const backup = await (await fetch(state.deckBackup.url)).text();
  await next.rt.call("restoreDeckBackup", { backup });
  next.wish = d.wish;
  return next;
}
const wishItem = (cardId: number, qty: number): WishItem => ({ cardId, qty, checked: false, memo: "", addedAt: cardId });

async function pair() {
  const a = device();
  await a.add("A");
  await a.engine.create();
  const b = device();
  await b.engine.join(a.engine.getStatus().code!);
  return { a, b };
}

beforeEach(() => {
  env = { DB: fakeD1() };
  online = true;
});

describe("合言葉", () => {
  test("作った合言葉は、区切り・小文字・リンクのどれでも読める", () => {
    const code = createPassphrase();
    expect(code).toHaveLength(28);
    expect(parsePassphrase(formatPassphrase(code).toLowerCase())).toBe(code);
    expect(parsePassphrase(`https://nrnalloy.github.io/Loveca/#link=${code}`)).toBe(code);
    expect(parsePassphrase(" " + code.replace(/0/g, "O") + "\n")).toBe(code);
  });
  test("1文字違うと受け付けない", () => {
    const code = createPassphrase();
    for (let i = 0; i < code.length; i++) {
      const wrong = code.slice(0, i) + (code[i] === "A" ? "B" : "A") + code.slice(i + 1);
      expect(parsePassphrase(wrong)).toBeNull();
    }
  });
  test("暗号化した中身は、同じ合言葉でだけ読める", async () => {
    const keys = await deriveKeys(createPassphrase());
    const other = await deriveKeys(createPassphrase());
    const data = await encryptText(keys, "デッキ".repeat(5000));
    expect(await decryptText(keys, data)).toBe("デッキ".repeat(5000));
    expect(decryptText(other, data)).rejects.toThrow();
    expect(keys.id).not.toBe(other.id);
  });
});

describe("置き場（Cloudflare側）", () => {
  const id = "a".repeat(32);
  const url = `https://relay.test/sync/v1/${id}`;
  const auth = (c = "1") => ({ Authorization: `Bearer ${c.repeat(64)}` });
  const put = (body: string, version: number, c = "1") =>
    call(url, { method: "PUT", body, headers: { ...auth(c), "If-Match": String(version) } });

  test("鍵が違う・別サイトからは入れない", async () => {
    expect((await put("AAAA", 0)).status).toBe(200);
    expect((await call(url, { headers: auth("2") })).status).toBe(403);
    expect((await put("BBBB", 1, "2")).status).toBe(403);
    expect((await call(url, { method: "DELETE", headers: auth("2") })).status).toBe(403);
    expect((await call(url)).status).toBe(401);
    expect((await call(url, { headers: auth() }, "https://evil.example")).status).toBe(403);
    expect(await (await call(url, { headers: auth() })).json()).toEqual({ version: 1, data: "AAAA" });
  });
  test("古い版からの上書きを断る・消された置き場を作り直さない", async () => {
    await put("AAAA", 0);
    expect((await put("BBBB", 0)).status).toBe(409);
    expect((await put("BBBB", 1)).status).toBe(200);
    expect(await (await call(`${url}?since=2`, { headers: auth() })).json()).toEqual({ version: 2, unchanged: true });
    await call(url, { method: "DELETE", headers: auth() });
    expect((await put("CCCC", 2)).status).toBe(404);
  });
  test("量の上限と、置き場の準備前の応答", async () => {
    expect((await put("A".repeat(1000001), 0)).status).toBe(413);
    expect((await put("<b>", 0)).status).toBe(400);
    env = {};
    expect((await put("AAAA", 0)).status).toBe(503);
  });
  test("今までのデッキログ中継の決まりは変わらない", async () => {
    expect((await call("https://relay.test/")).status).toBe(200);
    expect((await call("https://relay.test/system/app/api/other", { method: "POST" })).status).toBe(404);
    expect((await call("https://relay.test/system/app/api/view/7B9S9")).status).toBe(405);
    expect((await call("https://relay.test/system/app/api/view/7B9S9", { method: "POST" }, "https://evil.example")).status).toBe(403);
  });
  test("置き場には、デッキ名も合言葉も読める形で残らない", async () => {
    const a = device();
    await a.add("ひみつのデッキ");
    await a.engine.create();
    const row = JSON.stringify(env.DB!.db.query("SELECT * FROM vaults").all());
    expect(row).not.toContain("ひみつ");
    expect(row).not.toContain(a.engine.getStatus().code!);
  });
});

describe("2台の端末でそろえる", () => {
  test("つなぐと両方のデッキが1つにまとまり、同じ内容は1つになる", async () => {
    const a = device();
    await a.add("共通");
    await a.add("Aだけ", 3);
    const b = device();
    await b.add("共通");
    await b.add("Bだけ", 4);
    await b.add("Aだけ", 1); // 名前は同じで中身が違う
    await a.engine.create();
    await b.engine.join(a.engine.getStatus().code!);
    await a.engine.sync();
    expect(await a.names()).toEqual(["Aだけ", "Aだけ", "Bだけ", "共通"]);
    expect(await b.names()).toEqual(await a.names());
  });
  test("編集・追加・削除が届く", async () => {
    const { a, b } = await pair();
    await a.edit("A", 4);
    await a.add("新しい");
    await a.engine.sync();
    await b.engine.sync();
    expect(await b.count("A")).toBe(4);
    expect(await b.names()).toEqual(["A", "新しい"]);
    await b.remove("A");
    await b.engine.sync();
    await a.engine.sync();
    expect(await a.names()).toEqual(["新しい"]);
    expect(a.applied.at(-1).deletedIds).toHaveLength(1);
  });
  test("変わっていなければ何も書き込まない", async () => {
    const { a, b } = await pair();
    const before = env.DB!.db.query("SELECT version FROM vaults").get();
    const applied = a.applied.length + b.applied.length;
    for (let i = 0; i < 3; i++) {
      await a.engine.sync();
      await b.engine.sync();
    }
    expect(env.DB!.db.query("SELECT version FROM vaults").get()).toEqual(before);
    expect(a.applied.length + b.applied.length).toBe(applied);
  });
  test("両方で直したら、新しい方を残して、もう片方は控えにする", async () => {
    const { a, b } = await pair();
    await a.edit("A", 3);
    await Bun.sleep(5);
    await b.edit("A", 4);
    await a.engine.sync();
    await b.engine.sync();
    await a.engine.sync();
    for (const d of [a, b]) {
      expect(await d.names()).toEqual(["A", "A（控え）"]);
      expect(await d.count("A")).toBe(4);
      expect(await d.count("A（控え）")).toBe(3);
    }
    await b.engine.sync();
    expect(await b.names()).toEqual(["A", "A（控え）"]);
  });
  test("片方で消し、もう片方で直していたら、直した方を残す", async () => {
    const { a, b } = await pair();
    await a.remove("A");
    await b.edit("A", 4);
    await b.engine.sync();
    await a.engine.sync();
    expect(await a.count("A")).toBe(4);
    const c = await pair();
    await c.a.remove("A");
    await c.a.engine.sync();
    await c.b.edit("A", 4);
    await c.b.engine.sync();
    await c.a.engine.sync();
    expect(await c.a.count("A")).toBe(4);
  });
  test("電波がない間の変更は、つながったときに送られる", async () => {
    const { a, b } = await pair();
    online = false;
    await a.edit("A", 4);
    await a.add("外で作った");
    await a.engine.sync();
    expect(a.engine.getStatus().phase).toBe("error");
    expect(await a.engine.sync()).toBe("offline");
    // 通信できなくても、つながり（合言葉）は残る。
    expect(a.engine.getStatus().offlineCount).toBe(2);
    expect(a.engine.getStatus().code).not.toBeNull();
    const a2 = await reopen(a);
    online = true;
    await a2.engine.sync();
    expect(a2.engine.getStatus()).toMatchObject({ phase: "idle", offlineCount: 0 });
    await b.engine.sync();
    expect(await b.count("A")).toBe(4);
    expect(await b.names()).toEqual(["A", "外で作った"]);
  });
  test("開き直しても、消したデッキは戻らず、重複もしない", async () => {
    const { a, b } = await pair();
    await a.add("残す");
    await a.engine.sync();
    await a.remove("A");
    const a2 = await reopen(a);
    await a2.engine.sync();
    await b.engine.sync();
    const b2 = await reopen(b);
    await b2.engine.sync();
    expect(await a2.names()).toEqual(["残す"]);
    expect(await b2.names()).toEqual(["残す"]);
  });
  test("端末のデッキが何かの理由で消えても、置き場からは消えず、元に戻る", async () => {
    const { a } = await pair();
    const lost = device(createMemoryBlobs(), a.store);
    await lost.engine.sync();
    expect(await lost.names()).toEqual(["A"]);
    await a.engine.sync();
    expect(await a.names()).toEqual(["A"]);
  });
  test("古い内容のまま開いていた別のタブが、新しい内容を巻き戻さない", async () => {
    const { a, b } = await pair();
    const tab2 = await reopen(a);
    await a.edit("A", 4);
    await a.engine.sync();
    await tab2.engine.sync();
    await b.engine.sync();
    expect(await tab2.count("A")).toBe(4);
    expect(await b.count("A")).toBe(4);
    await a.remove("A");
    await tab2.engine.sync();
    await b.engine.sync();
    expect(await tab2.names()).toEqual([]);
    expect(await b.names()).toEqual([]);
  });
  test("同時に保存しても、どちらの変更も失わない", async () => {
    const { a, b } = await pair();
    await a.add("Aの新作");
    await b.add("Bの新作", 3);
    await Promise.all([a.engine.sync(), b.engine.sync()]);
    await a.engine.sync();
    await b.engine.sync();
    expect(await a.names()).toEqual(["A", "Aの新作", "Bの新作"]);
    expect(await b.names()).toEqual(await a.names());
  });
  test("送っている最中の編集と削除も、次に正しく届く", async () => {
    const { a, b } = await pair();
    await a.edit("A", 3);
    await a.add("すぐ消す");
    let once = true;
    a.beforeFetch = async (init) => {
      if (init?.method !== "PUT" || !once) return;
      once = false;
      await a.edit("A", 4);
      await a.remove("すぐ消す");
    };
    await a.engine.sync();
    await a.engine.sync();
    await b.engine.sync();
    expect(await b.count("A")).toBe(4);
    expect(await a.names()).toEqual(["A"]);
    expect(await b.names()).toEqual(["A"]);
  });
  test("編集を保存している最中は見送る", async () => {
    const { a } = await pair();
    a.busy = true;
    expect(await a.engine.sync()).toBe("busy");
  });
  test("欲しいものリストも、追加・変更・削除がそろう", async () => {
    const a = device();
    a.wish = [wishItem(1, 1), wishItem(2, 2)];
    await a.engine.create();
    const b = device();
    b.wish = [wishItem(3, 3)];
    await b.engine.join(a.engine.getStatus().code!);
    await a.engine.sync();
    expect(a.wish.map((w) => w.cardId)).toEqual([1, 2, 3]);
    a.wish = [wishItem(1, 9), wishItem(3, 3)];
    await a.engine.sync();
    await b.engine.sync();
    expect(b.wish).toEqual([wishItem(1, 9), wishItem(3, 3)]);
    b.wish = [];
    await b.engine.sync();
    await a.engine.sync();
    expect(a.wish).toEqual([]);
  });
});

describe("合言葉の管理", () => {
  test("違う合言葉では、デッキも置き場も別々", async () => {
    const { a } = await pair();
    const friend = device();
    await friend.add("友人のデッキ");
    await friend.engine.create();
    await friend.engine.sync();
    await a.engine.sync();
    expect(await friend.names()).toEqual(["友人のデッキ"]);
    expect(await a.names()).toEqual(["A"]);
    expect(friend.engine.join(createPassphrase())).rejects.toThrow("見つかりません");
  });
  test("作り直すと、古い合言葉の端末はそろわなくなるが、デッキは残る", async () => {
    const { a, b } = await pair();
    const old = a.engine.getStatus().code!;
    await a.engine.renew();
    expect(a.engine.getStatus().code).not.toBe(old);
    expect(a.engine.getStatus().phase).toBe("idle");
    expect(await b.engine.sync()).toBe("error");
    expect(await b.names()).toEqual(["A"]);
    await b.engine.join(a.engine.getStatus().code!);
    expect(await b.names()).toEqual(["A"]);
    expect(env.DB!.db.query("SELECT COUNT(*) AS n FROM vaults").get()).toEqual({ n: 1 });
  });
  test("全部消すと置き場は空になり、端末のデッキは残る", async () => {
    const { a, b } = await pair();
    await a.engine.erase();
    expect(env.DB!.db.query("SELECT COUNT(*) AS n FROM vaults").get()).toEqual({ n: 0 });
    expect(await a.names()).toEqual(["A"]);
    expect(a.engine.getStatus().phase).toBe("off");
    await b.engine.sync();
    expect(await b.names()).toEqual(["A"]);
  });
  test("置き場の準備前に始めようとしたら、理由を出して元のまま", async () => {
    env = {};
    const a = device();
    await a.add("A");
    expect(a.engine.create()).rejects.toThrow("準備");
    await Bun.sleep(20);
    expect(a.engine.getStatus().code).toBeNull();
    expect(await a.names()).toEqual(["A"]);
  });
});
