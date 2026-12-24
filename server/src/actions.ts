// Actions for the ラブライブ！シリーズ オフィシャルカードゲーム deck builder.
//
// Card data comes from the official site's card-list JSON API
// (https://llofficial-cardgame.com/manage/card-list-user/list), synced into
// the `cards` table through refreshData so a failed sync never replaces the
// stored catalog. Deck rules (総合ルール 6.1.1): main deck = 48 members +
// 12 lives, at most 4 copies of one card number, energy deck = 12, and the
// ラブカポイント total must stay at 9 or below.

import { kanaReadingLines, matchesKanaReading } from "./kana-readings";
import {
defineAction,
refreshData,
refreshStatus,
refreshStatusSchema,
z,
type ActionsModule,
type Ctx,
} from "./sdk";
import { asc, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";
import { thumbPath } from "./image-keys";

const API_BASE = "https://llofficial-cardgame.com/manage/card-list-user";
const POINT_URL = "https://llofficial-cardgame.com/lovecapointsystem/";
const IMAGE_BASE =
"https://llofficial-cardgame.com/wordpress/wp-content/images/cardlist/";
const UA =
"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36";
const CARDS_REFRESH = "cards";

/** Heart color order used everywhere: index 0 is colorless. */
export const HEART_COLORS = ["無", "桃", "赤", "黄", "緑", "青", "紫"] as const;

const RARITY_SUFFIXES = new Set([
"N", "R", "R+", "P", "P+", "PP", "RM", "AR", "SEC", "SEC+", "SECS", "SECL",
"SECE", "SRE", "RE", "PE", "PE+", "LLE", "L", "L+", "SRL", "SD", "SD2",
"CL", "PR", "PR+", "DUO",
]);

/**
 * Rarity tiers for choosing a representative printing, plainest first:
 * 0 通常収録 (N / L / SD), 1 通常の別枠 (R / PE / CL / SD2),
 * 2 パラレル・PR (R+ / L+ / P / PR), 3 上位パラレル・再録特殊
 * (P+ / PP / PE+ / PR+ / RM / RE / SRL), 4 シークレット系
 * (AR / SRE / SEC / SECL / SECE / SEC+ / SECS / LLE / DUO).
 */
const RARITY_RANK: Record<string, number> = {
N: 0, L: 0, SD: 0,
R: 1, PE: 1, CL: 1, SD2: 1,
"R+": 2, "L+": 2, P: 2, PR: 2,
"P+": 3, PP: 3, "PE+": 3, "PR+": 3, RM: 3, RE: 3, SRL: 3,
AR: 4, SRE: 4, SEC: 4, SECL: 4, SECE: 4, "SEC+": 4, SECS: 4, LLE: 4, DUO: 4,
};

type CardRow = typeof schema.cards.$inferSelect;

function normalizeNumber(n: string): string {
return n.replace(/＋/g, "+").replace(/\s+/g, "");
}

function baseNumberOf(cardNumber: string): string {
const parts = normalizeNumber(cardNumber).split("-");
const last = parts[parts.length - 1]?? "";
if (parts.length > 2 && RARITY_SUFFIXES.has(last)) {
return parts.slice(0, -1).join("-");
}
return normalizeNumber(cardNumber);
}

function groupOf(cardNumber: string): string {
const n = normalizeNumber(cardNumber);
if (n.startsWith("PL!SP-")) return "Liella!";
if (n.startsWith("PL!HS-")) return "蓮ノ空";
if (n.startsWith("PL!S-")) return "Aqours";
if (n.startsWith("PL!N-")) return "虹ヶ咲";
if (n.startsWith("PL!-")) return "μ's";
if (n.startsWith("IKZL-")) return "いきづらい部！";
if (n.startsWith("PYHN-")) return "幻日のヨハネ";
if (n.startsWith("PL!SIM-")) return "スクールアイドルミュージカル";
if (n.startsWith("LL-") || n.startsWith("LL!-")) return "シリーズ共通";
return "その他";
}

const TAG_RULES: Array<[string, RegExp]> = [
["ドロー", /カードを\d+枚引|ドロー/],
["サーチ", /デッキ[^。]{0,30}見て[^。]{0,30}手札に加え|デッキから[^。]{0,30}手札に加え/],
["回収", /控え室[^。]{0,30}手札に加え/],
["エネルギー加速", /エネルギーデッキから|エネルギーを\d+枚[^。]{0,10}置/],
["ハート付与", /ハートを\d+つ得|ハートを得る/],
["ブレード付与", /ブレード[^。]{0,12}得る|ブレードを\d+つ/],
["アクティブ化", /アクティブにする/],
["ウェイト", /ウェイトにする/],
["スコアアップ", /スコアを[＋+]/],
["バトンタッチ", /バトンタッチ/],
["控え室送り", /控え室に置く|控え室に置か/],
["手札交換", /引き、手札を\d+枚控え室/],
["登場時", /\u3010登場\u3011/],
["起動", /\u3010起動\u3011/],
["常時", /\u3010常時\u3011/],
["自動", /\u3010自動\u3011/],
["ライブ開始時", /\u3010ライブ開始時\u3011/],
["ライブ成功時", /\u3010ライブ成功時\u3011/],
];

const REF_NAMES = [
"μ's", "Aqours", "虹ヶ咲", "Liella!", "蓮ノ空", "いきづらい部！",
"A-RISE", "Saint Snow", "Sunny Passion", "AiScReam",
"Printemps", "BiBi", "lily white", "CYaRon！", "AZALEA",
"Guilty Kiss", "A・ZU・NA", "QU4RTZ", "DiverDiva", "R3BIRTH",
"CatChu!", "KALEIDOSCORE", "5yncri5e!", "スリーズブーケ", "DOLLCHESTRA",
"みらくらぱーく！", "Edel Note",
];

function parseTags(text: string, kind = "", costText = ""): string[] {
const tags =
!text || text === "-"
? []
: TAG_RULES.filter(([, re]) => re.test(text)).map(([tag]) => tag);
// バニラ = 能力テキストのないメンバー。ライブのドロー／スコアアイコンは
// 役割タグにしない。
void costText;
if (kind === "メンバー" && (!text || text === "-")) tags.push("バニラ");
return tags;
}

/**
 * Tags are re-derived from the stored text at read time, so tag-rule changes
 * (バニラ, スコアアップ, …) apply to the already-synced catalog immediately
 * instead of waiting for the next daily sync.
 */
function effectiveTags(row: CardRow): string[] {
return parseTags(row.text, row.kind, row.costText);
}

function parseRefs(text: string): string[] {
if (!text || text === "-") return [];
return REF_NAMES.filter((name) => text.includes(name));
}

function parseJsonArray(value: string): string[] {
try {
const parsed: unknown = JSON.parse(value);
return Array.isArray(parsed)? parsed.map(String): [];
} catch {
return [];
}
}

function parseHearts(value: string): number[] {
try {
const parsed: unknown = JSON.parse(value);
if (Array.isArray(parsed)) {
return HEART_COLORS.map((_, i) => Number(parsed[i]?? 0) || 0);
}
} catch {
/* fall through */
}
return HEART_COLORS.map(() => 0);
}

/** Fields the catalog keyword (free-text) search actually matches against. */
export interface KeywordSearchTarget {
  name: string;
  cardNumber: string;
  text: string;
  groupName: string;
  unitName: string;
  bladeHeart: string;
  liveScore: number | null;
  /** Parsed hearts array in HEART_COLORS order. */
  hearts: number[];
  /** Role tags derived from the card text. */
  tags: string[];
}

/**
 * Keyword search target: the card's own fields only — name, card number,
 * card text, group name, unit name, role tags, blade heart, possessed /
 * required heart colors and counts (as 「桃ハート1」-style words), and the
 * live score (as 「スコア3」).
 *
 * The product / set name (expansionName, e.g. 「プレミアムブースター
 * ラブライブ！虹ヶ咲…」) is deliberately NOT searched: it is packaging,
 * not card content, and its substrings pollute name searches — searching
 * 「ミア」 used to return every プレミアムブースター card (314 hits)
 * because 「プレミアム」 contains 「ミア」, instead of just the 22
 * ミア・テイラー cards. Regression coverage: tests/search-keyword.test.ts.
 *
 * Multiple space-separated words are ANDed (every word must appear).
 */
/**
 * The lowercased keyword haystack for one card, built once and cached with
 * the catalog (see buildCatalogCache) so a search only does substring
 * checks. NOTE: toLowerCase must cover the whole haystack. The pre-fix code
 * chained it onto the last string segment only, so the name / card
 * number / text part was never lowercased and Latin-letter keywords
 * (card numbers, unit names like R3BIRTH) only matched in exact case
 * even though the keyword itself was lowercased.
 */
export function keywordHaystack(target: KeywordSearchTarget): string {
  const heartWords = HEART_COLORS.map((name, i) =>
    (target.hearts[i] ?? 0) > 0 ? `${name}ハート${target.hearts[i]}` : "",
  ).join(" ");
  return (
    `${target.name} ${target.cardNumber} ${target.text} ${target.groupName} ${target.unitName} ` +
    `${target.tags.join(" ")} ${target.bladeHeart} ${heartWords} ` +
    `${target.liveScore !== null ? `スコア${target.liveScore}` : ""} ` +
    // 「渡辺 曜」のような空白入りの名前を「渡辺曜」でも見つけられるよう、
    // 空白を詰めた形も加える（項目どうしはつながないので、無関係な一致は増えない）。
    [target.name, target.text, target.unitName]
      .filter((field) => /[ \u3000]/.test(field))
      .map((field) => field.replace(/[ \u3000]+/g, ""))
      .join(" ")
  ).toLowerCase();
}

export function cardMatchesKeyword(
  target: KeywordSearchTarget,
  keyword: string,
): boolean {
  const normalized = keyword.trim().toLowerCase();
  if (!normalized) return true;
  const haystack = keywordHaystack(target);
  const readings = kanaReadingLines([target.name, target.unitName, target.groupName]);
  return normalized
    .split(/\s+/)
    .every((word) => haystack.includes(word) || matchesKanaReading(readings, word));
}

/**
 * Heart-count search shared by members and lives: the same `hearts` array
 * holds a member's possessed hearts and a live's required hearts, so one
 * color/count condition means the same thing for both. Energy cards have
 * neither and never match. heartMins entries are {idx, min} with idx into
 * HEART_COLORS; every specified color must reach its minimum.
 */
function matchesHeartMins(
row: CardRow,
hearts: number[],
heartMins: Array<{ idx: number; min: number}>,
): boolean {
if (row.kind === "エネルギー") return false;
return heartMins.every(({ idx, min }) => (hearts[idx]?? 0) >= min);
}

/**
 * 色ごとの「個数ボタン」検索（1 / 2 / 3 / 4+ / 含まない）。
 * heartCounts[i] は HEART_COLORS[i + 1]（桃..紫）について選んだボタンの一覧。
 * 同じ色の中で複数選んだら「どれか」に当てはまればよく、色どうしは「すべて」。
 * "0" = その色を含まない、"4+" = 4個以上、それ以外はちょうどその個数。
 */
export function matchesHeartCounts(
  row: CardRow,
  hearts: number[],
  heartCounts: string[][],
): boolean {
  if (row.kind === "エネルギー") return false;
  return heartCounts.every((picked, i) => {
    if (picked.length === 0) return true;
    const n = hearts[i + 1] ?? 0;
    return picked.some((v) => (v === "4+" ? n >= 4 : n === Number(v)));
  });
}

/**
 * Blade-heart search shared by members and lives: both store the label
 * (赤1 / ALL1 / 無2 / "-" for none) in `bladeHeart`, except a live's
 * スコア/ドロー icon, which lives in `costText`. Energy cards never match.
 * "none" excludes score/draw lives too (they do have an icon), unless the
 * draw icon is selected separately (drawAlso), in which case "none" means
 * no blade heart besides the draw icon the caller ANDs in.
 */
function matchesBladeHeart(
row: CardRow,
bladeHeart: string,
drawAlso = false,
): boolean {
if (row.kind === "エネルギー") return false;
const bh = row.bladeHeart;
const costIcon =
row.kind === "ライブ" && (row.costText === "スコア" || row.costText === "ドロー")
? row.costText
: "";
if (bladeHeart === "none") {
return (!bh || bh === "-") && (!costIcon || (drawAlso && costIcon === "ドロー"));
}
if (bladeHeart === "スコア" || bladeHeart === "ドロー") {
return costIcon === bladeHeart || bh.includes(bladeHeart);
}
return bh.startsWith(bladeHeart);
}

const cardSchema = z.object({
id: z.number(),
cardNumber: z.string(),
baseNumber: z.string(),
name: z.string(),
kind: z.string(),
rare: z.string(),
expansion: z.string(),
expansionName: z.string(),
color: z.string(),
costText: z.string(),
cost: z.number().nullable(),
blade: z.number().nullable(),
bladeHeart: z.string(),
hearts: z.array(z.number()),
heartText: z.string(),
text: z.string(),
picture: z.string(),
groupName: z.string(),
unitName: z.string(),
liveScore: z.number().nullable(),
tags: z.array(z.string()),
refs: z.array(z.string()),
points: z.number(),
});

type CardOut = z.infer<typeof cardSchema>;

function toCard(row: CardRow): CardOut {
return {
id: row.id,
cardNumber: row.cardNumber,
baseNumber: row.baseNumber,
name: row.name,
kind: row.kind,
rare: row.rare,
expansion: row.expansion,
expansionName: row.expansionName,
color: row.color,
costText: row.costText,
cost: row.cost,
blade: row.blade,
bladeHeart: row.bladeHeart,
hearts: parseHearts(row.hearts),
heartText: row.heartText,
text: row.text,
picture: row.picture,
groupName: row.groupName,
unitName: row.unitName,
liveScore: row.liveScore,
tags: effectiveTags(row),
refs: parseJsonArray(row.refs),
points: row.points,
};
}

/** Name/text identity ignoring whitespace: reprints differ only by line breaks or name spacing. */
function normalizeIdentity(value: string): string {
return value.replace(/[\s　]+/g, "").replace(/＋/g, "+");
}

/**
 * One representative printing per gameplay card (same base number, name, text,
 * whitespace-insensitive so a reprint whose text only gained a line break does
 * not list separately). Normal mode picks the plainest rarity tier, then the
 * earliest product. P mode picks the レアリティP printing when one exists,
 * and otherwise falls back to that same plainest printing.
 */
function dedupeCards(rows: CardRow[], mode: "normal" | "p" = "normal"): CardRow[] {
const best = new Map<string, CardRow>();
const rank = (r: CardRow) => RARITY_RANK[normalizeNumber(r.rare)]?? 4;
const isP = (r: CardRow) => normalizeNumber(r.rare) === "P";
const better = (row: CardRow, current: CardRow): boolean => {
if (mode === "p" && isP(row)!== isP(current)) return isP(row);
if (rank(row)!== rank(current)) return rank(row) < rank(current);
const productDiff = productRank(row.expansion) - productRank(current.expansion);
if (productDiff!== 0) return productDiff < 0;
return row.id < current.id;
};
for (const row of rows) {
const key = `${row.baseNumber}|${normalizeIdentity(row.name)}|${normalizeIdentity(row.text)}`;
const current = best.get(key);
if (!current || better(row, current)) best.set(key, row);
}
return [...best.values()];
}

// Product (expansion) release order, oldest first, from the official
// card-list search form's title master (which lists newest first).
// Unknown future products sort as the newest.
const PRODUCT_ORDER = [
"PR", "SPSD01", "NSD01", "BP01", "PBSP", "BP02", "PBLS", "PLSD01",
"BP03", "PBLL", "BP04", "PBN", "SSD01", "HSSD01", "BP05", "PBHS",
"CLHS01", "SPSD02", "BP06", "PBSP02", "NSD02", "BP07", "PBLL02",
"CLLS01", "BP08", "PBLS02",
];

function productRank(expansion: string): number {
const idx = PRODUCT_ORDER.indexOf(expansion);
return idx >= 0? idx: PRODUCT_ORDER.length;
}

const GROUP_ORDER = [
"μ's", "Aqours", "虹ヶ咲", "Liella!", "蓮ノ空", "いきづらい部！",
"シリーズ共通", "幻日のヨハネ", "スクールアイドルミュージカル",
];

/** Numeric part of a card number's serial segment (001, E01, 111, …). */
function serialOf(cardNumber: string): { num: number; segment: string} {
const segment = normalizeNumber(cardNumber).split("-")[2]?? "";
const digits = segment.replace(/\D/g, "");
return { num: digits? Number(digits): 9999, segment};
}

/** The product segment of a card number (bp8 / pb2 / sd1 / PR …). */
function segmentOf(cardNumber: string): string {
return normalizeNumber(cardNumber).split("-")[1]?? "";
}

/**
 * The card-number segment that is a product's own numbering: BP08→bp8,
 * PBLS02→pb2, PBLS→pb1, NSD02→sd2, NSD01→sd1, CLHS01→cl1, PR→PR.
 * Cards carrying another segment are reprints included in the product.
 */
function mainSegmentOf(expansion: string): string {
const bp = expansion.match(/^BP0*(\d+)$/);
if (bp) return `bp${bp[1]}`;
if (/^PB.*02$/.test(expansion)) return "pb2";
if (expansion.startsWith("PB")) return "pb1";
const sd = expansion.match(/SD0*(\d+)$/);
if (sd) return `sd${sd[1]}`;
if (expansion.startsWith("CL")) return "cl1";
return expansion;
}

/**
 * Catalog order inside one product: school (group) blocks first, each from
 * serial 000 upward; the product's own numbering comes before reprint
 * inclusions (other segments, grouped by segment), so a reprinted live does
 * not interrupt the main member numbering. Members, then lives, then energy
 * at the same serial; plainest rarity first for the same number.
 */
function compareInProduct(a: CardRow, b: CardRow): number {
const groupRank = (r: CardRow) => {
const idx = GROUP_ORDER.indexOf(r.groupName);
return idx >= 0? idx: GROUP_ORDER.length;
};
const kindRank = (r: CardRow) =>
r.kind === "メンバー"? 0: r.kind === "ライブ"? 1: 2;
const mainRank = (r: CardRow) =>
segmentOf(r.cardNumber) === mainSegmentOf(r.expansion)? 0: 1;
const sa = serialOf(a.cardNumber);
const sb = serialOf(b.cardNumber);
const rarityRank = (r: CardRow) => RARITY_RANK[normalizeNumber(r.rare)]?? 4;
return (
groupRank(a) - groupRank(b) ||
mainRank(a) - mainRank(b) ||
segmentOf(a.cardNumber).localeCompare(segmentOf(b.cardNumber)) ||
sa.num - sb.num ||
kindRank(a) - kindRank(b) ||
sa.segment.localeCompare(sb.segment) ||
a.baseNumber.localeCompare(b.baseNumber) ||
rarityRank(a) - rarityRank(b) ||
a.id - b.id
);
}

// ---------------------------------------------------------------------------
// Official site sync
// ---------------------------------------------------------------------------

interface OfficialCard {
id: number;
picture?: string;
card_number?: string;
card_name?: string;
card_kind?: string;
rare?: string;
expansion?: string;
expansion_name?: string;
color?: string;
cost?: string;
heart?: string;
heart0?: string;
heart01?: string;
heart02?: string;
heart03?: string;
heart04?: string;
heart05?: string;
heart06?: string;
attack?: string;
text?: string;
}

async function fetchJson(url: string, signal: AbortSignal): Promise<unknown> {
const res = await fetch(url, {
signal,
headers: { "User-Agent": UA, Referer: "https://llofficial-cardgame.com/cardlist/"},
});
if (!res.ok) throw new Error(`公式サイトへの接続に失敗しました（${res.status}）`);
return res.json();
}

async function fetchAllCards(signal: AbortSignal): Promise<OfficialCard[]> {
const first = (await fetchJson(
`${API_BASE}/list?page=1&per_page=100&sort=old`,
signal,
)) as { total?: number; items?: OfficialCard[]};
const total = first.total?? 0;
const items: OfficialCard[] = [...(first.items?? [])];
const pages = Math.ceil(total / 100);
for (let start = 2; start <= pages; start += 8) {
const batch: Array<Promise<{ items?: OfficialCard[]}>> = [];
for (let page = start; page < Math.min(start + 8, pages + 1); page++) {
batch.push(
fetchJson(`${API_BASE}/list?page=${page}&per_page=100&sort=old`, signal) as Promise<{
items?: OfficialCard[];
}>,
);
}
for (const result of await Promise.all(batch)) {
items.push(...(result.items?? []));
}
}
if (items.length < 500) {
throw new Error(`公式カードリストの取得件数が少なすぎます（${items.length}件）`);
}
return items;
}

/** Parse the current ラブカポイント list: card number → points. */
async function fetchPoints(signal: AbortSignal): Promise<Map<string, number>> {
const points = new Map<string, number>();
try {
const res = await fetch(POINT_URL, {
signal,
headers: { "User-Agent": UA, Referer: "https://llofficial-cardgame.com/rule/"},
});
if (!res.ok) return points;
const html = await res.text();
const text = html
.replace(/<(script|style)[\s\S]*?<\/\1>/g, "")
.replace(/<[^>]+>/g, "\n")
.replace(/&amp;/g, "&")
.replace(/&nbsp;/g, " ");
const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
const marker = lines.findIndex((l) => l.includes("現在ポイントが設定されているカード"));
if (marker < 0) return points;
let current = 0;
for (const line of lines.slice(marker + 1)) {
const heading = line.match(/^([1-9])ポイント$/);
if (heading) {
current = Number(heading[1]);
continue;
}
if (current === 0) continue;
const token = line.replace(/^[(/]/, "").split(/\s+/)[0]?? "";
if (/^[A-Za-z][A-Za-z0-9!+\-＋]*-[A-Za-z0-9+\-＋]+$/.test(token) && token.includes("-")) {
points.set(normalizeNumber(token), current);
}
}
} catch {
/* points are secondary; an empty map keeps the catalog sync alive */
}
return points;
}

function toRow(card: OfficialCard, points: Map<string, number>): typeof schema.cards.$inferInsert {
const cardNumber = normalizeNumber(card.card_number?? "");
const kind = card.card_kind?? "";
const costText = (card.cost?? "").trim();
const costNum = /^\d+$/.test(costText)? Number(costText): null;
const attackRaw = (card.attack?? "").trim();
// A few special live printings carry the ALL blade heart as a bracketed
// token in the list API; store it as ALL1 like their other printings.
const attack = attackRaw === "[全ブレード]"? "ALL1": attackRaw;
const hearts = [
card.heart0, card.heart01, card.heart02, card.heart03,
card.heart04, card.heart05, card.heart06,
].map((v) => Number(v?? 0) || 0);
const text = (card.text?? "").trim();
return {
id: card.id,
cardNumber,
baseNumber: baseNumberOf(cardNumber),
name: (card.card_name?? "").trim(),
kind,
rare: normalizeNumber(card.rare?? ""),
expansion: card.expansion?? "",
expansionName: card.expansion_name?? "",
color: card.color?? "",
costText,
cost: kind === "メンバー"? costNum: null,
blade: kind === "メンバー" && /^\d+$/.test(attack)? Number(attack): null,
bladeHeart: kind === "ライブ"? attack: "",
hearts: JSON.stringify(hearts),
heartText: (card.heart?? "").trim(),
text: text === "-"? "": text,
picture: card.picture?? "",
groupName: groupOf(cardNumber),
tags: JSON.stringify(parseTags(text, kind, costText)),
refs: JSON.stringify(parseRefs(text)),
points: points.get(cardNumber)?? 0,
unitName: "",
liveScore: null,
detailSynced: 0,
};
}

// ---------------------------------------------------------------------------
// Unit / live score from the official detail endpoint
//
// The list API carries neither unit nor live score; the detail endpoint does
// (unit_name, and for lives blade_heart holds the numeric score). A member's
// or energy card's unit is fixed by its name (verified across printings:
// combo names and A-RISE / Saint Snow / Sunny Passion members have no
// unit_name), and a live's unit+score are fixed by its base number, so one
// detail call per name / live base number covers the whole catalog
// (~400 calls on first sync, then only newly appearing keys).
// ---------------------------------------------------------------------------

interface DetailInfo {
unitName: string;
liveScore: number | null;
/** Member blade heart label (赤1 / ALL1 / "-" for none); "" for non-members. */
bladeHeart: string;
}

const UNIT_CANONICAL: Record<string, string> = {
"みらくらぱーく!": "みらくらぱーく！",
"CYaRon!": "CYaRon！",
};

/** Groups that are themselves the unit when unit_name is empty. */
const GROUP_AS_UNIT = new Set(["A-RISE", "Saint Snow", "Sunny Passion"]);

function canonicalUnit(unitName: string, groupName: string): string {
const unit = UNIT_CANONICAL[unitName.trim()]?? unitName.trim();
if (unit) return unit;
return GROUP_AS_UNIT.has(groupName.trim())? groupName.trim(): "";
}

function detailKeyOf(row: {
kind: string;
baseNumber: string;
name: string;
}): string {
return row.kind === "ライブ"
? `L|${row.baseNumber}`
: `N|${normalizeIdentity(row.name)}`;
}

async function fetchDetailInfo(
id: number,
signal: AbortSignal,
): Promise<DetailInfo | null> {
try {
const data = (await fetchJson(`${API_BASE}/detail?id=${id}`, signal)) as {
card?: {
card_kind?: string;
unit_name?: string;
group_name?: string;
blade_heart?: string;
};
};
const card = data.card;
if (!card) return null;
const scoreText = (card.blade_heart?? "").trim();
return {
unitName: canonicalUnit(card.unit_name?? "", card.group_name?? ""),
liveScore:
card.card_kind === "ライブ" && /^\d+$/.test(scoreText)
? Number(scoreText)
: null,
// The list API carries a live's blade heart in `attack` but not a
// member's; the detail endpoint's blade_heart is the member's label
// ("-" when the member has none). Needed for エール heart totals.
bladeHeart: card.card_kind === "メンバー" ? scoreText || "-" : "",
};
} catch {
return null;
}
}

async function syncCatalog(ctx: Ctx) {
const db = ctx.db<typeof schema>();
// Unit/score already resolved in earlier syncs (or cached card details) are
// reused by detail key, so a daily sync only fetches details for new keys.
const known = new Map<string, DetailInfo>();
// Member blade hearts are fixed per base number (printings share them);
// a stored non-empty label ("-" included) counts as resolved.
const knownBladeHeart = new Map<string, string>();
for (const row of await loadCards(ctx)) {
if (row.kind === "メンバー" && row.bladeHeart) {
knownBladeHeart.set(row.baseNumber, row.bladeHeart);
}
if (row.detailSynced) {
known.set(detailKeyOf(row), {
unitName: row.unitName,
liveScore: row.liveScore,
bladeHeart: row.kind === "メンバー" ? row.bladeHeart : "",
});
} else if (row.detail) {
try {
const detail = JSON.parse(row.detail) as {
unitName?: string;
bladeHeart?: string;
};
const scoreText = (detail.bladeHeart?? "").trim();
known.set(detailKeyOf(row), {
unitName: canonicalUnit(detail.unitName?? "", ""),
liveScore:
row.kind === "ライブ" && /^\d+$/.test(scoreText)
? Number(scoreText)
: null,
bladeHeart: row.kind === "メンバー" ? scoreText : "",
});
if (row.kind === "メンバー" && scoreText) {
knownBladeHeart.set(row.baseNumber, scoreText);
}
} catch {
/* unparsable cache: the key is fetched fresh below */
}
}
}
return refreshData(ctx, CARDS_REFRESH, {
label: "公式カードリスト",
timeoutMs: 300_000,
fetch: async (signal) => {
const [official, points] = await Promise.all([
fetchAllCards(signal),
fetchPoints(signal),
]);
const rows = official.map((card) => toRow(card, points));
// Resolve unit/score for keys not known yet: one detail call per
// member/energy name and per live base number, in small parallel chunks.
// A failed detail leaves the key unresolved for the next sync instead of
// failing the whole catalog update.
const missing = new Map<string, number>();
const missingBlade = new Map<string, number>();
for (const row of rows) {
if (typeof row.id !== "number") continue;
const key = detailKeyOf({
kind: row.kind?? "",
baseNumber: row.baseNumber?? "",
name: row.name?? "",
});
if (!known.has(key) && !missing.has(key)) missing.set(key, row.id);
if (
row.kind === "メンバー" &&
row.baseNumber &&
!knownBladeHeart.has(row.baseNumber) &&
!missingBlade.has(row.baseNumber)
) {
missingBlade.set(row.baseNumber, row.id);
}
}
// One detail fetch can resolve a unit key and a blade-heart base at once.
const fetchIds = [...new Set([...missing.values(), ...missingBlade.values()])];
const fetched = new Map<number, DetailInfo>();
for (let start = 0; start < fetchIds.length; start += 12) {
const chunk = fetchIds.slice(start, start + 12);
const results = await Promise.all(
chunk.map(async (id) => [id, await fetchDetailInfo(id, signal)] as const),
);
for (const [id, info] of results) {
if (info) fetched.set(id, info);
}
}
for (const [key, id] of missing) {
const info = fetched.get(id);
if (info) known.set(key, info);
}
for (const [baseNumber, id] of missingBlade) {
const info = fetched.get(id);
if (info?.bladeHeart) knownBladeHeart.set(baseNumber, info.bladeHeart);
}
for (const row of rows) {
const info = known.get(
detailKeyOf({
kind: row.kind?? "",
baseNumber: row.baseNumber?? "",
name: row.name?? "",
}),
);
if (info) {
row.unitName = info.unitName;
row.liveScore = row.kind === "ライブ"? info.liveScore: null;
row.detailSynced = 1;
}
if (row.kind === "メンバー" && row.baseNumber) {
row.bladeHeart = knownBladeHeart.get(row.baseNumber)?? "";
}
}
return rows;
},
save: async (rows) => {
const statements: Array<BatchItem<"sqlite">> = [];
for (let i = 0; i < rows.length; i += 50) {
statements.push(
db
.insert(schema.cards)
.values(rows.slice(i, i + 50))
.onConflictDoUpdate({
target: schema.cards.id,
set: {
cardNumber: sql`excluded.card_number`,
baseNumber: sql`excluded.base_number`,
name: sql`excluded.name`,
kind: sql`excluded.kind`,
rare: sql`excluded.rare`,
expansion: sql`excluded.expansion`,
expansionName: sql`excluded.expansion_name`,
color: sql`excluded.color`,
costText: sql`excluded.cost_text`,
cost: sql`excluded.cost`,
blade: sql`excluded.blade`,
bladeHeart: sql`excluded.blade_heart`,
hearts: sql`excluded.hearts`,
heartText: sql`excluded.heart_text`,
text: sql`excluded.text`,
picture: sql`excluded.picture`,
groupName: sql`excluded.group_name`,
tags: sql`excluded.tags`,
refs: sql`excluded.refs`,
points: sql`excluded.points`,
unitName: sql`excluded.unit_name`,
liveScore: sql`excluded.live_score`,
detailSynced: sql`excluded.detail_synced`,
},
}),
);
}
statements.push(
db.delete(schema.cards).where(notInArray(schema.cards.id, rows.map((r) => r.id).filter((id): id is number => typeof id === 'number'))),
);
const [first,...rest] = statements;
if (first) await db.batch([first,...rest]);
// The catalog was just rewritten: drop the in-memory cache so the next
// search / getState reloads it instead of serving the pre-sync catalog.
invalidateCatalogCache();
},
});
}

// ---------------------------------------------------------------------------
// Catalog in-memory cache
//
// searchCards / getState used to re-read all ~3,000 catalog rows from the
// DB on every request and redo the derived work each time (tag re-derivation
// from card text, hearts JSON parsing, dedupe, catalog sort): ~20ms of
// server work per search. The catalog only changes when the official sync
// (or a card-detail backfill) writes it, so it is now loaded once, prepared
// (CardOut conversion, parsed hearts, effective tags, keyword haystack,
// deduped sets pre-sorted in catalog order, getState facets) and kept in
// memory; searches only filter the prepared lists. Every write path to the
// cards table invalidates the cache (see invalidateCatalogCache callers:
// syncCatalog's save and getCardDetail's backfill update).
// ---------------------------------------------------------------------------

/** One catalog row plus everything search needs, computed once at load. */
export interface PreparedCard {
  row: CardRow;
  out: CardOut;
  hearts: number[];
  tags: string[];
  /** Lowercased keyword haystack (keywordHaystack). */
  haystack: string;
  /** 英語の曲名・ユニット名・グループ名の、かな検索用の読み（kanaReadingLines）。 */
  readings: string;
}

export interface CatalogFacets {
  units: Array<{ unit: string; group: string; count: number }>;
  memberCosts: number[];
  /** メンバーの所持ブレード数（検索の選択肢）。 */
  memberBlades: number[];
  liveScores: number[];
}

export interface CatalogCache {
  rows: CardRow[];
  byId: Map<number, CardRow>;
  preparedById: Map<number, PreparedCard>;
  /** All printings, pre-sorted in catalog order (newest product first). */
  sortedAll: PreparedCard[];
  /** Representative printings (dedupeCards normal / P-priority), catalog order. */
  sortedDeduped: PreparedCard[];
  sortedDedupedP: PreparedCard[];
  facets: CatalogFacets;
}

function catalogOrder(a: CardRow, b: CardRow): number {
  return (
    productRank(b.expansion) - productRank(a.expansion) ||
    compareInProduct(a, b)
  );
}

export function buildCatalogCache(rows: CardRow[]): CatalogCache {
  const preparedById = new Map<number, PreparedCard>();
  for (const row of rows) {
    const out = toCard(row);
    preparedById.set(row.id, {
      row,
      out,
      hearts: out.hearts,
      tags: out.tags,
      readings: kanaReadingLines([row.name, row.unitName, row.groupName]),
      haystack: keywordHaystack({
        name: row.name,
        cardNumber: row.cardNumber,
        text: row.text,
        groupName: row.groupName,
        unitName: row.unitName,
        bladeHeart: row.bladeHeart,
        liveScore: row.liveScore,
        hearts: out.hearts,
        tags: out.tags,
      }),
    });
  }
  const prepare = (list: CardRow[]): PreparedCard[] =>
    list
      .map((row) => preparedById.get(row.id))
      .filter((p): p is PreparedCard => p !== undefined)
      .sort((a, b) => catalogOrder(a.row, b.row));
  const deduped = dedupeCards(rows);
  const unitMap = new Map<string, { group: string; count: number }>();
  for (const c of deduped) {
    if (!c.unitName) continue;
    const current = unitMap.get(c.unitName) ?? { group: c.groupName, count: 0 };
    current.count += 1;
    unitMap.set(c.unitName, current);
  }
  const groupRankOf = (group: string) => {
    const idx = GROUP_ORDER.indexOf(group);
    return idx >= 0 ? idx : GROUP_ORDER.length;
  };
  return {
    rows,
    byId: new Map(rows.map((row) => [row.id, row])),
    preparedById,
    sortedAll: prepare(rows),
    sortedDeduped: prepare(deduped),
    sortedDedupedP: prepare(dedupeCards(rows, "p")),
    facets: {
      units: [...unitMap.entries()]
        .map(([unit, { group, count }]) => ({ unit, group, count }))
        .sort(
          (a, b) =>
            groupRankOf(a.group) - groupRankOf(b.group) ||
            b.count - a.count ||
            a.unit.localeCompare(b.unit, "ja"),
        ),
      memberCosts: [
        ...new Set(
          deduped
            .filter((c) => c.kind === "メンバー" && c.cost !== null)
            .map((c) => c.cost as number),
        ),
      ].sort((a, b) => a - b),
      memberBlades: [
        ...new Set(
          deduped
            .filter((c) => c.kind === "メンバー" && c.blade !== null)
            .map((c) => c.blade as number),
        ),
      ].sort((a, b) => a - b),
      liveScores: [
        ...new Set(
          deduped
            .filter((c) => c.kind === "ライブ" && c.liveScore !== null)
            .map((c) => c.liveScore as number),
        ),
      ].sort((a, b) => a - b),
    },
  };
}

let catalogCache: CatalogCache | null = null;
let catalogCacheLoad: Promise<CatalogCache> | null = null;
let catalogCacheGeneration = 0;

/** Drops the in-memory catalog; the next read reloads it from the DB. */
function invalidateCatalogCache(): void {
  catalogCache = null;
  catalogCacheGeneration += 1;
}

async function getCatalogCache(ctx: Ctx): Promise<CatalogCache> {
  if (catalogCache) return catalogCache;
  if (!catalogCacheLoad) {
    const generation = catalogCacheGeneration;
    catalogCacheLoad = (async () => {
      const rows = await ctx
        .db<typeof schema>()
        .select()
        .from(schema.cards)
        .orderBy(asc(schema.cards.id));
      const cache = buildCatalogCache(rows);
      // A sync may have invalidated (and rewritten) the catalog while this
      // load was in flight; only keep the result if it is still current.
      if (generation === catalogCacheGeneration) catalogCache = cache;
      return cache;
    })().finally(() => {
      catalogCacheLoad = null;
    });
  }
  return catalogCacheLoad;
}

async function loadCards(ctx: Ctx): Promise<CardRow[]> {
  return (await getCatalogCache(ctx)).rows;
}

export interface CatalogSearchArgs {
  keyword: string;
  kind: string;
  groups: string[];
  unit: string;
  costMin: number | null;
  costMax: number | null;
  /** メンバーの所持ブレード数の下限・上限（null = 指定なし）。 */
  bladeMin?: number | null;
  bladeMax?: number | null;
  dedupe: boolean;
  pOnly: boolean;
  bladeHeart: string;
  drawBladeHeart: boolean;
  liveScore: number | null;
  heartMins: number[];
  /** 色ごとの個数ボタン（桃..紫の6色）。空の色は指定なし。 */
  heartCounts?: string[][];
  /** 能力の種類・効果タグ（登場時・起動・ドローなど）。選んだものをすべて持つカードだけ。 */
  abilityTags?: string[];
  limit: number;
  offset: number;
}

/**
 * Filters a prepared catalog list. The base lists are pre-sorted in catalog
 * order and the comparator is a total order (it ends in card id), so
 * filtering a pre-sorted list yields exactly the rows the old
 * filter-then-sort handler returned, in the same order.
 */
export function searchCatalog(
  cache: CatalogCache,
  args: CatalogSearchArgs,
): { total: number; cards: CardOut[] } {
  const base = args.pOnly
    ? cache.sortedDedupedP
    : args.dedupe
      ? cache.sortedDeduped
      : cache.sortedAll;
  const keyword = args.keyword.trim().toLowerCase();
  const words = keyword ? keyword.split(/\s+/) : [];
  // heartMins[i] is the minimum count for HEART_COLORS[i + 1] (桃..紫),
  // applied to member possessed hearts and live required hearts alike.
  // 無 is not searchable here (members never possess colorless hearts).
  const heartMins = args.heartMins
    .map((min, i) => ({ idx: i + 1, min }))
    .filter(({ min }) => min > 0);
  const heartCountsActive = (args.heartCounts ?? []).some((picked) => picked.length > 0);
  const matched: PreparedCard[] = [];
  for (const p of base) {
    const c = p.row;
    // 「すべて」はエネルギーなし。エネルギーは種類ボタンでのみ表示する。
    if (args.kind ? c.kind !== args.kind : c.kind === "エネルギー") continue;
    if (args.groups.length > 0 && !args.groups.includes(c.groupName)) continue;
    if (args.unit === "__none__") {
      if (c.unitName) continue;
    } else if (args.unit && c.unitName !== args.unit) continue;
    if (args.costMin !== null && (c.cost === null || c.cost < args.costMin))
      continue;
    if (args.costMax !== null && (c.cost === null || c.cost > args.costMax))
      continue;
    if (args.bladeMin != null && (c.blade === null || c.blade < args.bladeMin))
      continue;
    if (args.bladeMax != null && (c.blade === null || c.blade > args.bladeMax))
      continue;
    // ブレードハート・所持/要求ハートはメンバーとライブの両方を対象にする。
    // 種類フィルター（すべて/メンバー/ライブ）がそのまま種類の絞り込みになる。
    if (
      args.bladeHeart &&
      !matchesBladeHeart(c, args.bladeHeart, args.drawBladeHeart)
    )
      continue;
    if (args.drawBladeHeart && !matchesBladeHeart(c, "ドロー")) continue;
    // スコアはライブ専用。種類が何であれメンバー/エネルギーは混ざらない。
    if (
      args.liveScore !== null &&
      (c.kind !== "ライブ" || c.liveScore !== args.liveScore)
    )
      continue;
    if (heartMins.length > 0 && !matchesHeartMins(c, p.hearts, heartMins))
      continue;
    if (heartCountsActive && !matchesHeartCounts(c, p.hearts, args.heartCounts!))
      continue;
    if (
      args.abilityTags &&
      args.abilityTags.length > 0 &&
      !args.abilityTags.every((t) => p.tags.includes(t))
    )
      continue;
    // 検索対象はカード自体の情報のみ（cardMatchesKeyword 参照）。
    // 収録商品名は対象外: 「プレミアム」の部分文字列「ミア」などで
    // 無関係なカードが混ざるため。haystack はキャッシュ構築時に計算済み。
    if (words.length > 0 &&
      !words.every((word) => p.haystack.includes(word) || matchesKanaReading(p.readings, word)))
      continue;
    matched.push(p);
  }
  return {
    total: matched.length,
    cards: matched
      .slice(args.offset, args.offset + args.limit)
      .map((p) => p.out),
  };
}

// ---------------------------------------------------------------------------
// Deck analysis
// ---------------------------------------------------------------------------

interface DeckEntry {
card: CardOut;
count: number;
}

const COST_BUCKETS: Array<{ label: string; test: (cost: number) => boolean}> = [
{ label: "0-3", test: (c) => c <= 3},
{ label: "4", test: (c) => c === 4},
{ label: "5-8", test: (c) => c >= 5 && c <= 8},
{ label: "9", test: (c) => c === 9},
{ label: "10-11", test: (c) => c >= 10 && c <= 11},
{ label: "12-15", test: (c) => c >= 12 && c <= 15},
{ label: "16+", test: (c) => c >= 16},
];

function analyze(entries: DeckEntry[]) {
const members = entries.filter((e) => e.card.kind === "メンバー");
const lives = entries.filter((e) => e.card.kind === "ライブ");
const energies = entries.filter((e) => e.card.kind === "エネルギー");
const sum = (list: DeckEntry[]) => list.reduce((a, e) => a + e.count, 0);
const memberCount = sum(members);
const liveCount = sum(lives);
const energyCount = sum(energies);
const points = entries.reduce((a, e) => a + e.card.points * e.count, 0);

const costCurve = COST_BUCKETS.map((bucket) => ({
label: bucket.label,
count: members.reduce(
(a, e) => a + (e.card.cost!== null && bucket.test(e.card.cost)? e.count: 0),
0,
),
}));

const warnings: string[] = [];
if (memberCount!== 48) warnings.push(`メンバーが${memberCount}枚です（48枚ちょうど必要）`);
if (liveCount!== 12) warnings.push(`ライブが${liveCount}枚です（12枚ちょうど必要）`);
if (energyCount!== 12) warnings.push(`エネルギーが${energyCount}枚です（12枚ちょうど必要）`);
const byBaseNumber = new Map<string, { name: string; count: number}>();
for (const e of entries) {
if (e.card.kind === "エネルギー") continue;
const current = byBaseNumber.get(e.card.baseNumber)?? { name: e.card.name, count: 0};
current.count += e.count;
byBaseNumber.set(e.card.baseNumber, current);
}
for (const [baseNumber, { name, count }] of byBaseNumber) {
if (count > 4) {
warnings.push(`${name}（${baseNumber}）が${count}枚入っています（同一カードナンバーは4枚まで）`);
}
}
if (points > 9) warnings.push(`ラブカポイント合計が${points}です（9以下にする必要があります）`);

return {
memberCount,
liveCount,
energyCount,
points,
costCurve,
warnings,
legal: warnings.length === 0,
};
}

const statsSchema = z.object({
memberCount: z.number(),
liveCount: z.number(),
energyCount: z.number(),
points: z.number(),
costCurve: z.array(z.object({ label: z.string(), count: z.number()})),
warnings: z.array(z.string()),
legal: z.boolean(),
});

async function loadDeckEntries(ctx: Ctx, deckId: number): Promise<DeckEntry[]> {
const db = ctx.db<typeof schema>();
const rows = await db
.select({ count: schema.deckCards.count, card: schema.cards})
.from(schema.deckCards)
.innerJoin(schema.cards, eq(schema.deckCards.cardId, schema.cards.id))
.where(eq(schema.deckCards.deckId, deckId));
return rows
.map((r) => ({ card: toCard(r.card), count: r.count}))
.sort((a, b) => {
const kindOrder = (k: string) => (k === "メンバー"? 0: k === "ライブ"? 1: 2);
return (
kindOrder(a.card.kind) - kindOrder(b.card.kind) ||
(a.card.cost?? 99) - (b.card.cost?? 99) ||
a.card.name.localeCompare(b.card.name, "ja")
);
});
}

/**
 * キーカードは決定的に1枚選ぶ。メンバーがいれば最高コスト、同点なら
 * 採用枚数・ポイント・ブレードの多い順。メンバーがいなければライブ
 * （スコア・枚数順）、それもなければエネルギー（枚数順）。
 */
function keyCardOf(entries: DeckEntry[], manualCardId?: number | null) {
const manual =
manualCardId != null
? entries.find((e) => e.card.id === manualCardId)
: undefined;
if (manual) {
return {
id: manual.card.id,
name: manual.card.name,
cardNumber: manual.card.cardNumber,
kind: manual.card.kind,
count: manual.count,
};
}
const byName = (a: DeckEntry, b: DeckEntry) =>
a.card.name.localeCompare(b.card.name, "ja") ||
a.card.cardNumber.localeCompare(b.card.cardNumber) ||
a.card.id - b.card.id;
const members = entries
.filter((e) => e.card.kind === "メンバー")
.sort(
(a, b) =>
(b.card.cost ?? -1) - (a.card.cost ?? -1) ||
b.count - a.count ||
b.card.points - a.card.points ||
(b.card.blade ?? 0) - (a.card.blade ?? 0) ||
byName(a, b),
);
const lives = entries
.filter((e) => e.card.kind === "ライブ")
.sort(
(a, b) =>
(b.card.liveScore ?? -1) - (a.card.liveScore ?? -1) ||
b.count - a.count ||
b.card.points - a.card.points ||
byName(a, b),
);
const energies = entries
.filter((e) => e.card.kind === "エネルギー")
.sort((a, b) => b.count - a.count || byName(a, b));
const key = members[0] ?? lives[0] ?? energies[0];
if (!key) return null;
return {
id: key.card.id,
name: key.card.name,
cardNumber: key.card.cardNumber,
kind: key.card.kind,
count: key.count,
};
}

function deckEntriesFingerprint(
entries: Array<{ cardId: number; count: number }>,
): string {
return entries
.filter((e) => e.count > 0)
.map((e) => `${e.cardId}:${e.count}`)
.sort()
.join(",");
}


const deckEntriesRequest = z
.array(
z.object({
cardId: z.number().int(),
count: z.number().int().min(1).max(60),
}),
)
.max(200);

/** Validates entry card ids against the catalog and merges duplicates. */
async function checkedEntryCounts(
ctx: Ctx,
entries: Array<{ cardId: number; count: number }>,
): Promise<Map<number, number>> {
const counts = new Map<number, number>();
for (const entry of entries) {
const count = (counts.get(entry.cardId) ?? 0) + entry.count;
if (count > 60) throw new Error("同じカードの枚数が多すぎます");
counts.set(entry.cardId, count);
}
const cardIds = [...counts.keys()];
if (cardIds.length > 0) {
const cardRows = await ctx
.db<typeof schema>()
.select({ id: schema.cards.id })
.from(schema.cards)
.where(inArray(schema.cards.id, cardIds));
if (cardRows.length !== cardIds.length) {
throw new Error(
"カードリストにないカードが含まれています。公式リストを更新してからもう一度お試しください",
);
}
}
return counts;
}

/** Japan-time YYMMDDhhmmss (e.g. 2026-12-18 10:49:34 JST -> "261218104934"). */
function japanTimeDeckName(date = new Date()): string {
const parts = new Intl.DateTimeFormat("en-GB", {
timeZone: "Asia/Tokyo",
year: "2-digit",
month: "2-digit",
day: "2-digit",
hour: "2-digit",
minute: "2-digit",
second: "2-digit",
hourCycle: "h23",
}).formatToParts(date);
const get = (type: string) =>
parts.find((part) => part.type === type)?.value ?? "00";
return `${get("year")}${get("month")}${get("day")}${get("hour")}${get("minute")}${get("second")}`;
}

/** Appends " (2)", " (3)", ... when an auto-generated name already exists. */
function uniqueAutoDeckName(existing: Set<string>, base: string): string {
if (!existing.has(base)) return base;
for (let n = 2; ; n += 1) {
const candidate = `${base} (${n})`;
if (!existing.has(candidate)) return candidate;
}
}

// ---------------------------------------------------------------------------
// Deck backup (デッキの自動バックアップ)
//
// Saved decks kept disappearing whenever the app was edited, even though no
// app code deletes them: the database the app runs against can come back as
// an older snapshot after an edit, while blob storage (which already holds
// the cached card images) carries over. So every deck mutation also mirrors
// all decks into a JSON blob, and the client checks that backup on load and
// restores any deck the database has lost (see restoreDeckBackup). Entries
// are keyed by card number so a restore survives catalog re-syncs.
// ---------------------------------------------------------------------------

const DECK_BACKUP_KEY = "deck-backup/decks.json";

const deckBackupSchema = z.object({
version: z.literal(1),
savedAt: z.number(),
decks: z.array(
z.object({
name: z.string().trim().min(1).max(80),
groupName: z.string().max(40).default(""),
note: z.string().max(500).default(""),
deckCode: z.string().max(20).default(""),
keyCardNumber: z.string().max(40).default(""),
deckCodeIssuedAt: z.string().nullable().default(null),
createdAt: z.string().nullable().default(null),
updatedAt: z.string().nullable().default(null),
entries: z.array(
z.object({
cardNumber: z.string().max(40),
count: z.number().int().min(1).max(60),
}),
).max(200),
syncId: z.string().max(40).default(""),
syncBase: z.string().max(80).default(""),
}),
).max(200),
});

type DeckBackup = z.infer<typeof deckBackupSchema>;

const syncDeckSchema = deckBackupSchema.shape.decks.element.omit({ syncId: true, syncBase: true });

/** Identity of a deck's contents, for telling "already saved" from "lost". */
function deckFingerprint(
name: string,
entries: Array<{ cardNumber: string; count: number}>,
): string {
const parts = entries
.map((e) => `${normalizeNumber(e.cardNumber)}x${e.count}`)
.sort();
return `${name}\n${parts.join(",")}`;
}

async function snapshotDecks(ctx: Ctx): Promise<DeckBackup> {
const db = ctx.db<typeof schema>();
const deckRows = await db.select().from(schema.decks).orderBy(asc(schema.decks.id));
const entryRows = await db
.select({
deckId: schema.deckCards.deckId,
cardId: schema.deckCards.cardId,
count: schema.deckCards.count,
cardNumber: schema.cards.cardNumber,
})
.from(schema.deckCards)
.innerJoin(schema.cards, eq(schema.deckCards.cardId, schema.cards.id));
const entriesByDeck = new Map<
number,
Array<{ cardId: number; cardNumber: string; count: number}>
>();
for (const row of entryRows) {
const list = entriesByDeck.get(row.deckId) ?? [];
list.push({
cardId: row.cardId,
cardNumber: row.cardNumber,
count: row.count,
});
entriesByDeck.set(row.deckId, list);
}
return {
version: 1,
savedAt: Date.now(),
decks: deckRows.map((deck) => ({
name: deck.name,
groupName: deck.groupName,
note: deck.note,
deckCode: deck.deckCode,
keyCardNumber:
(entriesByDeck.get(deck.id) ?? []).find(
(e) => e.cardId === deck.keyCardId,
)?.cardNumber ?? "",
deckCodeIssuedAt: deck.deckCodeIssuedAt?.toISOString() ?? null,
createdAt: deck.createdAt.toISOString(),
updatedAt: deck.updatedAt.toISOString(),
entries: (entriesByDeck.get(deck.id) ?? []).map(
({ cardNumber, count }) => ({ cardNumber, count }),
),
syncId: deck.syncId,
syncBase: deck.syncBase,
})),
};
}

/**
 * Mirrors all decks into blob storage. Best-effort: a failed backup must
 * never fail the deck edit itself, and the next mutation rewrites it.
 */
async function writeDeckBackup(ctx: Ctx): Promise<void> {
try {
const backup = await snapshotDecks(ctx);
await ctx.blobs.put(
DECK_BACKUP_KEY,
new TextEncoder().encode(JSON.stringify(backup)),
{ contentType: "application/json"},
);
} catch {
// The deck edit already succeeded; the backup retries on the next one.
}
}

async function deckBackupInfo(
ctx: Ctx,
): Promise<{ url: string; savedAt: string} | null> {
try {
const head = await ctx.blobs.head(DECK_BACKUP_KEY);
if (!head) return null;
return {
url: await ctx.blobs.getUrl(DECK_BACKUP_KEY),
savedAt: new Date(head.updatedAtMs).toISOString(),
};
} catch {
return null;
}
}

// ---------------------------------------------------------------------------
// Card images
//
// ブラウザ版: 画像は公式サイトのものを直接表示する（getCardImages がURLを返す）。
// 以前のMuse版にあった、画像の保存・縮小・キャッシュ用のコードは削除済み。
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Deck Log (デッキログ / ブシナビ連携)
//
// Bushiroad's official deck tool Deck Log issues deck codes that Bushinavi
// accepts for event deck registration ("デッキコードから登録する"). There is
// no public API, but the Deck Log web app itself talks to JSON endpoints
// under /system/app/api/ (verified 2026-12-17):
//   POST view/{code}    -> published deck (title, list, sub_list) by code
//   POST create/        -> one-time token for publishing (no login needed)
//   POST check/11       -> construction check (11 = ラブカ game_title_id)
//   POST publish/11     -> issues a deck code, returns {status, deck_id}
// Publishing without a Bushinavi session issues a standalone code that is
// not tied to a Bushinavi account; the user registers it in Bushinavi by
// entering the code. Card numbers must use the fullwidth ＋ (R＋), a
// halfwidth + is silently unrecognized. Responses can be slow, so each
// request gets a generous timeout and token+check run in parallel.
// ---------------------------------------------------------------------------

const DECKLOG_BASE = "https://decklog.bushiroad.com";
const DECKLOG_GAME_ID = 11; // ラブライブ！シリーズ オフィシャルカードゲーム
const DECKLOG_TITLE_MAX = 25;

const REGULATION_LABELS: Record<string, string> = {
  S: "スタンダード",
  H: "スタンダード（ハーフデッキ）",
  O: "その他",
};

function deckLogViewUrl(code: string): string {
  return `${DECKLOG_BASE}/view/${code}`;
}

/** Accepts a bare deck code or a Deck Log view URL; returns the code or "". */
function parseDeckCodeInput(input: string): string {
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/decklog\.bushiroad\.com\/view\/([A-Za-z0-9]+)/);
  const candidate = (urlMatch?.[1] ?? trimmed).trim().toUpperCase();
  return /^[A-Z0-9]{4,10}$/.test(candidate) ? candidate : "";
}

/** Deck Log card numbers use fullwidth ＋ for parallel rarities (R＋). */
function toDeckLogNumber(cardNumber: string): string {
  return normalizeNumber(cardNumber).replace(/\+/g, "＋");
}

/** Check messages arrive as HTML fragments; flatten to plain text lines. */
function stripDeckLogHtml(messages: unknown): string[] {
  if (!Array.isArray(messages)) return [];
  return messages
    .map((m) =>
      String(m)
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<[^>]+>/g, "")
        .trim(),
    )
    .filter(Boolean);
}

// The app runs entirely in the browser, and Deck Log does not allow
// cross-site requests, so calls go through a small Cloudflare Worker relay
// (source: relay/decklog-relay.js) that forwards only whitelisted Deck Log
// API paths. The relay sets Referer/User-Agent itself (browsers can't).
// Set this to the relay's URL (no trailing slash), e.g.
// "https://loveca-decklog.example.workers.dev".
export const DECKLOG_RELAY = "https://loveca-decklog.loveca-tool.workers.dev";

async function deckLogPost(
  path: string,
  payload: Record<string, unknown>,
  _referer: string,
): Promise<Record<string, unknown>> {
  if (!DECKLOG_RELAY) {
    throw new Error(
      "デッキログへの中継係がまだ設定されていないため、デッキログに接続できません。",
    );
  }
  let res: Response;
  try {
    // text/plain keeps this a "simple" request (no CORS preflight round trip);
    // the relay forwards the body to Deck Log as JSON.
    res = await fetch(`${DECKLOG_RELAY}${path}`, {
      method: "POST",
      signal: AbortSignal.timeout(60000),
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error(
      "デッキログに接続できませんでした。時間をおいて再度お試しください。",
    );
  }
  if (res.status === 403 || res.status === 404 || res.status === 405) {
    throw new Error(
      `デッキログへの中継係がこの問い合わせを受け付けませんでした（${res.status}）。`,
    );
  }
  if (!res.ok) {
    throw new Error(
      `デッキログがエラーを返しました（${res.status}）。時間をおいて再度お試しください。`,
    );
  }
  const data: unknown = await res.json().catch(() => null);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("デッキログの応答を読み取れませんでした。");
  }
  return data as Record<string, unknown>;
}

type DeckLogCard = { cardNumber: string; count: number; name: string };

function deckLogCards(value: unknown): DeckLogCard[] {
  if (!Array.isArray(value)) return [];
  const cards: DeckLogCard[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const cardNumber = typeof row.card_number === "string" ? row.card_number : "";
    const count = Number(row.num ?? 0);
    if (!cardNumber || !Number.isFinite(count) || count <= 0) continue;
    cards.push({
      cardNumber,
      count: Math.min(60, Math.floor(count)),
      name: typeof row.name === "string" ? row.name : "",
    });
  }
  return cards;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

const deckSummarySchema = z.object({
id: z.number(),
name: z.string(),
groupName: z.string(),
note: z.string(),
deckCode: z.string(),
deckCodeIssuedAt: z.string().nullable(),
memberCount: z.number(),
liveCount: z.number(),
energyCount: z.number(),
points: z.number(),
legal: z.boolean(),
updatedAt: z.string(),
keyCardId: z.number().nullable(),
keyCard: z
.object({
id: z.number(),
name: z.string(),
cardNumber: z.string(),
kind: z.string(),
count: z.number(),
})
.nullable(),
});

export const Actions = {
getState: defineAction({
description:
"Returns catalog sync status, unit, member-cost and live-score filter facets, and the user's deck summaries.",
request: z.object({}),
response: z.object({
status: refreshStatusSchema,
totalCards: z.number(),
units: z.array(
z.object({ unit: z.string(), group: z.string(), count: z.number()}),
),
memberCosts: z.array(z.number()),
memberBlades: z.array(z.number()),
liveScores: z.array(z.number()),
decks: z.array(deckSummarySchema),
deckBackup: z
.object({ url: z.string(), savedAt: z.string()})
.nullable(),
}),
async handler(ctx) {
const db = ctx.db<typeof schema>();
const catalog = await getCatalogCache(ctx);
const cards = catalog.rows;
// First load after the backup feature shipped (or after blob storage was
// cleared): mirror the decks that exist now so they are protected before
// the next edit. An existing backup is never overwritten here — if the
// database came back older than the backup, the client restores from it.
let backup = await deckBackupInfo(ctx);
const deckRows = await db
.select()
.from(schema.decks)
.orderBy(desc(schema.decks.updatedAt));
if (!backup && deckRows.length > 0) {
await writeDeckBackup(ctx);
backup = await deckBackupInfo(ctx);
}
const decks = [];
for (const deck of deckRows) {
const entries = await loadDeckEntries(ctx, deck.id);
const stats = analyze(entries);
decks.push({
id: deck.id,
name: deck.name,
groupName: deck.groupName,
note: deck.note,
deckCode: deck.deckCode,
deckCodeIssuedAt: deck.deckCodeIssuedAt?.toISOString() ?? null,
memberCount: stats.memberCount,
liveCount: stats.liveCount,
energyCount: stats.energyCount,
points: stats.points,
legal: stats.legal,
updatedAt: deck.updatedAt.toISOString(),
keyCardId:
deck.keyCardId !== null &&
entries.some((e) => e.card.id === deck.keyCardId)
? deck.keyCardId
: null,
keyCard: keyCardOf(entries, deck.keyCardId),
});
}
return {
status: await refreshStatus(ctx, CARDS_REFRESH),
totalCards: cards.length,
units: catalog.facets.units,
memberCosts: catalog.facets.memberCosts,
memberBlades: catalog.facets.memberBlades,
liveScores: catalog.facets.liveScores,
decks,
deckBackup: backup,
};
},
}),

syncCards: defineAction({
description:
"Fetches the full official card list and the current ラブカポイント list, replacing the stored catalog only on success.",
request: z.object({}),
response: z.object({
status: refreshStatusSchema,
totalCards: z.number(),
}),
async handler(ctx) {
const status = await syncCatalog(ctx).catch(() =>
refreshStatus(ctx, CARDS_REFRESH),
);
const cards = await loadCards(ctx);
ctx.invalidateQueries();
return { status, totalCards: cards.length};
},
}),

searchCards: defineAction({
description:
"Searches the stored official catalog by keyword, kind (all excludes energy), groups (empty = all groups; multiple groups are unioned), unit (\"__none__\" = no unit), member cost range, blade heart (one type at a time; members and lives, including a live's スコア icon and \"none\" for no blade heart), drawBladeHeart (the ドロー icon, ANDed with the blade heart selection), live score (live cards only), and hearts per color (heartMins for 桃/赤/黄/緑/青/紫, minimum counts; heartCounts per color, any of exactly 1/2/3, \"4+\" or \"0\" = 含まない; member possessed hearts and live required hearts alike); order is newest product first, school blocks from serial 000 inside each product, reprint inclusions after the main numbering. The keyword matches only the card's own fields — name, card number, card text, group name, unit name, role tags, blade heart, heart colors/counts and live score — never the product/set (expansion) name, whose substrings (e.g. ミア inside プレミアム) otherwise flood name searches with unrelated cards.",
request: z.object({
keyword: z.string().max(100).default(""),
kind: z.string().max(20).default(""),
groups: z.array(z.string().max(40)).max(12).default([]),
unit: z.string().max(40).default(""),
costMin: z.number().int().min(0).max(30).nullable().default(null),
costMax: z.number().int().min(0).max(30).nullable().default(null),
bladeMin: z.number().int().min(0).max(30).nullable().default(null),
bladeMax: z.number().int().min(0).max(30).nullable().default(null),
dedupe: z.boolean().default(true),
pOnly: z.boolean().default(false),
bladeHeart: z.string().max(20).default(""),
drawBladeHeart: z.boolean().default(false),
liveScore: z.number().int().min(0).max(20).nullable().default(null),
heartMins: z
.array(z.number().int().min(0).max(9))
.length(6)
.default([0, 0, 0, 0, 0, 0]),
heartCounts: z
.array(z.array(z.enum(["0", "1", "2", "3", "4+"])).max(5))
.length(6)
.default([[], [], [], [], [], []]),
abilityTags: z.array(z.string().max(20)).max(20).default([]),
limit: z.number().int().min(1).max(120).default(60),
offset: z.number().int().min(0).default(0),
}),
response: z.object({
total: z.number(),
cards: z.array(cardSchema),
}),
async handler(ctx, args) {
// In-memory catalog cache: rows, tags, hearts, keyword haystacks and the
// pre-sorted deduped lists are prepared once per catalog version, so a
// search is a filter pass only (see buildCatalogCache / searchCatalog).
const catalog = await getCatalogCache(ctx);
return searchCatalog(catalog, args);
},
}),

getCardImages: defineAction({
description:
"Returns a thumbnail URL (our own light WebP copy, by size) plus the official-site URL as a fallback for each given card id.",
request: z.object({
ids: z.array(z.number().int()).min(1).max(120),
size: z.enum(["small", "medium", "large"]).default("large"),
}),
response: z.object({
images: z.array(
z.object({
id: z.number(),
url: z.string().nullable(),
fallbackUrl: z.string().nullable().optional(),
}),
),
}),
async handler(ctx, args) {
const uniqueIds = [...new Set(args.ids)];
const rows = await ctx
.db<typeof schema>()
.select()
.from(schema.cards)
.where(inArray(schema.cards.id, uniqueIds));
const rowById = new Map(rows.map((row) => [row.id, row]));
const urlById = new Map<number, { url: string; fallbackUrl: string } | null>();
for (const id of uniqueIds) {
const row = rowById.get(id);
urlById.set(
id,
row && row.picture
? {
url: thumbPath(row.picture, args.size),
fallbackUrl: IMAGE_BASE + encodeURI(row.picture),
}
: null,
);
}
return {
images: uniqueIds.map((id) => ({
id,
url: urlById.get(id)?.url ?? null,
fallbackUrl: urlById.get(id)?.fallbackUrl ?? null,
})),
};
},
}),

getCardDetail: defineAction({
description:
"Returns one card with its official detail (work, group, unit).",
request: z.object({ id: z.number().int()}),
response: z.object({
card: cardSchema,
detail: z
.object({
workTitle: z.string(),
groupName: z.string(),
unitName: z.string(),
bladeHeart: z.string(),
})
.nullable(),
}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const [row] = await db
.select()
.from(schema.cards)
.where(eq(schema.cards.id, args.id));
if (!row) throw new Error("カードが見つかりませんでした");
let detail: {
workTitle: string;
groupName: string;
unitName: string;
bladeHeart: string;
} | null = null;
if (row.detail) {
try {
detail = JSON.parse(row.detail) as typeof detail;
} catch {
detail = null;
}
}
if (!detail) {
try {
const data = (await fetchJson(
`${API_BASE}/detail?id=${row.id}`,
new AbortController().signal,
)) as {
card?: {
work_title?: string;
group_name?: string;
unit_name?: string;
blade_heart?: string;
};
};
detail = {
workTitle: data.card?.work_title?? "",
groupName: data.card?.group_name?? "",
unitName: canonicalUnit(data.card?.unit_name?? "", data.card?.group_name?? ""),
bladeHeart: data.card?.blade_heart?? "",
};
const scoreText = detail.bladeHeart.trim();
row.unitName = detail.unitName;
row.liveScore =
row.kind === "ライブ" && /^\d+$/.test(scoreText)? Number(scoreText): row.liveScore;
if (row.kind === "メンバー" && scoreText) row.bladeHeart = scoreText;
row.detailSynced = 1;
await db
.update(schema.cards)
.set({
detail: JSON.stringify(detail),
unitName: row.unitName,
liveScore: row.liveScore,
bladeHeart: row.bladeHeart,
detailSynced: 1,
})
.where(eq(schema.cards.id, row.id));
// The backfill changed this card's unit/score/blade heart: the cached
// catalog (search facets, haystacks) must be rebuilt on next read.
invalidateCatalogCache();
} catch {
detail = null;
}
}
return { card: toCard(row), detail};
},
}),

createDeck: defineAction({
description:
"Creates a saved deck immediately (empty or incomplete decks are allowed); a blank name gets a Japan-time YYMMDDhhmmss name, with a numeric suffix if that name already exists.",
request: z.object({
name: z.string().trim().max(80).default(""),
groupName: z.string().max(40).default(""),
note: z.string().max(500).default(""),
entries: deckEntriesRequest.default([]),
}),
response: z.object({
id: z.number(),
name: z.string(),
groupName: z.string(),
note: z.string(),
deckCode: z.string(),
deckCodeIssuedAt: z.string().nullable(),
updatedAt: z.string(),
}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const counts = await checkedEntryCounts(ctx, args.entries);
let name = args.name;
if (!name) {
const existing = await db.select({ name: schema.decks.name }).from(schema.decks);
name = uniqueAutoDeckName(
new Set(existing.map((d) => d.name)),
japanTimeDeckName(),
);
}
const now = new Date();
const [inserted] = await db
.insert(schema.decks)
.values({
name,
groupName: args.groupName,
note: args.note,
deckCode: "",
deckCodeIssuedAt: null,
createdAt: now,
updatedAt: now,
})
.returning();
if (!inserted) throw new Error("デッキを作成できませんでした");
if (counts.size > 0) {
await db.insert(schema.deckCards).values(
[...counts.entries()].map(([cardId, count]) => ({
deckId: inserted.id,
cardId,
count,
})),
);
}
await writeDeckBackup(ctx);
ctx.invalidateQueries();
return {
id: inserted.id,
name,
groupName: args.groupName,
note: args.note,
deckCode: "",
deckCodeIssuedAt: null,
updatedAt: now.toISOString(),
};
},
}),

updateDeckContents: defineAction({
description:
"Autosaves a saved deck's card entries (and optionally its name, group and note); changing the recipe clears any issued deck code so it must be reissued, while metadata-only changes keep it.",
request: z.object({
deckId: z.number().int(),
entries: deckEntriesRequest,
name: z.string().trim().min(1).max(80).optional(),
groupName: z.string().max(40).optional(),
note: z.string().max(500).optional(),
}),
response: z.object({
id: z.number(),
name: z.string(),
groupName: z.string(),
note: z.string(),
deckCode: z.string(),
deckCodeIssuedAt: z.string().nullable(),
deckCodeRemoved: z.boolean(),
updatedAt: z.string(),
}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const [target] = await db
.select()
.from(schema.decks)
.where(eq(schema.decks.id, args.deckId));
if (!target) throw new Error("編集中のデッキが見つかりませんでした");
const counts = await checkedEntryCounts(ctx, args.entries);
const oldEntries = await db
.select()
.from(schema.deckCards)
.where(eq(schema.deckCards.deckId, target.id));
const recipeChanged =
deckEntriesFingerprint(oldEntries) !==
deckEntriesFingerprint(
[...counts.entries()].map(([cardId, count]) => ({ cardId, count })),
);
const deckCodeRemoved = recipeChanged && target.deckCode !== "";
const deckCode = recipeChanged ? "" : target.deckCode;
const deckCodeIssuedAt = recipeChanged ? null : target.deckCodeIssuedAt;
const keyCardId =
target.keyCardId !== null && counts.has(target.keyCardId)
? target.keyCardId
: null;
const name = args.name ?? target.name;
const groupName = args.groupName ?? target.groupName;
const note = args.note ?? target.note;
const now = new Date();
const statements: BatchItem<"sqlite">[] = [
db.delete(schema.deckCards).where(eq(schema.deckCards.deckId, target.id)),
];
if (counts.size > 0) {
statements.push(
db.insert(schema.deckCards).values(
[...counts.entries()].map(([cardId, count]) => ({
deckId: target.id,
cardId,
count,
})),
),
);
}
statements.push(
db
.update(schema.decks)
.set({
name,
groupName,
note,
keyCardId,
deckCode,
deckCodeIssuedAt,
updatedAt: now,
})
.where(eq(schema.decks.id, target.id)),
);
const [first, ...rest] = statements;
if (first) await db.batch([first, ...rest]);
await writeDeckBackup(ctx);
ctx.invalidateQueries();
return {
id: target.id,
name,
groupName,
note,
deckCode,
deckCodeIssuedAt: deckCodeIssuedAt?.toISOString() ?? null,
deckCodeRemoved,
updatedAt: now.toISOString(),
};
},
}),

updateDeckNote: defineAction({
description:
"Autosaves a saved deck's construction note only; the issued deck code is kept.",
request: z.object({
id: z.number().int(),
note: z.string().max(500),
}),
response: z.object({
id: z.number(),
note: z.string(),
updatedAt: z.string(),
}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const [target] = await db
.select({ id: schema.decks.id })
.from(schema.decks)
.where(eq(schema.decks.id, args.id));
if (!target) throw new Error("編集中のデッキが見つかりませんでした");
const now = new Date();
await db
.update(schema.decks)
.set({ note: args.note, updatedAt: now })
.where(eq(schema.decks.id, args.id));
await writeDeckBackup(ctx);
ctx.invalidateQueries();
return { id: args.id, note: args.note, updatedAt: now.toISOString() };
},
}),

setDeckKeyCard: defineAction({
description:
"Sets a saved deck's manually chosen key card (must be in the deck), or clears it with null to return to automatic selection.",
request: z.object({
deckId: z.number().int(),
cardId: z.number().int().nullable(),
}),
response: z.object({ ok: z.boolean(), keyCardId: z.number().nullable()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const [deck] = await db
.select()
.from(schema.decks)
.where(eq(schema.decks.id, args.deckId));
if (!deck) throw new Error("デッキが見つかりませんでした");
if (args.cardId !== null) {
const entries = await loadDeckEntries(ctx, args.deckId);
if (!entries.some((e) => e.card.id === args.cardId)) {
throw new Error("キーカードはデッキ内のカードから選んでください");
}
}
await db
.update(schema.decks)
.set({ keyCardId: args.cardId })
.where(eq(schema.decks.id, args.deckId));
await writeDeckBackup(ctx);
ctx.invalidateQueries();
return { ok: true, keyCardId: args.cardId};
},
}),

updateDeck: defineAction({
description:
"Renames a deck; group and note are only changed when provided, so renaming never overwrites a note being autosaved. The issued deck code is kept.",
request: z.object({
id: z.number().int(),
name: z.string().trim().min(1).max(80),
groupName: z.string().max(40).optional(),
note: z.string().max(500).optional(),
}),
response: z.object({ ok: z.boolean()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const [target] = await db
.select()
.from(schema.decks)
.where(eq(schema.decks.id, args.id));
if (!target) throw new Error("デッキが見つかりませんでした");
await db
.update(schema.decks)
.set({
name: args.name,
groupName: args.groupName ?? target.groupName,
note: args.note ?? target.note,
updatedAt: new Date(),
})
.where(eq(schema.decks.id, args.id));
await writeDeckBackup(ctx);
ctx.invalidateQueries();
return { ok: true};
},
}),

duplicateDeck: defineAction({
description:
"Duplicates a saved deck under a new name (save-as), copying all card entries, group and note.",
request: z.object({
id: z.number().int(),
name: z.string().trim().min(1).max(80).optional(),
}),
response: z.object({ id: z.number()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const [source] = await db
.select()
.from(schema.decks)
.where(eq(schema.decks.id, args.id));
if (!source) throw new Error("デッキが見つかりませんでした");
const [inserted] = await db
.insert(schema.decks)
.values({
name: args.name ?? `${source.name} のコピー`.slice(0, 80),
groupName: source.groupName,
note: source.note,
keyCardId: source.keyCardId,
})
.returning();
if (!inserted) throw new Error("デッキを複製できませんでした");
const entries = await db
.select()
.from(schema.deckCards)
.where(eq(schema.deckCards.deckId, args.id));
if (entries.length > 0) {
await db.insert(schema.deckCards).values(
entries.map((e) => ({
deckId: inserted.id,
cardId: e.cardId,
count: e.count,
})),
);
}
await writeDeckBackup(ctx);
ctx.invalidateQueries();
return { id: inserted.id};
},
}),

deleteDeck: defineAction({
description: "Deletes a deck and its card entries.",
request: z.object({ id: z.number().int()}),
response: z.object({ ok: z.boolean(), syncId: z.string(), syncBase: z.string()}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const [target] = await db
.select()
.from(schema.decks)
.where(eq(schema.decks.id, args.id));
await db.batch([
db.delete(schema.deckCards).where(eq(schema.deckCards.deckId, args.id)),
db.delete(schema.decks).where(eq(schema.decks.id, args.id)),
]);
await writeDeckBackup(ctx);
ctx.invalidateQueries();
return { ok: true, syncId: target?.syncId ?? "", syncBase: target?.syncBase ?? ""};
},
}),

exportSyncDecks: defineAction({
description: "共通のデッキ置き場とそろえるため、保存デッキを番号つきで返す。",
request: z.object({}),
response: z.object({
decks: z.array(syncDeckSchema.extend({ id: z.number(), syncId: z.string(), syncBase: z.string() })),
}),
async handler(ctx) {
const ids = await ctx
.db<typeof schema>()
.select({ id: schema.decks.id })
.from(schema.decks)
.orderBy(asc(schema.decks.id));
const { decks } = await snapshotDecks(ctx);
return { decks: decks.map((deck, i) => ({ ...deck, id: ids[i]?.id ?? 0 })) };
},
}),

applySyncDecks: defineAction({
description: "共通のデッキ置き場から届いた変更を、保存デッキに反映する。",
request: z.object({
assign: z.array(z.object({ id: z.number().int(), syncId: z.string().min(1).max(40) })),
upserts: z.array(z.object({ syncId: z.string().min(1).max(40), data: syncDeckSchema })),
deletes: z.array(z.string()),
}),
response: z.object({ changedIds: z.array(z.number()), deletedIds: z.array(z.number()) }),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
for (const { id, syncId } of args.assign) {
await db.update(schema.decks).set({ syncId }).where(eq(schema.decks.id, id));
}
const changedIds: number[] = [];
const byNumber =
args.upserts.length > 0
? new Map((await loadCards(ctx)).map((c) => [normalizeNumber(c.cardNumber), c]))
: new Map<string, Awaited<ReturnType<typeof loadCards>>[number]>();
const dateOf = (text: string | null) => {
const date = text ? new Date(text) : new Date();
return Number.isNaN(date.getTime()) ? new Date() : date;
};
for (const { syncId, data } of args.upserts) {
const picks = new Map<number, number>();
for (const entry of data.entries) {
const card = byNumber.get(normalizeNumber(entry.cardNumber));
if (card) picks.set(card.id, Math.min(60, (picks.get(card.id) ?? 0) + entry.count));
}
const keyCard = data.keyCardNumber ? byNumber.get(normalizeNumber(data.keyCardNumber)) : undefined;
const values = {
name: data.name,
groupName: data.groupName,
note: data.note,
keyCardId: keyCard && picks.has(keyCard.id) ? keyCard.id : null,
deckCode: data.deckCode,
deckCodeIssuedAt: data.deckCodeIssuedAt ? new Date(data.deckCodeIssuedAt) : null,
createdAt: dateOf(data.createdAt),
updatedAt: dateOf(data.updatedAt),
syncId,
};
const [existing] = await db
.select({ id: schema.decks.id })
.from(schema.decks)
.where(eq(schema.decks.syncId, syncId));
let deckId = existing?.id;
if (deckId === undefined) {
const [inserted] = await db.insert(schema.decks).values(values).returning();
if (!inserted) throw new Error("デッキを保存できませんでした");
deckId = inserted.id;
} else {
await db.update(schema.decks).set(values).where(eq(schema.decks.id, deckId));
await db.delete(schema.deckCards).where(eq(schema.deckCards.deckId, deckId));
}
if (picks.size > 0) {
const id = deckId;
await db
.insert(schema.deckCards)
.values([...picks.entries()].map(([cardId, count]) => ({ deckId: id, cardId, count })));
}
changedIds.push(deckId);
}
const deletedIds: number[] = [];
for (const syncId of args.deletes) {
const [existing] = await db
.select({ id: schema.decks.id })
.from(schema.decks)
.where(eq(schema.decks.syncId, syncId));
if (!existing) continue;
await db.batch([
db.delete(schema.deckCards).where(eq(schema.deckCards.deckId, existing.id)),
db.delete(schema.decks).where(eq(schema.decks.id, existing.id)),
]);
deletedIds.push(existing.id);
}
return { changedIds, deletedIds };
},
}),

setSyncBases: defineAction({
description: "前回そろえたときの内容の印を、デッキと一緒に保存する。",
request: z.object({
bases: z.array(z.object({ syncId: z.string().min(1), base: z.string().max(80) })),
refresh: z.boolean().default(false),
}),
response: z.object({ ok: z.boolean() }),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
for (const { syncId, base } of args.bases) {
await db.update(schema.decks).set({ syncBase: base }).where(eq(schema.decks.syncId, syncId));
}
await writeDeckBackup(ctx);
if (args.refresh) ctx.invalidateQueries();
return { ok: true };
},
}),

clearSyncMarks: defineAction({
description: "共通のデッキ置き場から外したとき、番号と印を消す（デッキは残す）。",
request: z.object({}),
response: z.object({ ok: z.boolean() }),
async handler(ctx) {
await ctx.db<typeof schema>().update(schema.decks).set({ syncId: "", syncBase: "" });
await writeDeckBackup(ctx);
return { ok: true };
},
}),

restoreDeckBackup: defineAction({
description:
"Restores saved decks from the automatic deck backup (or an exported backup file) that are missing from the database, e.g. after an app edit rolled the data back. Decks already present are left untouched.",
request: z.object({
backup: z.string().min(2).max(2_000_000),
force: z.boolean().default(false),
}),
response: z.object({
restored: z.number(),
restoredNames: z.array(z.string()),
skippedStale: z.boolean(),
}),
async handler(ctx, args) {
let parsed: unknown;
try {
parsed = JSON.parse(args.backup);
} catch {
throw new Error("バックアップを読み取れませんでした");
}
const result = deckBackupSchema.safeParse(parsed);
if (!result.success) {
throw new Error("バックアップの形式が正しくありません");
}
const backup = result.data;
const db = ctx.db<typeof schema>();
const deckRows = await db.select().from(schema.decks);
// A backup older than the newest deck edit is stale (its write failed
// after a later change, possibly a deletion): restoring from it could
// resurrect a deck the user deleted on purpose. A rolled-back database
// is older than the backup, so genuine losses still restore. Manual
// file imports pass force.
const newestUpdate = deckRows.reduce(
(max, d) => Math.max(max, d.updatedAt.getTime()),
0,
);
if (!args.force && deckRows.length > 0 && backup.savedAt + 5000 < newestUpdate) {
return { restored: 0, restoredNames: [], skippedStale: true};
}
const current = await snapshotDecks(ctx);
const existing = new Set(
current.decks.map((d) => deckFingerprint(d.name, d.entries)),
);
const missing = backup.decks.filter(
(d) => !existing.has(deckFingerprint(d.name, d.entries)),
);
if (missing.length === 0) {
return { restored: 0, restoredNames: [], skippedStale: false};
}
const all = await loadCards(ctx);
const byNumber = new Map(all.map((c) => [normalizeNumber(c.cardNumber), c]));
const restoredNames: string[] = [];
// 同じ番号のデッキがすでにあるときは、別のデッキとして戻す。
const usedSyncIds = new Set(current.decks.map((d) => d.syncId).filter(Boolean));
for (const deck of missing) {
// 手で読み込んだファイルのデッキは、消した印に負けないよう新しいデッキとして扱う。
const keepSync = !args.force && deck.syncId !== "" && !usedSyncIds.has(deck.syncId);
if (keepSync) usedSyncIds.add(deck.syncId);
const picks = new Map<number, number>();
for (const entry of deck.entries) {
const card = byNumber.get(normalizeNumber(entry.cardNumber));
if (!card) continue;
picks.set(card.id, Math.min(60, (picks.get(card.id) ?? 0) + entry.count));
}
const keyCard = deck.keyCardNumber
? byNumber.get(normalizeNumber(deck.keyCardNumber))
: undefined;
const createdAt = deck.createdAt ? new Date(deck.createdAt) : new Date();
const updatedAt = deck.updatedAt ? new Date(deck.updatedAt) : new Date();
const [inserted] = await db
.insert(schema.decks)
.values({
name: deck.name,
groupName: deck.groupName,
note: deck.note,
syncId: keepSync ? deck.syncId : "",
// カードが見つからず欠けたときは、置き場の内容を上書きしないよう印を外す。
syncBase:
keepSync && deck.entries.every((e) => byNumber.has(normalizeNumber(e.cardNumber)))
? deck.syncBase
: "",
keyCardId: keyCard && picks.has(keyCard.id) ? keyCard.id : null,
deckCode: deck.deckCode,
deckCodeIssuedAt: deck.deckCodeIssuedAt
? new Date(deck.deckCodeIssuedAt)
: null,
createdAt: Number.isNaN(createdAt.getTime()) ? new Date() : createdAt,
updatedAt: Number.isNaN(updatedAt.getTime()) ? new Date() : updatedAt,
})
.returning();
if (!inserted) continue;
if (picks.size > 0) {
await db.insert(schema.deckCards).values(
[...picks.entries()].map(([cardId, count]) => ({
deckId: inserted.id,
cardId,
count,
})),
);
}
restoredNames.push(deck.name);
}
await writeDeckBackup(ctx);
ctx.invalidateQueries();
return {
restored: restoredNames.length,
restoredNames,
skippedStale: false,
};
},
}),

getDeck: defineAction({
description:
"Returns a deck's entries with full card data and construction stats.",
request: z.object({ id: z.number().int()}),
response: z.object({
deck: z.object({
id: z.number(),
name: z.string(),
groupName: z.string(),
note: z.string(),
keyCardId: z.number().nullable(),
deckCode: z.string(),
deckCodeIssuedAt: z.string().nullable(),
updatedAt: z.string(),
}),
entries: z.array(z.object({ card: cardSchema, count: z.number()})),
stats: statsSchema,
}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const [deck] = await db
.select()
.from(schema.decks)
.where(eq(schema.decks.id, args.id));
if (!deck) throw new Error("デッキが見つかりませんでした");
const entries = await loadDeckEntries(ctx, args.id);
const stats = analyze(entries);


return {
deck: {
id: deck.id,
name: deck.name,
groupName: deck.groupName,
note: deck.note,
keyCardId:
deck.keyCardId !== null &&
entries.some((e) => e.card.id === deck.keyCardId)
? deck.keyCardId
: null,
deckCode: deck.deckCode,
deckCodeIssuedAt: deck.deckCodeIssuedAt?.toISOString() ?? null,
updatedAt: deck.updatedAt.toISOString(),
},
entries,
stats,
};
},
}),

importDeck: defineAction({
description:
"Creates a deck from a pasted list of card numbers with counts, reporting lines that did not match.",
request: z.object({
name: z.string().trim().min(1).max(80),
text: z.string().min(1).max(20000),
}),
response: z.object({
id: z.number(),
imported: z.number(),
unmatched: z.array(z.string()),
}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const all = await loadCards(ctx);
const byNumber = new Map(all.map((c) => [normalizeNumber(c.cardNumber), c]));
const byBase = new Map<string, CardRow>();
for (const c of dedupeCards(all)) byBase.set(c.baseNumber, c);
const picks = new Map<number, number>();
const unmatched: string[] = [];
for (const rawLine of args.text.split("\n")) {
const line = rawLine.trim();
if (!line) continue;
const tokenMatch = line.match(/[A-Za-z][A-Za-z0-9!+\-＋]*-[A-Za-z0-9+\-＋]+/);
const token = tokenMatch? normalizeNumber(tokenMatch[0]): "";
const card = byNumber.get(token)?? byBase.get(baseNumberOf(token));
if (!card) {
unmatched.push(line);
continue;
}
const countMatch = line.replace(tokenMatch?.[0]?? "", "").match(/(\d+)\s*枚?/);
const count = Math.min(12, Math.max(1, Number(countMatch?.[1]?? 1) || 1));
picks.set(card.id, Math.min(12, (picks.get(card.id)?? 0) + count));
}
const [deck] = await db.insert(schema.decks).values({ name: args.name}).returning();
if (!deck) throw new Error("デッキを作成できませんでした");
if (picks.size > 0) {
await db.insert(schema.deckCards).values(
[...picks.entries()].map(([cardId, count]) => ({
deckId: deck.id,
cardId,
count,
})),
);
}
await writeDeckBackup(ctx);
ctx.invalidateQueries();
return {
id: deck.id,
imported: [...picks.values()].reduce((a, b) => a + b, 0),
unmatched: unmatched.slice(0, 20),
};
},
}),

importDeckCode: defineAction({
description:
"Imports a published Deck Log deck by its deck code (or Deck Log URL) into a new saved deck, matching cards against the synced catalog.",
request: z.object({
code: z.string().trim().min(1).max(200),
name: z.string().trim().max(80).default(""),
}),
response: z.object({
id: z.number(),
deckCode: z.string(),
url: z.string(),
title: z.string(),
regulation: z.string(),
imported: z.number(),
memberCount: z.number(),
liveCount: z.number(),
energyCount: z.number(),
unmatched: z.array(z.string()),
}),
async handler(ctx, args) {
const code = parseDeckCodeInput(args.code);
if (!code) {
throw new Error(
"デッキコードを読み取れませんでした。5〜6文字のコードか、デッキログのURL（https://decklog.bushiroad.com/view/XXXXX）を貼ってください。",
);
}
const data = await deckLogPost(
`/system/app/api/view/${code}`,
{},
deckLogViewUrl(code),
);
if (!data.id) {
throw new Error(
`デッキコード「${code}」のデッキが見つかりませんでした。コードが正しいか、発行済みのコードか確認してください（発行されていないコードは読み取れません）。`,
);
}
if (Number(data.game_title_id) !== DECKLOG_GAME_ID) {
throw new Error(
"このデッキコードはラブライブ！シリーズ オフィシャルカードゲームのデッキではありません。",
);
}
const mainCards = deckLogCards(data.list);
const energyCards = deckLogCards(data.sub_list);
if (mainCards.length === 0 && energyCards.length === 0) {
throw new Error("このデッキコードにはカードが入っていませんでした。");
}
const db = ctx.db<typeof schema>();
const all = await loadCards(ctx);
if (all.length === 0) {
throw new Error(
"カードリストがまだ読み込まれていません。先に公式カードリストを更新してください。",
);
}
const byNumber = new Map(all.map((c) => [normalizeNumber(c.cardNumber), c]));
const byBase = new Map<string, CardRow>();
for (const c of dedupeCards(all)) byBase.set(c.baseNumber, c);
const picks = new Map<number, { card: CardRow; count: number }>();
const unmatched: string[] = [];
for (const item of [...mainCards, ...energyCards]) {
const normalized = normalizeNumber(item.cardNumber);
const card = byNumber.get(normalized) ?? byBase.get(baseNumberOf(normalized));
if (!card) {
unmatched.push(
`${item.cardNumber} ×${item.count}${item.name ? ` ${item.name}` : ""}`,
);
continue;
}
const entry = picks.get(card.id) ?? { card, count: 0 };
entry.count = Math.min(60, entry.count + item.count);
picks.set(card.id, entry);
}
if (picks.size === 0) {
throw new Error(
"デッキのカードが今のカードリストに見つかりませんでした。公式カードリストを更新してから再度お試しください。",
);
}
const title = typeof data.title === "string" ? data.title.trim() : "";
const regulationCode =
typeof data.deck_param1 === "string" ? data.deck_param1 : "";
const regulation = REGULATION_LABELS[regulationCode] ?? regulationCode;
const name = (args.name || title || `デッキコード ${code}`).slice(0, 80);
const now = new Date();
const [deck] = await db
.insert(schema.decks)
.values({
name,
note: `デッキコード「${code}」から取り込み${regulation ? `（構築：${regulation}）` : ""}\n${deckLogViewUrl(code)}`,
deckCode: code,
deckCodeIssuedAt: now,
createdAt: now,
updatedAt: now,
})
.returning();
if (!deck) throw new Error("デッキを作成できませんでした");
await db.insert(schema.deckCards).values(
[...picks.entries()].map(([cardId, entry]) => ({
deckId: deck.id,
cardId,
count: entry.count,
})),
);
const countOf = (kind: string) =>
[...picks.values()]
.filter((e) => e.card.kind === kind)
.reduce((a, e) => a + e.count, 0);
await writeDeckBackup(ctx);
ctx.invalidateQueries();
return {
id: deck.id,
deckCode: code,
url: deckLogViewUrl(code),
title,
regulation,
imported: [...picks.values()].reduce((a, e) => a + e.count, 0),
memberCount: countOf("メンバー"),
liveCount: countOf("ライブ"),
energyCount: countOf("エネルギー"),
unmatched: unmatched.slice(0, 20),
};
},
}),

publishDeckCode: defineAction({
description:
"Issues a Deck Log deck code for a saved deck (no Bushinavi login needed); the code can then be registered in Bushinavi via デッキコードから登録する. With force=false it only checks construction and reports Deck Log's errors; force=true publishes anyway when only rule errors remain.",
request: z.object({
deckId: z.number().int(),
force: z.boolean().default(false),
}),
response: z.object({
ok: z.boolean(),
needsConfirmation: z.boolean(),
deckCode: z.string(),
url: z.string(),
publishedTitle: z.string(),
errors: z.array(z.string()),
warnings: z.array(z.string()),
}),
async handler(ctx, args) {
const db = ctx.db<typeof schema>();
const [deck] = await db
.select()
.from(schema.decks)
.where(eq(schema.decks.id, args.deckId));
if (!deck) throw new Error("デッキが見つかりませんでした");
const entries = await loadDeckEntries(ctx, args.deckId);
const main = entries.filter((e) => e.card.kind !== "エネルギー");
const energy = entries.filter((e) => e.card.kind === "エネルギー");
if (main.length === 0) {
throw new Error(
"メンバー／ライブカードが入っていないため、デッキコードを発行できません。",
);
}
const publishedTitle = deck.name.slice(0, DECKLOG_TITLE_MAX);
const payload: Record<string, unknown> = {
id: "",
title: publishedTitle,
post_deckrecipe: 0,
memo: "",
deck_param1: "S",
deck_param2: "",
add_param1: "",
add_param2: "",
no: main.map((e) => toDeckLogNumber(e.card.cardNumber)),
num: main.map((e) => e.count),
sub_no: energy.map((e) => toDeckLogNumber(e.card.cardNumber)),
sub_num: energy.map((e) => e.count),
p_no: [],
p_num: [],
p_slot: [],
has_session: false,
};
const referer = `${DECKLOG_BASE}/create?c=${DECKLOG_GAME_ID}`;
// Token issuance and the construction check are independent; run both at
// once because Deck Log responses can each take tens of seconds.
const [tokenData, checkData] = await Promise.all([
deckLogPost("/system/app/api/create/", {}, referer),
deckLogPost(`/system/app/api/check/${DECKLOG_GAME_ID}`, payload, referer),
]);
const requireErrors = stripDeckLogHtml(checkData.require);
const recipeErrors = stripDeckLogHtml(checkData.recipe_require);
const ruleErrors = stripDeckLogHtml(checkData.error);
const warnings = stripDeckLogHtml(checkData.warning);
const errors = [...requireErrors, ...recipeErrors, ...ruleErrors];
if (requireErrors.length > 0 || (errors.length > 0 && !args.force)) {
return {
ok: false,
needsConfirmation: requireErrors.length === 0 && errors.length > 0,
deckCode: "",
url: "",
publishedTitle,
errors,
warnings,
};
}
const publishPayload: Record<string, unknown> = {
...payload,
// A deck whose totals are off cannot be posted to the recipe search.
post_deckrecipe: recipeErrors.length > 0 ? 0 : payload.post_deckrecipe,
deck_id: "",
token_id: tokenData.token_id,
token: tokenData.token,
};
const publishData = await deckLogPost(
`/system/app/api/publish/${DECKLOG_GAME_ID}`,
publishPayload,
referer,
);
const deckCode =
typeof publishData.deck_id === "string" ? publishData.deck_id : "";
if (publishData.status !== "OK" || !deckCode) {
throw new Error(
"デッキコードの発行に失敗しました。時間をおいて再度お試しください。",
);
}
const now = new Date();
await db
.update(schema.decks)
.set({ deckCode, deckCodeIssuedAt: now, updatedAt: now })
.where(eq(schema.decks.id, args.deckId));
await writeDeckBackup(ctx);
ctx.invalidateQueries();
return {
ok: true,
needsConfirmation: false,
deckCode,
url: deckLogViewUrl(deckCode),
publishedTitle,
errors,
warnings,
};
},
}),
} satisfies ActionsModule;
