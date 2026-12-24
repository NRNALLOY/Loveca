import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { OneScreen, SafeAreaTopScrim } from "./local/ui";
import { useCardDrag, type DragSource } from "./local/cardDrag";
import { actionFields } from "./local/fields";
import {
  clearSoloHistory,
  loadSoloHistory,
  saveSoloSnapshot,
  trimSoloHistory,
} from "./local/soloHistory";
import {
  clearCheckedWish,
  getWishItems,
  mergeWishFromBackup,
  setWishChecked,
  setWishMemo,
  setWishQty,
  useWishItems,
  type WishItem,
} from "./local/wishlist";
import { setSyncHooks, startSync, syncEngine } from "./local/sync";
import { parsePassphrase } from "./local/syncCrypto";
import { SyncPanel, SyncStatusLine } from "./SyncPanel";
import { api, type ApiResponse } from "./api";
import { LogFullView, LogMobileScreen, LogPanel, type ZonesNow } from "./SoloLog";
import {
  appendMovesToLast,
  cardRefOf,
  diffZoneSnapshots,
  settleLimboMoves,
  takeZoneSnapshot,
  type LogCardRef,
  type LogPhase,
  type SoloLogEvent,
  type ZoneSnapshot,
} from "./soloLogData";
import {
  abilityTextLabel,
  bladeHeartColorOf,
  cardMatchesRef,
  cardOnlyRefs,
  constituentNames,
  distinctNameCount,
  distinctValueCount,
  effectStepLabel,
  filterLabel,
  groupRefsOf,
  hasBladeHeartIcon,
  matchesFilter,
  matchesName,
  parseCardAbilities,
  treatAsRefsOf,
  unitRefsOf,
  TRIGGER_LABELS,
  type AbilityCondition,
  type AbilityTrigger,
  type AutoEventSpec,
  type CardFilter,
  type ConstantEffect,
  type CountFormula,
  type EffectStep,
  type ParsedAbility,
  type StageMemberCountSpec,
} from "./abilityParser";
// ユーザー提供ZIP（llofficial-cardgame.com-images.zip）の公式ハート画像。
// 外部直リンクではなくアプリ内アセットとして組み込む。
import heartColorlessImage from "./assets/hearts/heart-colorless.png";
import heartPinkImage from "./assets/hearts/heart-pink.png";
import heartRedImage from "./assets/hearts/heart-red.png";
import heartYellowImage from "./assets/hearts/heart-yellow.png";
import heartGreenImage from "./assets/hearts/heart-green.png";
import heartBlueImage from "./assets/hearts/heart-blue.png";
import heartPurpleImage from "./assets/hearts/heart-purple.png";
import bladeHeartPinkImage from "./assets/hearts/blade-heart-pink.png";
import bladeHeartRedImage from "./assets/hearts/blade-heart-red.png";
import bladeHeartYellowImage from "./assets/hearts/blade-heart-yellow.png";
import bladeHeartGreenImage from "./assets/hearts/blade-heart-green.png";
import bladeHeartBlueImage from "./assets/hearts/blade-heart-blue.png";
import bladeHeartPurpleImage from "./assets/hearts/blade-heart-purple.png";
import bladeHeartColorlessImage from "./assets/hearts/blade-heart-colorless.png";
import bladeHeartOrangeImage from "./assets/hearts/blade-heart-orange.png";
import bladeHeartAllImage from "./assets/hearts/blade-heart-all.png";

const FIELDS = actionFields();

type State = ApiResponse<typeof api, "getState">;
type Card = ApiResponse<typeof api, "searchCards">["cards"][number];
type DeckData = ApiResponse<typeof api, "getDeck">;
type CardDetail = ApiResponse<typeof api, "getCardDetail">;
type DeckEntry = { card: Card; count: number };
type SavedEntryRef = { cardId: number; count: number };

/**
 * 編集中の保存済みデッキ。枚数・メモの変更はこの内容へ即時反映し、
 * サーバーへ自動保存する（未保存のまま保持する仕組みはない）。
 */
type EditingDeck = {
  id: number;
  name: string;
  groupName: string;
  note: string;
  entries: DeckEntry[];
  deckCode: string;
  deckCodeIssuedAt: string | null;
  updatedAt: string;
  /** レシピ変更で発行済みコードが削除された直後かどうか（再発行案内用）。 */
  codeRemoved: boolean;
};

/**
 * 旧方式で端末に残っている編集内容。起動時に一度だけ保存済みデッキへ
 * 移行し、移行できたら保存領域ごと削除する。それ以外の用途はない。
 */
type LegacyDeckDraft = {
  sourceDeckId: number | null;
  name: string;
  groupName: string;
  note: string;
  entries: DeckEntry[];
  savedName: string;
  savedGroupName: string;
  savedNote: string;
  savedEntries: SavedEntryRef[];
};

type DeckStats = {
  memberCount: number;
  liveCount: number;
  energyCount: number;
  points: number;
  costCurve: Array<{ label: string; count: number }>;
  warnings: string[];
  legal: boolean;
};

const LEGACY_DECK_DRAFT_STORAGE_KEY = "loveca-deck-draft-v1";
const EDITING_DECK_STORAGE_KEY = "loveca-deck-id";
/** 下書きとして保管中のデッキ（前回セッションで編集中だったもの）。 */
const DRAFT_DECK_STORAGE_KEY = "loveca-draft-deck-id";

function readStoredDeckId(key: string): number | null {
  try {
    const id = Number(localStorage.getItem(key));
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

function entryRefs(entries: DeckEntry[]): SavedEntryRef[] {
  return entries
    .filter((e) => e.count > 0)
    .map((e) => ({ cardId: e.card.id, count: e.count }));
}

function entryFingerprint(entries: SavedEntryRef[]): string {
  return entries
    .filter((e) => e.count > 0)
    .map((e) => `${e.cardId}:${e.count}`)
    .sort()
    .join(",");
}

function sortDeckEntries(entries: DeckEntry[]): DeckEntry[] {
  const kindOrder = (kind: string) => (kind === "メンバー" ? 0 : kind === "ライブ" ? 1 : 2);
  return [...entries].sort(
    (a, b) =>
      kindOrder(a.card.kind) - kindOrder(b.card.kind) ||
      (a.card.cost ?? 99) - (b.card.cost ?? 99) ||
      a.card.name.localeCompare(b.card.name, "ja") ||
      a.card.cardNumber.localeCompare(b.card.cardNumber),
  );
}

function editingDeckFromSaved(data: DeckData): EditingDeck {
  return {
    id: data.deck.id,
    name: data.deck.name,
    groupName: data.deck.groupName,
    note: data.deck.note,
    entries: sortDeckEntries(data.entries),
    deckCode: data.deck.deckCode,
    deckCodeIssuedAt: data.deck.deckCodeIssuedAt,
    updatedAt: data.deck.updatedAt,
    codeRemoved: false,
  };
}

/** 旧方式の編集内容が保存済みレシピと食い違っているか（移行が必要か）。 */
function legacyDraftNeedsMigration(draft: LegacyDeckDraft): boolean {
  return (
    draft.sourceDeckId === null ||
    entryFingerprint(entryRefs(draft.entries)) !==
      entryFingerprint(draft.savedEntries) ||
    draft.name !== draft.savedName ||
    draft.groupName !== draft.savedGroupName ||
    draft.note !== draft.savedNote
  );
}

function loadLegacyDeckDraft(): LegacyDeckDraft | null {
  try {
    const raw = localStorage.getItem(LEGACY_DECK_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LegacyDeckDraft>;
    if (
      typeof parsed.name !== "string" ||
      !Array.isArray(parsed.entries) ||
      !Array.isArray(parsed.savedEntries)
    ) {
      return null;
    }
    const entries = parsed.entries.filter(
      (e): e is DeckEntry =>
        !!e &&
        typeof e === "object" &&
        typeof e.count === "number" &&
        e.count > 0 &&
        !!e.card &&
        typeof e.card.id === "number" &&
        typeof e.card.name === "string" &&
        typeof e.card.cardNumber === "string" &&
        typeof e.card.kind === "string",
    );
    return {
      sourceDeckId:
        typeof parsed.sourceDeckId === "number" ? parsed.sourceDeckId : null,
      name: parsed.name,
      groupName: typeof parsed.groupName === "string" ? parsed.groupName : "",
      note: typeof parsed.note === "string" ? parsed.note : "",
      entries: sortDeckEntries(entries),
      savedName: typeof parsed.savedName === "string" ? parsed.savedName : parsed.name,
      savedGroupName:
        typeof parsed.savedGroupName === "string" ? parsed.savedGroupName : "",
      savedNote: typeof parsed.savedNote === "string" ? parsed.savedNote : "",
      savedEntries: parsed.savedEntries.filter(
        (e): e is SavedEntryRef =>
          !!e && typeof e.cardId === "number" && typeof e.count === "number",
      ),
    };
  } catch {
    return null;
  }
}

/** サーバー側 analyze と同じ構築条件を編集中デッキでも即時に判定する。 */
function analyzeDeckEntries(entries: DeckEntry[]): DeckStats {
  const members = entries.filter((e) => e.card.kind === "メンバー");
  const lives = entries.filter((e) => e.card.kind === "ライブ");
  const energies = entries.filter((e) => e.card.kind === "エネルギー");
  const sum = (list: DeckEntry[]) => list.reduce((a, e) => a + e.count, 0);
  const memberCount = sum(members);
  const liveCount = sum(lives);
  const energyCount = sum(energies);
  const points = entries.reduce((a, e) => a + e.card.points * e.count, 0);
  const buckets: Array<{ label: string; test: (cost: number) => boolean }> = [
    { label: "0-3", test: (c) => c <= 3 },
    { label: "4", test: (c) => c === 4 },
    { label: "5-8", test: (c) => c >= 5 && c <= 8 },
    { label: "9", test: (c) => c === 9 },
    { label: "10-11", test: (c) => c >= 10 && c <= 11 },
    { label: "12-15", test: (c) => c >= 12 && c <= 15 },
    { label: "16+", test: (c) => c >= 16 },
  ];
  const costCurve = buckets.map((bucket) => ({
    label: bucket.label,
    count: members.reduce(
      (a, e) => a + (e.card.cost !== null && bucket.test(e.card.cost) ? e.count : 0),
      0,
    ),
  }));
  const warnings: string[] = [];
  if (memberCount !== 48) warnings.push(`メンバーが${memberCount}枚です（48枚ちょうど必要）`);
  if (liveCount !== 12) warnings.push(`ライブが${liveCount}枚です（12枚ちょうど必要）`);
  if (energyCount !== 12) warnings.push(`エネルギーが${energyCount}枚です（12枚ちょうど必要）`);
  const byBase = new Map<string, { name: string; count: number }>();
  for (const e of entries) {
    if (e.card.kind === "エネルギー") continue;
    const current = byBase.get(e.card.baseNumber) ?? { name: e.card.name, count: 0 };
    current.count += e.count;
    byBase.set(e.card.baseNumber, current);
  }
  for (const [baseNumber, value] of byBase) {
    if (value.count > 4) {
      warnings.push(
        `${value.name}（${baseNumber}）が${value.count}枚入っています（同一カードナンバーは4枚まで）`,
      );
    }
  }
  if (points > 9) {
    warnings.push(`ラブカポイント合計が${points}です（9以下にする必要があります）`);
  }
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

/** 編集中デッキの、同一カードナンバーごとの合計枚数（レアリティ違いも合算）。 */
const DeckBaseTotalsContext = createContext<Map<string, number>>(new Map());

/** これ以上デッキに入れられないカードか（メンバー・ライブは同一カードナンバー4枚、エネルギーは12枚まで）。 */
function useDeckCardFull(card: Card, count: number): boolean {
  const totals = useContext(DeckBaseTotalsContext);
  return card.kind === "エネルギー" ? count >= 12 : (totals.get(card.baseNumber) ?? 0) >= 4;
}

const HEART_COLORS = ["無", "桃", "赤", "黄", "緑", "青", "紫"];
/** 基本ハート／必要ハート検索のボタン（"0" = 含まない、"4+" = 4個以上）。 */
type HeartCountValue = "0" | "1" | "2" | "3" | "4+";
const HEART_COUNT_OPTIONS: Array<{ value: HeartCountValue; label: string }> = [
  { value: "1", label: "1" },
  { value: "2", label: "2" },
  { value: "3", label: "3" },
  { value: "4+", label: "4+" },
  { value: "0", label: "含まない" },
];
const EMPTY_HEART_COUNTS: HeartCountValue[][] = [[], [], [], [], [], []];
// [heart01]=桃 [heart02]=赤 [heart03]=黄 [heart04]=緑 [heart05]=青 [heart06]=紫
const HEART_EMOJI = ["🤍", "🩷", "❤️", "💛", "💚", "💙", "💜"];
/** 通常ハートの公式画像（HEART_COLORS と同じ並び）。 */
const HEART_IMAGES = [
  heartColorlessImage,
  heartPinkImage,
  heartRedImage,
  heartYellowImage,
  heartGreenImage,
  heartBlueImage,
  heartPurpleImage,
];
const TAG_ICONS: Record<string, string> = {
  ドロー: "🃏",
  サーチ: "🔍",
  回収: "♻️",
  エネルギー加速: "⚡",
  ハート付与: "💗",
  ブレード付与: "🗡️",
  アクティブ化: "🔄",
  ウェイト: "⏸️",
  スコアアップ: "📈",
  バトンタッチ: "🤝",
  控え室送り: "📥",
  手札交換: "🔀",
  登場時: "🎤",
  起動: "▶️",
  常時: "♾️",
  自動: "🔔",
  ライブ開始時: "🎵",
  ライブ成功時: "🏆",
  バニラ: "⚪",
};

/** 能力の種類で絞り込むボタン（タグ名と、対応するアイコン画像）。 */
const ABILITY_TRIGGER_FILTERS: Array<{ tag: string; icon: string }> = [
  { tag: "登場時", icon: "toujou" },
  { tag: "起動", icon: "kidou" },
  { tag: "自動", icon: "jidou" },
  { tag: "常時", icon: "joji" },
  { tag: "ライブ開始時", icon: "live-start" },
  { tag: "ライブ成功時", icon: "live-success" },
];
/** 効果の内容で絞り込むタグ。 */
const ABILITY_EFFECT_FILTERS = [
  "ドロー",
  "サーチ",
  "回収",
  "エネルギー加速",
  "ハート付与",
  "ブレード付与",
  "アクティブ化",
  "ウェイト",
  "スコアアップ",
  "バトンタッチ",
  "控え室送り",
  "手札交換",
];

function tagLabel(tag: string): string {
  const icon = TAG_ICONS[tag];
  return icon ? `${icon} ${tag}` : tag;
}

/** デッキの保存日時表示（例：12/17 16:30）。 */
function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("ja-JP", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * ブレードハート検索の選択肢。ブシナビ／DECK LOG のようにアイコンを並べ、
 * ドロー以外は1つだけ選べる（別のアイコンを選ぶと前の選択は消え、選択中を
 * もう一度押すと解除）。ドローだけは独立したON/OFFで、ほかの選択と重ねて
 * AND検索できる。value はサーバーの matchesBladeHeart と対応する。
 * 色・ALL・無色・橙は公式画像（014-b_heart08 は橙）を使い、ZIPに無い
 * スコア（音符）・ドロー（トランプ）・なしはSVGで描く。
 * スコア／ドローはライブカードのコスト欄アイコン、なしは非ブレード。
 */
type BladeHeartOption = {
  value: string;
  label: string;
  short: string;
  image?: string;
  glyph?: "score" | "draw";
  slash?: boolean;
};
const BLADE_HEART_OPTIONS: BladeHeartOption[] = [
  { value: "桃", label: "桃ブレードハート", short: "桃", image: bladeHeartPinkImage },
  { value: "赤", label: "赤ブレードハート", short: "赤", image: bladeHeartRedImage },
  { value: "黄", label: "黄ブレードハート", short: "黄", image: bladeHeartYellowImage },
  { value: "緑", label: "緑ブレードハート", short: "緑", image: bladeHeartGreenImage },
  { value: "青", label: "青ブレードハート", short: "青", image: bladeHeartBlueImage },
  { value: "紫", label: "紫ブレードハート", short: "紫", image: bladeHeartPurpleImage },
  { value: "橙", label: "橙ブレードハート", short: "橙", image: bladeHeartOrangeImage },
  { value: "ALL", label: "ALLブレードハート（どの色でも）", short: "ALL", image: bladeHeartAllImage },
  { value: "スコア", label: "スコアブレードハート", short: "スコア", image: "./icons/score.png" },
  { value: "ドロー", label: "ドローブレードハート", short: "ドロー", image: "./icons/draw.png" },
  { value: "無", label: "無色ブレードハート", short: "無色", image: bladeHeartColorlessImage },
  { value: "none", label: "ブレードハートなし", short: "なし", slash: true },
];

function bladeHeartOption(value: string): BladeHeartOption | undefined {
  return BLADE_HEART_OPTIONS.find((o) => o.value === value);
}

/**
 * ブレードハートアイコン。公式画像があるものはそのまま表示し、スコアは
 * 音符、ドローはトランプ、なしは斜線ハートをSVGで描く。公式画像の列に
 * 並んでも浮かないよう、大きさと線の太さをそろえる。
 */
function BladeHeartIcon({
  option,
  className = "h-8 w-8",
}: {
  option: BladeHeartOption;
  className?: string;
}) {
  if (option.image) {
    return (
      <img
        src={option.image}
        alt=""
        aria-hidden
        draggable={false}
        className={`${className} shrink-0 object-contain ${option.value === "ドロー" ? "[filter:drop-shadow(0_0_1px_rgba(34,28,69,0.9))_drop-shadow(0_1px_1px_rgba(34,28,69,0.35))]" : ""}`}
      />
    );
  }
  return (
    <svg
      viewBox="0 0 32 32"
      className={`${className} shrink-0`}
      aria-hidden
      focusable="false"
    >
      {option.glyph === "score" ? (
        <g fill="#e83e8c" stroke="rgba(34,28,69,0.25)" strokeWidth="0.8">
          <path d="M11 5.5 26 3v5.5L11 11Z" strokeLinejoin="round" />
          <rect x="10.6" y="5.5" width="2.6" height="18" stroke="none" />
          <rect x="23.4" y="3" width="2.6" height="17" stroke="none" />
          <ellipse cx="9.5" cy="24.5" rx="5" ry="3.8" transform="rotate(-18 9.5 24.5)" />
          <ellipse cx="22.5" cy="21.5" rx="5" ry="3.8" transform="rotate(-18 22.5 21.5)" />
          <path
            d="M28.5 12l.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9Z"
            fill="#ffc61a"
            stroke="none"
          />
        </g>
      ) : option.glyph === "draw" ? (
        <g strokeLinejoin="round">
          <g transform="rotate(-13 13 16)">
            <rect x="5" y="4" width="16" height="23" rx="2.5" fill="#12b5a5" stroke="rgba(34,28,69,0.3)" strokeWidth="1.2" />
            <rect x="7.5" y="6.5" width="11" height="18" rx="1.5" fill="none" stroke="#ffffff" strokeWidth="1.4" />
          </g>
          <g transform="rotate(9 20 17)">
            <rect x="12" y="5" width="16" height="23" rx="2.5" fill="#ffffff" stroke="rgba(34,28,69,0.45)" strokeWidth="1.4" />
            <path
              d="M20 22.6c-3.4-2.9-5-4.7-5-6.9 0-1.7 1.2-2.9 2.7-2.9 1 0 1.8.5 2.3 1.3.5-.8 1.3-1.3 2.3-1.3 1.5 0 2.7 1.2 2.7 2.9 0 2.2-1.6 4-5 6.9Z"
              fill="#e83e8c"
            />
            <path
              d="M15.6 11.2c-.9-.8-1.3-1.3-1.3-1.9 0-.5.3-.8.7-.8.3 0 .5.1.6.4.1-.3.3-.4.6-.4.4 0 .7.3.7.8 0 .6-.4 1.1-1.3 1.9Z"
              fill="#e83e8c"
            />
          </g>
        </g>
      ) : (
        <>
          <path
            d="M16 28.5C8.2 21.6 3.2 17 3.2 11.1 3.2 6.7 6.4 3.6 10.2 3.6c2.5 0 4.6 1.3 5.8 3.3 1.2-2 3.3-3.3 5.8-3.3 3.8 0 7 3.1 7 7.5 0 5.9-5 10.5-12.8 17.4Z"
            transform="translate(-1.5 0.5) scale(0.9)"
            fill="#cfc9e8"
            stroke="rgba(34,28,69,0.18)"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          <line
            x1="5"
            y1="27"
            x2="27"
            y2="5"
            stroke="#6d639c"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
}

/** 通常ハートの公式画像アイコン（index は HEART_COLORS の並び）。 */
function HeartIcon({
  index,
  className = "h-6 w-6",
}: {
  index: number;
  className?: string;
}) {
  const src = HEART_IMAGES[index];
  if (!src) return null;
  return (
    <img
      src={src}
      alt=""
      aria-hidden
      draggable={false}
      className={`${className} shrink-0 object-contain`}
    />
  );
}

/** カード詳細のブレードハート表示（公式画像＋表記）。 */
function BladeHeartValue({ bladeHeart }: { bladeHeart: string }) {
  if (!bladeHeart || bladeHeart === "-") return null;
  let option: BladeHeartOption | undefined;
  let text = bladeHeart;
  const all = bladeHeart.match(/^ALL(\d+)$/);
  const color = bladeHeart.match(/^(桃|赤|黄|緑|青|紫|橙|無)(\d+)$/);
  if (all) {
    option = bladeHeartOption("ALL");
    text = Number(all[1]) > 1 ? `×${all[1]}` : "";
  } else if (color) {
    option = bladeHeartOption(color[1] ?? "");
    text = Number(color[2]) > 1 ? `×${color[2]}` : "";
  } else if (bladeHeart.includes("スコア")) {
    option = bladeHeartOption("スコア");
  } else if (bladeHeart.includes("ドロー")) {
    option = bladeHeartOption("ドロー");
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      {option ? <BladeHeartIcon option={option} className="h-7 w-7" /> : null}
      {text ? <span>{text}</span> : null}
    </span>
  );
}

/** 効果テキスト中の [heart01] などのアイコン表記を絵文字に置き換える。 */
/** 「登場」「起動」などの能力の種類を、画像アイコン（【】つき）で表示する。 */
function triggerIcons(labels: string[]): ReactNode {
  return labels.map((l, i) => <span key={i}>{renderCardText(`【${l}】`)}</span>);
}

const BLADE_MARK = "\uE000";

/** ブレードのアイコン（背景なしの透過画像）。 */
function BladeInlineIcon({ className = "h-[1.5em] w-[1.5em] align-[-0.35em]" }: { className?: string }) {
  return (
    <img
      src="./icons/blade.png"
      alt="ブレード"
      draggable={false}
      className={`mx-px inline-block ${className}`}
    />
  );
}

function renderCardText(text: string): ReactNode {
  const replaced = text
    .replace(/［(桃|赤|黄|緑|青|紫)ハート］/g, (_m, color: string) =>
      `\uE001h${["桃", "赤", "黄", "緑", "青", "紫"].indexOf(color) + 1}\uE002`,
    )
    .replace(/\[無2\]/g, "\uE001h0\uE002\uE001h0\uE002")
    .replace(/🗡️?/g, BLADE_MARK)
    .replace(/🤍/g, "\uE001h0\uE002")
    .replace(/🩷/g, "\uE001h1\uE002")
    .replace(/❤️?/g, "\uE001h2\uE002")
    .replace(/💛/g, "\uE001h3\uE002")
    .replace(/💚/g, "\uE001h4\uE002")
    .replace(/💙/g, "\uE001h5\uE002")
    .replace(/💜/g, "\uE001h6\uE002")
    .replace(/🌈/g, "\uE001sheart-all\uE002")
    .replace(/\[heart0([0-6])\]/g, (_m, n: string) => `\uE001h${n}\uE002`)
    .replace(/\[heart0\]/g, "\uE001h0\uE002")
    .replace(/\[ALLハート\]/g, "\uE001sheart-all\uE002")
    .replace(/\[ドロー\]/g, "\uE001bドロー\uE002")
    .replace(/\[(桃|赤|黄|緑|青|紫|橙)ブレードハート\]/g, (_m, color: string) => `\uE001b${color}\uE002`)
    .replace(/\[ALLブレード\]/g, "\uE001bALL\uE002")
    .replace(/\[ブレード\]/g, BLADE_MARK)
    .replace(/[【\[](センター|左サイド|右サイド)[】\]]/g, (_m, a: string) =>
      `\uE001s${a === "センター" ? "center" : a === "左サイド" ? "left" : "right"}\uE002`,
    )
    .replace(/\[スコア\]/g, "\uE001sscore\uE002")
    .replace(/[【\[［]ターン([123])回[】\]］]/g, (_m, n: string) => `\uE001sturn${n}\uE002`)
    .replace(/\[E\]|⚡/g, "\uE001senergy\uE002");
  const TRIGGER_ICONS: Record<string, string> = {
    登場: "toujou",
    起動: "kidou",
    自動: "jidou",
    常時: "joji",
    ライブ開始時: "live-start",
    ライブ成功時: "live-success",
  };
  const parts = replaced.split(
    /(\uE000|\uE001[^\uE002]+\uE002|【(?:登場|起動|自動|常時|ライブ開始時|ライブ成功時)】)/,
  );
  if (parts.length === 1) return replaced;
  return parts.map((part, i) => {
    if (part === BLADE_MARK) return <BladeInlineIcon key={i} />;
    if (part.startsWith("\uE001")) {
      const key = part.slice(1, -1);
      if (key.startsWith("s")) {
        const name = key.slice(1);
        const isTurn = name.startsWith("turn") || ["center", "left", "right"].includes(name);
        return (
          <img
            key={i}
            src={`./icons/${name}.png`}
            alt={
              name === "score"
                ? "スコア"
                : name === "draw"
                  ? "ドロー"
                  : name === "energy"
                    ? "エネルギー"
                    : name === "heart-all"
                    ? "ALLハート"
                    : name === "center"
                      ? "センター"
                      : name === "left"
                        ? "左サイド"
                        : name === "right"
                          ? "右サイド"
                          : `ターン${name.slice(4)}回`
            }
            draggable={false}
            className={`mx-px inline-block w-auto ${isTurn ? "h-[1.5em] align-[-0.4em]" : "h-[1.5em] align-[-0.35em]"}`}
          />
        );
      }
      if (key.startsWith("h")) {
        return (
          <HeartIcon
            key={i}
            index={Number(key.slice(1))}
            className="mx-px inline-block h-[1.4em] w-[1.4em] align-[-0.3em]"
          />
        );
      }
      const option = bladeHeartOption(key.slice(1));
      if (option) {
        return (
          <BladeHeartIcon
            key={i}
            option={option}
            className="mx-px inline-block h-[1.5em] w-[1.5em] align-[-0.35em]"
          />
        );
      }
      return key.slice(1);
    }
    const m = /^【(.+)】$/.exec(part);
    const icon = m ? TRIGGER_ICONS[m[1] ?? ""] : undefined;
    if (m && icon) {
      return (
        <img
          key={i}
          src={`./icons/trigger-${icon}.png`}
          alt={`【${m[1]}】`}
          draggable={false}
          className="mx-px inline-block h-[1.5em] w-auto align-[-0.4em]"
        />
      );
    }
    return part;
  });
}
const GROUPS = ["μ's", "Aqours", "虹ヶ咲", "Liella!", "蓮ノ空"];

/**
 * Card images are served from this artifact's own storage: the app frame
 * blocks off-origin images, so the official image URLs cannot be hotlinked
 * (they render as broken images). The server fetches and caches each image
 * on first view; this store batches the visible cards' ids into small
 * requests so tiles fill in progressively instead of all at once.
 */
type CardImageSize = "small" | "medium" | "large";
const imageCache = new Map<string, string>();
const imagePending = new Map<CardImageSize, Set<number>>();
const imageInFlight = new Set<string>();
const imageAttempts = new Map<string, number>();
const imageFailed = new Set<string>();
// 縮小版の画像が無い／読めないときに切り替える、公式サイトの画像のURL。
const imageFallback = new Map<string, string>();
const imageListeners = new Set<() => void>();
let imageTimer: ReturnType<typeof setTimeout> | undefined;
let imageFlushes = 0;

const imageKey = (id: number, size: CardImageSize) => `${size}:${id}`;

function notifyImageListeners() {
  for (const listener of imageListeners) listener();
}

function scheduleImageFlush() {
  if (imageTimer !== undefined || imageFlushes >= 3) return;
  imageTimer = setTimeout(() => {
    imageTimer = undefined;
    void flushImageRequests();
  }, 30);
}

async function flushImageRequests() {
  // One size per batch (the server generates every size from a single
  // fetch anyway). Small tiles first: board/hand/deck grids are what the
  // user is looking at while catalog detail can wait a beat.
  const size = (["small", "medium", "large"] as CardImageSize[]).find(
    (candidate) => (imagePending.get(candidate)?.size ?? 0) > 0,
  );
  if (!size) return;
  const pending = imagePending.get(size);
  if (!pending) return;
  const ids = [...pending].slice(0, 24);
  for (const id of ids) {
    pending.delete(id);
    imageInFlight.add(imageKey(id, size));
  }
  imageFlushes += 1;
  try {
    const { images } = await api.getCardImages({ ids, size });
    for (const { id, url, fallbackUrl } of images) {
      if (url) {
        if (fallbackUrl) imageFallback.set(imageKey(id, size), fallbackUrl);
        imageCache.set(imageKey(id, size), url);
        imageAttempts.delete(imageKey(id, size));
        imageFailed.delete(imageKey(id, size));
        // Warm the browser cache/decoded bitmap now so the <img> that
        // appears (or reappears after scrolling) paints instantly.
        const preload = new Image();
        preload.src = url;
      }
    }
  } catch {
    // Leave uncached; the retry below asks again.
  } finally {
    imageFlushes -= 1;
    for (const id of ids) {
      const key = imageKey(id, size);
      imageInFlight.delete(key);
      if (!imageCache.has(key)) {
        // Never give up for good: a tile that failed during a burst (rate
        // limit / timeout on the official site) used to stay on
        // 「読み込み中…」 forever. Retry with backoff, slowing to once a
        // minute, so the image fills in by itself once fetching recovers.
        const attempts = (imageAttempts.get(key) ?? 0) + 1;
        imageAttempts.set(key, attempts);
        if (attempts >= 4) imageFailed.add(key);
        const delay = Math.min(3000 * 2 ** Math.min(attempts - 1, 4), 60000);
        setTimeout(() => requestCardImage(id, size), delay);
      }
    }
    notifyImageListeners();
    if ([...imagePending.values()].some((set) => set.size > 0)) {
      scheduleImageFlush();
    }
  }
}

function requestCardImage(id: number, size: CardImageSize = "large") {
  const key = imageKey(id, size);
  if (imageCache.has(key) || imageInFlight.has(key)) return;
  let pending = imagePending.get(size);
  if (!pending) {
    pending = new Set();
    imagePending.set(size, pending);
  }
  pending.add(id);
  scheduleImageFlush();
}

/**
 * Preloads thumbnails for a whole deck (solo-play start / deck selection)
 * so cards drawn or revealed mid-game never wait on image loading.
 */
function preloadCardImages(ids: number[], size: CardImageSize = "small") {
  for (const id of new Set(ids)) requestCardImage(id, size);
}

/** The <img> itself failed (stale/broken blob URL): drop it and refetch. */
function evictCardImage(id: number, size: CardImageSize) {
  const key = imageKey(id, size);
  // 縮小版が読めなかったら、まず公式サイトの画像に切り替える（1回だけ）。
  const fallback = imageFallback.get(key);
  if (fallback && imageCache.get(key) !== fallback) {
    imageCache.set(key, fallback);
    notifyImageListeners();
    return;
  }
  imageCache.delete(key);
  const attempts = (imageAttempts.get(key) ?? 0) + 1;
  imageAttempts.set(key, attempts);
  if (attempts >= 4) imageFailed.add(key);
  notifyImageListeners();
  setTimeout(() => requestCardImage(id, size), Math.min(2000 * attempts, 30000));
}

function useCardImage(
  id: number,
  enabled: boolean,
  size: CardImageSize,
): { url: string | null; failed: boolean } {
  const url = useSyncExternalStore(
    (onChange) => {
      imageListeners.add(onChange);
      return () => {
        imageListeners.delete(onChange);
      };
    },
    () => imageCache.get(imageKey(id, size)) ?? null,
  );
  const failed = useSyncExternalStore(
    (onChange) => {
      imageListeners.add(onChange);
      return () => {
        imageListeners.delete(onChange);
      };
    },
    () => imageFailed.has(imageKey(id, size)),
  );
  useEffect(() => {
    if (enabled) requestCardImage(id, size);
  }, [id, enabled, size]);
  return { url, failed };
}

/**
 * 広い画面（パソコン）の右側カード情報パネルが映すカード。
 * ホバー・タップ・選択のたびに「最後に触れたカード」として更新され、
 * カードリスト・一人回しのどの画面でも同じパネルが追従する。
 * 裏向きカードは CardImage を描画しないので、ホバーで中身が漏れることはない。
 */
let inspectCardId: number | null = null;
const inspectListeners = new Set<() => void>();
let inspectHoverTimer: ReturnType<typeof setTimeout> | undefined;

function setInspectCardId(id: number) {
  if (inspectHoverTimer !== undefined) {
    clearTimeout(inspectHoverTimer);
    inspectHoverTimer = undefined;
  }
  if (inspectCardId === id) return;
  inspectCardId = id;
  for (const listener of inspectListeners) listener();
}

/** ホバーは少し待ってから反映する（グリッドを横切るだけで詳細取得を連発しない）。 */
function setInspectCardIdFromHover(id: number) {
  if (inspectCardId === id) return;
  if (inspectHoverTimer !== undefined) clearTimeout(inspectHoverTimer);
  inspectHoverTimer = setTimeout(() => {
    inspectHoverTimer = undefined;
    setInspectCardId(id);
  }, 90);
}

function useInspectCardId(): number | null {
  return useSyncExternalStore(
    (onChange) => {
      inspectListeners.add(onChange);
      return () => {
        inspectListeners.delete(onChange);
      };
    },
    () => inspectCardId,
  );
}

/** パソコン幅（lg = 1024px 以上）かどうか。狭くなれば従来のシート表示に戻る。 */
const WIDE_QUERY = "(min-width: 1024px)";
function subscribeWide(onChange: () => void): () => void {
  const mq = window.matchMedia(WIDE_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
function useWideScreen(): boolean {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE_QUERY).matches,
    () => false,
  );
}

function CardImage({
  card,
  alt,
  className,
  style,
  size = "large",
  inspectOnHover = true,
}: {
  card: Pick<Card, "id" | "name" | "cardNumber">;
  alt: string;
  className: string;
  style?: React.CSSProperties;
  /** Thumbnail size matched to the display size (small 192px / medium 256px / large 384px). */
  size?: CardImageSize;
  /** 右側パネル自身の中では false（ホバーで表示カードが入れ替わらないように）。 */
  inspectOnHover?: boolean;
}) {
  // Only fetch once the tile is near the viewport: a catalog page renders
  // 60+ tiles, and requesting every image at once (most uncached on first
  // view) storms the official site and makes the visible ones fail too.
  // Tiles far from the viewport also drop their <img> again (the URL stays
  // cached), so scrolling through hundreds of cards does not keep hundreds
  // of decoded bitmaps in memory — that pressure used to reload the page
  // on phones and reset the UI to the initial tab.
  const [nearViewport, setNearViewport] = useState(false);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const setRef = useCallback((el: HTMLElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) setNearViewport(entry.isIntersecting);
      },
      { rootMargin: "1000px" },
    );
    observerRef.current = observer;
    observer.observe(el);
  }, []);
  const { url, failed } = useCardImage(card.id, nearViewport, size);
  // 読み込んだ画像の実アスペクト比をコンテナに反映する。種類だけで
  // 縦/横を決め打ちすると、横向きのメンバーカード（DUO等）で上下に
  // 大きな黒帯（レターボックス）が出て場所を無駄にするため。
  const [naturalRatio, setNaturalRatio] = useState<string | null>(null);
  useEffect(() => {
    setNaturalRatio(null);
  }, [card.id, url]);
  const onPointerEnter = inspectOnHover
    ? () => setInspectCardIdFromHover(card.id)
    : undefined;
  if (!url || !nearViewport) {
    return (
      <span
        ref={setRef}
        role="img"
        aria-label={alt || `${card.name}（${card.cardNumber}）`}
        className={`${className} flex items-center justify-center bg-[var(--surface2)] p-1 text-center text-xs font-bold text-[var(--dim)]`}
        style={style}
        onPointerEnter={onPointerEnter}
      >
        {nearViewport
          ? failed
            ? "画像を読み込めませんでした（自動で再試行中）"
            : card.name
          : ""}
      </span>
    );
  }
  return (
    <img
      ref={setRef}
      src={url}
      alt={alt}
      loading="lazy"
      decoding="async"
      className={className}
      style={
        naturalRatio && !style?.aspectRatio
          ? { ...style, aspectRatio: naturalRatio }
          : style
      }
      onPointerEnter={onPointerEnter}
      onLoad={(e) => {
        const el = e.currentTarget;
        if (el.naturalWidth > 0 && el.naturalHeight > 0) {
          setNaturalRatio(`${el.naturalWidth} / ${el.naturalHeight}`);
        }
      }}
      onError={() => evictCardImage(card.id, size)}
    />
  );
}

function HeartChips({
  hearts,
  size = "sm",
  hideColorless = false,
}: {
  hearts: number[];
  size?: "sm" | "md";
  /** Members never possess colorless hearts; only live requirements show 無. */
  hideColorless?: boolean;
}) {
  const shown = hearts
    .map((n, i) => ({ n, i }))
    .filter(({ n, i }) => n > 0 && !(hideColorless && i === 0));
  if (shown.length === 0) return <span className="text-[var(--dim)]">ハートなし</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {shown.map(({ n, i }) => (
        <span
          key={i}
          className={`inline-flex items-center gap-0.5 rounded-full bg-[var(--surface2)] font-bold ${
            size === "md" ? "px-2 py-0.5 text-sm" : "px-1.5 py-px text-xs"
          }`}
          aria-label={`${HEART_COLORS[i]}ハート${n}個`}
          title={`${HEART_COLORS[i]}ハート${n}個`}
        >
          <HeartIcon index={i} className={size === "md" ? "h-6 w-6" : "h-5 w-5"} />
          {n}
        </span>
      ))}
    </span>
  );
}

function TagChips({ tags }: { tags: string[] }) {
  if (tags.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {tags.map((tag) => (
        <span
          key={tag}
          className="rounded-full border border-[var(--border)] bg-[var(--surface2)] px-1.5 py-px text-xs text-[var(--dim)]"
        >
          {tagLabel(tag)}
        </span>
      ))}
    </span>
  );
}

function CountStepper({
  card,
  count,
  onChange,
  label,
  compact = false,
}: {
  card: Card;
  count: number;
  onChange: (next: number) => void;
  label: string;
  /** カードリストのタイル用。スマホ幅でも「詳細」ボタンと1行に収まる幅にする。 */
  compact?: boolean;
}) {
  const buttonClass = compact ? "h-9 w-8" : "h-9 w-9";
  const full = useDeckCardFull(card, count);
  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        aria-label={`${label}を減らす`}
        disabled={count <= 0}
        onClick={(e) => {
          e.stopPropagation();
          onChange(count - 1);
        }}
        className={`${buttonClass} rounded-full border border-[#555555] bg-[#555555] text-xl font-bold text-white disabled:opacity-30`}
      >
        −
      </button>
      <span className={`${compact ? "w-8" : "w-9"} text-center text-2xl font-black leading-none text-[#555555] dark:text-neutral-300`} aria-label={`${label}は${count}枚`}>
        {count}
      </span>
      <button
        type="button"
        aria-label={`${label}を増やす`}
        disabled={full}
        onClick={(e) => {
          e.stopPropagation();
          onChange(count + 1);
        }}
        className={`${buttonClass} rounded-full border border-[#555555] bg-[#555555] text-xl font-bold text-white disabled:opacity-30`}
      >
        ＋
      </button>
    </span>
  );
}

/** デッキ内のカード：画像のみ＋枚数バッジ。編集時のみ増減ボタン。タップで詳細。 */
function DeckCardTile({
  card,
  count,
  onCount,
  onOpen,
}: {
  card: Card;
  count: number;
  onCount: ((next: number) => void) | null;
  onOpen: () => void;
}) {
  const full = useDeckCardFull(card, count);
  return (
    <div className="relative min-w-0 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)]">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${card.name}（${card.cardNumber}）${count}枚の詳細を見る`}
        className="block w-full"
      >
        <CardImage
          size="medium"
          card={card}
          alt={`${card.name}（${card.cardNumber}）`}
          className={`w-full bg-[var(--surface2)] object-contain ${card.kind === "ライブ" ? "aspect-[7/5]" : "aspect-[5/7]"}`}
        />
      </button>
      {card.points > 0 && (
        <span className="absolute left-1.5 top-1.5 rounded-full bg-[var(--bad)] px-1.5 py-0.5 text-xs font-black text-white shadow">
          {card.points}pt
        </span>
      )}
      <span
        aria-label={`${count}枚`}
        className="absolute bottom-1 right-1 min-w-10 rounded-full bg-[#555555] px-1.5 py-1 text-center text-[1.75rem] font-black leading-none text-white shadow ring-1 ring-white/60"
      >
        {count}
      </span>
      {onCount && (
        <span className="absolute bottom-1 left-1 flex">
          <button
            type="button"
            aria-label={`${card.name}を減らす`}
            disabled={count <= 0}
            onClick={() => onCount(count - 1)}
            className="flex h-9 w-7 items-center justify-center rounded-full bg-[#555555] text-xl font-bold text-white shadow ring-1 ring-white/60 disabled:opacity-30"
          >
            −
          </button>
          <button
            type="button"
            aria-label={`${card.name}を増やす`}
            disabled={full}
            onClick={() => onCount(count + 1)}
            className="flex h-9 w-7 items-center justify-center rounded-full bg-[#555555] text-xl font-bold text-white shadow ring-1 ring-white/60 disabled:opacity-30"
          >
            ＋
          </button>
        </span>
      )}
    </div>
  );
}

/**
 * カードリストのタイル：画像＋「詳細」ボタン＋ −／枚数／＋ だけ。
 * カード名・コスト・ハート・グループ等のテキストは表示しない。枚数変更は −／＋ のみ。
 */
function CardTile({
  card,
  count,
  onCount,
  onOpen,
}: {
  card: Card;
  count: number | null;
  onCount: ((next: number) => void) | null;
  /** 「詳細」ボタン／画像タップで詳細を表示する（枚数は＋／−のみ）。 */
  onOpen: () => void;
}) {
  const hasStepper = count !== null && onCount !== null;
  const wished = useWishItems().some((i) => i.cardId === card.id);
  return (
    <div className="lcorner relative flex min-w-0 flex-col border border-[var(--border)] bg-[var(--surface)]">
      <button
        type="button"
        onClick={onOpen}
        aria-label={
          count !== null
            ? `${card.name}（${card.cardNumber}）の詳細を見る（編集中デッキに${count}枚）`
            : `${card.name}（${card.cardNumber}）の詳細を見る`
        }
        className="relative block w-full min-w-0"
      >
        <CardImage
          card={card}
          alt={`${card.name}（${card.cardNumber}）`}
          className={`w-full bg-[var(--surface2)] object-contain ${card.kind === "ライブ" ? "aspect-[7/5]" : "aspect-[5/7]"}`}
        />
        {(wished || (count !== null && count > 0)) && (
          <span className="absolute bottom-1.5 right-1.5 flex items-center gap-1">
            {wished && (
              <span
                aria-label="欲しいものリストに入っています"
                className="flex h-6 w-6 items-center justify-center rounded-full text-white shadow ring-1 ring-white/70"
                style={{ backgroundColor: WISH_PINK }}
              >
                <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                  <path d="M12 2.8l2.7 5.9 6.4.7-4.8 4.3 1.4 6.3L12 16.7 6.3 20l1.4-6.3L2.9 9.4l6.4-.7z" fill="#fff" />
                </svg>
              </span>
            )}
            {count !== null && count > 0 && (
              <span
                aria-label={`編集中デッキに${count}枚`}
                className="min-w-12 rounded-full bg-[#555555] px-2.5 py-1 text-center text-[2rem] font-black leading-none text-white shadow ring-1 ring-white/60"
              >
                {count}
              </span>
            )}
          </span>
        )}
      </button>
      {/* 「詳細」ボタンは置かない（カード画像を押すと詳細が開く）。デッキ編集中だけ −／＋ を出す。 */}
      {hasStepper && (
        <div className="mt-auto flex items-center justify-center px-2 py-2">
          <CountStepper card={card} compact count={count} onChange={onCount} label={card.name} />
        </div>
      )}
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
  label,
  tone = "pink",
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  label?: string;
  /** 選択中の色: 種類はピンク、グループは黒。 */
  tone?: "pink" | "ink";
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      style={active ? { clipPath: "none", filter: "none" } : undefined}
      className={`min-h-10 border px-2.5 py-1.5 text-[13px] font-bold sm:px-3 sm:text-sm ${
        active
          ? tone === "ink"
            ? "border-[var(--ink)] bg-[var(--ink)] text-white"
            : "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]"
          : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
      }`}
    >
      {children}
    </button>
  );
}

// min-w-0 / max-w-full: 長い選択肢を持つプルダウンが画面幅を押し広げて
// 横スクロールの原因にならないようにする。
// text-base（16px）: iPhone で入力欄をタップしたときの自動ズームを防ぐ
// （ズームすると画面が横に振れる状態になる）。sm 以上では従来の text-sm。
const selectClass =
  "min-h-9 min-w-0 max-w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-base sm:text-sm";
const inputClass =
  "min-h-9 min-w-0 max-w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-base sm:text-sm";

// ---------------------------------------------------------------------------
// カードリスト
// ---------------------------------------------------------------------------

/** ページの上へ戻るボタン。下へ進んだときだけ出す。 */
function ScrollTopButton() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const onScroll = () => setShown((getPageScroller()?.scrollTop ?? 0) > 700);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  if (!shown) return null;
  return (
    <button
      type="button"
      onClick={() => getPageScroller()?.scrollTo({ top: 0, behavior: "smooth" })}
      aria-label="ページ上部へ移動"
      className="fixed bottom-safe-offset-16 right-3 z-20 h-12 w-12 border border-[var(--cyan)] bg-white text-lg font-black shadow-lg lg:right-8"
    >
      ↑
    </button>
  );
}

function Catalog({
  state,
  deckCounts,
  onCount,
  onOpen,
  deckName,
  deckSummary,
  onShowDeck,
  onGoMyDecks,
  onOpenWishlist,
}: {
  state: State;
  deckCounts: Map<number, number>;
  /** 欲しいものリストの画面を開く。 */
  onOpenWishlist: () => void;
  onCount: (card: Card, next: number) => void;
  /** 詳細を開く。ids は表示中の並び順（詳細の＜＞で前後のカードへ移るため）。 */
  onOpen: (id: number, ids: number[]) => void;
  /** 編集中デッキ名。null = デッキ未選択。 */
  deckName: string | null;
  deckSummary: string;
  /** 編集中デッキをポップアップで表示する。 */
  onShowDeck: () => void;
  onGoMyDecks: () => void;
}) {
  const hasDeck = deckName !== null;
  const [keyword, setKeyword] = useState("");
  const [kind, setKind] = useState("");
  // グループは複数選択可（選んだグループのカードをまとめて表示）。空 = 全グループ。
  const [groups, setGroups] = useState<string[]>([]);
  const [unit, setUnit] = useState("");
  const [costMin, setCostMin] = useState("");
  const [costMax, setCostMax] = useState("");
  const [bladeMin, setBladeMin] = useState("");
  const [bladeMax, setBladeMax] = useState("");
  const [dedupe, setDedupe] = useState(true);
  // レアリティP優先は初期状態でチェック済み。
  const [pOnly, setPOnly] = useState(true);
  // ブレードハートはアイコンで単一選択（"" = 指定なし、選択中を再押下で解除）。
  // ドローだけは独立したON/OFFで、ほかの選択と重ねてAND検索できる。
  const [bladeHeart, setBladeHeart] = useState("");
  const [drawBladeHeart, setDrawBladeHeart] = useState(false);
  // ライブカードのスコア（"" = 指定なし）。選ぶと種類はライブに切り替わる。
  const [liveScore, setLiveScore] = useState("");
  // 能力（効果の種類・効果タグ）での絞り込み。選んだものをすべて持つカードだけ表示する。
  const [abilityTags, setAbilityTags] = useState<string[]>([]);
  // 商品（収録パック）ごとに見出しで区切って表示する。
  const [byProduct, setByProduct] = useState(false);
  const [searchTab, setSearchTab] = useState<"detail" | "ability">("detail");
  // Minimum hearts per color (member possessed / live required), 桃/赤/黄/緑/青/紫 order (0 = 指定なし).
  const [heartMins, setHeartMins] = useState<number[]>([0, 0, 0, 0, 0, 0]);
  // 基本ハート／必要ハート: 色ごとに「1・2・3・4+・含まない」を押して選ぶ（同じ色は複数選択可）。
  const [heartCounts, setHeartCounts] = useState<HeartCountValue[][]>(EMPTY_HEART_COUNTS);
  // 詳しい絞り込み: PCは最初から開き、スマホは閉じてカードをすぐ見せる。
  const [filterOpen, setFilterOpen] = useState(() => window.matchMedia(WIDE_QUERY).matches);
  const searchTopRef = useRef<HTMLDivElement | null>(null);

  const filters = {
    keyword,
    kind,
    groups,
    unit,
    costMin: costMin ? Number(costMin) : null,
    costMax: costMax ? Number(costMax) : null,
    bladeMin: bladeMin ? Number(bladeMin) : null,
    bladeMax: bladeMax ? Number(bladeMax) : null,
    dedupe,
    pOnly,
    bladeHeart,
    drawBladeHeart,
    liveScore: liveScore ? Number(liveScore) : null,
    heartMins,
    heartCounts,
    abilityTags,
  };
  // Page through with offset instead of growing `limit`: the server caps
  // limit at 120, so the old limit += 60 broke on the second 「もっと見る」
  // (limit 180 → validation error → 「カードを読み込めませんでした」 and
  // the whole grid vanished). Changing any filter changes the query key,
  // which restarts paging from the first page automatically.
  // keepPreviousData: 条件を変えて読み直す間も前の結果を表示し続ける。
  // グリッドが空になってページ高が縮むと、スクロール位置が上部まで
  // 戻ってしまうため（読み込みのたびに上部へ飛ぶ問題の対策）。
  const search = useInfiniteQuery({
    queryKey: ["cards", filters],
    queryFn: ({ pageParam }) =>
      api.searchCards({ ...filters, limit: 60, offset: pageParam }),
    placeholderData: keepPreviousData,
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((n, page) => n + page.cards.length, 0);
      return loaded < lastPage.total ? loaded : undefined;
    },
  });
  const searchCardsList = search.data?.pages.flatMap((page) => page.cards) ?? [];
  const searchTotal = search.data?.pages[0]?.total ?? 0;

  const toggleHeartCount = (index: number, value: HeartCountValue) => {
    setHeartCounts((prev) =>
      prev.map((picked, i) =>
        i !== index
          ? picked
          : picked.includes(value)
            ? picked.filter((v) => v !== value)
            : [...picked, value],
      ),
    );
  };
  const activeFilterCount =
    (unit ? 1 : 0) +
    (costMin ? 1 : 0) +
    (costMax ? 1 : 0) +
    (bladeMin ? 1 : 0) +
    (bladeMax ? 1 : 0) +
    (bladeHeart ? 1 : 0) +
    (drawBladeHeart ? 1 : 0) +
    (liveScore ? 1 : 0) +
    (abilityTags.length > 0 ? 1 : 0) +
    (heartMins.some((min) => min > 0) || heartCounts.some((p) => p.length > 0) ? 1 : 0) +
    // P優先は初期状態ONなので、外したときだけ条件として数える。
    (!pOnly ? 1 : 0);
  // キーワード・種類・グループなども含めた、検索条件の総数。
  const searchConditionCount =
    activeFilterCount +
    (keyword.trim() ? 1 : 0) +
    (kind ? 1 : 0) +
    (groups.length > 0 ? 1 : 0) +
    (!dedupe ? 1 : 0);
  const resetSearch = () => {
    setKeyword("");
    setKind("");
    setGroups([]);
    setUnit("");
    setCostMin("");
    setCostMax("");
    setBladeMin("");
    setBladeMax("");
    setDedupe(true);
    setPOnly(true);
    setBladeHeart("");
    setDrawBladeHeart(false);
    setLiveScore("");
    setAbilityTags([]);
    setHeartMins([0, 0, 0, 0, 0, 0]);
    setHeartCounts(EMPTY_HEART_COUNTS);
  };
  return (
    <section aria-label="カードリスト">
      <div className="mb-3 border-b border-[var(--border)] pb-3">
        {/* 1行目: 編集中のデッキ名・「デッキを見る」・「欲しいものリスト」を横一列に並べる。 */}
        <div className="flex flex-wrap items-center gap-2 [&>button]:flex-1 sm:flex-nowrap sm:[&>button]:flex-none [&>button]:justify-center">
          {deckName ? (
            <>
              <p className="min-w-0 basis-full truncate font-bold sm:flex-1 sm:basis-0">
                編集中：<span className="font-black">{deckName}</span>
              </p>
              <button
                type="button"
                onClick={onShowDeck}
                aria-label={`編集中デッキ「${deckName}」を見る`}
                className="flex h-11 shrink-0 items-center whitespace-nowrap rounded-xl bg-[var(--accent)] px-3 text-sm font-black text-[var(--on-accent)] shadow-md"
              >
                デッキを見る
              </button>
            </>
          ) : (
            <>
              <span className="hidden min-w-0 flex-1 truncate font-bold text-[var(--dim)] sm:block">
                デッキ未選択
              </span>
              <button
                type="button"
                onClick={onGoMyDecks}
                className="flex h-11 shrink-0 items-center whitespace-nowrap rounded-xl bg-[var(--accent)] px-3 text-sm font-black text-[var(--on-accent)] shadow-md"
              >
                デッキを選ぶ・作る
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onOpenWishlist}
            aria-label="欲しいものリストを開く"
            className="flex h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-xl border-2 bg-[var(--surface)] px-3 text-sm font-black"
            style={{ borderColor: WISH_PINK, color: WISH_PINK }}
          >
            欲しいものリスト
          </button>
        </div>
        {deckName && (
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            <span
              className="rounded-full bg-[var(--good)] px-2 py-0.5 font-black text-white"
              role="status"
            >
              自動保存
            </span>
            <span className="font-bold text-[var(--dim)]">{deckSummary}</span>
          </p>
        )}
      </div>
      <div ref={searchTopRef} className="scroll-mt-4" />
      <div className="sticky top-[env(safe-area-inset-top,0px)] z-20 -mx-4 flex gap-2 bg-[var(--bg)] px-4 py-2 lg:-mx-6 lg:px-6">
        <input
          {...FIELDS.searchCards.keyword}
          aria-label="カード名・テキスト・カードナンバーで検索"
          placeholder="カード名・効果で検索"
          value={keyword}
          onChange={(e) => {
            setKeyword(e.target.value);
          }}
          className={`${inputClass} min-h-11 flex-1`}
        />
        <button
          type="button"
          aria-expanded={filterOpen}
          aria-controls="catalog-filters"
          onClick={() => {
            const next = !filterOpen;
            setFilterOpen(next);
            // 下まで見ている途中で開いたら、絞り込みの場所まで戻る。
            if (next) searchTopRef.current?.scrollIntoView({ block: "start" });
          }}
          className={`min-h-11 shrink-0 border px-3 text-sm font-black ${
            filterOpen || activeFilterCount > 0
              ? "border-[var(--ink)] bg-[var(--ink)] text-white"
              : "border-[var(--border)] bg-[var(--surface)]"
          }`}
        >
          絞り込み{activeFilterCount > 0 ? ` ${activeFilterCount}` : ""} {filterOpen ? "▲" : "▼"}
        </button>
      </div>

      <p className="mt-1 text-xs font-bold text-[var(--dim)]">
        <span className="en-label mr-2">TYPE</span>カードの種類
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1.5 sm:gap-2" role="group" aria-label="カードの種類">
        {["", "メンバー", "ライブ", "エネルギー"].map((k) => (
          <Chip
            key={k || "all"}
            active={kind === k}
            label={
              k
                ? `${k}カードだけ表示`
                : "メンバーとライブを表示（エネルギーを除く）"
            }
            onClick={() => {
              setKind(k);
              // スコアはライブ専用の条件なので、ライブ以外へ切り替えたら外す。
              if (k !== "ライブ") setLiveScore("");
            }}
          >
            {k === "エネルギー" ? "⚡ エネルギー" : k || "すべて"}
          </Chip>
        ))}
      </div>
      <p className="mt-3 text-xs font-bold text-[var(--dim)]">
        <span className="en-label mr-2">SERIES</span>シリーズ
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1.5 sm:gap-2" role="group" aria-label="シリーズ">
        <Chip
          tone="ink"
          active={groups.length === 0}
          label="すべてのグループを表示"
          onClick={() => setGroups([])}
        >
          全グループ
        </Chip>
        {[...GROUPS, "いきづらい部！", "シリーズ共通"].map((g) => {
          const active = groups.includes(g);
          return (
            <Chip
              key={g}
              tone="ink"
              active={active}
              label={
                active
                  ? `${g}を表示対象から外す`
                  : `${g}を表示対象に加える（複数選択可）`
              }
              onClick={() =>
                setGroups((prev) =>
                  active ? prev.filter((x) => x !== g) : [...prev, g],
                )
              }
            >
              {g}
            </Chip>
          );
        })}
      </div>

      {filterOpen && <div
        id="catalog-filters"
        aria-label="詳細検索"
        className="mt-3 grid grid-cols-2 gap-3 border-y border-[var(--border)] py-3 sm:grid-cols-3 lg:grid-cols-6"
      >
          <div
            role="tablist"
            aria-label="検索の種類"
            className="col-span-2 flex items-center gap-2 sm:col-span-3 lg:col-span-6"
          >
            {(
              [
                ["detail", "詳細検索"],
                ["ability", "能力検索"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={searchTab === key}
                onClick={() => setSearchTab(key)}
                className={`cut min-h-10 px-4 py-1.5 text-sm font-black ${
                  searchTab === key
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "border border-[var(--border)] bg-white text-[var(--text)]"
                }`}
              >
                {label}
                {key === "ability" && abilityTags.length > 0 ? `（${abilityTags.length}）` : ""}
              </button>
            ))}
          </div>
          {searchTab === "ability" ? (
            <>
          <div className="col-span-2 sm:col-span-3 lg:col-span-6">
            <p className="text-xs font-bold text-[var(--dim)]">
              能力の種類
              {abilityTags.length > 0 ? (
                <span className="ml-2 font-black text-[var(--accent)]">
                  {abilityTags.join("＋")}を選択中
                </span>
              ) : null}
            </p>
            <div
              className="mt-1.5 flex flex-wrap gap-1.5"
              role="group"
              aria-label="能力の種類で絞り込む（複数選択可、選んだものをすべて持つカード）"
            >
              {ABILITY_TRIGGER_FILTERS.map(({ tag, icon }) => {
                const active = abilityTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={active}
                    aria-label={`${tag}の能力で絞り込む`}
                    onClick={() =>
                      setAbilityTags((prev) =>
                        prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
                      )
                    }
                    className={`flex min-h-9 items-center rounded-lg px-1.5 py-1 ${
                      active
                        ? "bg-[var(--surface2)] ring-2 ring-[var(--accent)]"
                        : "border border-[var(--border)] bg-[var(--surface)] opacity-70"
                    }`}
                  >
                    <img
                      src={`./icons/trigger-${icon}.png`}
                      alt={tag}
                      draggable={false}
                      className="block h-6 w-auto"
                    />
                  </button>
                );
              })}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="効果の内容で絞り込む（複数選択可）">
              {ABILITY_EFFECT_FILTERS.map((tag) => {
                const active = abilityTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setAbilityTags((prev) =>
                        prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
                      )
                    }
                    className={`min-h-8 rounded-full px-2.5 py-1 text-xs font-black ${
                      active
                        ? "bg-[var(--accent)] text-[var(--on-accent)]"
                        : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"
                    }`}
                  >
                    {tagLabel(tag)}
                  </button>
                );
              })}
            </div>
          </div>

            </>
          ) : (
            <>
          <div className="col-span-2 sm:col-span-3 lg:col-span-3">
            <p className="text-sm font-black text-[var(--text)]">
              <span className="en-label mr-2">HEART</span>
              基本ハート／必要ハート
            </p>
            <div
              className="mt-1.5 grid gap-1.5 xl:grid-cols-2"
              role="group"
              aria-label="基本ハート（メンバー）・必要ハート（ライブ）の色と個数で絞り込む（同じ色は複数選択可）"
            >
              {HEART_COLORS.slice(1).map((name, idx) => (
                <div key={name} className="flex items-center gap-1.5">
                  <span className="flex w-8 shrink-0 justify-center">
                    <HeartIcon index={idx + 1} />
                  </span>
                  {HEART_COUNT_OPTIONS.map(({ value, label }) => {
                    const active = heartCounts[idx]?.includes(value) ?? false;
                    return (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={active}
                        aria-label={`${name}ハート ${value === "0" ? "を含まない" : `${label}個`}${active ? "で絞り込み中（もう一度押すと解除）" : "で絞り込む"}`}
                        onClick={() => toggleHeartCount(idx, value)}
                        className={`min-h-9 border px-2 text-sm font-bold ${
                          value === "0" ? "min-w-[4.5rem]" : "min-w-10"
                        } ${
                          active
                            ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]"
                            : "border-[var(--border)] bg-white text-[var(--text)]"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          <div className="col-span-2 sm:col-span-3 lg:col-span-3">
            <p className="text-xs font-bold text-[var(--dim)]">
              <span className="en-label mr-2">BLADE</span>
              ブレードハート
              {bladeHeart || drawBladeHeart ? (
                <span className="ml-2 font-black text-[var(--accent)]">
                  {[
                    bladeHeart
                      ? (BLADE_HEART_OPTIONS.find((o) => o.value === bladeHeart)
                          ?.label ?? bladeHeart)
                      : null,
                    drawBladeHeart ? "ドローブレードハート" : null,
                  ]
                    .filter(Boolean)
                    .join("＋")}
                  を選択中
                </span>
              ) : null}
            </p>
            <div
              className="mt-1.5 flex flex-wrap gap-1.5"
              role="group"
              aria-label="ブレードハートで絞り込む（メンバーとライブ、ドロー以外は1つだけ選択、ドローはほかの選択と重ねて選択可、選択中をもう一度押すとその選択だけ解除）"
            >
              {BLADE_HEART_OPTIONS.map((option) => {
                const isDraw = option.value === "ドロー";
                const active = isDraw
                  ? drawBladeHeart
                  : bladeHeart === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-label={
                      active
                        ? isDraw
                          ? `${option.label}で絞り込み中（ほかの選択と併用可）。もう一度押すとドローだけ解除`
                          : `${option.label}で絞り込み中。もう一度押すとこの選択だけ解除`
                        : isDraw
                          ? `${option.label}で絞り込む（ほかの選択と併用可）`
                          : `${option.label}で絞り込む`
                    }
                    aria-pressed={active}
                    title={option.label}
                    onClick={() =>
                      isDraw
                        ? setDrawBladeHeart((prev) => !prev)
                        : setBladeHeart((prev) =>
                            prev === option.value ? "" : option.value,
                          )
                    }
                    className={`relative flex min-h-14 w-[3.4rem] flex-col items-center justify-center gap-0.5 border bg-white px-1 py-1.5 transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] sm:w-16 ${
                      active
                        ? "border-[var(--accent)] ring-1 ring-[var(--accent)]"
                        : "border-[var(--border)]"
                    }`}
                  >
                    <BladeHeartIcon option={option} />
                    <span
                      className={`text-[11px] font-black leading-none ${
                        active ? "text-[var(--accent)]" : "text-[var(--dim)]"
                      }`}
                    >
                      {option.short}
                    </span>
                    {active ? (
                      <span
                        aria-hidden
                        className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--accent)] text-[11px] font-black text-[var(--on-accent)]"
                      >
                        ✓
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="flex flex-col gap-1 text-xs font-bold text-[var(--dim)]">
            <span><span className="en-label mr-2">COST</span>コスト下限</span>
            <select
              aria-label="コスト下限で絞り込む"
              value={costMin}
              onChange={(e) => {
                setCostMin(e.target.value);
              }}
              className={selectClass}
            >
              <option value="">指定なし</option>
              {state.memberCosts.map((c) => (
                <option key={c} value={c}>
                  {c}以上
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-bold text-[var(--dim)]">
            <span><span className="en-label mr-2">COST</span>コスト上限</span>
            <select
              aria-label="コスト上限で絞り込む"
              value={costMax}
              onChange={(e) => {
                setCostMax(e.target.value);
              }}
              className={selectClass}
            >
              <option value="">指定なし</option>
              {state.memberCosts.map((c) => (
                <option key={c} value={c}>
                  {c}以下
                </option>
              ))}
            </select>
          </label>
          {(["min", "max"] as const).map((which) => (
            <label key={which} className="flex flex-col gap-1 text-xs font-bold text-[var(--dim)]">
              <span>
                <span className="en-label mr-2">BLADE</span>
                {which === "min" ? "ブレード下限" : "ブレード上限"}
              </span>
              <select
                aria-label={which === "min" ? "所持ブレードの下限で絞り込む" : "所持ブレードの上限で絞り込む"}
                value={which === "min" ? bladeMin : bladeMax}
                onChange={(e) => {
                  if (which === "min") setBladeMin(e.target.value);
                  else setBladeMax(e.target.value);
                  // 所持ブレードはメンバーだけの値。選んだら種類もメンバーへ切り替える。
                  if (e.target.value) {
                    setKind("メンバー");
                    setLiveScore("");
                  }
                }}
                className={selectClass}
              >
                <option value="">指定なし</option>
                {(state.memberBlades ?? []).map((b) => (
                  <option key={b} value={b}>
                    {b}
                    {which === "min" ? "以上" : "以下"}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <label className="flex flex-col gap-1 text-xs font-bold text-[var(--dim)]">
            <span><span className="en-label mr-2">SCORE</span>スコア</span>
            <select
              aria-label="ライブカードのスコアで絞り込む"
              value={liveScore}
              onChange={(e) => {
                setLiveScore(e.target.value);
                // スコアはライブ専用。選んだら種類もライブへ切り替える。
                if (e.target.value) setKind("ライブ");
              }}
              className={selectClass}
            >
              <option value="">指定なし</option>
              {state.liveScores.map((s) => (
                <option key={s} value={s}>
                  スコア{s}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-bold text-[var(--dim)]">
            <span><span className="en-label mr-2">UNIT</span>ユニット</span>
            <select
              aria-label="ユニットで絞り込む"
              value={unit}
              onChange={(e) => {
                setUnit(e.target.value);
              }}
              className={selectClass}
            >
              <option value="">指定なし</option>
              {[...new Set(state.units.map((u) => u.group))].map((g) => (
                <optgroup key={g} label={g}>
                  {state.units
                    .filter((u) => u.group === g)
                    .map((u) => (
                      <option key={u.unit} value={u.unit}>
                        {u.unit}（{u.count}種）
                      </option>
                    ))}
                </optgroup>
              ))}
              <option value="__none__">ユニットなし</option>
            </select>
          </label>

            </>
          )}
          <div className="col-span-2 flex flex-wrap items-center gap-x-5 gap-y-2 sm:col-span-3 lg:col-span-6">
            <label className="flex items-center gap-2 text-sm font-bold">
              <input
                type="checkbox"
                aria-label="パラレルをまとめて表示"
                checked={dedupe}
                onChange={(e) => {
                  setDedupe(e.target.checked);
                }}
                className="h-5 w-5 accent-[var(--accent)]"
              />
              パラレルをまとめる
            </label>
            <label className="flex items-center gap-2 text-sm font-bold">
              <input
                type="checkbox"
                aria-label="レアリティPを優先して表示（Pがないカードは通常レアリティを表示）"
                checked={pOnly}
                onChange={(e) => {
                  setPOnly(e.target.checked);
                  if (e.target.checked) setDedupe(true);
                }}
                className="h-5 w-5 accent-[var(--accent)]"
              />
              レアリティPを優先
            </label>
            <label className="flex items-center gap-2 text-sm font-bold">
              <input
                type="checkbox"
                aria-label="商品ごとに区切って表示"
                checked={byProduct}
                onChange={(e) => setByProduct(e.target.checked)}
                className="h-5 w-5 accent-[var(--accent)]"
              />
              商品ごとに区切る
            </label>
          </div>
      </div>}

      <div className="mt-3 flex min-h-9 items-center gap-3">
      <p className="text-sm text-[var(--dim)]" role="status">
        {search.isPending || search.isPlaceholderData
          ? "読み込み中…"
          : search.error && searchCardsList.length === 0
            ? "カードを読み込めませんでした"
            : (
                <>
                  <span className="font-orb mr-1 text-xl text-[var(--text)]">{searchTotal}</span>
                  種
                </>
              )}
      </p>
      {searchConditionCount > 0 && (
        <button
          type="button"
          onClick={resetSearch}
          aria-label={`検索条件をリセット（${searchConditionCount}件適用中）`}
          className="ml-auto min-h-9 border border-[var(--cyan)] bg-[var(--cyan)]/10 px-3 text-sm font-black text-[var(--cyan-ink)]"
        >
          ↺ 条件をリセット
        </button>
      )}
      </div>
      {search.error && (
        <button
          type="button"
          onClick={() =>
            void (searchCardsList.length > 0
              ? search.fetchNextPage()
              : search.refetch())
          }
          className="mt-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold text-[var(--bad)]"
        >
          カードの読み込みを再試行する
        </button>
      )}

      {/* 並べる枚数は「表示している欄の幅」で決める: 広い画面は6枚、
          画面を半分にした片側ウィンドウやタブレットは3枚、スマホは2枚。 */}
      <div className="@container mt-2">
      <div className="grid grid-cols-2 gap-3 @lg:grid-cols-3 @5xl:grid-cols-6">
        {searchCardsList.map((card, i) => (
          <Fragment key={card.id}>
            {byProduct &&
              (i === 0 || searchCardsList[i - 1]?.expansionName !== card.expansionName) && (
                <h3 className="col-span-full mt-2 border-b border-[var(--border)] pb-1 text-sm font-black text-[var(--accent)] first:mt-0">
                  {card.expansionName || "その他"}
                </h3>
              )}
            <CardTile
              card={card}
              count={hasDeck ? (deckCounts.get(card.id) ?? 0) : null}
              onCount={hasDeck ? (next) => onCount(card, next) : null}
              onOpen={() => onOpen(card.id, searchCardsList.map((c) => c.id))}
            />
          </Fragment>
        ))}
      </div>
      </div>

      {search.hasNextPage && (
        <button
          type="button"
          disabled={search.isFetchingNextPage || search.isPlaceholderData}
          onClick={() => void search.fetchNextPage()}
          className="mt-4 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] py-3 font-bold disabled:opacity-60"
        >
          {search.isFetchingNextPage || search.isPlaceholderData
            ? "読み込み中…"
            : `もっと見る（残り${searchTotal - searchCardsList.length}種）`}
        </button>
      )}

      <ScrollTopButton />
    </section>
  );
}

// ---------------------------------------------------------------------------
// カード詳細
// ---------------------------------------------------------------------------

/**
 * カード詳細の中身。スマホではシート（モーダル）、パソコンでは右側の
 * 常時表示パネルに入る。分類ボックス（いつ/条件/コスト/命令）は出さない。
 */
function CardDetailContent({
  cardId,
  deckCounts,
  onCount,
  canEditDeck,
  deckName = null,
  compact = false,
  textFirst = false,
}: {
  cardId: number;
  deckCounts: Map<number, number>;
  onCount: (card: Card, next: number) => void;
  /** 編集中デッキへの枚数変更を許可するか。内容確認・一人回しでは false。 */
  canEditDeck: boolean;
  deckName?: string | null;
  /** 右側パネル用の縦積みレイアウト。 */
  compact?: boolean;
  /** 一人回しPCパネル用: スタッツ表を出さず、画像・名前・テキストを左詰めで優先。 */
  textFirst?: boolean;
}) {
  const detail = useQuery({
    queryKey: ["card-detail", cardId],
    queryFn: () => api.getCardDetail({ id: cardId }),
  });
  const data: CardDetail | undefined = detail.data;
  const card = data?.card;
  const abilities = card ? parsedAbilities(card) : [];

  if (detail.isPending) return <p className="py-8 text-center text-[var(--dim)]">読み込み中…</p>;
  if (detail.error || !card || !data) {
    return <p className="py-8 text-center text-[var(--bad)]">カード詳細を読み込めませんでした</p>;
  }
  return (
  <div>
    <div className={compact ? "flex flex-col gap-3" : "flex gap-4"}>
      <CardImage
        inspectOnHover={false}
        card={card}
        alt={`${card.name}（${card.cardNumber}）`}
        className={`shrink-0 rounded-lg bg-[var(--surface2)] object-contain ${textFirst ? (card.kind === "ライブ" ? "w-64 max-w-full self-start" : "w-40 self-start") : compact ? (card.kind === "ライブ" ? "w-full" : "mx-auto w-44") : "w-36 sm:w-48"} ${card.kind === "ライブ" ? "aspect-[7/5]" : "aspect-[5/7]"}`}
      />
      <div className="min-w-0 flex-1">
        <h2 className="text-xl font-black leading-tight">{card.name}</h2>
        {abilities.some((a) => !a.supported) && (
          <p className="mt-1.5 flex flex-wrap gap-1" aria-label="能力の自動処理対応">
            {abilities.filter((a) => !a.supported).map((ability) => (
              <span
                key={ability.index}
                className={`rounded-full px-2 py-0.5 text-[11px] font-black ${
                  ability.supported
                    ? "bg-[var(--good)] text-white"
                    : ability.partial
                      ? "bg-[var(--gold)] text-black"
                      : "bg-[var(--bad)] text-white"
                }`}
              >
                {triggerIcons(ability.triggers.map((t) => TRIGGER_LABELS[t]))}
                {ability.partial ? "一部自動" : "手動補助"}
              </span>
            ))}
          </p>
        )}
        <p className="mt-1 text-sm text-[var(--dim)]">
          {card.cardNumber} ・ {card.rare} ・ {card.expansionName}
        </p>
        {!textFirst && (
        <dl className="mt-3 space-y-1.5 text-sm">
          <div className="flex gap-2">
            <dt className="w-20 shrink-0 font-bold text-[var(--dim)]">種類</dt>
            <dd>
              {card.kind}（{card.groupName}）
            </dd>
          </div>
          {card.cost !== null && (
            <div className="flex gap-2">
              <dt className="w-20 shrink-0 font-bold text-[var(--dim)]">コスト</dt>
              <dd>{card.cost}</dd>
            </div>
          )}
          {card.blade !== null && (
            <div className="flex gap-2">
              <dt className="w-20 shrink-0 font-bold text-[var(--dim)]">ブレード</dt>
              <dd>
                <BladeInlineIcon className="h-[1.4em] w-[1.4em] align-[-0.3em]" /> {card.blade}
              </dd>
            </div>
          )}
          {card.bladeHeart && card.bladeHeart !== "-" && (
            <div className="flex items-center gap-2">
              <dt className="w-20 shrink-0 font-bold text-[var(--dim)]">ブレードハート</dt>
              <dd>
                <BladeHeartValue bladeHeart={card.bladeHeart} />
              </dd>
            </div>
          )}
          {card.liveScore !== null && (
            <div className="flex gap-2">
              <dt className="w-20 shrink-0 font-bold text-[var(--dim)]">スコア</dt>
              <dd>⭐ {card.liveScore}</dd>
            </div>
          )}
          <div className="flex gap-2">
            <dt className="w-20 shrink-0 font-bold text-[var(--dim)]">
              {card.kind === "ライブ" ? "必要ハート" : "ハート"}
            </dt>
            <dd>
              <HeartChips
                hearts={card.hearts}
                size="md"
                hideColorless={card.kind === "メンバー"}
              />
            </dd>
          </div>
          {card.points > 0 && (
            <div className="flex gap-2">
              <dt className="w-20 shrink-0 font-bold text-[var(--dim)]">ポイント</dt>
              <dd className="font-bold text-[var(--bad)]">
                {card.points}pt（デッキ合計9まで）
              </dd>
            </div>
          )}
          {(card.unitName || data.detail?.unitName) && (
            <div className="flex gap-2">
              <dt className="w-20 shrink-0 font-bold text-[var(--dim)]">ユニット</dt>
              <dd>
                {card.unitName || data.detail?.unitName}
                {data.detail?.workTitle ? `（${data.detail.workTitle}）` : ""}
              </dd>
            </div>
          )}
        </dl>
        )}
        {canEditDeck && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold">
              編集中デッキ{deckName ? `「${deckName}」` : ""}に入れる
              <span className="ml-1 text-xs font-bold text-[var(--dim)]">（自動保存）</span>
            </span>
            <CountStepper
              card={card}
              count={deckCounts.get(card.id) ?? 0}
              onChange={(next) => onCount(card, next)}
              label={card.name}
            />
          </div>
        )}
      </div>
    </div>

    {!compact && !textFirst && <WishBand cardId={card.id} />}

    {(card.text || card.tags.length > 0) && (
      <div className={textFirst ? "mt-3 text-left" : "mt-4"}>
        {card.text ? (
          <p className="whitespace-pre-wrap text-sm leading-relaxed">
            {renderCardText(card.text)}
          </p>
        ) : (
          <p className="text-sm text-[var(--dim)]">能力なし</p>
        )}
        {!textFirst && (
          <div className="mt-2">
            <TagChips tags={card.tags} />
          </div>
        )}
      </div>
    )}

  </div>
  );
}

// ---------------------------------------------------------------------------
// 欲しいものリスト: 短いお知らせと、カード詳細の帯
// ---------------------------------------------------------------------------

const WISH_PINK = "#E5007E";
let wishToastListener: ((message: string) => void) | null = null;

function showWishToast(message: string) {
  wishToastListener?.(message);
}

/** 欲しいものリストを変えたときの短いお知らせ（1.5秒で消える）。 */
function WishToastHost() {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    wishToastListener = (m) => {
      setMessage(m);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setMessage(null), 1500);
    };
    return () => {
      wishToastListener = null;
      if (timer) clearTimeout(timer);
    };
  }, []);
  if (!message) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-24 z-[90] flex justify-center px-4"
    >
      <p className="rounded-full bg-[#1c1c28] px-4 py-2 text-sm font-bold text-white shadow-lg">
        {message}
      </p>
    </div>
  );
}

function StarIcon({ filled, className }: { filled: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className} width="20" height="20">
      <path
        d="M12 2.8l2.7 5.9 6.4.7-4.8 4.3 1.4 6.3L12 16.7 6.3 20l1.4-6.3L2.9 9.4l6.4-.7z"
        fill={filled ? WISH_PINK : "none"}
        stroke={filled ? WISH_PINK : "currentColor"}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** カード詳細の細い帯。「+」でリストに入り、「−」で0にすると外れる。 */
function WishBand({ cardId }: { cardId: number }) {
  const items = useWishItems();
  const qty = items.find((i) => i.cardId === cardId)?.qty ?? 0;
  const inList = qty > 0;
  const change = (next: number) => {
    const n = Math.max(0, Math.min(99, next));
    if (n === qty) return;
    setWishQty(cardId, n);
    showWishToast(n === 0 ? "欲しいものリストから外しました" : `欲しいものリストに${n}枚 入れました`);
  };
  const stepBtn =
    "flex h-10 w-10 shrink-0 items-center justify-center rounded-full border text-xl font-black leading-none disabled:opacity-30";
  const stepStyle = inList
    ? { borderColor: WISH_PINK, color: WISH_PINK }
    : undefined;
  return (
    <div
      className={`mt-3 flex items-center gap-2 rounded-md border bg-[var(--surface)] py-1.5 pl-3 pr-1.5 ${
        inList ? "" : "border-[var(--border)]"
      }`}
      style={inList ? { borderColor: WISH_PINK, boxShadow: `0 0 10px ${WISH_PINK}55` } : undefined}
    >
      <StarIcon filled={inList} className={inList ? "" : "text-[var(--dim)]"} />
      <span className="min-w-0 flex-1 truncate text-sm font-black">欲しいものリストへ</span>
      <button
        type="button"
        aria-label="欲しいものリストの枚数を減らす"
        disabled={!inList}
        onClick={() => change(qty - 1)}
        className={`${stepBtn} ${inList ? "" : "border-[var(--border)] bg-[var(--surface2)]"}`}
        style={stepStyle}
      >
        −
      </button>
      <span
        className="w-8 shrink-0 text-center text-xl font-black"
        style={inList ? { color: WISH_PINK } : undefined}
        aria-label={`${qty}枚`}
      >
        {qty}
      </span>
      <button
        type="button"
        aria-label="欲しいものリストの枚数を増やす"
        disabled={qty >= 99}
        onClick={() => change(qty + 1)}
        className={`${stepBtn} ${inList ? "" : "border-[var(--border)] bg-[var(--surface2)]"}`}
        style={stepStyle}
      >
        +
      </button>
    </div>
  );
}

/** 欲しいものリストの1行分（カード情報はカード詳細のデータから読む）。 */
function WishRowItem({
  item,
  card,
  onOpen,
}: {
  item: WishItem;
  card: Card | undefined;
  onOpen: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.memo);
  const done = item.checked;
  const stepBtn =
    "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface2)] text-xl font-black leading-none";
  const saveMemo = () => {
    setWishMemo(item.cardId, draft.trim());
    setEditing(false);
  };
  return (
    <li className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5">
      <div className={`flex items-center gap-2.5 ${done ? "opacity-50" : ""}`}>
        <label className="flex h-10 w-10 shrink-0 items-center justify-center">
          <input
            type="checkbox"
            checked={done}
            onChange={(e) => setWishChecked(item.cardId, e.target.checked)}
            aria-label={`${card?.name ?? "このカード"}を買った`}
            className="h-6 w-6 accent-[var(--good)]"
          />
        </label>
        <button
          type="button"
          onClick={onOpen}
          aria-label={`${card?.name ?? "カード"}の詳細を見る`}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          {card ? (
            <CardImage
              size="small"
              card={card}
              alt={`${card.name}（${card.cardNumber}）`}
              className={`shrink-0 rounded bg-[var(--surface2)] object-contain ${card.kind === "ライブ" ? "h-12 w-[4.2rem]" : "h-[4.2rem] w-12"}`}
            />
          ) : (
            <span className="h-[4.2rem] w-12 shrink-0 rounded bg-[var(--surface2)]" />
          )}
          <span className="min-w-0 flex-1">
            <span className={`block break-words font-black leading-tight ${done ? "line-through" : ""}`}>
              {card?.name ?? "読み込み中…"}
            </span>
            {card && (
              <>
                <span className="block text-xs font-bold">{card.cardNumber}</span>
                <span className="block break-words text-xs text-[var(--dim)]">{card.expansionName}</span>
              </>
            )}
          </span>
        </button>
      </div>
      <div className="mt-2 flex items-center gap-2">
        {editing ? (
          <input
            autoFocus
            value={draft}
            maxLength={500}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={saveMemo}
            onKeyDown={(e) => {
              if (e.key === "Enter") saveMemo();
              if (e.key === "Escape") {
                setDraft(item.memo);
                setEditing(false);
              }
            }}
            aria-label="メモ"
            placeholder="メモ"
            className={`${inputClass} min-h-10 flex-1`}
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setDraft(item.memo);
              setEditing(true);
            }}
            aria-label={item.memo ? `メモ: ${item.memo}（押して書き換える）` : "メモを追加"}
            className={`flex min-h-10 min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-dashed border-[var(--border)] px-2.5 text-left text-sm ${
              item.memo ? "" : "text-[var(--dim)]"
            } ${done ? "opacity-50" : ""}`}
          >
            <span aria-hidden="true">✎</span>
            <span className="min-w-0 break-words">{item.memo || "メモを追加"}</span>
          </button>
        )}
        <button
          type="button"
          aria-label="枚数を減らす（0で外れます）"
          onClick={() => setWishQty(item.cardId, item.qty - 1)}
          className={stepBtn}
        >
          −
        </button>
        <span className={`w-7 text-center text-xl font-black ${done ? "opacity-50" : ""}`} style={{ color: done ? undefined : WISH_PINK }}>
          {item.qty}
        </span>
        <button
          type="button"
          aria-label="枚数を増やす"
          disabled={item.qty >= 99}
          onClick={() => setWishQty(item.cardId, item.qty + 1)}
          className={`${stepBtn} disabled:opacity-30`}
        >
          +
        </button>
      </div>
    </li>
  );
}

/** 欲しいものリストの画面。 */
function WishlistScreen({
  onBack,
  onOpen,
}: {
  onBack: () => void;
  /** ids は画面の並び順（詳細の＜＞用）。 */
  onOpen: (id: number, ids: number[]) => void;
}) {
  const items = useWishItems();
  const queryClient = useQueryClient();
  const details = useQueries({
    queries: items.map((i) => ({
      queryKey: ["card-detail", i.cardId],
      queryFn: () => api.getCardDetail({ id: i.cardId }),
    })),
  });
  const cardOf = (id: number): Card | undefined => {
    const idx = items.findIndex((i) => i.cardId === id);
    return idx >= 0 ? details[idx]?.data?.card : undefined;
  };
  const sorted = [...items].sort((a, b) => a.addedAt - b.addedAt);
  const todo = sorted.filter((i) => !i.checked);
  const bought = sorted.filter((i) => i.checked);
  const listOrder = [...todo, ...bought].map((i) => i.cardId);
  const totalQty = items.reduce((a, i) => a + i.qty, 0);

  const copyText = async () => {
    try {
      // 買う分（チェックの付いていないカード）を、1行に1枚ずつ。
      const lines: string[] = [];
      for (const i of todo) {
        const res = await queryClient.fetchQuery({
          queryKey: ["card-detail", i.cardId],
          queryFn: () => api.getCardDetail({ id: i.cardId }),
        });
        const c = res.card;
        lines.push(
          [c.name, c.cardNumber, c.expansionName, `×${i.qty}`, i.memo].filter((x) => x !== "").join(" "),
        );
      }
      const text = lines.join("\n");
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      showWishToast(lines.length > 0 ? `${lines.length}行をコピーしました` : "コピーする行がありません");
    } catch {
      showWishToast("コピーできませんでした");
    }
  };

  return (
    <section aria-label="欲しいものリスト">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="カードリストへ戻る"
          className="flex h-11 shrink-0 items-center justify-center gap-1 whitespace-nowrap bg-[var(--ink)] px-5 text-base font-black text-white shadow-md"
        >
          ← 戻る
        </button>
        <h2 className="min-w-0 flex-1 truncate whitespace-nowrap text-base font-black sm:text-lg">欲しいものリスト</h2>
        <button
          type="button"
          onClick={() => void copyText()}
          aria-label="テキストでコピー"
          className="shrink-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-black"
        >
          <span className="sm:hidden">コピー</span>
          <span className="hidden sm:inline">テキストでコピー</span>
        </button>
      </div>
      <p className="mt-3 flex items-center gap-2 border-b border-[var(--border)] pb-3 text-sm font-bold">
        <StarIcon filled className="shrink-0" />
        <span>全部で</span>
        <span className="text-2xl font-black">{items.length}</span>
        <span>種類</span>
        <span className="text-2xl font-black" style={{ color: WISH_PINK }}>{totalQty}</span>
        <span>枚</span>
      </p>
      {items.length === 0 ? (
        <p className="mt-6 rounded-[var(--radius)] border border-dashed border-[var(--border)] p-6 text-center text-sm text-[var(--dim)]">
          まだ入っていません。カードの詳細で「欲しいものリストへ」の「+」を押すと、ここに入ります。
        </p>
      ) : (
        <>
          <ul className="mt-3 space-y-2">
            {todo.map((i) => (
              <WishRowItem key={i.cardId} item={i} card={cardOf(i.cardId)} onOpen={() => onOpen(i.cardId, listOrder)} />
            ))}
          </ul>
          {bought.length > 0 && (
            <>
              <h3 className="mt-5 text-sm font-black">買ったもの</h3>
              <ul className="mt-2 space-y-2">
                {bought.map((i) => (
                  <WishRowItem key={i.cardId} item={i} card={cardOf(i.cardId)} onOpen={() => onOpen(i.cardId, listOrder)} />
                ))}
              </ul>
              <div className="mt-3 flex justify-center">
                <button
                  type="button"
                  onClick={() => {
                    clearCheckedWish();
                    showWishToast(`${bought.length}種類を消しました`);
                  }}
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-black"
                >
                  チェック済みをまとめて消す
                </button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

/** スマホ幅でのカード詳細シート。広い画面では右側パネルに置き換わる。 */
function CardDetailModal({
  cardId,
  deckCounts,
  onCount,
  onClose,
  canEditDeck,
  deckName,
  siblings = [],
  onNavigate,
}: {
  cardId: number;
  deckCounts: Map<number, number>;
  onCount: (card: Card, next: number) => void;
  onClose: () => void;
  canEditDeck: boolean;
  deckName: string | null;
  /** 開いた画面での並び順（＜＞で前後のカードへ移る）。空なら＜＞を出さない。 */
  siblings?: number[];
  onNavigate?: (id: number) => void;
}) {
  const pos = siblings.indexOf(cardId);
  const prevId = pos > 0 ? siblings[pos - 1] : undefined;
  const nextId = pos >= 0 && pos < siblings.length - 1 ? siblings[pos + 1] : undefined;
  const showNav = pos >= 0 && siblings.length > 1 && onNavigate !== undefined;
  const sheetRef = useRef<HTMLDivElement>(null);
  const go = useCallback(
    (id: number | undefined) => {
      if (id === undefined || !onNavigate) return;
      onNavigate(id);
      // 次のカードは上から読めるように、シートを先頭まで戻す。
      sheetRef.current?.scrollTo({ top: 0 });
    },
    [onNavigate],
  );
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      // 入力欄で文字を打っているときは、左右キーでカードを変えない。
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
      if (e.key === "ArrowLeft") go(prevId);
      if (e.key === "ArrowRight") go(nextId);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, go, prevId, nextId]);
  const navBtn = (dir: "prev" | "next", extra: string) => {
    const target = dir === "prev" ? prevId : nextId;
    return (
      <button
        type="button"
        aria-label={dir === "prev" ? "前のカードの詳細を見る" : "次のカードの詳細を見る"}
        disabled={target === undefined}
        onClick={(e) => {
          e.stopPropagation();
          go(target);
        }}
        className={`flex shrink-0 items-center justify-center border border-[var(--border)] bg-[var(--surface)] font-black text-[var(--text)] shadow-md disabled:opacity-30 ${extra}`}
      >
        {dir === "prev" ? "＜" : "＞"}
      </button>
    );
  };
  return (
    <div
      className="card-pop-overlay fixed inset-0 z-50 flex items-end bg-black/60 sm:items-center sm:justify-center sm:gap-3"
      role="dialog"
      aria-modal="true"
      aria-label="カード詳細"
      onClick={onClose}
    >
      {/* パソコン・タブレット: シートの左右に＜＞ */}
      {showNav && navBtn("prev", "hidden h-14 w-14 text-2xl sm:flex")}
      <div
        ref={sheetRef}
        className="card-pop-sheet max-h-[92dvh] w-full max-w-full overflow-x-clip overflow-y-auto rounded-t-2xl bg-[var(--bg)] p-4 pb-safe sm:max-w-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky -top-4 z-10 -mx-4 -mt-4 mb-3 flex items-center gap-2 bg-[var(--bg)] px-4 py-3">
          <span className="stage-label min-w-0 flex-1 text-sm text-[var(--dim)]">
            Card Detail
            {showNav && (
              <span className="ml-2 not-italic">
                {pos + 1} / {siblings.length}
              </span>
            )}
          </span>
          {/* スマホ: 画面の左右は狭いので、閉じるボタンの横に＜＞ */}
          {showNav && navBtn("prev", "h-9 w-9 text-lg sm:hidden")}
          {showNav && navBtn("next", "h-9 w-9 text-lg sm:hidden")}
          <button
            type="button"
            aria-label="詳細を閉じる"
            onClick={onClose}
            className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] font-bold"
          >
            ✕
          </button>
        </div>
        <CardDetailContent
          cardId={cardId}
          deckCounts={deckCounts}
          onCount={onCount}
          canEditDeck={canEditDeck}
          deckName={deckName}
        />
        {/* 下端で見切れないよう、最後に少し余白を残す（通常の余白16px＋10px）。 */}
        <div aria-hidden className="h-[26px]" />
      </div>
      {showNav && navBtn("next", "hidden h-14 w-14 text-2xl sm:flex")}
    </div>
  );
}

// ---------------------------------------------------------------------------
// デッキ表示（マイデッキ／編集中ポップアップ共通）
// ---------------------------------------------------------------------------

function GaugeBar({
  label,
  count,
  target,
}: {
  label: string;
  count: number;
  target: number;
}) {
  const pct = Math.min(100, (count / target) * 100);
  const done = count === target;
  const over = count > target;
  return (
    <div className="flex-1">
      <div className="flex items-baseline justify-between">
        <span className="text-xs font-bold text-[var(--dim)]">{label}</span>
        <span
          className={`text-lg font-black ${done ? "text-[var(--good)]" : over ? "text-[var(--bad)]" : ""}`}
        >
          {count}
          <span className="text-xs font-bold text-[var(--dim)]"> / {target}</span>
        </span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-[var(--surface2)]"
        role="progressbar"
        aria-label={`${label} ${count}枚（目標${target}枚）`}
        aria-valuenow={count}
        aria-valuemax={target}
      >
        <div
          className="h-full rounded-full transition-all"
          style={{
            width: `${pct}%`,
            backgroundColor: over ? "var(--bad)" : done ? "var(--good)" : "var(--accent)",
          }}
        />
      </div>
    </div>
  );
}

function DeckGauge({ stats }: { stats: DeckStats }) {
  return (
    <div className="border-t border-[var(--border)] pt-3">
      <div className="flex gap-6">
        <GaugeBar label="メンバー" count={stats.memberCount} target={48} />
        <GaugeBar label="ライブ" count={stats.liveCount} target={12} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className={stats.points > 9 ? "font-black text-[var(--bad)]" : "font-bold"}>
          ポイント {stats.points} / 9
        </span>
        {stats.legal ? (
          <span className="font-black text-[var(--good)]">構築条件OK</span>
        ) : (
          <span className="font-black text-[var(--bad)]">構築条件を満たしていません</span>
        )}
      </div>
    </div>
  );
}

/**
 * デッキ内（メンバー＋ライブ）のブレードハート内訳を小さなチップで出す。
 * 色・ALL・無色はアイコンの個数（青2のカードは2個）で数える。
 * 非ブレードだけはアイコンなしのカード枚数。
 */
/**
 * ブレードハート内訳のチップ1行（デッキ詳細と、一人回しの山札一覧で共用）。
 */
/**
 * デッキ内のブレードハート内訳（色・橙・ALL・スコア・ドロー・無色の個数と、非ブレードの枚数）。
 * 画面表示とデッキ画像出力で同じ数字を使うために共通化している。
 */
function countBladeHeartChips(
  entries: Array<{ card: Card; count: number }>,
): Array<{ label: string; key: string | null; count: number; unit: string }> {
  const colorCounts = HEART_COLORS.map(() => 0);
  let orange = 0;
  let all = 0;
  let score = 0;
  let draw = 0;
  let none = 0;
  for (const { card, count } of entries) {
    if (card.kind === "エネルギー") continue;
    let has = false;
    const label = (card.bladeHeart ?? "").trim();
    if (label && label !== "-") {
      has = true;
      const colorMatch = label.match(/^(桃|赤|黄|緑|青|紫|橙|無)(\d+)$/);
      const allMatch = label.match(/^ALL(\d+)$/);
      if (allMatch) {
        all += count * Number(allMatch[1] ?? 1);
      } else if (colorMatch) {
        const color = colorMatch[1] ?? "";
        const icons = count * Number(colorMatch[2] ?? 1);
        if (color === "橙") orange += icons;
        else {
          const idx = HEART_COLORS.indexOf(color);
          if (idx >= 0) colorCounts[idx] = (colorCounts[idx] ?? 0) + icons;
        }
      } else if (label.includes("スコア")) {
        score += count;
      } else if (label.includes("ドロー")) {
        draw += count;
      }
    }
    if (card.kind === "ライブ" && card.costText === "スコア") {
      score += count;
      has = true;
    }
    if (card.kind === "ライブ" && card.costText === "ドロー") {
      draw += count;
      has = true;
    }
    if (!has) none += count;
  }
  return [
    ...HEART_COLORS.slice(1).map((color, i) => ({
      label: color,
      key: color,
      count: colorCounts[i + 1] ?? 0,
      unit: "個",
    })),
    ...(orange > 0 ? [{ label: "橙", key: "橙", count: orange, unit: "個" }] : []),
    { label: "ALL", key: "ALL", count: all, unit: "個" },
    { label: "スコア", key: "スコア", count: score, unit: "個" },
    { label: "ドロー", key: "ドロー", count: draw, unit: "個" },
    { label: "無色", key: "無", count: colorCounts[0] ?? 0, unit: "個" },
    { label: "非ブレード", key: null, count: none, unit: "枚" },
  ];
}

function BladeHeartChipRow({
  entries,
  scope = "デッキ内",
}: {
  entries: Array<{ card: Card; count: number }>;
  scope?: string;
}) {
  const total = entries.reduce(
    (a, e) => a + (e.card.kind === "エネルギー" ? 0 : e.count),
    0,
  );
  const chips = countBladeHeartChips(entries).map((chip) => ({
    ...chip,
    option: chip.key ? bladeHeartOption(chip.key) : undefined,
  }));
  return (
      <div
        className="flex flex-wrap items-center gap-1.5"
        aria-label={`${scope}のブレードハート内訳（メンバーとライブ${total}枚、色・ALL・無色はアイコンの個数、非ブレードは枚数）`}
      >
        <span className="text-xs font-black">
          ブレードハート
          <span className="ml-1 font-bold text-[var(--dim)]">個数</span>
        </span>
        {chips.map((chip) => (
          <span
            key={chip.label}
            aria-label={`${chip.label}ブレードハート${chip.count}${chip.unit}`}
            className={`inline-flex items-center gap-1 rounded-full bg-[var(--surface2)] py-0.5 pl-1 pr-2 text-xs font-bold ${
              chip.count === 0 ? "opacity-45" : ""
            }`}
          >
            {chip.option ? (
              <BladeHeartIcon option={chip.option} className="h-5 w-5" />
            ) : null}
            {chip.label} {chip.count}
            {chip.unit === "枚" ? "枚" : ""}
          </span>
        ))}
      </div>
  );
}

function BladeHeartCounts({
  entries,
  stats,
}: {
  entries: DeckEntry[];
  stats: DeckStats;
}) {
  const maxCurve = Math.max(1, ...stats.costCurve.map((b) => b.count));
  return (
    <div className="border-t border-[var(--border)] pt-2.5">
      <BladeHeartChipRow entries={entries} />
      <div className="mt-3 w-full">
        <p className="text-xs font-black">コストカーブ</p>
        <div className="mt-1.5 grid w-full grid-cols-7 gap-1.5 sm:gap-3">
          {stats.costCurve.map((bucket) => (
            <div
              key={bucket.label}
              className="flex min-w-0 flex-col items-center justify-end gap-1"
            >
              <span className="text-sm font-black leading-none">{bucket.count}</span>
              <div
                className="w-full rounded-t bg-[var(--cyan)]"
                style={{
                  height: `${Math.max(4, Math.round((bucket.count / maxCurve) * 72))}px`,
                }}
                role="img"
                aria-label={`コスト${bucket.label}が${bucket.count}枚`}
              />
              <span className="text-xs font-bold leading-none text-[var(--dim)]">
                {bucket.label}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** デッキ系の変更後に保存済み一覧・デッキ詳細・一人回し用データを読み直す。 */
function useInvalidateDeckData() {
  const queryClient = useQueryClient();
  return useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["state"] }),
        queryClient.invalidateQueries({ queryKey: ["deck"] }),
        queryClient.invalidateQueries({ queryKey: ["solo-deck-preload"] }),
      ]),
    [queryClient],
  );
}

function DeckNotice({ notice }: { notice: string }) {
  if (!notice) return null;
  return (
    <p
      className="mt-3 rounded-lg bg-[var(--surface2)] px-3 py-2 text-sm font-bold"
      role="status"
    >
      {notice}
    </p>
  );
}

/**
 * マイデッキの保管・管理タブ。上部に「新規でデッキを作る」と
 * 「デッキコードを取り込む」の2タブを持ち、どちらも作成時点で
 * 保存済みデッキになってそのまま編集中になる。一覧は保存済み
 * デッキだけを表示し、本体タップで内容ポップアップを開く。
 */
function MyDecks({
  state,
  editingDeckId,
  editingDeckName,
  draftDeckId,
  actionsDisabled,
  onViewDeck,
  onRequestEditDeck,
  onCreatedDeck,
  onImportedDeck,
  onDeckDeleted,
  onGoCatalog,
  onOpenSync,
}: {
  state: State;
  editingDeckId: number | null;
  editingDeckName: string | null;
  /** 下書きとして保管中のデッキID（バッジ表示用）。 */
  draftDeckId: number | null;
  /** 旧方式の編集内容の移行中・移行失敗時はデッキ操作を止める。 */
  actionsDisabled: boolean;
  onViewDeck: (id: number) => void;
  onRequestEditDeck: (id: number) => void;
  onCreatedDeck: (id: number) => void;
  onImportedDeck: (id: number, message: string) => void;
  onDeckDeleted: (id: number) => void;
  onGoCatalog: () => void;
  onOpenSync: () => void;
}) {
  const [createTab, setCreateTab] = useState<"new" | "import" | null>(
    // デッキがあるときは一覧を先に見せ、作る欄はボタンで開く。
    state.decks.length === 0 ? "new" : null,
  );
  const [newName, setNewName] = useState("");
  const [importText, setImportText] = useState("");
  const [importName, setImportName] = useState("");
  const [importResult, setImportResult] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [codeImportResult, setCodeImportResult] = useState("");
  const [notice, setNotice] = useState("");
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameText, setRenameText] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [keyCardPickerDeckId, setKeyCardPickerDeckId] = useState<number | null>(
    null,
  );
  const invalidate = useInvalidateDeckData();

  const createDeck = useMutation({
    mutationFn: () =>
      api.createDeck({ name: newName.trim() }),
    onSuccess: async (result) => {
      setNewName("");
      await invalidate();
      onCreatedDeck(result.id);
    },
    onError: (e) =>
      setNotice(e instanceof Error ? e.message : "デッキを作成できませんでした"),
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.deleteDeck({ id }),
    onSuccess: async (_result, id) => {
      setConfirmDeleteId(null);
      onDeckDeleted(id);
      await invalidate();
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "削除に失敗しました"),
  });

  const rename = useMutation({
    mutationFn: (args: { id: number; name: string }) =>
      api.updateDeck(args),
    onSuccess: async () => {
      setRenamingId(null);
      setNotice("デッキ名を変更しました");
      await invalidate();
    },
    onError: (e) =>
      setNotice(e instanceof Error ? e.message : "名前変更に失敗しました"),
  });

  const duplicate = useMutation({
    mutationFn: (id: number) => api.duplicateDeck({ id }),
    onSuccess: async () => {
      setNotice("複製しました（複製先はデッキコード未発行です）");
      await invalidate();
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "複製に失敗しました"),
  });

  const exportBackup = async () => {
    if (!state.deckBackup) return;
    try {
      const res = await fetch(state.deckBackup.url);
      if (!res.ok) throw new Error();
      let blob = await res.blob();
      try {
        // デッキのバックアップに、欲しいものリスト（枚数・チェック・メモ）も入れる。
        const data = JSON.parse(await blob.text()) as Record<string, unknown>;
        data.wishlist = { version: 1, items: getWishItems() };
        blob = new Blob([JSON.stringify(data)], { type: "application/json" });
      } catch {
        // 入れられなければ、デッキだけのバックアップを書き出す。
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "loveca-decks-backup.json";
      a.click();
      URL.revokeObjectURL(url);
      setNotice("バックアップを書き出しました");
    } catch {
      setNotice("バックアップを書き出せませんでした");
    }
  };

  const importBackup = async (file: File) => {
    try {
      const text = await file.text();
      const result = await api.restoreDeckBackup({ backup: text, force: true });
      let wishAdded = 0;
      try {
        const data = JSON.parse(text) as { wishlist?: { items?: unknown } };
        wishAdded = mergeWishFromBackup(data.wishlist?.items);
      } catch {
        // 欲しいものリストが入っていないバックアップは、デッキだけ読み込む。
      }
      const deckText =
        result.restored > 0
          ? `バックアップから${result.restored}個のデッキを読み込みました（${result.restoredNames.join("、")}）`
          : "このバックアップのデッキは、すでにすべて保存されています";
      setNotice(wishAdded > 0 ? `${deckText}。欲しいものリストに${wishAdded}種類を足しました` : deckText);
      await invalidate();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "バックアップを読み込めませんでした");
    }
  };

  const importDeck = useMutation({
    mutationFn: () =>
      api.importDeck({ name: importName.trim() || "インポートしたデッキ", text: importText }),
    onSuccess: async (result) => {
      const message = `${result.imported}枚を取り込みました${result.unmatched.length ? `。読めなかった行: ${result.unmatched.join(" / ")}` : ""}`;
      setImportResult(message);
      setImportText("");
      await invalidate();
      onImportedDeck(result.id, message);
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "取り込みに失敗しました"),
  });

  const importDeckCode = useMutation({
    mutationFn: () =>
      api.importDeckCode({ code: codeInput.trim() }),
    onSuccess: async (result) => {
      const message = `デッキコード「${result.deckCode}」を取り込みました（メンバー${result.memberCount}・ライブ${result.liveCount}・エネルギー${result.energyCount}枚${result.regulation ? `／構築：${result.regulation}` : ""}）${result.unmatched.length ? `。カードリストに見つからなかったカード: ${result.unmatched.join(" / ")}` : ""}`;
      setCodeImportResult(message);
      setCodeInput("");
      await invalidate();
      onImportedDeck(result.id, message);
    },
    onError: (e) =>
      setCodeImportResult(e instanceof Error ? e.message : "取り込みに失敗しました"),
  });

  return (
    <section aria-label="マイデッキ">
      <div>
        <h2 className="text-lg font-black">
          <span className="en-label mr-3">MY DECKS</span>
          マイデッキ
          <span className="ml-2 text-sm font-bold text-[var(--dim)]">
            {state.decks.length}個保存中
          </span>
        </h2>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className={`font-bold ${state.deckBackup ? "text-[var(--good)]" : "text-[var(--dim)]"}`}>
            {state.deckBackup ? "✓ " : ""}
            {state.deckBackup
              ? `自動バックアップ済み（${new Date(state.deckBackup.savedAt).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}）`
              : "デッキを作ると自動バックアップされます"}
          </span>
        </div>
        <SyncStatusLine onOpen={onOpenSync} />

        <div className="mt-3">
          <div
            className="grid grid-cols-2 gap-1 border border-[var(--border)] bg-[var(--surface)] p-1"
            role="tablist"
            aria-label="デッキの作り方"
          >
            {(
              [
                ["new", "＋ 新しいデッキ"],
                ["import", "コードで取り込む"],
              ] as Array<["new" | "import", string]>
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={createTab === value}
                aria-label={label}
                onClick={() => setCreateTab((prev) => (prev === value && state.decks.length > 0 ? null : value))}
                className={`min-h-11 min-w-0 px-2 py-2.5 text-sm font-black sm:text-base ${
                  createTab === value
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "text-[var(--accent)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {createTab === null ? null : createTab === "new" ? (
            <form
              className="mt-3"
              role="tabpanel"
              aria-label="新規でデッキを作る"
              onSubmit={(e) => {
                e.preventDefault();
                if (!actionsDisabled && !createDeck.isPending) {
                  createDeck.mutate();
                }
              }}
            >
              <div className="flex flex-wrap gap-2">
                <input
                  {...FIELDS.createDeck.name}
                  aria-label="新しいデッキの名前（任意）"
                  placeholder="デッキ名（空欄なら日時）"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className={`${inputClass} w-full min-w-0 sm:w-auto sm:flex-1`}
                />
                <button
                  type="submit"
                  disabled={actionsDisabled || createDeck.isPending}
                  className="min-h-11 bg-[var(--accent)] px-5 py-2 font-black text-[var(--on-accent)] disabled:opacity-50"
                >
                  {createDeck.isPending ? "作成中…" : "デッキを作る"}
                </button>
              </div>
            </form>
          ) : (
            <div
              className="mt-3"
              role="tabpanel"
              aria-label="デッキコードを取り込む"
            >
              <h3 className="font-black">デッキコード（ブシナビ／デッキログ）</h3>
              <div className="mt-2 flex flex-wrap gap-2">
                <input
                  {...FIELDS.importDeckCode.code}
                  aria-label="デッキコードまたはデッキログURL"
                  placeholder="デッキコード（例：7B9S9）かURL"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                  className={`${inputClass} min-w-0 flex-1 basis-64`}
                />
                <button
                  type="button"
                  aria-label="デッキコードで取り込む"
                  disabled={
                    actionsDisabled || importDeckCode.isPending || !codeInput.trim()
                  }
                  onClick={() => importDeckCode.mutate()}
                  className="rounded-lg bg-[var(--accent)] px-4 py-2 font-bold text-[var(--on-accent)] disabled:opacity-50"
                >
                  {importDeckCode.isPending ? "読み取り中…" : "取り込む"}
                </button>
              </div>
              {importDeckCode.isPending && (
                <p className="mt-2 text-sm text-[var(--dim)]" role="status">
                  読み取り中…
                </p>
              )}
              {codeImportResult && (
                <p className="mt-2 text-sm" role="status">
                  {codeImportResult}
                </p>
              )}

              <details className="mt-4 border-t border-[var(--border)] pt-3">
                <summary className="cursor-pointer text-sm font-black text-[var(--dim)]">カード番号のリストから取り込む</summary>
                <p className="mt-1 text-sm text-[var(--dim)]">
                  1行に「4 PL!-bp1-001-R」形式で貼ってください。
                </p>
                <input
                  {...FIELDS.importDeck.name}
                  aria-label="取り込むデッキの名前"
                  placeholder="デッキ名（省略可）"
                  value={importName}
                  onChange={(e) => setImportName(e.target.value)}
                  className={`${inputClass} mt-2 w-full`}
                />
                <textarea
                  {...FIELDS.importDeck.text}
                  aria-label="取り込むデッキリスト"
                  placeholder={"4 PL!N-bp1-001-R\n4 PL!N-bp1-029-L\n…"}
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  rows={6}
                  className={`${inputClass} mt-2 w-full py-2`}
                />
                <button
                  type="button"
                  aria-label="デッキリストを取り込む"
                  disabled={actionsDisabled || importDeck.isPending || !importText.trim()}
                  onClick={() => importDeck.mutate()}
                  className="mt-2 rounded-lg bg-[var(--accent)] px-4 py-2 font-bold text-[var(--on-accent)] disabled:opacity-50"
                >
                  {importDeck.isPending ? "取り込み中…" : "取り込む"}
                </button>
                {importResult && (
                  <p className="mt-2 text-sm" role="status">
                    {importResult}
                  </p>
                )}
              </details>
            </div>
          )}
        </div>

        {editingDeckName && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5">
            <p className="min-w-0 flex-1 basis-56 text-sm">
              <span className="font-bold text-[var(--dim)]">編集中：</span>
              <span className="font-black">{editingDeckName}</span>
              <span className="ml-2 rounded-full bg-[var(--good)] px-2 py-0.5 text-xs font-black text-white">
                自動保存
              </span>
            </p>
            <button
              type="button"
              onClick={onGoCatalog}
              className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-black text-[var(--on-accent)]"
            >
              カードリストで編集
            </button>
          </div>
        )}

        {state.decks.length === 0 ? (
          <p className="mt-3 rounded-[var(--radius)] border border-dashed border-[var(--border)] p-4 text-sm text-[var(--dim)]">
            まだデッキがありません。
          </p>
        ) : (
          <ul
            className="mt-3 grid gap-2 lg:grid-cols-2 lg:gap-3"
            aria-label="保存したデッキ一覧"
          >
            {state.decks.map((d) => {
              const isEditing = d.id === editingDeckId;
              const isDraft = d.id === draftDeckId && !isEditing;
              return (
                <li key={d.id} className="border border-[var(--border)] bg-[var(--surface)] px-3 py-3">
                  <div className="flex w-full min-w-0 items-stretch gap-3">
                    <button
                      type="button"
                      aria-label={`デッキ「${d.name}」のキーカードを設定する`}
                      disabled={actionsDisabled}
                      onClick={() => setKeyCardPickerDeckId(d.id)}
                      className="lcorner relative block h-24 w-[4.25rem] shrink-0 bg-[var(--surface2)]"
                    >
                      {d.keyCard ? (
                        <CardImage
                          size="small"
                          card={d.keyCard}
                          alt=""
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center px-1 text-center text-[11px] font-bold text-[var(--dim)]">
                          カードなし
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      aria-label={`デッキ「${d.name}」の内容を見る`}
                      aria-current={isEditing ? "true" : undefined}
                      onClick={() => onViewDeck(d.id)}
                      className="flex min-w-0 flex-1 items-stretch gap-3 text-left"
                    >
                    <span className="min-w-0 flex-1 py-0.5">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="break-all text-base font-black">{d.name}</span>
                        {d.groupName && (
                          <span className="rounded-full bg-[var(--surface2)] px-2 py-0.5 text-xs font-bold">
                            {d.groupName}
                          </span>
                        )}
                        {isEditing && (
                          <span className="text-xs font-black text-[var(--accent)]">
                            編集中
                          </span>
                        )}
                        {isDraft && (
                          <span className="rounded-full bg-[var(--gold)] px-2 py-0.5 text-xs font-black text-black">
                            下書き
                          </span>
                        )}
                        {d.legal ? (
                          <span className="border border-[var(--good)] px-1.5 py-px text-xs font-black text-[var(--good)]">✓ 完成</span>
                        ) : (
                          <span className="bg-[var(--surface2)] px-1.5 py-px text-xs font-black text-[var(--dim)]">未完成</span>
                        )}
                      </span>
                      <span className="mt-1 block text-sm text-[var(--dim)]">
                        メンバー {d.memberCount}/48・ライブ {d.liveCount}/12・エネルギー{" "}
                        {d.energyCount}/12・{d.points}pt
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                        {d.deckCode ? (
                          <span className="font-black">
                            デッキコード {d.deckCode}
                          </span>
                        ) : (
                          <span className="bg-[var(--ink)] px-2 py-0.5 text-xs font-black text-white">
                            デッキコード未発行
                          </span>
                        )}
                        <span className="text-[var(--dim)]">
                          保存 {formatDateTime(d.updatedAt)}
                        </span>
                      </span>
                      {d.note && (
                        <span className="mt-1.5 block whitespace-pre-wrap break-words border-l-2 border-[var(--cyan)] bg-[var(--surface2)] px-2.5 py-1.5 text-sm">
                          {d.note}
                        </span>
                      )}
                    </span>
                    <span
                      aria-hidden
                      className="self-center text-xl font-black text-[var(--dim)]"
                    >
                      ›
                    </span>
                    </button>
                  </div>

                  <div className="mt-2 flex flex-wrap justify-end gap-1.5">
                    <button
                      type="button"
                      aria-label={`デッキ「${d.name}」を編集する`}
                      disabled={actionsDisabled}
                      onClick={() => onRequestEditDeck(d.id)}
                      className="min-h-11 border border-[var(--accent)] bg-white px-5 py-1.5 text-sm font-black text-[var(--accent)]"
                    >
                      {isDraft ? "編集を再開" : "編集"}
                    </button>
                    <button
                      type="button"
                      aria-label={`デッキ「${d.name}」の名前を変更`}
                      disabled={actionsDisabled}
                      onClick={() => {
                        setRenamingId(d.id);
                        setRenameText(d.name);
                        setConfirmDeleteId(null);
                      }}
                      className="min-h-11 px-2 py-1.5 text-sm font-bold text-[var(--dim)]"
                    >
                      名前変更
                    </button>
                    <button
                      type="button"
                      aria-label={`デッキ「${d.name}」を複製する`}
                      disabled={actionsDisabled || duplicate.isPending}
                      onClick={() => duplicate.mutate(d.id)}
                      className="min-h-11 px-2 py-1.5 text-sm font-bold text-[var(--dim)] disabled:opacity-50"
                    >
                      複製
                    </button>
                    <button
                      type="button"
                      aria-label={`デッキ「${d.name}」を削除`}
                      disabled={actionsDisabled}
                      onClick={() => {
                        setConfirmDeleteId(d.id);
                        setRenamingId(null);
                      }}
                      className="min-h-11 px-2 py-1.5 text-sm font-bold text-[var(--bad)]"
                    >
                      削除
                    </button>
                  </div>

                  {renamingId === d.id && (
                    <form
                      className="mt-2 flex flex-wrap gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!renameText.trim()) {
                          setNotice("デッキ名を入れてください");
                          return;
                        }
                        rename.mutate({
                          id: d.id,
                          name: renameText.trim(),
                        });
                      }}
                    >
                      <input
                        {...FIELDS.updateDeck.name}
                        aria-label={`デッキ「${d.name}」の新しい名前`}
                        value={renameText}
                        onChange={(e) => setRenameText(e.target.value)}
                        className={`${inputClass} min-w-0 flex-1`}
                      />
                      <button
                        type="submit"
                        disabled={rename.isPending}
                        className="rounded-lg bg-[var(--accent)] px-4 font-bold text-[var(--on-accent)] disabled:opacity-50"
                      >
                        名前を保存
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenamingId(null)}
                        className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 font-bold"
                      >
                        やめる
                      </button>
                    </form>
                  )}
                  {confirmDeleteId === d.id && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-[var(--surface2)] px-3 py-2">
                      <p className="text-sm font-bold">
                        「{d.name}」を削除しますか？元に戻せません。
                        {isEditing
                          ? " 編集中のデッキのため、削除すると編集中のデッキはなくなります。"
                          : ""}
                      </p>
                      <button
                        type="button"
                        aria-label={`デッキ「${d.name}」を本当に削除する`}
                        disabled={remove.isPending}
                        onClick={() => remove.mutate(d.id)}
                        className="rounded-lg bg-[var(--bad)] px-3 py-1.5 text-sm font-black text-white disabled:opacity-50"
                      >
                        削除する
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-bold"
                      >
                        やめる
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <details className="mt-6 border-t border-[var(--border)] pt-3">
        <summary
          aria-label="バックアップ管理を開く"
          className="cursor-pointer text-sm font-black text-[var(--dim)]"
        >
          バックアップ管理
        </summary>
        <div className="mt-2 flex flex-wrap gap-2">
          {state.deckBackup && (
            <button
              type="button"
              onClick={() => void exportBackup()}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold"
            >
              バックアップを書き出す
            </button>
          )}
          <label className="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold">
            バックアップから読み込む
            <input
              type="file"
              accept="application/json,.json"
              className="hidden"
              aria-label="バックアップファイルを選ぶ"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void importBackup(file);
              }}
            />
          </label>
        </div>
      </details>

      <DeckNotice notice={notice} />
      {keyCardPickerDeckId !== null && (
        <KeyCardPicker
          deckId={keyCardPickerDeckId}
          deckName={
            state.decks.find((d) => d.id === keyCardPickerDeckId)?.name ?? ""
          }
          onClose={() => setKeyCardPickerDeckId(null)}
          onNotice={setNotice}
        />
      )}
    </section>
  );
}

/**
 * キーカード設定ピッカー。保存済みレシピ内のカード（重複なし）から選び、
 * 「自動に戻す」で従来の自動選定へ戻せる。枚数バッジは表示しない。
 */
function KeyCardPicker({
  deckId,
  deckName,
  onClose,
  onNotice,
}: {
  deckId: number;
  deckName: string;
  onClose: () => void;
  onNotice: (notice: string) => void;
}) {
  const invalidate = useInvalidateDeckData();
  const deck = useQuery({
    queryKey: ["deck", deckId],
    queryFn: () => api.getDeck({ id: deckId }),
  });
  const setKeyCard = useMutation({
    mutationFn: (cardId: number | null) =>
      api.setDeckKeyCard({ deckId, cardId }),
    onSuccess: async (_result, cardId) => {
      onNotice(
        cardId === null
          ? `「${deckName}」のキーカードを自動選定に戻しました`
          : `「${deckName}」のキーカードを設定しました`,
      );
      await invalidate();
      onClose();
    },
    onError: (e) =>
      onNotice(e instanceof Error ? e.message : "キーカードを設定できませんでした"),
  });
  const entries = deck.data ? sortDeckEntries(deck.data.entries) : [];
  const manualKeyCardId = deck.data?.deck.keyCardId ?? null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end bg-black/60 sm:items-center sm:justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`デッキ「${deckName}」のキーカードを設定`}
      onClick={onClose}
    >
      <div
        className="max-h-[94dvh] w-full max-w-full overflow-x-clip overflow-y-auto rounded-t-2xl bg-[var(--bg)] px-4 pb-safe sm:max-w-3xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 -mx-4 mb-1 flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--bg)] px-4 py-2.5">
          <span className="min-w-0 truncate text-sm font-black">
            キーカードを設定：{deckName}
          </span>
          <button
            type="button"
            aria-label="キーカード設定を閉じる"
            onClick={onClose}
            className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-black"
          >
            ✕ 閉じる
          </button>
        </div>
        <div className="mb-6 mt-3">
          <button
            type="button"
            aria-label="キーカードを自動選定に戻す"
            aria-pressed={manualKeyCardId === null}
            disabled={setKeyCard.isPending || !deck.data}
            onClick={() => setKeyCard.mutate(null)}
            className={`w-full rounded-xl border-2 px-4 py-3 text-left font-black disabled:opacity-50 ${
              manualKeyCardId === null
                ? "border-[var(--accent)] bg-[var(--surface)]"
                : "border-[var(--border)] bg-[var(--surface)]"
            }`}
          >
            自動に戻す
            {manualKeyCardId === null && (
              <span className="ml-2 rounded-full bg-[var(--accent)] px-2 py-0.5 text-xs font-black text-[var(--on-accent)]">
                選択中
              </span>
            )}
            <span className="mt-0.5 block text-sm font-bold text-[var(--dim)]">
              最高コストのメンバーなどから選びます
            </span>
          </button>
          {!deck.data ? (
            <p
              className={`py-10 text-center ${deck.error ? "font-bold text-[var(--bad)]" : "text-[var(--dim)]"}`}
            >
              {deck.error
                ? "デッキを読み込めませんでした"
                : "デッキを読み込み中…"}
            </p>
          ) : entries.length === 0 ? (
            <p className="py-10 text-center text-sm text-[var(--dim)]">
              デッキにカードが入っていません。
            </p>
          ) : (
            <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-6">
              {entries.map(({ card }) => {
                const selected = manualKeyCardId === card.id;
                return (
                  <button
                    key={card.id}
                    type="button"
                    aria-label={`${card.name}（${card.cardNumber}）をキーカードにする`}
                    aria-pressed={selected}
                    disabled={setKeyCard.isPending}
                    onClick={() => setKeyCard.mutate(card.id)}
                    className={`relative min-w-0 overflow-hidden rounded-lg border-2 bg-[var(--surface)] text-left disabled:opacity-50 ${
                      selected
                        ? "border-[var(--accent)] ring-2 ring-[var(--accent)]"
                        : "border-[var(--border)]"
                    }`}
                  >
                    <CardImage
                      size="medium"
                      card={card}
                      alt=""
                      className={`w-full bg-[var(--surface2)] object-contain ${card.kind === "ライブ" ? "aspect-[7/5]" : "aspect-[5/7]"}`}
                    />
                    {selected && (
                      <span className="absolute left-1.5 top-1.5 rounded-full bg-[var(--accent)] px-2 py-0.5 text-xs font-black text-[var(--on-accent)] shadow">
                        ✓ 選択中
                      </span>
                    )}
                    <span className="block truncate px-1.5 py-1 text-xs font-bold">
                      {card.name}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          <button
            type="button"
            onClick={onClose}
            className="mt-4 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-2.5 font-black"
          >
            キャンセル
          </button>
        </div>
      </div>
    </div>
  );
}

const DECK_IMAGE_FONT = '"Hiragino Sans","Noto Sans JP","Yu Gothic",sans-serif';

/** 画像を読み込む。読めなければ null。 */
function loadImageOrNull(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** 非ブレード（ブレードハートなし）の斜線ハート。画面の「なし」アイコンと同じ形。 */
function drawNoBladeHeartIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 32, size / 32);
  ctx.save();
  ctx.translate(1.6, 1.6);
  ctx.scale(0.9, 0.9);
  ctx.fillStyle = "#cfc9e8";
  ctx.fill(
    new Path2D(
      "M16 28.5C8.2 21.6 3.2 17 3.2 11.1 3.2 6.7 6.4 3.6 10.2 3.6c2.5 0 4.6 1.3 5.8 3.3 1.2-2 3.3-3.3 5.8-3.3 3.8 0 7 3.1 7 7.5 0 5.9-5 10.5-12.8 17.4Z",
    ),
  );
  ctx.restore();
  ctx.strokeStyle = "#6d639c";
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(5, 27);
  ctx.lineTo(27, 5);
  ctx.stroke();
  ctx.restore();
}

/** デッキ画像用にカード画像（自前の縮小版）を取得する。取れなかったカードは文字の枠で描く。 */
async function loadCardImagesForDeckImage(ids: number[]): Promise<Map<number, HTMLImageElement>> {
  const loaded = new Map<number, HTMLImageElement>();
  if (ids.length === 0) return loaded;
  try {
    const { images } = await api.getCardImages({ ids, size: "large" });
    await Promise.all(
      images.map(
        async ({ id, url }) => {
          const img = url ? await loadImageOrNull(url) : null;
          if (img) loaded.set(id, img);
        },
      ),
    );
  } catch {
    // 画像が取れなくても、カード名入りの枠で出力する。
  }
  return loaded;
}

/**
 * デッキ1件分の画像（PNG）を作る。エネルギーは含めない。
 * 上部左：デッキ名とブレードハート（アイコン）、上部右：デッキコードとコスト別の枚数グラフ、
 * 下：カードリスト（メンバーに続けて、ライブを同じ縮尺の横向きで並べる）。
 */
async function renderDeckImage(
  deckName: string,
  deckCode: string,
  entries: DeckEntry[],
): Promise<Blob> {
  const members = entries.filter((e) => e.card.kind === "メンバー");
  const lives = entries.filter((e) => e.card.kind === "ライブ");
  const cards = [...members, ...lives];
  const stats = analyzeDeckEntries(cards);
  const hearts = countBladeHeartChips(cards).filter((h) => h.count > 0);
  const [images, heartIcons] = await Promise.all([
    loadCardImagesForDeckImage(cards.map((e) => e.card.id)),
    Promise.all(
      hearts.map((h) => {
        const src = h.key ? bladeHeartOption(h.key)?.image : undefined;
        return src ? loadImageOrNull(src) : Promise.resolve(null);
      }),
    ),
  ]);

  const W = 1200;
  const PAD = 28;
  const COLS = 8;
  const GAP = 8;
  const HEADER_H = 176;
  const cellW = (W - PAD * 2 - GAP * (COLS - 1)) / COLS;
  const memberH = (cellW * 7) / 5;
  // メンバーに続けてライブを左から詰める。ライブは同じカードを横に倒した大きさ
  // （幅＝メンバーの高さ、高さ＝メンバーの幅）で、段の下端にそろえる。
  const placed: Array<{ entry: DeckEntry; x: number; y: number; w: number; h: number }> = [];
  let rowStart = 0;
  let rowX = PAD;
  let rowTop = PAD + HEADER_H;
  const closeRow = () => {
    const row = placed.slice(rowStart);
    const rowH = Math.max(0, ...row.map((p) => p.h));
    for (const p of row) p.y = rowTop + rowH - p.h;
    rowTop += rowH + GAP;
    rowStart = placed.length;
    rowX = PAD;
  };
  for (const entry of cards) {
    const isLive = entry.card.kind === "ライブ";
    const w = isLive ? memberH : cellW;
    const h = isLive ? cellW : memberH;
    if (rowX > PAD && rowX + w > W - PAD + 0.5) closeRow();
    placed.push({ entry, x: rowX, y: 0, w, h });
    rowX += w + GAP;
  }
  if (rowStart < placed.length) closeRow();
  const H = Math.ceil(rowTop - GAP + PAD);

  const canvas = document.createElement("canvas");
  canvas.width = W * 2;
  canvas.height = H * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("画像を作れませんでした（描画に対応していない環境です）");
  ctx.scale(2, 2);
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = "alphabetic";

  // デッキ名（左上）とデッキコード（右上）
  ctx.fillStyle = "#111111";
  ctx.font = `bold 30px ${DECK_IMAGE_FONT}`;
  ctx.textAlign = "left";
  ctx.fillText(deckName, PAD, PAD + 30, W * 0.7);
  ctx.textAlign = "right";
  ctx.font = `bold 34px ui-monospace, Menlo, Consolas, monospace`;
  ctx.fillText(deckCode || "未発行", W - PAD, PAD + 34);

  // コスト別の枚数グラフ（右上、デッキコードの下）
  const curveW = 440;
  const curveLeft = W - PAD - curveW;
  const curveBaseline = PAD + 144;
  const barMaxH = 60;
  const maxCurve = Math.max(1, ...stats.costCurve.map((b) => b.count));
  const barGap = 8;
  const barW = (curveW - barGap * (stats.costCurve.length - 1)) / stats.costCurve.length;
  ctx.textAlign = "center";
  stats.costCurve.forEach((bucket, i) => {
    const x = curveLeft + i * (barW + barGap);
    const h = Math.max(3, Math.round((bucket.count / maxCurve) * barMaxH));
    ctx.fillStyle = "#1d9bd6";
    ctx.fillRect(x, curveBaseline - h, barW, h);
    ctx.fillStyle = "#111111";
    ctx.font = `bold 17px ${DECK_IMAGE_FONT}`;
    ctx.fillText(String(bucket.count), x + barW / 2, curveBaseline - h - 5);
    ctx.fillStyle = "#555555";
    ctx.font = `14px ${DECK_IMAGE_FONT}`;
    ctx.fillText(bucket.label, x + barW / 2, curveBaseline + 17);
  });

  // ブレードハート（左上、アイコンと数字。入りきらなければ2段目へ）
  const ICON = 40;
  const heartsRight = curveLeft - 24;
  let heartX = PAD;
  let heartY = PAD + 58;
  ctx.textAlign = "left";
  ctx.font = `bold 28px ${DECK_IMAGE_FONT}`;
  hearts.forEach((heart, i) => {
    const text = String(heart.count);
    const chipW = ICON + 6 + ctx.measureText(text).width;
    if (heartX > PAD && heartX + chipW > heartsRight) {
      heartX = PAD;
      heartY += ICON + 12;
    }
    const icon = heartIcons[i];
    if (icon) {
      const scale = Math.min(ICON / icon.naturalWidth, ICON / icon.naturalHeight);
      const dw = icon.naturalWidth * scale;
      const dh = icon.naturalHeight * scale;
      ctx.save();
      if (heart.key === "ドロー") {
        // 白いカードの絵なので、白い背景でも形が分かるように影をつける。
        ctx.shadowColor = "rgba(34,28,69,0.9)";
        ctx.shadowBlur = 4;
      }
      ctx.drawImage(icon, heartX + (ICON - dw) / 2, heartY + (ICON - dh) / 2, dw, dh);
      ctx.restore();
    } else if (heart.key === null) {
      drawNoBladeHeartIcon(ctx, heartX, heartY, ICON);
    } else {
      ctx.save();
      ctx.fillStyle = "#555555";
      ctx.font = `bold 14px ${DECK_IMAGE_FONT}`;
      ctx.fillText(heart.label, heartX, heartY + ICON / 2 + 5, ICON);
      ctx.restore();
    }
    ctx.fillStyle = "#111111";
    ctx.fillText(text, heartX + ICON + 6, heartY + ICON / 2 + 10);
    heartX += chipW + 24;
  });

  // カードリスト
  for (const { entry, x, y, w, h } of placed) {
    const { card, count } = entry;
    const img = images.get(card.id);
    if (img) {
      const scale = Math.min(w / img.naturalWidth, h / img.naturalHeight);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    } else {
      ctx.fillStyle = "#eeeeee";
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = "#555555";
      ctx.font = `12px ${DECK_IMAGE_FONT}`;
      ctx.textAlign = "center";
      ctx.fillText(card.name, x + w / 2, y + h / 2, w - 8);
    }
    // 枚数（右下）
    const label = String(count);
    ctx.font = `bold 28px ${DECK_IMAGE_FONT}`;
    const boxH = 34;
    const boxW = Math.max(boxH, ctx.measureText(label).width + 14);
    ctx.fillStyle = "#111111";
    ctx.fillRect(x + w - boxW - 2, y + h - boxH - 2, boxW, boxH);
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.fillText(label, x + w - boxW / 2 - 2, y + h - 9);
  }

  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("画像の書き出しに失敗しました"))), "image/png"),
  );
}

function downloadDeckImage(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 作ったデッキ画像をアプリの中でそのまま見せる画面。
 * iPhoneのホーム画面アプリではダウンロードすると別のファイル画面へ飛ぶため、
 * スマホの保存は共有メニュー（「画像を保存」）、パソコンはダウンロードにする。
 */
function DeckImageViewer({
  blob,
  fileName,
  onClose,
}: {
  blob: Blob;
  fileName: string;
  onClose: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const [error, setError] = useState("");
  const closeRef = useRef<HTMLButtonElement>(null);
  const file = useMemo(() => new File([blob], fileName, { type: "image/png" }), [blob, fileName]);
  const useShare =
    window.matchMedia("(pointer: coarse)").matches &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [file] });

  useEffect(() => {
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const save = async () => {
    setError("");
    if (!useShare) {
      downloadDeckImage(blob, fileName);
      return;
    }
    try {
      await navigator.share({ files: [file] });
    } catch (e) {
      // 共有メニューを自分で閉じただけのときは何も出さない。
      if (e instanceof DOMException && e.name === "AbortError") return;
      setError("保存メニューを開けませんでした。画像を長押しして保存してください。");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[var(--bg)]"
      role="dialog"
      aria-modal="true"
      aria-label="作成したデッキ画像"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-4 pb-2.5 pt-[calc(env(safe-area-inset-top)+0.625rem)]">
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          className="min-h-11 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 text-sm font-black"
        >
          ✕ 閉じる
        </button>
        <button
          type="button"
          onClick={() => void save()}
          className="min-h-11 rounded-xl bg-[var(--accent)] px-5 text-sm font-black text-[var(--on-accent)]"
        >
          画像を保存
        </button>
      </div>
      {error && (
        <p role="alert" className="shrink-0 px-4 py-2 text-sm font-bold text-[var(--bad)]">
          {error}
        </p>
      )}
      <div className="flex min-h-0 flex-1 overflow-auto overscroll-contain p-2">
        {url && (
          <img
            src={url}
            alt="デッキ画像（押すと拡大・縮小）"
            onClick={() => setZoomed((z) => !z)}
            className={
              zoomed
                ? "m-auto w-[1200px] shrink-0 cursor-zoom-out"
                : "m-auto max-h-full max-w-full cursor-zoom-in object-contain"
            }
            // theme.css の「img は最大100%」がクラスより優先されるため、ここで指定する。
            style={zoomed ? { maxWidth: "none" } : undefined}
          />
        )}
      </div>
    </div>
  );
}

/**
 * デッキ内容ポップアップの共通表示。
 * view = マイデッキのデッキ内容確認（編集ボタン付き、枚数変更なし）
 * edit = 編集中デッキ（枚数・メモは自動保存、デッキコード発行可）
 */
function DeckPopupContent({
  mode,
  deckName,
  groupName,
  note,
  updatedAt,
  entries,
  stats,
  deckId,
  deckCode,
  deckCodeIssuedAt,
  codeRemoved,
  onOpenCard,
  onClose,
  onCount,
  onEdit,
  onNoteChange,
  onNoteBlur,
  onBeforePublish,
}: {
  mode: "edit" | "view";
  deckName: string;
  groupName: string;
  note: string;
  updatedAt: string | null;
  entries: DeckEntry[];
  stats: DeckStats;
  deckId: number;
  deckCode: string;
  deckCodeIssuedAt: string | null;
  /** レシピ変更でコードが削除された直後（未発行・再発行案内を出す）。 */
  codeRemoved: boolean;
  onOpenCard: (id: number) => void;
  onClose: () => void;
  onCount: ((card: Card, next: number) => void) | null;
  onEdit: (() => void) | null;
  /** 編集モードのみ。構築メモを書き換える（自動保存）。 */
  onNoteChange: ((note: string) => void) | null;
  onNoteBlur: (() => void) | null;
  /** 発行前に自動保存を完了させる。 */
  onBeforePublish: (() => Promise<void>) | null;
}) {
  const [publishResult, setPublishResult] = useState<
    ApiResponse<typeof api, "publishDeckCode"> | null
  >(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [notice, setNotice] = useState("");
  const invalidate = useInvalidateDeckData();
  const scrollRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    closeRef.current?.focus({ preventScroll: true });
  }, []);

  // レシピ変更でコードが削除されたら、発行結果の表示も消す。
  useEffect(() => {
    if (!deckCode) setPublishResult(null);
  }, [deckCode]);

  const publishDeckCode = useMutation({
    mutationFn: async (force: boolean) => {
      await onBeforePublish?.();
      return api.publishDeckCode({ deckId, force });
    },
    onSuccess: async (result) => {
      setPublishResult(result);
      if (result.ok) await invalidate();
    },
    onError: (e) =>
      setNotice(e instanceof Error ? e.message : "デッキコード発行に失敗しました"),
  });

  const canPublish = true;
  const [imageBusy, setImageBusy] = useState(false);

  const [deckImage, setDeckImage] = useState<{ blob: Blob; fileName: string } | null>(null);
  const closeDeckImage = useCallback(() => setDeckImage(null), []);

  // デッキ1件分の画像（PNG）を作り、アプリの中で表示する。
  const exportDeckImage = async () => {
    setImageBusy(true);
    setNotice("");
    try {
      await onBeforePublish?.();
      const blob = await renderDeckImage(deckName, deckCode, entries);
      const safeName = deckName.replace(/[\\/:*?"<>|]/g, "_") || "deck";
      setDeckImage({ blob, fileName: `${safeName}.png` });
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "画像の作成に失敗しました");
    } finally {
      setImageBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-end bg-black/60 sm:items-center sm:justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={mode === "edit" ? "編集中のデッキ" : `デッキ「${deckName}」の内容`}
      onClick={onClose}
    >
      <div
        ref={scrollRef}
        className="max-h-[94dvh] w-full max-w-full overflow-x-clip overflow-y-auto rounded-t-2xl bg-[var(--bg)] px-4 pb-safe sm:max-w-4xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 -mx-4 mb-1 flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--bg)] px-4 py-2.5">
          <span className="min-w-0 truncate text-sm font-black">
            {mode === "edit" ? `編集中のデッキ：${deckName}` : `デッキ内容：${deckName}`}
          </span>
          <button
            ref={closeRef}
            type="button"
            aria-label="デッキ表示を閉じる"
            onClick={onClose}
            className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-black"
          >
            ✕ 閉じる
          </button>
        </div>
        <DeckNotice notice={notice} />

        <div className="mb-6 mt-4 space-y-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="min-w-0 break-all text-xl font-black">{deckName}</h2>
              {mode === "edit" && (
                <>
                  <span className="text-xs font-black text-[var(--accent)]">編集中</span>
                  <span
                    className="rounded-full bg-[var(--good)] px-2 py-0.5 text-xs font-black text-white"
                    role="status"
                  >
                    自動保存
                  </span>
                </>
              )}
              {groupName && (
                <span className="rounded-full bg-[var(--surface2)] px-2 py-0.5 text-xs font-bold">
                  {groupName}
                </span>
              )}
              <span className="ml-auto flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void exportDeckImage()}
                  disabled={imageBusy || entries.length === 0}
                  aria-label={`デッキ「${deckName}」の画像を作る`}
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-black disabled:opacity-50"
                >
                  {imageBusy ? "作成中…" : "画像を作る"}
                </button>
                {mode === "view" && onEdit && (
                  <button
                    type="button"
                    onClick={onEdit}
                    aria-label={`デッキ「${deckName}」を編集する`}
                    className="rounded-xl bg-[var(--accent)] px-6 py-2.5 text-base font-black text-[var(--on-accent)] shadow-md"
                  >
                    編集
                  </button>
                )}
              </span>
            </div>
            <p className="mt-1 text-sm text-[var(--dim)]" role="status">
              {updatedAt ? `最終更新 ${formatDateTime(updatedAt)}` : ""}
            </p>
          </div>

          <DeckGauge stats={stats} />

          {mode === "edit" && onNoteChange ? (
            <div>
              <label
                htmlFor="deck-note"
                className="block font-black"
              >
                構築メモ
              </label>
              <textarea
                {...FIELDS.updateDeckNote.note}
                id="deck-note"
                aria-label="構築メモ"
                value={note}
                onChange={(e) => onNoteChange(e.target.value)}
                onBlur={() => onNoteBlur?.()}
                rows={4}
                placeholder="構築の狙い、採用理由、調整メモなど"
                className="mt-1.5 w-full min-w-0 max-w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base sm:text-sm"
              />
            </div>
          ) : (
            note && (
              <div>
                <h3 className="font-black">構築メモ</h3>
                <p className="mt-1 whitespace-pre-wrap break-words rounded-lg bg-[var(--surface2)] px-3 py-2 text-sm">
                  {note}
                </p>
              </div>
            )
          )}

          <BladeHeartCounts entries={entries} stats={stats} />

          {["メンバー", "ライブ", "エネルギー"].map((kind) => {
            const kindEntries = entries.filter((e) => e.card.kind === kind);
            const total = kindEntries.reduce((a, e) => a + e.count, 0);
            return (
              <div key={kind}>
                <h3 className="font-black">
                  {kind}
                  <span className="ml-2 text-sm text-[var(--dim)]">{total}枚</span>
                </h3>
                {kindEntries.length === 0 ? (
                  <p className="mt-1 text-sm text-[var(--dim)]">
                    {mode === "edit"
                      ? "まだ入っていません。"
                      : "カードが入っていません。"}
                  </p>
                ) : (
                  <div
                    className={`mt-2 grid gap-2 ${
                      kind === "ライブ"
                        ? "grid-cols-2 sm:grid-cols-3 md:grid-cols-4"
                        : "grid-cols-3 sm:grid-cols-5 md:grid-cols-6"
                    }`}
                  >
                    {kindEntries.map(({ card, count }) => (
                      <DeckCardTile
                        key={card.id}
                        card={card}
                        count={count}
                        onOpen={() => onOpenCard(card.id)}
                        onCount={
                          mode === "edit" && onCount
                            ? (next) => onCount(card, next)
                            : null
                        }
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          <div className="border-t border-[var(--border)] pt-3">
            <h3 className="font-black">デッキコード（ブシナビ連携）</h3>
            <p className="mt-1 text-sm text-[var(--dim)]">
              発行したコードをブシナビの「デッキコードから登録する」へ入力してください。ブシナビ側へは自動で入りません。
            </p>

            {mode === "edit" && codeRemoved && !deckCode && (
              <p
                className="mt-3 rounded-lg border-2 border-[var(--bad)] bg-[var(--surface)] px-3 py-2.5 text-sm font-black text-[var(--bad)]"
                role="alert"
              >
                ⚠ レシピ変更でコードは未発行になりました。再発行が必要です。
              </p>
            )}
            {mode === "edit" && deckCode && (
              <p className="mt-2 text-sm text-[var(--dim)]">
                レシピ変更でコードは未発行になります。メモ・名前変更では消えません。
              </p>
            )}

            {deckCode ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-[var(--surface2)] px-3 py-2">
                <span className="text-sm font-bold">現在のコード</span>
                <span className="text-lg font-black tracking-widest">{deckCode}</span>
                {deckCodeIssuedAt && (
                  <span className="text-sm text-[var(--dim)]">
                    {formatDateTime(deckCodeIssuedAt)} 時点の内容
                  </span>
                )}
                <button
                  type="button"
                  aria-label="現在のデッキコードをコピー"
                  onClick={() => {
                    void navigator.clipboard?.writeText(deckCode).then(() => {
                      setCopiedCode(true);
                      setTimeout(() => setCopiedCode(false), 2000);
                    });
                  }}
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-bold"
                >
                  {copiedCode ? "コピーしました" : "コードをコピー"}
                </button>
                <a
                  href={`https://decklog.bushiroad.com/view/${deckCode}`}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-bold"
                >
                  デッキログで開く
                </a>
              </div>
            ) : (
              <p className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-[var(--surface2)] px-3 py-2 text-sm font-bold">
                <span className="rounded-full bg-[var(--surface)] px-2 py-0.5 text-xs font-black text-[var(--dim)]">
                  未発行
                </span>
                デッキコードは未発行です。
              </p>
            )}

            {canPublish && (
              <>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={publishDeckCode.isPending || entries.length === 0}
                    onClick={() => publishDeckCode.mutate(false)}
                    className="rounded-lg bg-[var(--accent)] px-4 py-2 font-bold text-[var(--on-accent)] disabled:opacity-50"
                  >
                    {publishDeckCode.isPending
                      ? "発行中…"
                      : deckCode
                        ? "デッキコードを再発行する"
                        : "デッキコードを発行する"}
                  </button>
                </div>
                {publishDeckCode.isPending && (
                  <p className="mt-2 text-sm text-[var(--dim)]" role="status">
                    発行中です。時間がかかる場合があります。
                  </p>
                )}
                {publishResult && publishResult.ok && (
                  <div className="mt-3 rounded-lg bg-[var(--surface2)] px-3 py-3" role="status">
                    <p className="text-sm font-bold">
                      デッキコードを発行しました（デッキ名「
                      {publishResult.publishedTitle}」）
                    </p>
                    <p className="mt-1 text-3xl font-black tracking-[0.2em]">
                      {publishResult.deckCode}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        aria-label="発行したデッキコードをコピー"
                        onClick={() => {
                          void navigator.clipboard
                            ?.writeText(publishResult.deckCode)
                            .then(() => {
                              setCopiedCode(true);
                              setTimeout(() => setCopiedCode(false), 2000);
                            });
                        }}
                        className="rounded-lg bg-[var(--accent)] px-4 py-2 font-bold text-[var(--on-accent)]"
                      >
                        {copiedCode ? "コピーしました" : "コードをコピー"}
                      </button>
                      <a
                        href={publishResult.url}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-2 font-bold"
                      >
                        デッキログで開く
                      </a>
                    </div>
                    <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm">
                      <li>ブシナビで参加する大会を開き、デッキ登録へ進む</li>
                      <li>「デッキコードから登録する」を選ぶ</li>
                      <li>上のコードを入力して登録する</li>
                    </ol>
                  </div>
                )}
                {publishResult && !publishResult.ok && (
                  <div className="mt-3 rounded-lg bg-[var(--surface2)] px-3 py-3" role="status">
                    <p className="font-black text-[var(--bad)]">
                      デッキログの構築チェックで問題が見つかりました
                    </p>
                    <ul className="mt-2 space-y-1.5 text-sm">
                      {publishResult.errors.map((message) => (
                        <li key={message} className="whitespace-pre-wrap font-bold">
                          ⚠ {message}
                        </li>
                      ))}
                    </ul>
                    {publishResult.needsConfirmation && (
                      <>
                        <p className="mt-2 text-sm text-[var(--dim)]">
                          ルール未達のデッキは大会に登録できない場合があります。
                        </p>
                        <button
                          type="button"
                          disabled={publishDeckCode.isPending}
                          onClick={() => publishDeckCode.mutate(true)}
                          className="mt-2 rounded-lg border border-[var(--bad)] bg-[var(--surface)] px-4 py-2 font-bold text-[var(--bad)] disabled:opacity-50"
                        >
                          {publishDeckCode.isPending ? "発行中…" : "このまま発行する"}
                        </button>
                      </>
                    )}
                  </div>
                )}
                {publishResult && publishResult.warnings.length > 0 && (
                  <ul className="mt-2 space-y-1 text-sm text-[var(--dim)]">
                    {publishResult.warnings.map((message) => (
                      <li key={message} className="whitespace-pre-wrap">
                        {message}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-3 text-sm text-[var(--dim)]">
                  デッキ名は25文字までで発行されます。
                </p>
              </>
            )}
          </div>
        </div>
      </div>
      {deckImage && (
        <DeckImageViewer
          blob={deckImage.blob}
          fileName={deckImage.fileName}
          onClose={closeDeckImage}
        />
      )}
    </div>
  );
}

/** マイデッキ本体タップで開くデッキ内容ポップアップ。 */
function SavedDeckPopup({
  deckId,
  onOpenCard,
  onClose,
  onEdit,
}: {
  deckId: number;
  onOpenCard: (id: number) => void;
  onClose: () => void;
  onEdit: (id: number) => void;
}) {
  const deck = useQuery({
    queryKey: ["deck", deckId],
    queryFn: () => api.getDeck({ id: deckId }),
  });
  if (!deck.data) {
    return (
      <div
        className="fixed inset-0 z-40 flex items-end bg-black/60 sm:items-center sm:justify-center sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label="デッキ内容"
        onClick={onClose}
      >
        <div
          className="w-full max-w-full rounded-t-2xl bg-[var(--bg)] px-4 pb-safe sm:max-w-4xl sm:rounded-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between border-b border-[var(--border)] py-2.5">
            <span className="text-sm font-black">デッキ内容</span>
            <button
              type="button"
              aria-label="デッキ表示を閉じる"
              onClick={onClose}
              className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-black"
            >
              ✕ 閉じる
            </button>
          </div>
          <p className={`py-10 text-center ${deck.error ? "font-bold text-[var(--bad)]" : "text-[var(--dim)]"}`}>
            {deck.error ? "デッキを読み込めませんでした" : "デッキを読み込み中…"}
          </p>
        </div>
      </div>
    );
  }
  const entries = sortDeckEntries(deck.data.entries);
  return (
    <DeckPopupContent
      mode="view"
      deckName={deck.data.deck.name}
      groupName={deck.data.deck.groupName}
      note={deck.data.deck.note}
      updatedAt={deck.data.deck.updatedAt}
      entries={entries}
      stats={analyzeDeckEntries(entries)}
      deckId={deck.data.deck.id}
      deckCode={deck.data.deck.deckCode}
      deckCodeIssuedAt={deck.data.deck.deckCodeIssuedAt}
      codeRemoved={false}
      onOpenCard={onOpenCard}
      onClose={onClose}
      onCount={null}
      onEdit={() => onEdit(deckId)}
      onNoteChange={null}
      onNoteBlur={null}
      onBeforePublish={null}
    />
  );
}

// ---------------------------------------------------------------------------
// ページのスクロール要素
//
// The app frame hides the native scrollbar (SDK styles), so on a phone there
// is no visible position indicator and no way to drag through a long card
// list. This fixed right-edge slider mirrors the page scroller
// ([data-generated-space-root]) at all times: the thumb shows where you are,
// dragging it (or tapping the track) scrolls the page.
// ---------------------------------------------------------------------------

function getPageScroller(): HTMLElement | null {
  return document.scrollingElement as HTMLElement | null;
}
// ---------------------------------------------------------------------------
// 一人回し（ソロプレイ）
// 総合ルール ver.1.09 の進行をステートマシンで再現する。
// 準備: シャッフル→先攻決定→初手6枚→マリガン（先攻→後攻）→エネルギー3枚
// ターン: 先攻通常→後攻通常→ライブセット（先攻→後攻）→先攻パフォーマンス
//         →後攻パフォーマンス→ライブ勝敗判定
// カード効果は、事前に構造化データへ変換できた型（登場/ライブ開始時/ライブ成功時/
// 起動/ステージから控え室への自動能力）だけを待機リスト経由で自動解決する。
// 型に当てはまらない能力は「手動補助で処理してください」と明示し、「効果処理」
// モードの補助操作（ドロー/回収/ウェイト切替/ハート・ブレード・スコアの一時修正/
// デッキ上を見る等）で処理する。誤って処理するくらいなら手動に倒す。
// ---------------------------------------------------------------------------

type Side = 0 | 1;
const SIDE_NAMES = ["自分", "相手"] as const;
const AREA_NAMES = ["左サイド", "センター", "右サイド"] as const;

interface PlayCard {
  uid: number;
  card: Card;
}
/**
 * P-012: one baton-touch source as it was at baton time. Cost includes
 * fluctuations then; group/unit refs include treat-as names; ability
 * possession is printed abilities plus grants held then (ability
 * removal is not considered, per user ruling).
 */
interface BatonSourceSnapshot {
  uid: number;
  card: Card;
  cost: number;
  refs: string[];
  hasAbility: boolean;
  bladeHeartNone: boolean;
}
/**
 * P-012: how this member entered the stage this time. Area movement
 * and waiting keep it; leaving the stage resets it together with every
 * state-based grant (resetStageMemberState), and a re-debut overwrites
 * it with the latest entry.
 */
interface EntryRecord {
  turn: number;
  area: number;
  /** Zone entered from ("hand" / "waiting" / "deck" / "under" / "cheer" …). */
  from?: string;
  /** This member's own cost at entry (116/118 compare at baton time). */
  selfCost: number;
  sources: BatonSourceSnapshot[];
}
interface StageMember {
  uid: number;
  card: Card;
  wait: boolean;
  /** Turn this member moved from a non-stage zone to the stage (9.6.2.1.2.1). */
  enteredTurn: number;
  heartBonus: number[];
  bladeBonus: number;
  /** 「次のターンのアクティブフェイズにアクティブしない」効果。 */
  skipNextActive?: boolean;
  /** Hearts replaced by an effect until live end (元々持つハートは選んだハートになる). */
  heartOverride?: number[] | null;
  /** Turn this member entered by baton touch, if any. */
  batonEnteredTurn?: number | null;
  /** Zone this member entered from ("hand" / "waiting" / …). */
  enteredFrom?: string;
  /** Energy cards placed under this member (cannot pay costs; returned to
   * the energy deck when this member leaves the stage). */
  underEnergy?: PlayCard[];
  /** Member/live cards placed under this member (下に置かれたカード). */
  underCards?: PlayCard[];
  /** Cost change until live end (memberCostDelta / setCostFromSelected). */
  costBonus?: number;
  costSet?: number | null;
  /** Granted 【常時】合計スコア+N until live end (lost when leaving stage). */
  grantedScore?: number;
  /** Granted auto: opponent loses all surplus hearts at their performance end. */
  grantedSurplusLoss?: boolean;
  grantedLiveSuccess?: { steps: EffectStep[]; label: string };
  /** Granted constant gain for own ref members until live end. */
  grantedConstantGain?: { ref: string; hearts: number[]; blade: number };
  /**
   * P-018: 【登場】 abilities gained from a discarded card until live
   * end (Ginco). The borrowed ability activates immediately as this
   * member's own; the record is what remains of the gain, and it is
   * cleared when the member leaves the stage or at live end, like the
   * other grants.
   */
  grantedEnterAbilities?: Array<{ card: Card; abilityIndex: number; label: string }>;
  /** Cannot be waited by opponent effects until live end. */
  cannotWaitByOpp?: boolean;
  /** Original blade set by text until live end (元々持つ[ブレード]の数はNつになる). */
  originalBladeSet?: number;
  /** Turn this member last moved between stage areas. */
  movedTurn?: number;
  /** P-012: entry method / baton sources of the current stage stay. */
  entry?: EntryRecord;
  /**
   * P-017: trigger kinds negated on this member until live end. A
   * negated ability never enters the pending list, and one already
   * waiting does not resolve (user ruling). Cleared when the member
   * leaves the stage and at live end, like the other grants.
   */
  negatedTriggers?: AbilityTrigger[];
}
interface EnergySlot {
  uid: number;
  card: Card;
  wait: boolean;
  skipNextActive?: boolean;
}
interface LiveSlot {
  uid: number;
  card: Card;
  faceUp: boolean;
  /** Granted 【ライブ成功時】 abilities until live end. */
  grantedLiveSuccess?: Array<{ steps: EffectStep[]; label: string }>;
  /** Granted score constant until live end. */
  grantedScore?: number;
  /** Score becomes this value (スコアはNになる). */
  scoreOverride?: number | null;
  /** Required hearts set to this value before deltas. */
  requiredSet?: number[] | null;
  /**
   * Required-heart delta this card's own effect applied to itself
   * (このカードの必要ハートは〜減る), kept for per-card reference
   * (P-006 110/111). The aggregate check still reads the player-level
   * requiredHeartDelta, which receives the same delta.
   */
  requiredDelta?: number[];
  /** P-017: trigger kinds negated on this live card until live end. */
  negatedTriggers?: AbilityTrigger[];
}
interface SoloPlayer {
  deckName: string;
  /** 1人回しモードの相手: カードを持たず、一切行動しない練習用ダミー。 */
  dummy?: boolean;
  deck: PlayCard[];
  hand: PlayCard[];
  stage: Array<StageMember | null>;
  energyDeck: PlayCard[];
  energy: EnergySlot[];
  liveZone: LiveSlot[];
  cheer: PlayCard[];
  waiting: PlayCard[];
  success: PlayCard[];
  /** Manual temporary heart adjustment, index-aligned with HEART_COLORS. */
  heartBonus: number[];
  /** Manual temporary score adjustment for this turn's live. */
  scoreBonus: number;
  perfResult: "success" | "fail" | "none" | null;
  /**
   * P-019: the previous turn's performance result, snapshotted in
   * finishTurn before perfResult is reset （直前のターンに相手がライブ
   * をし、それが成功していない場合 reads this).
   */
  prevPerfResult?: "success" | "fail" | "none" | null;
  perfScore: number | null;
  /** ドローアイコン already drawn from this turn's cheer (extra cheer must not re-draw them). */
  cheerDrawnIcons: number;
  /** ALL hearts gained by effects until live end. */
  allHeartBonus?: number;
  /** Required-heart delta by color index (negative = reduction). */
  requiredHeartDelta?: number[];
  /** Ability plays this turn, keyed `${sourceUid}:${abilityIndex}`. */
  usedAbilities?: Record<string, number>;
  /** Surplus hearts snapshotted at performance success determination. */
  surplusHearts?: number[];
  surplusAll?: number;
  surplusLost?: number;
  /** Cheer count modifier until live end (エール枚数±N). */
  cheerDelta?: number;
  /** Cannot perform a live this turn (ライブできない). */
  cannotLiveTurn?: boolean;
  /** Own stage members' 【ライブ開始時】 abilities do not trigger this turn. */
  negateLiveStartTurn?: boolean;
  /** P-017: until live end, own cheer is performed from the deck bottom. */
  cheerFromBottomUntilLiveEnd?: boolean;
  /**
   * P-017: armed tie block — at winner determination, equal live score
   * totals mean this player cannot place into the success-live zone
   * until live end.
   */
  successTieBlock?: boolean;
  /** Required hearts set to this value before deltas (必要ハートは〜になる). */
  requiredHeartSet?: number[] | null;
  /** Delayed required-heart delta applied at own next performance reveal. */
  pendingRequiredDelta?: number[];
  /** Next live-set limit change (上限がN枚減る). */
  liveSetLimitDelta?: number;
  /** Members entered this turn (for enteredCount / enteredRefThisTurn). */
  enteredCountThisTurn?: number;
  enteredRefsThisTurn?: string[];
  /** Blade-heart color conversion until live end. */
  bladeHeartColorConvert?: number | null;
  /**
   * P-011 (298): blade hearts granted until live end to cheer-revealed
   * member cards (printed cost at or below costMax, no blade heart
   * before the grant). Applies to cheer revealed after the grant;
   * several grants stack because each checks the pre-grant state.
   */
  cheerBladeHeartGrants?: Array<{
    colorName: string;
    count: number;
    costMax: number;
    /** Cheer cards already revealed when the grant resolved: the grant
     * applies only to cheer revealed after it (user ruling). */
    excludeUids?: number[];
  }>;
  /** Initial cheer revealed 0 cards (additional cheer restriction). */
  cheerWasZero?: boolean;
  /** noOtherRef state-trigger arming, keyed by member uid. */
  noOtherRefArmed?: Record<number, boolean>;
  /** Cards revealed by the most recent cheer (additional cheer is its own batch). */
  lastCheerBatch?: PlayCard[];
  /** エディターモード: ブレードの手動補正（エールでめくる枚数に足す）。 */
  manualBlade?: number;
}
type SoloPhase =
  | "mulligan"
  | "normal"
  | "liveSet"
  | "performance"
  | "judgment"
  | "finished";
interface JudgmentState {
  scores: Array<number | null>;
  winners: Side[];
  /** Sides that still have to choose a live card to move to 成功ライブ. */
  pending: Side[];
  moved: boolean[];
  /** ライブ成功時 abilities resolve before the winner is determined (8.4.4-8.4.6). */
  determined?: boolean;
}

/** Context captured when an ability triggers. */
interface AbilityContext {
  enteredArea?: number;
  sourceArea?: number;
  batonFrom?: Card | null;
  batonFromList?: Card[];
  /**
   * P-010 (260): each baton source's cost at the moment of the baton
   * touch, fluctuations included (memberCostOf before they leave).
   * The cards themselves only carry the printed cost once in the
   * waiting room, so the reference value is snapshotted here.
   */
  batonFromCosts?: number[];
  /**
   * P-012: baton sources snapshotted at baton time. For an entering
   * member these are the members it baton-touched from; for a leaving
   * member (autoLeave) it is the member that entered by that baton.
   */
  batonSources?: BatonSourceSnapshot[];
  /** P-012: uid of the member that entered by this baton touch. */
  batonEnteredUid?: number;
  /** Zone the source member entered from ("hand" / "waiting" / …). */
  enteredFrom?: string;
  triggerZone?: string;
  /** Member that just became waited (memberWaited auto abilities). */
  lastWaitedUid?: number;
  /** Member whose ability just resolved (abilityResolved auto abilities). */
  resolvedMemberUid?: number;
  /** Cards just moved to the waiting room (cardToWaitingMainPhase). */
  movedToWaitingUids?: number[];
  /** Live card just moved from live zone to waiting. */
  movedLiveUid?: number;
  /** Granted ability steps/label (abilityIndex -1). */
  grantedSteps?: EffectStep[];
  grantedLabel?: string;
  /**
   * P-018: this ability is a borrowed 【登場】 ability, activated by
   * another member (sourceUid) from the discarded card (sourceCard).
   * A borrowed activation is not a debut, so debut-method conditions
   * (baton touch / entry zone) are never satisfied and the ability
   * fizzles when they gate it (user ruling).
   */
  borrowedActivation?: boolean;
  /** P-018: the borrowed ability activates without paying its cost. */
  borrowedFreeCost?: boolean;
  /** Under-member card granting this ability (source is the holder). */
  underCardUid?: number;
  /** Cheer batch that triggered this ability （それらのカード）. */
  cheerCards?: PlayCard[];
}

/**
 * P-001 common part: the recorded result of one action executed while an
 * ability resolves. Follow-up conditions （それら・これにより・そうした場合）
 * read the latest matching record of the same ability only — never the
 * turn history or another ability's actions. Cost payments are recorded
 * too, so 「これにより控え室に置いたカード」 includes cost cards.
 */
interface ActionResult {
  /** mill / discard / recover / reveal / cheer / activate / enter / move … */
  kind: string;
  side: Side;
  sourceUid: number;
  /** Cards actually revealed / moved by the action. */
  cards?: PlayCard[];
  /** Members actually affected (activated / entered / moved). */
  members?: Array<{ uid: number; card: Card; side: Side; fromArea?: number; toArea?: number }>;
  from?: string;
  to?: string;
  /** Number of cards/members the text specified, when fixed. */
  requested?: number;
  /** Whether the action actually happened （そうした場合 / そうしなかった場合）. */
  done: boolean;
}

/** A triggered ability waiting for its check-timing resolution. */
interface PendingAbility {
  id: number;
  side: Side;
  sourceUid: number;
  sourceCard: Card;
  abilityIndex: number;
  trigger: AbilityTrigger;
  context: AbilityContext;
}

/** State accumulated while one ability resolves (for 〜した場合 conditions). */
interface ResolutionContext extends AbilityContext {
  milled: PlayCard[];
  discarded: PlayCard[];
  recovered: PlayCard[];
  movedToDeckBottom: PlayCard[];
  lastGainMemberUid?: number;
  lastSelectedMemberUid?: number;
  /** P-015: members chosen by selectMembersUpToDiscarded （それら). */
  selectedMemberUids?: number[];
  pendingHeartColor?: number;
  /** P-016: values stored by the declare steps, read by the P-016 conditions. */
  declaredColor?: number;
  declaredName?: string;
  declaredNumber?: number;
  /** Member this ability just put from the stage into the waiting room. */
  removedMember?: { uid: number; card: Card; area: number };
  /** Running cost total of members entered by a cost-capped enter effect. */
  enteredCostTotal?: number;
  /** Player chosen by 自分か相手を選ぶ. */
  chosenSide?: Side;
  /** Cheer cards discarded by this ability. */
  discardedCheer: PlayCard[];
  /** Hand cards revealed by this ability. */
  revealedHand: PlayCard[];
  /** Cost of the member just returned to hand. */
  returnedMemberCost?: number;
  /** Energy paid by a variable energy cost. */
  paidEnergy?: number;
  /** Whether the previous optional action actually happened (そうした場合). */
  previousActionDone?: boolean;
  /** Cards moved to the deck top by this ability. */
  movedToDeckTop: PlayCard[];
  /** Surplus hearts lost by each side during this resolution. */
  surplusLostBySide?: [number, number];
  /** P-001: results of actions executed by this ability, in order. */
  lastActions: ActionResult[];
  /** P-003: cards revealed from the deck top by this ability, still in the
   * resolution area (057). */
  revealedDeckCards?: PlayCard[];
  /** P-003: card chosen from the revealed deck cards (057). */
  chosenRevealedUid?: number;
  /** P-007 (208): cards actually drawn by the latest draw step. */
  drawnCards?: PlayCard[];
  /** Cards chosen to put under a member, awaiting the destination. */
  pendingUnderCardUids?: number[];
  /** Member chosen for under-energy return, awaiting the count. */
  pendingUnderEnergyMemberUid?: number;
  /** Live-zone card chosen by selectLiveCard. */
  selectedLiveUid?: number;
  /** P-019: cards held by selectWaitingForOppChoice for the opponent's pick. */
  oppChoiceCandidateUids?: number[];
  /** P-022: discard-or-return branch chosen for discardOrEnergyReturn. */
  discardOrReturnChoice?: "discard" | "energy";
  /** P-022: energy state chosen for the discardOrEnergyReturn return. */
  discardOrReturnEnergyState?: "active" | "waited";
}

interface ActiveResolution {
  pendingId: number;
  side: Side;
  sourceUid: number;
  sourceCard: Card;
  abilityIndex: number;
  trigger: AbilityTrigger;
  /** "costDecision" while an optional cost is being offered. */
  stage: "costDecision" | "steps";
  steps: EffectStep[];
  stepIndex: number;
  context: ResolutionContext;
  markedUsed: boolean;
}
/**
 * P-005 common part: one event that actually happened this turn.
 * 「このターン」 runs from the first player's normal phase through the
 * live phase; the list is cleared when the next turn starts (and before
 * turn 1's normal phase, so mulligan actions never count). Events are
 * recorded regardless of whether the card that later references them had
 * entered / been revealed / been used yet, and regardless of the reason
 * for zone movements, refreshes and energy returns. `sourceCard` is the
 * card whose effect caused the action (any kind; its group/unit property
 * is what a 『ref』のカードの効果 condition checks) and is absent for
 * rule actions and manual-assist actions, which therefore never satisfy
 * a specified-source condition. Entering the stage records nothing here:
 * debut is not area movement, and a formation change records only the
 * members whose area actually changed.
 */
interface TurnHistoryEvent {
  type:
    | "liveZonePlaced"
    | "liveZoneToWaiting"
    | "activatedMember"
    | "activatedEnergy"
    | "deckRefreshed"
    | "areaMoved"
    | "energyToEnergyDeck"
    | "liveSucceeded";
  /** Owner of the target card/member/energy, or the acting player. */
  side: Side;
  uid?: number;
  card?: Card;
  sourceSide?: Side;
  sourceCard?: Card;
  fromArea?: number;
  toArea?: number;
}
/**
 * 一人回しの設定。モードは「1人回し」だけ（AIと対戦・AIシミュレーションは削除）。
 * mode / oppDeckId は古い保存データの読み込み判定のためだけに残している。
 */
interface SoloConfig {
  myDeckId: number;
  oppDeckId?: number;
  mode?: string;
}
interface SoloGame {
  config: SoloConfig;
  players: [SoloPlayer, SoloPlayer];
  first: Side;
  turn: number;
  phase: SoloPhase;
  actor: Side;
  perfStep: "reveal" | "liveStart" | "cheer" | "done";
  judgment: JudgmentState | null;
  winner: Side | "draw" | null;
  bladeHeartMissing: boolean;
  log: string[];
  /** Triggered abilities waiting to resolve (チェックタイミング). */
  pendingAbilities?: PendingAbility[];
  activeResolution?: ActiveResolution | null;
  abilitySeq?: number;
  /** Auto-event abilities waiting for the current resolution to finish. */
  deferredAuto?: PendingAbility[];
  /** P-005: events that actually happened this turn, in order. */
  turnHistory?: TurnHistoryEvent[];
  /**
   * P-017: the turn in which members on both stages do not become
   * active by effects （効果によってはアクティブにならない). Compared
   * against g.turn, so it expires by itself when the turn passes.
   */
  noEffectActivateTurn?: number;
  /** 見やすいログ用のデータ（1つの出来事＝1件）。古い保存データには無い。 */
  events?: SoloLogEvent[];
  /** ログ用: 直前に記録したときの自分のカードの置き場所。 */
  logSnap?: ZoneSnapshot;
  /** ログ用: いま「開始〜ドロー」を記録中か。 */
  logStart?: boolean;
  /** ログ用: 次の記録に添える「見ただけ」のカード。 */
  logLooked?: LogCardRef[];
  /** エディターモード（盤面を自由に作って成功率を確かめる）。通常の一人回しには無い。 */
  editor?: EditorState;
}

/**
 * エディターモードの状態。未配置のカードはそのまま山札（p.deck）として扱う
 * （「配置しなかった残りが山札になる」ため、2つを分けて持たない）。
 */
interface EditorState {
  /** setup: 盤面を作っている途中。live: 「ライブ開始」を押した後。 */
  stage: "setup" | "live";
  /** 山札の上から順番を決めたカードの枚数（p.deck の先頭からこの枚数）。 */
  fixedTop: number;
  /** 「ライブ開始」を押す直前の盤面（「盤面の編集に戻る」で戻す）。 */
  setupBase?: SoloGame;
  /** ライブ開始時の処理が終わった盤面（「1回やってみる」をやり直すときの基準）。 */
  liveBase?: SoloGame;
  /** 「1回やってみる」の結果を表示しているか。 */
  trial?: boolean;
}

let soloUidSeq = 1;
function nextUid(): number {
  soloUidSeq += 1;
  return soloUidSeq;
}
function shuffle<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = a[i] as T;
    a[i] = a[j] as T;
    a[j] = tmp;
  }
  return a;
}
function soloLog(g: SoloGame, message: string) {
  g.log.push(`T${g.turn} ${message}`);
  recordLogEvent(g, message);
}

/**
 * ログ文と一緒に、見やすいログ用のデータを1件残す。前回の記録から
 * 置き場所が変わった自分のカードを拾い、解決中の能力があればその手順にする。
 * ゲームの状態は（ログ用の項目以外）変えない。
 */
function recordLogEvent(g: SoloGame, message: string) {
  const me = g.players[0];
  const snap = takeZoneSnapshot(me);
  if (!g.events) g.events = [];
  const moves = g.logSnap
    ? settleLimboMoves(g.events, diffZoneSnapshots(g.logSnap, snap))
    : [];
  g.logSnap = snap;
  const phase: LogPhase = g.logStart
    ? "start"
    : g.phase === "mulligan"
      ? "setup"
      : g.phase === "normal"
          ? "main"
          : "live";
  const res = g.activeResolution;
  const event: SoloLogEvent = {
    seq: (g.events?.length ?? 0) + 1,
    turn: g.turn,
    phase,
    text: message,
    moves,
  };
  if (g.logLooked && g.logLooked.length > 0) {
    event.looked = g.logLooked;
  }
  g.logLooked = undefined;
  if (res && res.side === 0) {
    event.ability = {
      key: res.pendingId,
      trigger: TRIGGER_LABELS[res.trigger],
      cardId: res.sourceCard.id,
      cardName: res.sourceCard.name,
      cardNumber: res.sourceCard.cardNumber,
      kind: res.sourceCard.kind,
    };
  }
  if (moves.some((m) => m.to === "waiting")) {
    event.waitingAfter = me.waiting.map((c) => c.uid);
  }
  g.events.push(event);
}

/**
 * 1つの操作が終わったときに呼ぶ。最後のログ文のあとに動いたカード
 * （例: 「登場」と書いてからステージに置いた）を、その出来事に足す。
 */
function flushLogMoves(g: SoloGame, eventsBefore: number) {
  if (!g.logSnap || !g.events) return;
  const snap = takeZoneSnapshot(g.players[0]);
  const moves = settleLimboMoves(g.events, diffZoneSnapshots(g.logSnap, snap));
  g.logSnap = snap;
  if (moves.length === 0) return;
  if (g.events.length > eventsBefore) {
    appendMovesToLast(g.events, moves);
    return;
  }
  // この操作ではログ文が書かれていない（手動の移動など）: 移動だけの出来事にする。
  const res = g.activeResolution;
  g.events.push({
    seq: g.events.length + 1,
    turn: g.turn,
    phase: g.phase === "mulligan" ? "setup" : g.phase === "normal" ? "main" : "live",
    text: "カードを移動",
    moves,
    ...(res && res.side === 0
      ? {
          ability: {
            key: res.pendingId,
            trigger: TRIGGER_LABELS[res.trigger],
            cardId: res.sourceCard.id,
            cardName: res.sourceCard.name,
            cardNumber: res.sourceCard.cardNumber,
            kind: res.sourceCard.kind,
          },
        }
      : {}),
  });
}
/**
 * 1人回しの相手（ダミー）は番を持たない。カード効果の対象として
 * 盤面上は存在するが、マリガン・メイン・ライブセット・パフォーマンスの
 * 手順はすべて飛ばして、自分の番だけを続けて回す。
 */
function hasNoTurn(g: SoloGame, side: Side): boolean {
  return Boolean(g.players[side].dummy);
}
function sideLabel(g: SoloGame, side: Side): string {
  return `${SIDE_NAMES[side]}${g.first === side ? "（先攻）" : "（後攻）"}`;
}

/** P-005: append one actually-happened event to this turn's history. */
function recordTurnEvent(g: SoloGame, event: TurnHistoryEvent) {
  if (!g.turnHistory) g.turnHistory = [];
  g.turnHistory.push(event);
}

/**
 * P-005: a member actually changed stage area. Debut never calls this,
 * and a same-area "move" (formation change leaving a member in place,
 * position change to the current area) records nothing.
 */
function recordAreaMoved(
  g: SoloGame,
  side: Side,
  member: StageMember,
  fromArea: number,
  toArea: number,
  source?: { side: Side; card: Card },
) {
  if (fromArea === toArea) return;
  member.movedTurn = g.turn;
  recordTurnEvent(g, {
    type: "areaMoved",
    side,
    uid: member.uid,
    card: member.card,
    fromArea,
    toArea,
    sourceSide: source?.side,
    sourceCard: source?.card,
  });
}

/**
 * P-005: cards placed in the live-card zone. Live-set placements are
 * recorded only when the set is confirmed, so a tentative card taken
 * back before confirmation was never placed (086 counts distinct cards).
 */
function recordLiveZonePlaced(
  g: SoloGame,
  side: Side,
  cards: Array<{ uid: number; card: Card }>,
  source?: { side: Side; card: Card },
) {
  for (const c of cards) {
    recordTurnEvent(g, {
      type: "liveZonePlaced",
      side,
      uid: c.uid,
      card: c.card,
      sourceSide: source?.side,
      sourceCard: source?.card,
    });
  }
}

/** P-005: cards that moved from the live-card zone to the waiting room. */
function recordLiveZoneToWaiting(
  g: SoloGame,
  side: Side,
  cards: Array<{ uid: number; card: Card }>,
) {
  for (const c of cards) {
    recordTurnEvent(g, {
      type: "liveZoneToWaiting",
      side,
      uid: c.uid,
      card: c.card,
    });
  }
}

/** Draw with リフレッシュ (shuffle the waiting room back) when the deck runs out. */
function drawCards(g: SoloGame, side: Side, count: number, reason: string) {
  const p = g.players[side];
  let drawn = 0;
  for (let i = 0; i < count; i += 1) {
    if (p.deck.length === 0) {
      if (!refreshDeck(g, side, "デッキが尽きたため")) break;
    }
    const top = p.deck.shift();
    if (!top) break;
    p.hand.push(top);
    drawn += 1;
  }
  if (drawn > 0) {
    soloLog(g, `${sideLabel(g, side)}: ${reason}で${drawn}枚ドロー（手札${p.hand.length}枚）`);
  } else if (count > 0) {
    soloLog(g, `${sideLabel(g, side)}: ${reason}でドローできなかった（デッキ・控え室とも空）`);
  }
  return drawn;
}

function placeEnergy(g: SoloGame, side: Side, count: number, wait: boolean) {
  const p = g.players[side];
  let placed = 0;
  for (let i = 0; i < count; i += 1) {
    const top = p.energyDeck.shift();
    if (!top) break;
    p.energy.push({ uid: top.uid, card: top.card, wait });
    placed += 1;
  }
  return placed;
}

/** アクティブ→エネルギー→ドローの自動処理をしてメインフェイズに入る。 */
function startNormalPhase(g: SoloGame, side: Side) {
  const p = g.players[side];
  g.logStart = true;
  g.phase = "normal";
  g.actor = side;
  const oppNoActive = stageMembersOf(g.players[otherSide(side)]).some((m) =>
    hasConstantKind(m.card, "oppNoActivePhase"),
  );
  for (const m of p.stage) {
    if (!m) continue;
    if (m.skipNextActive) {
      m.skipNextActive = false;
      soloLog(g, `${sideLabel(g, side)}: ${m.card.name}は効果によりアクティブしませんでした`);
    } else if (hasConstantKind(m.card, "noActivePhaseSelf") || oppNoActive) {
      soloLog(g, `${sideLabel(g, side)}: ${m.card.name}は常時能力によりアクティブしませんでした`);
    } else {
      // Rule activation: no source card, so it never counts as a
      // 『ref』のカードの効果 activation (P-005). Already-active members
      // record nothing.
      if (m.wait) {
        recordTurnEvent(g, {
          type: "activatedMember",
          side,
          uid: m.uid,
          card: m.card,
        });
      }
      m.wait = false;
    }
  }
  for (const e of p.energy) {
    if (e.skipNextActive) e.skipNextActive = false;
    else {
      if (e.wait) {
        recordTurnEvent(g, {
          type: "activatedEnergy",
          side,
          uid: e.uid,
          card: e.card,
        });
      }
      e.wait = false;
    }
  }
  const placed = placeEnergy(g, side, 1, false);
  soloLog(
    g,
    `${sideLabel(g, side)}の通常フェイズ: 全てアクティブ化、エネルギー${placed}枚追加（計${p.energy.length}枚）`,
  );
  drawCards(g, side, 1, "ドローフェイズ");
  g.logStart = false;
}

interface BladeHeartInfo {
  hearts: number[];
  all: number;
  draw: number;
  score: number;
  unknown: boolean;
}
/**
 * Blade-heart icons of a card as revealed by エール.
 * Member/live heart part lives in card.bladeHeart (赤1 / ALL1 / 無2 / -);
 * a live's ドロー/スコア icon lives in card.costText.
 */
function bladeHeartOf(card: Card): BladeHeartInfo {
  const hearts = [0, 0, 0, 0, 0, 0, 0];
  let all = 0;
  let unknown = false;
  const label = (card.bladeHeart ?? "").trim();
  if (label && label !== "-") {
    const allMatch = label.match(/^ALL(\d+)$/);
    const colorMatch = label.match(/^(桃|赤|黄|緑|青|紫|橙|無)(\d+)$/);
    if (allMatch) {
      all += Number(allMatch[1] ?? 0);
    } else if (colorMatch) {
      const idx = HEART_COLORS.indexOf(
        (colorMatch[1] ?? "無") as (typeof HEART_COLORS)[number],
      );
      // 橙 has no requirement slot; it only counts toward the total (無 bucket).
      hearts[idx >= 0 ? idx : 0] =
        (hearts[idx >= 0 ? idx : 0] ?? 0) + Number(colorMatch[2] ?? 0);
    } else {
      unknown = true; // unrecognized label: resolve manually with heart adjustment
    }
  }
  return {
    hearts,
    all,
    draw: card.kind === "ライブ" && card.costText === "ドロー" ? 1 : 0,
    score: card.kind === "ライブ" && card.costText === "スコア" ? 1 : 0,
    unknown,
  };
}

/**
 * P-011 (298): blade hearts a cheer-revealed card gains from grants
 * until live end. The printed cost and the pre-grant non-blade state
 * decide (user ruling), so a card already holding any blade heart —
 * score/draw/ALL/無色 included — gains nothing, and several grants
 * stack on a card that was non-blade before all of them.
 */
function cheerGrantedBladeHearts(
  p: SoloPlayer,
  card: Card,
  uid?: number,
): Array<{ colorName: string; count: number }> {
  const grants = p.cheerBladeHeartGrants ?? [];
  if (grants.length === 0) return [];
  if (card.kind !== "メンバー") return [];
  if (hasBladeHeartIcon(card)) return [];
  return grants
    .filter(
      (grant) =>
        (card.cost ?? 999) <= grant.costMax &&
        !(uid !== undefined && (grant.excludeUids ?? []).includes(uid)),
    )
    .map((grant) => ({ colorName: grant.colorName, count: grant.count }));
}

/** Blade-heart info of a cheer card including P-011 grants. */
function cheerBladeHeartOf(p: SoloPlayer, card: Card, uid?: number): BladeHeartInfo {
  const info = bladeHeartOf(card);
  for (const grant of cheerGrantedBladeHearts(p, card, uid)) {
    const idx = HEART_COLORS.indexOf(
      grant.colorName as (typeof HEART_COLORS)[number],
    );
    // 橙 has no requirement slot; it only counts toward the total (無 bucket).
    const bucket = idx >= 0 ? idx : 0;
    info.hearts[bucket] = (info.hearts[bucket] ?? 0) + grant.count;
  }
  return info;
}

/**
 * Card as filter checks on the cheer zone should see it: a granted
 * blade heart makes it a blade-heart card of that color (298's own
 * follow-up counts [橙ブレードハート]を持つカード among the cheer).
 */
function effectiveCheerCard(p: SoloPlayer, card: Card, uid?: number): Card {
  const granted = cheerGrantedBladeHearts(p, card, uid);
  const first = granted[0];
  if (!first) return card;
  return { ...card, bladeHeart: `${first.colorName}${first.count}` };
}

// ---------------------------------------------------------------------------
// 常時能力の再計算
// 【常時】能力は発動して終わりではなく、ハート/ブレード/スコア/必要ハート/
// コストを計算するたびに現在の盤面で評価し直す（公式Q&A Q322等）。
// ---------------------------------------------------------------------------

let constantDepth = 0;

function constantEffectsOf(card: Card): ConstantEffect[] {
  const effects: ConstantEffect[] = [];
  for (const ability of parsedAbilities(card)) {
    if (ability.triggers.includes("constant") && ability.supported && ability.constantEffects) {
      effects.push(...ability.constantEffects);
    }
  }
  return effects;
}

interface ConstantSource {
  side: Side;
  uid: number;
  card: Card;
  zone: "stage" | "success" | "liveZone" | "under";
  area?: number;
  holderUid?: number;
}

function constantSources(g: SoloGame): ConstantSource[] {
  const sources: ConstantSource[] = [];
  for (const side of [0, 1] as Side[]) {
    const p = g.players[side];
    p.stage.forEach((member, area) => {
      if (!member) return;
      sources.push({ side, uid: member.uid, card: member.card, zone: "stage", area });
      for (const under of member.underCards ?? []) {
        sources.push({
          side,
          uid: under.uid,
          card: under.card,
          zone: "under",
          area,
          holderUid: member.uid,
        });
      }
    });
    for (const slot of p.success) {
      sources.push({ side, uid: slot.uid, card: slot.card, zone: "success" });
    }
    for (const slot of p.liveZone) {
      if (slot.faceUp) sources.push({ side, uid: slot.uid, card: slot.card, zone: "liveZone" });
    }
  }
  return sources;
}

function constantConditionOk(
  g: SoloGame,
  source: ConstantSource,
  condition: AbilityCondition | undefined,
): boolean {
  if (!condition) return true;
  if (constantDepth > 4) return false;
  constantDepth += 1;
  try {
    return evaluateCondition(g, source.side, source.uid, source.card, condition, {
      sourceArea: source.area,
    });
  } finally {
    constantDepth -= 1;
  }
}

function constantFormulaCount(
  g: SoloGame,
  source: ConstantSource,
  formula: CountFormula | undefined,
): number {
  if (!formula) return 1;
  if (constantDepth > 4) return 0;
  constantDepth += 1;
  try {
    return resolveCount(g, source.side, source.uid, formula, {}, source.card);
  } finally {
    constantDepth -= 1;
  }
}

/**
 * Hearts/blade a member currently has, including constant abilities.
 * `originalBlade` is the 元々持つ[ブレード] count (P-008): the printed
 * blade, or the value a text sets as the original (bladeSet constant);
 * ordinary gains/losses (bladeBonus, constant blade gains) never count.
 */
function memberHeartsBladeOf(
  g: SoloGame,
  side: Side,
  member: StageMember,
  area: number,
): { hearts: number[]; all: number; blade: number; originalBlade: number } {
  const hearts = [0, 0, 0, 0, 0, 0, 0];
  let all = member.heartBonus[7] ?? 0;
  const base = member.heartOverride ?? member.card.hearts;
  base.forEach((n, i) => {
    hearts[i] = (hearts[i] ?? 0) + n + (member.heartBonus[i] ?? 0);
  });
  let bladeSet: number | null = null;
  let bladeDelta = member.bladeBonus;
  if (constantDepth <= 4) {
    for (const source of constantSources(g)) {
      for (const effect of constantEffectsOf(source.card)) {
        if (effect.kind !== "gain") continue;
        let applies = false;
        switch (effect.target) {
          case "self":
            applies = source.zone === "stage" && source.uid === member.uid;
            break;
          case "centerRef":
            applies =
              source.side === side &&
              source.zone === effect.zone &&
              area === 1 &&
              refMatches(member.card, effect.ref);
            break;
          case "allRef":
            applies = source.side === side && refMatches(member.card, effect.ref);
            break;
          case "allMembersBoth":
            applies =
              source.side !== side ||
              (source.side === side && refMatches(member.card, effect.ref));
            break;
          case "frontOpp":
            applies =
              source.side !== side &&
              source.zone === "stage" &&
              source.area === 2 - area &&
              (effect.costMax === undefined || (member.card.cost ?? 999) <= effect.costMax);
            break;
          case "membersWithUnderRef":
            applies =
              source.side === side &&
              refMatches(member.card, effect.ref) &&
              (member.underCards?.length ?? 0) > 0;
            break;
          case "holderOfUnderRef":
            applies =
              source.zone === "under" &&
              source.holderUid === member.uid &&
              refMatches(member.card, effect.ref);
            break;
        }
        if (!applies) continue;
        if (!constantConditionOk(g, source, effect.condition)) continue;
        const multiplier = constantFormulaCount(g, source, effect.countFormula);
        if (multiplier === 0) continue;
        effect.hearts.forEach((n, i) => {
          if (i < 7) hearts[i] = (hearts[i] ?? 0) + n * multiplier;
          else all += n * multiplier;
        });
        if (effect.bladeSet !== undefined) bladeSet = effect.bladeSet;
        bladeDelta += effect.blade * multiplier;
      }
    }
    // Granted constant gain held by another stage member.
    const p = g.players[side];
    for (const holder of stageMembersOf(p)) {
      const grant = holder.grantedConstantGain;
      if (grant && refMatches(member.card, grant.ref)) {
        grant.hearts.forEach((n, i) => {
          if (i < 7) hearts[i] = (hearts[i] ?? 0) + n;
          else all += n;
        });
        bladeDelta += grant.blade;
      }
    }
  }
  const originalBlade = Math.max(
    0,
    member.originalBladeSet ?? bladeSet ?? member.card.blade ?? 0,
  );
  const blade = Math.max(0, originalBlade + bladeDelta);
  return {
    hearts: hearts.map((n) => Math.max(0, n)),
    all: Math.max(0, all),
    blade,
    originalBlade,
  };
}

function originalBladeOf(
  g: SoloGame,
  side: Side,
  member: StageMember,
  area: number,
): number {
  return memberHeartsBladeOf(g, side, member, area).originalBlade;
}

function memberBladeOf(g: SoloGame, side: Side, member: StageMember, area: number): number {
  return memberHeartsBladeOf(g, side, member, area).blade;
}

/** Cheer reveal count: active members' blades plus cheer-count modifiers. */
function bladeTotalOf(g: SoloGame, side: Side): number {
  const p = g.players[side];
  let sum = 0;
  p.stage.forEach((member, area) => {
    if (member && !member.wait) sum += memberBladeOf(g, side, member, area);
  });
  // manualBlade: エディターモードの手動補正（ブレード＋／−）。
  return Math.max(0, sum + (p.cheerDelta ?? 0) + (p.manualBlade ?? 0));
}

/** ライブ所有ハート: stage members (with constants) + cheer blade hearts. */
function ownedHeartsOf(g: SoloGame, side: Side): { hearts: number[]; all: number } {
  const p = g.players[side];
  const hearts = [0, 0, 0, 0, 0, 0, 0];
  let all = 0;
  p.stage.forEach((member, area) => {
    if (!member) return;
    const owned = memberHeartsBladeOf(g, side, member, area);
    owned.hearts.forEach((n, i) => {
      hearts[i] = (hearts[i] ?? 0) + n;
    });
    all += owned.all;
  });
  p.heartBonus.forEach((n, i) => {
    hearts[i] = (hearts[i] ?? 0) + n;
  });
  all += p.allHeartBonus ?? 0;
  for (const c of p.cheer) {
    const bh = cheerBladeHeartOf(p, c.card, c.uid);
    bh.hearts.forEach((n, i) => {
      if (n === 0) return;
      // Blade-heart color conversion (星空 凛): colored blade hearts become
      // the chosen color; ALL/score/draw icons are unaffected.
      const convert = p.bladeHeartColorConvert;
      const idx = convert && i >= 1 && i <= 6 ? convert : i;
      hearts[idx] = (hearts[idx] ?? 0) + n;
    });
    all += bh.all;
  }
  return { hearts: hearts.map((n) => Math.max(0, n)), all: Math.max(0, all) };
}

/** Success-live count, honoring 「2枚として扱う」 for ref-counting effects. */
function successCountOf(g: SoloGame, side: Side, ref?: string): number {
  const p = g.players[side];
  let count = 0;
  for (const slot of p.success) {
    if (!refMatches(slot.card, ref)) continue;
    count += 1;
    for (const effect of constantEffectsOf(slot.card)) {
      if (effect.kind === "successCountDouble" && ref && effect.ref === ref) count += 1;
    }
  }
  return count;
}

/**
 * P-006 (107): one success-live card's score — the printed score plus
 * constant-effect changes to that card's own score. Temporary score
 * modifiers from when it was live do not carry over, and the
 * reference-total bonus (successScoreRefBonus) is not part of a card.
 */
function successCardScoreOf(g: SoloGame, side: Side, slot: PlayCard): number {
  let score = slot.card.liveScore ?? 0;
  for (const effect of constantEffectsOf(slot.card)) {
    if (effect.kind === "successScoreSelf") {
      const source: ConstantSource = { side, uid: slot.uid, card: slot.card, zone: "success" };
      if (constantConditionOk(g, source, effect.condition)) score += effect.amount;
    }
  }
  return score;
}

/** Success-live score total, honoring constant score and reference bonus. */
function successScoreOf(g: SoloGame, side: Side, ref?: string): number {
  const p = g.players[side];
  let total = 0;
  for (const slot of p.success) {
    if (!refMatches(slot.card, ref)) continue;
    total += successCardScoreOf(g, side, slot);
  }
  if (p.success.length > 0 && constantDepth <= 4) {
    for (const source of constantSources(g)) {
      if (source.side !== side || source.zone !== "stage") continue;
      for (const effect of constantEffectsOf(source.card)) {
        if (effect.kind === "successScoreRefBonus" && constantConditionOk(g, source, effect.condition)) {
          total += effect.amount;
        }
      }
    }
  }
  return total;
}

/**
 * P-013: the ライブ中 set — face-up live cards in the live-card zone,
 * this card itself included. Member cards placed there never count
 * toward counts, group judgements, score or required-heart totals, and
 * face-down set cards are not ライブ中 yet.
 */
function liveCardsOf(p: SoloPlayer): LiveSlot[] {
  return p.liveZone.filter((slot) => slot.faceUp && slot.card.kind === "ライブ");
}

/**
 * P-013 (128/132): one ライブ中 card's current score — its printed
 * score, overwritten by スコアはNになる and adjusted by このカードの
 * スコア±N grants fixed to that card. Total-score bonuses and cheer
 * score icons are not part of a card's own score.
 */
function liveCardScoreOf(slot: LiveSlot): number {
  return (slot.scoreOverride ?? slot.card.liveScore ?? 0) + (slot.grantedScore ?? 0);
}

/**
 * P-013 (130/133): a card leaving the live-card zone drops out of the
 * success check and the total score. Its own required-heart delta was
 * mirrored into the player aggregate, so detach it there too; the
 * card's score grant / override live on the slot and leave with it.
 */
function detachLiveSlot(p: SoloPlayer, slot: LiveSlot) {
  if (!slot.requiredDelta) return;
  const delta = [...(p.requiredHeartDelta ?? [0, 0, 0, 0, 0, 0, 0])];
  slot.requiredDelta.forEach((n, i) => {
    if (i < 7) delta[i] = (delta[i] ?? 0) - n;
  });
  p.requiredHeartDelta = delta;
  slot.requiredDelta = undefined;
}

function liveScoreOf(g: SoloGame, side: Side): number {
  const p = g.players[side];
  let total = 0;
  for (const slot of liveCardsOf(p)) {
    total += liveCardScoreOf(slot);
  }
  total += p.cheer.reduce((sum, c) => sum + bladeHeartOf(c.card).score, 0);
  total += p.scoreBonus;
  // Granted score constants held by stage members (lost when they leave).
  for (const member of stageMembersOf(p)) total += member.grantedScore ?? 0;
  if (constantDepth <= 4) {
    const seenNonStacking = new Set<string>();
    for (const source of constantSources(g)) {
      if (source.side !== side) continue;
      for (const effect of constantEffectsOf(source.card)) {
        if (effect.kind !== "score") continue;
        if (effect.zone === "stage" && source.zone !== "stage") continue;
        if (
          effect.zone === "liveZoneOrSuccess" &&
          source.zone !== "liveZone" &&
          source.zone !== "success"
        ) {
          continue;
        }
        if (effect.nonStacking) {
          const key = `${source.card.baseNumber}:${effect.amount}`;
          if (seenNonStacking.has(key)) continue;
          seenNonStacking.add(key);
        }
        if (constantConditionOk(g, source, effect.condition)) total += effect.amount;
      }
    }
  }
  return Math.max(0, total);
}

/**
 * P-006 (110/111): one live card's required hearts — the printed
 * requirement, or the changed value when an effect has changed it.
 * For a ライブ中 card that is its own set/delta layer plus constant
 * required-heart effects applying to it; a success-zone card reads its
 * printed requirement plus those constants (temporary changes from
 * when it was live have expired). Aggregate player-level deltas that no
 * single card owns do not rewrite a card's own requirement.
 */
function liveCardRequiredHeartsOf(
  g: SoloGame,
  side: Side,
  slot: PlayCard | LiveSlot,
): number[] {
  const liveSlot = "faceUp" in slot ? slot : null;
  const required = [...(liveSlot?.requiredSet ?? slot.card.hearts)];
  (liveSlot?.requiredDelta ?? []).forEach((n, i) => {
    if (i < 7) required[i] = (required[i] ?? 0) + n;
  });
  if (constantDepth <= 4) {
    const seenNonStacking = new Set<string>();
    for (const source of constantSources(g)) {
      for (const effect of constantEffectsOf(source.card)) {
        if (effect.kind !== "requiredHeart") continue;
        const applies =
          (effect.side === "self" && source.side === side) ||
          (effect.side === "opp" && source.side !== side);
        if (!applies) continue;
        if (effect.zone === "success" && source.zone !== "success") continue;
        if (effect.zone === "stage" && source.zone !== "stage") continue;
        if (effect.filter && !matchesFilter(slot.card, effect.filter)) continue;
        if (effect.nonStacking) {
          const key = `${source.card.baseNumber}:${slot.uid}`;
          if (seenNonStacking.has(key)) continue;
          seenNonStacking.add(key);
        }
        if (!constantConditionOk(g, source, effect.condition)) continue;
        effect.hearts.forEach((n, i) => {
          if (i < 7) required[i] = (required[i] ?? 0) + n;
        });
      }
    }
  }
  return required.map((n) => Math.max(0, n));
}

/** Required hearts: set layer first, then deltas (official Q&A Q115/Q127). */
function requiredHeartsOf(g: SoloGame, side: Side): number[] {
  const p = g.players[side];
  // P-013: only ライブ中 live cards require hearts. Each card's own
  // set layer （必要ハートは〜になる) replaces that card's printed
  // requirement; a card that left the zone contributes nothing.
  const required = [0, 0, 0, 0, 0, 0, 0];
  const seenNonStacking = new Set<string>();
  for (const slot of liveCardsOf(p)) {
    const base = slot.requiredSet ?? slot.card.hearts;
    const slotRequired = [...base];
    if (constantDepth <= 4) {
      for (const source of constantSources(g)) {
        for (const effect of constantEffectsOf(source.card)) {
          if (effect.kind !== "requiredHeart") continue;
          const applies =
            (effect.side === "self" && source.side === side) ||
            (effect.side === "opp" && source.side !== side);
          if (!applies) continue;
          if (effect.zone === "success" && source.zone !== "success") continue;
          if (effect.zone === "stage" && source.zone !== "stage") continue;
          if (effect.filter && !matchesFilter(slot.card, effect.filter)) continue;
          if (effect.nonStacking) {
            const key = `${source.card.baseNumber}:${slot.uid}`;
            if (seenNonStacking.has(key)) continue;
            seenNonStacking.add(key);
          }
          if (!constantConditionOk(g, source, effect.condition)) continue;
          effect.hearts.forEach((n, i) => {
            if (i < 7) slotRequired[i] = (slotRequired[i] ?? 0) + n;
          });
        }
      }
    }
    slotRequired.forEach((n, i) => {
      required[i] = (required[i] ?? 0) + Math.max(0, n);
    });
  }
  (p.requiredHeartDelta ?? []).forEach((n, i) => {
    required[i] = Math.max(0, (required[i] ?? 0) + n);
  });
  return required;
}

/** Effective stage cost (printed + constant stage-cost + temporary delta). */
function memberCostOf(g: SoloGame, side: Side, member: StageMember, area: number): number {
  if (member.costSet !== undefined && member.costSet !== null) return Math.max(0, member.costSet);
  let cost = (member.card.cost ?? 0) + (member.costBonus ?? 0);
  if (constantDepth <= 4) {
    const source: ConstantSource = { side, uid: member.uid, card: member.card, zone: "stage", area };
    for (const effect of constantEffectsOf(member.card)) {
      if (effect.kind !== "stageCost") continue;
      if (!constantConditionOk(g, source, effect.condition)) continue;
      cost += effect.amount * constantFormulaCount(g, source, effect.countFormula);
    }
  }
  return Math.max(0, cost);
}

/**
 * 効果で変わった分のステータス（元のカードの値との差）。
 * ハート・ブレードは枚数の差、コストは合計の差。変化がなければ全て 0。
 */
function statDeltaOf(
  g: SoloGame,
  side: Side,
  member: StageMember,
  area: number,
): { hearts: number[]; all: number; blade: number; cost: number } {
  const now = memberHeartsBladeOf(g, side, member, area);
  const baseHearts = member.heartOverride ?? member.card.hearts;
  const hearts = [0, 1, 2, 3, 4, 5, 6].map(
    (i) => (now.hearts[i] ?? 0) - (baseHearts[i] ?? 0),
  );
  const cost = memberCostOf(g, side, member, area) - (member.card.cost ?? 0);
  return {
    hearts,
    all: now.all,
    blade: now.blade - (member.card.blade ?? 0),
    cost,
  };
}

/** Effective cost of a hand card before play-cost reductions. */
function handCostOf(g: SoloGame, side: Side, uid: number, card: Card): number {
  let cost = card.cost ?? 0;
  if (constantDepth <= 4) {
    const source: ConstantSource = { side, uid, card, zone: "stage" };
    for (const effect of constantEffectsOf(card)) {
      if (effect.kind !== "handCost") continue;
      if (!constantConditionOk(g, source, effect.condition)) continue;
      cost += effect.amount * constantFormulaCount(g, source, effect.countFormula);
    }
  }
  return Math.max(0, cost);
}

/**
 * P-010: a card's cost as referenced at resolution time, fluctuations
 * included. Which fluctuations apply follows the zone the card is
 * referenced in: a hand card reads its 手札にある cost constants
 * (264), a stage member its stage cost (260, snapshotted at baton
 * time), and a waiting-room / deck card has no applicable cost
 * constant — hand-only constants do not leak into the waiting room,
 * and granted stage information disappears on leaving (267).
 */
function cardCostAtReference(
  g: SoloGame,
  side: Side,
  playCard: PlayCard,
  zone: "hand" | "waiting" | "deck",
): number {
  if (zone === "hand") return handCostOf(g, side, playCard.uid, playCard.card);
  return playCard.card.cost ?? 0;
}

/** Cost to play a hand member, including play-cost reduction constants. */
function playCostOf(g: SoloGame, side: Side, uid: number, card: Card): number {
  let cost = handCostOf(g, side, uid, card);
  if (constantDepth <= 4) {
    const seenNonStacking = new Set<string>();
    for (const source of constantSources(g)) {
      if (source.side !== side) continue;
      for (const effect of constantEffectsOf(source.card)) {
        if (effect.kind !== "playCostReduction") continue;
        if (effect.zone === "success" && source.zone !== "success") continue;
        if (effect.zone === "stage" && source.zone !== "stage") continue;
        if (!matchesFilter(card, effect.filter)) continue;
        if (effect.nonStacking) {
          const key = source.card.baseNumber;
          if (seenNonStacking.has(key)) continue;
          seenNonStacking.add(key);
        }
        if (!constantConditionOk(g, source, effect.condition)) continue;
        cost -= effect.amount;
      }
    }
  }
  return Math.max(0, cost);
}

function hasConstantKind(card: Card, kind: ConstantEffect["kind"]): boolean {
  return constantEffectsOf(card).some((e) => e.kind === kind);
}

function cannotSuccessCard(card: Card): boolean {
  return hasConstantKind(card, "cannotSuccess");
}

function altSuccessRefOf(g: SoloGame, side: Side): string | null {
  for (const slot of g.players[side].liveZone) {
    for (const effect of constantEffectsOf(slot.card)) {
      if (effect.kind === "altSuccessFromWaiting") return effect.ref;
    }
  }
  return null;
}

interface LiveCheck {
  success: boolean;
  perLive: boolean[];
  owned: { hearts: number[]; all: number };
  required: number[];
}
/**
 * 必要ハート判定 (2.11.3 / 8.3.16): every colored requirement must be covered
 * (ALL hearts are wild for the six colors) and the total heart count must
 * cover the total requirement. Hearts are fungible across the set lives, so
 * the global check decides success; perLive is a sequential display aid.
 */
function checkLives(g: SoloGame, side: Side): LiveCheck {
  const p = g.players[side];
  const owned = ownedHeartsOf(g, side);
  const required = requiredHeartsOf(g, side);
  let colorDeficit = 0;
  for (let i = 1; i < 7; i += 1) {
    colorDeficit += Math.max(0, (required[i] ?? 0) - (owned.hearts[i] ?? 0));
  }
  const ownedTotal = owned.hearts.reduce((a, b) => a + b, 0) + owned.all;
  const requiredTotal = required.reduce((a, b) => a + b, 0);
  const cannotLive =
    Boolean(p.cannotLiveTurn) ||
    stageMembersOf(p).some(
      (m) =>
        hasConstantKind(m.card, "cannotLiveAlone") &&
        stageMembersOf(p).length <= 1,
    );
  const success =
    !cannotLive &&
    liveCardsOf(p).length > 0 &&
    colorDeficit <= owned.all &&
    ownedTotal >= requiredTotal;
  // Sequential allocation for display: exact colors first, ALL last.
  const remaining = [...owned.hearts];
  let remainingAll = owned.all;
  const perLive = p.liveZone.map((slot) => {
    if (!slot.faceUp || slot.card.kind !== "ライブ") return false;
    const need = slot.requiredSet ?? slot.card.hearts;
    let deficit = 0;
    for (let i = 1; i < 7; i += 1) {
      deficit += Math.max(0, (need[i] ?? 0) - (remaining[i] ?? 0));
    }
    const remainingTotal =
      remaining.reduce((a, b) => a + b, 0) + remainingAll;
    const needTotal = need.reduce((a, b) => a + b, 0);
    const ok = deficit <= remainingAll && remainingTotal >= needTotal;
    if (ok) {
      for (let i = 1; i < 7; i += 1) {
        const use = Math.min(remaining[i] ?? 0, need[i] ?? 0);
        remaining[i] = (remaining[i] ?? 0) - use;
      }
      remainingAll -= deficit;
      let colorlessLeft = need[0] ?? 0;
      const fromColorless = Math.min(remaining[0] ?? 0, colorlessLeft);
      remaining[0] = (remaining[0] ?? 0) - fromColorless;
      colorlessLeft -= fromColorless;
      for (let i = 1; i < 7 && colorlessLeft > 0; i += 1) {
        const use = Math.min(remaining[i] ?? 0, colorlessLeft);
        remaining[i] = (remaining[i] ?? 0) - use;
        colorlessLeft -= use;
      }
      if (colorlessLeft > 0) remainingAll -= colorlessLeft;
    }
    return ok;
  });
  return { success, perLive, owned, required };
}

/**
 * ライブ成功率（エールの確率計算）。
 * 山札の中身は分かっているので、「山札から n 枚（n=ブレード数）を無作為にめくったとき、
 * 必要ハートを満たせる確率」を数え上げで正確に出す。
 * 下限＝いまの盤面の数値だけ。上限＝未処理の【ライブ開始時】能力で
 * ハート／ブレードが最大まで増えた場合（効果の中身は楽観的に見積もる）。
 */
interface LiveOdds {
  low: number;
  high: number;
  /** エール済みなら確定（0 か 1）。 */
  decided: boolean;
  blades: number;
  deck: number;
  /** 自動で処理しきれない能力があり、数字に入っていない可能性がある。 */
  incomplete?: boolean;
}

function successChance(
  g: SoloGame,
  side: Side,
  extraHearts: number[],
  extraAll: number,
  extraBlades: number,
  /** エディターモード: 山札の上から順番が決まっているカードの枚数（必ず先にめくれる）。 */
  fixedTop = 0,
): number {
  const p = g.players[side];
  const owned = ownedHeartsOf(g, side);
  const required = requiredHeartsOf(g, side);
  const baseHearts = owned.hearts.map((n, i) => n + (extraHearts[i] ?? 0));
  let baseAll = owned.all + extraAll;
  const cheerAddOf = (c: PlayCard) => {
    const bh = cheerBladeHeartOf(p, c.card, c.uid);
    const convert = p.bladeHeartColorConvert;
    const add = [0, 0, 0, 0, 0, 0, 0];
    bh.hearts.forEach((v, i) => {
      if (!v) return;
      const idx = convert && i >= 1 && i <= 6 ? convert : i;
      add[idx] = (add[idx] ?? 0) + v;
    });
    return { add, all: bh.all };
  };
  const totalCheer = Math.min(p.deck.length, bladeTotalOf(g, side) + extraBlades);
  // 上に固定したカードは確実にめくれるので、先に手持ちのハートへ足しておく
  // （山札の下からエールするときは関係しない）。
  const fixed = cheerFromBottomOf(p) ? 0 : Math.min(Math.max(0, fixedTop), totalCheer);
  for (const c of p.deck.slice(0, fixed)) {
    const { add, all } = cheerAddOf(c);
    add.forEach((v, i) => {
      baseHearts[i] = (baseHearts[i] ?? 0) + v;
    });
    baseAll += all;
  }
  // エールは山札からめくるので、山札だけを母数にする（手札は自分で見えているため入れない）。
  const population = p.deck.slice(fixed);
  const n = totalCheer - fixed;
  const reqColors = [1, 2, 3, 4, 5, 6].map((i) => required[i] ?? 0);
  const reqTotal = required.reduce((a, b) => a + b, 0);
  const allCap = reqColors.reduce((a, b) => a + b, 0);
  const ok = (hs: number[], tot: number, all: number) => {
    let deficit = 0;
    for (let i = 0; i < 6; i += 1) deficit += Math.max(0, reqColors[i]! - hs[i]!);
    return deficit <= all && tot >= reqTotal;
  };
  // 状態: 色ごと（必要数で頭打ち）・合計（必要合計で頭打ち）・ALL（頭打ち）
  const cap = (hs: number[], tot: number, all: number): [number[], number, number] => [
    hs.map((v, i) => Math.min(v, reqColors[i]!)),
    Math.min(tot, reqTotal),
    Math.min(all, allCap),
  ];
  const baseTot = baseHearts.reduce((a, b) => a + b, 0) + baseAll;
  const [h0, t0, a0] = cap(baseHearts.slice(1, 7), baseTot, baseAll);
  if (n <= 0) return ok(h0, t0, a0) ? 1 : 0;
  const keyOf = (hs: number[], tot: number, all: number) => `${hs.join(",")}|${tot}|${all}`;
  type St = { hs: number[]; tot: number; all: number; ways: number };
  let layers: Array<Map<string, St>> = Array.from({ length: n + 1 }, () => new Map());
  layers[0]!.set(keyOf(h0, t0, a0), { hs: h0, tot: t0, all: a0, ways: 1 });
  for (const c of population) {
    const { add, all: addAll } = cheerAddOf(c);
    const bh = { all: addAll };
    const addTot = add.reduce((a, b) => a + b, 0) + bh.all;
    for (let j = n - 1; j >= 0; j -= 1) {
      for (const st of [...layers[j]!.values()]) {
        const hs2 = st.hs.map((v, i) => v + add[i + 1]!);
        const [h2, t2, a2] = cap(hs2, st.tot + addTot, st.all + bh.all);
        const k = keyOf(h2, t2, a2);
        const cur = layers[j + 1]!.get(k);
        if (cur) cur.ways += st.ways;
        else layers[j + 1]!.set(k, { hs: h2, tot: t2, all: a2, ways: st.ways });
      }
    }
  }
  let good = 0;
  for (const st of layers[n]!.values()) if (ok(st.hs, st.tot, st.all)) good += st.ways;
  let total = 1;
  const D = population.length;
  for (let i = 0; i < n; i += 1) total = (total * (D - i)) / (i + 1);
  return Math.max(0, Math.min(1, good / total));
}

/**
 * ゲームのコピーの上でライブ公開→【ライブ開始時】能力の処理を実際に行い、
 * 処理後の盤面で成功率を計算する。本物のゲームには影響しない。
 * accept=true: 任意コストは払い、選べる枚数は最大にする。false: 払わず最小にする。
 */
function simulateLiveStart(
  g: SoloGame,
  side: Side,
  accept: boolean,
): { chance: number; complete: boolean } | null {
  let sim: SoloGame;
  try {
    sim = structuredClone(g);
    // すでにライブを公開した後（ライブ開始時の処理中・処理後）は、公開をやり直さない。
    // やり直すと、処理済みの【ライブ開始時】能力をもう一度数えてしまう。
    // 残っている能力（待機中・解決中）だけを続きから処理する。
    const alreadyRevealed =
      g.phase === "performance" && g.actor === side && g.perfStep === "liveStart";
    if (!alreadyRevealed) {
      sim.phase = "performance";
      sim.actor = side;
      sim.perfStep = "reveal";
      sim.activeResolution = null;
      revealLives(sim, side);
    }
  } catch {
    return null;
  }
  let complete = true;
  try {
    for (let guard = 0; guard < 80; guard += 1) {
      if (sim.activeResolution) {
        const prompt = getCurrentPrompt(sim);
        if (!prompt) {
          advanceResolution(sim);
          continue;
        }
        const sel: ResolutionSelection = {};
        switch (prompt.kind) {
          case "optionalCost":
            sel.yes = accept && prompt.canPay;
            break;
          case "optional":
            sel.yes = accept;
            break;
          case "choice": {
            const i = prompt.options.findIndex((o) => o.supported);
            sel.optionIndex = Math.max(0, i);
            break;
          }
          case "selectCards": {
            const pick = prompt.candidates.filter((c) => c.selectable);
            const want = accept ? prompt.max : prompt.min;
            sel.uids = pick.slice(0, Math.min(want, pick.length)).map((c) => c.uid);
            break;
          }
          case "selectMembers": {
            const want = accept ? prompt.max : prompt.min;
            sel.uids = prompt.candidates.slice(0, Math.min(want, prompt.candidates.length)).map((c) => c.uid);
            break;
          }
          case "selectHeart":
            sel.color = prompt.colors[0];
            break;
          case "declare":
            sel.optionIndex = 0;
            break;
          case "selectArea":
            sel.area = prompt.areas[0];
            break;
          case "selectEnter":
            sel.uids = [];
            complete = false;
            break;
          case "choosePlayer":
            sel.side = side;
            break;
          case "selectCount":
            sel.count = accept ? prompt.max : 0;
            break;
          case "manual":
            complete = false;
            break;
          default:
            complete = false;
        }
        advanceResolution(sim, sel);
      } else {
        const next = pendingList(sim)[0];
        if (!next) break;
        startResolution(sim, next);
      }
    }
    if (sim.activeResolution || pendingList(sim).length > 0) complete = false;
  } catch {
    complete = false;
    sim.activeResolution = null;
    sim.pendingAbilities = [];
  }
  try {
    return { chance: successChance(sim, side, [], 0, 0), complete };
  } catch {
    return null;
  }
}

const liveOddsCache = new WeakMap<SoloGame, Map<string, LiveOdds | null>>();
function liveOddsOf(g0: SoloGame, side: Side): LiveOdds | null {
  // 同じ盤面での再計算を避ける（盤面が変わるとゲームの実体も作り直される）。
  const p = g0.players[side];
  const key = `${side}|${g0.log.length}|${p.deck.length}|${p.hand.length}|${p.liveZone.length}|${p.cheer.length}|${g0.perfStep}|${p.heartBonus.join()}|${p.cheerDelta ?? 0}`;
  let perGame = liveOddsCache.get(g0);
  if (!perGame) {
    perGame = new Map();
    liveOddsCache.set(g0, perGame);
  }
  if (perGame.has(key)) return perGame.get(key) ?? null;
  const value = computeLiveOdds(g0, side);
  perGame.set(key, value);
  return value;
}

function computeLiveOdds(g0: SoloGame, side: Side): LiveOdds | null {
  // 伏せてセットしたライブカードも、公開後は必要ハートになるので表向きとして計算する。
  const p0 = g0.players[side];
  if (p0.liveZone.length === 0) return null;
  const players = [...g0.players] as typeof g0.players;
  players[side] = { ...p0, liveZone: p0.liveZone.map((slot) => ({ ...slot, faceUp: true })) };
  const g: SoloGame = { ...g0, players };
  const p = g.players[side];
  if (p.perfResult === "success" || p.perfResult === "fail" || p.perfResult === "none") return null;
  const blades = bladeTotalOf(g, side);
  if (g.phase === "performance" && (g.perfStep === "cheer" || g.perfStep === "done")) {
    return { low: checkLives(g, side).success ? 1 : 0, high: checkLives(g, side).success ? 1 : 0, decided: true, blades, deck: p.deck.length };
  }
  const plain = successChance(g, side, [], 0, 0);
  // 【ライブ開始時】能力は、ゲームのコピーの上で実際の処理を走らせて確かめる。
  // 「任意は払わない／選べるものは最小」と「任意は払う／選べるものは最大」の2通り。
  const sims = [false, true].map((accept) => simulateLiveStart(g, side, accept));
  const values = [plain];
  let incomplete = false;
  for (const sim of sims) {
    if (!sim) {
      incomplete = true;
      continue;
    }
    if (!sim.complete) incomplete = true;
    values.push(sim.chance);
  }
  const low = Math.min(...values);
  const high = Math.max(...values);
  return { low, high, decided: false, blades, deck: p.deck.length, incomplete };
}

/**
 * Surplus hearts at performance determination (official Q&A Q142/Q354):
 * hearts beyond the required hearts, snapshotted so judgment-phase gains
 * do not change them. ALL hearts never become a specific-color surplus
 * (Q174); allocation preserves colored surplus where a choice exists.
 */
function computeSurplus(g: SoloGame, side: Side): { hearts: number[]; all: number; total: number } {
  const owned = ownedHeartsOf(g, side);
  const required = requiredHeartsOf(g, side);
  const hearts = [...owned.hearts];
  let all = owned.all;
  for (let i = 1; i < 7; i += 1) {
    const need = required[i] ?? 0;
    const use = Math.min(hearts[i] ?? 0, need);
    hearts[i] = (hearts[i] ?? 0) - use;
    all -= Math.max(0, need - use);
  }
  let colorless = required[0] ?? 0;
  const fromColorless = Math.min(hearts[0] ?? 0, colorless);
  hearts[0] = (hearts[0] ?? 0) - fromColorless;
  colorless -= fromColorless;
  const fromAll = Math.min(Math.max(0, all), colorless);
  all -= fromAll;
  colorless -= fromAll;
  for (let i = 1; i < 7 && colorless > 0; i += 1) {
    const use = Math.min(hearts[i] ?? 0, colorless);
    hearts[i] = (hearts[i] ?? 0) - use;
    colorless -= use;
  }
  const clamped = hearts.map((n) => Math.max(0, n));
  const clampedAll = Math.max(0, all);
  return {
    hearts: clamped,
    all: clampedAll,
    total: clamped.reduce((a, b) => a + b, 0) + clampedAll,
  };
}

function activeEnergyOf(p: SoloPlayer): number {
  return p.energy.filter((e) => !e.wait).length;
}

// ---------------------------------------------------------------------------
// 能力の自動解決エンジン
// 誘発した能力は待機リスト（pendingAbilities）に入り、チェックタイミング相当の
// 時点で順序を選んで解決する。自動能力は原則強制で、任意コストは払わない選択が
// できる。型に当てはまらない能力は手動補助へ案内して止まらない。
// ---------------------------------------------------------------------------

const parsedAbilityCache = new Map<string, ParsedAbility[]>();
function parsedAbilities(card: Card): ParsedAbility[] {
  const key = `${card.baseNumber}\n${card.text}`;
  const cached = parsedAbilityCache.get(key);
  if (cached) return cached;
  const parsed = parseCardAbilities(card);
  parsedAbilityCache.set(key, parsed);
  return parsed;
}

function pendingList(g: SoloGame): PendingAbility[] {
  if (!g.pendingAbilities) g.pendingAbilities = [];
  return g.pendingAbilities;
}

function hasPendingAbilities(g: SoloGame): boolean {
  return pendingList(g).length > 0 || Boolean(g.activeResolution);
}

function assertNoPendingAbilities(g: SoloGame) {
  if (g.activeResolution) {
    throw new Error("解決中の能力を先に処理してください");
  }
  if (pendingList(g).length > 0) {
    throw new Error("待機中の能力を先に解決してください");
  }
}

/** Side whose pending abilities resolve first (active player, then the other). */
function priorityPendingSide(g: SoloGame): Side | null {
  const pending = pendingList(g);
  if (pending.length === 0) return null;
  const active: Side = g.phase === "judgment" ? g.first : g.actor;
  if (pending.some((p) => p.side === active)) return active;
  return pending[0]?.side ?? null;
}

function abilityUsedCount(g: SoloGame, side: Side, sourceUid: number, abilityIndex: number): number {
  return g.players[side].usedAbilities?.[`${sourceUid}:${abilityIndex}`] ?? 0;
}

function positionMatches(
  ability: ParsedAbility,
  area: number | undefined,
): boolean {
  if (!ability.position) return true;
  if (area === undefined) return false;
  if (ability.position === "center") return area === 1;
  if (ability.position === "left") return area === 0;
  if (ability.position === "right") return area === 2;
  return area !== 1;
}

/** Conditions that reference the preceding action inside the same ability. */
function isLastActionCondition(condition: AbilityCondition): boolean {
  return (
    condition.type === "lastSet" ||
    condition.type === "lastMembers" ||
    condition.type === "previousActionDone" ||
    condition.type === "previousActionNotDone" ||
    condition.type === "discardedKind" ||
    condition.type === "discardedMatches" ||
    condition.type === "milledAny" ||
    condition.type === "milledAllKind" ||
    condition.type === "milledAllSameUnit" ||
    condition.type === "milledAllHeart" ||
    condition.type === "recoveredMatches" ||
    condition.type === "movedBottomCount"
  );
}

/**
 * 発動条件 (activation condition) of a 【ライブ開始時】 ability: a leading
 * conditional sentence that governs the whole ability — either it is the
 * only step, or every following sentence depends on its result. When it is
 * unmet the ability does not activate at all: it never enters the pending
 * list and auto effects conditioned on its activation do not occur.
 * 解決中の条件 (last-action conditions) are not activation conditions.
 */
function liveStartActivationCondition(ability: ParsedAbility): AbilityCondition | null {
  if (ability.optionalCost) return null;
  const first = ability.steps[0];
  if (!first || first.type !== "conditional") return null;
  if (isLastActionCondition(first.condition)) return null;
  const rest = ability.steps.slice(1);
  const governed = rest.every(
    (step) => step.type === "conditional" && isLastActionCondition(step.condition),
  );
  return governed ? first.condition : null;
}

function enqueueAbility(
  g: SoloGame,
  side: Side,
  sourceUid: number,
  sourceCard: Card,
  ability: ParsedAbility,
  trigger: AbilityTrigger,
  context: AbilityContext,
) {
  const area =
    context.sourceArea ??
    g.players[side].stage.findIndex((m) => m?.uid === sourceUid);
  if (!positionMatches(ability, area >= 0 ? area : undefined)) return;
  // P-017: a negated ability does not trigger at all.
  if (triggerNegatedFor(g, side, sourceUid, trigger)) {
    soloLog(
      g,
      `${sideLabel(g, side)}: 「${sourceCard.name}」の【${TRIGGER_LABELS[trigger]}】能力は無効化されているため発動しなかった`,
    );
    return;
  }
  if (
    ability.oncePerTurn !== undefined &&
    abilityUsedCount(g, side, sourceUid, ability.index) >= ability.oncePerTurn
  ) {
    return;
  }
  const cheerOnly = ability.raw.includes("エールによって公開されている場合のみ");
  if (cheerOnly && context.triggerZone !== "cheer") return;
  if (context.triggerZone === "cheer" && !cheerOnly) return;
  if (trigger === "liveStart") {
    const activationCondition = liveStartActivationCondition(ability);
    if (
      activationCondition &&
      !evaluateCondition(g, side, sourceUid, sourceCard, activationCondition, {
        ...context,
        lastActions: [],
        milled: [],
        discarded: [],
        revealedHand: [],
        recovered: [],
        movedToDeckBottom: [],
        movedToDeckTop: [],
        discardedCheer: [],
      })
    ) {
      soloLog(
        g,
        `${sideLabel(g, side)}: 「${sourceCard.name}」の【ライブ開始時】能力は条件を満たさないため発動しなかった`,
      );
      return;
    }
  }
  // P-002: a 【ライブ成功時】 ability whose every sentence is conditional
  // does not activate at all when no condition holds at trigger time — it
  // never enters the pending list and is not treated as activated. The
  // same holds for a 【自動】「自分がエールしたとき」 ability judged on
  // that one cheer batch: an unmet condition does not trigger and does
  // not consume 【ターン1回】, so a later cheer can still trigger it.
  if (
    (trigger === "liveStart" ||
      trigger === "liveSuccess" ||
      (trigger === "autoEvent" && context.cheerCards !== undefined)) &&
    !ability.optionalCost &&
    ability.costSteps.length === 0 &&
    ability.steps.length > 0 &&
    ability.steps.every(
      (step) => step.type === "conditional" && !isLastActionCondition(step.condition),
    )
  ) {
    const anyMet = ability.steps.some(
      (step) =>
        step.type === "conditional" &&
        evaluateCondition(g, side, sourceUid, sourceCard, step.condition, {
          ...context,
          lastActions: [],
          milled: [],
          discarded: [],
          revealedHand: [],
          recovered: [],
          movedToDeckBottom: [],
          movedToDeckTop: [],
          discardedCheer: [],
        }),
    );
    if (!anyMet) {
      soloLog(
        g,
        `${sideLabel(g, side)}: 「${sourceCard.name}」の【${TRIGGER_LABELS[trigger]}】能力は条件を満たさないため発動しなかった`,
      );
      return;
    }
  }
  g.abilitySeq = (g.abilitySeq ?? 0) + 1;
  pendingList(g).push({
    id: g.abilitySeq,
    side,
    sourceUid,
    sourceCard,
    abilityIndex: ability.index,
    trigger,
    context: { ...context, sourceArea: area >= 0 ? area : context.sourceArea },
  });
  soloLog(
    g,
    `${sideLabel(g, side)}: 「${sourceCard.name}」の【${TRIGGER_LABELS[trigger]}】能力が待機${
      ability.supported
        ? "（自動処理対応）"
        : ability.partial
          ? "（一部自動処理）"
          : "（手動補助で処理してください）"
    }`,
  );
}

function enqueueTriggeredAbilities(
  g: SoloGame,
  side: Side,
  sourceUid: number,
  sourceCard: Card,
  trigger: AbilityTrigger,
  context: AbilityContext = {},
) {
  for (const ability of parsedAbilities(sourceCard)) {
    if (ability.triggers.includes(trigger)) {
      enqueueAbility(g, side, sourceUid, sourceCard, ability, trigger, context);
    }
  }
}

/**
 * P-012: snapshot a stage member as a baton-touch source / entered
 * member, reading cost, group/unit refs and ability possession as they
 * are right now (baton time). Granted abilities held on the member
 * count as having an ability; ability removal is not considered.
 */
function batonSnapshotOf(
  g: SoloGame,
  side: Side,
  member: StageMember,
  area: number,
): BatonSourceSnapshot {
  return {
    uid: member.uid,
    card: member.card,
    cost: memberCostOf(g, side, member, area),
    refs: [
      ...groupRefsOf(member.card),
      ...unitRefsOf(member.card),
      ...treatAsRefsOf(member.card),
    ],
    hasAbility:
      parsedAbilities(member.card).length > 0 ||
      Boolean(member.grantedLiveSuccess) ||
      Boolean(member.grantedConstantGain) ||
      Boolean(member.grantedSurplusLoss) ||
      (member.grantedScore ?? 0) !== 0,
    bladeHeartNone:
      !member.card.bladeHeart || member.card.bladeHeart.trim() === "-",
  };
}

/** Snapshot for a card that has not been placed on the stage yet. */
function batonSnapshotOfCard(
  g: SoloGame,
  side: Side,
  playCard: PlayCard,
  area: number,
): BatonSourceSnapshot {
  return batonSnapshotOf(
    g,
    side,
    {
      uid: playCard.uid,
      card: playCard.card,
      wait: false,
      enteredTurn: g.turn,
      heartBonus: [0, 0, 0, 0, 0, 0, 0],
      bladeBonus: 0,
    },
    area,
  );
}

function enqueueStageLeave(
  g: SoloGame,
  side: Side,
  member: StageMember,
  area: number,
  batonWith: PlayCard | null,
) {
  enqueueTriggeredAbilities(g, side, member.uid, member.card, "autoLeave", {
    sourceArea: area,
    batonFrom: batonWith?.card ?? null,
    // P-012: the entered member, snapshotted at baton time, so
    // 「コストN以上のメンバーとバトンタッチしていた」 and
    // 「そのバトンタッチで登場したメンバー」 (122) read the real card.
    batonSources: batonWith
      ? [batonSnapshotOfCard(g, side, batonWith, area)]
      : undefined,
    batonEnteredUid: batonWith?.uid,
    triggerZone: "stage",
  });
}

// ---------------------------------------------------------------------------
// 【自動】能力の誘発検出
// イベント（エール/移動/登場/ウェイト/リフレッシュ等）が起きた時点で、
// 構造化された誘発条件に一致する能力を待機リストへ入れる。誘発条件を
// 満たさない場合は誘発せず、ターンN回も消費しない（公式Q&A）。
// ---------------------------------------------------------------------------

type AutoEvent =
  | { type: "cheer"; side: Side; cards?: PlayCard[] }
  | { type: "move"; side: Side; uid: number; fromArea: number; toArea: number; bySide?: Side; wasWaited?: boolean }
  | { type: "enter"; side: Side; uid: number; card: Card; area: number; baton: boolean; from?: string }
  | { type: "energyPlaced"; side: Side; bySide?: Side; byRef?: string }
  | { type: "refresh"; side: Side }
  | { type: "successPlaced"; side: Side; uid: number }
  | { type: "waitingToDeck"; side: Side }
  | { type: "handDiscarded"; side: Side }
  | { type: "memberWaited"; side: Side; uid: number; card: Card; bySide?: Side; byRef?: string }
  | { type: "cardToWaiting"; side: Side; uids: number[] }
  | { type: "energyUnder"; side: Side; from: "energyDeck" | "energyArea" }
  | { type: "liveZoneLiveToWaiting"; side: Side; uid: number; card: Card }
  | { type: "deckToWaiting"; side: Side; uid: number; card: Card }
  | { type: "recoveredToHand"; side: Side; uid: number; card: Card }
  | { type: "placedLiveZone"; side: Side; uid: number; card: Card }
  | { type: "abilityResolved"; side: Side; timing: "liveStart" | "liveSuccess"; memberUid: number; memberCard: Card; area: number }
  | { type: "cheerCardMoved"; side: Side }
  | { type: "energyReturned"; side: Side }
  | { type: "liveSuccess"; side: Side }
  | { type: "millByLiveSuccess"; side: Side }
  | { type: "batonLeave"; side: Side; uid: number; card: Card; enteredCard: Card }
  | { type: "stateCheck" };

interface AutoSource {
  side: Side;
  uid: number;
  card: Card;
  area?: number;
  zone: string;
}

function autoSources(g: SoloGame): AutoSource[] {
  const sources: AutoSource[] = [];
  for (const side of [0, 1] as Side[]) {
    const p = g.players[side];
    p.stage.forEach((member, area) => {
      if (member) sources.push({ side, uid: member.uid, card: member.card, area, zone: "stage" });
    });
    for (const slot of p.liveZone) {
      if (slot.faceUp) sources.push({ side, uid: slot.uid, card: slot.card, zone: "liveZone" });
    }
    for (const slot of p.success) {
      sources.push({ side, uid: slot.uid, card: slot.card, zone: "success" });
    }
    for (const card of p.waiting) {
      sources.push({ side, uid: card.uid, card: card.card, zone: "waiting" });
    }
    for (const card of p.hand) {
      sources.push({ side, uid: card.uid, card: card.card, zone: "hand" });
    }
  }
  return sources;
}

function autoEventMatches(
  g: SoloGame,
  source: AutoSource,
  spec: AutoEventSpec,
  event: AutoEvent,
): AbilityContext | null {
  const side = source.side;
  const ctx: AbilityContext = { sourceArea: source.area, triggerZone: source.zone };
  switch (spec.kind) {
    case "cheer": {
      if (event.type !== "cheer" || event.side !== side) return null;
      if (source.zone !== "stage" && source.zone !== "liveZone") return null;
      // それらのカード = this cheer batch only; additional cheer is separate.
      const cheerCtx: AbilityContext = {
        ...ctx,
        cheerCards: event.cards ?? g.players[side].lastCheerBatch ?? [],
      };
      if (
        spec.condition &&
        !evaluateCondition(g, side, source.uid, source.card, spec.condition, cheerCtx)
      ) {
        return null;
      }
      return cheerCtx;
    }
    case "moveSelf": {
      if (event.type !== "move" || event.side !== side || event.uid !== source.uid) return null;
      if (spec.mainPhaseOnly && !(g.phase === "normal" && g.actor === side)) return null;
      if (spec.waitedOnly && !event.wasWaited) return null;
      return ctx;
    }
    case "enterOrMoveSelf":
      if (event.type === "enter" && event.side === side && event.uid === source.uid) return ctx;
      if (event.type === "move" && event.side === side && event.uid === source.uid) return ctx;
      return null;
    case "centerMemberMoved":
      return event.type === "move" && event.side === side && event.fromArea === 1 ? ctx : null;
    case "refMovedToCenter": {
      if (event.type !== "move" || event.side !== side || event.toArea !== 1) return null;
      const member = stageMembersOf(g.players[side]).find((m) => m.uid === event.uid);
      return member && refMatches(member.card, spec.ref) ? ctx : null;
    }
    case "memberEntered": {
      if (event.type !== "enter" || event.side !== side) return null;
      if (spec.batonOnly && !event.baton) return null;
      if (spec.excludeSelf && event.uid === source.uid) return null;
      if (spec.ref && !refMatches(event.card, spec.ref)) return null;
      if (spec.costExact !== undefined && (event.card.cost ?? -1) !== spec.costExact) return null;
      return ctx;
    }
    case "enteredCount":
      // P-010 (262): the source must be on the stage when the Nth
      // debut happens — debuting as the Nth itself counts (it is
      // already placed), but arriving later (e.g. as the 4th) or
      // sitting in hand/waiting at the Nth debut does not trigger.
      return event.type === "enter" &&
        event.side === side &&
        source.zone === "stage" &&
        (g.players[side].enteredCountThisTurn ?? 0) === spec.count
        ? ctx
        : null;
    case "energyPlacedByEffect": {
      if (event.type !== "energyPlaced" || event.side !== side) return null;
      if (spec.ownEffectOnly && event.bySide !== side) return null;
      return ctx;
    }
    case "moveOrEnergyPlaced":
      if (event.type === "move" && event.side === side && event.uid === source.uid && event.bySide === side) return ctx;
      if (event.type === "energyPlaced" && event.side === side && event.bySide === side) return ctx;
      return null;
    case "refresh":
      return event.type === "refresh" && event.side === side && source.zone === "stage" ? ctx : null;
    case "successPlacedSelf":
      return event.type === "successPlaced" && event.side === side && event.uid === source.uid
        ? ctx
        : null;
    case "waitingToDeck":
      return event.type === "waitingToDeck" && event.side === side && source.zone === "stage"
        ? ctx
        : null;
    case "handDiscarded":
      return event.type === "handDiscarded" && event.side === side && source.zone === "stage"
        ? ctx
        : null;
    case "memberWaited": {
      if (event.type !== "memberWaited") return null;
      const waitedCtx: AbilityContext = { ...ctx, lastWaitedUid: event.uid };
      switch (spec.scope) {
        case "any":
          return source.zone === "stage" ? waitedCtx : null;
        case "oppByOwnEffect":
          if (event.side === side || event.bySide !== side) return null;
          if (spec.filter && !matchesFilter(event.card, spec.filter)) return null;
          return waitedCtx;
        case "oppByRefEffect":
          return event.side !== side && event.byRef === spec.ref ? waitedCtx : null;
        case "selfMainPhase":
          return event.uid === source.uid && g.phase === "normal" && g.actor === side
            ? waitedCtx
            : null;
        case "refLivePhase":
          return event.side === side &&
            g.phase === "performance" &&
            refMatches(event.card, spec.ref)
            ? waitedCtx
            : null;
        case "ref":
          return event.side === side && refMatches(event.card, spec.ref) ? waitedCtx : null;
        case "selfByOwn":
          return event.uid === source.uid && event.bySide === side ? waitedCtx : null;
      }
      return null;
    }
    case "cardToWaitingMainPhase":
      return event.type === "cardToWaiting" &&
        event.side === side &&
        g.phase === "normal" &&
        g.actor === side &&
        source.zone === "stage"
        ? { ...ctx, movedToWaitingUids: event.uids }
        : null;
    case "energyUnderMember":
      // 誘発文は「エネルギー置き場にあるエネルギーが…下に置かれたとき」。
      // エネルギーデッキから直接下に置いた場合は誘発しない。
      return event.type === "energyUnder" &&
        event.from === "energyArea" &&
        event.side === side &&
        source.zone === "stage"
        ? ctx
        : null;
    case "liveZoneLiveToWaiting":
      return event.type === "liveZoneLiveToWaiting" &&
        event.side === side &&
        source.zone === "stage" &&
        refMatches(event.card, spec.ref)
        ? { ...ctx, movedLiveUid: event.uid }
        : null;
    case "deckToWaitingSelf":
      return event.type === "deckToWaiting" && event.side === side && event.uid === source.uid
        ? { ...ctx, triggerZone: "waiting" }
        : null;
    case "recoveredToHandMainPhaseSelf":
      return event.type === "recoveredToHand" &&
        event.side === side &&
        event.uid === source.uid &&
        g.phase === "normal" &&
        g.actor === side
        ? { ...ctx, triggerZone: "hand" }
        : null;
    case "placedLiveZoneSelf":
      return event.type === "placedLiveZone" && event.side === side && event.uid === source.uid
        ? { ...ctx, triggerZone: "liveZone" }
        : null;
    case "abilityResolved": {
      if (event.type !== "abilityResolved" || event.side !== side) return null;
      if (event.timing !== spec.timing) return null;
      if (source.zone !== "liveZone") return null;
      if (spec.centerRef) {
        if (event.area !== 1 || !refMatches(event.memberCard, spec.centerRef)) return null;
      }
      return { ...ctx, resolvedMemberUid: event.memberUid };
    }
    case "cheerCardMoved":
      return event.type === "cheerCardMoved" && event.side === side && source.zone === "liveZone"
        ? ctx
        : null;
    case "noOtherRef": {
      if (event.type !== "stateCheck" || source.zone !== "stage") return null;
      const others = stageMembersOf(g.players[side]).filter(
        (m) => m.uid !== source.uid && refMatches(m.card, spec.ref),
      );
      const p = g.players[side];
      if (!p.noOtherRefArmed) p.noOtherRefArmed = {};
      if (others.length > 0) {
        p.noOtherRefArmed[source.uid] = false;
        return null;
      }
      if (p.noOtherRefArmed[source.uid]) return null;
      p.noOtherRefArmed[source.uid] = true;
      return ctx;
    }
    case "energyReturnedOrEnterSelf":
      if (event.type === "energyReturned" && event.side === side && source.zone === "stage") return ctx;
      if (event.type === "enter" && event.side === side && event.uid === source.uid) return ctx;
      return null;
    case "liveSuccessOrMoveSelf":
      if (event.type === "liveSuccess" && event.side === side && source.zone === "stage") return ctx;
      if (event.type === "move" && event.side === side && event.uid === source.uid) return ctx;
      return null;
    case "batonLeave":
      return event.type === "batonLeave" &&
        event.side === side &&
        event.uid === source.uid &&
        refMatches(event.enteredCard, spec.ref) &&
        (event.enteredCard.cost ?? -1) >= spec.costMin
        ? { ...ctx, batonFrom: event.enteredCard, triggerZone: "waiting" }
        : null;
    case "millByLiveSuccess":
      return event.type === "millByLiveSuccess" && event.side === side && source.zone === "liveZone"
        ? ctx
        : null;
  }
}

/** 山札から控え室へ置かれたカードの自動能力（デッキから控え室に置かれたとき）を誘発させる。 */
function milledToWaiting(g: SoloGame, side: Side, cards: PlayCard[]) {
  if (cards.length === 0) return;
  for (const c of cards) {
    fireAutoEvent(g, { type: "deckToWaiting", side, uid: c.uid, card: c.card });
  }
  fireAutoEvent(g, { type: "cardToWaiting", side, uids: cards.map((c) => c.uid) });
}

function fireAutoEvent(g: SoloGame, event: AutoEvent) {
  for (const source of autoSources(g)) {
    for (const ability of parsedAbilities(source.card)) {
      if (!ability.triggers.includes("autoEvent") || !ability.autoEvent) continue;
      const ctx = autoEventMatches(g, source, ability.autoEvent, event);
      if (ctx) {
        enqueueAbility(g, source.side, source.uid, source.card, ability, "autoEvent", ctx);
      }
    }
  }
}

/** Refresh: shuffle the waiting room into the deck (excluding held cards). */
function refreshDeck(g: SoloGame, side: Side, reason: string): boolean {
  const p = g.players[side];
  if (p.waiting.length === 0) return false;
  p.deck = [...p.deck, ...shuffle(p.waiting)];
  p.waiting = [];
  // P-005 (091): recorded regardless of reason, even before the card
  // referencing it is revealed.
  recordTurnEvent(g, { type: "deckRefreshed", side });
  soloLog(g, `${sideLabel(g, side)}: ${reason}リフレッシュ（控え室をシャッフルしてデッキへ）`);
  fireAutoEvent(g, { type: "refresh", side });
  return true;
}

/** Release under-energy and under-cards when a member leaves the stage. */
/**
 * P-012 general rule (user ruling): once a member leaves the stage its
 * state resets — every grant held because of that stage stay (hearts,
 * blade, cost, granted abilities, original-blade setting, cannot-wait,
 * skip-next-active) and the entry record (baton sources / entry zone)
 * disappear. Area movement and waiting do not reset anything. Every
 * stage-leave path funnels through releaseUnderCards, so the reset
 * lives here; the StageMember object itself is then discarded and the
 * card continues as a plain PlayCard.
 */
function resetStageMemberState(member: StageMember) {
  member.heartBonus = [0, 0, 0, 0, 0, 0, 0];
  member.bladeBonus = 0;
  member.heartOverride = null;
  member.batonEnteredTurn = null;
  member.enteredFrom = undefined;
  member.entry = undefined;
  member.costBonus = 0;
  member.costSet = null;
  member.grantedScore = 0;
  member.grantedSurplusLoss = false;
  member.grantedLiveSuccess = undefined;
  member.grantedConstantGain = undefined;
  member.grantedEnterAbilities = undefined;
  member.cannotWaitByOpp = false;
  member.originalBladeSet = undefined;
  member.skipNextActive = false;
  member.movedTurn = undefined;
  member.negatedTriggers = undefined;
}

function releaseUnderCards(p: SoloPlayer, member: StageMember) {
  releaseUnderEnergy(p, member);
  if (member.underCards && member.underCards.length > 0) {
    p.waiting.push(...member.underCards);
    member.underCards = [];
  }
  resetStageMemberState(member);
  if (p.noOtherRefArmed) delete p.noOtherRefArmed[member.uid];
}

/** Zone movement makes the card a new card: once-per-turn resets (Q59). */
function clearUsedAbilities(p: SoloPlayer, uid: number) {
  if (!p.usedAbilities) return;
  for (const key of Object.keys(p.usedAbilities)) {
    if (key.startsWith(`${uid}:`)) delete p.usedAbilities[key];
  }
}

/** Energy under a member returns to the energy deck when it leaves. */
function releaseUnderEnergy(p: SoloPlayer, member: StageMember) {
  if (member.underEnergy && member.underEnergy.length > 0) {
    p.energyDeck.push(...member.underEnergy);
    member.underEnergy = [];
  }
}

type EnergyUnderFrom = "energyDeck" | "energyArea";

function energyUnderFromLabel(from: EnergyUnderFrom): string {
  return from === "energyDeck" ? "エネルギーデッキ" : "エネルギー置き場";
}

/**
 * Move up to `count` energy cards under a member, from the zone the card
 * text names. Energy-area cards move waited-first (the choice never hurts,
 * so no extra prompt). Returns how many actually moved.
 */
function moveEnergyUnder(
  p: SoloPlayer,
  member: StageMember,
  count: number,
  from: EnergyUnderFrom,
): number {
  if (!member.underEnergy) member.underEnergy = [];
  let moved = 0;
  if (from === "energyDeck") {
    for (let i = 0; i < count; i += 1) {
      const top = p.energyDeck.shift();
      if (!top) break;
      member.underEnergy.push(top);
      moved += 1;
    }
    return moved;
  }
  const ordered = [...p.energy].sort((a, b) => Number(b.wait) - Number(a.wait));
  for (const slot of ordered) {
    if (moved >= count) break;
    const idx = p.energy.findIndex((e) => e.uid === slot.uid);
    if (idx >= 0) {
      p.energy.splice(idx, 1);
      member.underEnergy.push({ uid: slot.uid, card: slot.card });
      moved += 1;
    }
  }
  return moved;
}

/**
 * Put a member onto the stage from a non-stage zone, enqueueing the replaced
 * member's leave abilities and the entering member's 登場 abilities. Entering
 * from the waiting room also triggers 【自動】「自分の控え室からメンバーが
 * 登場したとき」 abilities of that side's stage members.
 */
function enterMemberToStage(
  g: SoloGame,
  side: Side,
  taken: PlayCard,
  area: number,
  baton: boolean,
  options?: {
    waited?: boolean;
    from?: string;
    batonFromList?: Card[];
    batonFromCosts?: number[];
    /** P-012: sources already snapshotted by the caller (2-person baton). */
    batonSources?: BatonSourceSnapshot[];
  },
): StageMember {
  const p = g.players[side];
  const existing = p.stage[area] ?? null;
  // P-010 (260) / P-012: snapshot the replaced member at baton time,
  // before it leaves the stage and its state resets.
  const existingSnapshot =
    baton && existing ? batonSnapshotOf(g, side, existing, area) : undefined;
  const existingCost = existingSnapshot?.cost;
  if (existing) {
    releaseUnderCards(p, existing);
    clearUsedAbilities(p, existing.uid);
    p.waiting.push({ uid: existing.uid, card: existing.card });
  }
  clearUsedAbilities(p, taken.uid);
  // Front-area constant: low-heart members enter waited (絢瀬絵里).
  let waited = Boolean(options?.waited);
  const front = g.players[otherSide(side)].stage[2 - area];
  if (front && !waited) {
    for (const effect of constantEffectsOf(front.card)) {
      if (
        effect.kind === "frontWaitedEnter" &&
        taken.card.hearts.reduce((a, b) => a + b, 0) <= effect.heartTotalMax
      ) {
        waited = true;
      }
    }
  }
  const member: StageMember = {
    uid: taken.uid,
    card: taken.card,
    wait: waited,
    enteredTurn: g.turn,
    heartBonus: [0, 0, 0, 0, 0, 0, 0],
    bladeBonus: 0,
    batonEnteredTurn: baton && existing ? g.turn : null,
    enteredFrom: options?.from,
    underEnergy: [],
    underCards: [],
  };
  p.stage[area] = member;
  // P-012: the entry record of this stage stay. Sources come from the
  // caller for a 2-person baton (both snapshotted before either left),
  // otherwise from the replaced member of this area.
  const batonSources =
    options?.batonSources ??
    (existingSnapshot ? [existingSnapshot] : []);
  member.entry = {
    turn: g.turn,
    area,
    from: options?.from,
    selfCost: memberCostOf(g, side, member, area),
    sources: baton ? batonSources : [],
  };
  p.enteredCountThisTurn = (p.enteredCountThisTurn ?? 0) + 1;
  if (!p.enteredRefsThisTurn) p.enteredRefsThisTurn = [];
  p.enteredRefsThisTurn.push(taken.card.groupName);
  if (taken.card.unitName) p.enteredRefsThisTurn.push(taken.card.unitName);
  p.enteredRefsThisTurn.push(...treatAsRefsOf(taken.card));
  const batonList =
    options?.batonFromList ??
    (baton ? batonSources.map((source) => source.card) : []);
  const batonCosts =
    options?.batonFromCosts ??
    (baton
      ? batonSources.map((source) => source.cost)
      : existingCost !== undefined
        ? [existingCost]
        : []);
  if (existing) {
    enqueueStageLeave(g, side, existing, area, baton ? taken : null);
    if (baton) {
      fireAutoEvent(g, {
        type: "batonLeave",
        side,
        uid: existing.uid,
        card: existing.card,
        enteredCard: taken.card,
      });
    }
  }
  enqueueTriggeredAbilities(g, side, taken.uid, taken.card, "enter", {
    enteredArea: area,
    sourceArea: area,
    batonFrom: baton && existing ? existing.card : null,
    batonFromList: batonList,
    batonFromCosts: batonCosts,
    batonSources: baton ? batonSources : [],
    enteredFrom: options?.from,
    triggerZone: "stage",
  });
  if (options?.from === "waiting") {
    p.stage.forEach((m, mArea) => {
      if (m) {
        enqueueTriggeredAbilities(g, side, m.uid, m.card, "autoEnterFromWaiting", {
          sourceArea: mArea,
          enteredFrom: "waiting",
          triggerZone: "stage",
        });
      }
    });
  }
  fireAutoEvent(g, {
    type: "enter",
    side,
    uid: taken.uid,
    card: taken.card,
    area,
    baton: Boolean(baton && existing),
    from: options?.from,
  });
  fireAutoEvent(g, { type: "stateCheck" });
  return member;
}

function stageMembersOf(p: SoloPlayer): StageMember[] {
  return p.stage.filter((m): m is StageMember => m !== null);
}

function hasIcon(card: Card, icon: "score" | "draw" | "allBlade"): boolean {
  if (icon === "score") return card.kind === "ライブ" && card.costText === "スコア";
  if (icon === "draw") return card.kind === "ライブ" && card.costText === "ドロー";
  return /^ALL/.test((card.bladeHeart ?? "").trim());
}

function refMatches(card: Card, ref?: string): boolean {
  if (!ref) return true;
  return cardMatchesRef(card, ref);
}

/** Record one executed action's result for P-001 follow-up conditions. */
function recordAction(
  resolution: ActiveResolution,
  result: Omit<ActionResult, "side" | "sourceUid"> & { side?: Side },
) {
  resolution.context.lastActions.push({
    ...result,
    side: result.side ?? resolution.side,
    sourceUid: resolution.sourceUid,
  });
  resolution.context.previousActionDone = result.done;
}

/** Latest recorded action matching a predicate, within this ability only. */
function latestAction(
  context: Partial<ResolutionContext>,
  match: (action: ActionResult) => boolean,
): ActionResult | undefined {
  const actions = context.lastActions ?? [];
  for (let i = actions.length - 1; i >= 0; i -= 1) {
    const action = actions[i];
    if (action && match(action)) return action;
  }
  return undefined;
}

/**
 * The card set a lastSet condition refers to. Falls back to the legacy
 * context arrays when no action was recorded (e.g. manual-assist paths).
 */
function lastSetOf(
  context: Partial<ResolutionContext>,
  source: "lastCards" | "toWaiting" | "movedBottom" | "revealed" | "cheer",
): { cards: PlayCard[]; requested?: number } {
  const action = latestAction(context, (a) => {
    if (!a.cards) return false;
    switch (source) {
      case "lastCards":
        return true;
      case "toWaiting":
        return a.to === "waiting";
      case "movedBottom":
        return a.to === "deckBottom";
      case "revealed":
        return a.kind === "reveal";
      case "cheer":
        return a.kind === "cheer";
    }
  });
  if (action?.cards) return { cards: action.cards, requested: action.requested };
  switch (source) {
    case "toWaiting":
      return { cards: [...(context.discarded ?? []), ...(context.milled ?? [])] };
    case "movedBottom":
      return { cards: context.movedToDeckBottom ?? [] };
    case "revealed":
      return { cards: context.revealedHand ?? [] };
    case "cheer":
      return { cards: context.cheerCards ?? [] };
    case "lastCards":
      return { cards: context.milled ?? [] };
  }
}

/**
 * P-002: the cheer-revealed set a condition reads.
 * 「エールにより公開されたカード」 is ultimately the cards revealed by
 * cheer and still left in the resolution area at judgement time: the
 * player's current `cheer` zone. Additional-cheer cards left there are
 * included; re-cheer discards and cards moved out by effects are not,
 * because they have left the zone. A 【自動】「自分がエールしたとき」
 * ability instead reads only the batch of that one cheer
 * (context.cheerCards), so a later additional cheer is judged separately.
 */
function cheerSetOf(
  g: SoloGame,
  side: Side,
  context: Partial<ResolutionContext>,
  targetSide: "self" | "opp" = "self",
): PlayCard[] {
  if (targetSide === "self" && context.cheerCards !== undefined) {
    return context.cheerCards;
  }
  return g.players[targetSide === "self" ? side : otherSide(side)].cheer;
}

/**
 * P-003 common part: stage composition is judged from the stage as it is
 * when the ability resolves. Whether the source member counts follows the
 * wording （このメンバー以外 excludes it); active/waited state matters
 * only when the text specifies a state. A member with several
 * groups/units/names can be referenced by any of them, but one card is
 * designated as only one value, so 「それぞれ異なる」 is an assignment
 * (distinctValueCount), never one card counting as two people. A member
 * without the property is not referenced at all.
 */
function stageValueSets(
  members: StageMember[],
  by: "group" | "unit" | "name",
  names?: string[],
): string[][] {
  return members.map((m) => {
    if (by === "group") return groupRefsOf(m.card);
    if (by === "unit") return unitRefsOf(m.card);
    if (names && names.length > 0) {
      return names.filter((name) => matchesName(m.card.name, name));
    }
    return constituentNames(m.card.name);
  });
}

/**
 * P-003 (062): heart colors every ref member on stage currently has.
 * Effect-gained hearts count; ALL hearts are ALL, not a color, so they
 * can never be the common color. Colorless （無） is a heart color here —
 * only ALL was excluded.
 */
function commonHeartColors(g: SoloGame, side: Side, ref: string): number[] {
  const p = g.players[side];
  const members = stageMembersOf(p).filter((m) => refMatches(m.card, ref));
  if (members.length === 0) return [];
  let common: number[] | null = null;
  for (const member of members) {
    const owned = memberHeartsBladeOf(g, side, member, p.stage.indexOf(member));
    const colors = owned.hearts
      .map((n, i) => (n > 0 ? i : -1))
      .filter((i) => i >= 0);
    common =
      common === null ? colors : common.filter((i) => colors.includes(i));
  }
  return common ?? [];
}

/**
 * P-003 (069): whether a stage member currently has an ability of the
 * given trigger. An ability whose condition was unmet and therefore did
 * not activate is still held — it simply did not trigger. Only
 * invalidation/removal would take it away; Butterfly Wing's own constant
 * stops activation, not possession, so it does not erase abilities here.
 * Granted abilities and abilities gained from cards under the member
 * count as currently held.
 */
function memberHasAbility(
  g: SoloGame,
  side: Side,
  member: StageMember,
  trigger: AbilityTrigger,
): boolean {
  if (parsedAbilities(member.card).some((a) => a.triggers.includes(trigger))) {
    return true;
  }
  if (trigger === "liveSuccess" && member.grantedLiveSuccess) return true;
  for (const effect of constantEffectsOf(member.card)) {
    if (effect.kind === "grantLiveSuccess" && trigger === "liveSuccess") {
      if (
        !effect.condition ||
        evaluateCondition(g, side, member.uid, member.card, effect.condition, {})
      ) {
        return true;
      }
    }
    if (effect.kind === "underGrant" && (trigger === "liveStart" || trigger === "liveSuccess") && effect.timings.includes(trigger)) {
      for (const under of member.underCards ?? []) {
        if (!matchesFilter(under.card, effect.filter)) continue;
        if (parsedAbilities(under.card).some((a) => a.triggers.includes(trigger))) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * P-017: whether the ability source (a stage member or a live-zone
 * card of `side`, found by uid) currently has this trigger negated.
 * Negation is tied to the member / card and lasts until live end; it
 * blocks both entering the pending list and resolving from it.
 */
function triggerNegatedFor(
  g: SoloGame,
  side: Side,
  sourceUid: number,
  trigger: AbilityTrigger,
): boolean {
  if (trigger !== "liveStart" && trigger !== "liveSuccess") return false;
  const p = g.players[side];
  const member = stageMembersOf(p).find((m) => m.uid === sourceUid);
  if (member?.negatedTriggers?.includes(trigger)) return true;
  const slot = p.liveZone.find((s) => s.uid === sourceUid);
  if (slot?.negatedTriggers?.includes(trigger)) return true;
  return false;
}

/** P-017: this turn, members do not become active by effects. */
function effectActivateBlocked(g: SoloGame): boolean {
  return g.noEffectActivateTurn === g.turn;
}

/**
 * P-017: members that can actually be negated for this trigger right
 * now — they hold an ability of the trigger and it is not negated yet
 * (user ruling: a member that cannot satisfy the negation cannot be
 * chosen as its target).
 */
function negatableMemberCandidates(
  g: SoloGame,
  resolution: ActiveResolution,
  step: Extract<EffectStep, { type: "negateMemberAbilities" }>,
): ReturnType<typeof memberCandidates> {
  const targetSide = step.side === "opp" ? otherSide(resolution.side) : resolution.side;
  return memberCandidates(
    g,
    targetSide,
    step.filter,
    resolution.sourceUid,
  ).filter((candidate) => {
    const member = g.players[targetSide].stage[candidate.area];
    return (
      member !== null &&
      member !== undefined &&
      !member.negatedTriggers?.includes(step.trigger) &&
      memberHasAbility(g, targetSide, member, step.trigger)
    );
  });
}

/**
 * P-004 common part: a stage member's heart / blade / cost are read as
 * current values at reference time (effect gains and losses included)
 * unless the text says 元々持つ, which reads the printed stats. ALL
 * hearts are ALL hearts: one heart in a total, never another color in a
 * color total or all-colors check. A waited member still has its blade
 * count (it just cannot cheer), so blade references ignore state unless
 * the text specifies one.
 */
function currentHeartTotalOf(
  g: SoloGame,
  side: Side,
  member: StageMember,
  area: number,
): number {
  const owned = memberHeartsBladeOf(g, side, member, area);
  return owned.hearts.reduce((a, b) => a + b, 0) + owned.all;
}

function stageHeartTotalOf(g: SoloGame, side: Side, ref?: string): number {
  const p = g.players[side];
  return stageMembersOf(p)
    .filter((m) => refMatches(m.card, ref))
    .reduce((sum, m) => sum + currentHeartTotalOf(g, side, m, p.stage.indexOf(m)), 0);
}

/**
 * P-012: the baton sources a condition reads. The trigger context wins
 * (enter: the members baton-touched from; autoLeave: the entered
 * member); otherwise the source member's entry record, which survives
 * area movement / waiting and disappears when it leaves the stage.
 * Legacy contexts without snapshots fall back to the recorded cards
 * and costs.
 */
function batonSourcesOf(
  g: SoloGame,
  side: Side,
  sourceUid: number,
  context: Partial<ResolutionContext>,
): BatonSourceSnapshot[] {
  // P-018: a borrowed activation is not a debut, so it has no baton
  // sources — the borrowing member's own entry record is not read
  // (user ruling: debut-method conditions are never satisfied).
  if (context.borrowedActivation) return [];
  if (context.batonSources) return context.batonSources;
  const legacy =
    context.batonFromList ?? (context.batonFrom ? [context.batonFrom] : []);
  if (legacy.length > 0) {
    return legacy.map((card, i) => ({
      uid: -1 - i,
      card,
      cost: context.batonFromCosts?.[i] ?? card.cost ?? -1,
      refs: [...groupRefsOf(card), ...unitRefsOf(card), ...treatAsRefsOf(card)],
      hasAbility: parsedAbilities(card).length > 0,
      bladeHeartNone: !card.bladeHeart || card.bladeHeart.trim() === "-",
    }));
  }
  const self = stageMembersOf(g.players[side]).find((m) => m.uid === sourceUid);
  return self?.entry?.sources ?? [];
}

function evaluateCondition(
  g: SoloGame,
  side: Side,
  sourceUid: number,
  sourceCard: Card,
  condition: AbilityCondition,
  context: Partial<ResolutionContext>,
): boolean {
  const p = g.players[side];
  const opp = g.players[otherSide(side)];
  const stage = stageMembersOf(p);
  switch (condition.type) {
    case "all":
      return condition.conditions.every((c) =>
        evaluateCondition(g, side, sourceUid, sourceCard, c, context),
      );
    case "any":
      return condition.conditions.some((c) =>
        evaluateCondition(g, side, sourceUid, sourceCard, c, context),
      );
    case "stageOther": {
      const count = stage.filter(
        (m) => m.uid !== sourceUid && refMatches(m.card, condition.ref),
      ).length;
      if (count < condition.min) return false;
      if (condition.max !== undefined && count > condition.max) return false;
      return true;
    }
    case "stageRefCount": {
      const matching = stage.filter((m) => refMatches(m.card, condition.ref));
      const count = condition.distinctNames
        ? distinctNameCount(matching.map((m) => m.card))
        : matching.length;
      if (condition.min !== undefined && count < condition.min) return false;
      if (condition.max !== undefined && count > condition.max) return false;
      if (condition.exact !== undefined && count !== condition.exact) return false;
      return true;
    }
    case "stageOnlyRefs":
      // のみ: zero members never satisfies it, and every property of a
      // multi-character card is referenced, so a member also carrying a
      // school/unit outside the designation makes it fail (cardOnlyRefs).
      return (
        stage.length > 0 &&
        stage.every((m) => cardOnlyRefs(m.card, condition.refs))
      );
    case "stageCount": {
      const count = stageMembersOf(condition.side === "self" ? p : opp).length;
      if (condition.min !== undefined && count < condition.min) return false;
      if (condition.max !== undefined && count > condition.max) return false;
      if (condition.exact !== undefined && count !== condition.exact) return false;
      return true;
    }
    case "stageDistinctValues": {
      const members = condition.ref
        ? stage.filter((m) => refMatches(m.card, condition.ref))
        : stage;
      return (
        distinctValueCount(
          stageValueSets(members, condition.by, condition.names),
        ) >= condition.min
      );
    }
    case "stageAllDistinctValues": {
      // それらのメンバーの〜がそれぞれ異なる: every stage member must be
      // assignable a distinct value; a member without the property (or an
      // empty stage) fails.
      if (stage.length === 0) return false;
      if (condition.min !== undefined && stage.length < condition.min) return false;
      return (
        distinctValueCount(stageValueSets(stage, condition.by)) === stage.length
      );
    }
    case "stageSameValue": {
      const members = condition.ref
        ? stage.filter((m) => refMatches(m.card, condition.ref))
        : stage;
      const sets = stageValueSets(members, condition.by);
      const values = new Set(sets.flat());
      for (const value of values) {
        const holders = members.filter((_, i) => sets[i]?.includes(value));
        if (holders.length < condition.count) continue;
        if (!condition.distinctNames) return true;
        // それらの名前がそれぞれ異なる: some same-unit group of `count`
        // members must be assignable distinct names.
        const combos: StageMember[][] = [];
        const pick = (start: number, acc: StageMember[]) => {
          if (acc.length === condition.count) {
            combos.push([...acc]);
            return;
          }
          for (let i = start; i < holders.length; i += 1) {
            const holder = holders[i];
            if (!holder) continue;
            acc.push(holder);
            pick(i + 1, acc);
            acc.pop();
          }
        };
        pick(0, []);
        if (
          combos.some(
            (combo) =>
              distinctValueCount(stageValueSets(combo, "name")) >= condition.count,
          )
        ) {
          return true;
        }
      }
      return false;
    }
    case "stageAllState":
      // すべてのメンバーが〜状態: zero members never satisfies it.
      return (
        stage.length > 0 &&
        stage.every((m) =>
          condition.state === "active" ? !m.wait : m.wait,
        )
      );
    case "stageCommonHeart": {
      const members = stage.filter((m) => refMatches(m.card, condition.ref));
      return (
        members.length >= condition.min &&
        commonHeartColors(g, side, condition.ref).length > 0
      );
    }
    case "stageHasAbility":
      return stage.some((m) => memberHasAbility(g, side, m, condition.trigger));
    case "stageHeartTotalCompare": {
      // An empty stage totals 0; equal totals never satisfy より多い/少ない.
      const mine = stageHeartTotalOf(g, side);
      const theirs = stageHeartTotalOf(g, otherSide(side));
      if (condition.relation === "more") return mine > theirs;
      if (condition.relation === "less") return mine < theirs;
      return mine === theirs;
    }
    case "stageBladeMember": {
      // Current blade, waited members included; the source member itself
      // counts unless the text says このメンバー以外.
      const pool =
        condition.area === "center"
          ? [p.stage[1]].filter((m): m is StageMember => Boolean(m))
          : stage;
      const exists = pool.some(
        (m) =>
          refMatches(m.card, condition.ref) &&
          memberBladeOf(g, side, m, p.stage.indexOf(m)) >= condition.min,
      );
      return condition.negate ? !exists : exists;
    }
    case "selfBladeMin": {
      const self = stage.find((m) => m.uid === sourceUid);
      if (!self) return false;
      return memberBladeOf(g, side, self, p.stage.indexOf(self)) >= condition.min;
    }
    case "stageHeartAboveOriginal": {
      const count = stage.filter((m) => {
        if (!refMatches(m.card, condition.ref)) return false;
        const printed = m.card.hearts.reduce((a, b) => a + b, 0);
        return currentHeartTotalOf(g, side, m, p.stage.indexOf(m)) > printed;
      }).length;
      return count >= condition.min;
    }
    case "stageHeartColorsAll": {
      // ALL hearts are not a color and cannot cover a listed color.
      const colors = new Set<number>();
      for (const member of stage) {
        if (!refMatches(member.card, condition.ref)) continue;
        const owned = memberHeartsBladeOf(g, side, member, p.stage.indexOf(member));
        owned.hearts.forEach((n, i) => {
          if (n > 0) colors.add(i);
        });
      }
      return condition.colors.every((color) => colors.has(color));
    }
    case "resolvedMemberNoAllHeart": {
      const member = stage.find((m) => m.uid === context.resolvedMemberUid);
      if (!member) return false;
      const owned = memberHeartsBladeOf(g, side, member, p.stage.indexOf(member));
      return owned.all === 0;
    }
    case "deckCount":
      if (condition.min !== undefined && p.deck.length < condition.min) return false;
      if (condition.max !== undefined && p.deck.length > condition.max) return false;
      return true;
    case "handTotalBoth":
      return p.hand.length + opp.hand.length >= condition.min;
    case "waitingNameIncludes":
      return p.waiting.some(
        (c) =>
          matchesName(c.card.name, condition.name) &&
          (!condition.kind || c.card.kind === condition.kind),
      );
    case "energyDiff": {
      const diff =
        condition.more === "opp"
          ? opp.energy.length - p.energy.length
          : p.energy.length - opp.energy.length;
      if (diff < condition.min) return false;
      if (condition.max !== undefined && diff > condition.max) return false;
      return true;
    }
    case "handDiff": {
      const diff =
        condition.more === "opp"
          ? opp.hand.length - p.hand.length
          : p.hand.length - opp.hand.length;
      if (diff < condition.min) return false;
      if (condition.max !== undefined && diff > condition.max) return false;
      return true;
    }
    case "energyCount": {
      if (condition.compare === "oppLess") return p.energy.length < opp.energy.length;
      if (condition.compare === "oppMore") return p.energy.length > opp.energy.length;
      if (condition.min !== undefined && p.energy.length < condition.min) return false;
      if (condition.max !== undefined && p.energy.length > condition.max) return false;
      if (condition.exact !== undefined && p.energy.length !== condition.exact) return false;
      return true;
    }
    case "successCount": {
      const count = successCountOf(g, side, condition.ref);
      if (condition.min !== undefined && count < condition.min) return false;
      if (condition.max !== undefined && count > condition.max) return false;
      if (condition.exact !== undefined && count !== condition.exact) return false;
      return true;
    }
    case "successScore":
      return successScoreOf(g, side) >= condition.min;
    case "liveZoneRef":
      // P-013 (126/129): live cards only; a member card in the zone
      // never satisfies the group judgement.
      return (
        liveCardsOf(p).filter(
          (s) =>
            refMatches(s.card, condition.ref) &&
            (!condition.excludeName ||
              !matchesName(s.card.name, condition.excludeName)),
        ).length >= (condition.min ?? 1)
      );
    case "liveZoneCount": {
      // P-013 (127/130/133): ライブ中 live cards only. The plain
      // zone-emptiness wording counts every card in the zone.
      const count = condition.zoneCards ? p.liveZone.length : liveCardsOf(p).length;
      if (condition.min !== undefined && count < condition.min) return false;
      if (condition.max !== undefined && count > condition.max) return false;
      return true;
    }
    case "liveZoneScoreExists":
      // P-013 (128): current score, effect changes included.
      return liveCardsOf(p).some((s) => liveCardScoreOf(s) <= condition.max);
    case "liveZoneScoreAboveOriginal":
      // P-013 (132): current score strictly above the printed score.
      return liveCardsOf(p).some(
        (s) => liveCardScoreOf(s) > (s.card.liveScore ?? 0),
      );
    case "handCount": {
      const hand = condition.side === "opp" ? opp.hand : p.hand;
      if (condition.min !== undefined && hand.length < condition.min) return false;
      if (condition.max !== undefined && hand.length > condition.max) return false;
      return true;
    }
    case "handNoKind":
      return !p.hand.some((c) => c.card.kind === condition.kind);
    case "waitingCount": {
      // P-014 (175): 控え室にライブカードがN枚以上ある counts only
      // that kind; the plain wording counts every waiting card.
      const count = condition.kind
        ? p.waiting.filter((c) => c.card.kind === condition.kind).length
        : p.waiting.length;
      if (condition.min !== undefined && count < condition.min) return false;
      if (condition.max !== undefined && count > condition.max) return false;
      return true;
    }
    case "ownCardScore": {
      // P-014: このカードのスコアがN — current score of the source
      // live card. Live-success abilities resolve while the card is
      // still in the live-card zone, so score grants fixed to it
      // (このカードのスコア+1) are included; in the success zone the
      // success score is read, elsewhere the printed score.
      const slot = p.liveZone.find((s) => s.uid === sourceUid);
      const successSlot = p.success.find((s) => s.uid === sourceUid);
      const score = slot
        ? liveCardScoreOf(slot)
        : successSlot
          ? successCardScoreOf(g, side, successSlot)
          : (sourceCard.liveScore ?? 0);
      if (condition.exact !== undefined && score !== condition.exact) return false;
      if (condition.min !== undefined && score < condition.min) return false;
      if (condition.max !== undefined && score > condition.max) return false;
      return true;
    }
    case "waitingRefCount": {
      const matching = p.waiting.filter(
        (c) =>
          refMatches(c.card, condition.ref) &&
          (!condition.kind || c.card.kind === condition.kind),
      );
      const count = condition.distinctNames
        ? distinctNameCount(matching.map((c) => c.card))
        : matching.length;
      if (count < condition.min) return false;
      if (condition.max !== undefined && count > condition.max) return false;
      return true;
    }
    case "cheerCount": {
      const count = cheerSetOf(g, side, context, condition.side).length;
      if (condition.min !== undefined && count < condition.min) return false;
      if (condition.max !== undefined && count > condition.max) return false;
      return true;
    }
    case "cheerRefCount": {
      const cheer = cheerSetOf(g, side, context, condition.side);
      const cheerOwner = g.players[condition.side === "opp" ? otherSide(side) : side];
      const count = cheer.filter((c) => {
        if (!refMatches(c.card, condition.ref)) return false;
        if (condition.kind && c.card.kind !== condition.kind) return false;
        // Blade hearts include score/draw icons and P-011 grants (298).
        const effective = effectiveCheerCard(cheerOwner, c.card, c.uid);
        if (condition.bladeHeart === "has") return hasBladeHeartIcon(effective);
        if (condition.bladeHeart === "none") return !hasBladeHeartIcon(effective);
        return true;
      }).length;
      if (condition.bladeHeart === "has" && condition.min === 0) return count === 0;
      if (count < condition.min) return false;
      if (condition.max !== undefined && count > condition.max) return false;
      return true;
    }
    case "cheerCompare": {
      // 「公開されている」: cards currently left in each resolution area.
      const mine = p.cheer.filter(
        (c) => !condition.kind || c.card.kind === condition.kind,
      ).length;
      const theirs = opp.cheer.filter(
        (c) => !condition.kind || c.card.kind === condition.kind,
      ).length;
      return condition.relation === "less" ? mine < theirs : mine > theirs;
    }
    case "cheerCards": {
      const cheerOwner = g.players[condition.side === "opp" ? otherSide(side) : side];
      const matched = cheerSetOf(g, side, context, condition.side).filter((c) =>
        matchesFilter(effectiveCheerCard(cheerOwner, c.card, c.uid), condition.filter),
      );
      // 名前が異なる: one card counts as one name, even a multi-name card.
      const count = condition.filter?.distinctNames
        ? distinctNameCount(matched.map((c) => c.card))
        : matched.length;
      if (condition.exact !== undefined && count !== condition.exact) return false;
      if (condition.min !== undefined && count < condition.min) return false;
      if (condition.max !== undefined && count > condition.max) return false;
      return true;
    }
    case "cheerAllSingleRef": {
      const subset = cheerSetOf(g, side, context).filter(
        (c) => !condition.kind || c.card.kind === condition.kind,
      );
      // すべて: zero targets never satisfy it, and every target must
      // belong to the one chosen school/unit.
      return (
        subset.length > 0 &&
        condition.refs.some((ref) =>
          subset.every((c) => cardOnlyRefs(c.card, [ref])),
        )
      );
    }
    case "cheerMemberHeartColors": {
      const colors = new Set<number>();
      for (const c of cheerSetOf(g, side, context)) {
        if (c.card.kind !== "メンバー") continue;
        if (!refMatches(c.card, condition.ref)) continue;
        c.card.hearts.forEach((n, i) => {
          if (n > 0) colors.add(i);
        });
      }
      return condition.colors.every((color) => colors.has(color));
    }
    case "stageHeartColorKinds": {
      const colors = new Set<number>();
      for (const member of stage) {
        const owned = memberHeartsBladeOf(g, side, member, p.stage.indexOf(member));
        // Effect-gained hearts count; ALL hearts are ALL, not a color.
        owned.hearts.forEach((n, i) => {
          if (n > 0 && condition.colors.includes(i)) colors.add(i);
        });
      }
      return colors.size >= condition.min;
    }
    case "successCountEither":
      // P-006: either player's zone alone, never the combined total.
      return (
        successCountOf(g, side) >= condition.min ||
        successCountOf(g, otherSide(side)) >= condition.min
      );
    case "successScoreValues": {
      // P-006 (107): printed score plus constant changes, per card;
      // 「両方」 needs a separate card for each value.
      const scores = p.success.map((slot) => successCardScoreOf(g, side, slot));
      const present = condition.values.map((value) => scores.includes(value));
      if (condition.mode === "any") return present.some(Boolean);
      if (condition.mode === "exactlyOne") {
        return present.filter(Boolean).length === 1;
      }
      // Distinct-card assignment: one card cannot cover two values.
      const used = new Set<number>();
      const assign = (valueIndex: number): boolean => {
        if (valueIndex >= condition.values.length) return true;
        for (let i = 0; i < scores.length; i += 1) {
          if (used.has(i) || scores[i] !== condition.values[valueIndex]) continue;
          used.add(i);
          if (assign(valueIndex + 1)) return true;
          used.delete(i);
        }
        return false;
      };
      return assign(0);
    }
    case "successOrLiveRequiredHeart": {
      // P-006 (110/111): own success zone or ライブ中 cards (this card
      // itself included), required hearts as changed by effects.
      const candidates: Array<PlayCard | LiveSlot> = [
        ...p.success,
        ...liveCardsOf(p),
      ];
      return candidates.some(
        (slot) =>
          slot.card.kind === "ライブ" &&
          refMatches(slot.card, condition.ref) &&
          (liveCardRequiredHeartsOf(g, side, slot)[condition.color] ?? 0) ===
            condition.exact,
      );
    }
    case "ownRequiredHeart": {
      // P-007 (212): this card's required hearts after the preceding
      // increase/decrease of the same ability (attributed to the card),
      // constant required-heart effects included.
      const slot = p.liveZone.find((s) => s.uid === sourceUid);
      const required = slot
        ? liveCardRequiredHeartsOf(g, side, slot)
        : liveCardRequiredHeartsOf(g, side, { uid: sourceUid, card: sourceCard });
      return (required[condition.color] ?? 0) >= condition.min;
    }
    case "milledAllSameUnit": {
      const { cards: milled, requested } = lastSetOf(context, "lastCards");
      // 指定枚数を実際に処理できていない／0枚は不成立 (P-001 premise).
      if (milled.length === 0 || (requested !== undefined && milled.length < requested)) return false;
      const unit = milled[0]?.card.unitName ?? "";
      return unit !== "" && milled.every((c) => c.card.unitName === unit);
    }
    case "milledAllHeart": {
      const { cards: milled, requested } = lastSetOf(context, "lastCards");
      return (
        milled.length > 0 &&
        (requested === undefined || milled.length >= requested) &&
        milled.every(
          (c) => c.card.kind === "メンバー" && (c.card.hearts[condition.color] ?? 0) > 0,
        )
      );
    }
    case "discardedKind":
      return lastSetOf(context, "toWaiting").cards.some((c) => c.card.kind === condition.kind);
    case "discardedMatches":
      return lastSetOf(context, "toWaiting").cards.some((c) =>
        matchesFilter(c.card, condition.filter),
      );
    case "selectedLiveNameInSuccess": {
      const slot = p.liveZone.find((x) => x.uid === context.selectedLiveUid);
      if (!slot) return false;
      return p.success.some((c) => matchesName(c.card.name, slot.card.name));
    }
    case "recoveredMatches":
      return (context.recovered ?? []).some((c) => matchesFilter(c.card, condition.filter));
    case "milledAny":
      return lastSetOf(context, "toWaiting").cards.some((c) =>
        matchesFilter(c.card, condition.filter),
      );
    case "stageHeartTotal":
      return (
        stage.reduce((sum, m) => {
          const owned = memberHeartsBladeOf(g, side, m, p.stage.indexOf(m));
          return (
            sum +
            (condition.color < 0
              ? owned.hearts.reduce((x, y) => x + y, 0) + owned.all
              : (owned.hearts[condition.color] ?? 0))
          );
        }, 0) >= condition.min
      );
    case "liveRequiredHeartTotal":
      // P-013 (131): current required hearts of ライブ中 live cards.
      return (
        liveCardsOf(p).reduce(
          (sum, s) => sum + (liveCardRequiredHeartsOf(g, side, s)[condition.color] ?? 0),
          0,
        ) >= condition.min
      );
    case "liveScoreTotal":
      // Current scores of ライブ中 live cards (cheer icons / total
      // bonuses are not part of the cards' score total).
      return (
        liveCardsOf(p).reduce((sum, s) => sum + liveCardScoreOf(s), 0) >= condition.min
      );
    case "scoreCompare": {
      const mine = liveCardsOf(p).length > 0 ? liveScoreOf(g, side) : null;
      const theirs = liveCardsOf(opp).length > 0 ? liveScoreOf(g, otherSide(side)) : null;
      if (condition.relation === "higher") {
        if (mine === null) return false;
        if (theirs === null) return true;
        return mine > theirs;
      }
      return mine !== null && theirs !== null && mine === theirs;
    }
    case "batonFrom": {
      // P-012: any one source satisfying every criterion, read from
      // the baton-time snapshot (cost / refs / ability possession).
      // costLessThanSelf compares both costs at baton time (116/118).
      const sources = batonSourcesOf(g, side, sourceUid, context);
      const self = stage.find((m) => m.uid === sourceUid);
      const selfCost =
        self?.entry?.selfCost ??
        (self
          ? memberCostOf(g, side, self, p.stage.indexOf(self))
          : (sourceCard.cost ?? -1));
      const matched = sources.some((source) => {
        if (
          condition.name &&
          !matchesName(source.card.name, condition.name)
        ) {
          return false;
        }
        if (condition.ref && !source.refs.includes(condition.ref)) {
          return false;
        }
        if (
          condition.excludeName &&
          matchesName(source.card.name, condition.excludeName)
        ) {
          return false;
        }
        if (condition.bladeHeart === "none" && !source.bladeHeartNone) {
          return false;
        }
        if (condition.noAbility && source.hasAbility) return false;
        if (condition.costMin !== undefined && source.cost < condition.costMin) {
          return false;
        }
        if (condition.costMax !== undefined && source.cost > condition.costMax) {
          return false;
        }
        if (condition.costLessThanSelf && source.cost >= selfCost) {
          return false;
        }
        return true;
      });
      return condition.negate ? !matched : matched;
    }
    case "batonEnteredRefCount":
      return (
        stage.filter(
          (m) => m.batonEnteredTurn === g.turn && refMatches(m.card, condition.ref),
        ).length >= condition.min
      );
    case "oppWaitedExists":
      return stageMembersOf(opp).some((m) => m.wait);
    case "stageHigherCostThanSelf": {
      // Current costs on both sides (no 元々 in the text).
      const self = stage.find((m) => m.uid === sourceUid);
      const selfCost = self
        ? memberCostOf(g, side, self, p.stage.indexOf(self))
        : (sourceCard.cost ?? 0);
      return stage.some(
        (m) =>
          m.uid !== sourceUid &&
          memberCostOf(g, side, m, p.stage.indexOf(m)) > selfCost,
      );
    }
    case "mainPhase":
      return g.phase === "normal" && g.actor === side;
    case "movedBottomCount": {
      const count = (context.movedToDeckBottom ?? []).filter(
        (c) =>
          refMatches(c.card, condition.ref) &&
          (!condition.kind || c.card.kind === condition.kind),
      ).length;
      return count >= condition.min;
    }
    case "stageNames": {
      if (condition.names.length === 0) return stage.length >= 2;
      return condition.mode === "all"
        ? condition.names.every((name) =>
            stage.some((m) => m.uid !== sourceUid && matchesName(m.card.name, name)),
          )
        : condition.names.some((name) => stage.some((m) => matchesName(m.card.name, name)));
    }
    case "stageCenter": {
      const center = p.stage[1];
      if (!center) return false;
      if (!refMatches(center.card, condition.ref)) return false;
      if (
        condition.costMin !== undefined &&
        memberCostOf(g, side, center, 1) < condition.costMin
      ) {
        return false;
      }
      return true;
    }
    case "successCompare":
      // P-006 (108): equal counts include 0 vs 0.
      return condition.relation === "less"
        ? p.success.length < opp.success.length
        : condition.relation === "more"
          ? p.success.length > opp.success.length
          : p.success.length === opp.success.length;
    case "handCompare":
      return condition.relation === "less"
        ? p.hand.length < opp.hand.length
        : p.hand.length > opp.hand.length;
    case "enteredFromWaiting": {
      // P-012: entry record fallback so the state survives movement /
      // waiting and resets on leaving the stage.
      // P-018: a borrowed activation is not a debut from anywhere.
      const from = context.borrowedActivation
        ? undefined
        : (context.enteredFrom ??
          stage.find((m) => m.uid === sourceUid)?.entry?.from);
      return from === "waiting";
    }
    case "stageRefCost":
      return (
        stage.filter(
          (m) =>
            refMatches(m.card, condition.ref) &&
            memberCostOf(g, side, m, p.stage.indexOf(m)) >= condition.costMin,
        ).length >= (condition.min ?? 1)
      );
    case "batonFromCount": {
      // P-012 (002): sources of the current entry, this turn's entry
      // only when the text says このターン. Movement / waiting keep
      // the record; leaving and re-entering overwrites it.
      if (condition.thisTurn) {
        const self = stage.find((m) => m.uid === sourceUid);
        const entryTurn = self?.entry?.turn;
        if (entryTurn !== undefined && entryTurn !== g.turn) return false;
        if (!self && context.batonSources === undefined) return false;
      }
      const sources = batonSourcesOf(g, side, sourceUid, context);
      return (
        sources.filter(
          (source) =>
            !condition.ref || source.refs.includes(condition.ref),
        ).length >= condition.count
      );
    }
    case "stageWaitedRef":
      return stage.some((m) => m.wait && refMatches(m.card, condition.ref));
    case "stageActiveName":
      return stage.some((m) => !m.wait && matchesName(m.card.name, condition.name));
    case "energyTotalBoth":
      return p.energy.length + opp.energy.length >= condition.min;
    case "successTotalBoth":
      return p.success.length + opp.success.length >= condition.min;
    case "successScoreBoth":
      return successScoreOf(g, side) + successScoreOf(g, otherSide(side)) >= condition.min;
    case "successScoreOpp":
      return successScoreOf(g, otherSide(side)) >= condition.min;
    case "successScoreCompare":
      return successScoreOf(g, side) > successScoreOf(g, otherSide(side));
    case "successCountSide": {
      const count = (condition.side === "self" ? p : opp).success.length;
      if (condition.min !== undefined && count < condition.min) return false;
      if (condition.max !== undefined && count > condition.max) return false;
      if (condition.exact !== undefined && count !== condition.exact) return false;
      return true;
    }
    case "stageTotalBoth": {
      const count = stage.length + stageMembersOf(opp).length;
      if (condition.min !== undefined && count < condition.min) return false;
      if (condition.exact !== undefined && count !== condition.exact) return false;
      return true;
    }
    case "stageCostCompareLess": {
      const mine = stage.reduce((sum, m) => sum + memberCostOf(g, side, m, p.stage.indexOf(m)), 0);
      const theirs = stageMembersOf(opp).reduce(
        (sum, m) => sum + memberCostOf(g, otherSide(side), m, opp.stage.indexOf(m)),
        0,
      );
      return mine < theirs;
    }
    case "stageCostCompareHigher": {
      const mine = stage.reduce((sum, m) => sum + memberCostOf(g, side, m, p.stage.indexOf(m)), 0);
      const theirs = stageMembersOf(opp).reduce(
        (sum, m) => sum + memberCostOf(g, otherSide(side), m, opp.stage.indexOf(m)),
        0,
      );
      return mine > theirs;
    }
    case "centerHighestCost": {
      const center = p.stage[1];
      if (!center) return false;
      const centerCost = memberCostOf(g, side, center, 1);
      return stage.every(
        (m) => m.uid === center.uid || memberCostOf(g, side, m, p.stage.indexOf(m)) < centerCost,
      );
    }
    case "liveZoneAllRef": {
      // P-013 (133): 『ref』のみ reads ライブ中 live cards only.
      const lives = liveCardsOf(p);
      return lives.length > 0 && lives.every((s) => cardOnlyRefs(s.card, [condition.ref]));
    }
    case "liveZoneNoAbilityExists":
      return liveCardsOf(p).some(
        (s) =>
          !parsedAbilities(s.card).some(
            (a) => a.triggers.includes("liveStart") || a.triggers.includes("liveSuccess"),
          ),
      );
    case "liveRequiredAllColors": {
      const required = requiredHeartsOf(g, side);
      return [1, 2, 3, 4, 5, 6].every((i) => (required[i] ?? 0) >= 1);
    }
    case "liveZoneRefRequiredTotal":
      // A ライブ中 ref live card whose current required-heart total
      // reaches the threshold (per card, not summed across cards).
      return liveCardsOf(p)
        .filter((s) => refMatches(s.card, condition.ref))
        .some(
          (s) =>
            liveCardRequiredHeartsOf(g, side, s).reduce((a, b) => a + b, 0) >=
            condition.min,
        );
    case "stageDistinctNames":
      return distinctNameCount(stage.map((m) => m.card)) >= condition.min;
    case "stageDistinctCosts":
      return new Set(stage.map((m) => memberCostOf(g, side, m, p.stage.indexOf(m)))).size >= condition.min;
    case "stageAllAreasRefDistinct":
      return (
        stage.length === 3 &&
        stage.every((m) => refMatches(m.card, condition.ref)) &&
        distinctNameCount(stage.map((m) => m.card)) >= 3
      );
    case "underEnergyCount": {
      const self = stage.find((m) => m.uid === sourceUid);
      return (self?.underEnergy?.length ?? 0) >= condition.min;
    }
    case "underMemberCount": {
      const self = stage.find((m) => m.uid === sourceUid);
      const under = (self?.underCards ?? []).filter((c) => refMatches(c.card, condition.ref));
      if (under.length < condition.min) return false;
      if (condition.max !== undefined && under.length > condition.max) return false;
      return true;
    }
    case "movedThisTurn": {
      const self = stage.find((m) => m.uid === sourceUid);
      const moved = self?.movedTurn === g.turn;
      return condition.negate ? !moved : moved;
    }
    case "turnHistory": {
      // P-005: read this turn's recorded events only; events from before
      // the referencing card entered/was revealed/was used still count.
      const history = g.turnHistory ?? [];
      const byOwnRefEffect = (e: TurnHistoryEvent) =>
        e.sourceSide === side &&
        e.sourceCard !== undefined &&
        refMatches(e.sourceCard, condition.ref);
      let result = false;
      switch (condition.event) {
        case "liveZonePlacedCount": {
          // Distinct cards placed (086): this card alone satisfies
          // 1枚以下; any other live/member card placed makes it fail.
          const placed = new Set(
            history
              .filter((e) => e.type === "liveZonePlaced" && e.side === side)
              .map((e) => e.uid),
          );
          result =
            (condition.min === undefined || placed.size >= condition.min) &&
            (condition.max === undefined || placed.size <= condition.max);
          break;
        }
        case "activatedMembersByRef": {
          // Same member activated repeatedly counts once, and only
          // members still on stage at judgement time count (087).
          const activated = new Set(
            history
              .filter(
                (e) =>
                  e.type === "activatedMember" &&
                  e.side === side &&
                  byOwnRefEffect(e),
              )
              .map((e) => e.uid),
          );
          const count = stage.filter((m) => activated.has(m.uid)).length;
          result = count >= (condition.min ?? 1);
          break;
        }
        case "activatedByRef":
          result = history.some(
            (e) =>
              e.type ===
                (condition.target === "energy"
                  ? "activatedEnergy"
                  : "activatedMember") &&
              e.side === side &&
              byOwnRefEffect(e),
          );
          break;
        case "gameTurn":
          // Same turn boundary as このターン (088).
          result =
            (condition.min === undefined || g.turn >= condition.min) &&
            (condition.max === undefined || g.turn <= condition.max);
          break;
        case "liveZoneNoBladeMemberToWaiting":
          result = history.some(
            (e) =>
              e.type === "liveZoneToWaiting" &&
              e.side === side &&
              e.card?.kind === "メンバー" &&
              !hasBladeHeartIcon(e.card),
          );
          break;
        case "deckRefreshed":
          result = history.some(
            (e) => e.type === "deckRefreshed" && e.side === side,
          );
          break;
        case "energyToEnergyDeck":
          result = history.some(
            (e) => e.type === "energyToEnergyDeck" && e.side === side,
          );
          break;
        case "oppLiveSucceeded":
          result = history.some(
            (e) => e.type === "liveSucceeded" && e.side === otherSide(side),
          );
          break;
        case "selfMovedByRef":
          result = history.some(
            (e) =>
              e.type === "areaMoved" &&
              e.side === side &&
              e.uid === sourceUid &&
              byOwnRefEffect(e),
          );
          break;
        case "otherStageMoved":
          // Members currently on stage other than this member (096);
          // this member's own movement never counts.
          result = stage.some(
            (m) => m.uid !== sourceUid && m.movedTurn === g.turn,
          );
          break;
        case "centerRefMoved": {
          // The member now in the center area, if it is a 『ref』 member
          // and that same member moved this turn (095).
          const center = p.stage[1];
          result = Boolean(
            center &&
              refMatches(center.card, condition.ref) &&
              center.movedTurn === g.turn,
          );
          break;
        }
      }
      return condition.negate ? !result : result;
    }
    case "prevTurnOppLiveFailed":
      // P-019: the opponent performed a live in the immediately
      // preceding turn and it failed. "none" (no live set) and no
      // previous turn at all do not count as ライブをした.
      return opp.prevPerfResult === "fail";
    case "selfWaited": {
      const self = stage.find((m) => m.uid === sourceUid);
      return Boolean(self?.wait);
    }
    case "activeEnergyExists":
      return p.energy.some((e) => !e.wait);
    case "energyAllActive":
      // すべてアクティブ: with no energy there is nothing to be all-active.
      return p.energy.length > 0 && p.energy.every((e) => !e.wait);
    case "stageAreaNames":
      return condition.areas.every(({ area, name }) => {
        const member = p.stage[area];
        return Boolean(member && matchesName(member.card.name, name));
      });
    case "stageAreaMemberHeart": {
      const member = p.stage[condition.area];
      if (!member || !refMatches(member.card, condition.ref)) return false;
      const owned = memberHeartsBladeOf(g, side, member, condition.area);
      return (owned.hearts[condition.color] ?? 0) >= condition.min;
    }
    case "stageUnderEnergyExists":
      return stage.some(
        (m) =>
          refMatches(m.card, condition.ref) &&
          (m.underEnergy?.length ?? 0) > 0,
      );
    case "oppWaitedCount":
      return stageMembersOf(opp).filter((m) => m.wait).length >= condition.min;
    case "stageRefHeartTotal":
      // color -1 is the heart total (ALL counts as one); a named color
      // never counts ALL hearts as that color (082/083/084).
      return (
        stage
          .filter((m) => refMatches(m.card, condition.ref))
          .reduce((sum, m) => {
            if (condition.color < 0) {
              return sum + currentHeartTotalOf(g, side, m, p.stage.indexOf(m));
            }
            const owned = memberHeartsBladeOf(g, side, m, p.stage.indexOf(m));
            return sum + (owned.hearts[condition.color] ?? 0);
          }, 0) >= condition.min
      );
    case "stageRefCostTotal":
      // Current costs of the ref members on stage (073). Judged after the
      // optional cost is paid; a failed check does not refund the cost.
      return (
        stage
          .filter((m) => refMatches(m.card, condition.ref))
          .reduce((sum, m) => sum + memberCostOf(g, side, m, p.stage.indexOf(m)), 0) >=
        condition.min
      );
    case "surplus": {
      const target = condition.side === "self" ? p : opp;
      const hearts = target.surplusHearts ?? [0, 0, 0, 0, 0, 0, 0];
      const total =
        condition.color !== undefined
          ? (hearts[condition.color] ?? 0)
          : hearts.reduce((a, b) => a + b, 0) + (target.surplusAll ?? 0);
      if (condition.min !== undefined && total < condition.min) return false;
      if (condition.max !== undefined && total > condition.max) return false;
      return true;
    }
    case "oppSucceededNoSurplus": {
      // P-004 (082): the opponent must have succeeded this turn, and the
      // surplus checked is the one held at judgement time — earlier
      // history and later gains/losses do not matter.
      const hearts = opp.surplusHearts ?? [0, 0, 0, 0, 0, 0, 0];
      const total = hearts.reduce((a, b) => a + b, 0) + (opp.surplusAll ?? 0);
      return opp.perfResult === "success" && total === 0;
    }
    case "surplusLost": {
      const lost =
        context.surplusLostBySide?.[condition.side === "self" ? side : otherSide(side)] ??
        (condition.side === "self" ? p : opp).surplusLost ??
        0;
      return lost >= condition.min;
    }
    case "frontOppCostHigher": {
      const area = p.stage.findIndex((m) => m?.uid === sourceUid);
      if (area < 0) return false;
      const front = opp.stage[2 - area];
      if (!front) return false;
      const self = stage.find((m) => m.uid === sourceUid);
      return (
        memberCostOf(g, otherSide(side), front, 2 - area) >
        (self ? memberCostOf(g, side, self, area) : (sourceCard.cost ?? 0))
      );
    }
    case "stageSideOriginalBlade": {
      const left = p.stage[0];
      const right = p.stage[2];
      return Boolean(
        left && right && (left.card.blade ?? 0) === condition.blade && (right.card.blade ?? 0) === condition.blade,
      );
    }
    case "mostHeartsSelf": {
      const self = stage.find((m) => m.uid === sourceUid);
      if (!self) return false;
      const heartTotal = (m: StageMember, s: Side, area: number) => {
        const owned = memberHeartsBladeOf(g, s, m, area);
        return owned.hearts.reduce((a, b) => a + b, 0) + owned.all;
      };
      const mine = heartTotal(self, side, p.stage.indexOf(self));
      const others = [
        ...stage.filter((m) => m.uid !== sourceUid).map((m) => heartTotal(m, side, p.stage.indexOf(m))),
        ...stageMembersOf(opp).map((m) => heartTotal(m, otherSide(side), opp.stage.indexOf(m))),
      ];
      return others.every((n) => mine > n);
    }
    case "stageCostMinExists": {
      const pools: Array<[Side, StageMember[]]> =
        condition.scope === "either"
          ? [
              [side, stage],
              [otherSide(side), stageMembersOf(opp)],
            ]
          : [[side, stage]];
      return pools.some(([poolSide, pool]) =>
        pool.some(
          (m) =>
            memberCostOf(
              g,
              poolSide,
              m,
              g.players[poolSide].stage.indexOf(m),
            ) >= condition.costMin,
        ),
      );
    }
    case "cheerBladeHeartKinds": {
      const kinds = new Set<string>();
      for (const c of cheerSetOf(g, side, context)) {
        if (condition.colors) {
          // 036: only the listed blade-heart colors count as kinds
          // (plus ALL when the text lists it).
          const color = bladeHeartColorOf(effectiveCheerCard(p, c.card, c.uid));
          const idx = color ? HEART_COLORS.indexOf(color as (typeof HEART_COLORS)[number]) : -1;
          if (idx >= 1 && condition.colors.includes(idx)) kinds.add(`color${idx}`);
          if (condition.includeAll && bladeHeartOf(c.card).all > 0) kinds.add("all");
          continue;
        }
        const bh = cheerBladeHeartOf(p, c.card, c.uid);
        bh.hearts.forEach((n, i) => {
          if (n > 0 && i >= 1) kinds.add(`color${i}`);
        });
        if (bh.all > 0) kinds.add("all");
        if (bh.score > 0) kinds.add("score");
        if (bh.draw > 0) kinds.add("draw");
      }
      return kinds.size >= condition.min;
    }
    case "cheerSameGroupMembers": {
      const counts = new Map<string, number>();
      for (const c of cheerSetOf(g, side, context)) {
        if (c.card.kind !== "メンバー") continue;
        counts.set(c.card.groupName, (counts.get(c.card.groupName) ?? 0) + 1);
      }
      return [...counts.values()].some((n) => n >= condition.min);
    }
    case "cheerIconRef": {
      const count = cheerSetOf(g, side, context).filter(
        (c) => refMatches(c.card, condition.ref || undefined) && hasIcon(c.card, condition.icon),
      ).length;
      return count >= condition.min;
    }
    case "selectedMemberBladeMin": {
      const uid = context.lastSelectedMemberUid;
      const member = stage.find((m) => m.uid === uid);
      if (!member) return false;
      return memberBladeOf(g, side, member, p.stage.indexOf(member)) >= condition.min;
    }
    case "selectedMemberMostBlade": {
      const uid = context.lastSelectedMemberUid;
      const member = stage.find((m) => m.uid === uid);
      if (!member) return false;
      const mine = memberBladeOf(g, side, member, p.stage.indexOf(member));
      const oppBlades = stageMembersOf(opp).map((m) =>
        memberBladeOf(g, otherSide(side), m, opp.stage.indexOf(m)),
      );
      return oppBlades.every((n) => mine > n);
    }
    case "selfCostMin": {
      const self = stage.find((m) => m.uid === sourceUid);
      const cost = self ? memberCostOf(g, side, self, p.stage.indexOf(self)) : (sourceCard.cost ?? 0);
      return cost >= condition.min;
    }
    case "waitingDistinctLive": {
      const matching = p.waiting.filter((c) => c.card.kind === "ライブ");
      const count =
        condition.by === "group"
          ? new Set(matching.map((c) => c.card.groupName)).size
          : distinctNameCount(matching.map((c) => c.card));
      return count >= condition.min;
    }
    case "discardedNotRef":
      return (context.discarded ?? []).some((c) => !refMatches(c.card, condition.ref));
    case "movedBottomHeartTotal":
      return (
        (context.movedToDeckBottom ?? []).reduce(
          (sum, c) => sum + c.card.hearts.reduce((a, b) => a + b, 0),
          0,
        ) >= condition.min
      );
    case "batonFromCostTotal": {
      // P-010 (260): costs at baton time, fluctuations included.
      const total = batonSourcesOf(g, side, sourceUid, context).reduce(
        (sum, source) => sum + source.cost,
        0,
      );
      return total === condition.total;
    }
    case "movedBottomCostTotalIn": {
      // P-010 (267): referenced from the waiting room / deck bottom,
      // so only fluctuations applicable there count (see
      // cardCostAtReference).
      const total = (context.movedToDeckBottom ?? []).reduce(
        (sum, c) => sum + cardCostAtReference(g, side, c, "waiting"),
        0,
      );
      return condition.values.includes(total);
    }
    case "revealedHandKind":
      return (context.revealedHand ?? []).some((c) => c.card.kind === condition.kind);
    case "cheerDiscardedCount":
      return (context.discardedCheer ?? []).length >= condition.min;
    case "positionCenter": {
      const area = p.stage.findIndex((m) => m?.uid === sourceUid);
      return area === 1;
    }
    case "stageRefMovedThisTurn":
      return stage.some((m) => refMatches(m.card, condition.ref) && m.movedTurn === g.turn);
    case "successScoreMax":
      return successScoreOf(g, side) <= condition.max;
    case "stageBladeTotal":
      return (
        stage.reduce((sum, m) => sum + memberBladeOf(g, side, m, p.stage.indexOf(m)), 0) >=
        condition.min
      );
    case "stageWaitingDistinctRef": {
      const cards = [
        ...stage.filter((m) => refMatches(m.card, condition.ref)).map((m) => m.card),
        ...p.waiting.filter((c) => refMatches(c.card, condition.ref)).map((c) => c.card),
      ];
      return distinctNameCount(cards) >= condition.min;
    }
    case "stageMemberHeartMin":
      return stage.some((m) => {
        const owned = memberHeartsBladeOf(g, side, m, p.stage.indexOf(m));
        return (owned.hearts[condition.color] ?? 0) >= condition.min;
      });
    case "revealedOppHandNoLive":
      return !(context.revealedHand ?? []).some((c) => c.card.kind === "ライブ");
    case "waitingHasBoth":
      return (
        p.waiting.some((c) => c.card.kind === "ライブ" && refMatches(c.card, condition.ref)) &&
        p.waiting.some(
          (c) =>
            c.card.kind === "メンバー" &&
            refMatches(c.card, condition.ref) &&
            (!c.card.bladeHeart || c.card.bladeHeart === "-"),
        )
      );
    case "movedBottomAny":
      return (context.movedToDeckBottom ?? []).some((c) => matchesFilter(c.card, condition.filter));
    case "liveZoneOnlyRefRequiredColorsTotal": {
      const lives = liveCardsOf(p);
      if (lives.length === 0) return false;
      if (!lives.every((s) => cardOnlyRefs(s.card, [condition.ref]))) return false;
      const total = lives.reduce((sum, s) => {
        const required = liveCardRequiredHeartsOf(g, side, s);
        return sum + condition.colors.reduce((a, color) => a + (required[color] ?? 0), 0);
      }, 0);
      return total >= condition.min;
    }
    case "previousActionDone":
      return Boolean(context.previousActionDone);
    case "previousActionNotDone":
      return !context.previousActionDone;
    case "lastSet": {
      const { cards, requested } = lastSetOf(context, condition.source);
      const filter = condition.filter;
      const matched = filter ? cards.filter((c) => matchesFilter(c.card, filter)) : cards;
      if (condition.bladeHeartColorKindsMin !== undefined) {
        // 色の種類は桃・赤・黄・緑・青・紫・橙だけを数える.
        const colors = new Set(
          matched.map((c) => bladeHeartColorOf(c.card)).filter((c) => c !== null),
        );
        return colors.size >= condition.bladeHeartColorKindsMin;
      }
      if (condition.mode === "all") {
        // すべて: 指定枚数を実際に処理でき、その全てが条件を満たす場合のみ.
        // 0枚・枚数不足・1枚でも不一致は不成立.
        return (
          cards.length > 0 &&
          (requested === undefined || cards.length >= requested) &&
          matched.length === cards.length
        );
      }
      if (condition.mode === "any") return matched.length > 0;
      if (condition.exact !== undefined && matched.length !== condition.exact) return false;
      if (condition.min !== undefined && matched.length < condition.min) return false;
      if (condition.max !== undefined && matched.length > condition.max) return false;
      return true;
    }
    case "lastMembers": {
      // The latest action of this kind, even if it affected nobody:
      // an earlier action must not satisfy これにより after a no-op.
      const action = latestAction(context, (a) => a.kind === condition.action);
      const members = (action?.members ?? []).filter(
        (member) =>
          (condition.side === undefined ||
            member.side === (condition.side === "self" ? side : otherSide(side))) &&
          (condition.filter === undefined || matchesFilter(member.card, condition.filter)),
      );
      return members.length >= (condition.min ?? 1);
    }
    case "resolvedMemberMoved": {
      const member = stage.find((m) => m.uid === context.resolvedMemberUid);
      return member?.movedTurn === g.turn;
    }
    case "cheerNoBladeHeart":
      return !cheerSetOf(g, side, context).some((c) =>
        hasBladeHeartIcon(effectiveCheerCard(p, c.card, c.uid)),
      );
    case "cheerNoKind":
      return !cheerSetOf(g, side, context).some((c) => c.card.kind === condition.kind);
    case "lastGainCostMin": {
      const member = stage.find((m) => m.uid === context.lastGainMemberUid);
      if (!member) return false;
      return memberCostOf(g, side, member, p.stage.indexOf(member)) >= condition.min;
    }
    case "enteredFromNotHand": {
      // P-012 (117): waiting / deck / under / cheer count; an effect
      // debut from hand does not. Entry record fallback as above.
      // P-018: a borrowed activation is not a debut from anywhere.
      const from = context.borrowedActivation
        ? undefined
        : (context.enteredFrom ??
          stage.find((m) => m.uid === sourceUid)?.entry?.from);
      return from !== undefined && from !== "hand";
    }
    case "enteredRefThisTurn":
      return (p.enteredRefsThisTurn ?? []).includes(condition.ref);
    case "milledAllKind": {
      const { cards: milled, requested } = lastSetOf(context, "lastCards");
      return (
        milled.length > 0 &&
        (requested === undefined || milled.length >= requested) &&
        milled.every((c) => c.card.kind === condition.kind)
      );
    }
    case "positionSide": {
      const area = p.stage.findIndex((m) => m?.uid === sourceUid);
      return condition.side === "left" ? area === 0 : area === 2;
    }
    case "allAreasRefCostTotal":
      return (
        stage.length === 3 &&
        stage.every((m) => refMatches(m.card, condition.ref)) &&
        stage.reduce((sum, m) => sum + memberCostOf(g, side, m, p.stage.indexOf(m)), 0) >= condition.min
      );
    case "stageRefsCostTotal":
      return (
        condition.refs.every((ref) => stage.some((m) => refMatches(m.card, ref))) &&
        stage
          .filter((m) => condition.refs.some((ref) => refMatches(m.card, ref)))
          .reduce((sum, m) => sum + memberCostOf(g, side, m, p.stage.indexOf(m)), 0) >= condition.min
      );
    case "stageOtherCostExact":
      return stage.some(
        (m) =>
          m.uid !== sourceUid &&
          memberCostOf(g, side, m, p.stage.indexOf(m)) === condition.cost,
      );
    case "centerCostHigherOpp": {
      const center = p.stage[1];
      const oppCenter = opp.stage[1];
      if (!center || !oppCenter) return false;
      if (!refMatches(center.card, condition.ref)) return false;
      return memberCostOf(g, side, center, 1) > memberCostOf(g, otherSide(side), oppCenter, 1);
    }
    case "stageDistinctNamesCosts": {
      const names = distinctNameCount(stage.map((m) => m.card));
      const costs = new Set(stage.map((m) => memberCostOf(g, side, m, p.stage.indexOf(m)))).size;
      return names >= condition.min && costs >= condition.min;
    }
    case "stageNamedCostHigher": {
      const lower = stage.find((m) => matchesName(m.card.name, condition.lowerName));
      const higher = stage.find((m) => matchesName(m.card.name, condition.higherName));
      if (!lower || !higher) return false;
      return (
        memberCostOf(g, side, higher, p.stage.indexOf(higher)) >
        memberCostOf(g, side, lower, p.stage.indexOf(lower))
      );
    }
    case "sideSameCost": {
      const left = p.stage[0];
      const right = p.stage[2];
      if (!left || !right) return false;
      return memberCostOf(g, side, left, 0) === memberCostOf(g, side, right, 2);
    }
    case "ownHigherThanAllOpp": {
      const oppCosts = stageMembersOf(opp).map((m) =>
        memberCostOf(g, otherSide(side), m, opp.stage.indexOf(m)),
      );
      if (oppCosts.length === 0) return false;
      const maxOpp = Math.max(...oppCosts);
      return stage.some((m) => memberCostOf(g, side, m, p.stage.indexOf(m)) > maxOpp);
    }
    case "selectedExceedsAllOthers": {
      // P-020 (PL!-bp8-025): each metric judged independently with
      // current values; a tie fails that metric, and with no other
      // member on either stage every metric is satisfied (user
      // ruling). Heart total counts ALL as one heart.
      const uid = context.lastSelectedMemberUid;
      if (uid === undefined) return false;
      const pools: Array<[Side, StageMember[]]> = [
        [side, stage],
        [otherSide(side), stageMembersOf(opp)],
      ];
      const metricOf = (memberSide: Side, m: StageMember): number => {
        const area = g.players[memberSide].stage.indexOf(m);
        if (condition.metric === "hearts") {
          const owned = memberHeartsBladeOf(g, memberSide, m, area);
          return owned.hearts.reduce((a, b) => a + b, 0) + owned.all;
        }
        if (condition.metric === "blade") return memberBladeOf(g, memberSide, m, area);
        return memberCostOf(g, memberSide, m, area);
      };
      let mine: number | undefined;
      const others: number[] = [];
      for (const [memberSide, members] of pools) {
        for (const m of members) {
          if (m.uid === uid) mine = metricOf(memberSide, m);
          else others.push(metricOf(memberSide, m));
        }
      }
      if (mine === undefined) return false;
      return others.every((n) => (mine as number) > n);
    }
    case "selectedSharesColorWithSelf": {
      // P-020 (PL!N-bp3-011): a shared held-heart color between this
      // member and the chosen opponent member. Only the six colors
      // count — an ALL heart is not a color and never matches, not
      // even ALL with ALL (user ruling).
      const self = stage.find((m) => m.uid === sourceUid);
      const uid = context.lastSelectedMemberUid;
      if (!self || uid === undefined) return false;
      const selected = stageMembersOf(opp).find((m) => m.uid === uid);
      if (!selected) return false;
      const selfOwned = memberHeartsBladeOf(g, side, self, p.stage.indexOf(self));
      const selectedOwned = memberHeartsBladeOf(
        g,
        otherSide(side),
        selected,
        opp.stage.indexOf(selected),
      );
      return [1, 2, 3, 4, 5, 6].some(
        (color) =>
          (selfOwned.hearts[color] ?? 0) > 0 && (selectedOwned.hearts[color] ?? 0) > 0,
      );
    }
    case "selectedEqualsSelf": {
      // P-020 (PL!N-bp3-011): equality against the chosen opponent
      // member — cost at its current value, blade at the original
      // (printed / text-set) count.
      const self = stage.find((m) => m.uid === sourceUid);
      const uid = context.lastSelectedMemberUid;
      if (!self || uid === undefined) return false;
      const selected = stageMembersOf(opp).find((m) => m.uid === uid);
      if (!selected) return false;
      if (condition.metric === "cost") {
        return (
          memberCostOf(g, side, self, p.stage.indexOf(self)) ===
          memberCostOf(g, otherSide(side), selected, opp.stage.indexOf(selected))
        );
      }
      return (
        originalBladeOf(g, side, self, p.stage.indexOf(self)) ===
        originalBladeOf(g, otherSide(side), selected, opp.stage.indexOf(selected))
      );
    }
    case "milledMemberColorsCovered": {
      // P-020 (PL!N-bp8-028): the card this ability just milled is a
      // member card and every distinct held-heart color it has (six
      // colors; colorless / ALL are not colors) is held by some own
      // stage member, reading current hearts.
      const milled =
        (context.milled ?? [])[0] ?? lastSetOf(context, "toWaiting").cards[0];
      if (!milled || milled.card.kind !== "メンバー") return false;
      const stageColors = new Set<number>();
      for (const m of stage) {
        const owned = memberHeartsBladeOf(g, side, m, p.stage.indexOf(m));
        owned.hearts.forEach((n, i) => {
          if (n > 0 && i >= 1 && i <= 6) stageColors.add(i);
        });
      }
      return milled.card.hearts.every(
        (n, i) => i < 1 || i > 6 || n <= 0 || stageColors.has(i),
      );
    }
    case "cheerNamesAll":
      // A multi-name card can satisfy several specified names at once.
      return condition.names.every((name) =>
        cheerSetOf(g, side, context).some(
          (c) => c.card.kind === "メンバー" && matchesName(c.card.name, name),
        ),
      );
    case "cheerAllRef": {
      const subset = cheerSetOf(g, side, context).filter(
        (c) => !condition.kind || c.card.kind === condition.kind,
      );
      return subset.length > 0 && subset.every((c) => cardOnlyRefs(c.card, [condition.ref]));
    }
    case "revealedCostTotalIn": {
      // P-010 (264): hand cards read their current cost, 手札にある
      // cost constants included. Revealing zero cards totals 0, which
      // matches no listed value, so nothing is granted.
      const total = (context.revealedHand ?? []).reduce(
        (sum, c) => sum + cardCostAtReference(g, side, c, "hand"),
        0,
      );
      return condition.values.includes(total);
    }
    case "revealedDeclaredColorCount": {
      // P-016 （西木野真姫）: among the cards this ability revealed,
      // member cards holding the declared color as a possessed heart
      // plus live cards whose required hearts include it. The set is
      // the recorded reveal action; deck cards read printed hearts
      // (P-014 keeps possessed / required / blade hearts apart).
      const color = context.declaredColor;
      if (color === undefined) return false;
      const count = lastSetOf(context, "revealed").cards.filter((c) =>
        c.card.kind === "メンバー"
          ? matchesFilter(c.card, { kind: "メンバー", heartColor: color })
          : c.card.kind === "ライブ"
            ? matchesFilter(c.card, { kind: "ライブ", requiredHeartColor: color })
            : false,
      ).length;
      return count >= condition.min;
    }
    case "milledDeclaredName": {
      // P-016 （松浦果南）: a member card milled by this ability whose
      // name includes the declared name (a multi-name card matches by
      // any constituent name).
      const name = context.declaredName;
      if (!name) return false;
      return (context.milled ?? []).some(
        (c) => c.card.kind === "メンバー" && matchesName(c.card.name, name),
      );
    }
    case "revealedMemberCostVsDeclared": {
      // P-016 （徒町小鈴）: the revealed card, read from the recorded
      // reveal set so a later branch still sees it after an earlier
      // branch moved it to hand. Non-member cards satisfy neither
      // branch (user ruling).
      const declared = context.declaredNumber;
      if (declared === undefined) return false;
      const revealed = lastSetOf(context, "revealed").cards[0];
      if (!revealed || revealed.card.kind !== "メンバー") return false;
      const cost = revealed.card.cost ?? 0;
      return condition.relation === "gte" ? cost >= declared : cost <= declared;
    }
    case "batonCostTotalExact": {
      const total = batonSourcesOf(g, side, sourceUid, context).reduce(
        (sum, source) => sum + source.cost,
        0,
      );
      return total === condition.total;
    }
    case "enteredCountThisTurn":
      // P-010 (262): every debut this turn counts, whatever the means
      // and including re-debuts and this member itself. The counter is
      // incremented in enterMemberToStage, the single stage-entry
      // path, and reset at turn end.
      return (p.enteredCountThisTurn ?? 0) >= condition.min;
    case "successIconRef": {
      // P-010 (259/266): success-live cards of the named group/unit
      // carrying the icon. An empty ref is the bare continuation
      // sentence, which inherits the previous set (parser-filled).
      const count = p.success.filter(
        (c) => refMatches(c.card, condition.ref || undefined) && hasIcon(c.card, condition.icon),
      ).length;
      if (condition.min !== undefined && count < condition.min) return false;
      if (condition.max !== undefined && count > condition.max) return false;
      return true;
    }
  }
  return false;
}

/**
 * P-007 common part: count stage members matching the spec, read from
 * the stage as it is at resolution time. The caller fixes the result
 * into a blade / score / required-heart change, so later stage changes
 * never track it (constant abilities re-read it on every recomputation,
 * which is their own rule). See StageMemberCountSpec for the name and
 * heart rulings.
 */
function stageMemberCount(
  g: SoloGame,
  side: Side,
  sourceUid: number,
  spec: StageMemberCountSpec,
  context: Partial<ResolutionContext>,
  sourceCard?: Card,
): number {
  const sides: Side[] =
    spec.side === "both" ? [0, 1] : spec.side === "opp" ? [otherSide(side)] : [side];
  const activatedUids =
    spec.history === "activatedByRef"
      ? new Set(
          (g.turnHistory ?? [])
            .filter(
              (e) =>
                e.type === "activatedMember" &&
                e.side === side &&
                e.sourceSide === side &&
                e.sourceCard !== undefined &&
                refMatches(e.sourceCard, spec.historyRef),
            )
            .map((e) => e.uid),
        )
      : null;
  const entries: Array<{ memberSide: Side; member: StageMember; area: number }> = [];
  for (const memberSide of sides) {
    g.players[memberSide].stage.forEach((member, area) => {
      if (!member) return;
      if (spec.excludeSelf && memberSide === side && member.uid === sourceUid) return;
      if (!refMatches(member.card, spec.ref)) return;
      if (spec.waitedOnly && !member.wait) return;
      if (spec.underEnergy && (member.underEnergy?.length ?? 0) === 0) return;
      if (spec.activeOnly && member.wait) return;
      if (activatedUids && !activatedUids.has(member.uid)) return;
      if (
        spec.history === "enteredOrMoved" &&
        member.enteredTurn !== g.turn &&
        member.movedTurn !== g.turn
      ) {
        return;
      }
      if (spec.heartOtherThan || spec.heartTotalMin !== undefined) {
        const owned = memberHeartsBladeOf(g, memberSide, member, area);
        if (spec.heartOtherThan) {
          const excluded = new Set(spec.heartOtherThan);
          const hasOtherColor = owned.hearts.some(
            (n, i) => n > 0 && i >= 1 && i <= 6 && !excluded.has(i),
          );
          // ALL hearts count too (203 ruling); colorless alone is not a color.
          if (!hasOtherColor && owned.all <= 0) return;
        }
        if (spec.heartTotalMin !== undefined) {
          const total = owned.hearts.reduce((a, b) => a + b, 0) + owned.all;
          if (total < spec.heartTotalMin) return;
        }
      }
      entries.push({ memberSide, member, area });
    });
  }
  if (spec.differentNameFrom) {
    const baseline =
      spec.differentNameFrom === "selected"
        ? stageMembersOf(g.players[side]).find(
            (m) => m.uid === context.lastSelectedMemberUid,
          )?.card
        : (stageMembersOf(g.players[side]).find((m) => m.uid === sourceUid)?.card ??
          sourceCard);
    if (!baseline) return 0;
    const targets = entries.filter(
      (entry) => !(entry.memberSide === side && entry.member.uid === sourceUid),
    );
    // The baseline card is designated as one constituent name; choose
    // the designation that lets the most target members designate a
    // different name (official Q&A on SUNNY DAY SONG / 米女メイ).
    // Duplicate target names each count as one member.
    return Math.max(
      0,
      ...constituentNames(baseline.name).map(
        (baselineName) =>
          targets.filter((entry) =>
            constituentNames(entry.member.card.name).some((name) => name !== baselineName),
          ).length,
      ),
    );
  }
  if (spec.distinctNames) {
    return distinctNameCount(entries.map((entry) => entry.member.card));
  }
  return entries.length;
}

function resolveCount(
  g: SoloGame,
  side: Side,
  sourceUid: number,
  count: number | CountFormula,
  context: Partial<ResolutionContext>,
  sourceCard?: Card,
): number {
  if (typeof count === "number") return count;
  const p = g.players[side];
  const opp = g.players[otherSide(side)];
  const stage = stageMembersOf(p);
  const self = stage.find((m) => m.uid === sourceUid);
  const divisor =
    count.kind === "scorePlus" ||
    count.kind === "handSizeMinus" ||
    count.kind === "stageCountPlus" ||
    count.kind === "selectedMemberMaxHeartColor" ||
    count.kind === "successDiff" ||
    count.kind === "energyDiffAbove" ||
    count.kind === "handDiffBelow" ||
    count.kind === "sideWaitedBladeSumRef" ||
    count.kind === "perSuccessIconRef" ||
    count.kind === "perOppDistinctFromSelected" ||
    count.kind === "waitingDiffBelow" ||
    count.kind === "discardedCheerCount" ||
    count.kind === "perCheerIconRef" ||
    count.kind === "stageRefHeartColors" ||
    count.kind === "perHandOther" ||
    count.kind === "perEnergyDeck" ||
    count.kind === "perUnderDistinctCost"
      ? 1
      : ("divisor" in count ? (count.divisor ?? 1) : 1);
  let base = 0;
  switch (count.kind) {
    case "perSuccess":
      base = count.name
        ? p.success.filter((c) => matchesName(c.card.name, count.name ?? "")).length
        : successCountOf(g, side, count.ref);
      break;
    case "perStageMembers":
      base = stageMemberCount(g, side, sourceUid, count.spec, context, sourceCard);
      break;
    case "drawnCount":
      base = (context.drawnCards ?? []).length;
      break;
    case "perRevealedKind":
      base = (context.revealedDeckCards ?? []).filter(
        (c) => c.card.kind === count.cardKind,
      ).length;
      break;
    case "perLastActivated":
      // P-008 (281): only members that actually changed wait -> active.
      base =
        latestAction(context, (a) => a.kind === "activated")?.members?.length ?? 0;
      break;
    case "perLastWaited":
      // P-015 (218/220): only members that actually changed active ->
      // wait. The wait cost offers only members that can wait, so an
      // already-waited member is neither selectable nor counted.
      base =
        latestAction(context, (a) => a.kind === "waited")?.members?.length ?? 0;
      break;
    case "perLastToWaiting":
      // P-015 (223): matching cards among those this ability just put
      // into the waiting room (e.g. milled by the cost); live cards and
      // other groups among them do not count.
      base = lastSetOf(context, "toWaiting").cards.filter((c) =>
        matchesFilter(c.card, count.filter),
      ).length;
      break;
    case "milledMemberColorKinds": {
      // P-020 (PL!N-bp8-028): distinct held-heart colors of the member
      // card this ability just milled — the six colors only, duplicates
      // once; a non-member card counts zero.
      const milled =
        (context.milled ?? [])[0] ?? lastSetOf(context, "toWaiting").cards[0];
      if (!milled || milled.card.kind !== "メンバー") return 0;
      return milled.card.hearts.filter((n, i) => n > 0 && i >= 1 && i <= 6).length;
    }
    case "perBatonSource":
      // P-012: baton sources matching the filter, from the entry
      // record (blade-heart presence reads the printed card).
      base = batonSourcesOf(g, side, sourceUid, context).filter((source) =>
        matchesFilter(source.card, count.filter),
      ).length;
      break;
    case "perOtherRef":
      base = stageMemberCount(
        g, side, sourceUid,
        { side: "self", ref: count.ref, excludeSelf: true },
        context, sourceCard,
      );
      break;
    case "perStageRef":
      base = stageMemberCount(
        g, side, sourceUid,
        { side: "self", ref: count.ref },
        context, sourceCard,
      );
      break;
    case "perActivatedByRef":
      // P-005: distinct stage members activated this turn by an own
      // 『ref』 card's effect (same member repeatedly = 1人).
      base = stageMemberCount(
        g, side, sourceUid,
        { side: "self", history: "activatedByRef", historyRef: count.ref },
        context, sourceCard,
      );
      break;
    case "perEnteredOrMovedRef":
      // 登場またはエリア移動: debut counts here only because the text
      // says so; debut alone is still not area movement.
      base = stageMemberCount(
        g, side, sourceUid,
        { side: "self", ref: count.ref, history: "enteredOrMoved" },
        context, sourceCard,
      );
      break;
    case "perStageFilter":
      base = stage.filter((m) => matchesFilter(m.card, count.filter)).length;
      break;
    case "perLiveZone":
      base = liveCardsOf(p).filter(
        (c) =>
          refMatches(c.card, count.ref) &&
          !(count.excludeSelfCard && c.uid === sourceUid),
      ).length;
      break;
    case "perMovedBottom":
      base = (context.movedToDeckBottom ?? []).length;
      break;
    case "perMovedTop":
      base = (context.movedToDeckTop ?? []).length;
      break;
    case "perLastDeckPlaced":
      // P-009: only cards actually placed by this ability's latest deck
      // placement count (003/160 blade, 163 energy). An up-to placement
      // counts the chosen number; one that could not be performed
      // counts zero, never the specified number.
      base =
        latestAction(
          context,
          (a) => a.to === "deckTop" || a.to === "deckBottom",
        )?.cards?.length ?? 0;
      break;
    case "discardedCount":
      base = (context.discarded ?? []).length;
      break;
    case "scorePlus":
      return Math.max(0, liveScoreOf(g, side) + count.plus);
    case "handSizeMinus":
      return Math.max(0, count.base - p.hand.length);
    case "stageCountPlus":
      return stage.length + count.plus;
    case "perOppWaited":
      base = stageMembersOf(opp).filter((m) => m.wait).length;
      break;
    case "perUnderEnergy":
      base = self?.underEnergy?.length ?? 0;
      break;
    case "perUnderMember": {
      const under = (self?.underCards ?? []).filter(
        (c) =>
          refMatches(c.card, count.ref) &&
          (!count.cardKind || c.card.kind === count.cardKind),
      );
      base = count.distinctNames
        ? distinctNameCount(under.map((c) => c.card))
        : under.length;
      break;
    }
    case "perUnderDistinctCost":
      base = new Set((self?.underCards ?? []).map((c) => c.card.cost ?? -1)).size;
      break;
    case "perSuccessScore":
      base = successScoreOf(g, side);
      break;
    case "successDiff":
      return Math.max(0, opp.success.length - p.success.length);
    case "energyDiffAbove":
      return Math.max(0, p.energy.length - count.base);
    case "handDiffBelow":
      return Math.max(0, count.base - p.hand.length);
    case "perOwnCost": {
      const cost = self
        ? memberCostOf(g, side, self, p.stage.indexOf(self))
        : (sourceCard?.cost ?? 0);
      base = cost;
      break;
    }
    case "sideWaitedBladeSumRef":
      base = [p.stage[0], p.stage[2]]
        .filter(
          (m): m is StageMember => Boolean(m && m.wait && refMatches(m.card, count.ref)),
        )
        .reduce((sum, m) => sum + memberBladeOf(g, side, m, p.stage.indexOf(m)), 0);
      break;
    case "perSuccessIconRef":
      base = p.success.filter(
        (c) => refMatches(c.card, count.ref || undefined) && hasIcon(c.card, count.icon),
      ).length;
      break;
    case "selectedMemberMaxHeartColor": {
      const member = stage.find((m) => m.uid === context.lastSelectedMemberUid);
      if (!member) return 0;
      const owned = memberHeartsBladeOf(g, side, member, p.stage.indexOf(member));
      return Math.max(0, ...owned.hearts.slice(1, 7));
    }
    case "perCheerKind":
      base = cheerSetOf(g, side, context).filter((c) => c.card.kind === count.cardKind).length;
      break;
    case "perStageCheerDistinct": {
      // P-021 (僕たちはひとつの光): distinct 『ref』 member names
      // across the combined set of own stage members and own member
      // cards revealed by cheer and still in the resolution area.
      // One card designates one name, maximized (distinctNameCount).
      const cards = [
        ...stage.map((m) => m.card),
        ...cheerSetOf(g, side, context)
          .filter((c) => c.card.kind === "メンバー")
          .map((c) => c.card),
      ].filter((card) => refMatches(card, count.ref));
      base = distinctNameCount(cards);
      break;
    }
    case "perCheerFilter":
      base = cheerSetOf(g, side, context).filter((c) =>
        matchesFilter(effectiveCheerCard(p, c.card, c.uid), count.filter),
      ).length;
      break;
    case "perCheerIconRef":
      base = cheerSetOf(g, side, context).filter(
        (c) => refMatches(c.card, count.ref || undefined) && hasIcon(c.card, count.icon),
      ).length;
      break;
    case "perOppDistinctFromSelected":
      return stageMemberCount(
        g, side, sourceUid,
        { side: "opp", differentNameFrom: "selected" },
        context, sourceCard,
      );
    case "waitingDiffBelow":
      return Math.max(0, count.base - p.waiting.length);
    case "discardedCheerCostDiv":
      base = (context.discardedCheer ?? []).reduce((sum, c) => sum + (c.card.cost ?? 0), 0);
      break;
    case "discardedCheerCount":
      return (context.discardedCheer ?? []).length;
    case "centerHeartPer": {
      const center = p.stage[1];
      if (!center) return 0;
      const owned = memberHeartsBladeOf(g, side, center, 1);
      base = owned.hearts[count.color] ?? 0;
      break;
    }
    case "stageRefHeartColors": {
      const colors = new Set<number>();
      for (const m of stage.filter((x) => refMatches(x.card, count.ref))) {
        const owned = memberHeartsBladeOf(g, side, m, p.stage.indexOf(m));
        owned.hearts.forEach((n, i) => {
          if (n > 0 && i >= 1 && i <= 6) colors.add(i);
        });
      }
      return colors.size;
    }
    case "perEnergy":
      base = p.energy.length;
      break;
    case "paidEnergyDiv":
      base = context.paidEnergy ?? 0;
      break;
    case "perHandOther":
      base = Math.max(0, p.hand.length - 1);
      break;
    case "perHand":
      base = p.hand.length;
      break;
    case "discardedPlus":
      return (context.discarded ?? []).length + count.plus;
    case "underEnergyPlus":
      return (self?.underEnergy?.length ?? 0) + count.plus;
    case "perReturnedUnderEnergy":
      base =
        latestAction(context, (a) => a.kind === "underEnergyReturn")?.cards
          ?.length ?? 0;
      break;
    case "perEnergyDeck":
      base = p.energyDeck.length;
      break;
  }
  const multiplier = count.kind === "perStageMembers" ? (count.multiplier ?? 1) : 1;
  const result = Math.max(0, Math.floor((base * multiplier) / divisor));
  const cap = "cap" in count ? count.cap : undefined;
  return cap !== undefined ? Math.min(result, cap) : result;
}

/** Whether a cost can be paid right now (approximate resource simulation). */
function canPayCostSteps(
  g: SoloGame,
  side: Side,
  sourceUid: number,
  costSteps: EffectStep[],
): { ok: boolean; reason?: string } {
  const p = g.players[side];
  let activeEnergy = activeEnergyOf(p);
  let hand = [...p.hand];
  let waiting = [...p.waiting];
  let energyTotal = p.energy.length;
  let energyDeckTotal = p.energyDeck.length;
  for (const step of costSteps) {
    switch (step.type) {
      case "payEnergy":
        if (activeEnergy < step.count) {
          return { ok: false, reason: `アクティブなエネルギーが${step.count}枚必要です` };
        }
        activeEnergy -= step.count;
        break;
      case "discard":
      case "handToDeckBottom": {
        if (step.type === "discard" && step.upTo) break;
        const wanted =
          step.type === "discard" && step.countFormula
            ? resolveCount(g, side, sourceUid, step.countFormula, {})
            : step.count;
        const filter = step.filter;
        if (filter?.sameUnit || filter?.sameGroup) {
          const keyOf = (c: PlayCard) =>
            filter.sameUnit ? c.card.unitName : c.card.groupName;
          const groups = new Map<string, number>();
          for (const c of hand) {
            const key = keyOf(c);
            if (key) groups.set(key, (groups.get(key) ?? 0) + 1);
          }
          if (![...groups.values()].some((n) => n >= wanted)) {
            return { ok: false, reason: "コストにできる手札が足りません" };
          }
          break;
        }
        const matching = hand.filter((c) => matchesFilter(c.card, filter));
        if (matching.length < wanted) {
          return { ok: false, reason: "コストにできる手札が足りません" };
        }
        const used = new Set(matching.slice(0, wanted).map((c) => c.uid));
        hand = hand.filter((c) => !used.has(c.uid));
        break;
      }
      case "waitSelf": {
        const member = stageMembersOf(p).find((m) => m.uid === sourceUid);
        if (!member || member.wait) {
          return { ok: false, reason: "このメンバーはウェイトにできません" };
        }
        break;
      }
      case "selfToWaiting":
        if (!stageMembersOf(p).some((m) => m.uid === sourceUid)) {
          return { ok: false, reason: "このメンバーはステージにいません" };
        }
        break;
      case "selfHandToWaiting":
        if (!hand.some((c) => c.uid === sourceUid)) {
          return { ok: false, reason: "このカードは手札にありません" };
        }
        hand = hand.filter((c) => c.uid !== sourceUid);
        break;
      case "selfWaitingToDeckBottom":
        if (!waiting.some((c) => c.uid === sourceUid)) {
          return { ok: false, reason: "このカードは控え室にありません" };
        }
        waiting = waiting.filter((c) => c.uid !== sourceUid);
        break;
      case "waitMembers": {
        // A cost wait must actually change state: already-waited members
        // cannot pay it (289), unlike state-unspecified effect targets.
        const candidates = memberCandidates(
          g,
          side,
          step.filter,
          sourceUid,
          step.excludeSelf,
        ).filter((c) => !c.wait);
        const available = step.filter?.distinctNames
          ? new Set(candidates.map((m) => m.card.name)).size
          : candidates.length;
        if (!step.upTo && available < step.count) {
          return { ok: false, reason: "ウェイトにできるメンバーが足りません" };
        }
        break;
      }
      case "recover": {
        // P-015 (222): an up-to placement cost may place zero cards, so
        // the ability can be activated with no matching waiting card.
        if (step.upTo) break;
        const matching = waiting.filter((c) => matchesFilter(c.card, step.filter));
        if (matching.length < step.count) {
          return { ok: false, reason: "コストにできる控え室のカードが足りません" };
        }
        const used = new Set(matching.slice(0, step.count).map((c) => c.uid));
        waiting = waiting.filter((c) => !used.has(c.uid));
        break;
      }
      case "energyReturn":
        if (energyTotal < step.count) {
          return { ok: false, reason: "戻せるエネルギーが足りません" };
        }
        energyTotal -= step.count;
        break;
      case "energyUnderSelf": {
        if (!stageMembersOf(p).some((m) => m.uid === sourceUid)) {
          return { ok: false, reason: "このメンバーはステージにいません" };
        }
        // 取得元はカード文どおり（置き場／エネルギーデッキ）で判定する。
        const from: EnergyUnderFrom =
        (step as { from?: EnergyUnderFrom }).from ?? "energyArea";
        const available = from === "energyDeck" ? energyDeckTotal : energyTotal;
        if (available < step.count) {
          return {
            ok: false,
            reason: `${energyUnderFromLabel(from)}に下に置けるエネルギーが足りません`,
          };
        }
        if (from === "energyDeck") energyDeckTotal -= step.count;
        else energyTotal -= step.count;
        break;
      }
      case "mill":
        // P-015 (223): a mill cost inserts a refresh when the deck runs
        // out mid-mill, so deck + waiting room together must cover it.
        if (
          typeof step.count === "number" &&
          p.deck.length + waiting.length < step.count
        ) {
          return { ok: false, reason: "デッキのカードが足りません" };
        }
        break;
      case "revealHand":
        if (step.filter && step.count) {
          const matching = hand.filter((c) => matchesFilter(c.card, step.filter));
          if (matching.length < step.count) {
            return { ok: false, reason: "公開できる手札が足りません" };
          }
        }
        break;
      case "memberToWaiting": {
        const candidates = stageMembersOf(p).filter(
          (m) =>
            (!step.excludeSelf || m.uid !== sourceUid) &&
            matchesFilter(m.card, step.filter),
        );
        if (candidates.length < step.count) {
          return { ok: false, reason: "控え室に置けるメンバーが足りません" };
        }
        break;
      }
      case "discardAllHand":
        hand = [];
        break;
      case "choice": {
        // Alternative cost: at least one option must be payable in full.
        const payable = step.options.some(
          (option) =>
            option.supported &&
            canPayCostSteps(g, side, sourceUid, option.steps).ok,
        );
        if (!payable) {
          return { ok: false, reason: "どちらのコストも払えません" };
        }
        break;
      }
      default:
        break;
    }
  }
  return { ok: true };
}

type ResolutionSelection = {
  yes?: boolean;
  optionIndex?: number;
  optionIndices?: number[];
  count?: number;
  side?: Side;
  uids?: number[];
  area?: number;
  color?: number;
  permutation?: number[];
  /** P-010 (269): auto opponent's tactical reasoning, logged on execute. */
  note?: string;
};

type ResolutionPrompt =
  | { kind: "optionalCost"; canPay: boolean; reason?: string }
  | { kind: "choice"; step: EffectStep; options: Array<{ label: string; supported: boolean }>; ownerSide?: Side }
  | {
      kind: "optional";
      step: EffectStep;
      label: string;
      /** P-010 (269): player who decides; defaults to the resolving side. */
      ownerSide?: Side;
    }
  | { kind: "manual"; step: EffectStep; reason: string }
  /**
   * 一人回しには相手のライブがないので、「ライブの合計スコアが相手より高い」
   * などの相手とのスコア比較は、プレイヤーに「はい／いいえ」で選んでもらう。
   */
  | { kind: "scoreAsk"; step: EffectStep; question: string }
  | {
      kind: "selectCards";
      step: EffectStep;
      title: string;
      purpose: "discard" | "recover" | "peek" | "reorder" | "handBottom" | "handTop" | "revealChoose" | "keepHand";
      candidates: Array<{ uid: number; card: Card; selectable: boolean }>;
      min: number;
      max: number;
      ordered: boolean;
      /**
       * P-009: how the tap order maps onto the deck, shown in the
       * selection UI (deck bottom: first tap is the bottom-most card).
       */
      orderHint?: string;
      /** Player who makes this selection; defaults to the resolving side.
       * Both-players effects (052) let the other player choose their own. */
      ownerSide?: Side;
    }
  | {
      kind: "selectMembers";
      step: EffectStep;
      title: string;
      purpose: "wait" | "activate" | "gain" | "triggerEnter" | "waiting" | "select";
      candidates: Array<{
        uid: number;
        card: Card;
        area: number;
        wait: boolean;
        side: Side;
        originalBlade?: number;
      }>;
      min: number;
      max: number;
      ownerSide?: Side;
    }
  | { kind: "selectHeart"; step: EffectStep; colors: number[] }
  /** P-016: pick one declared value (member name / number) by label. */
  | { kind: "declare"; step: EffectStep; title: string; options: string[] }
  | { kind: "selectArea"; step: EffectStep; title: string; areas: number[]; ownerSide?: Side }
  | {
      kind: "selectEnter";
      step: EffectStep;
      title: string;
      candidates: Array<{ uid: number; card: Card }>;
      areas: number[];
      /** Whose stage the member enters (both-players effects). */
      side: Side;
      /** The player may decline to enter anyone (最大N枚まで). */
      optional?: boolean;
    }
  | { kind: "formation"; step: EffectStep }
  | { kind: "choosePlayer"; step: EffectStep; title: string }
  | { kind: "selectCount"; step: EffectStep; title: string; max: number };

function resolutionDefinition(_g: SoloGame, resolution: ActiveResolution): ParsedAbility {
  if (resolution.abilityIndex < 0 && resolution.context.grantedSteps) {
    return {
      index: -1,
      triggers: [resolution.trigger],
      raw: resolution.context.grantedLabel ?? "付与された能力",
      body: resolution.context.grantedLabel ?? "付与された能力",
      supported: true,
      partial: false,
      activationZone: "stage",
      optionalCost: false,
      costText: null,
      effectText: "",
      costSteps: [],
      steps: resolution.context.grantedSteps,
      classification: {
        when: [resolution.context.grantedLabel ?? "付与された能力"],
        condition: [],
        conditionSupported: true,
        cost: null,
        costOptional: false,
        commands: resolution.context.grantedSteps.map((st) => effectStepLabel(st)),
        status: "auto",
      },
    };
  }
  const ability = parsedAbilities(resolution.sourceCard)[resolution.abilityIndex];
  if (!ability) throw new Error("能力データが見つかりません");
  return ability;
}

/**
 * P-018: the card this ability just put into the waiting room (its cost
 * card is the latest discard of this resolution) and the 【登場】
 * abilities that could be borrowed from it. `eligible` is false when a
 * gating filter is present and the discarded card does not match it
 * (Ginco: out-of-scope cards are discarded as cost and nothing more).
 */
function borrowTargetOf(
  resolution: ActiveResolution,
  step: Extract<EffectStep, { type: "borrowDiscardedEnter" }>,
): { discarded?: PlayCard; eligible: boolean; abilities: ParsedAbility[] } {
  const discarded = resolution.context.discarded.at(-1);
  if (!discarded) return { eligible: false, abilities: [] };
  if (step.filter && !matchesFilter(discarded.card, step.filter)) {
    return { discarded, eligible: false, abilities: [] };
  }
  return {
    discarded,
    eligible: true,
    abilities: parsedAbilities(discarded.card).filter((ability) =>
      ability.triggers.includes("enter"),
    ),
  };
}

/** Cost steps with cost-reduction sentences applied. */
function effectiveCostSteps(g: SoloGame, side: Side, definition: ParsedAbility): EffectStep[] {
  if (!definition.costReductionPerSuccess && !definition.costReductionPerStageGroup) {
    return definition.costSteps;
  }
  const p = g.players[side];
  let reduction = 0;
  if (definition.costReductionPerSuccess) {
    reduction += p.success.length;
  }
  if (definition.costReductionPerStageGroup) {
    reduction += new Set(stageMembersOf(p).map((m) => m.card.groupName)).size;
  }
  return definition.costSteps.map((step) => {
    if (step.type === "discard" && typeof step.count === "number") {
      const count = Math.max(0, step.count - reduction);
      return { ...step, count };
    }
    if (step.type === "payEnergy") {
      return { ...step, count: Math.max(0, step.count - reduction) };
    }
    return step;
  });
}

function memberCandidates(
  g: SoloGame,
  side: Side,
  filter: CardFilter | undefined,
  sourceUid: number,
  excludeSelf = false,
): Array<{
  uid: number;
  card: Card;
  area: number;
  wait: boolean;
  side: Side;
  originalBlade: number;
}> {
  const p = g.players[side];
  // The source member may be on the other stage (opponent targets).
  let source: StageMember | undefined;
  let sourceSide: Side = side;
  let sourceArea = -1;
  for (const s of [0, 1] as Side[]) {
    const area = g.players[s].stage.findIndex((m) => m?.uid === sourceUid);
    if (area >= 0) {
      source = g.players[s].stage[area] ?? undefined;
      sourceSide = s;
      sourceArea = area;
      break;
    }
  }
  const sourceBlade = source
    ? memberBladeOf(g, sourceSide, source, sourceArea)
    : null;
  const result: Array<{
    uid: number;
    card: Card;
    area: number;
    wait: boolean;
    side: Side;
    originalBlade: number;
  }> = [];
  // P-004/P-006 (111): a stage member's held hearts are read as current
  // values (effect gains included; ALL is not a color), so heart-color
  // filter parts are checked against current hearts, not printed ones.
  // P-008: bladeMin/bladeMax come from 元々持つ[ブレード] text, so they
  // read the original blade (printed or text-set), not the current one.
  // P-011 (304): currentBladeMin/Max come from [ブレード]をNつ以上持つ
  // text and read the current blade, effect gains included.
  const printedFilter = filter
    ? {
        ...filter,
        heartColor: undefined,
        heartMin: undefined,
        heartColorsAny: undefined,
        heartColorsAll: undefined,
        bladeMin: undefined,
        bladeMax: undefined,
        currentBladeMin: undefined,
        currentBladeMax: undefined,
      }
    : filter;
  p.stage.forEach((m, area) => {
    if (!m) return;
    if ((excludeSelf || filter?.excludeSelf) && m.uid === sourceUid) return;
    if (!matchesFilter(m.card, printedFilter)) return;
    const owned = memberHeartsBladeOf(g, side, m, area);
    if (filter) {
      if (
        filter.heartColor !== undefined &&
        (owned.hearts[filter.heartColor] ?? 0) < (filter.heartMin ?? 1)
      ) {
        return;
      }
      if (
        filter.heartColorsAny &&
        !filter.heartColorsAny.some((c) => (owned.hearts[c] ?? 0) > 0)
      ) {
        return;
      }
      if (
        filter.heartColorsAll &&
        !filter.heartColorsAll.every((c) => (owned.hearts[c] ?? 0) > 0)
      ) {
        return;
      }
      if (filter.bladeMin !== undefined && owned.originalBlade < filter.bladeMin) {
        return;
      }
      if (filter.bladeMax !== undefined && owned.originalBlade > filter.bladeMax) {
        return;
      }
      if (
        filter.currentBladeMin !== undefined &&
        owned.blade < filter.currentBladeMin
      ) {
        return;
      }
      if (
        filter.currentBladeMax !== undefined &&
        owned.blade > filter.currentBladeMax
      ) {
        return;
      }
    }
    if (filter?.activeOnly && m.wait) return;
    if (filter?.waitedOnly && !m.wait) return;
    if (filter?.sideAreaOnly && area === 1) return;
    if (filter?.bladeLessThanSelf) {
      if (sourceBlade === null || owned.blade >= sourceBlade) return;
    }
    result.push({
      uid: m.uid,
      card: m.card,
      area,
      wait: m.wait,
      side,
      originalBlade: owned.originalBlade,
    });
  });
  return result;
}

/**
 * P-008: the original-blade ceiling of a dynamic wait step, read when
 * the ability resolves. 286 counts the energy under this member at
 * that moment (the cost energy included); 289 reads the member waited
 * as this ability's cost. Null when the step has no such ceiling.
 */
function bladeMaxThreshold(
  g: SoloGame,
  resolution: ActiveResolution,
  step: Extract<EffectStep, { type: "waitMembers" }>,
): number | null {
  const formula = step.bladeMaxFormula;
  if (!formula) return null;
  if (formula.kind === "underEnergyPlus") {
    const self = stageMembersOf(g.players[resolution.side]).find(
      (m) => m.uid === resolution.sourceUid,
    );
    return (self?.underEnergy?.length ?? 0) + formula.plus;
  }
  const waited = latestAction(resolution.context, (a) => a.kind === "waited")
    ?.members?.[0];
  if (!waited) return -1;
  for (const s of [0, 1] as Side[]) {
    const area = g.players[s].stage.findIndex((m) => m?.uid === waited.uid);
    const member = area >= 0 ? g.players[s].stage[area] : null;
    if (member) return originalBladeOf(g, s, member, area) - formula.minus;
  }
  return Math.max(0, waited.card.blade ?? 0) - formula.minus;
}

/**
 * P-008: selectable targets of a wait/activate step. A state the text
 * does not specify does not restrict selection (already-active /
 * already-waited members may be chosen; they simply do not change and
 * do not count as これにより…した). A cost step is the exception: it
 * must actually change state. Specified states ride in the filter.
 */
function stateChangeCandidates(
  g: SoloGame,
  resolution: ActiveResolution,
  step: Extract<EffectStep, { type: "waitMembers" | "activateMembers" }>,
) {
  const side = resolution.side;
  const sides: Side[] =
    step.side === "both"
      ? [side, otherSide(side)]
      : [step.side === "opp" ? otherSide(side) : side];
  let candidates = sides.flatMap((s) =>
    memberCandidates(g, s, step.filter, resolution.sourceUid, step.excludeSelf),
  );
  if (step.type === "waitMembers") {
    const threshold = bladeMaxThreshold(g, resolution, step);
    if (threshold !== null) {
      candidates = candidates.filter((c) => c.originalBlade <= threshold);
    }
  }
  if (step.isCost) {
    candidates = candidates.filter((c) =>
      step.type === "waitMembers" ? !c.wait : c.wait,
    );
  }
  return candidates;
}

/**
 * P-008 (284/287): a member/energy activate branch is choosable only
 * when its specified count can be met — waited energy for the energy
 * branch (287: 1 waited energy is not enough for 2), matching members
 * for the member branch (already-active ones included).
 */
function activateOptionAvailable(
  g: SoloGame,
  resolution: ActiveResolution,
  option: { steps: EffectStep[] },
): boolean {
  const step = option.steps[0];
  if (!step || option.steps.length !== 1) return true;
  const p = g.players[resolution.side];
  if (step.type === "energyActivate") {
    const waited = p.energy.filter((e) => e.wait).length;
    if (step.count === "all") return waited > 0;
    const count =
      typeof step.count === "number"
        ? step.count
        : resolveCount(
            g,
            resolution.side,
            resolution.sourceUid,
            step.count,
            resolution.context,
          );
    return waited >= count;
  }
  if (step.type === "activateMembers") {
    const candidates = stateChangeCandidates(g, resolution, step);
    return candidates.length >= Math.min(step.count, 1) &&
      (step.count >= 99 || candidates.length >= step.count);
  }
  return true;
}

function gainMemberCandidates(
  g: SoloGame,
  resolution: ActiveResolution,
  step: Extract<EffectStep, { type: "gainHeart" | "gainBlade" | "gainHeartChoice" }>,
) {
  const filter: CardFilter =
    "filter" in step && step.filter
      ? step.filter
      : {
          kind: "メンバー",
          ref: step.ref,
          name: "name" in step ? step.name : undefined,
          names: "names" in step ? (step.names as string[] | undefined) : undefined,
        };
  let candidates = memberCandidates(g, resolution.side, filter, resolution.sourceUid);
  if (step.target === "sameNameAsDiscarded") {
    // 控え室に置いたカードと同じ名前を持つメンバー: constituent-name
    // overlap (a multi-name card matches on any one of its names).
    const discardedNames = new Set(
      lastSetOf(resolution.context, "toWaiting").cards.flatMap((c) =>
        constituentNames(c.card.name),
      ),
    );
    candidates = candidates.filter((candidate) =>
      constituentNames(candidate.card.name).some((name) => discardedNames.has(name)),
    );
  }
  if (step.target === "sameGroupAsDiscarded") {
    // P-011 (300): 同じグループ名を持つメンバー. Every group either card
    // has is referenced and one match is enough; the source member
    // itself may be chosen.
    const discardedGroups = new Set(
      lastSetOf(resolution.context, "toWaiting").cards.flatMap((c) =>
        groupRefsOf(c.card),
      ),
    );
    candidates = candidates.filter((candidate) =>
      groupRefsOf(candidate.card).some((group) => discardedGroups.has(group)),
    );
  }
  // P-011 paired gains (302/306): the second member is a different
  // member from the first, and for 302 a different name designation
  // must exist (one card, one name, maximized — a multi-name first
  // member can be designated by either constituent name).
  const previousUid = resolution.context.lastGainMemberUid;
  if (previousUid !== undefined && (step.excludePreviousGain || step.differentNameFromPreviousGain)) {
    const previous = stageMembersOf(g.players[resolution.side]).find(
      (m) => m.uid === previousUid,
    );
    candidates = candidates.filter((candidate) => {
      if (candidate.uid === previousUid) return false;
      if (!step.differentNameFromPreviousGain || !previous) return true;
      return constituentNames(previous.card.name).some((a) =>
        constituentNames(candidate.card.name).some((b) => a !== b),
      );
    });
  }
  return candidates;
}

type RecoverStep = Extract<EffectStep, { type: "recover" }>;

/**
 * P-014: recover candidate check including the dynamic filters that
 * `matchesFilter` alone cannot read.
 * - 167 differentGroupFromStage: strict — the card must have a group
 *   name, the own stage must have a member, and every group name of
 *   the card must differ from every stage member's group names
 *   (treat-as group names included on both sides).
 * - 170 nameIncludesRevealedNames: every constituent name of the
 *   revealed card must be included in the candidate's name.
 * Possessed hearts （メンバー), required hearts （ライブ) and blade
 * hearts stay separate readings inside `matchesFilter`.
 */
function matchesRecoverCard(
  g: SoloGame,
  resolution: ActiveResolution,
  card: Card,
  filter?: CardFilter,
): boolean {
  if (!filter) return true;
  if (filter.alternatives) {
    return filter.alternatives.some((alt) =>
      matchesRecoverCard(g, resolution, card, alt),
    );
  }
  const { differentGroupFromStage, nameIncludesRevealedNames, bladeAtMostSelf, ...base } = filter;
  if (!matchesFilter(card, base)) return false;
  if (differentGroupFromStage) {
    const members = stageMembersOf(g.players[resolution.side]);
    if (members.length === 0) return false;
    const cardGroups = groupRefsOf(card);
    if (cardGroups.length === 0) return false;
    const stageGroups = new Set(
      members.flatMap((member) => groupRefsOf(member.card)),
    );
    if (cardGroups.some((group) => stageGroups.has(group))) return false;
  }
  if (bladeAtMostSelf) {
    // このメンバーが持つ[ブレード] is the current blade; the cheer-zone
    // card's blade is its printed blade.
    const selfArea = g.players[resolution.side].stage.findIndex(
      (m) => m?.uid === resolution.sourceUid,
    );
    const self = selfArea >= 0 ? g.players[resolution.side].stage[selfArea] : null;
    if (!self) return false;
    const selfBlade = memberBladeOf(g, resolution.side, self, selfArea);
    if ((card.blade ?? 0) > selfBlade) return false;
  }
  if (nameIncludesRevealedNames) {
    const revealed = resolution.context.revealedHand;
    if (revealed.length === 0) return false;
    const names = revealed.flatMap((c) => constituentNames(c.card.name));
    if (names.length === 0) return false;
    if (!names.every((name) => matchesName(card.name, name))) return false;
  }
  return true;
}

/**
 * P-009 (160): whether the selected cards can be assigned to the
 * categories, one physical card per category slot. A card matching
 * several categories still fills only one of them; exact categories
 * must be filled, up-to categories may stay below their count.
 */
function recoverGroupsAssignable(
  step: RecoverStep,
  cards: Card[],
  matches: (card: Card, filter?: CardFilter) => boolean = (card, filter) =>
    matchesFilter(card, filter),
): boolean {
  const groups = step.filterGroups;
  if (!groups) return true;
  const remaining = groups.map((group) => group.count);
  const assign = (index: number): boolean => {
    if (index >= cards.length) {
      return groups.every(
        (group, i) => group.upTo || (remaining[i] ?? 0) === 0,
      );
    }
    const card = cards[index];
    if (!card) return false;
    for (let i = 0; i < groups.length; i += 1) {
      const group = groups[i];
      if (!group || (remaining[i] ?? 0) <= 0) continue;
      if (!matches(card, group.filter)) continue;
      remaining[i] = (remaining[i] ?? 0) - 1;
      if (assign(index + 1)) return true;
      remaining[i] = (remaining[i] ?? 0) + 1;
    }
    return false;
  };
  return assign(0);
}

/** P-009: whether a selection satisfies the recover step's filter rules. */
function recoverSelectionValid(
  step: RecoverStep,
  cards: Card[],
  matches: (card: Card, filter?: CardFilter) => boolean = (card, filter) =>
    matchesFilter(card, filter),
): boolean {
  if (step.filterGroups) return recoverGroupsAssignable(step, cards, matches);
  if (!cards.every((card) => matches(card, step.filter))) return false;
  if (step.filter?.distinctNames) {
    return distinctNameCount(cards) === cards.length;
  }
  return true;
}

/**
 * P-009: whether the specified count can actually be placed. An exact
 * count that cannot be met means the placement cannot be performed at
 * all — never a partial placement. Up-to counts always can (zero).
 */
function recoverCountFeasible(
  step: RecoverStep,
  candidates: Card[],
  matches: (card: Card, filter?: CardFilter) => boolean = (card, filter) =>
    matchesFilter(card, filter),
  wantedCount?: number,
): boolean {
  if (step.filterGroups) {
    const exactTotal = step.filterGroups
      .filter((group) => !group.upTo)
      .reduce((sum, group) => sum + group.count, 0);
    if (exactTotal === 0) return true;
    // Some subset of the candidates must fill every exact category.
    const slots = step.filterGroups.flatMap((group) =>
      group.upTo ? [] : Array.from({ length: group.count }, () => group),
    );
    const used = new Set<number>();
    const fill = (slotIndex: number): boolean => {
      if (slotIndex >= slots.length) return true;
      const slot = slots[slotIndex];
      if (!slot) return false;
      for (let i = 0; i < candidates.length; i += 1) {
        const card = candidates[i];
        if (!card || used.has(i)) continue;
        if (!matches(card, slot.filter)) continue;
        used.add(i);
        if (fill(slotIndex + 1)) return true;
        used.delete(i);
      }
      return false;
    };
    return fill(0);
  }
  if (step.upTo) return true;
  const wanted = wantedCount ?? step.count;
  if (step.filter?.distinctNames) {
    return distinctNameCount(candidates) >= wanted;
  }
  return candidates.length >= wanted;
}

/**
 * P-016: member names the player can declare — constituent names of
 * ref member cards currently in the deck （デッキ内『REF』メンバー名).
 */
function declareNameOptions(g: SoloGame, side: Side, ref: string): string[] {
  const names: string[] = [];
  for (const c of g.players[side].deck) {
    if (c.card.kind !== "メンバー" || !refMatches(c.card, ref)) continue;
    for (const name of constituentNames(c.card.name)) {
      if (!names.includes(name)) names.push(name);
    }
  }
  return names;
}

/** P-016: numbers the player can declare — the distinct real costs in the deck. */
function declareNumberOptions(g: SoloGame, side: Side): number[] {
  const costs = new Set<number>();
  for (const c of g.players[side].deck) {
    if (c.card.cost !== null && c.card.cost !== undefined) costs.add(c.card.cost);
  }
  return [...costs].sort((a, b) => a - b);
}

/**
 * P-021 (キセキヒカル): per-name pick allowances from the success-live
 * zone — for each 『ref』 live card there (duplicate names count per
 * copy), up to one waiting-room live card of the same name may be
 * chosen (user ruling).
 */
function successNameCaps(g: SoloGame, side: Side, ref: string): Map<string, number> {
  const caps = new Map<string, number>();
  for (const c of g.players[side].success) {
    if (c.card.kind !== "ライブ" || !refMatches(c.card, ref)) continue;
    caps.set(c.card.name, (caps.get(c.card.name) ?? 0) + 1);
  }
  return caps;
}

function getStepPrompt(
  g: SoloGame,
  resolution: ActiveResolution,
  step: EffectStep,
): ResolutionPrompt | null {
  const side = resolution.side;
  const p = g.players[side];
  switch (step.type) {
    case "choice":
      return {
        kind: "choice",
        step,
        options: step.options.map((o) => ({ label: o.label, supported: o.supported })),
        ownerSide: step.chooser === "opp" ? otherSide(side) : side,
      };
    case "optional":
      return { kind: "optional", step, label: step.label };
    case "manual":
      return { kind: "manual", step, reason: step.reason };
    case "discard":
    case "handToDeckBottom":
    case "handToDeckTop": {
      const targetSide = step.side === "opp" ? otherSide(side) : side;
      const hand = g.players[targetSide].hand;
      const candidates = hand
        .filter((c) => matchesFilter(c.card, step.filter))
        .map((c) => ({ uid: c.uid, card: c.card, selectable: true }));
      if (candidates.length === 0) return null;
      const upTo = step.type === "discard" && step.upTo;
      const wanted =
        step.type === "discard" && step.countFormula
          ? resolveCount(g, side, resolution.sourceUid, step.countFormula, resolution.context)
          : step.count;
      // P-014 (175): an exact optional discard that cannot discard the
      // full number is not performed at all.
      if (step.type === "discard" && step.exact && candidates.length < wanted) {
        return null;
      }
      // P-014 (173): never put more cards than can then be recovered
      // in the same number (0 placed recovers 0).
      const cap =
        step.type === "discard" && step.capByWaitingFilter
          ? g.players[targetSide].waiting.filter((c) =>
              matchesFilter(c.card, step.capByWaitingFilter),
            ).length
          : Number.POSITIVE_INFINITY;
      const max = Math.min(wanted, candidates.length, cap);
      if (max === 0) return null;
      const capNote =
        step.type === "discard" && step.capByWaitingFilter && cap < wanted
          ? `（回収できる${filterLabel(step.capByWaitingFilter)}が${cap}枚のため、置けるのは最大${max}枚）`
          : "";
      return {
        kind: "selectCards",
        step,
        title:
          step.type === "discard"
            ? `${step.isCost ? "コストとして" : ""}手札を${upTo ? `最大${max}` : max}枚控え室に置く${capNote}`
            : step.type === "handToDeckTop"
              ? `手札を${max}枚デッキの一番上に置く`
              : `手札を${max}枚デッキの一番下に置く`,
        purpose:
          step.type === "discard"
            ? "discard"
            : step.type === "handToDeckTop"
              ? "handTop"
              : "handBottom",
        candidates,
        min: upTo ? 0 : max,
        max,
        ordered: step.type !== "discard" && Boolean(step.ordered),
        orderHint:
          step.type !== "discard" && step.ordered
            ? step.type === "handToDeckTop"
              ? "最初に選んだカードが一番上になります"
              : "最初に選んだカードが一番下になります"
            : undefined,
        // 052: each player chooses from their own hand.
        ownerSide: targetSide,
      };
    }
    case "discardToHandSize": {
      // P-012 (116): each player discards from their own hand down to
      // the size; at or below it there is nothing to choose.
      const targetSide = step.side === "opp" ? otherSide(side) : side;
      const hand = g.players[targetSide].hand;
      const excess = hand.length - step.size;
      if (excess <= 0) return null;
      return {
        kind: "selectCards",
        step,
        title: `${targetSide === side ? "" : "相手は"}手札が${step.size}枚になるまで、手札を${excess}枚控え室に置く`,
        purpose: "discard",
        candidates: hand.map((c) => ({ uid: c.uid, card: c.card, selectable: true })),
        min: excess,
        max: excess,
        ordered: false,
        ownerSide: targetSide,
      };
    }
    case "keepHandShuffleBottom": {
      // P-012 (125): choose the cards to keep; the rest shuffle under
      // the deck. Hand at or below the keep count keeps everything
      // with no shuffle (user ruling), so no prompt.
      const targetSide = step.side === "opp" ? otherSide(side) : side;
      const hand = g.players[targetSide].hand;
      if (hand.length <= step.keep) return null;
      return {
        kind: "selectCards",
        step,
        title: `${targetSide === side ? "" : "相手は"}手札に残すカードを${step.keep}枚まで選ぶ（残りはシャッフルしてデッキの下へ）`,
        purpose: "keepHand",
        candidates: hand.map((c) => ({ uid: c.uid, card: c.card, selectable: true })),
        min: 0,
        max: step.keep,
        ordered: false,
        ownerSide: targetSide,
      };
    }
    case "recoverBatonSource": {
      // P-012 (120/123): only the very cards this baton touch put
      // into the waiting room, still there, matching the filter.
      const sourceUids = new Set(
        batonSourcesOf(g, side, resolution.sourceUid, resolution.context).map(
          (source) => source.uid,
        ),
      );
      const candidates = p.waiting
        .filter((c) => sourceUids.has(c.uid) && matchesFilter(c.card, step.filter))
        .map((c) => ({ uid: c.uid, card: c.card, selectable: true }));
      if (candidates.length === 0) return null;
      const max = Math.min(step.count, candidates.length);
      return {
        kind: "selectCards",
        step,
        title: `このバトンタッチで控え室に置かれた${filterLabel(step.filter)}を${max}枚${step.to === "hand" ? "手札に加える" : "このメンバーの下に置く"}`,
        purpose: "recover",
        candidates,
        min: max,
        max,
        ordered: false,
      };
    }
    case "peek": {
      const targetSide =
        step.side === "chosen" ? (resolution.context.chosenSide ?? side) : side;
      const target = g.players[targetSide];
      const count = resolveCount(g, side, resolution.sourceUid, step.count, resolution.context);
      const top = step.fromBottom
        ? target.deck.slice(Math.max(0, target.deck.length - count))
        : target.deck.slice(0, count);
      if (top.length === 0) return null;
      if (step.action === "searchEnterOrHand") {
        const candidates = top.filter((c) => matchesFilter(c.card, step.filter));
        if (candidates.length === 0) return null;
        const areas = [0, 1, 2].filter((area) => {
          const occupant = p.stage[area];
          return !occupant || occupant.enteredTurn !== g.turn;
        });
        return {
          kind: "selectEnter",
          step,
          title: "登場させるメンバーとエリアを選ぶ（手札に加える場合はエリアを選ばず確定）",
          candidates: candidates.map((c) => ({ uid: c.uid, card: c.card })),
          areas,
          side,
          optional: true,
        };
      }
      if (step.action === "handTopWaiting") {
        return {
          kind: "selectCards",
          step,
          title: `デッキ上${top.length}枚から、手札に加えるカード、デッキの上に置くカードの順に選ぶ（残りは控え室）`,
          purpose: "reorder",
          candidates: top.map((c) => ({ uid: c.uid, card: c.card, selectable: true })),
          min: Math.min(2, top.length),
          max: Math.min(2, top.length),
          ordered: true,
        };
      }
      if (step.action === "reorderAllTop") {
        return {
          kind: "selectCards",
          step,
          title: `デッキ上${top.length}枚をデッキの上に置く順番に選ぶ`,
          purpose: "reorder",
          candidates: top.map((c) => ({ uid: c.uid, card: c.card, selectable: true })),
          min: top.length,
          max: top.length,
          ordered: true,
        };
      }
      if (step.action === "reorderTopBottom") {
        return {
          kind: "selectCards",
          step,
          title: `デッキ上${top.length}枚から、デッキの上に置くカードを順番に選ぶ（残りはデッキの下）`,
          purpose: "reorder",
          candidates: top.map((c) => ({ uid: c.uid, card: c.card, selectable: true })),
          min: 0,
          max: top.length,
          ordered: true,
        };
      }
      if (step.action === "reorderTop" || step.action === "searchRestTop") {
        return {
          kind: "selectCards",
          step,
          title: `デッキ上${top.length}枚から、デッキの上に置くカードを順番に選ぶ（残りは控え室）`,
          purpose: "reorder",
          candidates: top.map((c) => ({ uid: c.uid, card: c.card, selectable: true })),
          min: 0,
          max: top.length,
          ordered: true,
        };
      }
      const candidates = top.map((c) => ({
        uid: c.uid,
        card: c.card,
        selectable: matchesFilter(c.card, step.filter),
      }));
      const selectable = candidates.filter((c) => c.selectable).length;
      const max = Math.min(step.pickCount, selectable);
      const dest =
        step.action === "searchUnderSelf" ? "このメンバーの下に置く" : "手札に加える";
      return {
        kind: "selectCards",
        step,
        title: `デッキ${step.fromBottom ? "下" : "上"}${top.length}枚から${filterLabel(step.filter)}を${step.optionalPick ? `最大${max}` : max}枚${dest}（残りは控え室）`,
        purpose: "peek",
        candidates,
        min: step.optionalPick ? 0 : max,
        max,
        ordered: false,
      };
    }
    case "recoverByScoreEnergy": {
      // P-014 (174): choose one waiting live card and pay energy equal
      // to its printed score to recover it; choosing none declines.
      // Cards whose score exceeds the active energy are shown but
      // cannot be selected.
      const player = g.players[side];
      const active = player.energy.filter((e) => !e.wait).length;
      const candidates = player.waiting
        .filter((c) => matchesFilter(c.card, step.filter))
        .map((c) => ({
          uid: c.uid,
          card: c.card,
          selectable: (c.card.liveScore ?? 0) <= active,
        }));
      if (candidates.length === 0) return null;
      return {
        kind: "selectCards",
        step,
        title: `控え室の${filterLabel(step.filter)}を1枚選び、そのスコアに等しいエネルギーを支払って手札に加える（支払わない場合は0枚）`,
        purpose: "recover",
        candidates,
        min: 0,
        max: 1,
        ordered: false,
      };
    }
    case "recoverMovedToWaiting": {
      // P-014 (174): choose 1 of the cards moved to the waiting room.
      const player = g.players[side];
      const movedUids = new Set(resolution.context.movedToWaitingUids ?? []);
      const candidates = player.waiting
        .filter((c) => movedUids.has(c.uid))
        .map((c) => ({ uid: c.uid, card: c.card, selectable: true }));
      if (candidates.length === 0) return null;
      return {
        kind: "selectCards",
        step,
        title: "控え室に置かれたカードの中から1枚手札に加える",
        purpose: "recover",
        candidates,
        min: 1,
        max: 1,
        ordered: false,
      };
    }
    case "recover": {
      if (step.to === "liveZone" && p.liveZone.length >= 3) return null;
      const targetSide =
        step.side === "chosen"
          ? (resolution.context.chosenSide ?? side)
          : step.side === "opp"
            ? otherSide(side)
            : side;
      const target = g.players[targetSide];
      const zone =
        step.from === "waiting"
          ? target.waiting
          : step.from === "cheer"
            ? p.cheer
            : step.from === "milled"
              ? resolution.context.milled.filter((c) =>
                  p.waiting.some((w) => w.uid === c.uid),
                )
              : p.success;
      const commonColors = step.commonHeartRef
        ? commonHeartColors(g, side, step.commonHeartRef)
        : null;
      const candidates = zone
        .filter(
          (c) =>
            // このカードを手札に加えてもよい: only the source card.
            !(
              step.from === "cheer" &&
              step.optional &&
              !step.filter &&
              step.to === "hand"
            ) || c.uid === resolution.sourceUid,
        )
        .filter(
          (c) =>
            step.filterGroups
              ? step.filterGroups.some((group) =>
                  matchesRecoverCard(g, resolution, c.card, group.filter),
                )
              : matchesRecoverCard(g, resolution, c.card, step.filter),
        )
        .filter(
          (c) =>
            commonColors === null ||
            c.card.hearts.some((n, i) => n > 0 && commonColors.includes(i)),
        )
        .map((c) => ({ uid: c.uid, card: c.card, selectable: true }));
      // P-014 (173): recover exactly as many as were put into the
      // waiting room; zero placed recovers zero with no prompt.
      const wanted = step.countSameAsDiscarded
        ? resolution.context.discarded.length
        : step.countFormula
          ? resolveCount(g, side, resolution.sourceUid, step.countFormula, resolution.context)
          : step.count;
      if (wanted === 0) return null;
      if (candidates.length === 0) return null;
      // P-009: an exact count that cannot be placed cannot be performed
      // at all (161/166 with fewer than 3 targets place nothing, never
      // a partial stack). No prompt: execution records the failure.
      if (
        !recoverCountFeasible(
          step,
          candidates.map((c) => c.card),
          (card, filter) => matchesRecoverCard(g, resolution, card, filter),
          wanted,
        )
      ) {
        return null;
      }
      const max = Math.min(wanted, candidates.length);
      const zoneLabel =
        step.from === "waiting" || step.from === "milled"
          ? "控え室"
          : step.from === "cheer"
            ? "エール公開カード"
            : "成功ライブ";
      const ownerLabel =
        step.side === "opp"
          ? "相手の"
          : step.side === "chosen"
            ? "選んだプレイヤーの"
            : "";
      const destLabel = step.deckPosition
        ? `デッキの一番上から${step.deckPosition}枚目に置く`
        : step.to === "hand"
          ? "手札に加える"
          : step.to === "deckTop"
            ? `${ownerLabel}デッキの一番上に置く`
            : step.to === "deckBottom"
              ? `${ownerLabel}デッキの一番下に置く`
              : step.to === "waiting"
                ? "控え室に置く"
                : step.to === "success"
                  ? "成功ライブカード置き場に置く"
                  : "ライブカード置き場に表向きで置く";
      const whatLabel = step.filterGroups
        ? step.filterGroups
            .map(
              (group) =>
                `${filterLabel(group.filter)}を${group.upTo ? "最大" : ""}${group.count}枚`,
            )
            .join("と、")
        : step.countSameAsDiscarded
          ? `置いた枚数と同じ${max}枚の${filterLabel(step.filter)}を`
          : `${filterLabel(step.filter)}を${step.upTo || step.optional ? `最大${max}` : max}枚`;
      return {
        kind: "selectCards",
        step,
        title:
          step.chooser === "opp"
            ? `相手は自身の${zoneLabel}から${whatLabel}自身の手札に加える`
            : `${ownerLabel}${zoneLabel}から${whatLabel}${destLabel}`,
        purpose: "recover",
        candidates,
        min: step.upTo || step.optional ? 0 : wanted,
        max,
        // P-014: the opponent chooses their own recovery card.
        ownerSide: step.chooser === "opp" ? otherSide(side) : undefined,
        ordered: Boolean(step.ordered),
        orderHint: step.ordered
          ? step.to === "deckBottom"
            ? "タップした順に積みます。1番目がデッキの一番下（ボトム）、2番目がその上になります。選んだカードをもう一度タップすると取り消せます。"
            : "タップした順に積みます。1番目がデッキの一番上、2番目がその下になります。選んだカードをもう一度タップすると取り消せます。"
          : undefined,
      };
    }
    case "underToWaiting": {
      // P-021 (小泉花陽): choose up to `count` cards from under this
      // member (0 allowed); no cards under it means no prompt and
      // zero follow-up repetitions.
      const self = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
      const under = self?.underCards ?? [];
      if (under.length === 0) return null;
      const max = Math.min(step.count, under.length);
      return {
        kind: "selectCards",
        step,
        title: `このメンバーの下にあるカードを最大${max}枚控え室に置く`,
        purpose: "discard",
        candidates: under.map((c) => ({ uid: c.uid, card: c.card, selectable: true })),
        min: step.upTo ? 0 : max,
        max,
        ordered: false,
      };
    }
    case "successMatchToDeckTop": {
      // P-021 (キセキヒカル): one pick per success-live copy of the
      // same name; the tap order becomes the deck-top order.
      const caps = successNameCaps(g, side, step.ref);
      if (caps.size === 0) return null;
      const candidates = p.waiting
        .filter((c) => c.card.kind === "ライブ" && caps.has(c.card.name))
        .map((c) => ({ uid: c.uid, card: c.card, selectable: true }));
      if (candidates.length === 0) return null;
      const max = Math.min(
        [...caps.values()].reduce((a, b) => a + b, 0),
        candidates.length,
      );
      return {
        kind: "selectCards",
        step,
        title: `成功ライブと同じ名前のライブカードを各1枚まで選び、好きな順番でデッキの一番上に置く`,
        purpose: "recover",
        candidates,
        min: 0,
        max,
        ordered: true,
        orderHint:
          "タップした順に積みます。1番目がデッキの一番上、2番目がその下になります。選んだカードをもう一度タップすると取り消せます。",
      };
    }
    case "repeatOptional":
      return {
        kind: "optional",
        step,
        label: `この手順を繰り返す（あと${step.remaining}回まで）`,
      };
    case "selectLiveCard": {
      const candidates = liveCardsOf(p)
        .filter((slot) => matchesFilter(slot.card, step.filter))
        .map((slot) => ({ uid: slot.uid, card: slot.card, selectable: true }));
      if (candidates.length === 0) return null;
      return {
        kind: "selectCards",
        step,
        title: "ライブカードを1枚選ぶ",
        purpose: "revealChoose",
        candidates,
        min: 1,
        max: 1,
        ordered: false,
      };
    }
    case "selectWaitingForOppChoice": {
      // P-019: hold differently-named waiting-room cards for the
      // opponent's pick. Fewer distinct-named candidates than the
      // count means the selection cannot be performed at all (不発):
      // no prompt, and execution records nothing.
      const candidates = p.waiting
        .filter((c) => matchesFilter(c.card, step.filter))
        .map((c) => ({ uid: c.uid, card: c.card, selectable: true }));
      if (distinctNameCount(candidates.map((c) => c.card)) < step.count) {
        return null;
      }
      return {
        kind: "selectCards",
        step,
        title: `控え室から${filterLabel(step.filter)}を${step.count}枚選ぶ（相手がこのうち1枚を選ぶ）`,
        purpose: "recover",
        candidates,
        min: step.count,
        max: step.count,
        ordered: false,
      };
    }
    case "oppChosenToHand": {
      // P-019: the opponent picks one of the held cards; that card is
      // the one the ability user adds to hand.
      const held = new Set(resolution.context.oppChoiceCandidateUids ?? []);
      const candidates = p.waiting
        .filter((c) => held.has(c.uid))
        .map((c) => ({ uid: c.uid, card: c.card, selectable: true }));
      if (candidates.length === 0) return null;
      return {
        kind: "selectCards",
        step,
        title: "相手は、選ばれたカードのうち1枚を選ぶ",
        purpose: "recover",
        candidates,
        min: 1,
        max: 1,
        ordered: false,
        ownerSide: otherSide(side),
      };
    }
    case "centerPositionChangeBoth": {
      const center = p.stage[1];
      if (!center && !g.players[otherSide(side)].stage[1]) return null;
      if (!center) return null;
      return {
        kind: "selectArea",
        step,
        title: `${center.card.name}を移動させるエリアを選ぶ（相手もセンターを移動）`,
        areas: [0, 2],
        ownerSide: side,
      };
    }
    case "setHeartsColor": {
      if (!step.ref) return null;
      const candidates = memberCandidates(
        g,
        side,
        { kind: "メンバー", ref: step.ref },
        resolution.sourceUid,
      );
      if (candidates.length === 0) return null;
      return {
        kind: "selectMembers",
        step,
        title: "元々持つハートをすべて同じ色にするメンバーを選ぶ",
        purpose: "select",
        candidates,
        min: 1,
        max: 1,
      };
    }
    case "triggerEnterSelfAndOther": {
      // 「ほかの〜メンバー1人を選ぶ」: 候補が2人以上いるときはプレイヤーが選ぶ。
      const candidates = memberCandidates(g, side, { kind: "メンバー" }, resolution.sourceUid, true).filter(
        (c) => refMatches(c.card, step.ref),
      );
      if (candidates.length <= 1) return null;
      return {
        kind: "selectMembers",
        step,
        title: "【登場】能力を発動させるほかのメンバーを選ぶ",
        purpose: "select",
        candidates,
        min: 1,
        max: 1,
      };
    }
    case "putUnderMember": {
      if (resolution.context.pendingUnderCardUids === undefined) {
        const candidates = p.waiting
          .filter((c) => matchesFilter(c.card, step.filter))
          .map((c) => ({ uid: c.uid, card: c.card, selectable: true }));
        if (candidates.length < step.count) return null;
        return {
          kind: "selectCards",
          step,
          title: `メンバーの下に置くカードを${step.count}枚選ぶ`,
          purpose: "recover",
          candidates,
          min: step.count,
          max: step.count,
          ordered: false,
        };
      }
      const candidates = memberCandidates(g, side, { kind: "メンバー" }, resolution.sourceUid);
      if (candidates.length === 0) return null;
      return {
        kind: "selectMembers",
        step,
        title: "選んだカードを下に置くメンバーを選ぶ",
        purpose: "select",
        candidates,
        min: 1,
        max: 1,
      };
    }
    case "revealedChosenToHand": {
      const revealed = resolution.context.revealedDeckCards ?? [];
      const candidates = revealed.map((c) => ({
        uid: c.uid,
        card: c.card,
        selectable: matchesFilter(c.card, step.filter),
      }));
      if (!candidates.some((c) => c.selectable)) return null;
      return {
        kind: "selectCards",
        step,
        title: `公開したカードの中から${filterLabel(step.filter)}を1枚手札に加える`,
        purpose: "revealChoose",
        candidates,
        min: 1,
        max: 1,
        ordered: false,
      };
    }
    case "underEnergyReturn": {
      if (resolution.context.pendingUnderEnergyMemberUid === undefined) {
        const candidates = memberCandidates(g, side, { kind: "メンバー" }, resolution.sourceUid).filter((c) => {
          const member = stageMembersOf(p).find((m) => m.uid === c.uid);
          return (member?.underEnergy?.length ?? 0) > 0;
        });
        if (candidates.length === 0) return null;
        return {
          kind: "selectMembers",
          step,
          title: "下のエネルギーを戻すメンバーを選ぶ",
          purpose: "select",
          candidates,
          min: 1,
          max: 1,
        };
      }
      if (step.mode !== "any") return null;
      const member = stageMembersOf(p).find(
        (m) => m.uid === resolution.context.pendingUnderEnergyMemberUid,
      );
      const max = member?.underEnergy?.length ?? 0;
      if (max === 0) return null;
      return {
        kind: "selectCount",
        step,
        title: `${member?.card.name ?? "メンバー"}の下から戻すエネルギーの枚数を選ぶ`,
        max,
      };
    }
    case "waitMembers":
    case "activateMembers": {
      // すべてのメンバー: applied to every matching member at once,
      // no selection prompt (278/280/282/288).
      if (step.count >= 99) return null;
      const candidates = stateChangeCandidates(g, resolution, step);
      if (candidates.length === 0) return null;
      const max = Math.min(step.count, candidates.length);
      return {
        kind: "selectMembers",
        step,
        title:
          step.type === "waitMembers"
            ? `${step.isCost ? "コストとして" : ""}${step.side === "opp" ? "相手の" : step.side === "both" ? "自分と相手の" : ""}メンバーを${step.upTo ? `最大${max}` : max}人ウェイトにする`
            : `${step.side === "opp" ? "相手の" : ""}メンバーを${step.upTo ? `最大${max}` : max}人アクティブにする`,
        purpose: step.type === "waitMembers" ? "wait" : "activate",
        candidates,
        min: step.upTo ? 0 : max,
        max,
      };
    }
    case "memberToWaiting": {
      const candidates = memberCandidates(
        g,
        side,
        step.filter,
        resolution.sourceUid,
        step.excludeSelf,
      );
      if (candidates.length === 0) return null;
      const max = Math.min(step.count, candidates.length);
      return {
        kind: "selectMembers",
        step,
        title: `${step.isCost ? "コストとして" : ""}メンバーを${max}人ステージから控え室に置く`,
        purpose: "waiting",
        candidates,
        min: max,
        max,
      };
    }
    case "gainHeart":
    case "gainBlade": {
      if (
        step.target !== "ownMember" &&
        step.target !== "sameNameAsDiscarded" &&
        step.target !== "sameGroupAsDiscarded"
      ) {
        return null;
      }
      // P-015: a proportional grant of zero (optional cost paid with
      // zero cards) needs no recipient choice; execution logs 付与なし.
      if (
        step.countFormula &&
        resolveCount(g, side, resolution.sourceUid, step.countFormula, resolution.context) === 0
      ) {
        return null;
      }
      // Consecutive gains share the chosen member, except a P-011
      // paired second gain (selectNew), which chooses again.
      if (resolution.context.lastGainMemberUid && !step.selectNew) return null;
      const candidates = gainMemberCandidates(g, resolution, step);
      if (candidates.length === 0) return null;
      return {
        kind: "selectMembers",
        step,
        title: "ハート／ブレードを得るメンバーを選ぶ",
        purpose: "gain",
        candidates,
        min: 1,
        max: 1,
      };
    }
    case "gainHeartChoice": {
      if (resolution.context.pendingHeartColor === undefined) {
        return { kind: "selectHeart", step, colors: step.colors };
      }
      if (
        step.target === "ownMember" &&
        (!resolution.context.lastGainMemberUid || step.selectNew)
      ) {
        const candidates = gainMemberCandidates(g, resolution, step);
        if (candidates.length === 0) return null;
        return {
          kind: "selectMembers",
          step,
          title: "選んだハートを得るメンバーを選ぶ",
          purpose: "gain",
          candidates,
          min: 1,
          max: 1,
        };
      }
      return null;
    }
    case "positionChangeSelf": {
      const currentArea = p.stage.findIndex((m) => m?.uid === resolution.sourceUid);
      if (currentArea < 0) return null;
      if (step.optional) {
        // Optional position change is offered as an area choice including
        // "stay" via the optional wrapper in the UI prompt title.
      }
      const areas = [0, 1, 2].filter((area) => {
        if (area === currentArea) return false;
        if (step.excludeCenter && area === 1) return false;
        if (step.areaRefs) {
          const occupant = p.stage[area];
          if (!occupant) return false;
          return step.areaRefs.some((ref) => refMatches(occupant.card, ref));
        }
        return true;
      });
      if (areas.length === 0) return null;
      return {
        kind: "selectArea",
        step,
        title: step.optional
          ? "ポジションチェンジするエリアを選ぶ（しない場合は「行わない」）"
          : "ポジションチェンジするエリアを選ぶ",
        areas,
      };
    }
    case "formationChange":
      return { kind: "formation", step };
    case "enterFromHand":
    case "enterFromWaiting": {
      const targetSide: Side =
        step.type === "enterFromWaiting" && step.side === "opp"
          ? otherSide(side)
          : side;
      const target = g.players[targetSide];
      const zone = step.type === "enterFromHand" ? target.hand : target.waiting;
      const removed = resolution.context.removedMember;
      let candidates = zone.filter((c) => matchesFilter(c.card, step.filter));
      if (step.type === "enterFromHand" && step.recoveredOnly) {
        const recoveredUids = new Set(
          resolution.context.recovered.map((c) => c.uid),
        );
        candidates = candidates.filter((c) => recoveredUids.has(c.uid));
      }
      if (step.type === "enterFromWaiting" && step.sameCardAsRemoved) {
        candidates = removed
          ? candidates.filter((c) => c.uid === removed.uid)
          : [];
      }
      if (step.type === "enterFromWaiting" && step.costEqualsRemovedPlus !== undefined) {
        const wanted = removed
          ? (removed.card.cost ?? 0) + step.costEqualsRemovedPlus
          : null;
        candidates =
          wanted === null
            ? []
            : candidates.filter((c) => (c.card.cost ?? -1) === wanted);
      }
      let budgetNote = "";
      if (step.type === "enterFromWaiting" && step.costTotalMax !== undefined) {
        const spent = resolution.context.enteredCostTotal ?? 0;
        const remaining = step.costTotalMax - spent;
        candidates = candidates.filter((c) => (c.card.cost ?? 999) <= remaining);
        budgetNote = `（コスト合計${step.costTotalMax}以下・残り${remaining}）`;
      }
      if (candidates.length === 0) return null;
      let areas = [0, 1, 2].filter((area) => {
        const occupant = target.stage[area];
        return !occupant || occupant.enteredTurn !== g.turn;
      });
      if (step.type === "enterFromWaiting" && step.area === "sourceArea") {
        const sourceArea = resolution.context.sourceArea;
        areas = sourceArea !== undefined && areas.includes(sourceArea) ? [sourceArea] : [];
      }
      if (step.type === "enterFromWaiting" && step.area === "removedArea") {
        areas =
          removed && areas.includes(removed.area) ? [removed.area] : [];
      }
      if (
        (step.type === "enterFromWaiting" && step.area === "empty") ||
        (step.type === "enterFromHand" && step.area === "empty")
      ) {
        areas = areas.filter((area) => !target.stage[area]);
      }
      if (areas.length === 0) return null;
      const waitedNote =
        step.type === "enterFromWaiting" && step.waited ? "ウェイト状態で" : "";
      return {
        kind: "selectEnter",
        step,
        title: `${sideLabel(g, targetSide)}：${step.type === "enterFromHand" ? "手札" : "控え室"}から${waitedNote}登場させるメンバーとエリアを選ぶ${budgetNote}`,
        candidates: candidates.map((c) => ({ uid: c.uid, card: c.card })),
        areas,
        side: targetSide,
        optional:
          step.type === "enterFromWaiting" ? step.upTo : step.optional,
      };
    }
    case "enterSelfFromWaiting": {
      if (!p.waiting.some((c) => c.uid === resolution.sourceUid)) return null;
      const areas = [0, 1, 2].filter((area) => {
        const occupant = p.stage[area];
        return !occupant || occupant.enteredTurn !== g.turn;
      });
      if (areas.length === 0) return null;
      return {
        kind: "selectArea",
        step,
        title: "このカードを登場させるエリアを選ぶ",
        areas,
      };
    }
    case "triggerEnter": {
      const candidates = memberCandidates(
        g,
        side,
        { kind: "メンバー", ref: step.ref },
        resolution.sourceUid,
      ).filter((candidate) =>
        parsedAbilities(candidate.card).some(
          (ability) =>
            ability.triggers.includes("enter") &&
            (ability.oncePerTurn === undefined ||
              abilityUsedCount(g, side, candidate.uid, ability.index) < ability.oncePerTurn),
        ),
      );
      if (candidates.length === 0) return null;
      return {
        kind: "selectMembers",
        step,
        title: "【登場】能力を発動させるメンバーを選ぶ",
        purpose: "triggerEnter",
        candidates,
        min: step.optional ? 0 : 1,
        max: 1,
      };
    }
    case "choosePlayer":
      return { kind: "choosePlayer", step, title: "自分か相手を選ぶ" };
    case "payEnergyVariable": {
      const active = p.energy.filter((e) => !e.wait).length;
      return {
        kind: "selectCount",
        step,
        title: "支払うエネルギーの枚数を選ぶ",
        max: Math.min(active, step.max ?? active),
      };
    }
    case "selectMember": {
      const targetSide = step.side === "opp" ? otherSide(side) : side;
      const candidates = memberCandidates(g, targetSide, step.filter, resolution.sourceUid);
      if (candidates.length === 0) return null;
      return {
        kind: "selectMembers",
        step,
        title: step.side === "opp" ? "相手のメンバー1人を選ぶ" : "メンバー1人を選ぶ",
        purpose: "select",
        candidates,
        min: 1,
        max: 1,
      };
    }
    case "negateMemberAbilities": {
      // P-017: only members that can actually be negated are offered
      // (user ruling). No candidate means the step does nothing.
      const candidates = negatableMemberCandidates(g, resolution, step);
      if (candidates.length === 0) return null;
      return {
        kind: "selectMembers",
        step,
        title: `${step.side === "opp" ? "相手" : "自分"}のメンバー1人の【${step.trigger === "liveStart" ? "ライブ開始時" : "ライブ成功時"}】能力を無効にする対象を選ぶ`,
        purpose: "select",
        candidates,
        min: 1,
        max: 1,
      };
    }
    case "selectMembersUpToDiscarded": {
      // P-015: up to as many members as cards just put into the waiting
      // room; zero placed (or no candidate) chooses nobody, no prompt.
      const candidates = memberCandidates(g, side, step.filter, resolution.sourceUid);
      const max = Math.min(resolution.context.discarded.length, candidates.length);
      if (max === 0) return null;
      return {
        kind: "selectMembers",
        step,
        title: `ハート／ブレードを得るメンバーを最大${max}人選ぶ（控え室に置いた枚数まで）`,
        purpose: "select",
        candidates,
        min: 0,
        max,
      };
    }
    case "declareColor":
      // P-016: same color choice UI as gainHeartChoice; the chosen
      // color is stored by executeStep instead of granting a heart.
      return { kind: "selectHeart", step, colors: [1, 2, 3, 4, 5, 6] };
    case "declareName": {
      const options = declareNameOptions(g, side, step.ref);
      if (options.length === 0) return null;
      return {
        kind: "declare",
        step,
        title: `『${step.ref}』のメンバーの名前を1つ選ぶ`,
        options,
      };
    }
    case "declareNumber": {
      const options = declareNumberOptions(g, side);
      if (options.length === 0) return null;
      return {
        kind: "declare",
        step,
        title: "数を1つ選ぶ",
        options: options.map(String),
      };
    }
    case "chooseRevealedCard": {
      const revealed = resolution.context.revealedDeckCards ?? [];
      const candidates = revealed.map((c) => ({
        uid: c.uid,
        card: c.card,
        selectable: matchesFilter(c.card, step.filter),
      }));
      if (!candidates.some((c) => c.selectable)) return null;
      return {
        kind: "selectCards",
        step,
        title: `公開したカードの中から${filterLabel(step.filter)}を1枚選ぶ`,
        purpose: "revealChoose",
        candidates,
        min: 1,
        max: 1,
        ordered: false,
      };
    }
    case "memberToHand": {
      const candidates = memberCandidates(g, side, step.filter, resolution.sourceUid);
      if (candidates.length === 0) return null;
      const max = Math.min(step.count, candidates.length);
      return {
        kind: "selectMembers",
        step,
        title: `メンバーを${step.optional ? `最大${max}` : max}人手札に戻す`,
        purpose: "waiting",
        candidates,
        min: step.optional ? 0 : max,
        max,
      };
    }
    case "energyUnderMember": {
      const candidates = memberCandidates(
        g,
        side,
        step.ref ? { kind: "メンバー", ref: step.ref } : { kind: "メンバー" },
        resolution.sourceUid,
      ).filter((c) => !step.excludeSelf || c.uid !== resolution.sourceUid);
      if (candidates.length === 0) return null;
      return {
        kind: "selectMembers",
        step,
        title: `${energyUnderFromLabel(step.from)}からエネルギーを下に置くメンバーを選ぶ`,
        purpose: "select",
        candidates,
        min: step.optional ? 0 : 1,
        max: 1,
      };
    }
    case "cannotWaitGrant": {
      const candidates = memberCandidates(g, side, step.filter, resolution.sourceUid);
      if (candidates.length === 0) return null;
      return {
        kind: "selectMembers",
        step,
        title: "相手の効果でウェイトにならないメンバーを選ぶ",
        purpose: "select",
        candidates,
        min: 1,
        max: 1,
      };
    }
    case "positionChangeSelected": {
      if (step.destination === "frontOfSelf" || step.destination === "center") return null;
      const targetSide = step.side === "opp" ? otherSide(side) : side;
      const target = g.players[targetSide];
      const member = stageMembersOf(target).find(
        (m) => m.uid === resolution.context.lastSelectedMemberUid,
      );
      if (!member) return null;
      const current = target.stage.indexOf(member);
      return {
        kind: "selectArea",
        step,
        title: `${member.card.name}を移動させるエリアを選ぶ`,
        areas: [0, 1, 2].filter((area) => area !== current),
      };
    }
    case "putUnderSelf": {
      const zone =
        step.from === "waiting"
          ? p.waiting
          : step.from === "hand"
            ? p.hand
            : step.from === "cheer"
              ? p.cheer
              : p.liveZone.map((slot) => ({ uid: slot.uid, card: slot.card }));
      const candidates = zone
        .filter((c) => matchesFilter(c.card, step.filter))
        .map((c) => ({ uid: c.uid, card: c.card, selectable: true }));
      if (candidates.length === 0) return null;
      const max = Math.min(step.count, candidates.length);
      return {
        kind: "selectCards",
        step,
        title: `このメンバーの下に置くカードを${step.optional ? `最大${max}` : max}枚選ぶ`,
        purpose: "recover",
        candidates,
        min: step.optional ? 0 : max,
        max,
        ordered: false,
      };
    }
    case "discardCheerCards": {
      const candidates = p.cheer
        .filter((c) => matchesFilter(effectiveCheerCard(p, c.card, c.uid), step.filter))
        .map((c) => ({ uid: c.uid, card: c.card, selectable: true }));
      if (candidates.length === 0) return null;
      const max = Math.min(step.count, candidates.length);
      return {
        kind: "selectCards",
        step,
        title: `エール公開カードを${step.upTo || step.optional ? `最大${max}` : max}枚控え室に置く`,
        purpose: "discard",
        candidates,
        min: step.upTo || step.optional ? 0 : max,
        max,
        ordered: false,
      };
    }
    case "peekTopOptionalBottom":
    case "peekTopOptionalWaiting": {
      const targetSide =
        step.side === "chosen" ? (resolution.context.chosenSide ?? side) : side;
      const top = g.players[targetSide].deck[0];
      if (!top) return null;
      return {
        kind: "selectCards",
        step,
        title:
          step.type === "peekTopOptionalBottom"
            ? "デッキの一番上のカードをデッキの一番下に置く場合は選ぶ"
            : "デッキの一番上のカードを控え室に置く場合は選ぶ",
        purpose: "peek",
        candidates: [{ uid: top.uid, card: top.card, selectable: true }],
        min: 0,
        max: 1,
        ordered: false,
      };
    }
    case "revealHand": {
      if (step.count === undefined) return null;
      const candidates = p.hand
        .filter((c) => matchesFilter(c.card, step.filter))
        .map((c) => ({ uid: c.uid, card: c.card, selectable: true }));
      if (candidates.length === 0) return null;
      const max = Math.min(step.count, candidates.length);
      return {
        kind: "selectCards",
        step,
        title: `公開する手札を${max}枚選ぶ`,
        purpose: "peek",
        candidates,
        min: max,
        max,
        ordered: false,
      };
    }
    case "revealHandVariable": {
      const candidates = p.hand
        .filter((c) => matchesFilter(c.card, step.filter))
        .map((c) => ({ uid: c.uid, card: c.card, selectable: true }));
      if (candidates.length === 0) return null;
      return {
        kind: "selectCards",
        step,
        title: "公開する手札のメンバーを好きな枚数選ぶ",
        purpose: "peek",
        candidates,
        min: 0,
        max: candidates.length,
        ordered: false,
      };
    }
    case "enterFromUnderSelf": {
      const self = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
      const candidates = (self?.underCards ?? []).filter((c) =>
        matchesFilter(c.card, step.filter),
      );
      if (candidates.length === 0) return null;
      const areas = [0, 1, 2].filter((area) => {
        const occupant = p.stage[area];
        return !occupant || occupant.enteredTurn !== g.turn;
      });
      if (areas.length === 0) return null;
      return {
        kind: "selectEnter",
        step,
        title: "下にあるカードから登場させるメンバーとエリアを選ぶ",
        candidates: candidates.map((c) => ({ uid: c.uid, card: c.card })),
        areas,
        side,
        optional: step.optional,
      };
    }
    case "enterFromCheer": {
      const candidates = p.cheer.filter((c) =>
        matchesFilter(effectiveCheerCard(p, c.card, c.uid), step.filter),
      );
      if (candidates.length === 0) return null;
      const areas = [0, 1, 2].filter((area) => !p.stage[area]);
      if (areas.length === 0) return null;
      return {
        kind: "selectEnter",
        step,
        title: "エール公開カードから登場させるメンバーとエリアを選ぶ",
        candidates: candidates.map((c) => ({ uid: c.uid, card: c.card })),
        areas,
        side,
        optional: step.optional,
      };
    }
    case "enterFromHandSameCostAsReturned": {
      const cost = resolution.context.returnedMemberCost;
      const candidates = p.hand.filter(
        (c) => refMatches(c.card, step.ref) && (c.card.cost ?? -1) === cost,
      );
      if (candidates.length === 0) return null;
      const areas = [0, 1, 2].filter((area) => {
        const occupant = p.stage[area];
        return !occupant || occupant.enteredTurn !== g.turn;
      });
      if (areas.length === 0) return null;
      return {
        kind: "selectEnter",
        step,
        title: "手札から登場させるメンバーとエリアを選ぶ",
        candidates: candidates.map((c) => ({ uid: c.uid, card: c.card })),
        areas,
        side,
        optional: true,
      };
    }
    case "triggerEnterWaiting": {
      const candidates = p.waiting
        .filter(
          (c) =>
            matchesFilter(c.card, step.filter) &&
            parsedAbilities(c.card).some((ability) => ability.triggers.includes("enter")),
        )
        .map((c) => ({ uid: c.uid, card: c.card, selectable: true }));
      if (candidates.length === 0) return null;
      return {
        kind: "selectCards",
        step,
        title: "【登場】能力を発動させる控え室のカードを選ぶ",
        purpose: "recover",
        candidates,
        min: 1,
        max: 1,
        ordered: false,
      };
    }
    case "borrowDiscardedEnter": {
      // P-018: choosing is only needed when the discarded card holds
      // two or more 【登場】 abilities; zero or one needs no prompt
      // (zero activates nothing, per the user ruling for Kinako).
      const target = borrowTargetOf(resolution, step);
      if (!target.eligible || target.abilities.length <= 1) return null;
      return {
        kind: "choice",
        step,
        options: target.abilities.map((ability) => ({
          label: `【登場】${ability.body}`,
          supported: ability.supported,
        })),
      };
    }
    case "liveCardScoreRequiredDelta": {
      // P-013 (133): the score / required-heart change is fixed to one
      // remaining ライブ中 live card, chosen at resolution time.
      const candidates = liveCardsOf(p).map((slot) => ({
        uid: slot.uid,
        card: slot.card,
        selectable: true,
      }));
      if (candidates.length <= 1) return null;
      return {
        kind: "selectCards",
        step,
        title: "スコアと必要ハートを調整するライブカードを1枚選ぶ",
        purpose: "recover",
        candidates,
        min: 1,
        max: 1,
        ordered: false,
      };
    }
    case "oppDiscardOrGrantScore": {
      const opp = g.players[otherSide(side)];
      if (!opp.hand.some((c) => c.card.kind === "ライブ")) return null;
      return {
        kind: "optional",
        step,
        label: "相手は手札のライブカード1枚を控え室に置く（置かない場合、後続の効果が適用される）",
        // The opponent decides, not the resolving side (269).
        ownerSide: otherSide(side),
      };
    }
    case "liveZoneToDeckTop": {
      const candidates = liveCardsOf(p)
        .filter((slot) => matchesFilter(slot.card, step.filter))
        .map((slot) => ({ uid: slot.uid, card: slot.card, selectable: true }));
      if (candidates.length <= step.count) return null;
      return {
        kind: "selectCards",
        step,
        title: `ライブカード置き場からデッキの一番上に置くカードを${step.count}枚選ぶ`,
        purpose: "recover",
        candidates,
        min: step.count,
        max: step.count,
        ordered: false,
      };
    }
    case "payEnergyOrDiscard": {
      const active = p.energy.filter((e) => !e.wait).length;
      if (active < step.energy) return null;
      return {
        kind: "optional",
        step,
        label: `エネルギー${step.energy}枚を支払う（支払わない場合、手札${step.discard}枚を控え室に置く）`,
      };
    }
    case "discardOrEnergyReturn": {
      // P-022: first the discard-or-return choice (an empty hand forces
      // the return, Q262, so no prompt), then — when both energy states
      // are present — which energy to return (user ruling: any one
      // energy, active or waited, is the player's choice).
      if (
        resolution.context.discardOrReturnChoice === undefined &&
        p.hand.length > 0
      ) {
        return {
          kind: "optional",
          step,
          label: `手札を${step.discard}枚控え室に置く（置かない場合、自分のエネルギー${step.energy}枚をエネルギーデッキに置く）`,
        };
      }
      const hasActive = p.energy.some((e) => !e.wait);
      const hasWaited = p.energy.some((e) => e.wait);
      if (
        hasActive &&
        hasWaited &&
        resolution.context.discardOrReturnEnergyState === undefined
      ) {
        return {
          kind: "choice",
          step,
          options: [
            { label: "アクティブ状態のエネルギーを戻す", supported: true },
            { label: "ウェイト状態のエネルギーを戻す", supported: true },
          ],
        };
      }
      return null;
    }
    case "additionalCostChoice":
      return {
        kind: "choice",
        step,
        options: [
          { label: "手札2枚を控え室に置く", supported: true },
          { label: "『Printemps』のメンバー2人をウェイトにする", supported: true },
        ],
      };
    case "grantScore": {
      if (step.target !== "ownMembersUpTo") return null;
      const candidates = memberCandidates(
        g,
        side,
        step.ref ? { kind: "メンバー", ref: step.ref } : { kind: "メンバー" },
        resolution.sourceUid,
      );
      if (candidates.length === 0) return null;
      const max = Math.min(step.count ?? 1, candidates.length);
      return {
        kind: "selectMembers",
        step,
        title: `スコア+${step.amount}を得るメンバーを最大${max}人選ぶ`,
        purpose: "gain",
        candidates,
        min: 0,
        max,
      };
    }
    default:
      return null;
  }
}

function getCurrentPrompt(g: SoloGame): ResolutionPrompt | null {
  const resolution = g.activeResolution;
  if (!resolution) return null;
  if (resolution.stage === "costDecision") {
    const definition = resolutionDefinition(g, resolution);
    const costConditionOk =
      !definition.costCondition ||
      evaluateCondition(
        g,
        resolution.side,
        resolution.sourceUid,
        resolution.sourceCard,
        definition.costCondition,
        resolution.context,
      );
    const pay = canPayCostSteps(g, resolution.side, resolution.sourceUid, definition.costSteps);
    return {
      kind: "optionalCost",
      canPay: costConditionOk && pay.ok,
      reason: !costConditionOk ? "コストを払えるタイミングではありません" : pay.reason,
    };
  }
  const step = resolution.steps[resolution.stepIndex];
  if (!step) return null;
  return getStepPrompt(g, resolution, step);
}

function abilityLogPrefix(g: SoloGame, resolution: ActiveResolution): string {
  return `${sideLabel(g, resolution.side)}: 「${resolution.sourceCard.name}」【${TRIGGER_LABELS[resolution.trigger]}】`;
}

function takeCards(list: PlayCard[], uids: number[]): PlayCard[] {
  const taken: PlayCard[] = [];
  for (const uid of uids) {
    const idx = list.findIndex((c) => c.uid === uid);
    if (idx >= 0) {
      const card = list.splice(idx, 1)[0];
      if (card) taken.push(card);
    }
  }
  return taken;
}

function applyGainToMember(
  member: StageMember,
  hearts: number[] | null,
  blades: number,
  multiplier: number,
) {
  if (hearts) {
    hearts.forEach((n, i) => {
      // Index 7 is ALL hearts gained by this member.
      if (i <= 7) member.heartBonus[i] = (member.heartBonus[i] ?? 0) + n * multiplier;
    });
  }
  if (blades > 0) member.bladeBonus += blades * multiplier;
}

function executeGainStep(
  g: SoloGame,
  resolution: ActiveResolution,
  step: Extract<EffectStep, { type: "gainHeart" | "gainBlade" | "gainHeartChoice" }>,
  selection: ResolutionSelection | undefined,
) {
  const side = resolution.side;
  const p = g.players[side];
  let multiplier = step.countFormula
    ? resolveCount(g, side, resolution.sourceUid, step.countFormula, resolution.context)
    : 1;
  if ("cap" in step && step.cap !== undefined) multiplier = Math.min(multiplier, step.cap);
  let hearts: number[] | null = null;
  let blades = 0;
  if (step.type === "gainHeart") hearts = step.hearts;
  if (step.type === "gainBlade") blades = step.count;
  if (step.type === "gainHeartChoice") {
    const color = resolution.context.pendingHeartColor ?? selection?.color;
    if (color === undefined) throw new Error("ハートの色を選んでください");
    hearts = [0, 0, 0, 0, 0, 0, 0, 0];
    hearts[color] = step.count;
    resolution.context.pendingHeartColor = undefined;
  }
  const describe = () => {
    const parts: string[] = [];
    if (hearts) {
      hearts.forEach((n, i) => {
        if (n > 0) {
          parts.push(
            i === 7 ? `🌈ALLハート${n * multiplier}` : `${HEART_EMOJI[i]}${n * multiplier}`,
          );
        }
      });
    }
    if (blades > 0) parts.push(`🗡️ブレード+${blades * multiplier}`);
    return parts.join(" ");
  };
  if (multiplier === 0) {
    soloLog(g, `${abilityLogPrefix(g, resolution)}: 条件を満たす数が0のため付与なし`);
    return;
  }
  const target = step.target;
  if (target === "player") {
    if (hearts) {
      hearts.forEach((n, i) => {
        if (i < 7) p.heartBonus[i] = (p.heartBonus[i] ?? 0) + n * multiplier;
        else p.allHeartBonus = (p.allHeartBonus ?? 0) + n * multiplier;
      });
    }
    if (blades > 0) {
      // A live card gaining blade has no stage member to attach to; give it
      // to the center member if present, otherwise log it as no-op.
      const center = p.stage[1] ?? stageMembersOf(p)[0];
      if (center) center.bladeBonus += blades * multiplier;
    }
    soloLog(g, `${abilityLogPrefix(g, resolution)}: ライブ終了時まで${describe()}を得た`);
    return;
  }
  let targets: StageMember[] = [];
  if (target === "self") {
    const self = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
    if (self) targets = [self];
    else if (hearts) {
      hearts.forEach((n, i) => {
        if (i < 7) p.heartBonus[i] = (p.heartBonus[i] ?? 0) + n * multiplier;
        else p.allHeartBonus = (p.allHeartBonus ?? 0) + n * multiplier;
      });
      soloLog(g, `${abilityLogPrefix(g, resolution)}: ライブ終了時まで${describe()}を得た`);
      return;
    }
  } else if (
    target === "ownMember" ||
    target === "sameNameAsDiscarded" ||
    target === "sameGroupAsDiscarded"
  ) {
    // A P-011 paired second gain (selectNew) never falls back to the
    // first member: no selection means no second recipient (partial
    // grant), while the first gain stands.
    const uid =
      selection?.uids?.[0] ??
      (step.selectNew ? undefined : resolution.context.lastGainMemberUid);
    const member = stageMembersOf(p).find((m) => m.uid === uid);
    if (member) {
      targets = [member];
      resolution.context.lastGainMemberUid = member.uid;
    }
  } else if (target === "lastActivatedAndSelf") {
    // P-008 (283): the member(s) this ability actually activated and
    // this member each gain; granted hearts live on the stage member
    // and disappear when it leaves the stage.
    const activatedUids = new Set(
      (latestAction(resolution.context, (a) => a.kind === "activated")?.members ?? [])
        .filter((m) => m.side === side)
        .map((m) => m.uid),
    );
    targets = stageMembersOf(p).filter(
      (m) => activatedUids.has(m.uid) || m.uid === resolution.sourceUid,
    );
  } else if (target === "lastSelected") {
    const uid = resolution.context.lastSelectedMemberUid ?? resolution.context.lastGainMemberUid;
    const member = stageMembersOf(p).find((m) => m.uid === uid);
    if (member) targets = [member];
  } else if (target === "selectedMembers") {
    // P-015: exactly the members chosen by the preceding selection,
    // fixed at resolution time.
    const uids = new Set(resolution.context.selectedMemberUids ?? []);
    targets = stageMembersOf(p).filter((m) => uids.has(m.uid));
  } else if (target === "allRef") {
    targets = stageMembersOf(p).filter((m) => refMatches(m.card, step.ref));
  } else if (target === "allOppMembers") {
    // P-019: every member on the opponent's stage, snapshotted now.
    targets = stageMembersOf(g.players[otherSide(side)]);
  } else if (target === "allMembersBoth") {
    // P-019: every member on both stages, snapshotted now.
    targets = [
      ...stageMembersOf(p),
      ...stageMembersOf(g.players[otherSide(side)]),
    ];
  } else if (target === "allOtherRef") {
    targets = stageMembersOf(p).filter(
      (m) => m.uid !== resolution.sourceUid && refMatches(m.card, step.ref),
    );
  } else if (target === "areaMember") {
    const member = step.area !== undefined ? p.stage[step.area] : null;
    if (member && refMatches(member.card, step.ref)) targets = [member];
  } else if (target === "centerRef") {
    const center = p.stage[1];
    if (center && refMatches(center.card, step.ref)) targets = [center];
  } else if (target === "enteredMembers") {
    targets = stageMembersOf(p).filter(
      (m) =>
        m.enteredTurn === g.turn &&
        !(step.excludeRef && refMatches(m.card, step.excludeRef)),
    );
  } else if (target === "movedMembers") {
    // P-005: members on stage at resolution that actually changed area
    // this turn; a member that only entered is not a moved member.
    targets = stageMembersOf(p).filter(
      (m) => m.movedTurn === g.turn && refMatches(m.card, step.ref),
    );
  } else if (target === "batonEntered") {
    const uid = resolution.context.batonEnteredUid;
    const member = stageMembersOf(p).find((m) => m.uid === uid);
    if (member && (!step.filter || matchesFilter(member.card, step.filter))) {
      targets = [member];
    }
  }
  if (targets.length === 0) {
    soloLog(g, `${abilityLogPrefix(g, resolution)}: 付与対象がいないため効果なし`);
    return;
  }
  for (const member of targets) {
    if (step.type === "gainHeartChoice" && step.setHearts && hearts) {
      const color = hearts.findIndex((n) => n > 0);
      const override = [0, 0, 0, 0, 0, 0, 0];
      if (color >= 0 && color < 7) {
        override[color] = member.card.hearts.reduce((a, b) => a + b, 0);
      }
      member.heartOverride = override;
    } else {
      // ALL hearts gained by a member live on that member
      // (heartBonus[7], counted by ownedHeartsOf) and disappear when
      // it leaves the stage; no player-level copy.
      applyGainToMember(member, hearts, blades, multiplier);
    }
  }
  soloLog(
    g,
    `${abilityLogPrefix(g, resolution)}: ${targets.map((m) => m.card.name).join("、")}はライブ終了時まで${describe()}を得た`,
  );
}

/**
 * P-006 (110/111): when a ライブ中 card's own effect changes its required
 * hearts, record the delta on that card as well as in the player-level
 * aggregate, so per-card reference reads the changed value.
 */
function attributeOwnRequiredDelta(
  g: SoloGame,
  side: Side,
  sourceUid: number,
  hearts: number[],
) {
  const slot = g.players[side].liveZone.find((s) => s.uid === sourceUid);
  if (!slot) return;
  const delta = [...(slot.requiredDelta ?? [0, 0, 0, 0, 0, 0, 0])];
  hearts.forEach((n, i) => {
    if (i < 7) delta[i] = (delta[i] ?? 0) + n;
  });
  slot.requiredDelta = delta;
}

function executeStep(
  g: SoloGame,
  resolution: ActiveResolution,
  step: EffectStep,
  selection: ResolutionSelection | undefined,
) {
  const side = resolution.side;
  const p = g.players[side];
  const prefix = abilityLogPrefix(g, resolution);
  const selectedUids = selection?.uids ?? [];
  switch (step.type) {
    case "draw": {
      const count = resolveCount(g, side, resolution.sourceUid, step.count, resolution.context);
      const sides: Side[] =
        step.side === "both" ? [0, 1] : step.side === "opp" ? [otherSide(side)] : [side];
      // P-007 (208): remember how many were actually drawn. drawCards
      // refreshes mid-draw when the deck runs out and continues, so the
      // actual count can still fall short only when deck+waiting run dry.
      resolution.context.drawnCards = [];
      let drawnAny: PlayCard[] = [];
      for (const s of sides) {
        if (count > 0) {
          const before = g.players[s].hand.length;
          drawCards(g, s, count, `「${resolution.sourceCard.name}」の能力`);
          drawnAny = [...drawnAny, ...g.players[s].hand.slice(before)];
          if (s === side) {
            resolution.context.drawnCards = g.players[s].hand.slice(before);
          }
        }
      }
      resolution.context.previousActionDone = drawnAny.length > 0;
      recordAction(resolution, {
        kind: "draw",
        cards: drawnAny,
        from: "deck",
        to: "hand",
        requested: count,
        done: drawnAny.length > 0,
      });
      if (count === 0) soloLog(g, `${prefix}: ドロー枚数が0のため引かなかった`);
      return;
    }
    case "drawToHandSize": {
      const count = Math.max(0, step.size - p.hand.length);
      const before = p.hand.length;
      if (count > 0) drawCards(g, side, count, `「${resolution.sourceCard.name}」の能力`);
      else soloLog(g, `${prefix}: 手札が${step.size}枚以上のため引かなかった`);
      resolution.context.drawnCards = p.hand.slice(before);
      return;
    }
    case "discardToHandSize": {
      // P-012 (116): hand at or below the size discards nothing, then
      // the following draw still happens.
      const targetSide = step.side === "opp" ? otherSide(side) : side;
      const target = g.players[targetSide];
      const excess = Math.max(0, target.hand.length - step.size);
      const taken = takeCards(target.hand, selectedUids.slice(0, excess));
      target.waiting.push(...taken);
      if (targetSide === side) resolution.context.discarded.push(...taken);
      recordAction(resolution, {
        kind: "discard",
        side: targetSide,
        cards: taken,
        from: "hand",
        to: "waiting",
        requested: excess,
        done: taken.length > 0,
      });
      if (taken.length > 0) {
        fireAutoEvent(g, { type: "handDiscarded", side: targetSide });
        fireAutoEvent(g, {
          type: "cardToWaiting",
          side: targetSide,
          uids: taken.map((c) => c.uid),
        });
      }
      soloLog(
        g,
        taken.length > 0
          ? `${prefix}: ${sideLabel(g, targetSide)}は手札が${step.size}枚になるまで${taken.length}枚（${taken.map((c) => c.card.name).join("、")}）を控え室に置いた`
          : `${prefix}: ${sideLabel(g, targetSide)}の手札は${step.size}枚以下のため控え室に置かなかった`,
      );
      return;
    }
    case "keepHandShuffleBottom": {
      // P-012 (125): keep the chosen cards, shuffle the rest under
      // the deck. Hand at or below the keep count: everything stays,
      // no shuffle (user ruling).
      const targetSide = step.side === "opp" ? otherSide(side) : side;
      const target = g.players[targetSide];
      if (target.hand.length <= step.keep) {
        recordAction(resolution, {
          kind: "handToDeckBottom",
          side: targetSide,
          cards: [],
          from: "hand",
          to: "deckBottom",
          done: false,
        });
        soloLog(
          g,
          `${prefix}: ${sideLabel(g, targetSide)}の手札は${step.keep}枚以下のためすべて残し、シャッフルしなかった`,
        );
        return;
      }
      const keepUids = new Set(selectedUids.slice(0, step.keep));
      const rest = target.hand.filter((c) => !keepUids.has(c.uid));
      target.hand = target.hand.filter((c) => keepUids.has(c.uid));
      target.deck.push(...shuffle(rest));
      resolution.context.movedToDeckBottom.push(...rest);
      recordAction(resolution, {
        kind: "handToDeckBottom",
        side: targetSide,
        cards: rest,
        from: "hand",
        to: "deckBottom",
        done: rest.length > 0,
      });
      soloLog(
        g,
        `${prefix}: ${sideLabel(g, targetSide)}は手札${target.hand.length}枚を残し、残り${rest.length}枚をシャッフルしてデッキの下に置いた`,
      );
      return;
    }
    case "recoverBatonSource": {
      // P-012 (120/123): the baton source card itself, if it is still
      // in the waiting room. Several sources: the player chooses one
      // matching card (prompt candidates are exactly those).
      const sourceUids = new Set(
        batonSourcesOf(g, side, resolution.sourceUid, resolution.context).map(
          (source) => source.uid,
        ),
      );
      const validUids = selectedUids.filter((uid) => {
        const card = p.waiting.find((c) => c.uid === uid);
        return card !== undefined && sourceUids.has(uid) && matchesFilter(card.card, step.filter);
      });
      const taken = takeCards(p.waiting, validUids.slice(0, step.count));
      recordAction(resolution, {
        kind: "recover",
        cards: taken,
        from: "waiting",
        to: step.to === "hand" ? "hand" : "under",
        requested: step.count,
        done: taken.length > 0,
      });
      if (taken.length === 0) {
        soloLog(g, `${prefix}: このバトンタッチで控え室に置かれた対象カードがなかった`);
        return;
      }
      if (step.to === "hand") {
        p.hand.push(...taken);
        resolution.context.recovered.push(...taken);
        soloLog(
          g,
          `${prefix}: このバトンタッチで控え室に置かれた「${taken.map((c) => c.card.name).join("」「")}」を手札に加えた`,
        );
        for (const card of taken) {
          fireAutoEvent(g, { type: "recoveredToHand", side, uid: card.uid, card: card.card });
        }
      } else {
        const self = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
        if (!self) {
          p.waiting.push(...taken);
          soloLog(g, `${prefix}: このメンバーがステージにいないため、下に置かなかった`);
          return;
        }
        if (!self.underCards) self.underCards = [];
        self.underCards.push(...taken);
        soloLog(
          g,
          `${prefix}: このバトンタッチで控え室に置かれた「${taken.map((c) => c.card.name).join("」「")}」を${self.card.name}の下に置いた`,
        );
      }
      return;
    }
    case "selfUnderBatonEntered": {
      // P-012 (122): under the member that entered by this baton; if
      // it has left the stage (not expected in current play), nothing
      // happens and this card stays in the waiting room.
      const entered = stageMembersOf(p).find(
        (m) => m.uid === resolution.context.batonEnteredUid,
      );
      const selfCard = p.waiting.find((c) => c.uid === resolution.sourceUid);
      if (!entered || !selfCard) {
        recordAction(resolution, { kind: "under", cards: [], done: false });
        soloLog(
          g,
          `${prefix}: そのバトンタッチで登場したメンバーがステージにいないため、下に置かなかった`,
        );
        return;
      }
      const taken = takeCards(p.waiting, [selfCard.uid]);
      if (!entered.underCards) entered.underCards = [];
      entered.underCards.push(...taken);
      recordAction(resolution, {
        kind: "under",
        cards: taken,
        from: "waiting",
        to: "under",
        done: taken.length > 0,
      });
      soloLog(
        g,
        `${prefix}: 「${resolution.sourceCard.name}」をそのバトンタッチで登場した${entered.card.name}の下に置いた`,
      );
      return;
    }
    case "discard":
    case "handToDeckBottom":
    case "handToDeckTop": {
      const targetSide = step.side === "opp" ? otherSide(side) : side;
      const target = g.players[targetSide];
      // P-014 (175): an exact optional discard below the specified
      // number is not performed at all. (173): the discard is capped
      // at the number recoverable in the same count, even if a
      // selection somehow bypasses the prompt limit.
      let discardUids = selectedUids;
      if (step.type === "discard" && step.exact && selectedUids.length < step.count) {
        discardUids = [];
      }
      if (step.type === "discard" && step.capByWaitingFilter) {
        const cap = target.waiting.filter((c) =>
          matchesFilter(c.card, step.capByWaitingFilter),
        ).length;
        discardUids = discardUids.slice(0, cap);
      }
      const taken = takeCards(
        target.hand,
        step.type === "discard" ? discardUids : selectedUids,
      );
      if (step.type === "discard") {
        target.waiting.push(...taken);
        resolution.context.discarded.push(...taken);
        recordAction(resolution, {
          kind: "discard",
          side: targetSide,
          cards: taken,
          from: "hand",
          to: "waiting",
          requested: step.countFormula
            ? resolveCount(g, side, resolution.sourceUid, step.countFormula, resolution.context)
            : step.count,
          done: taken.length > 0,
        });
        if (taken.length > 0) {
          fireAutoEvent(g, { type: "handDiscarded", side: targetSide });
          fireAutoEvent(g, {
            type: "cardToWaiting",
            side: targetSide,
            uids: taken.map((c) => c.uid),
          });
        }
        if (taken.length > 0) {
          soloLog(
            g,
            `${prefix}: ${sideLabel(g, targetSide)}は手札${taken.length}枚（${taken.map((c) => c.card.name).join("、")}）を控え室に置いた`,
          );
        } else if (step.exact) {
          soloLog(
            g,
            `${prefix}: 手札を${step.count}枚控え室に置けないため、行わなかった`,
          );
        }
      } else if (step.type === "handToDeckTop") {
        target.deck.unshift(...taken);
        resolution.context.movedToDeckTop.push(...taken);
        recordAction(resolution, {
          kind: "handToDeckTop",
          side: targetSide,
          cards: taken,
          from: "hand",
          to: "deckTop",
          requested: step.count,
          done: taken.length > 0,
        });
        if (taken.length > 0) {
          soloLog(g, `${prefix}: ${sideLabel(g, targetSide)}は手札${taken.length}枚をデッキの一番上に置いた`);
        }
      } else {
        target.deck.push(...taken);
        resolution.context.movedToDeckBottom.push(...taken);
        recordAction(resolution, {
          kind: "handToDeckBottom",
          side: targetSide,
          cards: taken,
          from: "hand",
          to: "deckBottom",
          requested: step.count,
          done: taken.length > 0,
        });
        if (taken.length > 0) {
          soloLog(g, `${prefix}: ${sideLabel(g, targetSide)}は手札${taken.length}枚をデッキの一番下に置いた`);
        }
      }
      return;
    }
    case "mill": {
      const millCount = resolveCount(g, side, resolution.sourceUid, step.count, resolution.context);
      const sides: Side[] =
        step.side === "both" ? [side, otherSide(side)] : step.side === "opp" ? [otherSide(side)] : [side];
      let ownMilled: PlayCard[] = [];
      for (const millSide of sides) {
        const target = g.players[millSide];
        const milled: PlayCard[] = [];
        for (let i = 0; i < millCount; i += 1) {
          if (target.deck.length === 0) {
            if (!refreshDeck(g, millSide, "デッキが尽きたため")) break;
          }
          const card = step.from === "bottom" ? target.deck.pop() : target.deck.shift();
          if (!card) break;
          milled.push(card);
          target.waiting.push(card);
        }
        for (const card of milled) {
          fireAutoEvent(g, { type: "deckToWaiting", side: millSide, uid: card.uid, card: card.card });
        }
        if (milled.length > 0) {
          fireAutoEvent(g, { type: "cardToWaiting", side: millSide, uids: milled.map((c) => c.uid) });
          if (resolution.trigger === "liveSuccess" && millSide === side) {
            fireAutoEvent(g, { type: "millByLiveSuccess", side });
          }
        }
        if (millSide === side) ownMilled = milled;
        recordAction(resolution, {
          kind: "mill",
          side: millSide,
          cards: milled,
          from: "deck",
          to: "waiting",
          requested: millCount,
          done: milled.length > 0,
        });
        soloLog(
          g,
          `${prefix}: ${sideLabel(g, millSide)}はデッキの${step.from === "bottom" ? "下" : "上"}から${milled.length}枚（${milled.map((c) => c.card.name).join("、") || "なし"}）を控え室に置いた`,
        );
      }
      resolution.context.milled = ownMilled;
      resolution.context.previousActionDone = ownMilled.length > 0;
      return;
    }
    case "underToWaiting": {
      // P-021 (小泉花陽): the chosen cards under this member move to
      // the waiting room; the recorded to-waiting action is what the
      // following per-card repetition counts (0 placed = 0 repeats).
      const self = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
      const under = self?.underCards ?? [];
      const wanted = step.upTo ? step.count : Math.min(step.count, under.length);
      const validUids = selectedUids.filter((uid) => under.some((c) => c.uid === uid));
      const taken =
        self && validUids.length <= wanted
          ? takeCards(under, validUids)
          : [];
      if (taken.length > 0) {
        p.waiting.push(...taken);
      }
      recordAction(resolution, {
        kind: "underToWaiting",
        cards: taken,
        from: "under",
        to: "waiting",
        requested: step.upTo ? undefined : step.count,
        done: taken.length > 0,
      });
      if (taken.length > 0) {
        fireAutoEvent(g, {
          type: "cardToWaiting",
          side,
          uids: taken.map((c) => c.uid),
        });
        soloLog(
          g,
          `${prefix}: このメンバーの下にあるカード${taken.length}枚（${taken.map((c) => c.card.name).join("、")}）を控え室に置いた`,
        );
      } else {
        soloLog(g, `${prefix}: このメンバーの下にあるカードを控え室に置かなかった`);
      }
      return;
    }
    case "successMatchToDeckTop": {
      // P-021 (キセキヒカル): per-name caps from the success-live
      // zone are enforced again here (one pick per success copy of
      // that name); over-cap picks in the selection are skipped in
      // tap order. First selected becomes the deck top.
      const caps = successNameCaps(g, side, step.ref);
      const used = new Map<string, number>();
      const validUids: number[] = [];
      for (const uid of selectedUids) {
        const card = p.waiting.find((c) => c.uid === uid);
        if (!card || card.card.kind !== "ライブ") continue;
        const cap = caps.get(card.card.name) ?? 0;
        const soFar = used.get(card.card.name) ?? 0;
        if (soFar >= cap) continue;
        used.set(card.card.name, soFar + 1);
        validUids.push(uid);
      }
      const taken = takeCards(p.waiting, validUids);
      recordAction(resolution, {
        kind: "recover",
        cards: taken,
        from: "waiting",
        to: "deckTop",
        done: taken.length > 0,
      });
      if (taken.length === 0) {
        soloLog(g, `${prefix}: デッキの上に置くカードを選ばなかった`);
        return;
      }
      p.deck.unshift(...taken);
      resolution.context.movedToDeckTop.push(...taken);
      fireAutoEvent(g, { type: "waitingToDeck", side });
      soloLog(
        g,
        `${prefix}: ${taken.length}枚（上から${taken.map((c) => c.card.name).join("、")}）をデッキの一番上に置いた`,
      );
      return;
    }
    case "peek": {
      const targetSide =
        step.side === "chosen" ? (resolution.context.chosenSide ?? side) : side;
      const target = g.players[targetSide];
      const count = resolveCount(g, side, resolution.sourceUid, step.count, resolution.context);
      const top = step.fromBottom
        ? target.deck.slice(Math.max(0, target.deck.length - count))
        : target.deck.slice(0, count);
      const topUids = new Set(top.map((c) => c.uid));
      if (targetSide === 0) g.logLooked = top.map(cardRefOf);
      const picked = takeCards(target.deck, selectedUids.filter((uid) => topUids.has(uid)));
      const rest = takeCards(
        target.deck,
        top.map((c) => c.uid).filter((uid) => !selectedUids.includes(uid)),
      );
      if (step.action === "reorderTop" || step.action === "searchRestTop") {
        if (step.action === "searchRestTop") {
          p.hand.push(...picked);
          resolution.context.recovered.push(...picked);
          target.deck.unshift(...rest);
        } else {
          target.deck.unshift(...picked);
          target.waiting.push(...rest);
          milledToWaiting(g, targetSide, rest);
        }
        soloLog(
          g,
          `${prefix}: デッキ上${top.length}枚を見て処理した`,
        );
      } else if (step.action === "reorderAllTop") {
        target.deck.unshift(...picked);
        soloLog(g, `${prefix}: デッキ上${top.length}枚を好きな順番でデッキの上に置いた`);
      } else if (step.action === "reorderTopBottom") {
        target.deck.unshift(...picked);
        target.deck.push(...rest);
        resolution.context.movedToDeckBottom.push(...rest);
        soloLog(
          g,
          `${prefix}: デッキ上${top.length}枚を見て、${picked.length}枚を上に、${rest.length}枚を下に置いた`,
        );
      } else if (step.action === "handTopWaiting") {
        const handCard = picked[0];
        const topCard = picked[1];
        if (handCard) {
          p.hand.push(handCard);
          resolution.context.recovered.push(handCard);
        }
        if (topCard) target.deck.unshift(topCard);
        target.waiting.push(...rest);
        milledToWaiting(g, targetSide, rest);
        soloLog(g, `${prefix}: デッキ上${top.length}枚を見て、手札・デッキ上・控え室に置いた`);
      } else if (step.action === "searchUnderSelf") {
        const self = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
        if (self) {
          if (!self.underCards) self.underCards = [];
          self.underCards.push(...picked);
          resolution.context.underCardUid = picked[0]?.uid;
          resolution.context.previousActionDone = picked.length > 0;
        } else {
          p.hand.push(...picked);
        }
        target.waiting.push(...rest);
        milledToWaiting(g, targetSide, rest);
        soloLog(g, `${prefix}: デッキ上${top.length}枚を見て、${picked.length}枚を下に置いた`);
      } else if (step.action === "searchEnterOrHand") {
        const card = picked[0];
        const area = selection?.area;
        target.waiting.push(...rest);
        milledToWaiting(g, targetSide, rest);
        if (card && area !== undefined) {
          enterMemberToStage(g, side, card, area, false, { from: "deck" });
          soloLog(g, `${prefix}: 「${card.card.name}」を${AREA_NAMES[area]}に登場させた`);
        } else if (card) {
          p.hand.push(card);
          resolution.context.recovered.push(card);
          soloLog(g, `${prefix}: 「${card.card.name}」を手札に加えた`);
        }
      } else {
        p.hand.push(...picked);
        target.waiting.push(...rest);
        milledToWaiting(g, targetSide, rest);
        resolution.context.recovered.push(...picked);
        soloLog(
          g,
          `${prefix}: デッキ${step.fromBottom ? "下" : "上"}${top.length}枚を見て、${picked.length > 0 ? `「${picked.map((c) => c.card.name).join("」「")}」を手札に加え、` : "手札に加えず、"}残り${rest.length}枚を控え室に置いた`,
        );
      }
      return;
    }
    case "recover": {
      const targetSide =
        step.side === "chosen"
          ? (resolution.context.chosenSide ?? side)
          : step.side === "opp"
            ? otherSide(side)
            : side;
      const target = g.players[targetSide];
      const zone =
        step.from === "waiting"
          ? target.waiting
          : step.from === "cheer"
            ? p.cheer
            : step.from === "milled"
              ? p.waiting
              : p.success;
      // The cheer-revealed source card returning to hand has no selection.
      const uids =
        selectedUids.length > 0
          ? selectedUids
          : step.from === "cheer" &&
              step.optional &&
              !step.filter &&
              step.to === "hand"
            ? [resolution.sourceUid]
            : [];
      const chosen = uids
        .map((uid) => zone.find((c) => c.uid === uid))
        .filter((c): c is PlayCard => Boolean(c));
      // P-009: the specified count must be placed in full or not at
      // all. An exact placement with too few targets, a partial
      // selection, a duplicate name, or one card filling two
      // categories performs nothing (zero is only the up-to/optional
      // decline). Cards stay where they were.
      const wanted = step.countSameAsDiscarded
        ? resolution.context.discarded.length
        : step.countFormula
          ? resolveCount(g, side, resolution.sourceUid, step.countFormula, resolution.context)
          : step.count;
      const countOk = step.filterGroups
        ? chosen.length <= wanted &&
          (step.upTo || chosen.length === wanted)
        : step.upTo
          ? chosen.length <= wanted
          : chosen.length === wanted ||
            (step.optional === true && chosen.length === 0);
      const valid =
        chosen.length === uids.length &&
        countOk &&
        recoverSelectionValid(step, chosen.map((c) => c.card), (card, filter) =>
          matchesRecoverCard(g, resolution, card, filter),
        );
      const taken = valid ? takeCards(zone, uids) : [];
      recordAction(resolution, {
        kind: "recover",
        side: targetSide,
        cards: taken,
        from: step.from,
        to: step.to,
        requested: step.upTo ? undefined : wanted,
        done: taken.length > 0,
      });
      if (taken.length === 0) {
        soloLog(
          g,
          step.countSameAsDiscarded && wanted === 0
            ? `${prefix}: 控え室に置いたカードが0枚のため、回収しなかった`
            : step.upTo || step.optional
              ? `${prefix}: カードを置かなかった`
              : `${prefix}: 指定された枚数を処理できないため、行わなかった`,
        );
        return;
      }
      resolution.context.recovered.push(...taken);
      resolution.context.previousActionDone = taken.length > 0;
      if (step.from === "cheer") fireAutoEvent(g, { type: "cheerCardMoved", side });
      if (step.to === "hand") {
        target.hand.push(...taken);
        soloLog(g, `${prefix}: 「${taken.map((c) => c.card.name).join("」「")}」を手札に加えた`);
        for (const card of taken) {
          fireAutoEvent(g, { type: "recoveredToHand", side: targetSide, uid: card.uid, card: card.card });
        }
      } else if (step.deckPosition) {
        // P-009 (162): 上からN枚目. The chosen card is already held
        // out of the waiting room, so a refresh fills only the gap
        // above the position and keeps the existing deck-top order.
        // If deck + waiting room still cannot reach the position, the
        // card goes as low as possible (the deck bottom), matching
        // the existing insert-at-position handling.
        const above = step.deckPosition - 1;
        if (target.deck.length < above && target.waiting.length > 0) {
          refreshDeck(g, targetSide, "デッキの上から置く位置に足りないため");
        }
        const index = Math.min(above, target.deck.length);
        target.deck.splice(index, 0, ...taken);
        resolution.context.movedToDeckTop.push(...taken);
        soloLog(
          g,
          `${prefix}: 「${taken.map((c) => c.card.name).join("」「")}」をデッキの上から${index + 1}枚目に置いた`,
        );
        if (step.from === "waiting") fireAutoEvent(g, { type: "waitingToDeck", side: targetSide });
      } else if (step.to === "deckTop") {
        // Ordered: the first selected card is the top-most.
        target.deck.unshift(...taken);
        resolution.context.movedToDeckTop.push(...taken);
        soloLog(
          g,
          `${prefix}: ${taken.length}枚（上から${taken.map((c) => c.card.name).join("、")}）をデッキの一番上に置いた`,
        );
        if (step.from === "waiting") fireAutoEvent(g, { type: "waitingToDeck", side: targetSide });
      } else if (step.to === "deckBottom") {
        // P-009: ordered placement stacks in selection order — the
        // first selected card is the bottom-most (deck bottom), the
        // next sits on top of it. The deck array is top-first, so the
        // selected order is reversed when appending.
        const stacked = step.shuffle
          ? shuffle(taken)
          : step.ordered
            ? [...taken].reverse()
            : taken;
        target.deck.push(...stacked);
        resolution.context.movedToDeckBottom.push(...taken);
        soloLog(
          g,
          `${prefix}: ${taken.length}枚（下から${taken.map((c) => c.card.name).join("、")}）をデッキの一番下に置いた`,
        );
        if (step.from === "waiting") fireAutoEvent(g, { type: "waitingToDeck", side: targetSide });
      } else if (step.to === "waiting") {
        target.waiting.push(...taken);
        fireAutoEvent(g, {
          type: "cardToWaiting",
          side: targetSide,
          uids: taken.map((c) => c.uid),
        });
        soloLog(g, `${prefix}: 「${taken.map((c) => c.card.name).join("」「")}」を控え室に置いた`);
      } else if (step.to === "success") {
        target.success.push(...taken);
        soloLog(g, `${prefix}: 「${taken.map((c) => c.card.name).join("」「")}」を成功ライブカード置き場に置いた`);
      } else {
        for (const card of taken) {
          if (p.liveZone.length < 3) {
            p.liveZone.push({ uid: card.uid, card: card.card, faceUp: true });
            recordLiveZonePlaced(g, side, [card], {
              side,
              card: resolution.sourceCard,
            });
          } else {
            p.waiting.push(card);
          }
        }
        soloLog(g, `${prefix}: 「${taken.map((c) => c.card.name).join("」「")}」をライブカード置き場に表向きで置いた`);
      }
      return;
    }
    case "gainHeart":
    case "gainBlade":
    case "gainHeartChoice":
      executeGainStep(g, resolution, step, selection);
      return;
    case "score": {
      let amount = step.amount;
      if (step.countFormula) {
        amount =
          step.amount *
          resolveCount(g, side, resolution.sourceUid, step.countFormula, resolution.context);
      }
      if (step.cap !== undefined) {
        amount = Math.sign(amount) * Math.min(Math.abs(amount), step.cap);
      }
      if (step.target === "card") {
        const slot = p.liveZone.find((s) => s.uid === resolution.sourceUid);
        if (slot) slot.grantedScore = (slot.grantedScore ?? 0) + amount;
        else p.scoreBonus += amount;
      } else {
        p.scoreBonus += amount;
      }
      soloLog(
        g,
        `${prefix}: ライブの合計スコアを${amount >= 0 ? "+" : ""}${amount}した（修正合計${p.scoreBonus >= 0 ? "+" : ""}${p.scoreBonus}）`,
      );
      return;
    }
    case "waitMembers":
    case "activateMembers": {
      // P-008: targets are read now and applied simultaneously. A
      // count>=99 step has no prompt: every matching member is a
      // target. Members already in the target state do not change and
      // are not recorded as これにより…した.
      const memberSides: Array<{ member: StageMember; memberSide: Side }> =
        selection?.uids === undefined && step.count >= 99
          ? stateChangeCandidates(g, resolution, step).flatMap((c) => {
              const member = g.players[c.side].stage[c.area];
              return member ? [{ member, memberSide: c.side }] : [];
            })
          : ([side, otherSide(side)] as Side[]).flatMap((memberSide) =>
              stageMembersOf(g.players[memberSide])
                .filter((m) => selectedUids.includes(m.uid))
                .map((member) => ({ member, memberSide })),
            );
      const members = memberSides.map((entry) => entry.member);
      const actuallyWaited: Array<{ member: StageMember; memberSide: Side }> = [];
      const actuallyActivated: Array<{ member: StageMember; memberSide: Side }> = [];
      for (const entry of memberSides) {
        const member = entry.member;
        if (step.type === "waitMembers") {
          if (member.wait) continue;
          if (
            entry.memberSide !== side &&
            (member.cannotWaitByOpp || hasConstantKind(member.card, "cannotWaitByOpp"))
          ) {
            soloLog(g, `${prefix}: ${member.card.name}は相手の効果でウェイトにならなかった`);
            continue;
          }
          member.wait = true;
          actuallyWaited.push(entry);
          if (step.skipNextActive) member.skipNextActive = true;
        } else {
          // P-017: effect-driven activation is blocked this turn.
          if (effectActivateBlocked(g)) continue;
          if (member.wait) actuallyActivated.push(entry);
          member.wait = false;
        }
      }
      if (step.type === "activateMembers") {
        // P-005: only members that actually changed wait -> active, with
        // the effect's source card (kind does not matter, property does).
        for (const entry of actuallyActivated) {
          recordTurnEvent(g, {
            type: "activatedMember",
            side: entry.memberSide,
            uid: entry.member.uid,
            card: entry.member.card,
            sourceSide: side,
            sourceCard: resolution.sourceCard,
          });
        }
        recordAction(resolution, {
          kind: "activated",
          members: actuallyActivated.map((entry) => ({
            uid: entry.member.uid,
            card: entry.member.card,
            side: entry.memberSide,
            toArea: g.players[entry.memberSide].stage.indexOf(entry.member),
          })),
          requested: step.count >= 99 ? members.length : step.count,
          done: actuallyActivated.length > 0,
        });
      } else {
        recordAction(resolution, {
          kind: "waited",
          members: actuallyWaited.map((entry) => ({
            uid: entry.member.uid,
            card: entry.member.card,
            side: entry.memberSide,
            toArea: g.players[entry.memberSide].stage.indexOf(entry.member),
          })),
          requested: step.count >= 99 ? members.length : step.count,
          done: actuallyWaited.length > 0,
        });
      }
      for (const entry of actuallyWaited) {
        resolution.context.lastWaitedUid = entry.member.uid;
        fireAutoEvent(g, {
          type: "memberWaited",
          side: entry.memberSide,
          uid: entry.member.uid,
          card: entry.member.card,
          bySide: side,
          byRef: resolution.sourceCard.groupName,
        });
      }
      if (members.length === 1) {
        resolution.context.lastSelectedMemberUid = members[0]?.uid;
      }
      const changed =
        step.type === "waitMembers" ? actuallyWaited.length : actuallyActivated.length;
      const activateBlocked =
        step.type === "activateMembers" && effectActivateBlocked(g) && members.length > 0;
      soloLog(
        g,
        activateBlocked
          ? `${prefix}: ${members.map((m) => m.card.name).join("、")}は効果ではアクティブにならなかった`
          : `${prefix}: ${members.length > 0 ? members.map((m) => m.card.name).join("、") : "対象なし"}を${step.type === "waitMembers" ? "ウェイト" : "アクティブ"}にした${members.length > 0 && changed === 0 ? "（状態変化なし）" : ""}${step.type === "waitMembers" && step.skipNextActive && actuallyWaited.length > 0 ? "（次のアクティブフェイズにアクティブしない）" : ""}`,
      );
      return;
    }
    case "energyPlace": {
      const sides: Side[] =
        step.side === "both" ? [0, 1] : step.side === "opp" ? [otherSide(side)] : [side];
      for (const s of sides) {
        const target = g.players[s];
        let placed = 0;
        const placeCount = resolveCount(g, side, resolution.sourceUid, step.count, resolution.context);
        for (let i = 0; i < placeCount; i += 1) {
          const top = target.energyDeck.shift();
          if (!top) break;
          target.energy.push({
            uid: top.uid,
            card: top.card,
            wait: step.wait,
            skipNextActive: step.skipNextActive,
          });
          placed += 1;
        }
        soloLog(
          g,
          `${prefix}: ${sideLabel(g, s)}はエネルギーを${placed}枚${step.wait ? "ウェイト" : "アクティブ"}状態で置いた（計${target.energy.length}枚）`,
        );
        if (placed > 0) {
          fireAutoEvent(g, {
            type: "energyPlaced",
            side: s,
            bySide: side,
            byRef: resolution.sourceCard.groupName,
          });
        }
      }
      return;
    }
    case "energyActivate": {
      const count =
        step.count === "all"
          ? p.energy.length
          : resolveCount(g, side, resolution.sourceUid, step.count, resolution.context);
      let activated = 0;
      for (const energy of p.energy) {
        if (activated >= count) break;
        if (energy.wait) {
          energy.wait = false;
          activated += 1;
          // P-005 (090): actual wait -> active by this effect's source.
          recordTurnEvent(g, {
            type: "activatedEnergy",
            side,
            uid: energy.uid,
            card: energy.card,
            sourceSide: side,
            sourceCard: resolution.sourceCard,
          });
        }
      }
      // Only energy that actually changed state counts as activated.
      recordAction(resolution, {
        kind: "activatedEnergy",
        requested: count,
        done: activated > 0,
      });
      soloLog(g, `${prefix}: エネルギーを${activated}枚アクティブにした`);
      return;
    }
    case "energyReturn": {
      let returned = 0;
      const ordered = [...p.energy].sort((a, b) => Number(b.wait) - Number(a.wait));
      for (const slot of ordered) {
        if (returned >= step.count) break;
        const idx = p.energy.findIndex((e) => e.uid === slot.uid);
        if (idx >= 0) {
          p.energy.splice(idx, 1);
          p.energyDeck.unshift({ uid: slot.uid, card: slot.card });
          returned += 1;
          // P-005 (097): energy area -> energy deck, reason irrelevant.
          recordTurnEvent(g, {
            type: "energyToEnergyDeck",
            side,
            uid: slot.uid,
            card: slot.card,
            sourceSide: side,
            sourceCard: resolution.sourceCard,
          });
        }
      }
      recordAction(resolution, {
        kind: "energyReturn",
        requested: step.count,
        done: returned > 0,
      });
      // 061: そうしたとき only counts when energy actually went back.
      resolution.context.previousActionDone = returned > 0;
      soloLog(g, `${prefix}: エネルギーを${returned}枚エネルギーデッキに戻した`);
      if (returned > 0) fireAutoEvent(g, { type: "energyReturned", side });
      return;
    }
    case "payEnergy": {
      let left = step.count;
      for (const energy of p.energy) {
        if (left <= 0) break;
        if (!energy.wait) {
          energy.wait = true;
          left -= 1;
        }
      }
      if (left > 0) throw new Error("エネルギーが足りません");
      recordAction(resolution, { kind: "payEnergy", requested: step.count, done: true });
      soloLog(g, `${prefix}: エネルギーを${step.count}枚支払った`);
      return;
    }
    case "waitSelf": {
      const member = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
      if (!member || member.wait) throw new Error("このメンバーはウェイトにできません");
      member.wait = true;
      if (step.skipNextActive) member.skipNextActive = true;
      resolution.context.lastWaitedUid = member.uid;
      recordAction(resolution, {
        kind: "waited",
        members: [{ uid: member.uid, card: member.card, side, toArea: p.stage.indexOf(member) }],
        done: true,
      });
      soloLog(g, `${prefix}: ${member.card.name}をウェイトにした`);
      fireAutoEvent(g, {
        type: "memberWaited",
        side,
        uid: member.uid,
        card: member.card,
        bySide: side,
        byRef: resolution.sourceCard.groupName,
      });
      return;
    }
    case "activateSelf": {
      const member = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
      if (member) {
        // P-017: effect-driven activation is blocked this turn.
        if (effectActivateBlocked(g)) {
          recordAction(resolution, { kind: "activated", members: [], done: false });
          soloLog(g, `${prefix}: ${member.card.name}は効果ではアクティブにならなかった`);
          return;
        }
        const wasWaited = member.wait;
        member.wait = false;
        if (wasWaited) {
          recordTurnEvent(g, {
            type: "activatedMember",
            side,
            uid: member.uid,
            card: member.card,
            sourceSide: side,
            sourceCard: resolution.sourceCard,
          });
        }
        recordAction(resolution, {
          kind: "activated",
          members: wasWaited
            ? [{ uid: member.uid, card: member.card, side, toArea: p.stage.indexOf(member) }]
            : [],
          done: wasWaited,
        });
        soloLog(g, `${prefix}: ${member.card.name}をアクティブにした`);
      }
      return;
    }
    case "selfToWaiting": {
      const area = p.stage.findIndex((m) => m?.uid === resolution.sourceUid);
      const member = area >= 0 ? p.stage[area] : null;
      if (!member) throw new Error("このメンバーはステージにいません");
      p.stage[area] = null;
      releaseUnderCards(p, member);
      clearUsedAbilities(p, member.uid);
      p.waiting.push({ uid: member.uid, card: member.card });
      resolution.context.removedMember = { uid: member.uid, card: member.card, area };
      soloLog(g, `${prefix}: ${member.card.name}をステージから控え室に置いた`);
      enqueueStageLeave(g, side, member, area, null);
      fireAutoEvent(g, { type: "cardToWaiting", side, uids: [member.uid] });
      fireAutoEvent(g, { type: "stateCheck" });
      return;
    }
    case "memberToWaiting": {
      const moved: Array<{ member: StageMember; area: number }> = [];
      p.stage.forEach((member, area) => {
        if (member && selectedUids.includes(member.uid)) {
          moved.push({ member, area });
          p.stage[area] = null;
          releaseUnderCards(p, member);
          clearUsedAbilities(p, member.uid);
          p.waiting.push({ uid: member.uid, card: member.card });
        }
      });
      if (moved.length === 1) {
        resolution.context.lastSelectedMemberUid = moved[0]?.member.uid;
        resolution.context.sourceArea = moved[0]?.area;
        const only = moved[0];
        if (only) {
          resolution.context.removedMember = {
            uid: only.member.uid,
            card: only.member.card,
            area: only.area,
          };
        }
      }
      soloLog(
        g,
        `${prefix}: ${moved.map(({ member }) => member.card.name).join("、") || "対象なし"}をステージから控え室に置いた`,
      );
      for (const { member, area } of moved) {
        enqueueStageLeave(g, side, member, area, null);
      }
      return;
    }
    case "discardAllHand": {
      const taken = p.hand.splice(0, p.hand.length);
      p.waiting.push(...taken);
      resolution.context.discarded.push(...taken);
      recordAction(resolution, {
        kind: "discard",
        cards: taken,
        from: "hand",
        to: "waiting",
        done: taken.length > 0,
      });
      soloLog(g, `${prefix}: 手札${taken.length}枚をすべて控え室に置いた`);
      if (taken.length > 0) {
        fireAutoEvent(g, { type: "handDiscarded", side });
        fireAutoEvent(g, { type: "cardToWaiting", side, uids: taken.map((c) => c.uid) });
      }
      return;
    }
    case "setHeartsColor": {
      const member =
        stageMembersOf(p).find((m) => m.uid === selectedUids[0]) ??
        stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
      if (member) {
        const owned = memberHeartsBladeOf(g, side, member, p.stage.indexOf(member));
        const total = owned.hearts.reduce((a, b) => a + b, 0);
        const override = [0, 0, 0, 0, 0, 0, 0];
        override[step.color] = total;
        member.heartOverride = override;
        member.heartBonus = [0, 0, 0, 0, 0, 0, 0];
        soloLog(
          g,
          `${prefix}: ${member.card.name}の元々持つハートはすべて${HEART_COLORS[step.color]}ハートになった`,
        );
      }
      return;
    }
    case "setOriginalBlade": {
      // P-008: the text-set original blade counts as 元々持つ until
      // live end, and disappears when the member leaves the stage.
      const center = p.stage[1];
      if (center && refMatches(center.card, step.ref)) {
        center.originalBladeSet = step.count;
        soloLog(
          g,
          `${prefix}: ${center.card.name}が元々持つ[ブレード]の数は${step.count}つになった`,
        );
      } else {
        soloLog(g, `${prefix}: センターに対象がいないため効果なし`);
      }
      return;
    }
    case "selfHandToWaiting": {
      const taken = takeCards(p.hand, [resolution.sourceUid]);
      if (taken.length === 0) throw new Error("このカードは手札にありません");
      p.waiting.push(...taken);
      resolution.context.discarded.push(...taken);
      recordAction(resolution, {
        kind: "discard",
        cards: taken,
        from: "hand",
        to: "waiting",
        requested: 1,
        done: true,
      });
      soloLog(g, `${prefix}: ${resolution.sourceCard.name}を手札から控え室に置いた`);
      return;
    }
    case "selfWaitingToDeckBottom": {
      const taken = takeCards(p.waiting, [resolution.sourceUid]);
      if (taken.length === 0) throw new Error("このカードは控え室にありません");
      p.deck.push(...taken);
      resolution.context.movedToDeckBottom.push(...taken);
      resolution.context.previousActionDone = taken.length > 0;
      recordAction(resolution, {
        kind: "recover",
        cards: taken,
        from: "waiting",
        to: "deckBottom",
        requested: 1,
        done: true,
      });
      soloLog(g, `${prefix}: ${resolution.sourceCard.name}を控え室からデッキの一番下に置いた`);
      return;
    }
    case "revealHand": {
      const matching = step.filter
        ? p.hand.filter((c) => matchesFilter(c.card, step.filter))
        : p.hand;
      // A counted reveal （ライブカード1枚を公開） reveals only the chosen
      // card(s), so 「公開したカード」 keeps its identity (010).
      const revealed =
        step.count !== undefined && selectedUids.length > 0
          ? matching.filter((c) => selectedUids.includes(c.uid))
          : step.count !== undefined
            ? matching.slice(0, step.count)
            : matching;
      resolution.context.revealedHand = revealed;
      recordAction(resolution, {
        kind: "reveal",
        cards: revealed,
        from: "hand",
        to: "hand",
        requested: step.count,
        done: revealed.length > 0,
      });
      soloLog(
        g,
        `${prefix}: 手札を公開（${revealed.map((c) => c.card.name).join("、") || "なし"}）`,
      );
      return;
    }
    case "positionChangeSelf": {
      if (selection?.yes === false || selection?.area === undefined) {
        recordAction(resolution, { kind: "moved", members: [], done: false });
        soloLog(g, `${prefix}: ポジションチェンジしなかった`);
        return;
      }
      const from = p.stage.findIndex((m) => m?.uid === resolution.sourceUid);
      if (from < 0) return;
      const tmp = p.stage[from] ?? null;
      const other = selection.area === from ? null : (p.stage[selection.area] ?? null);
      p.stage[from] = other;
      p.stage[selection.area] = tmp;
      // P-005: only an actual area change is movement.
      if (tmp) {
        recordAreaMoved(g, side, tmp, from, selection.area, {
          side,
          card: resolution.sourceCard,
        });
      }
      if (other) {
        recordAreaMoved(g, side, other, selection.area, from, {
          side,
          card: resolution.sourceCard,
        });
      }
      recordAction(resolution, {
        kind: "moved",
        members: [
          ...(tmp && selection.area !== from
            ? [{ uid: tmp.uid, card: tmp.card, side, fromArea: from, toArea: selection.area }]
            : []),
          ...(other
            ? [{ uid: other.uid, card: other.card, side, fromArea: selection.area, toArea: from }]
            : []),
        ],
        done: Boolean(tmp) && selection.area !== from,
      });
      soloLog(
        g,
        `${prefix}: ${resolution.sourceCard.name}を${AREA_NAMES[selection.area]}へポジションチェンジした`,
      );
      if (tmp && selection.area !== from) {
        fireAutoEvent(g, { type: "move", side, uid: tmp.uid, fromArea: from, toArea: selection.area, bySide: side, wasWaited: tmp.wait });
      }
      if (other) {
        fireAutoEvent(g, { type: "move", side, uid: other.uid, fromArea: selection.area, toArea: from, bySide: side, wasWaited: other.wait });
      }
      fireAutoEvent(g, { type: "stateCheck" });
      return;
    }
    case "formationChange": {
      const permutation = selection?.permutation ?? [0, 1, 2];
      const old = [...p.stage];
      const next: Array<StageMember | null> = [null, null, null];
      old.forEach((member, area) => {
        const dest = permutation[area] ?? area;
        next[dest] = member;
      });
      p.stage = next;
      recordAction(resolution, {
        kind: "moved",
        members: old.flatMap((member, area) => {
          const dest = permutation[area] ?? area;
          return member && dest !== area
            ? [{ uid: member.uid, card: member.card, side, fromArea: area, toArea: dest }]
            : [];
        }),
        done: old.some((member, area) => member && (permutation[area] ?? area) !== area),
      });
      soloLog(g, `${prefix}: フォーメーションチェンジした`);
      old.forEach((member, area) => {
        const dest = permutation[area] ?? area;
        if (member && dest !== area) {
          // Members whose area did not change have not moved (P-005).
          recordAreaMoved(g, side, member, area, dest, {
            side,
            card: resolution.sourceCard,
          });
          fireAutoEvent(g, { type: "move", side, uid: member.uid, fromArea: area, toArea: dest, bySide: side, wasWaited: member.wait });
        }
      });
      fireAutoEvent(g, { type: "stateCheck" });
      return;
    }
    case "enterFromHand":
    case "enterFromWaiting": {
      const targetSide: Side =
        step.type === "enterFromWaiting" && step.side === "opp"
          ? otherSide(side)
          : side;
      const target = g.players[targetSide];
      const zone = step.type === "enterFromHand" ? target.hand : target.waiting;
      const uid = selectedUids[0];
      const area = selection?.area;
      if (uid === undefined || area === undefined) {
        recordAction(resolution, { kind: "entered", side: targetSide, members: [], done: false });
        soloLog(
          g,
          `${prefix}: ${sideLabel(g, targetSide)}は${
            (step.type === "enterFromWaiting" && step.upTo) ||
            (step.type === "enterFromHand" && step.optional)
              ? "登場させなかった"
              : "登場させるメンバーがいなかった"
          }`,
        );
        return;
      }
      const taken = takeCards(zone, [uid])[0];
      if (!taken) throw new Error("そのカードはもうそこにありません");
      const existing = target.stage[area] ?? null;
      const waited = step.type === "enterFromWaiting" && step.waited;
      enterMemberToStage(g, targetSide, taken, area, false, {
        waited: Boolean(waited),
        from: step.type === "enterFromHand" ? "hand" : "waiting",
      });
      resolution.context.batonEnteredUid = taken.uid;
      recordAction(resolution, {
        kind: "entered",
        side: targetSide,
        members: [{ uid: taken.uid, card: taken.card, side: targetSide, toArea: area }],
        cards: [taken],
        from: step.type === "enterFromHand" ? "hand" : "waiting",
        to: "stage",
        requested: 1,
        done: true,
      });
      if (step.type === "enterFromWaiting" && step.costTotalMax !== undefined) {
        resolution.context.enteredCostTotal =
          (resolution.context.enteredCostTotal ?? 0) + (taken.card.cost ?? 0);
      }
      soloLog(
        g,
        `${prefix}: ${sideLabel(g, targetSide)}の${taken.card.name}を${AREA_NAMES[area]}に${waited ? "ウェイト状態で" : ""}登場させた${existing ? `（${existing.card.name}は控え室へ）` : ""}`,
      );
      return;
    }
    case "enterSelfFromWaiting": {
      const area = selection?.area;
      if (area === undefined) return;
      const taken = takeCards(p.waiting, [resolution.sourceUid])[0];
      if (!taken) throw new Error("このカードは控え室にありません");
      enterMemberToStage(g, side, taken, area, false, { from: "waiting" });
      soloLog(g, `${prefix}: ${taken.card.name}を${AREA_NAMES[area]}に登場させた`);
      return;
    }
    case "energyUnderSelf": {
      const member = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
      if (!member) throw new Error("このメンバーはステージにいません");
      // 取得元はカード文どおり。旧保存データ（fromなし）は置き場が正。
      const from: EnergyUnderFrom =
        (step as { from?: EnergyUnderFrom }).from ?? "energyArea";
      const moved = moveEnergyUnder(p, member, step.count, from);
      recordAction(resolution, {
        kind: "energyUnder",
        requested: step.count,
        done: moved >= step.count,
      });
      if (moved < step.count) {
        soloLog(
          g,
          `${prefix}: ${energyUnderFromLabel(from)}に下に置けるエネルギーが足りず、置けなかった`,
        );
        return;
      }
      soloLog(
        g,
        `${prefix}: ${energyUnderFromLabel(from)}からエネルギーを${moved}枚${member.card.name}の下に置いた（下のエネルギー計${member.underEnergy?.length ?? 0}枚）`,
      );
      if (moved > 0) fireAutoEvent(g, { type: "energyUnder", side, from });
      return;
    }
    case "triggerEnter": {
      const uid = selectedUids[0];
      if (uid === undefined) {
        soloLog(g, `${prefix}: 【登場】能力を発動させなかった`);
        return;
      }
      const member = stageMembersOf(p).find((m) => m.uid === uid);
      if (!member) return;
      const area = p.stage.findIndex((m) => m?.uid === uid);
      soloLog(g, `${prefix}: ${member.card.name}の【登場】能力を発動させる`);
      enqueueTriggeredAbilities(g, side, member.uid, member.card, "enter", {
        enteredArea: area,
        sourceArea: area,
        triggerZone: "stage",
      });
      return;
    }
    case "borrowDiscardedEnter": {
      // P-018: the borrowed ability is queued as the source member's
      // own 【登場】 ability (sourceUid stays the borrower, so
      // 「このメンバー」 in its text refers to the borrower). Cost and
      // condition handling live in startResolution / evaluateCondition
      // via the borrowed flags on the queued context.
      const target = borrowTargetOf(resolution, step);
      if (!target.discarded) {
        soloLog(g, `${prefix}: 控え室に置いたカードがないため、【登場】能力は発動しなかった`);
        return;
      }
      if (!target.eligible) {
        soloLog(
          g,
          `${prefix}: 控え室に置いた「${target.discarded.card.name}」は対象外のため、【登場】能力は得なかった`,
        );
        return;
      }
      if (target.abilities.length === 0) {
        // User ruling (Kinako): the card may still be discarded as
        // cost; it simply activates nothing.
        soloLog(
          g,
          `${prefix}: 「${target.discarded.card.name}」は【登場】能力を持たないため、発動しなかった`,
        );
        return;
      }
      const chosen =
        target.abilities[selection?.optionIndex ?? 0] ?? target.abilities[0];
      if (!chosen) return;
      if (step.gain) {
        const member = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
        if (member) {
          if (!member.grantedEnterAbilities) member.grantedEnterAbilities = [];
          member.grantedEnterAbilities.push({
            card: target.discarded.card,
            abilityIndex: chosen.index,
            label: `【登場】${chosen.body}`,
          });
          soloLog(
            g,
            `${prefix}: ${member.card.name}はライブ終了時まで「${target.discarded.card.name}」の【登場】能力を得た`,
          );
        }
      }
      soloLog(
        g,
        `${prefix}: 「${target.discarded.card.name}」の【登場】能力を${step.freeCost ? "コストを支払わずに" : ""}発動させる`,
      );
      const area = p.stage.findIndex((m) => m?.uid === resolution.sourceUid);
      enqueueAbility(g, side, resolution.sourceUid, target.discarded.card, chosen, "enter", {
        sourceArea: area >= 0 ? area : undefined,
        triggerZone: "stage",
        borrowedActivation: true,
        borrowedFreeCost: step.freeCost,
      });
      return;
    }
    case "requiredHeartDelta": {
      const target = g.players[step.side === "opp" ? otherSide(side) : side];
      const delta = [...(target.requiredHeartDelta ?? [0, 0, 0, 0, 0, 0, 0])];
      let multiplier = step.countFormula
        ? resolveCount(g, side, resolution.sourceUid, step.countFormula, resolution.context)
        : 1;
      if (step.cap !== undefined) multiplier = Math.min(multiplier, step.cap);
      step.hearts.forEach((n, i) => {
        if (i < 7) delta[i] = (delta[i] ?? 0) + n * multiplier;
      });
      target.requiredHeartDelta = delta;
      if (step.side !== "opp") {
        attributeOwnRequiredDelta(
          g,
          side,
          resolution.sourceUid,
          step.hearts.map((n) => n * multiplier),
        );
      }
      soloLog(g, `${prefix}: 必要ハートを調整した`);
      return;
    }
    case "cheerExtra": {
      let extraCount = resolveCount(g, side, resolution.sourceUid, step.count, resolution.context);
      if (step.cap !== undefined) extraCount = Math.min(extraCount, step.cap);
      if (p.cheerWasZero) {
        soloLog(g, `${prefix}: 最初のエールが0枚のため追加エールは行えなかった`);
        return;
      }
      if (extraCount > 0) {
        try {
          cheerExtra(g, side, extraCount);
        } catch {
          soloLog(g, `${prefix}: 追加エールは行えなかった`);
        }
      }
      return;
    }
    case "shuffleDeck":
      p.deck = shuffle(p.deck);
      soloLog(g, `${prefix}: デッキをシャッフルした`);
      return;
    case "waitingAllToDeckBottom": {
      const sides: Side[] = step.side === "both" ? [0, 1] : [side];
      for (const s of sides) {
        const target = g.players[s];
        const matching = target.waiting.filter((c) => matchesFilter(c.card, step.filter));
        const taken = takeCards(target.waiting, matching.map((c) => c.uid));
        target.deck.push(...shuffle(taken));
        resolution.context.movedToDeckBottom.push(...taken);
        recordAction(resolution, {
          kind: "recover",
          side: s,
          cards: taken,
          from: "waiting",
          to: "deckBottom",
          done: taken.length > 0,
        });
        soloLog(
          g,
          `${prefix}: ${sideLabel(g, s)}は控え室の${taken.length}枚をシャッフルしてデッキの下に置いた`,
        );
        if (taken.length > 0) fireAutoEvent(g, { type: "waitingToDeck", side: s });
      }
      return;
    }
    case "revealUntil": {
      const revealed: PlayCard[] = [];
      let found: PlayCard | null = null;
      for (let guard = 0; guard < 500; guard += 1) {
        if (p.deck.length === 0) {
          if (!refreshDeck(g, side, "デッキが尽きたため")) break;
        }
        const top = p.deck.shift();
        if (!top) break;
        if (matchesFilter(top.card, step.filter)) {
          found = top;
          break;
        }
        revealed.push(top);
      }
      p.waiting.push(...revealed);
      milledToWaiting(g, side, revealed);
      if (found) {
        p.hand.push(found);
        resolution.context.recovered.push(found);
        soloLog(
          g,
          `${prefix}: ${revealed.length}枚公開して「${found.card.name}」を手札に加え、ほかを控え室に置いた`,
        );
      } else {
        soloLog(g, `${prefix}: 対象カードが見つからなかった`);
      }
      return;
    }
    case "revealUntilChoice":
      soloLog(g, `${prefix}: 手動補助で処理してください`);
      return;
    case "memberToHand": {
      const moved: StageMember[] = [];
      p.stage.forEach((member, area) => {
        if (member && selectedUids.includes(member.uid)) {
          moved.push(member);
          p.stage[area] = null;
          releaseUnderCards(p, member);
          clearUsedAbilities(p, member.uid);
          p.hand.push({ uid: member.uid, card: member.card });
          enqueueStageLeave(g, side, member, area, null);
        }
      });
      if (moved.length === 1) {
        resolution.context.returnedMemberCost = moved[0]?.card.cost ?? undefined;
        resolution.context.lastSelectedMemberUid = moved[0]?.uid;
      }
      soloLog(g, `${prefix}: ${moved.map((m) => m.card.name).join("、") || "対象なし"}を手札に戻した`);
      fireAutoEvent(g, { type: "stateCheck" });
      return;
    }
    case "selfLiveToHand": {
      const idx = p.liveZone.findIndex((slot) => slot.uid === resolution.sourceUid);
      if (idx >= 0) {
        const slot = p.liveZone[idx];
        if (slot) {
          p.liveZone.splice(idx, 1);
          detachLiveSlot(p, slot);
          p.hand.push({ uid: slot.uid, card: slot.card });
          soloLog(g, `${prefix}: ${slot.card.name}を手札に戻した`);
        }
      }
      return;
    }
    case "enterFromHandSameCostAsReturned":
    case "enterFromUnderSelf":
    case "enterFromCheer": {
      const uid = selectedUids[0];
      const area = selection?.area;
      if (uid === undefined || area === undefined) {
        soloLog(g, `${prefix}: 登場させなかった`);
        return;
      }
      let taken: PlayCard | undefined;
      if (step.type === "enterFromHandSameCostAsReturned") {
        taken = takeCards(p.hand, [uid])[0];
      } else if (step.type === "enterFromCheer") {
        taken = takeCards(p.cheer, [uid])[0];
        if (taken) fireAutoEvent(g, { type: "cheerCardMoved", side });
      } else {
        const self = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
        if (self?.underCards) taken = takeCards(self.underCards, [uid])[0];
      }
      if (!taken) return;
      enterMemberToStage(g, side, taken, area, false, {
        // P-012 (117): under a member is not hand; effect debut from
        // hand stays "hand" and does not count as 手札以外.
        from:
          step.type === "enterFromCheer"
            ? "cheer"
            : step.type === "enterFromUnderSelf"
              ? "under"
              : "hand",
      });
      resolution.context.batonEnteredUid = taken.uid;
      soloLog(g, `${prefix}: ${taken.card.name}を${AREA_NAMES[area]}に登場させた`);
      return;
    }
    case "liveCardScoreRequiredDelta": {
      // P-013 (133): fixed to one remaining ライブ中 live card (the
      // source card itself has already returned to hand). Both the
      // score grant and the required-heart delta belong to that card,
      // so they leave with it if it later leaves the zone.
      const lives = liveCardsOf(p);
      const slot =
        lives.find((s) => selectedUids.includes(s.uid)) ?? lives[0];
      if (slot) {
        slot.grantedScore = (slot.grantedScore ?? 0) + step.score;
        const delta = [...(p.requiredHeartDelta ?? [0, 0, 0, 0, 0, 0, 0])];
        step.hearts.forEach((n, i) => {
          if (i < 7) delta[i] = (delta[i] ?? 0) + n;
        });
        p.requiredHeartDelta = delta;
        attributeOwnRequiredDelta(g, side, slot.uid, step.hearts);
        soloLog(
          g,
          `${prefix}: 「${slot.card.name}」のスコアを+${step.score}し、必要ハートを増やした`,
        );
      } else {
        soloLog(g, `${prefix}: ライブカード置き場に残ったライブカードがなく、調整できなかった`);
      }
      return;
    }
    case "grantScore": {
      let targets: StageMember[] = [];
      if (step.target === "self") {
        const self = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
        if (self) targets = [self];
      } else if (step.target === "waitedMember") {
        const member = stageMembersOf(p).find(
          (m) => m.uid === resolution.context.lastWaitedUid,
        );
        if (member) targets = [member];
      } else if (step.target === "mostHeartsMember") {
        const members = stageMembersOf(p);
        if (members.length > 0) {
          const best = members.reduce((a, b) => {
            const total = (m: StageMember) =>
              memberHeartsBladeOf(g, side, m, p.stage.indexOf(m)).hearts.reduce(
                (x, y) => x + y,
                0,
              );
            return total(b) > total(a) ? b : a;
          });
          targets = [best];
        }
      } else {
        targets = stageMembersOf(p).filter((m) => selectedUids.includes(m.uid));
      }
      for (const member of targets) {
        member.grantedScore = (member.grantedScore ?? 0) + step.amount;
      }
      soloLog(
        g,
        `${prefix}: ${targets.map((m) => m.card.name).join("、") || "対象なし"}はライブ終了時まで「ライブの合計スコアを+${step.amount}する」を得た`,
      );
      return;
    }
    case "grantLiveSuccess": {
      const slot = p.liveZone.find((s) => s.uid === resolution.sourceUid);
      const member = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
      if (slot) {
        if (!slot.grantedLiveSuccess) slot.grantedLiveSuccess = [];
        slot.grantedLiveSuccess.push({ steps: step.steps, label: step.label });
      } else if (member) {
        member.grantedLiveSuccess = { steps: step.steps, label: step.label };
      }
      soloLog(g, `${prefix}: ライブ終了時まで【ライブ成功時】能力を得た`);
      return;
    }
    case "grantSurplusLoss": {
      const member = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
      if (member) member.grantedSurplusLoss = true;
      soloLog(g, `${prefix}: 相手のパフォーマンス終了時に余剰ハートを失わせる能力を得た`);
      return;
    }
    case "grantConstantGainAllRef": {
      const member = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
      if (member) {
        member.grantedConstantGain = {
          ref: step.ref,
          hearts: step.hearts,
          blade: step.blade,
        };
      }
      soloLog(g, `${prefix}: 『${step.ref}』メンバーへの常時付与を得た`);
      return;
    }
    case "loseSurplus": {
      const targetSide = step.side === "opp" ? otherSide(side) : side;
      const target = g.players[targetSide];
      const lost =
        (target.surplusHearts ?? []).reduce((a, b) => a + b, 0) + (target.surplusAll ?? 0);
      target.surplusHearts = [0, 0, 0, 0, 0, 0, 0];
      target.surplusAll = 0;
      target.surplusLost = lost;
      if (!resolution.context.surplusLostBySide) {
        resolution.context.surplusLostBySide = [0, 0];
      }
      resolution.context.surplusLostBySide[targetSide] = lost;
      soloLog(g, `${prefix}: ${sideLabel(g, targetSide)}は余剰ハートをすべて失った（${lost}個）`);
      return;
    }
    case "scorePerSurplus": {
      const surplus = p.surplusHearts ?? [0, 0, 0, 0, 0, 0, 0];
      const count =
        step.color < 0
          ? surplus.reduce((a, b) => a + b, 0) + (p.surplusAll ?? 0)
          : (surplus[step.color] ?? 0);
      const amount = Math.min(step.cap, Math.floor(count / Math.max(1, step.per)));
      p.scoreBonus += amount;
      soloLog(g, `${prefix}: 余剰ハートによりライブの合計スコアを+${amount}した`);
      return;
    }
    case "scoreSet": {
      // 「このカードのスコアはNになる」 (092): overwrite this card's own
      // score, discarding its earlier score modifications; other live
      // cards, cheer score icons and total-score bonuses are untouched.
      // Modifications applied after this still add on top.
      const slot = p.liveZone.find((s) => s.uid === resolution.sourceUid);
      if (slot) {
        slot.scoreOverride = step.value;
        slot.grantedScore = 0;
      }
      soloLog(g, `${prefix}: このカードのスコアは${step.value}になった`);
      return;
    }
    case "choosePlayer": {
      resolution.context.chosenSide = selection?.side ?? side;
      soloLog(
        g,
        `${prefix}: ${resolution.context.chosenSide === side ? "自分" : "相手"}を選んだ`,
      );
      return;
    }
    case "selectMember": {
      resolution.context.lastSelectedMemberUid = selectedUids[0];
      const targetSide = step.side === "opp" ? otherSide(side) : side;
      const member = stageMembersOf(g.players[targetSide]).find(
        (m) => m.uid === selectedUids[0],
      );
      soloLog(g, `${prefix}: ${member?.card.name ?? "メンバー"}を選んだ`);
      return;
    }
    case "selectMembersUpToDiscarded": {
      // P-015: the chosen members are fixed now; the following それらは
      // gain applies to exactly them.
      const max = Math.min(
        resolution.context.discarded.length,
        stageMembersOf(p).length,
      );
      const chosen = stageMembersOf(p)
        .filter(
          (m) => selectedUids.includes(m.uid) && matchesFilter(m.card, step.filter),
        )
        .slice(0, max);
      resolution.context.selectedMemberUids = chosen.map((m) => m.uid);
      soloLog(
        g,
        `${prefix}: ${chosen.length > 0 ? chosen.map((m) => m.card.name).join("、") : "対象なし"}を選んだ`,
      );
      return;
    }
    case "gainDiscardedHeartColors": {
      // P-015 (217): distinct held-heart colors of the member cards just
      // put into the waiting room, one heart of each color. Colorless
      // and ALL are not colors; a live card's required hearts and any
      // blade heart do not count.
      const member = stageMembersOf(p).find(
        (m) => m.uid === resolution.sourceUid,
      );
      const colors = new Set<number>();
      for (const placed of resolution.context.discarded) {
        if (placed.card.kind !== "メンバー") continue;
        placed.card.hearts.forEach((n, i) => {
          if (n > 0 && i >= 1 && i <= 6) colors.add(i);
        });
      }
      if (!member || colors.size === 0) {
        soloLog(g, `${prefix}: 条件を満たす数が0のため付与なし`);
        return;
      }
      for (const color of colors) {
        member.heartBonus[color] = (member.heartBonus[color] ?? 0) + 1;
      }
      resolution.context.lastGainMemberUid = member.uid;
      soloLog(
        g,
        `${prefix}: ${member.card.name}はライブ終了時まで、${[...colors].sort((a, b) => a - b).map((c) => `${HEART_COLORS[c]}ハート`).join("と")}を1つずつ得た`,
      );
      return;
    }
    case "triggerLiveStartSelected": {
      const uid = resolution.context.lastSelectedMemberUid;
      const member = stageMembersOf(p).find((m) => m.uid === uid);
      if (!member) return;
      const area = p.stage.indexOf(member);
      soloLog(g, `${prefix}: ${member.card.name}の【ライブ開始時】能力を発動させる`);
      enqueueTriggeredAbilities(g, side, member.uid, member.card, "liveStart", {
        sourceArea: area,
        triggerZone: "stage",
      });
      return;
    }
    case "triggerEnterSelfAndOther": {
      const self = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
      if (self) {
        enqueueTriggeredAbilities(g, side, self.uid, self.card, "enter", {
          sourceArea: p.stage.indexOf(self),
          triggerZone: "stage",
        });
      }
      const other =
        stageMembersOf(p).find(
          (m) =>
            m.uid === selectedUids[0] &&
            m.uid !== resolution.sourceUid &&
            refMatches(m.card, step.ref),
        ) ??
        stageMembersOf(p).find(
          (m) => m.uid !== resolution.sourceUid && refMatches(m.card, step.ref),
        );
      if (other) {
        enqueueTriggeredAbilities(g, side, other.uid, other.card, "enter", {
          sourceArea: p.stage.indexOf(other),
          triggerZone: "stage",
        });
      }
      soloLog(g, `${prefix}: 【登場】能力を発動させる`);
      return;
    }
    case "convertHeartsSelected": {
      const member = stageMembersOf(p).find(
        (m) => m.uid === resolution.context.lastSelectedMemberUid,
      );
      if (!member) return;
      const area = p.stage.indexOf(member);
      const owned = memberHeartsBladeOf(g, side, member, area);
      const total = step.fromColors.reduce((sum, c) => sum + (owned.hearts[c] ?? 0), 0);
      const override = [...owned.hearts];
      for (const c of step.fromColors) override[c] = 0;
      override[step.toColor] = (override[step.toColor] ?? 0) + total;
      member.heartOverride = override;
      member.heartBonus = [0, 0, 0, 0, 0, 0, 0];
      if (total >= step.threshold) p.scoreBonus += step.scoreAmount;
      soloLog(
        g,
        `${prefix}: ${member.card.name}のハート${total}個を${HEART_COLORS[step.toColor]}ハートにした`,
      );
      return;
    }
    case "setCostFromSelected": {
      const self = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
      const selected = stageMembersOf(p).find(
        (m) => m.uid === resolution.context.lastSelectedMemberUid,
      );
      if (self && selected) {
        self.costSet = Math.max(0, (selected.card.cost ?? 0) - step.minus);
        soloLog(g, `${prefix}: ${self.card.name}のコストは${self.costSet}になった`);
      }
      return;
    }
    case "memberCostDelta": {
      let targets: StageMember[] = [];
      if (step.target === "self") {
        const self = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
        if (self) targets = [self];
      } else if (step.target === "selected") {
        const member = stageMembersOf(p).find(
          (m) => m.uid === resolution.context.lastSelectedMemberUid,
        );
        if (member) targets = [member];
      } else {
        const uid = selectedUids[0];
        const member = stageMembersOf(p).find((m) => m.uid === uid);
        if (member) targets = [member];
      }
      const multiplier = step.countFormula
        ? resolveCount(g, side, resolution.sourceUid, step.countFormula, resolution.context)
        : 1;
      let amount = step.amount * multiplier;
      if (step.cap !== undefined) {
        amount = Math.sign(amount) * Math.min(Math.abs(amount), step.cap);
      }
      for (const member of targets) {
        member.costBonus = (member.costBonus ?? 0) + amount;
      }
      soloLog(
        g,
        `${prefix}: ${targets.map((m) => m.card.name).join("、") || "対象なし"}のコストを${amount >= 0 ? "+" : ""}${amount}した`,
      );
      return;
    }
    case "energyUnderMember": {
      const member = stageMembersOf(p).find((m) => m.uid === selectedUids[0]);
      if (!member) return;
      const moved = moveEnergyUnder(p, member, step.count, step.from);
      soloLog(
        g,
        `${prefix}: ${energyUnderFromLabel(step.from)}からエネルギーを${moved}枚${member.card.name}の下に置いた（下のエネルギー計${member.underEnergy?.length ?? 0}枚）${moved < step.count ? "（エネルギーが足りなかった）" : ""}`,
      );
      if (moved > 0) fireAutoEvent(g, { type: "energyUnder", side, from: step.from });
      return;
    }
    case "energyUnderBatonEntered":
    case "energyUnderEntered": {
      const uid =
        resolution.context.batonEnteredUid ?? resolution.context.lastSelectedMemberUid;
      const member =
        stageMembersOf(p).find((m) => m.uid === uid) ??
        stageMembersOf(p).find((m) => m.enteredTurn === g.turn);
      if (!member) return;
      // 取得元はカード文どおり（バトン型=エネルギーデッキ／登場型=置き場）。
      // 以前はどちらもエネルギーデッキから取っていた不整合を修正。
      // 旧保存データ（fromなし）は文型ごとの本来の取得元に読み替える。
      const from: EnergyUnderFrom =
        (step as { from?: EnergyUnderFrom }).from ??
        (step.type === "energyUnderBatonEntered" ? "energyDeck" : "energyArea");
      const moved = moveEnergyUnder(p, member, step.count, from);
      soloLog(
        g,
        `${prefix}: ${energyUnderFromLabel(from)}からエネルギーを${moved}枚${member.card.name}の下に置いた（下のエネルギー計${member.underEnergy?.length ?? 0}枚）${moved < step.count ? "（エネルギーが足りなかった）" : ""}`,
      );
      if (moved > 0) fireAutoEvent(g, { type: "energyUnder", side, from });
      return;
    }
    case "putUnderSelf": {
      const self = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
      if (!self) return;
      if (!self.underCards) self.underCards = [];
      let taken: PlayCard[] = [];
      if (step.from === "liveZone") {
        for (const uid of selectedUids) {
          const idx = p.liveZone.findIndex((slot) => slot.uid === uid);
          if (idx >= 0) {
            const slot = p.liveZone[idx];
            if (slot) {
              p.liveZone.splice(idx, 1);
              detachLiveSlot(p, slot);
              taken.push({ uid: slot.uid, card: slot.card });
            }
          }
        }
      } else {
        const zone =
          step.from === "waiting" ? p.waiting : step.from === "hand" ? p.hand : p.cheer;
        taken = takeCards(zone, selectedUids);
        if (step.from === "cheer" && taken.length > 0) {
          fireAutoEvent(g, { type: "cheerCardMoved", side });
        }
      }
      self.underCards.push(...taken);
      resolution.context.underCardUid = taken[0]?.uid;
      resolution.context.previousActionDone = taken.length > 0;
      soloLog(
        g,
        `${prefix}: 「${taken.map((c) => c.card.name).join("」「") || "なし"}」を${self.card.name}の下に置いた`,
      );
      return;
    }
    case "selectLiveCard": {
      const slot = liveCardsOf(p).find((x) => x.uid === selectedUids[0]);
      resolution.context.selectedLiveUid = slot?.uid;
      resolution.context.previousActionDone = Boolean(slot);
      soloLog(
        g,
        `${prefix}: ${slot ? `「${slot.card.name}」を選んだ` : "選べるライブカードがなかった"}`,
      );
      return;
    }
    case "selectWaitingForOppChoice": {
      // P-019: hold the chosen cards for the opponent's pick; they
      // stay in the waiting room. An invalid or impossible selection
      // (fewer differently-named cards than the count) holds nothing,
      // so the follow-up opponent choice has nothing to pick (不発).
      const chosen = p.waiting.filter(
        (c) => selectedUids.includes(c.uid) && matchesFilter(c.card, step.filter),
      );
      const held =
        chosen.length >= step.count &&
        distinctNameCount(chosen.map((c) => c.card)) >= step.count
          ? chosen.slice(0, step.count)
          : [];
      resolution.context.oppChoiceCandidateUids = held.map((c) => c.uid);
      resolution.context.previousActionDone = held.length > 0;
      recordAction(resolution, {
        kind: "select",
        side,
        cards: held,
        from: "waiting",
        to: "waiting",
        requested: step.count,
        done: held.length > 0,
      });
      soloLog(
        g,
        held.length > 0
          ? `${prefix}: 控え室から「${held.map((c) => c.card.name).join("」「")}」を選んだ（相手がこのうち1枚を選ぶ）`
          : `${prefix}: 名前の異なる${filterLabel(step.filter)}が${step.count}枚ないため、選べなかった`,
      );
      return;
    }
    case "oppChosenToHand": {
      // P-019: the opponent's pick among the held cards moves to the
      // ability user's hand; unpicked cards stay in the waiting room.
      const held = new Set(resolution.context.oppChoiceCandidateUids ?? []);
      const picked = p.waiting.find(
        (c) => held.has(c.uid) && selectedUids.includes(c.uid),
      );
      if (!picked) {
        soloLog(g, `${prefix}: 相手に選ばれたカードがないため、手札に加えなかった`);
        return;
      }
      const taken = takeCards(p.waiting, [picked.uid]);
      p.hand.push(...taken);
      resolution.context.recovered.push(...taken);
      recordAction(resolution, {
        kind: "recover",
        side,
        cards: taken,
        from: "waiting",
        to: "hand",
        requested: 1,
        done: taken.length > 0,
      });
      soloLog(
        g,
        `${prefix}: 相手は「${picked.card.name}」を選んだため、そのカードを手札に加えた`,
      );
      return;
    }
    case "centerPositionChangeBoth": {
      const moved: Array<{ uid: number; card: Card; side: Side; fromArea: number; toArea: number }> = [];
      for (const s of [side, otherSide(side)] as Side[]) {
        const player = g.players[s];
        const center = player.stage[1];
        if (!center) continue;
        // Own destination is chosen; the opponent's is chosen by the
        // auto side (first side area) in solo play.
        const dest =
          s === side && (selection?.area === 0 || selection?.area === 2)
            ? selection.area
            : 0;
        const other = player.stage[dest] ?? null;
        player.stage[1] = other;
        player.stage[dest] = center;
        recordAreaMoved(g, s, center, 1, dest, { side, card: resolution.sourceCard });
        if (other) {
          recordAreaMoved(g, s, other, dest, 1, { side, card: resolution.sourceCard });
          moved.push({ uid: other.uid, card: other.card, side: s, fromArea: dest, toArea: 1 });
        }
        moved.push({ uid: center.uid, card: center.card, side: s, fromArea: 1, toArea: dest });
        fireAutoEvent(g, { type: "move", side: s, uid: center.uid, fromArea: 1, toArea: dest, bySide: side, wasWaited: center.wait });
        if (other) {
          fireAutoEvent(g, { type: "move", side: s, uid: other.uid, fromArea: dest, toArea: 1, bySide: side, wasWaited: other.wait });
        }
      }
      recordAction(resolution, { kind: "moved", members: moved, done: moved.length > 0 });
      resolution.context.previousActionDone = moved.length > 0;
      soloLog(g, `${prefix}: 自分と相手はセンターのメンバーをポジションチェンジした`);
      fireAutoEvent(g, { type: "stateCheck" });
      return;
    }
    case "putUnderMember": {
      const pending = resolution.context.pendingUnderCardUids ?? [];
      const member = stageMembersOf(p).find((m) => m.uid === selectedUids[0]);
      resolution.context.pendingUnderCardUids = undefined;
      if (!member || pending.length === 0) {
        recordAction(resolution, { kind: "under", cards: [], done: false });
        resolution.context.previousActionDone = false;
        soloLog(g, `${prefix}: 下に置くカードまたはメンバーがいなかった`);
        return;
      }
      const taken = takeCards(p.waiting, pending);
      if (!member.underCards) member.underCards = [];
      member.underCards.push(...taken);
      resolution.context.underCardUid = taken[0]?.uid;
      resolution.context.previousActionDone = taken.length > 0;
      recordAction(resolution, { kind: "under", cards: taken, from: "waiting", to: "under", done: taken.length > 0 });
      soloLog(g, `${prefix}: 「${taken.map((c) => c.card.name).join("」「")}」を${member.card.name}の下に置いた`);
      return;
    }
    case "revealTopToHand": {
      if (p.deck.length === 0) refreshDeck(g, side, "デッキが尽きたため");
      const card = p.deck.shift();
      if (!card) {
        recordAction(resolution, { kind: "recover", cards: [], done: false });
        resolution.context.previousActionDone = false;
        soloLog(g, `${prefix}: デッキにカードがなかった`);
        return;
      }
      p.hand.push(card);
      resolution.context.recovered.push(card);
      resolution.context.previousActionDone = true;
      recordAction(resolution, { kind: "recover", cards: [card], from: "deck", to: "hand", done: true });
      soloLog(g, `${prefix}: デッキの一番上の「${card.card.name}」を公開し、手札に加えた`);
      return;
    }
    case "revealedChosenToHand": {
      const revealed = resolution.context.revealedDeckCards ?? [];
      const chosenUid = selectedUids[0];
      const chosen = revealed.find((c) => c.uid === chosenUid);
      const rest = revealed.filter((c) => c.uid !== chosenUid);
      resolution.context.revealedDeckCards = [];
      if (chosen) {
        p.hand.push(chosen);
        resolution.context.recovered.push(chosen);
      }
      p.waiting.push(...rest);
      resolution.context.previousActionDone = Boolean(chosen);
      for (const c of rest) {
        fireAutoEvent(g, { type: "deckToWaiting", side, uid: c.uid, card: c.card });
      }
      recordAction(resolution, { kind: "recover", cards: chosen ? [chosen] : [], from: "deck", to: "hand", done: Boolean(chosen) });
      if (rest.length > 0) {
        fireAutoEvent(g, { type: "cardToWaiting", side, uids: rest.map((c) => c.uid) });
      }
      soloLog(g, `${prefix}: 公開したカードから${chosen ? `「${chosen.card.name}」を手札に加え、` : ""}残り${rest.length}枚を控え室に置いた`);
      return;
    }
    case "skipNextActiveLastWaited": {
      const waited = latestAction(resolution.context, (a) => a.kind === "waited");
      let applied = 0;
      for (const entry of waited?.members ?? []) {
        const member = stageMembersOf(g.players[entry.side]).find((m) => m.uid === entry.uid);
        if (member) {
          member.skipNextActive = true;
          applied += 1;
        }
      }
      soloLog(g, `${prefix}: ウェイトにしたメンバー${applied}人は次の自分のアクティブフェイズにアクティブしない`);
      return;
    }
    case "underEnergyReturn": {
      const member = stageMembersOf(p).find((m) => m.uid === resolution.context.pendingUnderEnergyMemberUid);
      resolution.context.pendingUnderEnergyMemberUid = undefined;
      if (!member || !member.underEnergy || member.underEnergy.length === 0) {
        recordAction(resolution, { kind: "underEnergyReturn", cards: [], done: false });
        resolution.context.previousActionDone = false;
        soloLog(g, `${prefix}: 下にエネルギーがあるメンバーがいなかった`);
        return;
      }
      const wanted =
        step.mode === "all"
          ? member.underEnergy.length
          : step.mode === "one"
            ? 1
            : Math.max(0, Math.min(selection?.count ?? 0, member.underEnergy.length));
      const returned = member.underEnergy.splice(0, wanted);
      resolution.context.lastSelectedMemberUid = member.uid;
      resolution.context.previousActionDone = returned.length > 0;
      recordAction(resolution, {
        kind: "underEnergyReturn",
        cards: returned,
        from: "under",
        to: step.to === "energyDeck" ? "energyDeck" : "energyArea",
        done: returned.length > 0,
      });
      if (step.to === "energyDeck") {
        p.energyDeck.push(...returned);
      } else {
        for (const energy of returned) {
          p.energy.push({ uid: energy.uid, card: energy.card, wait: true });
        }
      }
      soloLog(
        g,
        `${prefix}: ${member.card.name}の下のエネルギーを${returned.length}枚${step.to === "energyDeck" ? "エネルギーデッキに戻した" : "ウェイト状態でエネルギー置き場に置いた"}`,
      );
      return;
    }
    case "positionChangeSelected": {
      const targetSide = step.side === "opp" ? otherSide(side) : side;
      const target = g.players[targetSide];
      const member = stageMembersOf(target).find(
        (m) => m.uid === resolution.context.lastSelectedMemberUid,
      );
      if (!member) {
        recordAction(resolution, { kind: "moved", side: targetSide, members: [], done: false });
        soloLog(g, `${prefix}: ポジションチェンジさせるメンバーがいなかった`);
        return;
      }
      let area = selection?.area;
      if (step.destination === "center") area = 1;
      if (step.destination === "frontOfSelf") {
        // 055: 正面エリア uses the existing mirror-image assumption
        // (left <-> right, center <-> center); not confirmed in Q&A.
        const sourceArea = p.stage.findIndex((m) => m?.uid === resolution.sourceUid);
        if (sourceArea < 0) return;
        area = 2 - sourceArea;
      }
      if (area === undefined) return;
      const from = target.stage.indexOf(member);
      if (from === area) {
        recordAction(resolution, { kind: "moved", side: targetSide, members: [], done: false });
        soloLog(g, `${prefix}: ${member.card.name}はすでに正面エリアにいるため移動しなかった`);
        return;
      }
      const other = target.stage[area] ?? null;
      target.stage[from] = other;
      target.stage[area] = member;
      recordAreaMoved(g, targetSide, member, from, area, {
        side,
        card: resolution.sourceCard,
      });
      if (other) {
        recordAreaMoved(g, targetSide, other, area, from, {
          side,
          card: resolution.sourceCard,
        });
      }
      recordAction(resolution, {
        kind: "moved",
        side: targetSide,
        members: [
          { uid: member.uid, card: member.card, side: targetSide, fromArea: from, toArea: area },
          ...(other
            ? [{ uid: other.uid, card: other.card, side: targetSide, fromArea: area, toArea: from }]
            : []),
        ],
        done: true,
      });
      soloLog(g, `${prefix}: ${member.card.name}を${AREA_NAMES[area]}へ移動させた`);
      fireAutoEvent(g, { type: "move", side: targetSide, uid: member.uid, fromArea: from, toArea: area, bySide: side, wasWaited: member.wait });
      if (other) {
        fireAutoEvent(g, { type: "move", side: targetSide, uid: other.uid, fromArea: area, toArea: from, bySide: side, wasWaited: other.wait });
      }
      fireAutoEvent(g, { type: "stateCheck" });
      return;
    }
    case "rotateStageBoth": {
      // 068: both players simultaneously move center->left, left->right,
      // right->center. Empty areas stay empty; only members present move.
      const destOf = [2, 0, 1];
      const moved: Array<{ uid: number; card: Card; side: Side; fromArea: number; toArea: number }> = [];
      for (const s of [0, 1] as Side[]) {
        const player = g.players[s];
        const old = [...player.stage];
        const next: Array<StageMember | null> = [null, null, null];
        old.forEach((member, area) => {
          const dest = destOf[area] ?? area;
          next[dest] = member;
          if (member) {
            recordAreaMoved(g, s, member, area, dest, {
              side,
              card: resolution.sourceCard,
            });
            moved.push({ uid: member.uid, card: member.card, side: s, fromArea: area, toArea: dest });
          }
        });
        player.stage = next;
      }
      recordAction(resolution, { kind: "moved", members: moved, done: moved.length > 0 });
      soloLog(
        g,
        `${prefix}: 自分と相手のメンバーを同時に移動させた（センター→左、左→右、右→センター）`,
      );
      for (const entry of moved) {
        const member = stageMembersOf(g.players[entry.side]).find((m) => m.uid === entry.uid);
        fireAutoEvent(g, {
          type: "move",
          side: entry.side,
          uid: entry.uid,
          fromArea: entry.fromArea,
          toArea: entry.toArea,
          bySide: side,
          wasWaited: member?.wait ?? false,
        });
      }
      fireAutoEvent(g, { type: "stateCheck" });
      return;
    }
    case "revealDeckCards": {
      const revealed: PlayCard[] = [];
      const revealCount = resolveCount(
        g, side, resolution.sourceUid, step.count, resolution.context,
      );
      // Refresh interrupts mid-reveal and the remaining specified
      // count continues from the refreshed deck (P-007 ruling 5).
      for (let i = 0; i < revealCount; i += 1) {
        if (p.deck.length === 0) {
          if (!refreshDeck(g, side, "デッキが尽きたため")) break;
        }
        const card = p.deck.shift();
        if (!card) break;
        revealed.push(card);
      }
      resolution.context.revealedDeckCards = revealed;
      recordAction(resolution, {
        kind: "reveal",
        cards: revealed,
        from: "deck",
        to: "resolution",
        requested: revealCount,
        done: revealed.length > 0,
      });
      soloLog(
        g,
        `${prefix}: デッキの上から${revealed.length}枚（${revealed.map((c) => c.card.name).join("、") || "なし"}）を公開した`,
      );
      return;
    }
    case "chooseRevealedCard": {
      const revealed = resolution.context.revealedDeckCards ?? [];
      const chosen = revealed.find(
        (c) => c.uid === selectedUids[0] && matchesFilter(c.card, step.filter),
      );
      if (!chosen) {
        // 057: 対象不在 — the grant is not processed at all.
        resolution.context.chosenRevealedUid = undefined;
        resolution.context.previousActionDone = false;
        recordAction(resolution, { kind: "choose", cards: [], done: false });
        soloLog(g, `${prefix}: 公開したカードに対象がなかったため、選ばなかった`);
        return;
      }
      resolution.context.chosenRevealedUid = chosen.uid;
      resolution.context.previousActionDone = true;
      recordAction(resolution, { kind: "choose", cards: [chosen], done: true });
      soloLog(g, `${prefix}: 公開したカードの中から「${chosen.card.name}」を選んだ`);
      return;
    }
    case "grantHeartsFromChosenCard": {
      const revealed = resolution.context.revealedDeckCards ?? [];
      const chosen = revealed.find((c) => c.uid === resolution.context.chosenRevealedUid);
      const member = stageMembersOf(p).find(
        (m) => m.uid === resolution.context.lastSelectedMemberUid,
      );
      if (!chosen || !member) {
        soloLog(g, `${prefix}: ハートを得る対象がいなかった`);
        return;
      }
      // 057: one heart of each color the chosen card has — colors, not
      // counts. ALL hearts are not a color.
      const colors = chosen.card.hearts
        .map((n, i) => (n > 0 ? i : -1))
        .filter((i) => i >= 0);
      for (const color of colors) {
        member.heartBonus[color] = (member.heartBonus[color] ?? 0) + 1;
      }
      resolution.context.lastGainMemberUid = member.uid;
      soloLog(
        g,
        `${prefix}: ${member.card.name}はライブ終了時まで、${colors.map((c) => `${HEART_COLORS[c]}ハート`).join("と") || "ハート"}を1つずつ得た`,
      );
      return;
    }
    case "declareColor": {
      resolution.context.declaredColor = selection?.color;
      recordAction(resolution, { kind: "choose", cards: [], done: selection?.color !== undefined });
      soloLog(
        g,
        `${prefix}: ${selection?.color !== undefined ? `${HEART_COLORS[selection.color] ?? ""}ハート` : "ハートの色"}を指定した`,
      );
      return;
    }
    case "declareName": {
      const options = declareNameOptions(g, side, step.ref);
      const name =
        selection?.optionIndex !== undefined ? options[selection.optionIndex] : undefined;
      resolution.context.declaredName = name;
      recordAction(resolution, { kind: "choose", cards: [], done: Boolean(name) });
      soloLog(g, `${prefix}: メンバーの名前「${name ?? ""}」を選んだ`);
      return;
    }
    case "declareNumber": {
      const options = declareNumberOptions(g, side);
      const value =
        selection?.optionIndex !== undefined ? options[selection.optionIndex] : undefined;
      resolution.context.declaredNumber = value;
      recordAction(resolution, { kind: "choose", cards: [], done: value !== undefined });
      soloLog(g, `${prefix}: 数「${value ?? ""}」を選んだ`);
      return;
    }
    case "revealedToHand": {
      const revealed = resolution.context.revealedDeckCards ?? [];
      resolution.context.revealedDeckCards = [];
      resolution.context.chosenRevealedUid = undefined;
      p.hand.push(...revealed);
      resolution.context.recovered.push(...revealed);
      recordAction(resolution, {
        kind: "recover",
        cards: revealed,
        from: "resolution",
        to: "hand",
        requested: revealed.length,
        done: revealed.length > 0,
      });
      soloLog(g, `${prefix}: 公開したカード${revealed.length}枚を手札に加えた`);
      return;
    }
    case "revealedToDeckTop": {
      const revealed = resolution.context.revealedDeckCards ?? [];
      resolution.context.revealedDeckCards = [];
      resolution.context.chosenRevealedUid = undefined;
      p.deck.unshift(...revealed);
      recordAction(resolution, {
        kind: "reveal",
        cards: revealed,
        from: "resolution",
        to: "deck",
        requested: revealed.length,
        done: revealed.length > 0,
      });
      if (revealed.length > 0) {
        soloLog(g, `${prefix}: 公開したカード${revealed.length}枚をデッキの一番上に戻した`);
      }
      return;
    }
    case "discardRevealedDeckCards": {
      const revealed = resolution.context.revealedDeckCards ?? [];
      p.waiting.push(...revealed);
      resolution.context.revealedDeckCards = [];
      resolution.context.chosenRevealedUid = undefined;
      recordAction(resolution, {
        kind: "discard",
        cards: revealed,
        from: "resolution",
        to: "waiting",
        requested: revealed.length,
        done: revealed.length > 0,
      });
      if (revealed.length > 0) {
        for (const card of revealed) {
          fireAutoEvent(g, { type: "deckToWaiting", side, uid: card.uid, card: card.card });
        }
        fireAutoEvent(g, {
          type: "cardToWaiting",
          side,
          uids: revealed.map((c) => c.uid),
        });
      }
      soloLog(g, `${prefix}: 公開したカード${revealed.length}枚をすべて控え室に置いた`);
      return;
    }
    case "cannotWaitGrant": {
      const member = stageMembersOf(p).find((m) => m.uid === selectedUids[0]);
      if (member) {
        member.cannotWaitByOpp = true;
        soloLog(g, `${prefix}: ${member.card.name}は相手の効果でウェイトにならなくなった`);
      }
      return;
    }
    case "cheerCountDelta":
      p.cheerDelta = (p.cheerDelta ?? 0) + step.amount;
      soloLog(g, `${prefix}: エール枚数を${step.amount >= 0 ? "+" : ""}${step.amount}した`);
      return;
    case "cannotLive":
      g.players[otherSide(side)].cannotLiveTurn = true;
      soloLog(g, `${prefix}: 相手は次の自分のターン、ライブできない`);
      return;
    case "negateLiveStart":
      g.players[otherSide(side)].negateLiveStartTurn = true;
      soloLog(g, `${prefix}: 相手の【ライブ開始時】能力は発動しない`);
      return;
    case "negateMemberAbilities": {
      // P-017: the negation is tied to the chosen member until live
      // end. It counts as これにより無効にした only when an ability
      // of the trigger was actually there and not already negated.
      const targetSide = step.side === "opp" ? otherSide(side) : side;
      const target = g.players[targetSide];
      const member = stageMembersOf(target).find((m) => m.uid === selectedUids[0]);
      let negated = false;
      if (
        member &&
        !member.negatedTriggers?.includes(step.trigger) &&
        memberHasAbility(g, targetSide, member, step.trigger)
      ) {
        member.negatedTriggers = [...(member.negatedTriggers ?? []), step.trigger];
        negated = true;
      }
      recordAction(resolution, {
        kind: "negate",
        side: targetSide,
        members: member
          ? [{
              uid: member.uid,
              card: member.card,
              side: targetSide,
              toArea: target.stage.indexOf(member),
            }]
          : [],
        done: negated,
      });
      soloLog(
        g,
        member
          ? `${prefix}: ${member.card.name}のすべての【${TRIGGER_LABELS[step.trigger]}】能力をライブ終了時まで無効にした${negated ? "" : "（無効にできる能力がなかった）"}`
          : `${prefix}: 無効にできるメンバーがいなかった`,
      );
      return;
    }
    case "negateSelfAbilities": {
      // P-017: the source is a live card (live-zone slot) or a member;
      // the flag lives on the source itself until live end.
      const slot = p.liveZone.find((s) => s.uid === resolution.sourceUid);
      const member = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
      const holder = slot ?? member;
      if (holder) {
        holder.negatedTriggers = [
          ...(holder.negatedTriggers ?? []),
          ...(holder.negatedTriggers?.includes(step.trigger) ? [] : [step.trigger]),
        ];
      }
      recordAction(resolution, { kind: "negate", done: Boolean(holder) });
      soloLog(
        g,
        `${prefix}: このカードの【${TRIGGER_LABELS[step.trigger]}】能力を無効にした`,
      );
      return;
    }
    case "noEffectActivateThisTurn": {
      // P-017: both stages, members that enter later this turn too.
      // Only effect-driven activation is blocked (checked in the
      // activate steps); the rule-based active phase is unaffected.
      g.noEffectActivateTurn = g.turn;
      recordAction(resolution, { kind: "restrict", done: true });
      soloLog(
        g,
        `${prefix}: このターン、自分と相手のステージにいるメンバーは効果によってはアクティブにならない`,
      );
      return;
    }
    case "armSuccessTieBlock": {
      // P-017: the tie itself is judged at winner determination, not
      // now — later 【ライブ成功時】 abilities may still change the
      // totals before the winner is decided.
      for (const s of [0, 1] as Side[]) g.players[s].successTieBlock = true;
      recordAction(resolution, { kind: "restrict", done: true });
      soloLog(
        g,
        `${prefix}: ライブに勝利するプレイヤーを決定するとき合計スコアが同じ場合、ライブ終了時まで両者は成功ライブカード置き場にカードを置くことができない`,
      );
      return;
    }
    case "cheerFromBottomUntilLiveEnd": {
      p.cheerFromBottomUntilLiveEnd = true;
      recordAction(resolution, { kind: "restrict", done: true });
      soloLog(g, `${prefix}: ライブ終了時まで、自分のエールはデッキの下から行う`);
      return;
    }
    case "requiredHeartSet": {
      p.requiredHeartSet = [...step.hearts];
      // このカードの必要ハートは〜になる: attribute the set to the source
      // card for per-card reference (P-006 110/111).
      const slot = p.liveZone.find((s) => s.uid === resolution.sourceUid);
      if (slot) slot.requiredSet = [...step.hearts];
      soloLog(g, `${prefix}: 必要ハートは指定の組み合わせになった`);
      return;
    }
    case "delayedRequiredDelta": {
      const opp = g.players[otherSide(side)];
      const delta = [...(opp.pendingRequiredDelta ?? [0, 0, 0, 0, 0, 0, 0])];
      step.hearts.forEach((n, i) => {
        if (i < 7) delta[i] = (delta[i] ?? 0) + n;
      });
      opp.pendingRequiredDelta = delta;
      soloLog(g, `${prefix}: 相手の次のライブの必要ハートを調整した`);
      return;
    }
    case "liveSetLimitDelta": {
      const opp = g.players[otherSide(side)];
      opp.liveSetLimitDelta = (opp.liveSetLimitDelta ?? 0) + step.amount;
      soloLog(g, `${prefix}: 相手のライブセット上限を${step.amount}した`);
      return;
    }
    case "revealTop": {
      const top = p.deck[0];
      recordAction(resolution, {
        kind: "reveal",
        cards: top ? [top] : [],
        from: "deck",
        to: "deck",
        requested: 1,
        done: Boolean(top),
      });
      if (top) {
        resolution.context.revealedHand = [top];
        soloLog(g, `${prefix}: デッキの一番上「${top.card.name}」を公開した`);
      } else {
        soloLog(g, `${prefix}: デッキが空で公開できなかった`);
      }
      return;
    }
    case "liveZoneToDeckTop": {
      const candidates = liveCardsOf(p).filter((slot) =>
        matchesFilter(slot.card, step.filter),
      );
      const chosen =
        selectedUids.length > 0
          ? candidates.filter((slot) => selectedUids.includes(slot.uid))
          : candidates.slice(0, step.count);
      const taken: PlayCard[] = [];
      for (const slot of chosen.slice(0, step.count)) {
        const index = p.liveZone.findIndex((s) => s.uid === slot.uid);
        if (index < 0) continue;
        p.liveZone.splice(index, 1);
        // P-013 (130): the card leaves the live set — out of the
        // success check, the total score and required hearts.
        detachLiveSlot(p, slot);
        taken.push({ uid: slot.uid, card: slot.card });
      }
      p.deck.unshift(...taken);
      resolution.context.movedToDeckTop.push(...taken);
      recordAction(resolution, {
        kind: "recover",
        cards: taken,
        from: "liveZone",
        to: "deckTop",
        requested: step.count,
        done: taken.length > 0,
      });
      soloLog(
        g,
        taken.length > 0
          ? `${prefix}: ライブカード置き場の「${taken.map((c) => c.card.name).join("」「")}」をデッキの一番上に置いた`
          : `${prefix}: ライブカード置き場に対象がなく、デッキの上に置けなかった`,
      );
      return;
    }
    case "revealedToSuccess": {
      const revealed = lastSetOf(resolution.context, "revealed").cards;
      const taken = takeCards(p.hand, revealed.map((c) => c.uid));
      for (const card of taken) {
        p.success.push({ uid: card.uid, card: card.card });
      }
      recordAction(resolution, {
        kind: "recover",
        cards: taken,
        from: "hand",
        to: "success",
        requested: revealed.length,
        done: taken.length > 0,
      });
      soloLog(
        g,
        taken.length > 0
          ? `${prefix}: 公開した「${taken.map((c) => c.card.name).join("」「")}」を成功ライブカード置き場に置いた`
          : `${prefix}: 公開したカードが手札になく、成功ライブカード置き場に置けなかった`,
      );
      // P-006 (102): placed first, then the 置かれたとき trigger reads the
      // count including this card.
      for (const card of taken) {
        fireAutoEvent(g, { type: "successPlaced", side, uid: card.uid });
      }
      return;
    }
    case "waitOppByRevealedCost": {
      const revealed = resolution.context.revealedHand[0];
      const cost = revealed?.card.cost ?? 0;
      const opp = g.players[otherSide(side)];
      const targets = stageMembersOf(opp).filter(
        (m) => !m.wait && (m.card.blade ?? 0) <= step.bladeMax && (m.card.cost ?? 999) <= cost,
      );
      for (const member of targets) {
        member.wait = true;
        fireAutoEvent(g, {
          type: "memberWaited",
          side: otherSide(side),
          uid: member.uid,
          card: member.card,
          bySide: side,
          byRef: resolution.sourceCard.groupName,
        });
      }
      soloLog(g, `${prefix}: 相手のメンバー${targets.length}人をウェイトにした`);
      return;
    }
    case "revealedHandToDeckBottom":
    case "revealedHandToDeckTop": {
      const uids = resolution.context.revealedHand.map((c) => c.uid);
      const taken = takeCards(p.hand, uids);
      if (step.type === "revealedHandToDeckBottom") {
        p.deck.push(...taken);
        resolution.context.movedToDeckBottom.push(...taken);
      } else {
        p.deck.unshift(...taken);
        resolution.context.movedToDeckTop.push(...taken);
      }
      recordAction(resolution, {
        kind: "recover",
        cards: taken,
        from: "hand",
        to: step.type === "revealedHandToDeckBottom" ? "deckBottom" : "deckTop",
        requested: uids.length,
        done: taken.length > 0,
      });
      soloLog(g, `${prefix}: 公開した手札${taken.length}枚をデッキに置いた`);
      return;
    }
    case "revealHandVariable": {
      const revealed = p.hand.filter((c) => selectedUids.includes(c.uid));
      resolution.context.revealedHand = revealed;
      recordAction(resolution, {
        kind: "reveal",
        cards: revealed,
        from: "hand",
        to: "hand",
        done: revealed.length > 0,
      });
      soloLog(
        g,
        `${prefix}: 手札のメンバー${revealed.length}枚を公開（${revealed.map((c) => c.card.name).join("、") || "なし"}）`,
      );
      return;
    }
    case "oppDiscardOrGrantScore": {
      const opp = g.players[otherSide(side)];
      // The deciding opponent picks which live card to discard; the
      // auto opponent's tactical choice arrives as selection.uids.
      const chosenUid = selection?.uids?.[0];
      const live = selection?.yes
        ? (opp.hand.find((c) => c.uid === chosenUid && c.card.kind === "ライブ") ??
          opp.hand.find((c) => c.card.kind === "ライブ"))
        : undefined;
      if (selection?.note) {
        soloLog(g, `${prefix}: 相手の判断（${selection.note}）`);
      }
      const taken = live ? takeCards(opp.hand, [live.uid]) : [];
      opp.waiting.push(...taken);
      recordAction(resolution, {
        kind: "discard",
        side: otherSide(side),
        cards: taken,
        from: "hand",
        to: "waiting",
        requested: 1,
        done: taken.length > 0,
      });
      if (taken.length > 0) {
        soloLog(g, `${prefix}: 相手は手札の「${taken[0]?.card.name}」を控え室に置いた`);
        fireAutoEvent(g, { type: "handDiscarded", side: otherSide(side) });
      } else {
        soloLog(g, `${prefix}: 相手は手札のライブカードを控え室に置かなかった`);
      }
      return;
    }
    case "revealRandomHand": {
      const member = p.hand[Math.floor(Math.random() * Math.max(1, p.hand.length))];
      resolution.context.revealedHand = member ? [member] : [];
      recordAction(resolution, {
        kind: "reveal",
        cards: resolution.context.revealedHand,
        from: "hand",
        to: "hand",
        requested: 1,
        done: Boolean(member),
      });
      soloLog(g, `${prefix}: 手札から「${member?.card.name ?? "なし"}」を公開した`);
      return;
    }
    case "revealOppHandRandom": {
      const opp = g.players[otherSide(side)];
      const shuffled = shuffle([...opp.hand]);
      const revealed = shuffled.slice(0, step.count);
      resolution.context.revealedHand = revealed;
      recordAction(resolution, {
        kind: "reveal",
        side: otherSide(side),
        cards: revealed,
        from: "hand",
        to: "hand",
        requested: step.count,
        done: revealed.length > 0,
      });
      soloLog(
        g,
        `${prefix}: 相手の手札を公開（${revealed.map((c) => c.card.name).join("、") || "なし"}）`,
      );
      return;
    }
    case "discardAllCheer": {
      // それらのカード = the cheer batch that triggered this ability.
      const batch = lastSetOf(resolution.context, "cheer").cards;
      const taken =
        batch.length > 0
          ? takeCards(p.cheer, batch.map((c) => c.uid))
          : p.cheer.splice(0, p.cheer.length);
      p.waiting.push(...taken);
      resolution.context.discardedCheer.push(...taken);
      recordAction(resolution, {
        kind: "discard",
        cards: taken,
        from: "cheer",
        to: "waiting",
        requested: batch.length > 0 ? batch.length : undefined,
        done: taken.length > 0,
      });
      soloLog(g, `${prefix}: エール公開カード${taken.length}枚をすべて控え室に置いた`);
      if (taken.length > 0) fireAutoEvent(g, { type: "cheerCardMoved", side });
      return;
    }
    case "reCheer": {
      // Lose the blade hearts gained from that cheer and cheer again.
      // Additional-cheer cards are a separate set and stay revealed.
      const batchUids = new Set(
        lastSetOf(resolution.context, "cheer").cards.map((c) => c.uid),
      );
      const taken =
        batchUids.size > 0
          ? takeCards(p.cheer, [...batchUids])
          : p.cheer.splice(0, p.cheer.length);
      p.waiting.push(...taken);
      p.cheerDrawnIcons = p.cheer.reduce(
        (sum, c) => sum + bladeHeartOf(c.card).draw,
        0,
      );
      soloLog(g, `${prefix}: エール公開カードを控え室に置き、もう一度エールする`);
      const count = Math.max(0, bladeTotalOf(g, side));
      const fromBottom = cheerFromBottomOf(p);
      const batch: PlayCard[] = [];
      for (let i = 0; i < count; i += 1) {
        if (p.deck.length === 0 && !refreshDeck(g, side, "エール中に")) break;
        const top = fromBottom ? p.deck.pop() : p.deck.shift();
        if (!top) break;
        p.cheer.push(top);
        batch.push(top);
      }
      p.lastCheerBatch = batch;
      const drawIcons = batch.reduce((sum, c) => sum + bladeHeartOf(c.card).draw, 0);
      p.cheerDrawnIcons += drawIcons;
      soloLog(
        g,
        `${prefix}: 再エールで${batch.length}枚公開${drawIcons > 0 ? `、ドローアイコン${drawIcons}個` : ""}`,
      );
      if (drawIcons > 0) drawCards(g, side, drawIcons, "ドローアイコン");
      recordAction(resolution, {
        kind: "cheer",
        cards: batch,
        from: "deck",
        to: "cheer",
        done: true,
      });
      fireAutoEvent(g, { type: "cheer", side, cards: batch });
      return;
    }
    case "discardCheerCards": {
      const taken = takeCards(p.cheer, selectedUids);
      p.waiting.push(...taken);
      resolution.context.discardedCheer.push(...taken);
      recordAction(resolution, {
        kind: "discard",
        cards: taken,
        from: "cheer",
        to: "waiting",
        done: taken.length > 0,
      });
      soloLog(g, `${prefix}: エール公開カード${taken.length}枚を控え室に置いた`);
      if (taken.length > 0) fireAutoEvent(g, { type: "cheerCardMoved", side });
      return;
    }
    case "peekTopOptionalBottom":
    case "peekTopOptionalWaiting": {
      const targetSide =
        step.side === "chosen" ? (resolution.context.chosenSide ?? side) : side;
      const target = g.players[targetSide];
      const top = target.deck[0];
      if (top && selectedUids.includes(top.uid)) {
        target.deck.shift();
        if (step.type === "peekTopOptionalBottom") {
          target.deck.push(top);
          resolution.context.movedToDeckBottom.push(top);
          resolution.context.previousActionDone = true;
          soloLog(g, `${prefix}: デッキの一番上の「${top.card.name}」を一番下に置いた`);
        } else {
          target.waiting.push(top);
          resolution.context.previousActionDone = true;
          soloLog(g, `${prefix}: デッキの一番上の「${top.card.name}」を控え室に置いた`);
          fireAutoEvent(g, { type: "deckToWaiting", side: targetSide, uid: top.uid, card: top.card });
        }
      } else {
        resolution.context.previousActionDone = false;
        soloLog(g, `${prefix}: デッキの一番上のカードはそのままにした`);
      }
      return;
    }
    case "peekBottomInsert": {
      if (step.position === 0) {
        const bottom = p.deck[p.deck.length - 1];
        resolution.context.revealedHand = bottom ? [bottom] : [];
        soloLog(g, `${prefix}: デッキの一番下「${bottom?.card.name ?? "なし"}」を見た`);
        return;
      }
      const bottom = p.deck.pop();
      if (bottom) {
        const index = Math.min(step.position - 1, p.deck.length);
        p.deck.splice(index, 0, bottom);
        soloLog(g, `${prefix}: 「${bottom.card.name}」をデッキの上から${step.position}枚目に置いた`);
      }
      return;
    }
    case "underCardsToDeckTop": {
      const self = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
      if (!self?.underCards) return;
      const matching = self.underCards.filter((c) => refMatches(c.card, step.ref));
      const taken = takeCards(self.underCards, matching.map((c) => c.uid));
      p.deck.unshift(...taken);
      resolution.context.movedToDeckTop.push(...taken);
      recordAction(resolution, {
        kind: "underCardsToDeckTop",
        cards: taken,
        from: "under",
        to: "deckTop",
        done: taken.length > 0,
      });
      soloLog(g, `${prefix}: 下にあるカード${taken.length}枚をデッキの一番上に置いた`);
      return;
    }
    case "bladeHeartColorConvert":
      p.bladeHeartColorConvert = step.toColor;
      soloLog(g, `${prefix}: ブレードハートの色は${HEART_COLORS[step.toColor]}ハートになった`);
      return;
    case "grantCheerBladeHeart": {
      // P-011 (298): applies to cheer revealed after this grant until
      // live end; printed cost and pre-grant non-blade state decide.
      p.cheerBladeHeartGrants = [
        ...(p.cheerBladeHeartGrants ?? []),
        {
          colorName: step.colorName,
          count: step.count,
          costMax: step.costMax,
          excludeUids: p.cheer.map((c) => c.uid),
        },
      ];
      soloLog(
        g,
        `${prefix}: ライブ終了時まで、エールで公開されるコスト${step.costMax}以下の非ブレードメンバーカードは[${step.colorName}ブレードハート]を持つ`,
      );
      return;
    }
    case "requiredDeltaPerMovedHeart": {
      const total = resolution.context.movedToDeckTop.reduce(
        (sum, c) => sum + (c.card.hearts[step.color] ?? 0),
        0,
      );
      const delta = [...(p.requiredHeartDelta ?? [0, 0, 0, 0, 0, 0, 0])];
      delta[step.color] = (delta[step.color] ?? 0) - total;
      p.requiredHeartDelta = delta;
      attributeOwnRequiredDelta(
        g,
        side,
        resolution.sourceUid,
        delta.map((_, i) => (i === step.color ? -total : 0)),
      );
      soloLog(g, `${prefix}: 必要ハートを${total}個減らした`);
      return;
    }
    case "gainHeartChoiceConditionalNoColor": {
      const hasColor = stageMembersOf(p)
        .filter((m) => refMatches(m.card, step.ref))
        .some((m) => {
          const owned = memberHeartsBladeOf(g, side, m, p.stage.indexOf(m));
          return owned.hearts.slice(1, 7).filter((n) => n > 0).length >= step.min;
        });
      if (!hasColor) {
        const color = selection?.color ?? 1;
        const self = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
        if (self) {
          self.heartBonus[color] = (self.heartBonus[color] ?? 0) + 1;
          soloLog(g, `${prefix}: ${HEART_COLORS[color]}ハート1つを得た`);
        }
      }
      return;
    }
    case "activateLastWaited": {
      const member = stageMembersOf(p).find(
        (m) => m.uid === resolution.context.lastWaitedUid,
      );
      if (member) {
        // P-017: only the activation is blocked; the accompanying
        // heart / blade grant is a separate instruction and still runs.
        const blocked = effectActivateBlocked(g);
        if (member.wait && !blocked) {
          recordTurnEvent(g, {
            type: "activatedMember",
            side,
            uid: member.uid,
            card: member.card,
            sourceSide: side,
            sourceCard: resolution.sourceCard,
          });
        }
        if (!blocked) member.wait = false;
        applyGainToMember(member, step.hearts, step.blade, 1);
        soloLog(
          g,
          blocked
            ? `${prefix}: ${member.card.name}は効果ではアクティブにならなかった（ハート／ブレードは得た）`
            : `${prefix}: ${member.card.name}をアクティブにし、ハート／ブレードを得た`,
        );
      }
      return;
    }
    case "recoverByScoreEnergy": {
      // P-014 (174): pay the chosen live card's printed score in
      // active energy, then recover exactly that card. No selection
      // (or an unaffordable score) pays and recovers nothing.
      const chosen = p.waiting.find((c) => c.uid === selectedUids[0]);
      const cost = chosen ? (chosen.card.liveScore ?? 0) : 0;
      const active = p.energy.filter((e) => !e.wait).length;
      if (chosen && matchesFilter(chosen.card, step.filter) && cost <= active) {
        let toPay = cost;
        for (const e of p.energy) {
          if (toPay <= 0) break;
          if (!e.wait) {
            e.wait = true;
            toPay -= 1;
          }
        }
        const taken = takeCards(p.waiting, [chosen.uid]);
        p.hand.push(...taken);
        resolution.context.recovered.push(...taken);
        recordAction(resolution, {
          kind: "recover",
          side,
          cards: taken,
          from: "waiting",
          to: "hand",
          done: true,
        });
        soloLog(
          g,
          `${prefix}: エネルギー${cost}枚を支払い、控え室の「${chosen.card.name}」を手札に加えた`,
        );
        for (const card of taken) {
          fireAutoEvent(g, {
            type: "recoveredToHand",
            side,
            uid: card.uid,
            card: card.card,
          });
        }
      } else {
        recordAction(resolution, {
          kind: "recover",
          side,
          cards: [],
          from: "waiting",
          to: "hand",
          done: false,
        });
        soloLog(
          g,
          `${prefix}: スコアに等しいエネルギーを支払わず、回収しなかった`,
        );
      }
      return;
    }
    case "recoverMovedToWaiting": {
      const uids = (resolution.context.movedToWaitingUids ?? []).filter((uid) =>
        p.waiting.some((c) => c.uid === uid),
      );
      // P-014 (174): the player chooses which moved card to recover;
      // with no selection (auto fallback) the first moved card is taken.
      const chosenUid =
        selectedUids[0] !== undefined && uids.includes(selectedUids[0])
          ? selectedUids[0]
          : selectedUids.length === 0
            ? uids[0]
            : undefined;
      const taken = takeCards(p.waiting, chosenUid === undefined ? [] : [chosenUid]);
      p.hand.push(...taken);
      resolution.context.recovered.push(...taken);
      soloLog(g, `${prefix}: 「${taken.map((c) => c.card.name).join("」「") || "なし"}」を手札に加えた`);
      return;
    }
    case "movedLiveToDeckTopOrBottom": {
      const uid = resolution.context.movedLiveUid;
      const taken = uid ? takeCards(p.waiting, [uid]) : [];
      if (taken.length > 0) {
        if (selection?.yes === false) {
          p.deck.push(...taken);
          resolution.context.movedToDeckBottom.push(...taken);
        } else {
          p.deck.unshift(...taken);
          resolution.context.movedToDeckTop.push(...taken);
        }
        soloLog(g, `${prefix}: 「${taken[0]?.card.name}」をデッキに置いた`);
        fireAutoEvent(g, { type: "waitingToDeck", side });
      }
      return;
    }
    case "movedLiveUnderSelf": {
      const self = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
      const uid = resolution.context.movedLiveUid;
      const taken = uid ? takeCards(p.waiting, [uid]) : [];
      if (self && taken.length > 0) {
        if (!self.underCards) self.underCards = [];
        self.underCards.push(...taken);
        soloLog(g, `${prefix}: 「${taken[0]?.card.name}」を${self.card.name}の下に置いた`);
      }
      return;
    }
    case "selfWaitingToHand": {
      const taken = takeCards(p.waiting, [resolution.sourceUid]);
      p.hand.push(...taken);
      soloLog(g, `${prefix}: ${resolution.sourceCard.name}を手札に加えた`);
      return;
    }
    case "placeLiveFromHand": {
      const card = p.hand.find((c) => matchesName(c.card.name, step.name));
      if (card && p.liveZone.length < 3) {
        const taken = takeCards(p.hand, [card.uid]);
        const first = taken[0];
        if (first) {
          p.liveZone.push({ uid: first.uid, card: first.card, faceUp: true });
          recordLiveZonePlaced(g, side, [first], {
            side,
            card: resolution.sourceCard,
          });
          soloLog(g, `${prefix}: 「${first.card.name}」をライブカード置き場に置いた`);
          fireAutoEvent(g, { type: "placedLiveZone", side, uid: first.uid, card: first.card });
        }
      }
      return;
    }
    case "gainResolvedMember": {
      const member = stageMembersOf(p).find(
        (m) => m.uid === resolution.context.resolvedMemberUid,
      );
      if (member) {
        if (step.ifNoAllHeart) {
          const owned = memberHeartsBladeOf(g, side, member, p.stage.indexOf(member));
          if (owned.all > 0) return;
        }
        applyGainToMember(member, step.hearts, step.blade, 1);
        soloLog(g, `${prefix}: ${member.card.name}はハート／ブレードを得た`);
      }
      return;
    }
    case "positionChangeResolvedMember": {
      const member = stageMembersOf(p).find(
        (m) => m.uid === resolution.context.resolvedMemberUid,
      );
      const area = selection?.area;
      if (!member || area === undefined) return;
      const from = p.stage.indexOf(member);
      const other = area === from ? null : (p.stage[area] ?? null);
      p.stage[from] = other;
      p.stage[area] = member;
      recordAreaMoved(g, side, member, from, area, {
        side,
        card: resolution.sourceCard,
      });
      if (other) {
        recordAreaMoved(g, side, other, area, from, {
          side,
          card: resolution.sourceCard,
        });
      }
      if (area !== from) {
        fireAutoEvent(g, { type: "move", side, uid: member.uid, fromArea: from, toArea: area, bySide: side, wasWaited: member.wait });
      }
      if (other) fireAutoEvent(g, { type: "move", side, uid: other.uid, fromArea: area, toArea: from, bySide: side, wasWaited: other.wait });
      return;
    }
    case "payEnergyOrDiscard": {
      if (selection?.yes) {
        let left = step.energy;
        for (const energy of p.energy) {
          if (left <= 0) break;
          if (!energy.wait) {
            energy.wait = true;
            left -= 1;
          }
        }
        soloLog(g, `${prefix}: エネルギーを${step.energy}枚支払った`);
      } else {
        resolution.steps.splice(resolution.stepIndex + 1, 0, {
          type: "discard",
          count: step.discard,
        });
        soloLog(g, `${prefix}: エネルギーを支払わなかった`);
      }
      return;
    }
    case "payEnergyVariable": {
      const count = Math.max(0, selection?.count ?? 0);
      let left = count;
      for (const energy of p.energy) {
        if (left <= 0) break;
        if (!energy.wait) {
          energy.wait = true;
          left -= 1;
        }
      }
      resolution.context.paidEnergy = count - left;
      soloLog(g, `${prefix}: エネルギーを${resolution.context.paidEnergy}枚支払った`);
      return;
    }
    case "triggerEnterWaiting": {
      const uid = selectedUids[0];
      const card = p.waiting.find((c) => c.uid === uid);
      if (card) {
        soloLog(g, `${prefix}: 「${card.card.name}」の【登場】能力を発動させる`);
        enqueueTriggeredAbilities(g, side, card.uid, card.card, "enter", {
          triggerZone: "waiting",
        });
      }
      return;
    }
    case "additionalCostChoice": {
      if (selection?.optionIndex === 1) {
        resolution.steps.splice(resolution.stepIndex + 1, 0, {
          type: "waitMembers",
          side: "self",
          count: 2,
          filter: { kind: "メンバー", ref: "Printemps" },
          isCost: true,
        });
      } else {
        resolution.steps.splice(resolution.stepIndex + 1, 0, {
          type: "discard",
          count: 2,
          isCost: true,
        });
      }
      return;
    }
    case "setHeartsFromUnder": {
      const self = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
      const under = self?.underCards?.find(
        (c) => c.uid === resolution.context.underCardUid,
      ) ?? self?.underCards?.[self.underCards.length - 1];
      if (self && under) {
        self.heartOverride = [...under.card.hearts];
        soloLog(g, `${prefix}: ${self.card.name}のハートは下のカードと同じになった`);
      }
      return;
    }
    case "conditional":
    case "choice":
    case "optional":
    case "manual":
      // Expanded by advanceResolution before execution.
      return;
  }
}

function markAbilityUsed(g: SoloGame, resolution: ActiveResolution) {
  if (resolution.markedUsed) return;
  const p = g.players[resolution.side];
  if (!p.usedAbilities) p.usedAbilities = {};
  const key = resolution.context.underCardUid
    ? `${resolution.sourceUid}:u${resolution.context.underCardUid}:${resolution.abilityIndex}`
    : `${resolution.sourceUid}:${resolution.abilityIndex}`;
  p.usedAbilities[key] = (p.usedAbilities[key] ?? 0) + 1;
  resolution.markedUsed = true;
}

function maybeDetermineJudgment(g: SoloGame) {
  if (
    g.phase === "judgment" &&
    g.judgment &&
    !g.judgment.determined &&
    pendingList(g).length === 0 &&
    !g.activeResolution
  ) {
    determineJudgment(g);
  }
}

function finishResolution(g: SoloGame) {
  const resolution = g.activeResolution;
  g.activeResolution = null;
  // P-004 (080): a 【ライブ開始時】 ability counts as resolved only when
  // its processing actually ran (stage "steps"). Declining an optional
  // cost, an unpayable mandatory cost, or an unmet cost condition ends in
  // "costDecision" and does not trigger 能力が解決するたび. With no cost
  // to pay the processing runs, so it triggers regardless of the result
  // (including an inner conditional that did nothing). An ability whose
  // condition was unmet never entered the pending list at all.
  if (
    resolution &&
    resolution.stage === "steps" &&
    (resolution.trigger === "liveStart" || resolution.trigger === "liveSuccess")
  ) {
    const p = g.players[resolution.side];
    const member = stageMembersOf(p).find((m) => m.uid === resolution.sourceUid);
    if (member) {
      fireAutoEvent(g, {
        type: "abilityResolved",
        side: resolution.side,
        timing: resolution.trigger,
        memberUid: member.uid,
        memberCard: member.card,
        area: p.stage.indexOf(member),
      });
    }
  }
  maybeDetermineJudgment(g);
}

/**
 * Advance the active resolution until it needs a player choice or finishes.
 * Returns the prompt when a choice is needed.
 */
/**
 * P-014 (174/175): whether an optional action （〜してもよい。そうした
 * 場合、…) can actually be performed. Paying [E] needs that much
 * active energy; an exact discard needs that many matching hand
 * cards. Accepting an impossible optional action must not throw,
 * must not partially discard, and must not satisfy そうした場合.
 * A missing recovery target does not make the action impossible:
 * costs may be paid even when the effect target is absent.
 */
function optionalActionFeasible(
  g: SoloGame,
  resolution: ActiveResolution,
  steps: EffectStep[],
): boolean {
  const player = g.players[resolution.side];
  let energyNeeded = 0;
  for (const step of steps) {
    if (
      step.type === "conditional" &&
      step.condition.type === "previousActionDone"
    ) {
      break;
    }
    if (step.type === "payEnergy") energyNeeded += step.count;
    if (step.type === "discard" && step.exact) {
      const matching = player.hand.filter((c) =>
        matchesFilter(c.card, step.filter),
      ).length;
      if (matching < step.count) return false;
    }
  }
  return energyNeeded <= player.energy.filter((e) => !e.wait).length;
}

/** 条件に「相手とのライブの合計スコア比較」が入っていて、相手にライブがないときの質問文。 */
function scoreAskQuestion(g: SoloGame, side: Side, condition: AbilityCondition): string | null {
  if (liveCardsOf(g.players[otherSide(side)]).length > 0) return null;
  const found =
    condition.type === "scoreCompare"
      ? condition
      : condition.type === "all"
        ? condition.conditions.find((c) => c.type === "scoreCompare")
        : undefined;
  if (!found || found.type !== "scoreCompare") return null;
  const mine = liveScoreOf(g, side);
  return found.relation === "higher"
    ? `ライブの合計スコア（自分 ${mine}）は相手より高いですか？`
    : `自分と相手のライブの合計スコア（自分 ${mine}）は同じですか？`;
}

/** スコア比較を取り除いた残りの条件（残りがなければ null）。 */
function withoutScoreCompare(condition: AbilityCondition): AbilityCondition | null {
  if (condition.type === "scoreCompare") return null;
  if (condition.type === "all") {
    const rest = condition.conditions.filter((c) => c.type !== "scoreCompare");
    if (rest.length === 0) return null;
    return rest.length === 1 ? rest[0]! : { ...condition, conditions: rest };
  }
  return condition;
}

function advanceResolution(
  g: SoloGame,
  selection?: ResolutionSelection,
): ResolutionPrompt | null {
  const resolution = g.activeResolution;
  if (!resolution) return null;
  const definition = resolutionDefinition(g, resolution);
  if (resolution.stage === "costDecision") {
    if (!selection) return getCurrentPrompt(g);
    if (!selection.yes) {
      soloLog(
        g,
        `${abilityLogPrefix(g, resolution)}: 任意コストを払わず、能力を発動しなかった`,
      );
      finishResolution(g);
      return null;
    }
    const costSteps = effectiveCostSteps(g, resolution.side, definition);
    const pay = canPayCostSteps(g, resolution.side, resolution.sourceUid, costSteps);
    if (!pay.ok) throw new Error(pay.reason ?? "コストを払えません");
    markAbilityUsed(g, resolution);
    resolution.steps = [...costSteps, ...definition.steps];
    resolution.stepIndex = 0;
    resolution.stage = "steps";
    selection = undefined;
  }
  for (let guard = 0; guard < 200; guard += 1) {
    const step = resolution.steps[resolution.stepIndex];
    if (!step) {
      finishResolution(g);
      return null;
    }
    // Peek refresh happens before the choice is presented (10.2.2.2).
    if (step.type === "peek" && !selection) {
      const p = g.players[resolution.side];
      const count = resolveCount(
        g,
        resolution.side,
        resolution.sourceUid,
        step.count,
        resolution.context,
      );
      if (p.deck.length < count && p.waiting.length > 0) {
        refreshDeck(g, resolution.side, "デッキ上を見る前に");
      }
    }
    if (step.type === "conditional") {
      const ask = scoreAskQuestion(g, resolution.side, step.condition);
      let ok: boolean;
      if (ask) {
        if (!selection) return { kind: "scoreAsk", step, question: ask };
        const rest = withoutScoreCompare(step.condition);
        soloLog(
          g,
          `${abilityLogPrefix(g, resolution)}: 相手とのスコア比較は「${selection.yes ? "はい" : "いいえ"}」を選んだ`,
        );
        ok =
          !!selection.yes &&
          (rest === null ||
            evaluateCondition(
              g,
              resolution.side,
              resolution.sourceUid,
              resolution.sourceCard,
              rest,
              resolution.context,
            ));
        selection = undefined;
      } else {
        ok = evaluateCondition(
          g,
          resolution.side,
          resolution.sourceUid,
          resolution.sourceCard,
          step.condition,
          resolution.context,
        );
      }
      soloLog(
        g,
        `${abilityLogPrefix(g, resolution)}: 条件を${ok ? "満たした" : "満たさなかった"}`,
      );
      if (!ok && step.condition.type !== "previousActionNotDone") {
        // A failed follow-up condition means 「そうしたとき」 after it must
        // not fire (e.g. 007 when the live-zone card could not be moved).
        resolution.context.previousActionDone = false;
      }
      resolution.steps.splice(resolution.stepIndex, 1, ...(ok ? step.steps : []));
      continue;
    }
    if (step.type === "choice") {
      if (
        !selection &&
        resolution.side === 0 &&
        step.oppQuestion === "aiScream"
      ) {
        // P-019: the auto opponent answers 「何が好き？」 itself with a
        // tactical judgment — the human is never asked to answer for
        // it. (A human answerer, when the auto side asks, gets the
        // prompt as usual.)
        const prompt = getStepPrompt(g, resolution, step);
        if (prompt) selection = autoSelectionForPrompt(g, resolution, prompt);
      }
      if (step.activateChoice) {
        // P-008 (284/287): exactly one branch, and only a branch whose
        // specified count can be met is choosable.
        const available = step.options
          .map((option, i) =>
            activateOptionAvailable(g, resolution, option) ? i : -1,
          )
          .filter((i) => i >= 0);
        if (available.length === 0) {
          soloLog(
            g,
            `${abilityLogPrefix(g, resolution)}: アクティブにできる対象がないため効果なし`,
          );
          resolution.context.previousActionDone = false;
          markAbilityUsed(g, resolution);
          resolution.stepIndex += 1;
          selection = undefined;
          continue;
        }
        if (!selection && available.length === 1) {
          selection = { optionIndex: available[0] };
        } else if (
          selection?.optionIndex !== undefined &&
          !available.includes(selection.optionIndex)
        ) {
          selection = { optionIndex: available[0] };
        }
      }
      if (!selection) return getStepPrompt(g, resolution, step);
      const indices =
        selection.optionIndices ??
        (selection.optionIndex !== undefined ? [selection.optionIndex] : []);
      const repeatCount = step.repeat
        ? resolveCount(
            g,
            resolution.side,
            resolution.sourceUid,
            step.repeat,
            resolution.context,
          )
        : 1;
      const multiOk =
        step.multi &&
        evaluateCondition(
          g,
          resolution.side,
          resolution.sourceUid,
          resolution.sourceCard,
          step.multi.condition,
          resolution.context,
        );
      if (step.repeat) {
        if (indices.length !== repeatCount) {
          throw new Error(`${repeatCount}つ選んでください`);
        }
      } else if (multiOk) {
        if (indices.length < 1) throw new Error("1つ以上選んでください");
      } else if (indices.length !== 1) {
        throw new Error("1つ選んでください");
      }
      if (!step.allowDuplicate && new Set(indices).size !== indices.length) {
        throw new Error("同じ選択肢は2回選べません");
      }
      if (selection?.note) {
        // P-019: an auto answerer's tactical reasoning (P-010 269 pattern).
        soloLog(g, `${abilityLogPrefix(g, resolution)}: 回答側の判断（${selection.note}）`);
      }
      const chosenSteps: EffectStep[] = [];
      for (const index of indices) {
        const option = step.options[index];
        if (!option) throw new Error("選択肢を選んでください");
        soloLog(g, `${abilityLogPrefix(g, resolution)}: 「${option.label}」を選んだ`);
        chosenSteps.push(...option.steps);
      }
      resolution.steps.splice(resolution.stepIndex, 1, ...chosenSteps);
      selection = undefined;
      continue;
    }
    if (step.type === "optional") {
      if (!selection) return getStepPrompt(g, resolution, step);
      if (selection.yes && optionalActionFeasible(g, resolution, step.steps)) {
        resolution.steps.splice(resolution.stepIndex, 1, ...step.steps);
      } else {
        if (selection.yes) {
          soloLog(
            g,
            `${abilityLogPrefix(g, resolution)}: 任意効果を行える状態ではないため、行わなかった`,
          );
        }
        soloLog(g, `${abilityLogPrefix(g, resolution)}: 任意効果を行わなかった`);
        // Declining is 「そうしなかった」; a 【ターン1回】 ability is still
        // consumed (022 premise).
        resolution.context.previousActionDone = false;
        markAbilityUsed(g, resolution);
        resolution.stepIndex += 1;
      }
      selection = undefined;
      continue;
    }
    if (step.type === "repeatSteps") {
      // P-021: expand the inner steps once per counted unit (cards
      // actually placed for 小泉花陽). Each copy re-prompts, so the
      // target and branch are chosen fresh every time.
      const times = resolveCount(
        g,
        resolution.side,
        resolution.sourceUid,
        step.count,
        resolution.context,
      );
      const copies: EffectStep[] = [];
      for (let i = 0; i < times; i += 1) copies.push(...step.steps);
      if (times === 0) {
        soloLog(g, `${abilityLogPrefix(g, resolution)}: 繰り返しの対象が0のため、追加の処理はなかった`);
      }
      resolution.steps.splice(resolution.stepIndex, 1, ...copies);
      selection = undefined;
      continue;
    }
    if (step.type === "repeatOptional") {
      // P-021 (鬼塚夏美): continue / stop is chosen every round; the
      // waited state of the source member never blocks repeating.
      if (!selection) return getStepPrompt(g, resolution, step);
      if (selection.yes) {
        const nextSteps: EffectStep[] = [...step.steps];
        if (step.remaining > 1) {
          nextSteps.push({ ...step, remaining: step.remaining - 1 });
        }
        resolution.steps.splice(resolution.stepIndex, 1, ...nextSteps);
      } else {
        soloLog(g, `${abilityLogPrefix(g, resolution)}: この手順を繰り返さなかった`);
        resolution.stepIndex += 1;
      }
      selection = undefined;
      continue;
    }
    if (step.type === "discardOrEnergyReturn") {
      // P-022: two-stage step. Stage 1 chooses discard vs return (an
      // empty hand forces the return, Q262); stage 2 chooses which
      // energy state to return when both are present (user ruling).
      const p = g.players[resolution.side];
      const prefix = abilityLogPrefix(g, resolution);
      if (resolution.context.discardOrReturnChoice === undefined) {
        if (p.hand.length === 0) {
          resolution.context.discardOrReturnChoice = "energy";
          soloLog(g, `${prefix}: 手札がないため、エネルギーを戻す`);
        } else {
          if (!selection) return getStepPrompt(g, resolution, step);
          resolution.context.discardOrReturnChoice = selection.yes
            ? "discard"
            : "energy";
          selection = undefined;
        }
      }
      if (!step.isCost) markAbilityUsed(g, resolution);
      if (resolution.context.discardOrReturnChoice === "discard") {
        soloLog(g, `${prefix}: 手札を${step.discard}枚控え室に置くことにした`);
        resolution.steps.splice(resolution.stepIndex, 1, {
          type: "discard",
          count: step.discard,
        });
        resolution.context.discardOrReturnChoice = undefined;
        selection = undefined;
        continue;
      }
      if (p.energy.length === 0) {
        soloLog(g, `${prefix}: 戻せるエネルギーがないため、処理はなかった`);
        resolution.context.previousActionDone = false;
        resolution.context.discardOrReturnChoice = undefined;
        resolution.stepIndex += 1;
        selection = undefined;
        continue;
      }
      const hasActive = p.energy.some((e) => !e.wait);
      const hasWaited = p.energy.some((e) => e.wait);
      if (
        hasActive &&
        hasWaited &&
        resolution.context.discardOrReturnEnergyState === undefined
      ) {
        if (!selection || selection.optionIndex === undefined) {
          return getStepPrompt(g, resolution, step);
        }
        resolution.context.discardOrReturnEnergyState =
          selection.optionIndex === 0 ? "active" : "waited";
        soloLog(
          g,
          `${prefix}: ${selection.optionIndex === 0 ? "アクティブ状態" : "ウェイト状態"}のエネルギーを戻すことにした`,
        );
        selection = undefined;
      }
      const preferred = resolution.context.discardOrReturnEnergyState;
      const ordered = [...p.energy].sort((a, b) => {
        if (!preferred) return Number(b.wait) - Number(a.wait);
        const rank = (e: (typeof p.energy)[number]) =>
          (e.wait ? "waited" : "active") === preferred ? 0 : 1;
        return rank(a) - rank(b);
      });
      let returned = 0;
      for (const slot of ordered) {
        if (returned >= step.energy) break;
        const idx = p.energy.findIndex((e) => e.uid === slot.uid);
        if (idx >= 0) {
          p.energy.splice(idx, 1);
          p.energyDeck.unshift({ uid: slot.uid, card: slot.card });
          returned += 1;
          recordTurnEvent(g, {
            type: "energyToEnergyDeck",
            side: resolution.side,
            uid: slot.uid,
            card: slot.card,
            sourceSide: resolution.side,
            sourceCard: resolution.sourceCard,
          });
        }
      }
      recordAction(resolution, {
        kind: "energyReturn",
        requested: step.energy,
        done: returned > 0,
      });
      resolution.context.previousActionDone = returned > 0;
      soloLog(g, `${prefix}: エネルギーを${returned}枚エネルギーデッキに戻した`);
      if (returned > 0) {
        fireAutoEvent(g, { type: "energyReturned", side: resolution.side });
      }
      resolution.context.discardOrReturnChoice = undefined;
      resolution.context.discardOrReturnEnergyState = undefined;
      resolution.stepIndex += 1;
      selection = undefined;
      continue;
    }
    if (step.type === "manual") {
      if (!selection) return getStepPrompt(g, resolution, step);
      soloLog(g, `${abilityLogPrefix(g, resolution)}: 手動補助で処理済みとして進めた`);
      resolution.stepIndex += 1;
      selection = undefined;
      continue;
    }
    if (step.type === "gainHeartChoice" && resolution.context.pendingHeartColor === undefined) {
      // P-006 (101): no member to grant to means no grant processing at
      // all, including the color choice.
      if (
        step.target === "ownMember" &&
        (!resolution.context.lastGainMemberUid || step.selectNew) &&
        gainMemberCandidates(g, resolution, step).length === 0
      ) {
        soloLog(g, `${abilityLogPrefix(g, resolution)}: 付与対象がいないため効果なし`);
        resolution.stepIndex += 1;
        selection = undefined;
        continue;
      }
      if (!selection || selection.color === undefined) {
        return getStepPrompt(g, resolution, step);
      }
      resolution.context.pendingHeartColor = selection.color;
      selection = undefined;
      continue;
    }
    // Two-phase steps: choose the cards/member first, then the
    // destination/count, without advancing the step in between.
    if (
      step.type === "putUnderMember" &&
      resolution.context.pendingUnderCardUids === undefined
    ) {
      const first = getStepPrompt(g, resolution, step);
      if (!first) {
        executeStep(g, resolution, step, undefined);
        resolution.stepIndex += 1;
        selection = undefined;
        continue;
      }
      if (!selection?.uids || selection.uids.length === 0) return first;
      resolution.context.pendingUnderCardUids = selection.uids;
      selection = undefined;
      continue;
    }
    if (
      step.type === "underEnergyReturn" &&
      resolution.context.pendingUnderEnergyMemberUid === undefined
    ) {
      const first = getStepPrompt(g, resolution, step);
      if (!first) {
        executeStep(g, resolution, step, undefined);
        resolution.stepIndex += 1;
        selection = undefined;
        continue;
      }
      if (!selection?.uids || selection.uids.length === 0) return first;
      resolution.context.pendingUnderEnergyMemberUid = selection.uids[0];
      selection = undefined;
      if (step.mode !== "any") continue;
      const countPrompt = getStepPrompt(g, resolution, step);
      if (countPrompt) return countPrompt;
      continue;
    }
    const prompt = getStepPrompt(g, resolution, step);
    if (
      prompt &&
      !selection &&
      resolution.side === 0 &&
      ((prompt.kind === "selectEnter" && prompt.side === 1) ||
        ((prompt.kind === "selectCards" ||
          prompt.kind === "selectMembers" ||
          prompt.kind === "selectArea" ||
          prompt.kind === "choice" ||
          prompt.kind === "optional") &&
          prompt.ownerSide === 1))
    ) {
      // Both-players effect (052): the auto opponent picks from its own
      // hand/stage instead of the human choosing for it.
      selection = autoSelectionForPrompt(g, resolution, prompt);
    }
    if (prompt && !selection) return prompt;
    if (!step.isCost) markAbilityUsed(g, resolution);
    executeStep(g, resolution, step, selection);
    if (step.type !== "gainHeart" && step.type !== "gainBlade" && step.type !== "gainHeartChoice") {
      resolution.context.lastGainMemberUid = undefined;
    }
    resolution.stepIndex += 1;
    selection = undefined;
  }
  throw new Error("能力解決が長すぎます");
}

/**
 * 人が操作する側の「自動で解決できる」待機能力（先に解決する側のぶん）。
 * 【登場】は、これが1件なら自動で始まり、2件以上なら発動順を選ぶ。
 */
function autoPendingItems(g: SoloGame): PendingAbility[] {
  if (g.activeResolution) return [];
  if (g.phase === "mulligan" || g.phase === "finished") return [];
  const priority = priorityPendingSide(g);
  if (priority === null) return [];
  return pendingList(g).filter((item) => {
    if (item.side !== priority) return false;
    const ability = parsedAbilities(item.sourceCard)[item.abilityIndex];
    return Boolean(ability?.supported || ability?.partial);
  });
}

function abilityLabelOf(item: PendingAbility): string {
  return `「${item.sourceCard.name}」【${TRIGGER_LABELS[item.trigger]}】`;
}

function startResolution(g: SoloGame, pending: PendingAbility) {
  const definition =
    pending.abilityIndex < 0 && pending.context.grantedSteps
      ? ({
          index: -1,
          triggers: [pending.trigger],
          raw: pending.context.grantedLabel ?? "付与された能力",
          body: pending.context.grantedLabel ?? "付与された能力",
          supported: true,
          partial: false,
          activationZone: "stage",
          optionalCost: false,
          costText: null,
          effectText: "",
          costSteps: [],
          steps: pending.context.grantedSteps,
          classification: {
            when: [pending.context.grantedLabel ?? "付与された能力"],
            condition: [],
            conditionSupported: true,
            cost: null,
            costOptional: false,
            commands: pending.context.grantedSteps.map((st) => effectStepLabel(st)),
            status: "auto",
          },
        } as ParsedAbility)
      : parsedAbilities(pending.sourceCard)[pending.abilityIndex];
  if (!definition) throw new Error("能力データが見つかりません");
  const list = pendingList(g);
  const idx = list.findIndex((p) => p.id === pending.id);
  if (idx >= 0) list.splice(idx, 1);
  // P-017 (user ruling): an ability that was negated while waiting
  // (triggered but not yet resolved) does not resolve — it ends
  // without processing its effect.
  if (triggerNegatedFor(g, pending.side, pending.sourceUid, pending.trigger)) {
    soloLog(
      g,
      `${sideLabel(g, pending.side)}: 「${pending.sourceCard.name}」の【${TRIGGER_LABELS[pending.trigger]}】能力は無効化されたため解決しなかった`,
    );
    maybeDetermineJudgment(g);
    return;
  }
  // P-018: a borrowed ability activated for free (Ginco) skips its
  // cost entirely — no optional-cost decision, no cost condition, no
  // payment. A borrowed ability with a normal cost (Kinako) goes
  // through the usual path, so an unpayable cost fizzles it here.
  const borrowedFree = pending.context.borrowedFreeCost === true;
  const costSteps = borrowedFree ? [] : effectiveCostSteps(g, pending.side, definition);
  const resolution: ActiveResolution = {
    pendingId: pending.id,
    side: pending.side,
    sourceUid: pending.sourceUid,
    sourceCard: pending.sourceCard,
    abilityIndex: pending.abilityIndex,
    trigger: pending.trigger,
    stage: definition.optionalCost && !borrowedFree ? "costDecision" : "steps",
    steps: definition.optionalCost && !borrowedFree ? [] : [...costSteps, ...definition.steps],
    stepIndex: 0,
    context: {
      ...pending.context,
      milled: [],
      discarded: [],
      discardedCheer: [],
      revealedHand: [],
      recovered: [],
      movedToDeckBottom: [],
      movedToDeckTop: [],
      // The cheer batch that triggered this ability is its initial
      // 「それら」 set; additional cheer batches stay separate.
      lastActions: pending.context.cheerCards
        ? [
            {
              kind: "cheer",
              side: pending.side,
              sourceUid: pending.sourceUid,
              cards: pending.context.cheerCards,
              from: "deck",
              to: "cheer",
              done: pending.context.cheerCards.length > 0,
            },
          ]
        : [],
    },
    markedUsed: false,
  };
  g.activeResolution = resolution;
  if (!definition.optionalCost && !borrowedFree && definition.costCondition) {
    const conditionOk = evaluateCondition(
      g,
      pending.side,
      pending.sourceUid,
      pending.sourceCard,
      definition.costCondition,
      resolution.context,
    );
    if (!conditionOk) {
      soloLog(
        g,
        `${abilityLogPrefix(g, resolution)}: 条件を満たさないため、コストを払わず発動しなかった`,
      );
      resolution.stage = "costDecision";
      finishResolution(g);
      return;
    }
  }
  if (!definition.optionalCost && costSteps.length > 0) {
    const pay = canPayCostSteps(g, pending.side, pending.sourceUid, costSteps);
    if (!pay.ok) {
      soloLog(
        g,
        `${abilityLogPrefix(g, resolution)}: コストを払えないため発動しなかった（${pay.reason ?? ""}）`,
      );
      resolution.stage = "costDecision";
      finishResolution(g);
      return;
    }
    markAbilityUsed(g, resolution);
  }
  advanceResolution(g);
}

function completeManualPending(g: SoloGame, pendingId: number) {
  const list = pendingList(g);
  const idx = list.findIndex((p) => p.id === pendingId);
  if (idx < 0) return;
  const pending = list.splice(idx, 1)[0];
  if (pending) {
    soloLog(
      g,
      `${sideLabel(g, pending.side)}: 「${pending.sourceCard.name}」【${TRIGGER_LABELS[pending.trigger]}】を手動補助で処理済みとして進めた`,
    );
  }
  maybeDetermineJudgment(g);
}

function cardValue(card: Card): number {
  if (card.kind === "ライブ") {
    return (card.liveScore ?? 0) * 3 + card.hearts.reduce((a, b) => a + b, 0) * 0.2;
  }
  return (
    card.hearts.reduce((a, b) => a + b, 0) * 2 +
    (card.blade ?? 0) * 1.5 +
    (card.cost ?? 0) * 0.3
  );
}

function stepsScore(steps: EffectStep[]): number {
  let score = 0;
  for (const step of steps) {
    switch (step.type) {
      case "draw":
        score += 2 * (typeof step.count === "number" ? step.count : 1);
        break;
      case "score":
        score += 3 * step.amount;
        break;
      case "recover":
      case "peek":
      case "recoverByScoreEnergy":
      case "recoverMovedToWaiting":
        score += 2;
        break;
      case "gainHeart":
      case "gainHeartChoice":
        // P-015: a proportional grant scales with the cost actually
        // paid, so value it above a flat single grant.
        score += step.countFormula ? 3 : 1.5;
        break;
      case "gainBlade":
        score += step.count * (step.countFormula ? 2 : 1);
        break;
      case "gainDiscardedHeartColors":
        score += 3;
        break;
      case "selectMembersUpToDiscarded":
        score += 1;
        break;
      case "payEnergyVariable":
        score -= 0.5;
        break;
      case "grantCheerBladeHeart":
        score += 2;
        break;
      case "waitMembers":
        score += step.side === "opp" ? 2 * Math.min(step.count, 3) : -1;
        break;
      case "activateMembers":
        score += 1.5;
        break;
      case "energyPlace":
        score += 1.5 * (typeof step.count === "number" ? step.count : 1);
        break;
      case "enterFromWaiting":
      case "enterFromHand":
      case "enterSelfFromWaiting":
        score += 3;
        break;
      case "energyUnderSelf":
        score -= 0.5;
        break;
      case "energyActivate":
        score += typeof step.count === "number" ? 0.8 * step.count : 1.5;
        break;
      case "discard":
        score -= 1;
        break;
      case "energyReturn":
        score -= 1;
        break;
      case "discardOrEnergyReturn":
        score -= 1;
        break;
      case "discardAllHand":
        score -= 3;
        break;
      case "memberToWaiting":
        score -= 2 * step.count;
        break;
      case "manual":
        score -= 10;
        break;
      case "grantScore":
        score += 3 * step.amount;
        break;
      case "loseSurplus":
        score += step.side === "opp" ? 2 : -2;
        break;
      case "scorePerSurplus":
      case "grantLiveSuccess":
      case "grantSurplusLoss":
      case "grantConstantGainAllRef":
        score += 2;
        break;
      case "cannotLive":
      case "negateLiveStart":
      case "negateMemberAbilities":
      case "negateSelfAbilities":
        score += 3;
        break;
      case "borrowDiscardedEnter":
        score += 2;
        break;
      case "noEffectActivateThisTurn":
        score += 2;
        break;
      case "armSuccessTieBlock":
      case "cheerFromBottomUntilLiveEnd":
        score += 1;
        break;
      case "cheerExtra":
        score += 1.5;
        break;
      case "memberToHand":
        score -= 1;
        break;
      case "successMatchToDeckTop":
        score += 2;
        break;
      case "underToWaiting":
        score += 0.5;
        break;
      case "repeatSteps":
        score +=
          stepsScore(step.steps) *
          (typeof step.count === "number" ? step.count : 1);
        break;
      case "repeatOptional":
        score += stepsScore(step.steps);
        break;
      case "conditional":
      case "optional":
        score += stepsScore(step.steps) * 0.8;
        break;
      case "choice":
        score += Math.max(0, ...step.options.map((o) => stepsScore(o.steps)));
        break;
      default:
        score += 0.5;
        break;
    }
  }
  return score;
}

/**
 * P-010 (269): the auto opponent's tactical decision for
 * 「相手は手札からライブカードを1枚控え室に置いてもよい。そうしなかった
 * 場合、ライブ終了時まで合計スコア+Nを得る」. This is a judgment, not a
 * fixed rule: it weighs the cheapest live card it could discard
 * (score, required-heart reachability from its current stage, how
 * many live cards it holds, and how close it is to winning) against
 * the impact of giving the source side +N total score (how close the
 * source is to winning and how tight the board is). Kept as a
 * standalone function so a future battle AI can replace it wholesale.
 */
function decideOppDiscardOrGrantScore(
  g: SoloGame,
  sourceSide: Side,
  amount: number,
): { discard: boolean; uid?: number; reason: string } {
  const oppSide = otherSide(sourceSide);
  const source = g.players[sourceSide];
  const opp = g.players[oppSide];
  const lives = opp.hand.filter((c) => c.card.kind === "ライブ");
  if (lives.length === 0) {
    return { discard: false, reason: "手札にライブカードがない" };
  }
  // Hearts the opponent's stage currently provides (cheer excluded:
  // at 登場 time the live has not started, so this is the base the
  // required hearts must be reachable from).
  const owned = ownedHeartsOf(g, oppSide);
  const liveValue = (card: Card): { value: number; deficit: number } => {
    const required = card.hearts;
    let deficit = 0;
    for (let i = 0; i < 7; i += 1) {
      deficit += Math.max(0, (required[i] ?? 0) - (owned.hearts[i] ?? 0));
    }
    deficit = Math.max(0, deficit - owned.all);
    let value = 2 + (card.liveScore ?? 0) * 1.2;
    // Reachability: a live that can already be succeeded is precious;
    // one far out of reach is expendable.
    if (deficit === 0) value += 3;
    else if (deficit <= 2) value += 1.5;
    else if (deficit >= 5) value -= 1.5;
    // Scarcity: the only live card in hand is next turn's live.
    if (lives.length === 1) value += 2.5;
    else if (lives.length === 2) value += 1;
    else if (lives.length >= 4) value -= 1;
    // One success from winning: every reachable live is a finisher.
    if (opp.success.length >= 2 && deficit <= 2) value += 3;
    return { value, deficit };
  };
  const cheapest = lives
    .map((c) => ({ playCard: c, ...liveValue(c.card) }))
    .sort((a, b) => a.value - b.value)[0];
  if (!cheapest) return { discard: false, reason: "手札にライブカードがない" };
  // Impact of +N: bigger when the source is close to winning and
  // when the two boards are tight enough that one point flips the
  // live comparison (stage hearts + active blades as the proxy).
  const boardPower = (side: Side): number => {
    const o = ownedHeartsOf(g, side);
    return (
      o.hearts.reduce((a, b) => a + b, 0) + o.all + bladeTotalOf(g, side)
    );
  };
  const tightness = Math.max(
    0,
    3 - Math.abs(boardPower(sourceSide) - boardPower(oppSide)) / 4,
  );
  const grantImpact =
    amount *
    (3 +
      source.success.length * 1.5 +
      (source.success.length >= 2 ? 3 : 0) +
      (opp.success.length >= 2 ? 1 : 0) +
      tightness);
  const discard = cheapest.value < grantImpact;
  const reason =
    `捨てる候補「${cheapest.playCard.card.name}」の価値${cheapest.value.toFixed(1)}` +
    `（スコア${cheapest.playCard.card.liveScore ?? 0}・必要ハート不足${cheapest.deficit}` +
    `・手札のライブ${lives.length}枚・成功${opp.success.length}枚）` +
    ` vs 合計スコア+${amount}の影響${grantImpact.toFixed(1)}` +
    `（相手成功${source.success.length}枚・盤面差${Math.abs(boardPower(sourceSide) - boardPower(oppSide))}）` +
    ` → ${discard ? "捨てる" : "捨てない"}`;
  return discard
    ? { discard: true, uid: cheapest.playCard.uid, reason }
    : { discard: false, reason };
}

/**
 * P-019: the auto opponent's tactical answer to 愛♡スクリ～ム！
 * 「何が好き？」. The answerer (the opponent of the live's owner)
 * weighs the three answer groups from its own side:
 * - flavors: both players discard their least valuable hand card, so
 *   the net is the source's loss minus the answerer's own loss;
 * - 「あなた」: both draw 1 — worth more the smaller the hand is, and
 *   nothing when there is nothing to draw;
 * - それ以外: every member on both stages gains a blade until live
 *   end. Extra blades are extra cheer cards this live phase, worth
 *   more the larger the side's remaining required-heart deficit and
 *   the more active members can cheer.
 * Kept standalone so a future battle AI can replace it wholesale.
 */
function decideAiScreamAnswer(
  g: SoloGame,
  sourceSide: Side,
): { optionIndex: number; reason: string } {
  const answererSide = otherSide(sourceSide);
  const answerer = g.players[answererSide];
  const source = g.players[sourceSide];
  const cheapestLoss = (ownerSide: Side): { name: string; value: number } => {
    const owner = g.players[ownerSide];
    let best: { name: string; value: number } = { name: "なし", value: 0 };
    for (const c of owner.hand) {
      const value = handKeepValue(g, ownerSide, c.card);
      if (best.name === "なし" || value < best.value) {
        best = { name: c.card.name, value };
      }
    }
    return best;
  };
  const sourceLoss = cheapestLoss(sourceSide);
  const answererLoss = cheapestLoss(answererSide);
  const flavorNet = sourceLoss.value - answererLoss.value;
  const drawValue = (ownerSide: Side): number => {
    const owner = g.players[ownerSide];
    if (owner.deck.length === 0 && owner.waiting.length === 0) return 0;
    return Math.max(0.4, 3.2 - owner.hand.length * 0.5);
  };
  const drawNet = drawValue(answererSide) - drawValue(sourceSide);
  const bladeBenefit = (ownerSide: Side): number => {
    const owner = g.players[ownerSide];
    const active = stageMembersOf(owner).filter((m) => !m.wait).length;
    if (active === 0) return 0;
    const owned = ownedHeartsOf(g, ownerSide);
    const required = requiredHeartsOf(g, ownerSide);
    let deficit = 0;
    for (let i = 0; i < 7; i += 1) {
      deficit += Math.max(0, (required[i] ?? 0) - (owned.hearts[i] ?? 0));
    }
    deficit = Math.max(0, deficit - owned.all);
    const perBlade = deficit > 0 ? 0.9 : 0.25;
    return active * perBlade * (owner.success.length >= 2 ? 1.3 : 1);
  };
  const bladeNet = bladeBenefit(answererSide) - bladeBenefit(sourceSide);
  const nets = [flavorNet, drawNet, bladeNet];
  let optionIndex = 0;
  for (let i = 1; i < nets.length; i += 1) {
    if ((nets[i] ?? 0) > (nets[optionIndex] ?? 0)) optionIndex = i;
  }
  const labels = [
    "チョコミント／ストロベリーフレイバー／クッキー＆クリーム",
    "あなた",
    "それ以外",
  ];
  const fmt = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}`;
  const reason =
    `フレーバーは相手の最安手札「${sourceLoss.name}」(価値${sourceLoss.value.toFixed(1)})` +
    `と自分の最安手札「${answererLoss.name}」(価値${answererLoss.value.toFixed(1)})の交換で差分${fmt(flavorNet)}、` +
    `「あなた」は両者1ドロー（自分の手札${answerer.hand.length}枚・相手${source.hand.length}枚）で差分${fmt(drawNet)}、` +
    `それ以外は両ステージ全員ブレード（自分の利益${bladeBenefit(answererSide).toFixed(1)}・相手の利益${bladeBenefit(sourceSide).toFixed(1)}）で差分${fmt(bladeNet)}` +
    ` → 「${labels[optionIndex] ?? ""}」と回答`;
  return { optionIndex, reason };
}

/**
 * P-012 (116/125): tactical keep value for the auto side's own hand.
 * A live card is worth its score and how reachable its required hearts
 * are from the current stage (the only live in hand is next turn's
 * live); a member is worth its hearts/blade, discounted when its cost
 * is far above the energy available and when the stage already holds
 * the same name. Standalone so a future battle AI can replace it.
 */
function handKeepValue(g: SoloGame, ownerSide: Side, card: Card): number {
  const owner = g.players[ownerSide];
  if (card.kind === "ライブ") {
    const owned = ownedHeartsOf(g, ownerSide);
    let deficit = 0;
    for (let i = 0; i < 7; i += 1) {
      deficit += Math.max(0, (card.hearts[i] ?? 0) - (owned.hearts[i] ?? 0));
    }
    deficit = Math.max(0, deficit - owned.all);
    let value = 4 + (card.liveScore ?? 0) * 1.6;
    if (deficit === 0) value += 3;
    else if (deficit <= 2) value += 1.5;
    else if (deficit >= 6) value -= 2;
    const lives = owner.hand.filter((c) => c.card.kind === "ライブ").length;
    if (lives <= 1) value += 2.5;
    else if (lives >= 4) value -= 1;
    if (owner.success.length >= 2 && deficit <= 2) value += 2;
    return value;
  }
  if (card.kind !== "メンバー") return 0;
  let value = cardValue(card);
  const energy = owner.energy.length;
  const cost = card.cost ?? 0;
  if (cost > energy + 6) value -= 2;
  else if (cost <= energy + 2) value += 1;
  if (stageMembersOf(owner).some((m) => matchesName(m.card.name, card.name))) {
    value -= 1.5;
  }
  if (parsedAbilities(card).length > 0) value += 1;
  return value;
}

function autoSelectionForPrompt(
  g: SoloGame,
  resolution: ActiveResolution,
  prompt: ResolutionPrompt,
): ResolutionSelection {
  const side = resolution.side;
  const p = g.players[side];
  switch (prompt.kind) {
    case "optionalCost": {
      if (!prompt.canPay) return { yes: false };
      const definition = resolutionDefinition(g, resolution);
      const costScore = stepsScore(definition.costSteps);
      const effectScore = stepsScore(definition.steps);
      // Waiting oneself at live start costs cheer blades; be conservative.
      const waitsSelf = definition.costSteps.some((s) => s.type === "waitSelf");
      if (waitsSelf && resolution.trigger === "liveStart") return { yes: false };
      const discards = definition.costSteps.some((s) => s.type === "discard");
      if (discards && p.hand.length <= 2) return { yes: false };
      return { yes: effectScore + costScore > 0 };
    }
    case "choice": {
      const step = prompt.step;
      if (step.type === "borrowDiscardedEnter") {
        // P-018: the auto side borrows the most valuable 【登場】
        // ability of the card it just discarded.
        const target = borrowTargetOf(resolution, step);
        let best = 0;
        let bestScore = Number.NEGATIVE_INFINITY;
        target.abilities.forEach((ability, i) => {
          const value =
            stepsScore(ability.steps) +
            (step.freeCost ? 0 : stepsScore(ability.costSteps));
          if (value > bestScore) {
            bestScore = value;
            best = i;
          }
        });
        return { optionIndex: best };
      }
      if (step.type === "choice" && step.oppQuestion === "aiScream") {
        // P-019: the auto opponent answers 「何が好き？」 with a
        // tactical judgment; the reasoning is logged on execute.
        const decision = decideAiScreamAnswer(g, side);
        return { optionIndex: decision.optionIndex, note: decision.reason };
      }
      if (step.type !== "choice") return { optionIndex: prompt.options.length > 1 ? 1 : 0 };
      const scored = step.options
        .map((option, i) => {
          let score = option.supported ? stepsScore(option.steps) : -10;
          // P-013 (134): a conditional branch may be chosen even when
          // its condition is unmet (it then does nothing), but the auto
          // side prefers a branch that actually does something.
          if (
            option.steps.length > 0 &&
            option.steps.every(
              (s) =>
                s.type === "conditional" &&
                !evaluateCondition(
                  g,
                  side,
                  resolution.sourceUid,
                  resolution.sourceCard,
                  s.condition,
                  resolution.context,
                ),
            )
          ) {
            score = -5;
          }
          // P-009 (164): an unperformable branch may be chosen, but the
          // auto side prefers a branch that actually does something.
          const recover = option.steps.find((s) => s.type === "recover");
          if (recover && recover.type === "recover" && !recover.upTo) {
            const targetSide =
              recover.side === "opp" ? otherSide(side) : side;
            const zone =
              recover.from === "waiting"
                ? g.players[targetSide].waiting
                : recover.from === "cheer"
                  ? p.cheer
                  : recover.from === "success"
                    ? p.success
                    : [];
            const candidates = zone
              .filter((c) =>
                matchesRecoverCard(g, resolution, c.card, recover.filter),
              )
              .map((c) => c.card);
            if (
              !recoverCountFeasible(
                recover,
                candidates,
                (card, filter) =>
                  matchesRecoverCard(g, resolution, card, filter),
                recover.countSameAsDiscarded
                  ? resolution.context.discarded.length
                  : recover.count,
              )
            ) {
              score = -5;
            }
          }
          return { i, score };
        })
        .sort((a, b) => b.score - a.score);
      if (step.repeat) {
        const count = resolveCount(g, side, resolution.sourceUid, step.repeat, resolution.context);
        const best = scored[0]?.i ?? 0;
        return { optionIndices: Array.from({ length: count }, () => best) };
      }
      if (step.multi) {
        const multiOk = evaluateCondition(
          g,
          side,
          resolution.sourceUid,
          resolution.sourceCard,
          step.multi.condition,
          resolution.context,
        );
        if (multiOk) {
          const positive = scored.filter((x) => x.score > 0).map((x) => x.i);
          return { optionIndices: positive.length > 0 ? positive : [scored[0]?.i ?? 0] };
        }
      }
      return { optionIndex: scored[0]?.i ?? 0 };
    }
    case "optional": {
      const step = prompt.step;
      if (step.type === "optional") {
        // 061: returning energy only pays when the opponent then has
        // more energy than you.
        const returns = step.steps.filter((s) => s.type === "energyReturn");
        if (returns.length > 0) {
          const count = returns.reduce(
            (sum, s) => sum + (s.type === "energyReturn" ? s.count : 0),
            0,
          );
          const oppEnergy = g.players[otherSide(side)].energy.length;
          return { yes: oppEnergy - (p.energy.length - count) >= 1 };
        }
      }
      if (step.type === "repeatOptional") {
        // P-021 (鬼塚夏美): keep repeating while there is a deck to
        // mill (the waiting room refreshes into it) and the procedure
        // still scores; stop otherwise.
        return {
          yes:
            p.deck.length + p.waiting.length > 0 &&
            stepsScore(step.steps) > 0,
        };
      }
      if (step.type === "oppDiscardOrGrantScore") {
        // P-010 (269): tactical judgment by the deciding opponent,
        // never a fixed always-discard / never-discard rule.
        const decision = decideOppDiscardOrGrantScore(g, side, step.amount);
        return {
          yes: decision.discard,
          uids: decision.uid !== undefined ? [decision.uid] : [],
          note: decision.reason,
        };
      }
      if (step.type === "payEnergyOrDiscard") return { yes: p.hand.length <= 2 };
      if (step.type === "discardOrEnergyReturn") {
        // P-022: with no energy to return the discard is free of the
        // alternative; otherwise keep the energy unless the hand is
        // plentiful. The energy-state choice falls through to the
        // choice default (a waited energy goes back first).
        if (p.energy.length === 0) return { yes: true };
        return { yes: p.hand.length >= 4 };
      }
      if (
        step.type === "optional" &&
        !optionalActionFeasible(g, resolution, step.steps)
      ) {
        return { yes: false };
      }
      return { yes: step.type === "optional" && stepsScore(step.steps) > 0 };
    }
    case "choosePlayer":
      return { side };
    case "selectCount": {
      // P-015: pay in whole proportional units (e.g. [E]4つにつき
      // スコア+1 pays a multiple of 4, never a wasted remainder).
      const divisor = resolution.steps.flatMap((s) =>
        (s.type === "score" || s.type === "gainBlade" || s.type === "gainHeart") &&
        s.countFormula?.kind === "paidEnergyDiv"
          ? [s.countFormula.divisor]
          : [],
      )[0];
      if (divisor && divisor > 1) {
        return { count: Math.floor(prompt.max / divisor) * divisor };
      }
      return { count: prompt.max };
    }
    case "manual":
    case "scoreAsk":
      return { yes: true };
    case "selectCards": {
      const selectable = prompt.candidates.filter((c) => c.selectable);
      if (prompt.step.type === "revealHandVariable") {
        // P-010 (264): reveal a subset whose current-cost total hits
        // one of the listed values; reveal none when no subset does
        // (zero revealed grants nothing, which beats a wrong total).
        const values = resolution.steps.flatMap((s) =>
          s.type === "conditional" && s.condition.type === "revealedCostTotalIn"
            ? s.condition.values
            : [],
        );
        const items = selectable.map((c) => ({
          uid: c.uid,
          cost: handCostOf(g, side, c.uid, c.card),
        }));
        let best: number[] = [];
        const search = (i: number, sum: number, picked: number[]) => {
          if (values.includes(sum) && picked.length > 0) {
            if (best.length === 0 || picked.length < best.length) {
              best = [...picked];
            }
            return;
          }
          if (i >= items.length || sum > Math.max(...values, 0)) return;
          const item = items[i];
          if (!item) return;
          search(i + 1, sum + item.cost, [...picked, item.uid]);
          search(i + 1, sum, picked);
        };
        if (values.length > 0) search(0, 0, []);
        return { uids: best };
      }
      // P-012 (116/125): the auto side discards its least valuable
      // cards and keeps its most valuable ones, judged tactically
      // (handKeepValue), not by a fixed kind order.
      const bothHand =
        prompt.step.type === "discardToHandSize" ||
        prompt.step.type === "keepHandShuffleBottom";
      const ownerSide = prompt.ownerSide ?? side;
      const valueOf = (card: Card) =>
        bothHand ? handKeepValue(g, ownerSide, card) : cardValue(card);
      // P-014 (170): when the recovery needs every name of the
      // revealed card, reveal a card that actually enables a
      // recovery (best recoverable card first), not merely the
      // highest-value live card.
      const revealForNameRecovery =
        prompt.step.type === "revealHand" &&
        resolution.steps.some(
          (s) =>
            s.type === "recover" && s.filter?.nameIncludesRevealedNames,
        );
      const revealValue = (card: Card): number => {
        const names = constituentNames(card.name);
        let best = -1;
        for (const c of g.players[side].waiting) {
          if (c.card.kind !== "ライブ") continue;
          if (names.every((name) => matchesName(c.card.name, name))) {
            best = Math.max(best, cardValue(c.card));
          }
        }
        return best;
      };
      const sorted = [...selectable].sort((a, b) => {
        if (revealForNameRecovery) {
          const diff = revealValue(b.card) - revealValue(a.card);
          if (diff !== 0) return diff;
        }
        return prompt.purpose === "discard" ||
          prompt.purpose === "handBottom" ||
          prompt.purpose === "handTop"
          ? valueOf(a.card) - valueOf(b.card)
          : valueOf(b.card) - valueOf(a.card);
      });
      if (prompt.step.type === "recoverByScoreEnergy") {
        // P-014 (174): tactical — pay only when the recovered live
        // card is worth more than the energy it costs.
        let bestUid: number | undefined;
        let bestNet = 0;
        for (const candidate of selectable) {
          const net =
            handKeepValue(g, side, candidate.card) -
            (candidate.card.liveScore ?? 0) * 1.5;
          if (net > bestNet) {
            bestNet = net;
            bestUid = candidate.uid;
          }
        }
        return { uids: bestUid === undefined ? [] : [bestUid] };
      }
      if (prompt.purpose === "reorder") {
        return { uids: prompt.candidates.map((c) => c.uid) };
      }
      const count = prompt.min > 0 ? prompt.min : Math.min(prompt.max, sorted.length);
      // For optional recovery/search, take the best card if it is useful.
      // P-014 (173): a capped same-count discard takes the capped
      // maximum (lowest-value eligible cards), because each placed
      // card is recovered as a live card in the same number.
      // P-015: when the effect scales with the number discarded
      // (proportional grant / heart colors / equal-count selection),
      // the auto side discards up to the maximum, lowest-value first,
      // instead of accepting the cost and discarding zero.
      const proportionalDiscard = resolution.steps.some(
        (s) =>
          ((s.type === "gainBlade" || s.type === "gainHeart") &&
            s.countFormula?.kind === "discardedCount") ||
          s.type === "gainDiscardedHeartColors" ||
          s.type === "selectMembersUpToDiscarded",
      );
      const take =
        prompt.min === 0 &&
        prompt.purpose === "discard" &&
        !proportionalDiscard &&
        !(
          prompt.step.type === "discard" && prompt.step.capByWaitingFilter
        )
          ? 0
          : count;
      if (prompt.step.type === "successMatchToDeckTop") {
        // P-021 (キセキヒカル): take the most valuable eligible live
        // cards, at most one per success-live copy of the same name;
        // the pick order becomes the deck-top order.
        const caps = successNameCaps(g, side, prompt.step.ref);
        const used = new Map<string, number>();
        const chosen: typeof sorted = [];
        for (const candidate of sorted) {
          if (chosen.length >= prompt.max) break;
          const cap = caps.get(candidate.card.name) ?? 0;
          const soFar = used.get(candidate.card.name) ?? 0;
          if (soFar >= cap) continue;
          used.set(candidate.card.name, soFar + 1);
          chosen.push(candidate);
        }
        return { uids: chosen.map((c) => c.uid) };
      }
      if (prompt.step.type === "recover" && prompt.step.filterGroups) {
        // P-009 (160): fill each category with distinct cards.
        const chosen: typeof sorted = [];
        for (const group of prompt.step.filterGroups) {
          let filled = 0;
          for (const candidate of sorted) {
            if (filled >= group.count) break;
            if (chosen.some((c) => c.uid === candidate.uid)) continue;
            if (!matchesRecoverCard(g, resolution, candidate.card, group.filter)) continue;
            chosen.push(candidate);
            filled += 1;
          }
        }
        return { uids: chosen.map((c) => c.uid) };
      }
      if (
        prompt.step.type === "recover" &&
        prompt.step.filter?.distinctNames
      ) {
        const chosen: typeof sorted = [];
        for (const candidate of sorted) {
          if (chosen.length >= take) break;
          const trial = [...chosen, candidate];
          if (
            distinctNameCount(trial.map((c) => c.card)) !== trial.length
          ) {
            continue;
          }
          chosen.push(candidate);
        }
        return { uids: chosen.map((c) => c.uid) };
      }
      if (prompt.step.type === "selectWaitingForOppChoice") {
        // P-019: present the most valuable differently-named pair —
        // the opponent hands back the lesser of the two, so the
        // pair's floor is what the selection secures.
        const chosen: typeof sorted = [];
        for (const candidate of sorted) {
          if (chosen.length >= take) break;
          const trial = [...chosen, candidate];
          if (
            distinctNameCount(trial.map((c) => c.card)) !== trial.length
          ) {
            continue;
          }
          chosen.push(candidate);
        }
        return { uids: chosen.map((c) => c.uid) };
      }
      if (prompt.step.type === "oppChosenToHand") {
        // P-019: the auto opponent hands the ability user the card
        // worth least to the user (tactical pick, not the best card).
        const worst = [...selectable].sort(
          (a, b) =>
            handKeepValue(g, side, a.card) - handKeepValue(g, side, b.card),
        )[0];
        return { uids: worst ? [worst.uid] : [] };
      }
      return { uids: sorted.slice(0, take).map((c) => c.uid) };
    }
    case "selectMembers": {
      // P-008: already-in-state members are selectable, but the auto
      // side prefers a selection that actually helps it: activating
      // its own waited members / waiting the opponent's active ones,
      // and wasting a forced own-wait or opponent-activate on a
      // member whose state would not change.
      const preferChange = (c: (typeof prompt.candidates)[number]): boolean => {
        if (prompt.purpose === "activate") {
          return c.side === side ? c.wait : !c.wait;
        }
        if (prompt.purpose === "wait") {
          return c.side === side ? c.wait : !c.wait;
        }
        return false;
      };
      // P-011 paired gains (302/306): prefer a first member that still
      // leaves a valid second recipient, so the auto side does not
      // block its own second grant.
      const leavesSecondGain = (
        c: (typeof prompt.candidates)[number],
      ): boolean => {
        if (prompt.purpose !== "gain") return false;
        const next = resolution.steps[resolution.stepIndex + 1];
        if (
          !next ||
          (next.type !== "gainHeart" &&
            next.type !== "gainBlade" &&
            next.type !== "gainHeartChoice") ||
          !next.selectNew
        ) {
          return false;
        }
        const saved = resolution.context.lastGainMemberUid;
        resolution.context.lastGainMemberUid = c.uid;
        try {
          return gainMemberCandidates(g, resolution, next).length > 0;
        } finally {
          resolution.context.lastGainMemberUid = saved;
        }
      };
      const sorted = [...prompt.candidates].sort((a, b) => {
        const pref = Number(preferChange(b)) - Number(preferChange(a));
        if (pref !== 0) return pref;
        const pair =
          Number(leavesSecondGain(b)) - Number(leavesSecondGain(a));
        if (pair !== 0) return pair;
        if (prompt.purpose === "wait" && prompt.step.type === "waitMembers" && prompt.step.side === "self") {
          return (a.card.blade ?? 0) - (b.card.blade ?? 0);
        }
        if (prompt.purpose === "waiting") {
          return cardValue(a.card) - cardValue(b.card);
        }
        return cardValue(b.card) - cardValue(a.card);
      });
      const count = prompt.min > 0 ? prompt.min : Math.min(prompt.max, sorted.length);
      const chosen: typeof sorted = [];
      const usedNames = new Set<string>();
      for (const candidate of sorted) {
        if (chosen.length >= count) break;
        if (
          prompt.step.type === "waitMembers" &&
          prompt.step.filter?.distinctNames &&
          usedNames.has(candidate.card.name)
        ) {
          continue;
        }
        chosen.push(candidate);
        usedNames.add(candidate.card.name);
      }
      return { uids: chosen.map((c) => c.uid) };
    }
    case "declare": {
      const step = prompt.step;
      if (step.type === "declareName") {
        // P-016: name the deck-bottom card when it is a ref member, so
        // the mill take-back actually fires.
        const bottom = p.deck[p.deck.length - 1];
        if (bottom && bottom.card.kind === "メンバー") {
          const idx = prompt.options.findIndex((name) =>
            matchesName(bottom.card.name, name),
          );
          if (idx >= 0) return { optionIndex: idx };
        }
        return { optionIndex: 0 };
      }
      if (step.type === "declareNumber") {
        // P-016: declare the deck top's cost — a member then always
        // takes the hand branch (and the blade branch too on a match).
        const top = p.deck[0];
        if (top && top.card.cost !== null && top.card.cost !== undefined) {
          const idx = prompt.options.indexOf(String(top.card.cost));
          if (idx >= 0) return { optionIndex: idx };
        }
        return { optionIndex: 0 };
      }
      return { optionIndex: 0 };
    }
    case "selectHeart": {
      if (prompt.step.type === "declareColor") {
        // P-016: pick the color the deck top 5 matches most (member
        // possessed hearts + live required hearts), so the count
        // condition has its best chance to hold.
        let bestColor = prompt.colors[0] ?? 1;
        let bestCount = -1;
        for (const color of prompt.colors) {
          const count = p.deck.slice(0, 5).filter((c) =>
            c.card.kind === "メンバー"
              ? matchesFilter(c.card, { kind: "メンバー", heartColor: color })
              : c.card.kind === "ライブ"
                ? matchesFilter(c.card, { kind: "ライブ", requiredHeartColor: color })
                : false,
          ).length;
          if (count > bestCount) {
            bestCount = count;
            bestColor = color;
          }
        }
        return { color: bestColor };
      }
      const owned = ownedHeartsOf(g, side);
      const required = requiredHeartsOf(g, side);
      let best = prompt.colors[0] ?? 1;
      let bestDeficit = -Infinity;
      for (const color of prompt.colors) {
        const deficit = (required[color] ?? 0) - (owned.hearts[color] ?? 0);
        if (deficit > bestDeficit) {
          bestDeficit = deficit;
          best = color;
        }
      }
      return { color: best };
    }
    case "selectArea":
      return { area: prompt.areas[0] };
    case "selectEnter": {
      const target = g.players[prompt.side];
      const emptyArea = prompt.areas.find((area) => !target.stage[area]);
      // Optional enters (最大N枚まで) are skipped rather than replacing a
      // member already on stage.
      if (prompt.optional && emptyArea === undefined) return { uids: [] };
      const best = [...prompt.candidates].sort(
        (a, b) => cardValue(b.card) - cardValue(a.card),
      )[0];
      return { uids: best ? [best.uid] : [], area: emptyArea ?? prompt.areas[0] };
    }
    case "formation":
      return { permutation: [0, 1, 2] };
  }
}

function activatedAbilityState(
  g: SoloGame,
  side: Side,
  sourceUid: number,
  sourceCard: Card,
  zone: "stage" | "hand" | "waiting",
  ability: ParsedAbility,
): { legal: boolean; reason?: string } {
  if (!ability.triggers.includes("activated")) {
    return { legal: false, reason: "起動能力ではありません" };
  }
  if (!ability.supported && !ability.partial) {
    return { legal: false, reason: ability.manualReason ?? "自動処理対象外です" };
  }
  if (g.phase !== "normal" || g.actor !== side) {
    return { legal: false, reason: "起動は自分のメインフェイズにだけ行えます" };
  }
  if (hasPendingAbilities(g)) {
    return { legal: false, reason: "待機中の能力を先に解決してください" };
  }
  if (ability.activationZone !== zone) {
    return { legal: false, reason: "この領域では起動できません" };
  }
  const area = g.players[side].stage.findIndex((m) => m?.uid === sourceUid);
  if (!positionMatches(ability, area >= 0 ? area : undefined)) {
    return { legal: false, reason: "エリア条件を満たしていません" };
  }
  if (
    ability.oncePerTurn !== undefined &&
    abilityUsedCount(g, side, sourceUid, ability.index) >= ability.oncePerTurn
  ) {
    return { legal: false, reason: `ターン${ability.oncePerTurn}回の制限に達しています` };
  }
  const context: Partial<ResolutionContext> = { sourceArea: area >= 0 ? area : undefined };
  if (
    ability.activationCondition &&
    !evaluateCondition(g, side, sourceUid, sourceCard, ability.activationCondition, context)
  ) {
    return { legal: false, reason: "起動条件を満たしていません" };
  }
  if (
    ability.costCondition &&
    !evaluateCondition(g, side, sourceUid, sourceCard, ability.costCondition, context)
  ) {
    return { legal: false, reason: "コストを払えるタイミングではありません" };
  }
  for (const lockSide of [0, 1] as Side[]) {
    for (const member of stageMembersOf(g.players[lockSide])) {
      for (const effect of constantEffectsOf(member.card)) {
        if (effect.kind !== "activatedLock") continue;
        if ((sourceCard.cost ?? 999) > effect.costMax) continue;
        if (
          effect.condition &&
          !evaluateCondition(g, lockSide, member.uid, member.card, effect.condition, {})
        ) {
          continue;
        }
        return { legal: false, reason: "常時能力により起動できません" };
      }
    }
  }
  const pay = canPayCostSteps(g, side, sourceUid, effectiveCostSteps(g, side, ability));
  if (!pay.ok) return { legal: false, reason: pay.reason ?? "コストを払えません" };
  return { legal: true };
}

function startActivatedAbility(
  g: SoloGame,
  side: Side,
  sourceUid: number,
  sourceCard: Card,
  zone: "stage" | "hand" | "waiting",
  abilityIndex: number,
) {
  const ability = parsedAbilities(sourceCard)[abilityIndex];
  if (!ability) throw new Error("能力データが見つかりません");
  const state = activatedAbilityState(g, side, sourceUid, sourceCard, zone, ability);
  if (!state.legal) throw new Error(state.reason ?? "起動できません");
  const area = g.players[side].stage.findIndex((m) => m?.uid === sourceUid);
  g.abilitySeq = (g.abilitySeq ?? 0) + 1;
  soloLog(g, `${sideLabel(g, side)}: 「${sourceCard.name}」の【起動】能力を起動`);
  startResolution(g, {
    id: g.abilitySeq,
    side,
    sourceUid,
    sourceCard,
    abilityIndex,
    trigger: "activated",
    context: { sourceArea: area >= 0 ? area : undefined, triggerZone: zone },
  });
}

/** Play a member from hand. Throws with a readable message when illegal. */
function playMember(
  g: SoloGame,
  side: Side,
  uid: number,
  area: number,
  baton: boolean,
  options?: {
    batonArea2?: number;
    optionalCost?: boolean;
    /** P-022: stage members to wait for a waitDistinctRef play cost. */
    optionalWaitUids?: number[];
  },
) {
  if (g.phase !== "normal" || g.actor !== side) {
    throw new Error("メンバーは自分のメインフェイズにだけ登場できます");
  }
  assertNoPendingAbilities(g);
  if (area < 0 || area > 2) throw new Error("登場エリアが不正です");
  const p = g.players[side];
  const idx = p.hand.findIndex((c) => c.uid === uid);
  const entry = p.hand[idx];
  if (!entry) throw new Error("そのカードは手札にありません");
  if (entry.card.kind !== "メンバー") throw new Error("メンバーカードだけ登場できます");
  for (const effect of constantEffectsOf(entry.card)) {
    if (
      effect.kind === "cannotPlayUnlessRef" &&
      !stageMembersOf(p).some((m) => refMatches(m.card, effect.ref))
    ) {
      throw new Error(`『${effect.ref}』メンバーがステージにいないため登場できません`);
    }
  }
  const existing = p.stage[area] ?? null;
  if (existing && existing.enteredTurn === g.turn) {
    throw new Error(
      `${AREA_NAMES[area]}にはこのターン登場したメンバーがいるため、そのエリアは指定できません。別のエリアを指定してください`,
    );
  }
  const doubleBaton = hasConstantKind(entry.card, "doubleBaton");
  const second =
    options?.batonArea2 !== undefined && options.batonArea2 !== area
      ? (p.stage[options.batonArea2] ?? null)
      : null;
  if (second) {
    if (!doubleBaton) throw new Error("このメンバーは2人とバトンタッチできません");
    if (!existing) throw new Error("バトンタッチ元が2人いません");
    if (existing.enteredTurn === g.turn || second.enteredTurn === g.turn) {
      throw new Error("このターン登場したメンバーとは2人バトンタッチできません");
    }
  }
  const leaving = [existing, second].filter((m): m is StageMember => Boolean(m));
  for (const member of leaving) {
    for (const effect of constantEffectsOf(member.card)) {
      if (effect.kind === "cannotBaton") {
        if (!effect.ref || refMatches(entry.card, effect.ref)) {
          throw new Error(`${member.card.name}とはバトンタッチできません`);
        }
      }
    }
  }
  let cost = playCostOf(g, side, uid, entry.card);
  // Optional play costs (deterministic shapes only).
  let optionalNote = "";
  if (options?.optionalCost) {
    for (const effect of constantEffectsOf(entry.card)) {
      if (effect.kind !== "optionalPlayCost") continue;
      if (effect.mode === "shuffleWaitingMembers") {
        const members = p.waiting.filter((c) => c.card.kind === "メンバー");
        const taken = takeCards(p.waiting, members.map((c) => c.uid));
        p.deck.push(...shuffle(taken));
        cost = Math.max(0, cost - (effect.amount ?? 0));
        optionalNote = `（控え室のメンバー${taken.length}枚をデッキへ、コスト-${effect.amount ?? 0}）`;
        if (taken.length > 0) fireAutoEvent(g, { type: "waitingToDeck", side });
      } else if (effect.mode === "discardNamed") {
        const names = effect.names ?? [];
        const taken: PlayCard[] = [];
        for (const name of names) {
          const found = p.hand.find(
            (c) => c.uid !== uid && matchesName(c.card.name, name),
          );
          if (!found) throw new Error(`手札に「${name}」がありません`);
          taken.push(...takeCards(p.hand, [found.uid]));
        }
        p.waiting.push(...taken);
        cost = effect.costSet ?? cost;
        optionalNote = `（「${names.join("」「")}」を控え室へ、コスト${cost}）`;
        fireAutoEvent(g, { type: "handDiscarded", side });
      } else if (effect.mode === "waitDistinctRef") {
        // P-022 （南 ことり): wait `count` differently-named 『ref』
        // members on your own stage. Already-waited members cannot be
        // chosen and do not count (user ruling); a member leaving by
        // this play's baton touch may be chosen (Q320). The reduction
        // applies to this play's energy cost, on top of the baton
        // reduction computed below.
        const ref = effect.ref ?? "";
        const count = effect.count ?? 2;
        const uids = options?.optionalWaitUids ?? [];
        if (uids.length !== count || new Set(uids).size !== uids.length) {
          throw new Error(
            `コスト軽減には名前の異なる『${ref}』メンバーを${count}人選んでください`,
          );
        }
        const targets = uids.map((targetUid) =>
          stageMembersOf(p).find((m) => m.uid === targetUid),
        );
        if (targets.some((t) => !t)) {
          throw new Error("ウェイトにするメンバーがステージにいません");
        }
        const members = targets as StageMember[];
        for (const member of members) {
          if (member.wait) {
            throw new Error(
              `すでにウェイト状態の${member.card.name}は対象に選べません`,
            );
          }
          if (!refMatches(member.card, ref)) {
            throw new Error(`${member.card.name}は『${ref}』メンバーではありません`);
          }
        }
        if (distinctNameCount(members.map((m) => m.card)) < count) {
          throw new Error(
            `名前の異なる『${ref}』メンバーを${count}人選んでください`,
          );
        }
        for (const member of members) {
          member.wait = true;
          fireAutoEvent(g, {
            type: "memberWaited",
            side,
            uid: member.uid,
            card: member.card,
            bySide: side,
            byRef: entry.card.groupName,
          });
        }
        cost = Math.max(0, cost - (effect.amount ?? 0));
        optionalNote = `（${members.map((m) => m.card.name).join("・")}をウェイトに、コスト-${effect.amount ?? 0}）`;
      }
    }
  }
  const doBaton = baton && existing !== null && cost > 0;
  let reduction = 0;
  if (doBaton) {
    reduction = leaving.reduce(
      (sum, m) => sum + memberCostOf(g, side, m, p.stage.indexOf(m)),
      0,
    );
    for (const member of stageMembersOf(p)) {
      for (const effect of constantEffectsOf(member.card)) {
        if (
          effect.kind === "batonReductionBonus" &&
          member.wait &&
          refMatches(entry.card, effect.ref)
        ) {
          reduction += 1;
        }
      }
    }
  }
  const payment = Math.max(0, cost - reduction);
  if (activeEnergyOf(p) < payment) {
    throw new Error(
      `エネルギーが足りません（必要${payment}枚 / アクティブ${activeEnergyOf(p)}枚）`,
    );
  }
  let left = payment;
  for (const e of p.energy) {
    if (left <= 0) break;
    if (!e.wait) {
      e.wait = true;
      left -= 1;
    }
  }
  const handIdx = p.hand.findIndex((c) => c.uid === uid);
  if (handIdx >= 0) p.hand.splice(handIdx, 1);
  soloLog(
    g,
    `${sideLabel(g, side)}: ${entry.card.name}（コスト${cost}）を${AREA_NAMES[area]}に登場${
      existing
        ? doBaton
          ? `（${leaving.map((m) => m.card.name).join("・")}とバトンタッチ、支払い${payment}）`
          : `（${existing.card.name}は控え室へ、支払い${payment}）`
        : `（支払い${payment}）`
    }${optionalNote}`,
  );
  const batonFromList = doBaton ? leaving.map((m) => m.card) : [];
  // P-010 (260) / P-012: snapshot both sources at baton time, before
  // either leaves the stage (cost fluctuations, refs, ability included).
  const batonSources = doBaton
    ? leaving.map((m) => batonSnapshotOf(g, side, m, p.stage.indexOf(m)))
    : [];
  const batonFromCosts = batonSources.map((source) => source.cost);
  if (second && options?.batonArea2 !== undefined) {
    const secondArea = options.batonArea2;
    releaseUnderCards(p, second);
    clearUsedAbilities(p, second.uid);
    p.stage[secondArea] = null;
    p.waiting.push({ uid: second.uid, card: second.card });
    enqueueStageLeave(g, side, second, secondArea, entry);
    fireAutoEvent(g, {
      type: "batonLeave",
      side,
      uid: second.uid,
      card: second.card,
      enteredCard: entry.card,
    });
  }
  enterMemberToStage(g, side, entry, area, doBaton, {
    from: "hand",
    batonFromList,
    batonFromCosts,
    batonSources,
  });
}

function otherSide(side: Side): Side {
  return side === 0 ? 1 : 0;
}

/** マリガン確定。両者終わったらエネルギー3枚を置いてターン1へ。 */
function confirmMulligan(g: SoloGame, side: Side, returnUids: number[]) {
  if (g.phase !== "mulligan" || g.actor !== side) {
    throw new Error("今はマリガンできません");
  }
  const p = g.players[side];
  if (new Set(returnUids).size !== returnUids.length) {
    throw new Error("同じカードを複数回選ぶことはできません");
  }
  const returned = p.hand.filter((c) => returnUids.includes(c.uid));
  p.hand = p.hand.filter((c) => !returnUids.includes(c.uid));
  if (returned.length > 0) {
    drawCards(g, side, returned.length, "マリガン");
    p.deck = shuffle([...p.deck, ...returned]);
    soloLog(
      g,
      `${sideLabel(g, side)}: マリガンで${returned.length}枚を戻してシャッフル`,
    );
  } else {
    soloLog(g, `${sideLabel(g, side)}: マリガンなし（初手キープ）`);
  }
  if (side === g.first && !hasNoTurn(g, otherSide(side))) {
    g.actor = otherSide(side);
    soloLog(g, `${sideLabel(g, g.actor)}のマリガン`);
  } else {
    for (const s of [0, 1] as Side[]) {
      if (hasNoTurn(g, s)) continue;
      const placed = placeEnergy(g, s, 3, false);
      soloLog(g, `${sideLabel(g, s)}: エネルギーを${placed}枚置いた`);
    }
    // P-005: turn 1's history starts at the first normal phase;
    // mulligan actions are not 「このターン」 events.
    g.turnHistory = [];
    g.logStart = true;
    soloLog(g, `ターン${g.turn}開始`);
    startNormalPhase(g, g.first);
  }
}

function endNormalPhase(g: SoloGame) {
  if (g.phase !== "normal") throw new Error("今はメインフェイズではありません");
  assertNoPendingAbilities(g);
  const side = g.actor;
  soloLog(g, `${sideLabel(g, side)}のメインフェイズ終了`);
  if (side === g.first && !hasNoTurn(g, otherSide(side))) {
    startNormalPhase(g, otherSide(side));
  } else {
    g.phase = "liveSet";
    g.actor = g.first;
    soloLog(g, `ライブカードセットフェイズ: ${sideLabel(g, g.actor)}から`);
  }
}

/** ライブを裏向きにセットし、置いた枚数だけドローする。 */
function confirmLiveSet(g: SoloGame, side: Side, uids: number[]) {
  if (g.phase !== "liveSet" || g.actor !== side) {
    throw new Error("カードをセットできるのは自分のライブセットの番だけです");
  }
  assertNoPendingAbilities(g);
  const p = g.players[side];
  const limit = Math.max(0, 3 + (p.liveSetLimitDelta ?? 0));
  if (uids.length > limit) throw new Error(`ライブは最大${limit}枚までセットできます`);
  if (new Set(uids).size !== uids.length) {
    throw new Error("同じカードを複数回選ぶことはできません");
  }
  const chosen = p.hand.filter((c) => uids.includes(c.uid));
  p.hand = p.hand.filter((c) => !uids.includes(c.uid));
  for (const c of chosen) {
    p.liveZone.push({ uid: c.uid, card: c.card, faceUp: false });
  }
  recordLiveZonePlaced(g, side, chosen);
  soloLog(g, `${sideLabel(g, side)}: カードを${chosen.length}枚裏向きにセット`);
  p.liveSetLimitDelta = 0;
  if (chosen.length > 0) drawCards(g, side, chosen.length, "ライブセット");
  if (side === g.first && !hasNoTurn(g, otherSide(side))) {
    g.actor = otherSide(side);
    soloLog(g, `${sideLabel(g, g.actor)}のライブセット`);
  } else {
    g.phase = "performance";
    g.actor = g.first;
    g.perfStep = "reveal";
    soloLog(g, `パフォーマンスフェイズ: ${sideLabel(g, g.actor)}から`);
  }
}

/** ライブセット中、手札1枚を裏向きに置く（ダブルタップ用）。ドローは確定時。 */
function setLiveCard(g: SoloGame, side: Side, uid: number) {
  if (g.phase !== "liveSet" || g.actor !== side) {
    throw new Error("カードをセットできるのは自分のライブセットの番だけです");
  }
  assertNoPendingAbilities(g);
  const p = g.players[side];
  const limit = Math.max(0, 3 + (p.liveSetLimitDelta ?? 0));
  if (p.liveZone.length >= limit) throw new Error(`ライブは最大${limit}枚までセットできます`);
  const idx = p.hand.findIndex((c) => c.uid === uid);
  if (idx < 0) throw new Error("そのカードは手札にありません");
  const [card] = p.hand.splice(idx, 1);
  if (!card) throw new Error("そのカードは手札にありません");
  p.liveZone.push({ uid: card.uid, card: card.card, faceUp: false });
  soloLog(g, `${sideLabel(g, side)}: カードを裏向きにセット（${p.liveZone.length}枚目）`);
}

/** ライブセット確定前に、置いたカードを手札へ戻す（ダブルタップ用）。 */
function unsetLiveCard(g: SoloGame, side: Side, uid: number) {
  if (g.phase !== "liveSet" || g.actor !== side) {
    throw new Error("セットしたカードを戻せるのは自分のライブセットの番だけです");
  }
  const p = g.players[side];
  const idx = p.liveZone.findIndex((slot) => slot.uid === uid && !slot.faceUp);
  if (idx < 0) throw new Error("そのカードはセットされていません");
  const [slot] = p.liveZone.splice(idx, 1);
  if (!slot) throw new Error("そのカードはセットされていません");
  p.hand.push({ uid: slot.uid, card: slot.card });
  soloLog(g, `${sideLabel(g, side)}: セットしたカードを手札に戻した（残り${p.liveZone.length}枚）`);
}

/** ライブセット確定: 置いた枚数だけドローして次の番へ。 */
function finishLiveSet(g: SoloGame, side: Side) {
  if (g.phase !== "liveSet" || g.actor !== side) {
    throw new Error("ライブセットを確定できるのは自分の番だけです");
  }
  assertNoPendingAbilities(g);
  const p = g.players[side];
  const count = p.liveZone.length;
  // P-005 (086): placement is recorded at confirmation; a tentative
  // card taken back before this point was never placed.
  recordLiveZonePlaced(g, side, p.liveZone);
  p.liveSetLimitDelta = 0;
  soloLog(g, `${sideLabel(g, side)}: カード${count}枚のセットを確定`);
  if (count > 0) drawCards(g, side, count, "ライブセット");
  if (side === g.first && !hasNoTurn(g, otherSide(side))) {
    g.actor = otherSide(side);
    soloLog(g, `${sideLabel(g, g.actor)}のライブセット`);
  } else {
    g.phase = "performance";
    g.actor = g.first;
    g.perfStep = "reveal";
    soloLog(g, `パフォーマンスフェイズ: ${sideLabel(g, g.actor)}から`);
  }
}

/** Enqueue abilities the holder gains from cards under it. */
function enqueueUnderGrantAbilities(
  g: SoloGame,
  side: Side,
  member: StageMember,
  timing: "liveStart" | "liveSuccess",
) {
  for (const effect of constantEffectsOf(member.card)) {
    if (effect.kind !== "underGrant" || !effect.timings.includes(timing)) continue;
    for (const under of member.underCards ?? []) {
      if (!matchesFilter(under.card, effect.filter)) continue;
      for (const ability of parsedAbilities(under.card)) {
        if (!ability.triggers.includes(timing)) continue;
        enqueueAbility(g, side, member.uid, under.card, ability, timing, {
          sourceArea: g.players[side].stage.indexOf(member),
          triggerZone: "stage",
          underCardUid: under.uid,
        });
      }
    }
  }
}

/** ライブ公開: 非ライブは控え室へ。ライブが無ければそのまま終了。 */
function revealLives(g: SoloGame, side: Side) {
  if (g.phase !== "performance" || g.actor !== side || g.perfStep !== "reveal") {
    throw new Error("今はライブを公開できません");
  }
  assertNoPendingAbilities(g);
  const p = g.players[side];
  const cannotLive =
    Boolean(p.cannotLiveTurn) ||
    (stageMembersOf(p).length <= 1 &&
      stageMembersOf(p).some((m) => hasConstantKind(m.card, "cannotLiveAlone")));
  const nonLives = p.liveZone.filter(
    (s) => s.card.kind !== "ライブ" || cannotLive,
  );
  p.liveZone = cannotLive
    ? []
    : p.liveZone.filter((s) => s.card.kind === "ライブ");
  for (const s of p.liveZone) s.faceUp = true;
  for (const s of nonLives) p.waiting.push({ uid: s.uid, card: s.card });
  // P-005 (089): recorded before live-start abilities resolve, whatever
  // the reason the card left the live-card zone.
  recordLiveZoneToWaiting(g, side, nonLives);
  if (cannotLive) {
    p.cannotLiveTurn = false;
    soloLog(g, `${sideLabel(g, side)}: ライブできないため、セットしたカードはすべて控え室へ`);
  }
  if (p.pendingRequiredDelta) {
    const delta = [...(p.requiredHeartDelta ?? [0, 0, 0, 0, 0, 0, 0])];
    p.pendingRequiredDelta.forEach((n, i) => {
      if (i < 7) delta[i] = (delta[i] ?? 0) + n;
    });
    p.requiredHeartDelta = delta;
    p.pendingRequiredDelta = undefined;
  }
  if (nonLives.length > 0) {
    soloLog(
      g,
      `${sideLabel(g, side)}: セットした非ライブ${nonLives.length}枚（${nonLives
        .map((s) => s.card.name)
        .join("、")}）を控え室へ`,
    );
  }
  if (p.liveZone.length === 0) {
    p.perfResult = "none";
    p.perfScore = null;
    g.perfStep = "done";
    soloLog(g, `${sideLabel(g, side)}: ライブカードが無いためパフォーマンス終了`);
  } else {
    g.perfStep = "liveStart";
    soloLog(
      g,
      `${sideLabel(g, side)}: ライブ公開「${p.liveZone
        .map((s) => s.card.name)
        .join("」「")}」`,
    );
    const negated =
      Boolean(p.negateLiveStartTurn) ||
      stageMembersOf(g.players[otherSide(side)]).some((m) =>
        hasConstantKind(m.card, "negateLiveStart"),
      );
    if (p.negateLiveStartTurn) p.negateLiveStartTurn = false;
    if (negated) {
      soloLog(g, `${sideLabel(g, side)}: 【ライブ開始時】能力は発動しませんでした`);
    } else {
      p.stage.forEach((member, area) => {
        if (member) {
          enqueueTriggeredAbilities(g, side, member.uid, member.card, "liveStart", {
            sourceArea: area,
            triggerZone: "stage",
          });
          enqueueUnderGrantAbilities(g, side, member, "liveStart");
        }
      });
    }
    for (const slot of p.liveZone) {
      enqueueTriggeredAbilities(g, side, slot.uid, slot.card, "liveStart", {
        triggerZone: "liveZone",
      });
    }
    if (pendingList(g).length === 0) {
      soloLog(g, `${sideLabel(g, side)}: ライブ開始時能力はありません`);
    }
  }
}

/**
 * P-017: whether this player's cheer is performed from the deck
 * bottom — a stage member's constant, or an effect that switched the
 * cheer source until live end. Covers the normal cheer, re-cheer and
 * additional cheer alike.
 */
function cheerFromBottomOf(p: SoloPlayer): boolean {
  return (
    Boolean(p.cheerFromBottomUntilLiveEnd) ||
    stageMembersOf(p).some((m) => hasConstantKind(m.card, "cheerFromBottom"))
  );
}

/** エール: アクティブメンバーのブレード合計分を公開し、ドローアイコン分引く。 */
function doCheer(g: SoloGame, side: Side, extra = 0) {
  if (g.phase !== "performance" || g.actor !== side || g.perfStep !== "liveStart") {
    throw new Error("エールはライブ開始時の処理の後に1回だけ行えます");
  }
  assertNoPendingAbilities(g);
  const p = g.players[side];
  if (p.liveZone.length === 0) {
    p.perfResult = "none";
    p.perfScore = null;
    g.perfStep = "done";
    soloLog(g, `${sideLabel(g, side)}: ライブカードが無いためエールを行わずパフォーマンス終了`);
    return { revealed: 0, drawIcons: 0 };
  }
  const blades = bladeTotalOf(g, side);
  const count = Math.max(0, blades + extra);
  const fromBottom = cheerFromBottomOf(p);
  let revealed = 0;
  const batch: PlayCard[] = [];
  for (let i = 0; i < count; i += 1) {
    if (p.deck.length === 0) {
      if (!refreshDeck(g, side, "エール中に")) break;
    }
    const top = fromBottom ? p.deck.pop() : p.deck.shift();
    if (!top) break;
    p.cheer.push(top);
    batch.push(top);
    revealed += 1;
  }
  p.lastCheerBatch = batch;
  if (extra === 0) p.cheerWasZero = revealed === 0;
  const drawIcons = p.cheer.reduce(
    (sum, c) => sum + bladeHeartOf(c.card).draw,
    0,
  );
  const unknown = p.cheer.filter((c) => bladeHeartOf(c.card).unknown);
  soloLog(
    g,
    `${sideLabel(g, side)}: エール（ブレード合計${blades}${extra ? `＋追加${extra}` : ""}）で${revealed}枚公開${
      drawIcons > 0 ? `、ドローアイコン${drawIcons}個` : ""
    }`,
  );
  if (unknown.length > 0) {
    soloLog(
      g,
      `「${unknown.map((c) => c.card.name).join("」「")}」のブレードハート（${unknown
        .map((c) => c.card.bladeHeart)
        .join("、")}）は自動判定対象外です。必要ならハート一時修正で補ってください`,
    );
  }
  // Only icons not already drawn (e.g. by an earlier effect cheer) draw now.
  const newDrawIcons = Math.max(0, drawIcons - p.cheerDrawnIcons);
  p.cheerDrawnIcons = drawIcons;
  g.perfStep = "cheer";
  return { revealed, drawIcons: newDrawIcons };
}

interface PerfSummary {
  side: Side;
  success: boolean;
  lives: Array<{ name: string; score: number | null }>;
  score: number | null;
  /** 失敗時: 不足している要素（表示用の文章）。 */
  shortages: string[];
  required: number[];
  owned: number[];
  ownedAll: number;
  /** 成功時: スコアの内訳（ラベルと点数）。 */
  breakdown: Array<{ label: string; value: number }>;
}

/** ライブ判定の結果をポップアップ表示用にまとめる（ライブカードが無ければ null）。 */
function perfSummaryOf(before: SoloGame, after: SoloGame, side: Side): PerfSummary | null {
  const result = after.players[side].perfResult;
  if (result !== "success" && result !== "fail") return null;
  if (before.players[side].perfResult === result) return null;
  if (result === "success") {
    const lives = after.players[side].liveZone.map((slot) => ({
      name: slot.card.name,
      score: slot.card.liveScore,
    }));
    const chk = checkLives(after, side);
    const ap = after.players[side];
    const breakdown: Array<{ label: string; value: number }> = [];
    let known = 0;
    for (const slot of liveCardsOf(ap)) {
      const v = liveCardScoreOf(slot);
      known += v;
      breakdown.push({ label: `ライブカード「${slot.card.name}」`, value: v });
    }
    const cheerScore = ap.cheer.reduce((sum, c) => sum + bladeHeartOf(c.card).score, 0);
    if (cheerScore) {
      known += cheerScore;
      breakdown.push({ label: "エール（ブレードハートのスコア）", value: cheerScore });
    }
    const granted =
      ap.scoreBonus + stageMembersOf(ap).reduce((sum, m) => sum + (m.grantedScore ?? 0), 0);
    if (granted) {
      known += granted;
      breakdown.push({ label: "効果で加算されたスコア", value: granted });
    }
    const rest = (ap.perfScore ?? 0) - known;
    if (rest !== 0) breakdown.push({ label: "常時効果などによる加減", value: rest });
    return {
      side,
      success: true,
      breakdown,
      lives,
      score: after.players[side].perfScore,
      shortages: [],
      required: chk.required,
      owned: chk.owned.hearts,
      ownedAll: chk.owned.all,
    };
  }
  const chk = checkLives(before, side);
  const lives = before.players[side].liveZone.map((slot) => ({
    name: slot.card.name,
    score: slot.card.liveScore,
  }));
  const shortages: string[] = [];
  if (before.players[side].cannotLiveTurn) {
    shortages.push("このターンはライブできない効果がかかっています");
  }
  let wild = chk.owned.all;
  const lacking: string[] = [];
  for (let i = 1; i < 7; i += 1) {
    let d = Math.max(0, (chk.required[i] ?? 0) - (chk.owned.hearts[i] ?? 0));
    const use = Math.min(wild, d);
    wild -= use;
    d -= use;
    if (d > 0) lacking.push(`${HEART_EMOJI[i]}×${d}`);
  }
  if (lacking.length > 0) shortages.push(`色が足りない：${lacking.join(" ")}`);
  const ownedTotal = chk.owned.hearts.reduce((a, b) => a + b, 0) + chk.owned.all;
  const requiredTotal = chk.required.reduce((a, b) => a + b, 0);
  if (ownedTotal < requiredTotal) {
    shortages.push(`ハートの合計が${requiredTotal - ownedTotal}個足りない（必要${requiredTotal}／あり${ownedTotal}）`);
  }
  if (shortages.length === 0) shortages.push("必要ハートを満たせませんでした");
  return {
    side,
    success: false,
    lives,
    score: null,
    breakdown: [],
    shortages,
    required: chk.required,
    owned: chk.owned.hearts,
    ownedAll: chk.owned.all,
  };
}

/** 必要ハート判定。失敗なら全ライブを控え室へ（8.3.17）。 */
function judgePerformance(g: SoloGame, side: Side) {
  if (g.phase !== "performance" || g.actor !== side || g.perfStep !== "cheer") {
    throw new Error("ライブ判定はエールの後に1回だけ行えます");
  }
  assertNoPendingAbilities(g);
  const p = g.players[side];
  const check = checkLives(g, side);
  if (check.success) {
    p.perfResult = "success";
    p.perfScore = liveScoreOf(g, side);
    const surplus = computeSurplus(g, side);
    p.surplusHearts = surplus.hearts;
    p.surplusAll = surplus.all;
    p.surplusLost = 0;
    // P-005 (099): the opponent's success this turn, read at judgement.
    recordTurnEvent(g, { type: "liveSucceeded", side });
    fireAutoEvent(g, { type: "liveSuccess", side });
    soloLog(
      g,
      `${sideLabel(g, side)}: ライブ成功（スコア合計${p.perfScore}）。ライブ成功時能力は勝敗判定フェイズで処理します`,
    );
  } else {
    p.perfResult = "fail";
    p.perfScore = null;
    p.surplusHearts = [0, 0, 0, 0, 0, 0, 0];
    p.surplusAll = 0;
    const names = p.liveZone.map((s) => s.card.name).join("」「");
    const failed = [...p.liveZone];
    for (const s of failed) p.waiting.push({ uid: s.uid, card: s.card });
    recordLiveZoneToWaiting(g, side, failed);
    p.liveZone = [];
    for (const s of failed) {
      fireAutoEvent(g, {
        type: "liveZoneLiveToWaiting",
        side,
        uid: s.uid,
        card: s.card,
      });
    }
    soloLog(
      g,
      `${sideLabel(g, side)}: 必要ハートを満たせずライブ失敗。「${names}」はすべて控え室へ`,
    );
  }
  g.perfStep = "done";
}

function endPerformance(g: SoloGame) {
  if (g.phase !== "performance" || g.perfStep !== "done") {
    throw new Error("パフォーマンスの処理が終わっていません");
  }
  assertNoPendingAbilities(g);
  const side = g.actor;
  const opponent = otherSide(side);
  for (const member of stageMembersOf(g.players[opponent])) {
    if (member.grantedSurplusLoss) {
      g.abilitySeq = (g.abilitySeq ?? 0) + 1;
      pendingList(g).push({
        id: g.abilitySeq,
        side: opponent,
        sourceUid: member.uid,
        sourceCard: member.card,
        abilityIndex: -1,
        trigger: "autoEvent",
        context: {
          triggerZone: "stage",
          grantedSteps: [{ type: "loseSurplus", side: "opp" }],
          grantedLabel: "相手のパフォーマンス終了時、相手は余剰ハートをすべて失う",
        },
      });
      soloLog(g, `${member.card.name}の付与能力が誘発（余剰ハート喪失）`);
    }
  }
  if (pendingList(g).length > 0) return;
  if (side === g.first && !hasNoTurn(g, otherSide(side))) {
    g.actor = otherSide(side);
    g.perfStep = "reveal";
    soloLog(g, `${sideLabel(g, g.actor)}のパフォーマンスフェイズ`);
  } else {
    enterJudgment(g);
  }
}

/** ライブ勝敗判定フェイズ開始: ライブ成功時能力を待機させ、解決後に勝者を決める。 */
function enterJudgment(g: SoloGame) {
  g.phase = "judgment";
  g.judgment = {
    scores: [null, null],
    winners: [],
    pending: [],
    moved: [false, false],
    determined: false,
  };
  // 8.4.4: ライブが成功した事象が発生し、チェックタイミングで
  // ライブ成功時能力を解決してから合計スコアを比較する（8.4.5-8.4.6）。
  for (const side of [0, 1] as Side[]) {
    const p = g.players[side];
    if (p.liveZone.length === 0) continue;
    p.stage.forEach((member, area) => {
      if (member) {
        enqueueTriggeredAbilities(g, side, member.uid, member.card, "liveSuccess", {
          sourceArea: area,
          triggerZone: "stage",
        });
        enqueueUnderGrantAbilities(g, side, member, "liveSuccess");
        // P-017: granted 【ライブ成功時】 abilities are negated too.
        if (member.grantedLiveSuccess && !member.negatedTriggers?.includes("liveSuccess")) {
          g.abilitySeq = (g.abilitySeq ?? 0) + 1;
          pendingList(g).push({
            id: g.abilitySeq,
            side,
            sourceUid: member.uid,
            sourceCard: member.card,
            abilityIndex: -1,
            trigger: "liveSuccess",
            context: {
              sourceArea: area,
              triggerZone: "stage",
              grantedSteps: member.grantedLiveSuccess.steps,
              grantedLabel: member.grantedLiveSuccess.label,
            },
          });
        }
        for (const effect of constantEffectsOf(member.card)) {
          if (effect.kind !== "grantLiveSuccess") continue;
          if (member.negatedTriggers?.includes("liveSuccess")) continue;
          if (
            effect.condition &&
            !evaluateCondition(g, side, member.uid, member.card, effect.condition, {})
          ) {
            continue;
          }
          g.abilitySeq = (g.abilitySeq ?? 0) + 1;
          pendingList(g).push({
            id: g.abilitySeq,
            side,
            sourceUid: member.uid,
            sourceCard: member.card,
            abilityIndex: -1,
            trigger: "liveSuccess",
            context: {
              sourceArea: area,
              triggerZone: "stage",
              grantedSteps: effect.steps,
              grantedLabel: effect.label,
            },
          });
        }
      }
    });
    for (const slot of p.liveZone) {
      enqueueTriggeredAbilities(g, side, slot.uid, slot.card, "liveSuccess", {
        triggerZone: "liveZone",
      });
      if (slot.negatedTriggers?.includes("liveSuccess")) continue;
      for (const granted of slot.grantedLiveSuccess ?? []) {
        g.abilitySeq = (g.abilitySeq ?? 0) + 1;
        pendingList(g).push({
          id: g.abilitySeq,
          side,
          sourceUid: slot.uid,
          sourceCard: slot.card,
          abilityIndex: -1,
          trigger: "liveSuccess",
          context: {
            triggerZone: "liveZone",
            grantedSteps: granted.steps,
            grantedLabel: granted.label,
          },
        });
      }
    }
    for (const cheerCard of p.cheer) {
      enqueueTriggeredAbilities(g, side, cheerCard.uid, cheerCard.card, "liveSuccess", {
        triggerZone: "cheer",
      });
    }
  }
  g.actor = priorityPendingSide(g) ?? g.first;
  if (pendingList(g).length > 0) {
    soloLog(g, "ライブ成功時能力を解決してから勝敗を判定します");
  } else {
    determineJudgment(g);
  }
}

/** ライブ成功時能力の解決後に合計スコアを比較し、勝利者を決定する。 */
function determineJudgment(g: SoloGame) {
  if (!g.judgment || g.judgment.determined) return;
  const scores: Array<number | null> = [0, 1].map((s) => {
    const p = g.players[s as Side];
    return p.liveZone.length > 0 ? liveScoreOf(g, s as Side) : null;
  });
  let winners: Side[] = [];
  const a = scores[0] ?? null;
  const b = scores[1] ?? null;
  if (a !== null && b !== null) {
    winners = a === b ? [0, 1] : a > b ? [0] : [1];
  } else if (a !== null) {
    winners = [0];
  } else if (b !== null) {
    winners = [1];
  }
  let pending = winners.filter((s) => {
    const p = g.players[s];
    if (winners.length === 2 && p.liveZone.length === 2) return false;
    const eligible = p.liveZone.some((slot) => !cannotSuccessCard(slot.card));
    const altRef = altSuccessRefOf(g, s);
    const altEligible =
      altRef !== null &&
      p.waiting.some((c) => c.card.kind === "ライブ" && refMatches(c.card, altRef));
    return eligible || altEligible;
  });
  // P-017: an armed tie block is judged now, at winner determination:
  // equal totals mean neither player places into the success-live
  // zone (the unplaced lives go to the waiting room at live end as
  // usual). One-sided / unequal cases are unaffected.
  const tieBlocked =
    a !== null &&
    b !== null &&
    a === b &&
    (g.players[0].successTieBlock || g.players[1].successTieBlock);
  if (tieBlocked) pending = [];
  g.judgment = { ...g.judgment, scores, winners, pending, determined: true };
  g.actor = pending[0] ?? g.first;
  const scoreText = ([0, 1] as Side[])
    .map((s) => `${SIDE_NAMES[s]} ${scores[s] === null ? "ライブなし" : `スコア${scores[s]}`}`)
    .join(" / ");
  soloLog(
    g,
    `ライブ勝敗判定: ${scoreText}。${
      winners.length === 0
        ? "勝利者なし"
        : `${winners.map((s) => SIDE_NAMES[s]).join("と")}の勝利`
    }`,
  );
  if (tieBlocked) {
    soloLog(
      g,
      "合計スコアが同点のため、両者とも成功ライブ置き場にカードを置けません",
    );
  } else if (winners.length === 2) {
    const blocked = winners.filter((s) => !pending.includes(s));
    for (const s of blocked) {
      soloLog(
        g,
        `${sideLabel(g, s)}は両者勝利かつライブ2枚のため、成功ライブへ移動しません（8.4.7.1）`,
      );
    }
  }
}

/** 成功ライブ置き場へ1枚移動する。 */
function moveSuccessLive(g: SoloGame, side: Side, uid: number) {
  assertNoPendingAbilities(g);
  if (
    g.phase !== "judgment" ||
    !g.judgment ||
    !g.judgment.determined ||
    g.judgment.pending[0] !== side
  ) {
    throw new Error("成功ライブへ移動できるのは、勝敗判定で勝利したプレイヤーの番だけです");
  }
  const p = g.players[side];
  const idx = p.liveZone.findIndex((s) => s.uid === uid);
  const slot = p.liveZone[idx];
  if (slot && cannotSuccessCard(slot.card)) {
    throw new Error("このライブカードは成功ライブ置き場に置けません");
  }
  if (!slot) {
    const altRef = altSuccessRefOf(g, side);
    const waitingIdx = p.waiting.findIndex(
      (c) => c.uid === uid && c.card.kind === "ライブ" && altRef && refMatches(c.card, altRef),
    );
    const waitingCard = p.waiting[waitingIdx];
    if (!waitingCard) throw new Error("そのライブは成功ライブへ移動できません");
    p.waiting.splice(waitingIdx, 1);
    p.success.push(waitingCard);
    if (g.judgment) {
      g.judgment.moved[side] = true;
      g.judgment.pending = g.judgment.pending.filter((s) => s !== side);
      g.actor = g.judgment.pending[0] ?? g.first;
    }
    soloLog(
      g,
      `${sideLabel(g, side)}: 控え室の「${waitingCard.card.name}」を成功ライブ置き場へ（計${p.success.length}枚）`,
    );
    fireAutoEvent(g, { type: "successPlaced", side, uid: waitingCard.uid });
    return;
  }
  p.liveZone.splice(idx, 1);
  detachLiveSlot(p, slot);
  p.success.push({ uid: slot.uid, card: slot.card });
  if (g.judgment) {
    g.judgment.moved[side] = true;
    g.judgment.pending = g.judgment.pending.filter((s) => s !== side);
    g.actor = g.judgment.pending[0] ?? g.first;
  }
  soloLog(
    g,
    `${sideLabel(g, side)}: 「${slot.card.name}」を成功ライブ置き場へ（計${p.success.length}枚）`,
  );
  fireAutoEvent(g, { type: "successPlaced", side, uid: slot.uid });
}

/** 成功ライブ置き場へ置かず、このターンの移動を見送る（残りライブはターン終了で控え室へ）。 */
function skipSuccessLive(g: SoloGame, side: Side) {
  assertNoPendingAbilities(g);
  if (
    g.phase !== "judgment" ||
    !g.judgment ||
    !g.judgment.determined ||
    g.judgment.pending[0] !== side
  ) {
    throw new Error("成功ライブの移動を見送れるのは、勝敗判定で勝利したプレイヤーの番だけです");
  }
  g.judgment.pending = g.judgment.pending.filter((s) => s !== side);
  g.actor = g.judgment.pending[0] ?? g.first;
  soloLog(g, `${sideLabel(g, side)}: 成功ライブ置き場にカードを置かない（残りは控え室へ）`);
}

/** ターン終了処理: 残りライブとエールを控え室へ、先攻交代、勝利判定、次ターン。 */
function finishTurn(g: SoloGame) {
  assertNoPendingAbilities(g);
  if (
    g.phase !== "judgment" ||
    !g.judgment?.determined ||
    (g.judgment?.pending.length ?? 0) > 0
  ) {
    throw new Error("成功ライブの移動が終わるまでターンは終了できません");
  }
  const moved = g.judgment?.moved ?? [false, false];
  for (const s of [0, 1] as Side[]) {
    const p = g.players[s];
    recordLiveZoneToWaiting(g, s, p.liveZone);
    const leftoverLives = [...p.liveZone];
    for (const slot of p.liveZone) p.waiting.push({ uid: slot.uid, card: slot.card });
    p.liveZone = [];
    // ライブ置き場から控え室への移動は、必要ハート不足で失敗した
    // ライブと同じく「ライブカード置き場から控え室に置かれた」
    // 自動能力（高海千歌 PL!S-pb2-001 の下に置く効果など）を誘発する。
    // 従来は記録だけで発火しておらず、ターン終了時に残ったライブでは
    // 下に置く効果が一切働かなかった。
    for (const slot of leftoverLives) {
      if (slot.card.kind !== "ライブ") continue;
      fireAutoEvent(g, {
        type: "liveZoneLiveToWaiting",
        side: s,
        uid: slot.uid,
        card: slot.card,
      });
    }
    for (const c of p.cheer) p.waiting.push(c);
    p.cheer = [];
    p.heartBonus = [0, 0, 0, 0, 0, 0, 0];
    p.allHeartBonus = 0;
    p.requiredHeartDelta = [0, 0, 0, 0, 0, 0, 0];
    p.usedAbilities = {};
    p.scoreBonus = 0;
    // P-019: keep the finished turn's result readable as 直前のターン
    // during the next turn.
    p.prevPerfResult = p.perfResult;
    p.perfResult = null;
    p.perfScore = null;
    p.cheerDrawnIcons = 0;
    p.surplusHearts = [0, 0, 0, 0, 0, 0, 0];
    p.surplusAll = 0;
    p.surplusLost = 0;
    p.cheerDelta = 0;
    p.cheerFromBottomUntilLiveEnd = false;
    p.successTieBlock = false;
    p.requiredHeartSet = null;
    p.bladeHeartColorConvert = null;
    p.cheerBladeHeartGrants = [];
    p.cheerWasZero = false;
    p.enteredCountThisTurn = 0;
    p.enteredRefsThisTurn = [];
    p.noOtherRefArmed = {};
    for (const m of p.stage) {
      if (m) {
        m.heartBonus = [0, 0, 0, 0, 0, 0, 0];
        m.bladeBonus = 0;
        m.heartOverride = null;
        m.batonEnteredTurn = null;
        m.costBonus = 0;
        m.costSet = null;
        m.grantedScore = 0;
        m.grantedSurplusLoss = false;
        m.grantedConstantGain = undefined;
        m.grantedLiveSuccess = undefined;
        m.grantedEnterAbilities = undefined;
        m.cannotWaitByOpp = false;
        m.originalBladeSet = undefined;
        m.movedTurn = undefined;
        m.negatedTriggers = undefined;
      }
    }
  }
  soloLog(g, "残りのライブとエール公開カードを控え室へ。一時修正をリセット");
  const successCounts = g.players.map((p) => p.success.length);
  const reached = ([0, 1] as Side[]).filter((s) => (successCounts[s] ?? 0) >= 3);
  if (reached.length === 2) {
    g.winner = "draw";
    g.phase = "finished";
    soloLog(g, "両者とも成功ライブ3枚のため引き分け");
    return;
  }
  if (reached.length === 1) {
    g.winner = reached[0] ?? null;
    g.phase = "finished";
    soloLog(g, "成功ライブ3枚に到達しました（1人回しの目標達成）");
    return;
  }
  // 一方だけが成功ライブへ移動したら、そのプレイヤーが次の先攻（8.4.13）。
  if (moved[0] !== moved[1]) {
    g.first = moved[0] ? 0 : 1;
    soloLog(g, `次ターンの先攻は${SIDE_NAMES[g.first]}`);
  }
  g.judgment = null;
  g.turn += 1;
  // P-005: 「このターン」 ends with the live phase; the next turn's
  // history starts empty at the first player's normal phase.
  g.turnHistory = [];
  g.logStart = true;
  soloLog(g, `ターン${g.turn}開始`);
  startNormalPhase(g, g.first);
}

/** 1人回しモードの相手: カードを持たず、行動しないダミープレイヤー。 */
function buildDummyPlayer(): SoloPlayer {
  return {
    deckName: "練習用（相手なし）",
    dummy: true,
    deck: [],
    hand: [],
    stage: [null, null, null],
    energyDeck: [],
    energy: [],
    liveZone: [],
    cheer: [],
    waiting: [],
    success: [],
    heartBonus: [0, 0, 0, 0, 0, 0, 0],
    scoreBonus: 0,
    perfResult: null,
    perfScore: null,
    cheerDrawnIcons: 0,
    allHeartBonus: 0,
    requiredHeartDelta: [0, 0, 0, 0, 0, 0, 0],
    usedAbilities: {},
  };
}

/**
 * 効果による追加エール（新規公開分のドローアイコンだけ引く）。
 * One additional-cheer instruction reveals its cards as one batch, so
 * 【自動】「自分がエールしたとき」 abilities judge that whole batch.
 */
function cheerExtra(g: SoloGame, side: Side, count = 1) {
  if (
    g.phase !== "performance" ||
    g.actor !== side ||
    (g.perfStep !== "liveStart" && g.perfStep !== "cheer")
  ) {
    throw new Error("追加エールは自分のパフォーマンス中（ライブ公開後）にだけ行えます");
  }
  const p = g.players[side];
  const fromBottom = cheerFromBottomOf(p);
  const batch: PlayCard[] = [];
  for (let i = 0; i < count; i += 1) {
    if (p.deck.length === 0 && p.waiting.length > 0) {
      refreshDeck(g, side, "エール中に");
    }
    const top = fromBottom ? p.deck.pop() : p.deck.shift();
    if (!top) break;
    p.cheer.push(top);
    batch.push(top);
  }
  if (batch.length === 0) throw new Error("デッキも控え室も空でエールできません");
  p.lastCheerBatch = batch;
  soloLog(
    g,
    `${sideLabel(g, side)}: 追加エールで${batch.map((c) => `「${c.card.name}」`).join("")}を公開`,
  );
  const drawIcons = batch.reduce((sum, c) => sum + bladeHeartOf(c.card).draw, 0);
  if (drawIcons > 0) {
    p.cheerDrawnIcons += drawIcons;
    drawCards(g, side, drawIcons, "ドローアイコン");
  }
  fireAutoEvent(g, { type: "cheer", side, cards: batch });
}

type SoloZone =
  | "hand"
  | "stage"
  | "cheer"
  | "waiting"
  | "liveZone"
  | "success"
  | "energy"
  | "deckTop"
  /** メンバーの下に置かれたカード（シートから取り出せる）。 */
  | "under";
interface SoloSelection {
  side: Side;
  zone: SoloZone;
  uid: number;
}

function heartsText(hearts: number[]): string {
  const parts = hearts
    .map((n, i) => (n > 0 ? `${HEART_EMOJI[i]}${n}` : ""))
    .filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : "ハートなし";
}

/** ステージのカードの幅（枠の幅・高さを基準）。ウェイト／アクティブで共通。 */
const STAGE_CARD_WIDTH = "min(70cqw, 71cqh)";

/** 一人回しのフェイズ表示（今のフェイズは黒塗り）。 */
const SOLO_PHASES = ["アクティブ", "エネルギー", "ドロー", "メイン", "ライブ"] as const;

/** ひし形の列（ライブ成功の数など）。filled 個が金色、残りは灰色の枠。 */
function Diamonds({ filled, total, size = 16 }: { filled: number; total: number; size?: number }) {
  return (
    <span className="flex items-center" style={{ gap: size * 0.35 }} aria-hidden="true">
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={`block rotate-45 ${
            i < filled
              ? "bg-[var(--gold)] shadow-[0_0_8px_rgba(242,180,0,0.8)]"
              : "border-2 border-[var(--border)] bg-white"
          }`}
          style={{ width: size * 0.72, height: size * 0.72 }}
        />
      ))}
    </span>
  );
}

/** 上のバーの小さなイコライザー（飾り。動きを減らす設定では止まる）。 */
function EqualizerMark() {
  return (
    <span aria-hidden="true" className="eq-mark flex h-5 items-end gap-[3px]">
      {["#e5007e", "#00a3d9", "#f2b400", "#9b6cff", "#00a3d9"].map((c, i) => (
        <span key={i} style={{ background: c, animationDelay: `${i * 0.13}s` }} className="block w-[4px]" />
      ))}
    </span>
  );
}

function SoloCardTile({
  card,
  faceDown = false,
  selected = false,
  badge,
  sub,
  onClick,
  label,
  fill = false,
  rotated = false,
  fitTurn = false,
  landscape = false,
  wrapName = false,
  onLongPress,
}: {
  /** スマホ: 長押しでカード詳細を出す。 */
  onLongPress?: () => void;
  card: Card;
  faceDown?: boolean;
  selected?: boolean;
  badge?: string;
  sub?: string;
  onClick?: () => void;
  label: string;
  /** Fill the parent slot (one-screen board) instead of sizing by aspect ratio. */
  fill?: boolean;
  /** ウェイト: the card itself lies sideways (総合ルール4.3.2.2). Parent must be a size container. */
  rotated?: boolean;
  /** 横向きにしても枠に収まる大きさで表示する（回さなくても同じ大きさ。ステージ用）。 */
  fitTurn?: boolean;
  /** カード名を省略せず、折り返して全部表示する（マリガンなど）。 */
  wrapName?: boolean;
  /** 横向き枠（セットエリア・成功ライブ置き場）: ライブは回さずそのまま収める。 */
  landscape?: boolean;
}) {
  const isLive = card.kind === "ライブ";
  // 回転させる／回転しても収まる大きさにするカードは、枠いっぱいに画像を敷く。
  const sized = rotated || fitTurn;
  // ライブカードは縦枠で表示する。横向きのカード画像（約88:63）を90度回し、
  // 回転後の外接矩形が縦枠の内側に完全に入る大きさまで縮める。
  // object-cover は使わない（端が切れるため）。常に全体が見える。
  // 枠いっぱいに敷く: 回転前の幅＝枠の高さ、回転前の高さ＝枠の幅にして、
  // 90度回したときに縦枠の端から端までちょうど埋まるようにする。
  const liveImageStyle: React.CSSProperties = {
    width: "100cqh",
    height: "100cqw",
    maxWidth: "none",
    aspectRatio: "auto",
    transform: "translate(-50%, -50%) rotate(90deg)",
  };
  const pressTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const longPressed = useRef(false);
  const pressAt = useRef({ x: 0, y: 0 });
  const pressHandlers = onLongPress
    ? {
        onPointerDown: (e: React.PointerEvent) => {
          longPressed.current = false;
          pressAt.current = { x: e.clientX, y: e.clientY };
          clearTimeout(pressTimer.current);
          pressTimer.current = setTimeout(() => {
            longPressed.current = true;
            onLongPress();
          }, 500);
        },
        // 指が動いたら「つまんで移動」なので、長押しの詳細は出さない。
        onPointerMove: (e: React.PointerEvent) => {
          if (Math.hypot(e.clientX - pressAt.current.x, e.clientY - pressAt.current.y) >= 8) {
            clearTimeout(pressTimer.current);
          }
        },
        onPointerUp: () => clearTimeout(pressTimer.current),
        onPointerLeave: () => clearTimeout(pressTimer.current),
        onPointerCancel: () => clearTimeout(pressTimer.current),
        onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
      }
    : {};
  const tile = (
    <button
      type="button"
      {...pressHandlers}
      onClick={() => {
        if (longPressed.current) {
          longPressed.current = false;
          return;
        }
        onClick?.();
      }}
      aria-label={label}
      aria-pressed={selected || undefined}
      style={
        fill
          ? {
              // 枠（スロット）の縦横どちらにも収まる最大のカード比率で中央配置。
              // スロットの比率がカードと違っても、カード自体は歪まず・切れず・
              // 枠外へはみ出さない。
              width: landscape
                ? "min(100cqw, 140cqh)"
                : "min(100cqw, 71.428cqh)",
            }
          : undefined
      }
      className={`card-tile relative block min-h-0 min-w-0 overflow-hidden rounded-md border bg-white text-left ${
        fill
          ? `absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 ${
              landscape ? "aspect-[7/5]" : "aspect-[5/7]"
            }`
          : sized
            ? "h-full w-full"
            : landscape
              ? "aspect-[7/5] w-full"
              : "w-full"
      } ${
        selected
          ? "border-[var(--accent)] ring-2 ring-[var(--accent)]"
          : "border-[var(--border)]"
      }`}
    >
      {faceDown ? (
        <span
          aria-hidden="true"
          className={`block w-full overflow-hidden bg-[var(--surface2)] ${
            fill || sized
              ? "h-full"
              : landscape
                ? "aspect-[7/5]"
                : "aspect-[5/7]"
          }`}
        >
          {/* カードの裏面は全て同じ画像に統一する */}
          {landscape ? (
            // 横向きのカードは、裏面画像も90度回して横長の枠にぴったり合わせる。
            <span className="relative block h-full w-full [container-type:size]">
              <img
                src="./cardback.png"
                alt=""
                draggable={false}
                className="absolute left-1/2 top-1/2 max-w-none object-cover"
                style={{
                  width: "100cqh",
                  height: "100cqw",
                  transform: "translate(-50%, -50%) rotate(90deg)",
                }}
              />
            </span>
          ) : (
            <img
              src="./cardback.png"
              alt=""
              draggable={false}
              className="h-full w-full object-cover"
            />
          )}
        </span>
      ) : landscape && !rotated && !isLive ? (
        // 横向き枠（セットエリア）に置いたメンバー等の縦長カードは、
        // 90度横に倒して枠いっぱいに表示する。
        <span
          className={`relative block w-full overflow-hidden bg-white [container-type:size] ${
            fill ? "h-full" : "aspect-[7/5]"
          }`}
        >
          <CardImage
            size="medium"
            card={card}
            alt={`${card.name}（${card.cardNumber}）`}
            className="absolute left-1/2 top-1/2 object-fill"
            style={liveImageStyle}
          />
        </span>
      ) : landscape && !rotated ? (
        <CardImage
          size="small"
          card={card}
          alt={`${card.name}（${card.cardNumber}）`}
          className="absolute inset-0 h-full w-full bg-white object-contain"
        />
      ) : isLive && !rotated ? (
        <span
          className={`relative block w-full overflow-hidden bg-white [container-type:size] ${
            fill ? "h-full" : "aspect-[5/7]"
          }`}
        >
          {/* 横長の画像を回して縦枠に入れるので、小さい縮小版だと粗くなる。
              ライブだけ大きい縮小版を使う。 */}
          <CardImage
            size="large"
            card={card}
            alt={`${card.name}（${card.cardNumber}）`}
            className="absolute left-1/2 top-1/2 object-fill"
            style={liveImageStyle}
          />
        </span>
      ) : fill || sized ? (
        <CardImage
          size="small"
          card={card}
          alt={`${card.name}（${card.cardNumber}）`}
          className="absolute inset-0 h-full w-full bg-white object-contain"
        />
      ) : (
        <CardImage
          size="small"
          card={card}
          alt={`${card.name}（${card.cardNumber}）`}
          className="aspect-[5/7] w-full bg-white object-contain"
        />
      )}
      {badge && (
        <span className="absolute right-0.5 top-0.5 z-10 whitespace-nowrap rounded-full bg-[var(--accent)] px-1 py-px text-[9px] font-black leading-tight text-[var(--on-accent)] shadow">
          {badge}
        </span>
      )}
      {fill || sized ? null : (
        <span className="block bg-[var(--surface)] px-1.5 py-1">
          <span
            className={`block text-xs font-bold leading-tight ${wrapName ? "break-words" : "truncate"}`}
          >
            {faceDown ? "（裏向き）" : card.name}
          </span>
          {sub && (
            <span className="block break-words text-[11px] leading-tight text-[var(--dim)]">
              {sub}
            </span>
          )}
        </span>
      )}
    </button>
  );
  if (fill && !rotated) {
    // スロット自体をサイズコンテナにし、カード枠はその内側に中央配置する。
    return (
      <span className="relative block h-full w-full min-h-0 min-w-0 [container-type:size]">
        {tile}
      </span>
    );
  }
  if (!sized) return tile;
  // ウェイト（横向き）でもアクティブ（縦向き）でも同じ大きさにする。
  // 90度回した外接矩形（高さ×幅）が枠に収まる大きさに揃え、向きだけを変える。
  return (
    <span
      className="absolute left-1/2 top-1/2 block aspect-[5/7]"
      style={{
        width: STAGE_CARD_WIDTH,
        transform: `translate(-50%, -50%)${rotated ? " rotate(90deg)" : ""}`,
      }}
    >
      {tile}
    </span>
  );
}


/**
 * カード選択の枠: 縦2列×横3列（1ページ6枚）を枠として、
 * 枚数が増えたら左右スライド（スワイプ／ボタン）でページを送る。
 */
function SoloCardPager({
  items,
  label,
  cols = 3,
}: {
  items: React.ReactNode[];
  label: string;
  cols?: 2 | 3;
}) {
  const colsClass = cols === 2 ? "grid-cols-2" : "grid-cols-3";
  const perPage = cols * 2;
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const [page, setPage] = useState(0);
  const pages: React.ReactNode[][] = [];
  for (let i = 0; i < items.length; i += perPage) pages.push(items.slice(i, i + perPage));
  if (pages.length <= 1) {
    return (
      <div className={`mt-2 grid ${colsClass} gap-2`} aria-label={label}>
        {items}
      </div>
    );
  }
  const goTo = (next: number) => {
    const clamped = Math.max(0, Math.min(pages.length - 1, next));
    const el = scrollerRef.current;
    if (el) el.scrollTo({ left: clamped * el.clientWidth, behavior: "smooth" });
    setPage(clamped);
  };
  return (
    <div className="mt-2" aria-label={label}>
      <div
        ref={scrollerRef}
        className="flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [touch-action:pan-x_pan-y] [&::-webkit-scrollbar]:hidden"
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.clientWidth > 0) {
            setPage(
              Math.max(
                0,
                Math.min(pages.length - 1, Math.round(el.scrollLeft / el.clientWidth)),
              ),
            );
          }
        }}
      >
        {pages.map((pageItems, i) => (
          <div
            key={i}
            className={`grid w-full shrink-0 snap-start ${colsClass} grid-rows-2 gap-2 pr-0.5`}
            aria-label={`${label} ${i + 1}ページ目`}
          >
            {pageItems}
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex items-center justify-center gap-2">
        <button
          type="button"
          aria-label="前のページへ"
          disabled={page === 0}
          onClick={() => goTo(page - 1)}
          className="min-h-0 rounded-full border border-[var(--border)] px-3 py-1 text-xs font-black disabled:opacity-40"
        >
          ‹ 前へ
        </button>
        <span className="text-xs font-black" aria-live="polite">
          {page + 1} / {pages.length}
        </span>
        <button
          type="button"
          aria-label="次のページへ"
          disabled={page === pages.length - 1}
          onClick={() => goTo(page + 1)}
          className="min-h-0 rounded-full border border-[var(--border)] px-3 py-1 text-xs font-black disabled:opacity-40"
        >
          次へ ›
        </button>
      </div>
    </div>
  );
}

const SOLO_STORAGE_KEY = "loveca-solo-game-v1";
// 旧版は戻る履歴を localStorage に入れていた。今は IndexedDB に入れるので、古い分は消す。
const SOLO_HISTORY_KEY = "loveca-solo-history-v1";

/**
 * そのデッキで始められるか。一人回し・エディターモードとも、
 * メンバー48・ライブ12がそろっていればよい（エネルギー枚数やポイントは問わない）。
 */
function soloDeckUsable(
  deck: { memberCount: number; liveCount: number },
): boolean {
  return deck.memberCount === 48 && deck.liveCount === 12;
}

/** エネルギーが1枚も入っていないデッキを使うときの代わりのエネルギー。 */
const SUBSTITUTE_ENERGY: Card = {
  id: -1,
  cardNumber: "ENERGY",
  baseNumber: "ENERGY",
  name: "エネルギー",
  kind: "エネルギー",
  rare: "",
  expansion: "",
  expansionName: "",
  color: "",
  costText: "-",
  cost: null,
  blade: null,
  bladeHeart: "",
  hearts: [0, 0, 0, 0, 0, 0, 0],
  heartText: "",
  text: "",
  picture: "",
  groupName: "",
  unitName: "",
  liveScore: null,
  tags: [],
  refs: [],
  points: 0,
};

function buildPlayer(
  deckName: string,
  entries: DeckData["entries"],
): { player: SoloPlayer; bladeHeartMissing: boolean; energyPadded: number } {
  const main: PlayCard[] = [];
  const energy: PlayCard[] = [];
  let bladeHeartMissing = false;
  for (const e of entries) {
    for (let i = 0; i < e.count; i += 1) {
      const pc = { uid: nextUid(), card: e.card };
      if (e.card.kind === "エネルギー") energy.push(pc);
      else main.push(pc);
    }
    if (e.card.kind === "メンバー" && !e.card.bladeHeart) {
      bladeHeartMissing = true;
    }
  }
  if (main.length < 6) {
    throw new Error(`「${deckName}」のメインデッキが${main.length}枚しかありません（初手6枚に足りません）`);
  }
  if (energy.length === 0) energy.push({ uid: nextUid(), card: SUBSTITUTE_ENERGY });
  // エネルギーデッキは12枚。多ければ12枚に減らし、足りなければ下で補う。
  if (energy.length > 12) energy.length = 12;
  // エネルギーデッキの種類は不問。盤面では枚数と状態だけを扱い、
  // カード自体は確認しなくてよいので、代表1種にそろえる。
  const firstEnergy = energy[0] as PlayCard;
  for (const e of energy) e.card = firstEnergy.card;
  let energyPadded = 0;
  while (energy.length < 12) {
    energy.push({ uid: nextUid(), card: firstEnergy.card });
    energyPadded += 1;
  }
  return {
    player: {
      deckName,
      deck: shuffle(main),
      hand: [],
      stage: [null, null, null],
      energyDeck: shuffle(energy),
      energy: [],
      liveZone: [],
      cheer: [],
      waiting: [],
      success: [],
      heartBonus: [0, 0, 0, 0, 0, 0, 0],
      scoreBonus: 0,
      perfResult: null,
      perfScore: null,
      cheerDrawnIcons: 0,
      allHeartBonus: 0,
      requiredHeartDelta: [0, 0, 0, 0, 0, 0, 0],
      usedAbilities: {},
    },
    bladeHeartMissing,
    energyPadded,
  };
}

/** Remove a card from a zone and return it as a PlayCard (null if absent). */
function takeFromZone(p: SoloPlayer, zone: SoloZone, uid: number): PlayCard | null {
  const take = (list: PlayCard[]) => {
    const idx = list.findIndex((c) => c.uid === uid);
    if (idx < 0) return null;
    return list.splice(idx, 1)[0] ?? null;
  };
  switch (zone) {
    case "hand":
      return take(p.hand);
    case "cheer":
      return take(p.cheer);
    case "waiting":
      return take(p.waiting);
    case "success":
      return take(p.success);
    case "deckTop":
      return take(p.deck);
    case "liveZone": {
      const idx = p.liveZone.findIndex((s) => s.uid === uid);
      if (idx < 0) return null;
      const slot = p.liveZone.splice(idx, 1)[0];
      if (slot) detachLiveSlot(p, slot);
      return slot ? { uid: slot.uid, card: slot.card } : null;
    }
    case "stage": {
      const area = p.stage.findIndex((m) => m?.uid === uid);
      if (area < 0) return null;
      const m = p.stage[area];
      p.stage[area] = null;
      // ステージを離れたら下のエネルギー／カードも所定の場所へ戻す。
      if (m) releaseUnderCards(p, m);
      return m ? { uid: m.uid, card: m.card } : null;
    }
    case "under": {
      for (const m of p.stage) {
        if (!m?.underCards) continue;
        const idx = m.underCards.findIndex((c) => c.uid === uid);
        if (idx >= 0) return m.underCards.splice(idx, 1)[0] ?? null;
      }
      return null;
    }
    case "energy": {
      const idx = p.energy.findIndex((e) => e.uid === uid);
      if (idx < 0) return null;
      const e = p.energy.splice(idx, 1)[0];
      return e ? { uid: e.uid, card: e.card } : null;
    }
  }
}

function findInZone(
  p: SoloPlayer,
  zone: SoloZone,
  uid: number,
): Card | null {
  switch (zone) {
    case "hand":
      return p.hand.find((c) => c.uid === uid)?.card ?? null;
    case "cheer":
      return p.cheer.find((c) => c.uid === uid)?.card ?? null;
    case "waiting":
      return p.waiting.find((c) => c.uid === uid)?.card ?? null;
    case "success":
      return p.success.find((c) => c.uid === uid)?.card ?? null;
    case "deckTop":
      return p.deck.find((c) => c.uid === uid)?.card ?? null;
    case "liveZone":
      return p.liveZone.find((s) => s.uid === uid)?.card ?? null;
    case "stage":
      return p.stage.find((m) => m?.uid === uid)?.card ?? null;
    case "energy":
      return p.energy.find((e) => e.uid === uid)?.card ?? null;
    case "under": {
      for (const m of p.stage) {
        const found = m?.underCards?.find((c) => c.uid === uid);
        if (found) return found.card;
      }
      return null;
    }
  }
}

/** メンバーの下の表示用ラベル（盤面バッジ・シート・読み上げで共通）。 */
function underSummaryOf(member: StageMember): string {
  const parts: string[] = [];
  const energy = member.underEnergy?.length ?? 0;
  const cards = member.underCards ?? [];
  if (energy > 0) parts.push(`下にエネルギー${energy}枚`);
  if (cards.length > 0) {
    parts.push(
      `下にカード${cards.length}枚（${cards.map((c) => c.card.name).join("、")}）`,
    );
  }
  return parts.join("・");
}

// ---------------------------------------------------------------------------
// エディターモード: 盤面を自由に作り、ライブ開始時の処理をしてから成功率を確かめる。
// 枚数やルールのチェックはしない（どこに何枚置いてもよい）。
// 未配置のカード＝山札（p.deck）。上から fixedTop 枚は順番を決めたカード。
// ---------------------------------------------------------------------------

/** エディターでカードを置ける場所。 */
type EditorSpot =
  | { kind: "unplaced" }
  | { kind: "stage"; area: number }
  | { kind: "under"; area: number }
  | { kind: "hand" }
  | { kind: "waiting" }
  | { kind: "liveZone" }
  | { kind: "success" };

function editorSpotLabel(spot: EditorSpot): string {
  switch (spot.kind) {
    case "unplaced":
      return "未配置（山札）";
    case "stage":
      return `ステージ${["左", "中央", "右"][spot.area] ?? ""}`;
    case "under":
      return `${["左", "中央", "右"][spot.area] ?? ""}のメンバーの下`;
    case "hand":
      return "手札";
    case "waiting":
      return "控え室";
    case "liveZone":
      return "ライブカード置き場";
    case "success":
      return "成功ライブ置き場";
  }
}

function editorOf(g: SoloGame): EditorState {
  if (!g.editor) throw new Error("エディターモードではありません");
  return g.editor;
}

/** カードが今どこにあるか（見つからなければ null）。 */
function editorLocate(g: SoloGame, uid: number): EditorSpot | null {
  const p = g.players[0];
  if (p.deck.some((c) => c.uid === uid)) return { kind: "unplaced" };
  if (p.hand.some((c) => c.uid === uid)) return { kind: "hand" };
  if (p.waiting.some((c) => c.uid === uid)) return { kind: "waiting" };
  if (p.success.some((c) => c.uid === uid)) return { kind: "success" };
  if (p.liveZone.some((s) => s.uid === uid)) return { kind: "liveZone" };
  for (let area = 0; area < 3; area += 1) {
    const m = p.stage[area];
    if (!m) continue;
    if (m.uid === uid) return { kind: "stage", area };
    if (m.underCards?.some((c) => c.uid === uid)) return { kind: "under", area };
  }
  return null;
}

/** 未配置（山札）へ戻す。順番を決めたカードより下の、ランダムな位置に入れる。 */
function editorReturnToDeck(g: SoloGame, card: PlayCard) {
  const p = g.players[0];
  const ed = editorOf(g);
  const lo = Math.min(ed.fixedTop, p.deck.length);
  const at = lo + Math.floor(Math.random() * (p.deck.length - lo + 1));
  p.deck.splice(at, 0, { uid: card.uid, card: card.card });
}

/** 置き場所からカードを1枚取り出す（ステージなら下のカードは未配置へ戻す）。 */
function editorTake(g: SoloGame, uid: number): PlayCard | null {
  const p = g.players[0];
  const ed = editorOf(g);
  const spot = editorLocate(g, uid);
  if (!spot) return null;
  const takeFrom = (list: PlayCard[]) => {
    const i = list.findIndex((c) => c.uid === uid);
    return i < 0 ? null : (list.splice(i, 1)[0] ?? null);
  };
  switch (spot.kind) {
    case "unplaced": {
      const i = p.deck.findIndex((c) => c.uid === uid);
      if (i < ed.fixedTop) ed.fixedTop -= 1;
      return p.deck.splice(i, 1)[0] ?? null;
    }
    case "hand":
      return takeFrom(p.hand);
    case "waiting":
      return takeFrom(p.waiting);
    case "success":
      return takeFrom(p.success);
    case "liveZone": {
      const i = p.liveZone.findIndex((s) => s.uid === uid);
      const slot = p.liveZone.splice(i, 1)[0];
      return slot ? { uid: slot.uid, card: slot.card } : null;
    }
    case "stage": {
      const m = p.stage[spot.area];
      if (!m) return null;
      p.stage[spot.area] = null;
      for (const u of m.underCards ?? []) editorReturnToDeck(g, u);
      if (m.underEnergy?.length) p.energyDeck.push(...m.underEnergy);
      return { uid: m.uid, card: m.card };
    }
    case "under": {
      const m = p.stage[spot.area];
      return m?.underCards ? takeFrom(m.underCards) : null;
    }
  }
}

function editorNewMember(card: PlayCard): StageMember {
  return {
    uid: card.uid,
    card: card.card,
    wait: false,
    // 前のターンから居たメンバーとして置く（「このターンに登場した」には当たらない）。
    enteredTurn: 0,
    heartBonus: [0, 0, 0, 0, 0, 0, 0],
    bladeBonus: 0,
    underCards: [],
    underEnergy: [],
  };
}

/**
 * カードを置く。ステージに別のメンバーが居るときは入れ替え（居たメンバーは未配置へ）。
 * 同じ場所へ置き直すときは何もしない。
 */
function editorPlace(g: SoloGame, uid: number, dest: EditorSpot) {
  const p = g.players[0];
  const from = editorLocate(g, uid);
  if (!from) throw new Error("カードが見つかりません");
  if (from.kind === dest.kind && (!("area" in from) || ("area" in dest && from.area === dest.area))) {
    return;
  }
  if (dest.kind === "under") {
    const holder = p.stage[dest.area];
    if (!holder) throw new Error("下に置くには、先にそのエリアへメンバーを置いてください");
    if (holder.uid === uid) throw new Error("メンバー自身を自分の下には置けません");
  }
  const card = editorTake(g, uid);
  if (!card) throw new Error("カードが見つかりません");
  switch (dest.kind) {
    case "unplaced":
      editorReturnToDeck(g, card);
      return;
    case "hand":
      p.hand.push(card);
      return;
    case "waiting":
      p.waiting.push(card);
      return;
    case "success":
      p.success.push(card);
      return;
    case "liveZone":
      p.liveZone.push({ uid: card.uid, card: card.card, faceUp: true });
      return;
    case "stage": {
      const existing = p.stage[dest.area];
      if (existing) {
        // 入れ替え: 居たメンバー（と下のカード）は未配置へ戻す。
        const old = editorTake(g, existing.uid);
        if (old) editorReturnToDeck(g, old);
      }
      p.stage[dest.area] = editorNewMember(card);
      return;
    }
    case "under": {
      const holder = p.stage[dest.area];
      if (!holder) return;
      holder.underCards = [...(holder.underCards ?? []), card];
      return;
    }
  }
}

/** メンバーのウェイト／アクティブを切り替える。 */
function editorToggleWait(g: SoloGame, area: number) {
  const m = g.players[0].stage[area];
  if (!m) throw new Error("そのエリアにメンバーがいません");
  m.wait = !m.wait;
}

/** エネルギーの枚数（うちウェイトの枚数）を決める。 */
function editorSetEnergy(g: SoloGame, count: number, waitCount: number) {
  const p = g.players[0];
  const pool = [...p.energy.map((e) => ({ uid: e.uid, card: e.card })), ...p.energyDeck];
  const n = Math.max(0, Math.min(pool.length, Math.floor(count)));
  const w = Math.max(0, Math.min(n, Math.floor(waitCount)));
  // アクティブを先、ウェイトを後ろに並べる。
  p.energy = pool.slice(0, n).map((c, i) => ({ uid: c.uid, card: c.card, wait: i >= n - w }));
  p.energyDeck = pool.slice(n);
}

/** 全部片付ける: すべてのカードを未配置へ戻してシャッフルする（エネルギーと補正はそのまま）。 */
function editorClearAll(g: SoloGame) {
  const p = g.players[0];
  const ed = editorOf(g);
  const all: PlayCard[] = [...p.deck, ...p.hand, ...p.waiting, ...p.success, ...p.cheer];
  for (const s of p.liveZone) all.push({ uid: s.uid, card: s.card });
  for (const m of p.stage) {
    if (!m) continue;
    all.push({ uid: m.uid, card: m.card }, ...(m.underCards ?? []));
    if (m.underEnergy?.length) p.energyDeck.push(...m.underEnergy);
  }
  p.deck = shuffle(all);
  p.hand = [];
  p.waiting = [];
  p.success = [];
  p.cheer = [];
  p.liveZone = [];
  p.stage = [null, null, null];
  ed.fixedTop = 0;
}

/** 山札の中の1枚を控え室へ送る。 */
function editorDeckToWaiting(g: SoloGame, uid: number) {
  const spot = editorLocate(g, uid);
  if (spot?.kind !== "unplaced") throw new Error("そのカードは山札にありません");
  editorPlace(g, uid, { kind: "waiting" });
}

/** 山札の上から n 枚を控え室へ送る。 */
function editorMillTop(g: SoloGame, count: number) {
  const p = g.players[0];
  const ed = editorOf(g);
  const n = Math.max(0, Math.min(p.deck.length, Math.floor(count)));
  const milled = p.deck.splice(0, n);
  p.waiting.push(...milled);
  ed.fixedTop = Math.max(0, ed.fixedTop - n);
  return milled.length;
}

/** 山札の中の1枚を一番上に置く（順番を決めたカードとして扱う）。 */
function editorDeckToTop(g: SoloGame, uid: number) {
  const p = g.players[0];
  const ed = editorOf(g);
  const i = p.deck.findIndex((c) => c.uid === uid);
  if (i < 0) throw new Error("そのカードは山札にありません");
  const [card] = p.deck.splice(i, 1);
  if (!card) return;
  p.deck.unshift(card);
  if (i >= ed.fixedTop) ed.fixedTop += 1;
}

/** 控え室の1枚を山札（未配置）へ戻す。 */
function editorWaitingToDeck(g: SoloGame, uid: number) {
  const spot = editorLocate(g, uid);
  if (spot?.kind !== "waiting") throw new Error("そのカードは控え室にありません");
  editorPlace(g, uid, { kind: "unplaced" });
}

/** 入れ子にならないよう、保存用の盤面から過去の盤面を外す（古い保存データの読み込み用）。 */
function editorSnapshot(g: SoloGame): SoloGame {
  const copy = structuredClone(g);
  if (copy.editor) {
    copy.editor.setupBase = undefined;
    copy.editor.liveBase = undefined;
  }
  return copy;
}

/**
 * 以前の版で「ライブ開始」を押した状態で保存された盤面を、盤面づくりの状態に戻す。
 * 戻せないときは null（開始画面からやり直す）。
 */
function editorMigrateSaved(g: SoloGame): SoloGame | null {
  const ed = g.editor;
  if (!ed) return g;
  if (ed.stage === "setup") return g;
  const base = ed.setupBase;
  if (!base?.editor) return null;
  const restored = editorSnapshot(base);
  if (restored.editor) {
    restored.editor.stage = "setup";
    restored.editor.trial = false;
  }
  return restored;
}

/** 複数のカードをまとめて置く。ステージは、押した枠から空いている枠へ順に置く。 */
function editorPlaceMany(g: SoloGame, uids: number[], dest: EditorSpot) {
  const list = [...new Set(uids)].filter((uid) => editorLocate(g, uid) !== null);
  if (list.length === 0) return;
  if (dest.kind === "stage" && list.length > 1) {
    const p = g.players[0];
    const moving = new Set(list);
    // 押した枠 → 残りを左から の順で、空いている（または今選んでいるカードが居る）枠を使う。
    const order = [dest.area, ...[0, 1, 2].filter((a) => a !== dest.area)];
    const free = order.filter((a) => {
      const m = p.stage[a];
      return !m || moving.has(m.uid);
    });
    if (free.length < list.length) {
      throw new Error(`ステージの空き枠が足りません（空き${free.length}枠・選択${list.length}枚）`);
    }
    // 先に動かすカードを取り出してから置く（ステージ間の移動で入れ替えにならないように）。
    for (const uid of list) {
      const spot = editorLocate(g, uid);
      if (spot?.kind === "stage" || spot?.kind === "under") editorPlace(g, uid, { kind: "unplaced" });
    }
    list.forEach((uid, i) => editorPlace(g, uid, { kind: "stage", area: free[i] as number }));
    return;
  }
  for (const uid of list) editorPlace(g, uid, dest);
}

/** メンバーのハート（色 1〜6、7=ALL）またはブレードの補正値を決める。 */
function editorSetMemberBonus(g: SoloGame, area: number, target: "blade" | number, value: number) {
  const m = g.players[0].stage[area];
  if (!m) throw new Error("そのエリアにメンバーがいません");
  const v = Math.max(-20, Math.min(20, Math.floor(value)));
  if (target === "blade") {
    m.bladeBonus = v;
    return;
  }
  const next = [...m.heartBonus];
  while (next.length <= target) next.push(0);
  next[target] = v;
  m.heartBonus = next;
}

/** ライブカードの必要ハート（0=無色、1〜6=色）を決める。カードどおりに戻ったら補正なしにする。 */
function editorSetLiveRequired(g: SoloGame, uid: number, color: number, value: number) {
  const slot = g.players[0].liveZone.find((s) => s.uid === uid);
  if (!slot) throw new Error("そのライブカードはライブカード置き場にありません");
  const next = [...(slot.requiredSet ?? slot.card.hearts)];
  while (next.length < 7) next.push(0);
  next[color] = Math.max(0, Math.min(30, Math.floor(value)));
  const printed = slot.card.hearts;
  slot.requiredSet = next.every((n, i) => n === (printed[i] ?? 0)) ? null : next;
}

/** カード1枚の補正をすべて元に戻す。 */
function editorResetStats(g: SoloGame, uid: number) {
  const p = g.players[0];
  const m = p.stage.find((x) => x?.uid === uid);
  if (m) {
    m.heartBonus = [0, 0, 0, 0, 0, 0, 0];
    m.bladeBonus = 0;
  }
  const slot = p.liveZone.find((s) => s.uid === uid);
  if (slot) slot.requiredSet = null;
}

/** エールでめくったカードで結果が変わる能力か（シミュレーションで処理する）。 */
function abilityDependsOnCheer(ability: ParsedAbility): boolean {
  const ev = ability.autoEvent?.kind;
  if (ev === "cheer" || ev === "cheerCardMoved") return true;
  if (ability.triggers.includes("liveStart") || ability.triggers.includes("liveSuccess")) return false;
  if (ability.triggers.includes("enter") || ability.triggers.includes("activated")) return false;
  // 「【ライブ成功時】…」を得る、のような成功後の効果はスコアだけなので成功率には関係しない。
  const text = ability.raw.replace(/「[^」]*【ライブ成功時】[^」]*」/g, "");
  if (!/エール/.test(text)) return false;
  // 「山札の下からエールする」は成功率の計算に入っている。
  if (
    ability.triggers.includes("constant") &&
    (ability.constantEffects ?? []).length > 0 &&
    (ability.constantEffects ?? []).every((e) => e.kind === "cheerFromBottom")
  ) {
    return false;
  }
  return true;
}

/** ステージ・メンバーの下・ライブカード置き場にある、エールで結果が変わる効果のカード名。 */
function editorCheerEffectNames(g: SoloGame): string[] {
  const p = g.players[0];
  const cards: Card[] = [];
  for (const m of p.stage) {
    if (!m) continue;
    cards.push(m.card, ...(m.underCards ?? []).map((c) => c.card));
  }
  for (const s of p.liveZone) cards.push(s.card);
  const names: string[] = [];
  for (const card of cards) {
    if (parsedAbilities(card).some(abilityDependsOnCheer) && !names.includes(card.name)) {
      names.push(card.name);
    }
  }
  return names;
}

/** 不足しているハート（ALLで埋めきれない色と、合計の不足数）。 */
interface HeartShort {
  /** 色ごとの不足（1〜6）。ALLで埋められる分は差し引き前の値。 */
  colors: number[];
  /** ALLを使っても足りない色があるか。 */
  colorShort: boolean;
  /** ハートの合計が足りない数（無色の必要分を含む）。 */
  totalShort: number;
}

function heartShortOf(owned: { hearts: number[]; all: number }, required: number[]): HeartShort {
  const colors = [0, 0, 0, 0, 0, 0, 0];
  let deficit = 0;
  for (let i = 1; i < 7; i += 1) {
    const short = Math.max(0, (required[i] ?? 0) - (owned.hearts[i] ?? 0));
    colors[i] = short;
    deficit += short;
  }
  const ownedTotal = owned.hearts.reduce((a, b) => a + b, 0) + owned.all;
  const requiredTotal = required.reduce((a, b) => a + b, 0);
  return {
    colors,
    colorShort: deficit > owned.all,
    totalShort: Math.max(0, requiredTotal - ownedTotal),
  };
}

/** エールチェック1回分の結果。 */
interface CheerRun {
  success: boolean;
  /** めくったカード（追加のエールも含む）。 */
  cheered: PlayCard[];
  owned: { hearts: number[]; all: number };
  required: number[];
  short: HeartShort;
  /** エールの後に処理した効果のログ。 */
  effectLog: string[];
  /** 自動で処理できなかった効果のカード名。 */
  unsupported: string[];
}

/** シミュレーション用の土台（ログなどを外して、毎回の複製を軽くする）。 */
function editorSimBase(g: SoloGame): SoloGame {
  const base: SoloGame = {
    ...g,
    log: [],
    events: [],
    logSnap: undefined,
    logLooked: undefined,
    pendingAbilities: [],
    activeResolution: null,
    editor: g.editor ? { stage: "setup", fixedTop: g.editor.fixedTop } : undefined,
  };
  const sim = structuredClone(base);
  const p = sim.players[0];
  sim.phase = "performance";
  sim.actor = 0;
  sim.perfStep = "liveStart";
  p.perfResult = null;
  p.perfScore = null;
  p.cheer = [];
  // 置き場のライブはすべて公開されたものとして扱う。
  p.liveZone = p.liveZone.map((s) => ({ ...s, faceUp: true }));
  return sim;
}

/** 選択肢のある効果を、成功しやすい方を選んで最後まで処理する。 */
function editorAutoResolve(sim: SoloGame): string[] {
  const unsupported: string[] = [];
  const note = (card: Card | undefined) => {
    if (card && !unsupported.includes(card.name)) unsupported.push(card.name);
  };
  const neededColor = (colors: number[]) => {
    const short = heartShortOf(ownedHeartsOf(sim, 0), requiredHeartsOf(sim, 0)).colors;
    let best = colors[0];
    let bestShort = -1;
    for (const c of colors) {
      const s = short[c] ?? 0;
      if (s > bestShort) {
        best = c;
        bestShort = s;
      }
    }
    return best;
  };
  try {
    for (let guard = 0; guard < 120; guard += 1) {
      const res = sim.activeResolution;
      if (res) {
        const prompt = getCurrentPrompt(sim);
        if (!prompt) {
          advanceResolution(sim);
          continue;
        }
        const sel: ResolutionSelection = {};
        switch (prompt.kind) {
          case "optionalCost":
            sel.yes = prompt.canPay;
            break;
          case "optional":
            sel.yes = true;
            break;
          case "choice": {
            const i = prompt.options.findIndex((o) => o.supported);
            sel.optionIndex = Math.max(0, i);
            break;
          }
          case "selectCards": {
            // エールのカードを選ぶときは、ハートの少ないカードから選ぶ（控え室へ置く効果などで損が少ない）。
            const p0 = sim.players[0];
            const heartsOf = (uid: number) => {
              const c = p0.cheer.find((x) => x.uid === uid);
              if (!c) return 0;
              const bh = cheerBladeHeartOf(p0, c.card, c.uid);
              return bh.hearts.reduce((a, b) => a + b, 0) + bh.all * 2;
            };
            const pick = prompt.candidates
              .filter((c) => c.selectable)
              .sort((a, b) => heartsOf(a.uid) - heartsOf(b.uid));
            sel.uids = pick.slice(0, Math.min(prompt.max, pick.length)).map((c) => c.uid);
            break;
          }
          case "selectMembers":
            sel.uids = prompt.candidates.slice(0, Math.min(prompt.max, prompt.candidates.length)).map((c) => c.uid);
            break;
          case "selectHeart":
            sel.color = neededColor(prompt.colors);
            break;
          case "declare":
            sel.optionIndex = 0;
            break;
          case "selectArea":
            sel.area = prompt.areas[0];
            break;
          case "choosePlayer":
            sel.side = 0;
            break;
          case "selectCount":
            sel.count = prompt.max;
            break;
          default:
            // 自動では選べない（手動処理が必要な）効果はここで打ち切る。
            note(res.sourceCard);
            sim.activeResolution = null;
            continue;
        }
        advanceResolution(sim, sel);
      } else {
        const next = pendingList(sim)[0];
        if (!next) break;
        startResolution(sim, next);
      }
    }
  } catch {
    if (sim.activeResolution) note(sim.activeResolution.sourceCard);
    sim.activeResolution = null;
  }
  if (sim.activeResolution || pendingList(sim).length > 0) {
    if (sim.activeResolution) note(sim.activeResolution.sourceCard);
    for (const pending of pendingList(sim)) note(pending.sourceCard);
    sim.activeResolution = null;
    sim.pendingAbilities = [];
  }
  return unsupported;
}

/** 土台からエールチェックを1回行う（土台は変えない）。 */
function editorRunCheerOnce(base: SoloGame): CheerRun {
  const sim = structuredClone(base);
  const p = sim.players[0];
  const fixed = sim.editor?.fixedTop ?? 0;
  p.deck = [...p.deck.slice(0, fixed), ...shuffle(p.deck.slice(fixed))];
  const logStart = sim.log.length;
  const { drawIcons } = doCheer(sim, 0);
  if (drawIcons > 0) drawCards(sim, 0, drawIcons, "ドローアイコン");
  const cheerLogEnd = sim.log.length;
  let unsupported: string[] = [];
  if (sim.perfStep === "cheer") {
    fireAutoEvent(sim, { type: "cheer", side: 0 });
    unsupported = editorAutoResolve(sim);
  }
  const owned = ownedHeartsOf(sim, 0);
  const required = requiredHeartsOf(sim, 0);
  const check = checkLives(sim, 0);
  void logStart;
  return {
    success: check.success,
    cheered: [...p.cheer],
    owned,
    required,
    short: heartShortOf(owned, required),
    effectLog: sim.log.slice(cheerLogEnd).map((l) => (typeof l === "string" ? l : String(l))),
    unsupported,
  };
}

/** N回シミュレーションの集計。 */
interface CheerSummary {
  runs: number;
  successes: number;
  /** 失敗した回のうち、その色が足りなかった回数（1〜6）。 */
  colorFails: number[];
  /** 失敗した回のうち、ハートの合計（無色分）が足りなかった回数。 */
  totalFails: number;
  /** 1回あたりの平均（めくった枚数・めくったブレードハート・ALL）。 */
  avgCheered: number;
  avgBladeHearts: number;
  unsupported: string[];
}

function emptyCheerSummary(): CheerSummary {
  return {
    runs: 0,
    successes: 0,
    colorFails: [0, 0, 0, 0, 0, 0, 0],
    totalFails: 0,
    avgCheered: 0,
    avgBladeHearts: 0,
    unsupported: [],
  };
}

/** 集計に1回分を足す（平均は合計で持ち、表示のときに割る）。 */
function addCheerRun(sum: CheerSummary, run: CheerRun, p: SoloPlayer) {
  sum.runs += 1;
  if (run.success) sum.successes += 1;
  else {
    if (run.short.colorShort) {
      run.short.colors.forEach((n, i) => {
        if (i >= 1 && n > 0) sum.colorFails[i] = (sum.colorFails[i] ?? 0) + 1;
      });
    }
    if (run.short.totalShort > 0) sum.totalFails += 1;
  }
  sum.avgCheered += run.cheered.length;
  for (const c of run.cheered) {
    const bh = cheerBladeHeartOf(p, c.card, c.uid);
    sum.avgBladeHearts += bh.hearts.reduce((a, b) => a + b, 0) + bh.all;
  }
  for (const name of run.unsupported) if (!sum.unsupported.includes(name)) sum.unsupported.push(name);
}

/** まとめて N 回行う（テスト・計算用。画面では少しずつ回す）。 */
function editorSimulate(g: SoloGame, runs: number): CheerSummary {
  const base = editorSimBase(g);
  const sum = emptyCheerSummary();
  for (let i = 0; i < runs; i += 1) addCheerRun(sum, editorRunCheerOnce(base), base.players[0]);
  return sum;
}

interface EditorOdds {
  /** 0〜1。ライブカードが無いときや、シミュレーションが必要なときは null。 */
  chance: number | null;
  blades: number;
  deck: number;
  /** エールで結果が変わる効果がある（成功率はシミュレーションで出す）。 */
  needsSim: boolean;
  /** エールで結果が変わる効果のカード名。 */
  cheerEffects: string[];
  hasLive: boolean;
}

/** 盤面が同じかを見分ける短い文字列（成功率の計算し直しの判定に使う）。 */
function editorBoardKey(g: SoloGame): string {
  const p = g.players[0];
  return [
    p.deck.map((c) => c.uid).join(","),
    p.stage
      .map((m) =>
        m ? `${m.uid}${m.wait ? "w" : ""}${m.underCards?.map((c) => c.uid).join(".") ?? ""}/${m.heartBonus.join(".")}/${m.bladeBonus}` : "-",
      )
      .join(","),
    p.liveZone.map((s) => `${s.uid}/${(s.requiredSet ?? []).join(".")}`).join(","),
    p.hand.map((c) => c.uid).join(","),
    p.waiting.map((c) => c.uid).join(","),
    p.success.map((c) => c.uid).join(","),
    p.energy.map((e) => (e.wait ? "w" : "a")).join(""),
    p.heartBonus.join(","),
    p.allHeartBonus ?? 0,
    p.manualBlade ?? 0,
    p.cheerDelta ?? 0,
    (p.requiredHeartDelta ?? []).join(","),
    g.editor?.fixedTop ?? 0,
  ].join("|");
}

const editorOddsCache = new WeakMap<SoloGame, { key: string; value: EditorOdds }>();
/** いまの盤面の成功率（エールで結果が変わる効果が無ければ、正確に計算する）。 */
function editorOddsOf(g: SoloGame): EditorOdds {
  const key = editorBoardKey(g);
  const cached = editorOddsCache.get(g);
  if (cached && cached.key === key) return cached.value;
  const value = computeEditorOdds(g);
  editorOddsCache.set(g, { key, value });
  return value;
}

function computeEditorOdds(g: SoloGame): EditorOdds {
  const p = g.players[0];
  const blades = bladeTotalOf(g, 0);
  const cheerEffects = editorCheerEffectNames(g);
  const hasLive = p.liveZone.some((s) => s.card.kind === "ライブ");
  const base = { blades, deck: p.deck.length, cheerEffects, hasLive };
  if (!hasLive) return { ...base, chance: null, needsSim: false };
  if (cheerEffects.length > 0) return { ...base, chance: null, needsSim: true };
  // 公開前のライブも、公開後は必要ハートになるので表向きとして数える。
  const players = [...g.players] as SoloGame["players"];
  players[0] = { ...p, liveZone: p.liveZone.map((s) => ({ ...s, faceUp: true })) };
  const view: SoloGame = { ...g, players };
  try {
    return { ...base, chance: successChance(view, 0, [], 0, 0, g.editor?.fixedTop ?? 0), needsSim: false };
  } catch {
    return { ...base, chance: null, needsSim: true };
  }
}

/** エディターモードの盤面を新しく作る（メインデッキは全部未配置＝山札）。 */
function buildEditorGame(myDeckId: number, a: { player: SoloPlayer; bladeHeartMissing: boolean }): SoloGame {
  const g: SoloGame = {
    config: { myDeckId, mode: "editor" },
    players: [a.player, buildDummyPlayer()],
    first: 0,
    turn: 1,
    phase: "performance",
    actor: 0,
    perfStep: "reveal",
    judgment: null,
    winner: null,
    bladeHeartMissing: a.bladeHeartMissing,
    log: [],
    pendingAbilities: [],
    activeResolution: null,
    abilitySeq: 0,
    editor: { stage: "setup", fixedTop: 0 },
  };
  soloLog(g, `エディターモード開始: 「${a.player.deckName}」`);
  return g;
}

function SoloPlay({
  state,
  deckId,
  onOpenCard,
  onOpenCardPopup,
  onSyncCatalog,
  syncing,
  onGameActiveChange,
}: {
  state: State;
  deckId: number | null;
  onOpenCard: (id: number) => void;
  /** 広い画面でも必ずポップアップで詳細を出す（大きく開いたログから使う）。 */
  onOpenCardPopup: (id: number) => void;
  onSyncCatalog: () => void;
  syncing: boolean;
  onGameActiveChange?: (active: boolean) => void;
}) {
  const [game, setGame] = useState<SoloGame | null>(() => {
    try {
      const raw = localStorage.getItem(SOLO_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as SoloGame;
      // 削除したモード（対戦用・AIと対戦・AIシミュレーション）の途中データと、
      // 相手（練習用ダミー）の番で止まっている古い1人回しデータは読み込まない。
      if (!parsed.players[1]?.dummy || parsed.actor === 1) return null;
      // Fill fields added after this game was saved.
      for (const player of parsed.players) {
        player.cheerDrawnIcons = player.cheerDrawnIcons ?? 0;
        player.allHeartBonus = player.allHeartBonus ?? 0;
        player.requiredHeartDelta = player.requiredHeartDelta ?? [0, 0, 0, 0, 0, 0, 0];
        player.usedAbilities = player.usedAbilities ?? {};
      }
      parsed.pendingAbilities = parsed.pendingAbilities ?? [];
      parsed.activeResolution = parsed.activeResolution ?? null;
      parsed.abilitySeq = parsed.abilitySeq ?? 0;
      // 以前の版のエディター（ライブ開始後の状態）は、盤面づくりの状態に戻して読み込む。
      if (parsed.editor) return editorMigrateSaved(parsed);
      return parsed;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    onGameActiveChange?.(game !== null);
  }, [game, onGameActiveChange]);
  // 戻る履歴は回数の制限なく保持し、再読み込みしても戻れるよう
  // ブラウザの IndexedDB に1アクションずつ保存する。
  const [history, setHistory] = useState<SoloGame[]>([]);
  const historyRef = useRef<SoloGame[]>(history);
  const gameRef = useRef<SoloGame | null>(game);
  const clearHistory = useCallback(() => {
    historyRef.current = [];
    setHistory([]);
    void clearSoloHistory();
  }, []);
  // 起動時に、前回の続きの履歴を読み戻す（操作が先に始まっていたら上書きしない）。
  useEffect(() => {
    try {
      localStorage.removeItem(SOLO_HISTORY_KEY);
    } catch {
      // 旧データの掃除に失敗しても問題ない。
    }
    let cancelled = false;
    void loadSoloHistory<SoloGame>().then((saved) => {
      if (cancelled || historyRef.current.length > 0) return;
      if (!gameRef.current) {
        void clearSoloHistory();
        return;
      }
      historyRef.current = saved;
      setHistory(saved);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const [notice, setNotice] = useState("");
  const [starting, setStarting] = useState(false);
  // メンバー48・ライブ12がそろっていないデッキは選択できない。
  const initialDeckId =
    (state.decks.find((d) => d.id === deckId && soloDeckUsable(d)) ??
      state.decks.find((d) => soloDeckUsable(d)))?.id ?? null;
  const [myDeckId, setMyDeckId] = useState<number | null>(initialDeckId);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [sheet, setSheet] = useState<SoloSelection | null>(null);
  const [listZone, setListZone] = useState<{
    side: Side;
    zone: "waiting" | "success" | "cheer" | "deck";
  } | null>(null);
  // ライブセットのダブルタップ判定（1回目のタップを覚える）。
  const [liveTap, setLiveTap] = useState<string | null>(null);
  const liveTapAtRef = useRef(0);
  const [peek, setPeek] = useState<{ side: Side; count: number } | null>(null);
  const [assistSide, setAssistSide] = useState<Side>(0);
  const [showAssist, setShowAssist] = useState(false);
  // 補助操作はカードテキストの効果を処理するときだけ。OFFの間は
  // ルール上の基本行動しかできず、できない動きは画面に出ない。
  const [effectMode, setEffectMode] = useState(false);
  const [showLog, setShowLog] = useState(false);
  // 「︙メニュー」（PCは下に開く小窓、スマホは下から出てくる画面）。
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resolutionSelection, setResolutionSelection] = useState<number[]>([]);
  const [resolutionHidden, setResolutionHidden] = useState(false);
  // 登場させるカード（盤面外）の選択モーダルを開いているか。
  // カードを選んだら閉じて、登場エリアは盤面を直接タップする。
  const [enterCardPickOpen, setEnterCardPickOpen] = useState(false);
  // 盤面選択中に能力テキストだけを重ねて確認する表示。
  const [resolutionTextOpen, setResolutionTextOpen] = useState(false);
  // 成功ライブへ置くカードの選択モーダル。
  const [successPickOpen, setSuccessPickOpen] = useState(false);
  const [placeConfirm, setPlaceConfirm] = useState<
    { kind: "place"; uid: number; name: string } | { kind: "skip" } | null
  >(null);
  const [perfPopup, setPerfPopup] = useState<PerfSummary | null>(null);
  // エディターモード: 開始画面のチェック・選んでいるカード・各ポップアップ。
  const [editorChecked, setEditorChecked] = useState(false);
  // 選んでいるカード（複数可）。edSel は先頭の1枚（1枚だけの操作で使う）。
  const [edSels, setEdSels] = useState<number[]>([]);
  const edSel = edSels.length > 0 ? (edSels[0] as number) : null;
  const edSelsRef = useRef<number[]>([]);
  edSelsRef.current = edSels;
  const setEdSel = useCallback((uid: number | null) => setEdSels(uid === null ? [] : [uid]), []);
  // Ctrl（Macは⌘）を押しながらのクリックで、選択に追加／外す。
  const edMultiKeyRef = useRef(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      edMultiKeyRef.current = e.ctrlKey || e.metaKey || e.shiftKey;
    };
    const onBlur = () => {
      edMultiKeyRef.current = false;
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, []);
  // 数値（ハート・ブレード・必要ハート）を変える小窓の対象カード。
  const [edStatsUid, setEdStatsUid] = useState<number | null>(null);
  // 「1回やってみる」の結果と、1000回シミュレーションの結果。
  const [edTrialRun, setEdTrialRun] = useState<CheerRun | null>(null);
  const [edSummary, setEdSummary] = useState<{ key: string; summary: CheerSummary; done: boolean } | null>(null);
  const [edSummaryOpen, setEdSummaryOpen] = useState(false);
  // エールで結果が変わる効果があるときの、成功率のシミュレーション（裏で少しずつ回す）。
  const [edAutoSim, setEdAutoSim] = useState<{ key: string; summary: CheerSummary; done: boolean } | null>(null);
  const [edSwap, setEdSwap] = useState<{ uid: number; area: number } | null>(null);
  const [edDeckOpen, setEdDeckOpen] = useState(false);
  const [edDeckPicks, setEdDeckPicks] = useState<number[]>([]);
  const [edMillCount, setEdMillCount] = useState(1);
  const [edWaitingOpen, setEdWaitingOpen] = useState(false);
  const [edWaitingPicks, setEdWaitingPicks] = useState<number[]>([]);
  const [edAdjustOpen, setEdAdjustOpen] = useState(false);
  // メンバー登場: 確認シートではなく、手札で選んだメンバーを
  // 登場エリア（バトンタッチならバトン元のメンバー）にタッチして出す。
  const [playSelection, setPlaySelection] = useState<{
    side: Side;
    uid: number;
    batonArea?: number;
    batonArea2?: number;
    optionalCost?: boolean;
    /** P-022: members marked to wait for a waitDistinctRef play cost. */
    optionalWaitUids?: number[];
  } | null>(null);
  // エールでめくれたカードは画面中央に出す。詳細はボタンから確認する。
  // つまんで動かしている最中のカード。
  const [dragging, setDragging] = useState<DragSource | null>(null);
  const playDropRef = useRef<((uid: number, area: number) => void) | null>(null);
  const [cheerCenterSide, setCheerCenterSide] = useState<Side | null>(null);
  const cheerSignatureRef = useRef<string | null>(null);
  const myDeckPreloadQuery = useQuery({
    queryKey: ["solo-deck-preload", myDeckId],
    queryFn: () => api.getDeck({ id: myDeckId as number }),
    enabled: myDeckId !== null && !game,
  });

  // 選択中のデッキの画像を対戦前から先読みしておく。対戦中に
  // 引いた・めくれたカードで画像待ちが起きないようにするため。
  useEffect(() => {
    for (const query of [myDeckPreloadQuery]) {
      const entries = query.data?.entries;
      if (entries) {
        preloadCardImages(entries.map((e) => e.card.id), "small");
        // ライブカードは大きい縮小版で表示するので、それも先読みする。
        preloadCardImages(
          entries.filter((e) => e.card.kind === "ライブ").map((e) => e.card.id),
          "large",
        );
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myDeckPreloadQuery.data]);

  useEffect(() => {
    gameRef.current = game;
    try {
      if (game) localStorage.setItem(SOLO_STORAGE_KEY, JSON.stringify(game));
      else localStorage.removeItem(SOLO_STORAGE_KEY);
    } catch {
      // 保存できなくても対戦は続けられる。
    }
  }, [game]);

  // カットイン（画面を横切る帯）。ターン開始・ライブフェイズ開始・能力発動の3種類。
  // 再読み込み・戻るでは出さない。
  const [cutIn, setCutIn] = useState<{
    key: string;
    top: string;
    label: string;
    tone: "turn" | "live" | "ability";
  } | null>(null);
  const cutInTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const showCutIn = useCallback(
    (cut: { top: string; label: string; tone: "turn" | "live" | "ability" }, ms: number) => {
      setCutIn({ ...cut, key: `${cut.tone}-${Date.now()}` });
      clearTimeout(cutInTimerRef.current);
      cutInTimerRef.current = setTimeout(() => setCutIn(null), ms);
    },
    [],
  );
  // 「戻る」直後の状態変化ではカットインを出さない。
  const cutInSuppressRef = useRef(false);
  const turnSeq = (g: SoloGame) => g.turn * 2 + (g.actor === g.first ? 0 : 1);
  // これより新しいターンになったときだけ出す（戻る操作では出ない）。
  const cutInMaxSeqRef = useRef(
    game && game.phase !== "mulligan" ? turnSeq(game) : -1,
  );
  const liveCutKeyRef = useRef<string>(
    game?.phase === "liveSet" ? `${game.turn}-${game.actor}` : "",
  );
  useEffect(() => {
    // 新しい対戦（マリガン中・対戦なし）に入ったら数え直す。
    if (!game || game.phase === "mulligan") {
      cutInMaxSeqRef.current = -1;
      liveCutKeyRef.current = "";
      return;
    }
    const suppressed = cutInSuppressRef.current;
    cutInSuppressRef.current = false;
    if (game.phase === "liveSet") {
      const key = `${game.turn}-${game.actor}`;
      if (liveCutKeyRef.current === key) return;
      liveCutKeyRef.current = key;
      if (suppressed) return;
      showCutIn(
        { top: `TURN ${game.turn}`, label: `${sideLabel(game, game.actor)}のライブフェイズ`, tone: "live" },
        1400,
      );
      return;
    }
    liveCutKeyRef.current = "";
    if (game.phase !== "normal") return;
    const seq = turnSeq(game);
    if (seq <= cutInMaxSeqRef.current) return;
    cutInMaxSeqRef.current = seq;
    if (suppressed) return;
    showCutIn(
      { top: `TURN ${game.turn}`, label: `${sideLabel(game, game.actor)}のターン`, tone: "turn" },
      1600,
    );
  }, [game, showCutIn]);
  // 能力を発動する前に「能力発動」のカットインを出し、その後で処理を始める
  // （ポップアップはカットインのあとに開く）。人が操作する能力だけが対象。
  const abilityBusyRef = useRef(false);
  // 起動能力を始める直前の履歴位置。「やめる」でここまで戻す（使用回数も消費しない）。
  const activatedBaseRef = useRef<number | null>(null);
  const beginAbility = useCallback(
    (label: string, run: () => void) => {
      if (abilityBusyRef.current) return;
      const g = gameRef.current;
      if (!g) {
        run();
        return;
      }
      abilityBusyRef.current = true;
      showCutIn({ top: "能力発動", label, tone: "ability" }, 1000);
      window.setTimeout(() => {
        abilityBusyRef.current = false;
        run();
      }, 1000);
    },
    [showCutIn],
  );
  const phaseKey = game
    ? `${game.turn}-${game.phase}-${game.actor}-${game.perfStep}`
    : "";
  useEffect(() => {
    setSelected(new Set());
    setLiveTap(null);
    setSheet(null);
    setPlaySelection(null);
    // 効果処理モードはフェイズが変わったら自動でOFFに戻す。
    setEffectMode(false);
    setShowAssist(false);
  }, [phaseKey]);

  // エールで新たにめくれたら、その側のエールカードを画面中央に出す。
  // 再読み込み直後（初回）は出さず、追加エールでも開き直す。
  const cheerSignature = game
    ? game.players
        .map((p) => p.cheer.map((c) => c.uid).join(","))
        .join("|")
    : "";
  useEffect(() => {
    if (!game) {
      cheerSignatureRef.current = null;
      setCheerCenterSide(null);
      return;
    }
    const prev = cheerSignatureRef.current;
    cheerSignatureRef.current = cheerSignature;
    if (prev === null || prev === cheerSignature) return;
    const prevSides = prev.split("|");
    const changed = ([0, 1] as Side[]).find(
      (side) =>
        game.players[side].cheer.length > 0 &&
        (prevSides[side] ?? "") !==
          game.players[side].cheer.map((c) => c.uid).join(","),
    );
    if (changed !== undefined) setCheerCenterSide(changed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cheerSignature]);

  const judgmentPendingSide =
    game?.phase === "judgment" ? game.judgment?.pending[0] : undefined;
  // 成功ライブへ置くカードは別画面ではなく、セットエリアのカードを
  // 盤面で直接タップして選ぶ（控え室からの代替だけモーダルを使う）。
  useEffect(() => {
    setPlaceConfirm(null);
    const g = gameRef.current;
    // 自分の番になったら、成功ライブに置くカードの確認ポップアップを自動で開く。
    setSuccessPickOpen(
      judgmentPendingSide !== undefined && !!g && !g.players[judgmentPendingSide].dummy,
    );
  }, [judgmentPendingSide, game?.turn]);

  const resolutionKey = game?.activeResolution
    ? `${game.activeResolution.pendingId}-${game.activeResolution.stage}-${game.activeResolution.stepIndex}-${game.activeResolution.steps.length}-${game.activeResolution.context.pendingHeartColor ?? ""}-${(game.activeResolution.context.pendingUnderCardUids ?? []).join("_")}-${game.activeResolution.context.pendingUnderEnergyMemberUid ?? ""}`
    : "";
  useEffect(() => {
    setResolutionSelection([]);
    setResolutionHidden(false);
    setEnterCardPickOpen(true);
    setResolutionTextOpen(false);
  }, [resolutionKey]);

  // 広い画面の右側パネルは、解決中の能力のカード／操作シートのカード／
  // 登場に選んだ手札を映す（ホバー・タップでも上書きされる）。
  const inspectId = useInspectCardId();
  // PC幅では自分の盤面・手札・ライブ置き場を優先して大きくし、相手は小さく。
  const wideScreen = useWideScreen();
  const resolutionSourceId = game?.activeResolution?.sourceCard.id;
  useEffect(() => {
    if (resolutionSourceId !== undefined) setInspectCardId(resolutionSourceId);
  }, [resolutionSourceId]);
  useEffect(() => {
    if (!game || !sheet || sheet.zone === "energy") return;
    const card = findInZone(game.players[sheet.side], sheet.zone, sheet.uid);
    if (card) setInspectCardId(card.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet]);
  useEffect(() => {
    if (!game || !playSelection) return;
    const card = game.players[playSelection.side].hand.find(
      (c) => c.uid === playSelection.uid,
    )?.card;
    if (card) setInspectCardId(card.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playSelection]);

  const [milledQueue, setMilledQueue] = useState<Array<{ side: Side; cards: Card[] }>>([]);
  const stageUidsRef = useRef<Set<number> | null>(null);
  const drawSuppressRef = useRef(false);
  const apply = useCallback((fn: (g: SoloGame) => void, silent = false): boolean => {
    const current = gameRef.current;
    if (!current) return false;
    const next = structuredClone(current);
    try {
      const eventsBefore = next.events?.length ?? 0;
      fn(next);
      flushLogMoves(next, eventsBefore);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "その操作はできません");
      return false;
    }
    // 戻る履歴は回数の制限なし（1アクションずつ保存する）。
    // 自動で始まる能力（silent）は履歴に積まず、直前の操作と1回の「戻る」で戻る。
    if (!silent) {
      void saveSoloSnapshot(historyRef.current.length, current);
      historyRef.current = [...historyRef.current, current];
      setHistory(historyRef.current);
    }
    // 山札から控え室へ移動したカードがあれば、結果をポップアップで確認できるようにする。
    const milled: Array<{ side: Side; cards: Card[] }> = [];
    for (const side of [0, 1] as Side[]) {
      const before = current.players[side];
      const after = next.players[side];
      const deckUids = new Set(before.deck.map((c) => c.uid));
      const waitingBefore = new Set(before.waiting.map((c) => c.uid));
      const moved = after.waiting.filter(
        (c) => deckUids.has(c.uid) && !waitingBefore.has(c.uid),
      );
      if (moved.length > 0) milled.push({ side, cards: moved.map((c) => c.card) });
    }
    // エディターで盤面を作っている間は、控え室へ置くたびにポップアップを出さない。
    if (milled.length > 0 && next.editor?.stage !== "setup") setMilledQueue((q) => [...q, ...milled]);
    // ライブ判定の結果（成功ならスコア、失敗なら不足要素）をポップアップで見せる。
    for (const side of [0, 1] as Side[]) {
      if (current.players[side].dummy) continue;
      const summary = perfSummaryOf(current, next, side);
      if (summary) setPerfPopup(summary);
    }
    gameRef.current = next;
    setGame(next);
    setNotice("");
    return true;
  }, []);

  const undo = useCallback(() => {
    const prev = historyRef.current[historyRef.current.length - 1];
    if (!prev) return;
    historyRef.current = historyRef.current.slice(0, -1);
    void trimSoloHistory(historyRef.current.length);
    setHistory(historyRef.current);
    stageUidsRef.current = null; // 戻る操作では登場の演出を出さない
    cutInSuppressRef.current = true; // 戻る操作ではカットインを出さない
    drawSuppressRef.current = true; // 戻る操作ではドローの演出を出さない
    gameRef.current = prev;
    setGame(prev);
    setNotice("");
    setSheet(null);
    setSelected(new Set());
    setLiveTap(null);
    setPlaySelection(null);
    setCheerCenterSide(null);
    setMilledQueue([]);
    setPerfPopup(null);
    setPlaceConfirm(null);
  }, []);

  // 起動能力をやめる: 発動前の状態まで戻す（コストも使用回数も元に戻る）。
  const canCancelActivation = (g: SoloGame) =>
    g.activeResolution?.trigger === "activated" &&
    activatedBaseRef.current !== null &&
    history.length > activatedBaseRef.current;
  const cancelActivation = useCallback(() => {
    const base = activatedBaseRef.current;
    if (base === null) return;
    activatedBaseRef.current = null;
    while (historyRef.current.length > base) undo();
  }, [undo]);

  // 【登場】能力の処理中の「登場を取り消す」: そのメンバーが登場する前の盤面まで戻す
  // （支払ったエネルギーも手札も元どおり）。戻る履歴を新しい方からさかのぼって探す。
  const enterCancelIndex = (g: SoloGame): number | null => {
    const r = g.activeResolution;
    if (!r || r.trigger !== "enter") return null;
    const onStage = (s: SoloGame) => s.players[r.side].stage.some((m) => m?.uid === r.sourceUid);
    const list = historyRef.current;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const snap = list[i];
      if (snap && !onStage(snap)) return i;
    }
    return null;
  };
  const cancelEnter = useCallback(() => {
    const g = gameRef.current;
    if (!g) return;
    const index = enterCancelIndex(g);
    if (index === null) return;
    while (historyRef.current.length > index) undo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [undo]);

  // メンバーが登場したら、そのカードを小さく弾ませて「登場」と表示する。
  const [enterFx, setEnterFx] = useState<ReadonlySet<number>>(new Set());
  const enterFxTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (!game) {
      stageUidsRef.current = null;
      return;
    }
    const current = new Set<number>();
    for (const side of [0, 1] as Side[]) {
      for (const m of game.players[side].stage) if (m) current.add(m.uid);
    }
    const prev = stageUidsRef.current;
    stageUidsRef.current = current;
    if (!prev || game.phase === "mulligan") return;
    const entered = [...current].filter((uid) => !prev.has(uid));
    if (entered.length === 0) return;
    setEnterFx(new Set(entered));
    clearTimeout(enterFxTimerRef.current);
    enterFxTimerRef.current = setTimeout(() => setEnterFx(new Set()), 1300);
  }, [game]);

  // ドロー: 手札に増えたカードを、山札の位置から飛んでくるように見せる。
  const handUidsRef = useRef<Set<number> | null>(null);
  useEffect(() => {
    if (!game) {
      handUidsRef.current = null;
      return;
    }
    const current = new Set<number>();
    for (const side of [0, 1] as Side[]) {
      for (const c of game.players[side].hand) current.add(c.uid);
    }
    const prev = handUidsRef.current;
    handUidsRef.current = current;
    if (!prev || game.phase === "mulligan") return;
    if (drawSuppressRef.current) {
      drawSuppressRef.current = false; // 戻る直後
      return;
    }
    const drawn = [...current].filter((uid) => !prev.has(uid));
    if (drawn.length === 0) return;
    const frame = requestAnimationFrame(() => {
      drawn.slice(0, 8).forEach((uid, i) => {
        const el = document.querySelector<HTMLElement>(`[data-hand-uid="${uid}"]`);
        if (!el) return;
        const side = game.players[0].hand.some((c) => c.uid === uid) ? 0 : 1;
        const anchor = document.querySelector<HTMLElement>(`[data-deck-anchor="${side}"]`);
        const box = el.getBoundingClientRect();
        const from = anchor?.getBoundingClientRect();
        const dx = from ? from.left + from.width / 2 - (box.left + box.width / 2) : 0;
        const dy = from ? from.top + from.height / 2 - (box.top + box.height / 2) : -120;
        el.style.setProperty("--dx", `${dx}px`);
        el.style.setProperty("--dy", `${dy}px`);
        el.style.setProperty("--dl", `${i * 130}ms`);
        el.classList.add("draw-in");
        const back = document.createElement("img");
        back.src = "./cardback.png";
        back.alt = "";
        back.className = "draw-back absolute inset-0 z-40 h-full w-full rounded-md object-cover";
        back.style.setProperty("--dl", `${i * 130}ms`);
        el.appendChild(back);
        window.setTimeout(() => {
          el.classList.remove("draw-in");
          back.remove();
        }, 800 + i * 130);
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [game]);

  // 【登場】の能力は自動で始める。同時に2件以上あるときは発動順を選ぶ。
  const [orderKey, setOrderKey] = useState("");
  const [orderDismissed, setOrderDismissed] = useState("");
  const autoTriedRef = useRef<number | null>(null);
  useEffect(() => {
    if (!game) return;
    const items = autoPendingItems(game);
    if (items.length === 0 || !items.some((i) => i.trigger === "enter")) {
      setOrderKey("");
      return;
    }
    const key = items.map((i) => i.id).join(",");
    const timer = setTimeout(() => {
      const g = gameRef.current;
      if (!g) return;
      const now = autoPendingItems(g);
      if (now.map((i) => i.id).join(",") !== key) return;
      const only = now[0];
      if (now.length === 1 && only) {
        // 失敗しても同じ能力で繰り返さない。
        if (autoTriedRef.current === only.id) return;
        autoTriedRef.current = only.id;
        beginAbility(abilityLabelOf(only), () => {
          const latest = gameRef.current;
          if (!latest || !pendingList(latest).some((p) => p.id === only.id)) return;
          apply((x) => startResolution(x, only), true);
        });
      } else {
        setOrderKey(key);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [game, apply, beginAbility]);

  const startGame = useCallback(async (myId: number, editor = false) => {
    const deck = state.decks.find((d) => d.id === myId);
    if (!deck || !soloDeckUsable(deck)) {
      setNotice(
        "メンバー48枚・ライブ12枚がそろっていないデッキは使えません。",
      );
      return;
    }
    setStarting(true);
    setNotice("");
    try {
      const mine = await api.getDeck({ id: myId });
      // デッキ全カードの小サムネイルを先読み（生成も含む）。
      preloadCardImages(
        mine.entries.map((e) => e.card.id),
        "small",
      );
      preloadCardImages(
        mine.entries.filter((e) => e.card.kind === "ライブ").map((e) => e.card.id),
        "large",
      );
      const a = buildPlayer(mine.deck.name, mine.entries);
      if (editor) {
        // エディターモード: メインデッキは全部「未配置」（＝山札）から始める。
        const eg = buildEditorGame(myId, a);
        clearHistory();
        setEdSel(null);
        gameRef.current = eg;
        setGame(eg);
        setConfirmReset(false);
        return;
      }
      // 相手はカードを持たないダミー（効果の対象としてだけ存在し、番は持たない）。
      const b = { player: buildDummyPlayer(), bladeHeartMissing: false, energyPadded: 0 };
      // 1人回しは練習用なので先攻は常に自分。
      const first: Side = 0;
      const g: SoloGame = {
        config: { myDeckId: myId, mode: "solo" },
        players: [a.player, b.player],
        first,
        turn: 1,
        phase: "mulligan",
        actor: first,
        perfStep: "reveal",
        judgment: null,
        winner: null,
        bladeHeartMissing: a.bladeHeartMissing,
        log: [],
        pendingAbilities: [],
        activeResolution: null,
        abilitySeq: 0,
      };
      soloLog(g, `1人回し開始: 自分「${mine.deck.name}」の練習`);
      soloLog(g, "自分のターンだけを続けて回します（相手のターンはありません）");
      if (a.energyPadded > 0) {
        soloLog(g, `自分のエネルギーが12枚未満のため、同じエネルギーカードで${a.energyPadded}枚補充`);
      }
      for (const s of [0, 1] as Side[]) {
        if (g.players[s].dummy) continue;
        drawCards(g, s, 6, "初手");
      }
      soloLog(g, `${sideLabel(g, first)}のマリガン（任意枚数を戻せます）`);
      clearHistory();
      gameRef.current = g;
      setGame(g);
      setConfirmReset(false);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "開始できませんでした");
    } finally {
      setStarting(false);
    }
  }, [state.decks]);

  const toggleSelected = (uid: number, max: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else if (next.size < max) next.add(uid);
      else setNotice(`最大${max}枚まで選べます`);
      return next;
    });
  };

  const phaseTitle = (g: SoloGame): string => {
    const actor = sideLabel(g, g.actor);
    switch (g.phase) {
      case "mulligan":
        return `${actor}のマリガン`;
      case "normal":
        return `${actor}のメインフェイズ`;
      case "liveSet":
        return `${actor}のライブセット`;
      case "performance":
        return `${actor}のパフォーマンス（${
          g.perfStep === "reveal"
            ? "ライブ公開"
            : g.perfStep === "liveStart"
              ? "ライブ開始時"
              : g.perfStep === "cheer"
                ? "エール・判定"
                : "終了"
        }）`;
      case "judgment":
        return "ライブ勝敗判定";
      case "finished":
        return "目標達成（成功ライブ3枚）";
    }
  };

  const primaryButtonClass =
    "min-h-11 shrink-0 whitespace-nowrap bg-[var(--accent)] px-6 py-2 text-base font-black text-[var(--on-accent)] disabled:opacity-50";
  const subButtonClass =
    "min-h-11 shrink-0 whitespace-nowrap border border-[var(--border)] bg-white px-3 py-2 text-sm font-bold disabled:opacity-50";


  // 盤面にあるものを選ぶ能力解決（ステージのメンバー／登場・移動先エリア）は
  // 別画面の選択モーダルにせず、盤面をそのまま表示して対象を直接タップする。
  // 手札・控え室・デッキ上など盤面外のカード選択は従来のモーダルのまま。
  const boardPromptOf = (g: SoloGame) => {
    if (!g.activeResolution || resolutionHidden) return null;
    const prompt = getCurrentPrompt(g);
    if (
      prompt &&
      (prompt.kind === "selectMembers" ||
        prompt.kind === "selectArea" ||
        prompt.kind === "selectEnter" ||
        prompt.kind === "formation")
    ) {
      return prompt;
    }
    return null;
  };

  const toggleResolutionUid = (uid: number, max: number) => {
    setResolutionSelection((prev) => {
      if (prev.includes(uid)) return prev.filter((u) => u !== uid);
      if (prev.length >= max) {
        setNotice(`最大${max}枚まで選べます`);
        return prev;
      }
      return [...prev, uid];
    });
  };

  const selectMembersDistinctInvalid = (
    prompt: Extract<ResolutionPrompt, { kind: "selectMembers" }>,
  ): boolean => {
    if (prompt.step.type !== "waitMembers" || !prompt.step.filter?.distinctNames)
      return false;
    const selectedMembers = prompt.candidates.filter((c) =>
      resolutionSelection.includes(c.uid),
    );
    return (
      new Set(selectedMembers.map((c) => c.card.name)).size !==
      selectedMembers.length
    );
  };

  const renderPendingPanel = (g: SoloGame) => {
    const pending = pendingList(g);
    const chipClass =
      "min-h-0 shrink-0 whitespace-nowrap rounded-full px-2 py-1 text-[11px] font-black";
    if (g.activeResolution) {
      const resolution = g.activeResolution;
      const boardPrompt = boardPromptOf(g);
      const boardInstruction = boardPrompt
        ? boardPrompt.kind === "selectEnter"
          ? resolutionSelection.length === 0
            ? `${boardPrompt.title}：登場させるカードを選んでください`
            : `「${boardPrompt.candidates.find((c) => c.uid === resolutionSelection[0])?.card.name ?? ""}」の登場エリアにタッチ`
          : boardPrompt.kind === "formation"
            ? "フォーメーションチェンジ後の配置を選んでください"
            : `${boardPrompt.title}：盤面の対象にタッチ${
                boardPrompt.kind === "selectMembers"
                  ? `（${resolutionSelection.length}/${boardPrompt.max}人）`
                  : ""
              }`
        : null;
      return (
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [touch-action:pan-x_pan-y] [&::-webkit-scrollbar]:hidden">
          <span
            className="min-w-0 truncate text-xs font-bold"
            aria-label={boardInstruction ?? undefined}
            title={boardInstruction ?? undefined}
          >
            {boardInstruction ??
              renderCardText(`能力解決中「${resolution.sourceCard.name}」【${TRIGGER_LABELS[resolution.trigger]}】`)}
          </span>
          {boardPrompt && (
            <button
              type="button"
              className={`${chipClass} border border-[var(--border)]`}
              aria-label={`「${resolution.sourceCard.name}」の能力テキストを確認する`}
              onClick={() => setResolutionTextOpen(true)}
            >
              効果
            </button>
          )}
          {resolutionHidden && (
            <button
              type="button"
              className={`${chipClass} bg-[var(--accent)] text-[var(--on-accent)]`}
              onClick={() => setResolutionHidden(false)}
            >
              能力解決に戻る
            </button>
          )}
          {canCancelActivation(g) && (
            <button
              type="button"
              aria-label="起動をやめる（コストも使用回数も元に戻ります）"
              className={`${chipClass} border border-[var(--bad)] text-[var(--bad)]`}
              onClick={cancelActivation}
            >
              起動をやめる
            </button>
          )}
          {enterCancelIndex(g) !== null && (
            <button
              type="button"
              aria-label="登場を取り消す（メンバーを手札に戻し、支払ったエネルギーも元に戻ります）"
              className={`${chipClass} border border-[var(--bad)] text-[var(--bad)]`}
              onClick={cancelEnter}
            >
              登場を取り消す
            </button>
          )}
        </div>
      );
    }
    if (pending.length === 0) return null;
    const priority = priorityPendingSide(g);
    const actionable = pending.filter((item) => item.side === priority);
    return (
      <div
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [touch-action:pan-x_pan-y] [&::-webkit-scrollbar]:hidden"
        aria-label={`待機中の能力${pending.length}件`}
      >
        <span className="shrink-0 text-[11px] font-black">
          待機{pending.length}件
        </span>
        {actionable.map((item) => {
          const ability = parsedAbilities(item.sourceCard)[item.abilityIndex];
          const label = `「${item.sourceCard.name}」【${TRIGGER_LABELS[item.trigger]}】`;
          if (ability?.supported || ability?.partial) {
            return (
              <button
                key={item.id}
                type="button"
                aria-label={`${label}を解決する`}
                className={`${chipClass} bg-[var(--accent)] text-[var(--on-accent)]`}
                onClick={() =>
                  beginAbility(label, () => apply((x) => startResolution(x, item)))
                }
              >
                ✨{renderCardText(label)}
              </button>
            );
          }
          return (
            <span key={item.id} className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                aria-label={`${label}を手動補助で処理する`}
                className={`${chipClass} border border-[var(--border)]`}
                onClick={() => {
                  setEffectMode(true);
                  setAssistSide(item.side);
                  setShowAssist(true);
                  setNotice("効果処理ON：終わったら「完了」を押してください。");
                }}
              >
                {renderCardText(label)}手動
              </button>
              <button
                type="button"
                aria-label={`${label}を処理済みとして完了する`}
                className={`${chipClass} bg-[var(--accent)] text-[var(--on-accent)]`}
                onClick={() => apply((x) => completeManualPending(x, item.id))}
              >
                完了
              </button>
            </span>
          );
        })}
      </div>
    );
  };

  const renderResolution = (g: SoloGame) => {
    const resolution = g.activeResolution;
    if (!resolution || resolutionHidden) return null;
    const prompt = getCurrentPrompt(g);
    const ability = parsedAbilities(resolution.sourceCard)[resolution.abilityIndex];
    const confirmButton = (
      label: string,
      selection: ResolutionSelection,
      disabled = false,
    ) => (
      <button
        type="button"
        disabled={disabled}
        className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-40"
        onClick={() => apply((x) => advanceResolution(x, selection))}
      >
        {label}
      </button>
    );
    let body: React.ReactNode = null;
    if (!prompt) {
      body = (
        <div className="sticky bottom-0 mt-3 flex flex-wrap justify-end gap-2 bg-[var(--surface)] py-2">
          {confirmButton("解決を進める", {})}
        </div>
      );
    } else if (prompt.kind === "optionalCost") {
      body = (
        <div className="mt-3">
          <p className="text-sm font-bold">
            任意コストを払って発動しますか？
            {!prompt.canPay && prompt.reason ? `（${prompt.reason}）` : ""}
          </p>
          <div className="sticky bottom-0 mt-2 flex flex-wrap justify-end gap-2 bg-[var(--surface)] py-2">
            {confirmButton("コストを払って発動", { yes: true }, !prompt.canPay)}
            <button
              type="button"
              className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-black"
              onClick={() => apply((x) => advanceResolution(x, { yes: false }))}
            >
              払わない（発動しない）
            </button>
          </div>
        </div>
      );
    } else if (prompt.kind === "choice") {
      const step = prompt.step;
      const repeatCount =
        step.type === "choice" && step.repeat
          ? resolveCount(g, resolution.side, resolution.sourceUid, step.repeat, resolution.context)
          : 1;
      const multiOk =
        step.type === "choice" &&
        step.multi &&
        evaluateCondition(
          g,
          resolution.side,
          resolution.sourceUid,
          resolution.sourceCard,
          step.multi.condition,
          resolution.context,
        );
      const multiMode = Boolean(multiOk) || (step.type === "choice" && Boolean(step.repeat));
      body = (
        <div className="mt-3 grid gap-2">
          <p className="text-sm font-black">
            {step.isCost
              ? "コストとして、どちらか一方を支払ってください"
              : step.type === "choice" && step.repeat
                ? `以下から${repeatCount}つ選んでください（同じ選択肢も可・現在${resolutionSelection.length}/${repeatCount}）`
                : multiOk
                  ? `以下から1つ以上選んでください（現在${resolutionSelection.length}つ）`
                  : "以下から1つ選んでください"}
          </p>
          {prompt.options.map((option, i) => {
            const chosenCount = resolutionSelection.filter((x) => x === i).length;
            return (
              <button
                key={`${option.label}-${i}`}
                type="button"
                aria-pressed={multiMode ? chosenCount > 0 : undefined}
                className={`rounded-xl border px-3 py-2.5 text-left text-sm font-bold ${
                  chosenCount > 0
                    ? "border-[var(--accent)] bg-[var(--accent)]/15"
                    : "border-[var(--border)]"
                }`}
                onClick={() => {
                  if (!multiMode) {
                    apply((x) => advanceResolution(x, { optionIndex: i }));
                  } else if (step.type === "choice" && step.repeat) {
                    setResolutionSelection((prev) =>
                      prev.length < repeatCount ? [...prev, i] : prev,
                    );
                  } else {
                    setResolutionSelection((prev) =>
                      prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i],
                    );
                  }
                }}
              >
                {option.label}
                {chosenCount > 0 && (
                  <span className="ml-2 rounded-full bg-[var(--accent)] px-1.5 py-px text-[10px] font-black text-[var(--on-accent)]">
                    ×{chosenCount}
                  </span>
                )}
                {!option.supported && (
                  <span className="ml-2 rounded-full bg-[var(--bad)] px-1.5 py-px text-[10px] font-black text-white">
                    手動補助
                  </span>
                )}
              </button>
            );
          })}
          {multiMode && (
            <div className="flex flex-wrap gap-2">
              {confirmButton(
                "選んだ選択肢で確定",
                { optionIndices: [...resolutionSelection] },
                step.type === "choice" && step.repeat
                  ? resolutionSelection.length !== repeatCount
                  : resolutionSelection.length < 1,
              )}
              <button
                type="button"
                className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-black"
                onClick={() => setResolutionSelection([])}
              >
                選び直す
              </button>
            </div>
          )}
        </div>
      );
    } else if (prompt.kind === "choosePlayer") {
      body = (
        <div className="mt-3">
          <p className="text-sm font-black">{prompt.title}</p>
          <div className="sticky bottom-0 mt-2 flex flex-wrap justify-end gap-2 bg-[var(--surface)] py-2">
            {confirmButton("自分を選ぶ", { side: resolution.side })}
            {confirmButton("相手を選ぶ", { side: otherSide(resolution.side) })}
          </div>
        </div>
      );
    } else if (prompt.kind === "declare") {
      body = (
        <div className="mt-3 grid gap-2">
          <p className="text-sm font-black">{prompt.title}</p>
          {prompt.options.map((option, i) => (
            <button
              key={`${option}-${i}`}
              type="button"
              className="rounded-xl border border-[var(--border)] px-3 py-2.5 text-left text-sm font-bold"
              onClick={() => apply((x) => advanceResolution(x, { optionIndex: i }))}
            >
              {option}
            </button>
          ))}
        </div>
      );
    } else if (prompt.kind === "selectCount") {
      body = (
        <div className="mt-3">
          <p className="text-sm font-black">
            {prompt.title}（0〜{prompt.max}枚）
          </p>
          <div className="sticky bottom-0 mt-2 flex flex-wrap justify-end gap-2 bg-[var(--surface)] py-2">
            {Array.from({ length: prompt.max + 1 }, (_, n) => (
              <span key={n}>{confirmButton(`${n}枚`, { count: n })}</span>
            ))}
          </div>
        </div>
      );
    } else if (prompt.kind === "optional") {
      body = (
        <div className="mt-3">
          <p className="text-sm font-bold">{abilityTextLabel(prompt.label)}</p>
          <div className="sticky bottom-0 mt-2 flex flex-wrap justify-end gap-2 bg-[var(--surface)] py-2">
            {confirmButton("行う", { yes: true })}
            <button
              type="button"
              className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-black"
              onClick={() => apply((x) => advanceResolution(x, { yes: false }))}
            >
              行わない
            </button>
          </div>
        </div>
      );
    } else if (prompt.kind === "scoreAsk") {
      body = (
        <div className="mt-3">
          <p className="text-sm font-bold">{prompt.question}</p>
          <p className="mt-1 text-xs text-[var(--dim)]">一人回しなので、相手の状況を想定して選んでください。</p>
          <div className="sticky bottom-0 mt-2 flex flex-wrap justify-end gap-2 bg-[var(--surface)] py-2">
            {confirmButton("はい", { yes: true })}
            <button
              type="button"
              className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-black"
              onClick={() => apply((x) => advanceResolution(x, { yes: false }))}
            >
              いいえ
            </button>
          </div>
        </div>
      );
    } else if (prompt.kind === "manual") {
      body = (
        <div className="mt-3">
          <p className="rounded-lg bg-[var(--surface2)] px-3 py-2 text-sm font-bold text-[var(--bad)]">
            {prompt.reason}。手動補助で処理してください。
          </p>
          <div className="sticky bottom-0 mt-2 flex flex-wrap justify-end gap-2 bg-[var(--surface)] py-2">
            <button
              type="button"
              className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-black"
              onClick={() => {
                setEffectMode(true);
                setAssistSide(resolution.side);
                setShowAssist(true);
                setResolutionHidden(true);
                setNotice(
                  "効果処理ON: 手動補助で処理したら「能力解決に戻る」から完了してください。",
                );
              }}
            >
              効果処理を開く
            </button>
            {confirmButton("手動処理済みとして次へ", { yes: true })}
          </div>
        </div>
      );
    } else if (prompt.kind === "selectCards") {
      const step = prompt.step;
      // Selection order is the tap order (P-009 ordered placement).
      const selectedCards = resolutionSelection
        .map((uid) => prompt.candidates.find((c) => c.uid === uid))
        .filter((c): c is (typeof prompt.candidates)[number] => Boolean(c));
      let invalidReason = "";
      if (step.type === "discard" && step.filter?.sameUnit) {
        const units = new Set(selectedCards.map((c) => c.card.unitName));
        if (selectedCards.length > 0 && (units.size !== 1 || units.has(""))) {
          invalidReason = "同じユニット名のカードを選んでください";
        }
      }
      if (step.type === "discard" && step.filter?.sameGroup) {
        const groups = new Set(selectedCards.map((c) => c.card.groupName));
        if (selectedCards.length > 0 && groups.size !== 1) {
          invalidReason = "同じグループ名のカードを選んでください";
        }
      }
      if (step.type === "recover" && selectedCards.length > 0) {
        const wanted = step.countSameAsDiscarded
          ? resolution.context.discarded.length
          : step.count;
        if (
          !step.upTo &&
          !step.filterGroups &&
          selectedCards.length !== wanted
        ) {
          invalidReason = `${wanted}枚ちょうど選んでください（指定枚数を置けない場合は置けません）`;
        } else if (
          !recoverSelectionValid(
            step,
            selectedCards.map((c) => c.card),
            (card, filter) => matchesRecoverCard(g, resolution, card, filter),
          )
        ) {
          invalidReason = step.filterGroups
            ? "カテゴリごとに別々のカードを選んでください（1枚で複数のカテゴリは兼ねられません）"
            : "名前の異なるカードを選んでください";
        }
      }
      if (
        step.type === "selectWaitingForOppChoice" &&
        selectedCards.length > 0 &&
        distinctNameCount(selectedCards.map((c) => c.card)) !==
          selectedCards.length
      ) {
        invalidReason = "名前の異なるカードを選んでください";
      }
      if (step.type === "successMatchToDeckTop" && selectedCards.length > 0) {
        // P-021: at most one pick per success-live copy of that name.
        const caps = successNameCaps(g, resolution.side, step.ref);
        const counts = new Map<string, number>();
        for (const c of selectedCards) {
          counts.set(c.card.name, (counts.get(c.card.name) ?? 0) + 1);
        }
        const over = [...counts.entries()].find(
          ([name, n]) => n > (caps.get(name) ?? 0),
        );
        if (over) {
          invalidReason = `「${over[0]}」は成功ライブ置き場にある曲数（${caps.get(over[0]) ?? 0}曲）までしか選べません`;
        }
      }
      const bottomOrder =
        step.type === "recover" && step.to === "deckBottom";
      body = (
        <div className="mt-3">
          <p className="text-sm font-black">{prompt.title}</p>
          {prompt.ordered && (
            <p className="mt-1 text-xs text-[var(--dim)]">
              {prompt.orderHint ??
                "タップした順番がそのまま順序になります（1番目が一番上）。選んだカードをもう一度タップすると取り消せます。"}
            </p>
          )}
          {prompt.ordered && selectedCards.length > 0 && (
            <p className="mt-1 break-words text-xs font-bold">
              {bottomOrder ? "下から" : "上から"}：
              {selectedCards.map((c) => c.card.name).join(" → ")}
            </p>
          )}
          {invalidReason && (
            <p className="mt-1 text-xs font-bold text-[var(--bad)]">{invalidReason}</p>
          )}
          <SoloCardPager
            label="選択できるカード"
            items={prompt.candidates.map((candidate) => {
              const order = resolutionSelection.indexOf(candidate.uid);
              return (
                <div key={candidate.uid} className={candidate.selectable ? "" : "opacity-45"}>
                  <SoloCardTile
                    card={candidate.card}
                    selected={order >= 0}
                    badge={
                      order >= 0
                        ? prompt.ordered
                          ? bottomOrder
                            ? order === 0
                              ? "一番下"
                              : `下から${order + 1}番目`
                            : `上から${order + 1}番目`
                          : "選択中"
                        : candidate.selectable
                          ? undefined
                          : "対象外"
                    }
                    label={`${candidate.card.name}を選ぶ`}
                    onClick={
                      candidate.selectable
                        ? () => toggleResolutionUid(candidate.uid, prompt.max)
                        : undefined
                    }
                  />
                </div>
              );
            })}
          />
          <div className="sticky bottom-0 mt-3 flex flex-wrap justify-end gap-2 bg-[var(--surface)] py-2">
            {confirmButton(
              `${resolutionSelection.length}枚で確定`,
              { uids: resolutionSelection },
              resolutionSelection.length < prompt.min ||
                resolutionSelection.length > prompt.max ||
                Boolean(invalidReason),
            )}
            {prompt.min === 0 &&
              confirmButton("選ばない", { uids: [] })}
            {resolutionSelection.length > 0 && (
              <button
                type="button"
                className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-black"
                onClick={() => setResolutionSelection([])}
              >
                選び直す
              </button>
            )}
          </div>
        </div>
      );
    } else if (prompt.kind === "selectMembers") {
      // 盤面のメンバーを直接タップして選ぶ（確定は中央バー）。
      body = null;
    } else if (prompt.kind === "selectHeart") {
      body = (
        <div className="mt-3">
          <p className="text-sm font-black">ハートの色を選んでください</p>
          <div className="sticky bottom-0 mt-2 flex flex-wrap justify-end gap-2 bg-[var(--surface)] py-2">
            {prompt.colors.map((color) => (
              <button
                key={color}
                type="button"
                className="rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-black"
                onClick={() => apply((x) => advanceResolution(x, { color }))}
              >
                {renderCardText(HEART_EMOJI[color] ?? "")} {HEART_COLORS[color]}ハート
              </button>
            ))}
          </div>
        </div>
      );
    } else if (prompt.kind === "selectArea") {
      // 登場・移動先エリアは盤面を直接タップして確定する。
      body = null;
    } else if (prompt.kind === "selectEnter") {
      // 登場させるカード（手札・控え室等）はここで選び、
      // 選んだらモーダルを閉じて登場エリアを盤面で直接タップする。
      body = (
        <div className="mt-3">
          <p className="text-sm font-black">{prompt.title}</p>
          <p className="mt-1 text-xs text-[var(--dim)]">
            カードを選んだあと、盤面で登場エリアをタップします。
          </p>
          <SoloCardPager
            label="登場させるメンバー"
            items={prompt.candidates.map((candidate) => (
              <SoloCardTile
                key={candidate.uid}
                card={candidate.card}
                selected={resolutionSelection.includes(candidate.uid)}
                badge={resolutionSelection.includes(candidate.uid) ? "選択中" : undefined}
                label={`${candidate.card.name}を登場させる`}
                onClick={() => {
                  setResolutionSelection([candidate.uid]);
                  setEnterCardPickOpen(false);
                }}
              />
            ))}
          />
          <div className="sticky bottom-0 mt-3 flex flex-wrap justify-end gap-2 bg-[var(--surface)] py-2">
            {resolutionSelection.length === 1 && (
              <button
                type="button"
                className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-black text-[var(--on-accent)]"
                onClick={() => setEnterCardPickOpen(false)}
              >
                盤面で登場エリアを選ぶ
              </button>
            )}
            {prompt.optional &&
              confirmButton("登場させない", { uids: [] })}
            <button
              type="button"
              className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-sm font-black"
              onClick={() => setEnterCardPickOpen(false)}
            >
              閉じる
            </button>
          </div>
        </div>
      );
    } else if (prompt.kind === "formation") {
      const stage = g.players[resolution.side].stage;
      const permutations = [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
      ];
      body = (
        <div className="mt-3">
          <p className="text-sm font-black">フォーメーションチェンジ後の配置を選んでください</p>
          <div className="mt-2 grid gap-2">
            {permutations.map((permutation) => {
              const label = [0, 1, 2]
                .map((area) => {
                  const member = stage[permutation.indexOf(area)] ?? null;
                  return `${AREA_NAMES[area]}:${member ? member.card.name : "空き"}`;
                })
                .join(" / ");
              return (
                <button
                  key={permutation.join("-")}
                  type="button"
                  className="rounded-xl border border-[var(--border)] px-3 py-2.5 text-left text-sm font-bold"
                  onClick={() =>
                    apply((x) => advanceResolution(x, { permutation }))
                  }
                >
                  {label}
                </button>
              );
            })}
            {prompt.step.type === "formationChange" && prompt.step.optional && (
              <button
                type="button"
                className="rounded-xl border border-[var(--border)] px-3 py-2.5 text-sm font-black"
                onClick={() =>
                  apply((x) => advanceResolution(x, { permutation: [0, 1, 2] }))
                }
              >
                変更しない
              </button>
            )}
          </div>
        </div>
      );
    }
    const boardPrompt = boardPromptOf(g);
    const onBoard =
      boardPrompt &&
      (boardPrompt.kind === "selectMembers" ||
        boardPrompt.kind === "selectArea" ||
        (boardPrompt.kind === "selectEnter" && !enterCardPickOpen));
    if (onBoard) {
      // 盤面をそのまま表示して対象を直接タップする。能力テキストは
      // 中央バーの「効果」から重ねて確認でき、1タップで盤面に戻る。
      if (!resolutionTextOpen) return null;
      return (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label={`${resolution.sourceCard.name}の能力テキスト`}
          onClick={() => setResolutionTextOpen(false)}
        >
          <div
            key={`restext-${resolution.pendingId}`}
            className="max-h-[88dvh] w-full max-w-lg scroll-pt-16 overflow-y-auto overflow-x-clip rounded-t-2xl bg-[var(--surface)] p-4 pb-safe [overscroll-behavior:contain] sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky -top-4 z-10 -mx-4 -mt-4 flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3">
              <p className="min-w-0 truncate font-black">
                {sideLabel(g, resolution.side)}「{resolution.sourceCard.name}」
                {triggerIcons([TRIGGER_LABELS[resolution.trigger]])}能力
              </p>
              <button
                type="button"
                aria-label="能力テキストを閉じて盤面に戻る"
                className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] font-bold"
                onClick={() => setResolutionTextOpen(false)}
              >
                ✕
              </button>
            </div>
            {ability && (
              <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-[var(--surface2)] px-3 pb-3 pt-3.5 text-sm leading-[1.95]">
                {renderCardText(ability.raw)}
              </p>
            )}
            <button
              type="button"
              className="sticky bottom-0 mt-3 w-full rounded-xl bg-[var(--accent)] py-2.5 font-black text-[var(--on-accent)]"
              onClick={() => setResolutionTextOpen(false)}
            >
              盤面に戻る
            </button>
          </div>
        </div>
      );
    }
    if (boardPrompt?.kind === "formation") {
      // 配置選択は盤面を見ながら行えるよう下部パネルに留める。
      return (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center"
          role="dialog"
          aria-label={`${resolution.sourceCard.name}のフォーメーションチェンジ`}
        >
          <div
            key={`resform-${resolution.pendingId}-${resolution.stepIndex}`}
            className="pointer-events-auto max-h-[54dvh] w-full max-w-lg overflow-y-auto overflow-x-clip rounded-t-2xl bg-[var(--surface)] p-4 pb-safe shadow-2xl ring-1 ring-[var(--border)] [overscroll-behavior:contain]"
          >
            <p className="font-black">
              {sideLabel(g, resolution.side)}「{resolution.sourceCard.name}」
              {triggerIcons([TRIGGER_LABELS[resolution.trigger]])}能力
            </p>
            {ability && (
              <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-[var(--surface2)] px-3 pb-3 pt-3.5 text-sm leading-[1.95]">
                {renderCardText(ability.raw)}
              </p>
            )}
            {body}
          </div>
        </div>
      );
    }
    return (
      <div
        className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center"
        role="dialog"
        aria-modal="true"
        aria-label={`${resolution.sourceCard.name}の能力解決`}
        onClick={
          prompt?.kind === "selectEnter"
            ? () => setEnterCardPickOpen(false)
            : undefined
        }
      >
        <div
          key={`res-${resolution.pendingId}-${resolution.stepIndex}`}
          className="max-h-[88dvh] w-full max-w-lg scroll-pt-16 overflow-y-auto overflow-x-clip rounded-t-2xl bg-[var(--surface)] p-4 pb-safe [overscroll-behavior:contain] sm:rounded-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="sticky -top-4 z-10 -mx-4 -mt-4 flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3">
            <p className="min-w-0 font-black">
              {sideLabel(g, resolution.side)}「{resolution.sourceCard.name}」
              {triggerIcons([TRIGGER_LABELS[resolution.trigger]])}能力
              {ability && !ability.supported && (
                <span
                  className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-black ${
                    ability.supported
                      ? "bg-[var(--good)] text-white"
                      : ability.partial
                        ? "bg-[var(--gold)] text-black"
                        : "bg-[var(--bad)] text-white"
                  }`}
                >
                  {ability.supported ? "自動処理" : ability.partial ? "一部自動" : "手動補助"}
                </span>
              )}
            </p>
            {prompt?.kind !== "selectEnter" && (
              <div className="flex shrink-0 items-center gap-1.5">
                {canCancelActivation(g) && (
                  <button
                    type="button"
                    aria-label="起動をやめる（コストも使用回数も元に戻ります）"
                    className="min-h-0 rounded-full border border-[var(--bad)] bg-[var(--surface)] px-3 py-1.5 text-xs font-black text-[var(--bad)]"
                    onClick={cancelActivation}
                  >
                    やめる
                  </button>
                )}
                {enterCancelIndex(g) !== null && (
                  <button
                    type="button"
                    aria-label="登場を取り消す（メンバーを手札に戻し、支払ったエネルギーも元に戻ります）"
                    className="min-h-0 rounded-full border border-[var(--bad)] bg-[var(--surface)] px-3 py-1.5 text-xs font-black text-[var(--bad)]"
                    onClick={cancelEnter}
                  >
                    登場を取り消す
                  </button>
                )}
                <button
                  type="button"
                  aria-label="盤面を確認する（あとでこの能力の処理に戻れます）"
                  className="min-h-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-black"
                  onClick={() => setResolutionHidden(true)}
                >
                  盤面
                </button>
                <button
                  type="button"
                  aria-label="控え室を確認する（閉じるとこの能力の処理に戻ります）"
                  className="min-h-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-black"
                  onClick={() => setListZone({ side: resolution.side, zone: "waiting" })}
                >
                  控え室
                </button>
              </div>
            )}
            {prompt?.kind === "selectEnter" && (
              <button
                type="button"
                aria-label="カード選択を閉じて盤面に戻る"
                className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] font-bold"
                onClick={() => setEnterCardPickOpen(false)}
              >
                ✕
              </button>
            )}
          </div>
          {ability && (
            <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-[var(--surface2)] px-3 pb-3 pt-3.5 text-sm leading-[1.95]">
              {renderCardText(ability.raw)}
            </p>
          )}
          {body}
        </div>
      </div>
    );
  };

  // メインフェイズの操作（指示文＋任意コスト切替＋やめる＋メイン終了）は
  // 中央バーではなく、手番プレイヤーの手札のすぐ上に置く（ユーザーの
  // 指示で「メイン終了」を手札近くへ移動）。盤面全体の枠は変えず、
  // 手札行の上に36pxの行を確保し、ステージ側がその分だけ縮む。
  /** 今できる操作のひとこと（スマホは手札の見出しの横、PCは操作ボタンの横）。 */
  const phaseHint = (g: SoloGame): string => {
    if (g.editor || g.activeResolution || pendingList(g).length > 0) return "";
    if (g.phase === "liveSet") return "ライブ枠へドラッグ（ダブルタップでも可）";
    if (g.phase !== "normal") return "";
    const playing =
      playSelection?.side === g.actor
        ? g.players[g.actor].hand.find((c) => c.uid === playSelection.uid)
        : undefined;
    if (playing?.card.kind === "ライブ") return "ライブカードはライブセットフェイズで置けます";
    return playing
            ? (() => {
                const waitEffect = constantEffectsOf(playing.card).find(
                  (e) =>
                    e.kind === "optionalPlayCost" &&
                    e.mode === "waitDistinctRef",
                );
                if (
                  waitEffect?.kind === "optionalPlayCost" &&
                  playSelection?.optionalCost
                ) {
                  const need = waitEffect.count ?? 2;
                  const marked = playSelection.optionalWaitUids?.length ?? 0;
                  return marked < need
                    ? `ウェイトにする『${waitEffect.ref ?? ""}』メンバーをタッチ（${marked}/${need}人）`
                    : "登場エリアにタッチ（選んだ2人をウェイトにします）";
                }
                return playSelection?.batonArea2 !== undefined
                  ? "登場エリアにタッチ"
                  : playSelection?.batonArea !== undefined
                    ? "2人目のバトン元にタッチ（同じメンバーで1人バトン）"
                    : `「${playing.card.name}」の登場エリアにタッチ`;
              })()
            : g.turn === 1 && g.players[0].stage.every((m) => !m) ? "カードを枠へドラッグ（タップでも可）" : "";
  };

  const renderMainActions = (g: SoloGame) => {
    const playing =
      playSelection?.side === g.actor
        ? g.players[g.actor].hand.find((c) => c.uid === playSelection.uid)
        : undefined;
    return (
      <>
        {wideScreen && phaseHint(g) && (
          <p className="min-w-0 flex-1 truncate text-xs leading-snug text-[var(--dim)]">{phaseHint(g)}</p>
        )}
        {playing &&
          constantEffectsOf(playing.card).some((e) => e.kind === "optionalPlayCost") && (
            <button
              type="button"
              aria-pressed={Boolean(playSelection?.optionalCost)}
              className={subButtonClass}
              onClick={() =>
                setPlaySelection((prev) =>
                  prev
                    ? {
                        ...prev,
                        optionalCost: !prev.optionalCost,
                        optionalWaitUids: undefined,
                      }
                    : prev,
                )
              }
            >
              任意コスト{playSelection?.optionalCost ? "ON" : "OFF"}
            </button>
          )}
        {playing && (
          <button
            type="button"
            className={subButtonClass}
            onClick={() => setPlaySelection(null)}
          >
            やめる
          </button>
        )}
        <button type="button" className={`${primaryButtonClass} penlight`} onClick={() => apply((x) => endNormalPhase(x))}>
          メイン終了
        </button>
      </>
    );
  };

  const renderPhaseActions = (g: SoloGame) => {
    if (g.activeResolution) {
      // 盤面選択の確定ボタンは盤面を隠さない中央バーに置く。
      const boardPrompt = boardPromptOf(g);
      if (!boardPrompt) return null;
      if (boardPrompt.kind === "selectMembers") {
        const distinctInvalid = selectMembersDistinctInvalid(boardPrompt);
        return (
          <>
            {boardPrompt.min === 0 && (
              <button
                type="button"
                className={subButtonClass}
                onClick={() => apply((x) => advanceResolution(x, { uids: [] }))}
              >
                選ばない
              </button>
            )}
            <button
              type="button"
              className={primaryButtonClass}
              disabled={
                resolutionSelection.length < boardPrompt.min ||
                resolutionSelection.length > boardPrompt.max ||
                distinctInvalid
              }
              onClick={() =>
                apply((x) =>
                  advanceResolution(x, { uids: resolutionSelection }),
                )
              }
            >
              {distinctInvalid
                ? "名前の異なるメンバーを"
                : `${resolutionSelection.length}人で確定`}
            </button>
          </>
        );
      }
      if (boardPrompt.kind === "selectArea") {
        const optionalPosition =
          boardPrompt.step.type === "positionChangeSelf" &&
          boardPrompt.step.optional;
        if (!optionalPosition) return null;
        return (
          <button
            type="button"
            className={subButtonClass}
            onClick={() => apply((x) => advanceResolution(x, { yes: false }))}
          >
            行わない
          </button>
        );
      }
      if (boardPrompt.kind === "selectEnter") {
        return (
          <>
            {boardPrompt.optional && (
              <button
                type="button"
                className={subButtonClass}
                onClick={() => apply((x) => advanceResolution(x, { uids: [] }))}
              >
                登場させない
              </button>
            )}
            <button
              type="button"
              className={primaryButtonClass}
              onClick={() => setEnterCardPickOpen(true)}
            >
              {resolutionSelection.length === 0
                ? "カードを選ぶ"
                : "カードを選び直す"}
            </button>
          </>
        );
      }
      return null;
    }
    if (pendingList(g).length > 0) {
      return null;
    }
    if (g.phase === "mulligan") {
      return (
        <>
          <button
            type="button"
            className={primaryButtonClass}
            onClick={() => apply((x) => confirmMulligan(x, x.actor, [...selected]))}
          >
            {selected.size > 0
              ? `${selected.size}枚戻して確定`
              : "キープ"}
          </button>
        </>
      );
    }
    if (g.phase === "normal") {
      return renderMainActions(g);
    }
    if (g.phase === "liveSet") {
      const setCount = g.players[g.actor].liveZone.length;
      return (
        <>
          {wideScreen && (
            <p className="min-w-0 flex-1 truncate text-xs leading-snug text-[var(--dim)]">{phaseHint(g)}</p>
          )}
          <button
            type="button"
            className={primaryButtonClass}
            onClick={() => apply((x) => finishLiveSet(x, x.actor))}
          >
            {setCount}枚で確定{setCount > 0 ? `（+${setCount}ドロー）` : ""}
          </button>
        </>
      );
    }
    if (g.phase === "performance") {
      const p = g.players[g.actor];
      void p;
      if (g.perfStep === "reveal") {
        return (
          <button type="button" className={primaryButtonClass} onClick={() => apply((x) => revealLives(x, x.actor))}>
            ライブ公開
          </button>
        );
      }
      if (g.perfStep === "liveStart") {
        return (
          <>
            <button
              type="button"
              className={primaryButtonClass}
              onClick={() =>
                apply((x) => {
                  const { drawIcons } = doCheer(x, x.actor);
                  if (drawIcons > 0) drawCards(x, x.actor, drawIcons, "ドローアイコン");
                  const stepAfter: string = x.perfStep;
                  if (stepAfter === "cheer") {
                    fireAutoEvent(x, { type: "cheer", side: x.actor });
                  }
                })
              }
            >
              {p.liveZone.length === 0
                ? "パフォーマンス終了"
                : `エール（${bladeTotalOf(g, g.actor)}枚公開）`}
            </button>
          </>
        );
      }
      if (g.perfStep === "cheer") {
        const check = checkLives(g, g.actor);
        return (
          <>
            <p className="min-w-0 flex-1 truncate text-xs leading-snug">
              <strong className={check.success ? "text-[var(--good)]" : "text-[var(--bad)]"}>
                {check.success ? `成功見込み・スコア${liveScoreOf(g, g.actor)}` : "このままでは失敗"}
              </strong>
            </p>
            <button type="button" className={primaryButtonClass} onClick={() => apply((x) => judgePerformance(x, x.actor))}>
              ライブ判定
            </button>
          </>
        );
      }
      return (
        <button type="button" className={primaryButtonClass} onClick={() => apply((x) => endPerformance(x))}>
          {g.actor === g.first && !hasNoTurn(g, otherSide(g.actor)) ? "後攻へ" : "勝敗判定へ"}
        </button>
      );
    }
    if (g.phase === "judgment") {
      const j = g.judgment;
      if (!j) return null;
      const pendingSide = j.pending[0];
      if (pendingSide === undefined) {
        return (
          <button type="button" className={primaryButtonClass} onClick={() => apply((x) => finishTurn(x))}>
            ターン終了
          </button>
        );
      }
      return (
        <>
          <p className="min-w-0 flex-1 truncate text-xs font-bold leading-snug">
            {sideLabel(g, pendingSide)}：成功ライブをセットエリアでタップ
          </p>
          <button
            type="button"
            className={subButtonClass}
            onClick={() => setPlaceConfirm({ kind: "skip" })}
          >
            置かない
          </button>
          <button
            type="button"
            className={primaryButtonClass}
            onClick={() => setSuccessPickOpen(true)}
          >
            成功ライブを選ぶ
          </button>
        </>
      );
    }
    return (
      <>
        <button
          type="button"
          className={primaryButtonClass}
          disabled={starting}
          onClick={() => void startGame(g.config.myDeckId)}
        >
          もう一度同じデッキで対戦
        </button>
        <button
          type="button"
          className={subButtonClass}
          onClick={() => {
            setGame(null);
            gameRef.current = null;
            clearHistory();
          }}
        >
          デッキ選択に戻る
        </button>
      </>
    );
  };

  // One-screen board: both players' stage / live / cheer / energy / hand
  // stay visible at 100% without scrolling. Rows share the height the
  // OneScreen fill leaves, and card tiles fill their slots.
  const renderPlayer = (g: SoloGame, side: Side) => {
    const p = g.players[side];
    const isActor = g.actor === side && g.phase !== "finished";
    // 1人回しでは手札を隠す相手はいない。
    const hideHand = false;
    const selecting = isActor && g.phase === "mulligan";
    const judgmentPick =
      g.phase === "judgment" && g.judgment?.pending[0] === side;
    const check =
      g.phase === "performance" && isActor && g.perfStep === "cheer"
        ? checkLives(g, side)
        : null;
    const liveSetting = isActor && g.phase === "liveSet";
    // 効果アイコン: 起動できる【起動】能力（▶）と待機中の誘発能力（✨）を
    // カードの横に出し、タップでそのまま解決へ進める。
    const effectIcon = (
      uid: number,
      card: Card,
      zone: "stage" | "hand" | "waiting" | "liveZone" | "cheer" | "success",
    ) => {
      const pendingItem = pendingList(g).find(
        (item) => item.side === side && item.sourceUid === uid,
      );
      if (pendingItem && !g.activeResolution) {
        const ability = parsedAbilities(card)[pendingItem.abilityIndex];
        const auto = ability?.supported || ability?.partial;
        return (
          <button
            type="button"
            aria-label={`${card.name}の【${TRIGGER_LABELS[pendingItem.trigger]}】効果を解決する`}
            title={`【${TRIGGER_LABELS[pendingItem.trigger]}】効果を解決`}
            className="absolute right-0 top-1 z-30 flex h-6 w-6 min-h-0 items-center justify-center rounded-full bg-[var(--accent)] text-xs font-black text-[var(--on-accent)] shadow ring-2 ring-white/70"
            onClick={(e) => {
              e.stopPropagation();
              if (auto) {
                beginAbility(abilityLabelOf(pendingItem), () =>
                  apply((x) => startResolution(x, pendingItem)),
                );
              } else {
                setEffectMode(true);
                setAssistSide(side);
                setShowAssist(true);
                setNotice(
                  "効果処理ON：終わったら「完了」を押してください。",
                );
              }
            }}
          >
            ✨
          </button>
        );
      }
      if (zone !== "stage" && zone !== "hand" && zone !== "waiting") return null;
      if (g.phase !== "normal" || g.actor !== side) return null;
      const legal = parsedAbilities(card).filter(
        (ability) =>
          ability.triggers.includes("activated") &&
          activatedAbilityState(g, side, uid, card, zone, ability).legal,
      );
      const first = legal[0];
      if (!first) return null;
      // 起動できるときは、カードの下側に「起動」ボタンを出す。
      const stageMember = zone === "stage" ? p.stage.find((m) => m?.uid === uid) : null;
      const top =
        zone === "stage"
          ? stageMember?.wait
            ? "calc((100cqh - min(70cqw, 98cqh)) / 2 + 4px)"
            : "calc((100cqh - min(98cqw, 137.2cqh)) / 2 + 4px)"
          : "4px";
      return (
        <button
          type="button"
          aria-label={`${card.name}の起動能力を使う`}
          title="起動能力を使う"
          className="absolute left-1/2 z-30 min-h-0 -translate-x-1/2 bg-transparent p-0 drop-shadow-[0_2px_3px_rgba(0,0,0,0.5)]"
          style={{ top }}
          onClick={(e) => {
            e.stopPropagation();
            if (legal.length === 1) {
              beginAbility(`「${card.name}」【起動】`, () => {
                const base = historyRef.current.length;
                if (
                  apply((x) =>
                    startActivatedAbility(x, side, uid, card, zone, first.index),
                  )
                ) {
                  activatedBaseRef.current = base;
                }
              });
            } else {
              setSheet({ side, zone, uid });
            }
          }}
        >
          <img
            src="./icons/trigger-kidou.png"
            alt="起動"
            draggable={false}
            className="block h-9 w-auto"
          />
        </button>
      );
    };
    // ライブセット: 同じカードを続けて2回タップしたらセット／戻す。
    const doubleTapLive = (key: string, action: () => void): boolean => {
      const now = Date.now();
      if (liveTap === key && now - liveTapAtRef.current < 600) {
        setLiveTap(null);
        action();
        return true;
      }
      setLiveTap(key);
      liveTapAtRef.current = now;
      return false;
    };

    // メンバー登場: 手札で選んだメンバーを、登場エリア（空き）または
    // バトン元のメンバー（在場中）にタッチしてそのまま登場させる。
    // 確認シートは出さない。
    const currentSelection = playSelection;
    const selectedEntry =
      playSelection?.side === side
        ? p.hand.find((c) => c.uid === playSelection.uid)
        : undefined;
    // 手札をつまんでいる間は、タップで選んだときと同じように置ける枠を示す。
    const playingEntry =
      dragging?.zone === "hand"
        ? p.hand.find((c) => c.uid === dragging.uid)
        : selectedEntry;
    const canPlayHere =
      isActor &&
      g.phase === "normal" &&
      !hasPendingAbilities(g) &&
      playingEntry?.card.kind === "メンバー";
    const playToArea = (
      area: number,
      playingEntry = selectedEntry,
      playSelection = currentSelection,
    ) => {
      if (!playingEntry || !playSelection) return;
      const existing = p.stage[area] ?? null;
      // P-022 （南 ことり): with the optional cost ON, taps on eligible
      // stage members first mark/unmark them as the members to wait;
      // a tap on the destination area (empty, or any area once the
      // marks are complete) plays the card with those marks. A marked
      // member may be the baton source of this very play (Q320).
      const waitCostEffect = constantEffectsOf(playingEntry.card).find(
        (e) => e.kind === "optionalPlayCost" && e.mode === "waitDistinctRef",
      );
      if (waitCostEffect?.kind === "optionalPlayCost" && playSelection.optionalCost) {
        const need = waitCostEffect.count ?? 2;
        const marked = playSelection.optionalWaitUids ?? [];
        if (existing && !marked.includes(existing.uid)) {
          const eligible =
            !existing.wait &&
            refMatches(existing.card, waitCostEffect.ref ?? "");
          if (eligible && marked.length < need) {
            setPlaySelection({
              ...playSelection,
              optionalWaitUids: [...marked, existing.uid],
            });
            setNotice(
              `「${existing.card.name}」をウェイトにする対象に選んだ（${marked.length + 1}/${need}人）`,
            );
            return;
          }
        }
        if (existing && marked.includes(existing.uid) && marked.length < need) {
          setPlaySelection({
            ...playSelection,
            optionalWaitUids: marked.filter((u) => u !== existing.uid),
          });
          setNotice(`「${existing.card.name}」の選択を外した`);
          return;
        }
      }
      const doubleBaton = hasConstantKind(playingEntry.card, "doubleBaton");
      const eligibleOthers = [0, 1, 2].filter((a) => {
        const m = p.stage[a];
        return m && m.enteredTurn !== g.turn;
      });
      if (doubleBaton && existing && eligibleOthers.length >= 2) {
        if (playSelection.batonArea === undefined) {
          setPlaySelection({ ...playSelection, batonArea: area });
          setNotice("2人目のバトン元にタッチしてください（同じメンバーで1人バトン）。");
          return;
        }
        if (playSelection.batonArea2 === undefined) {
          if (area === playSelection.batonArea) {
            if (
              apply((x) =>
                playMember(x, side, playingEntry.uid, area, true, {
                  optionalCost: playSelection.optionalCost,
                  optionalWaitUids: playSelection.optionalWaitUids,
                }),
              )
            ) {
              setPlaySelection(null);
            }
            return;
          }
          setPlaySelection({ ...playSelection, batonArea2: area });
          setNotice("登場エリア（空く2エリアのどちらか）にタッチしてください。");
          return;
        }
        if (area !== playSelection.batonArea && area !== playSelection.batonArea2) {
          setNotice("登場エリアは空く2エリアのどちらかです。");
          return;
        }
        const otherArea =
          area === playSelection.batonArea
            ? playSelection.batonArea2
            : playSelection.batonArea;
        if (
          apply((x) =>
            playMember(x, side, playingEntry.uid, area, true, {
              batonArea2: otherArea,
              optionalCost: playSelection.optionalCost,
                  optionalWaitUids: playSelection.optionalWaitUids,
            }),
          )
        ) {
          setPlaySelection(null);
        }
        return;
      }
      if (
        apply((x) =>
          playMember(x, side, playingEntry.uid, area, !!existing, {
            optionalCost: playSelection.optionalCost,
                  optionalWaitUids: playSelection.optionalWaitUids,
          }),
        )
      ) {
        setPlaySelection(null);
      }
    };
    playDropRef.current = (uid, area) => {
      const entry = p.hand.find((c) => c.uid === uid);
      if (!entry) return;
      // 任意コストなどを先に選んでいたら、その内容を引き継ぐ。
      const selection =
        playSelection?.side === side && playSelection.uid === uid
          ? playSelection
          : { side, uid };
      if (selection !== playSelection) setPlaySelection(null);
      playToArea(area, entry, selection);
    };
    const playTargetInfo = (area: number) => {
      if (!canPlayHere || !playingEntry) return null;
      const existing = p.stage[area] ?? null;
      const cost = playCostOf(g, side, playingEntry.uid, playingEntry.card);
      const reduction = existing ? memberCostOf(g, side, existing, area) : 0;
      const payment = existing ? Math.max(0, cost - reduction) : cost;
      const blocked = existing !== null && existing.enteredTurn === g.turn;
      const cannotBaton =
        existing !== null &&
        constantEffectsOf(existing.card).some(
          (e) =>
            e.kind === "cannotBaton" &&
            (!e.ref || refMatches(playingEntry.card, e.ref)),
        );
      const cannotPlay = constantEffectsOf(playingEntry.card).some(
        (e) =>
          e.kind === "cannotPlayUnlessRef" &&
          !stageMembersOf(p).some((m) => refMatches(m.card, e.ref)),
      );
      const affordable = activeEnergyOf(p) >= payment;
      const legal = !blocked && !cannotBaton && !cannotPlay && affordable;
      const label = blocked
        ? "指定不可"
        : cannotPlay
          ? "登場不可"
          : cannotBaton
            ? "バトン不可"
            : !affordable
              ? `不足・支払い${payment}`
              : existing
                ? cost > 0
                  ? `バトン・支払い${payment}`
                  : "交代・支払い0"
                : `登場・支払い${payment}`;
      return { existing, payment, legal, label };
    };

    // 相手の手札の裏面は出さない（枚数はサマリーで分かる）。
    // 相手の手札は裏向きに表示する。
    // 手札は何枚でも1画面に全部収める。枠に入りきらないときは、
    // カードを少しずつ重ねる（カードの大きさは変えない）。
    const handRow = hideHand ? null : (
      <div
        className={`flex h-full min-h-0 [container-type:inline-size] ${
          wideScreen
            ? "overflow-hidden [--hw:min(calc((150cqw-42px)/8),9rem)] lg:[--hw:min(calc((100cqw-42px)/7),11rem)]"
            : "overflow-hidden [--hw:min(104px,calc(100cqw/3.6))]"
        }`}
        data-drop="hand"
        aria-label={`${SIDE_NAMES[side]}の手札${p.hand.length}枚`}
      >
        {p.hand.map((c, handIndex) => {
          const isPlaying =
            playSelection?.side === side && playSelection.uid === c.uid;
          const canSelectPlay =
            isActor && g.phase === "normal" && c.card.kind !== "エネルギー";
          return (
            <div
              key={c.uid}
              data-hand-uid={c.uid}
              {...dragProps("hand", c.uid)}
              style={{
                width: "var(--hw)",
                marginLeft:
                  // 枚数が多いときは左のカードに重ねて、全部を画面の幅に収める。
                  handIndex === 0
                    ? 0
                    : `min(${wideScreen ? 10 : 6}px, calc((100cqw - ${p.hand.length} * var(--hw)) / ${p.hand.length - 1}))`,
              }}
              className={`relative h-full shrink-0 [container-type:size] hover:z-20 ${
                isPlaying || (selecting && selected.has(c.uid)) ? "z-20" : ""
              }`}
            >
              {/* 左上にコストを黒い小さな四角で表示（ライブは L）。スマホでは出さない。 */}
              {wideScreen && <span
                aria-hidden="true"
                className="font-orb pointer-events-none absolute z-10 flex h-5 min-w-5 items-center justify-center bg-[var(--ink)] px-1 text-[11px] leading-none text-white"
                style={{
                  left: "calc(50% - min(50cqw, 35.714cqh) + 4px)",
                  top: "calc((100% - min(140cqw, 100cqh)) / 2 + 4px)",
                }}
              >
                {c.card.kind === "ライブ" ? "L" : c.card.kind === "エネルギー" ? "E" : (c.card.cost ?? "")}
              </span>}
              <SoloCardTile
                fill
                onLongPress={() => onOpenCard(c.card.id)}
                card={c.card}
                selected={
                  (selecting && selected.has(c.uid)) ||
                  (liveSetting && liveTap === `hand-${c.uid}`) ||
                  isPlaying
                }
                badge={
                  selecting && selected.has(c.uid)
                    ? "選択中"
                    : liveSetting && liveTap === `hand-${c.uid}`
                      ? "もう一度"
                      : isPlaying
                        ? c.card.kind === "ライブ" ? "選択中" : "登場先"
                        : undefined
                }
                label={`手札の${c.card.name}${
                  selecting
                    ? "を選択"
                    : liveSetting
                      ? "をダブルタップでセット"
                      : canSelectPlay
                        ? isPlaying
                          ? "の選択を解除"
                          : c.card.kind === "ライブ"
                            ? "を選ぶ"
                            : "を選んで登場エリアにタッチ"
                        : "の操作"
                }`}
                onClick={() => {
                  if (selecting) {
                    toggleSelected(c.uid, p.hand.length);
                  } else if (liveSetting) {
                    doubleTapLive(`hand-${c.uid}`, () =>
                      apply((x) => setLiveCard(x, side, c.uid)),
                    );
                  } else if (canSelectPlay) {
                    if (hasPendingAbilities(g)) {
                      setNotice("待機中の能力を先に解決してください。");
                    } else {
                      setPlaySelection(
                        isPlaying ? null : { side, uid: c.uid },
                      );
                      setNotice("");
                    }
                  } else {
                    setSheet({ side, zone: "hand", uid: c.uid });
                  }
                }}
              />
              {effectIcon(c.uid, c.card, "hand")}
              {(selecting || isPlaying || (liveSetting && liveTap === `hand-${c.uid}`)) && (
                <button
                  type="button"
                  aria-label={`手札の${c.card.name}の詳細を見る`}
                  className="absolute z-30 min-h-0 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-black leading-none text-white shadow"
                  style={{
                    // カード枠（スロット中央の5:7）の左下角に合わせる。
                    left: "calc(50% - min(50cqw, 35.714cqh) + 4px)",
                    bottom: "calc((100% - min(140cqw, 100cqh)) / 2 + 4px)",
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenCard(c.card.id);
                  }}
                >
                  詳細
                </button>
              )}
            </div>
          );
        })}
      </div>
    );

    // 能力解決で盤面の対象を選ぶときは、対象をハイライトして
    // そのままタップで選択・確定できるようにする（別画面にしない）。
    const boardPrompt = boardPromptOf(g);
    type BoardAreaInfo = {
      highlight: boolean;
      selected: boolean;
      dim: boolean;
      badge?: string;
      label?: string;
      onTap?: () => void;
    };
    const boardAreaInfo = (area: number): BoardAreaInfo | null => {
      if (!boardPrompt || !g.activeResolution) return null;
      const m = p.stage[area] ?? null;
      const notTarget: BoardAreaInfo = {
        highlight: false,
        selected: false,
        dim: true,
        label: m ? `${m.card.name}（対象外）` : undefined,
        onTap: () => setNotice("ハイライトされた対象にタッチしてください。"),
      };
      if (boardPrompt.kind === "selectMembers") {
        const candidate = boardPrompt.candidates.find(
          (c) => c.side === side && c.area === area,
        );
        if (!candidate) return notTarget;
        const selected = resolutionSelection.includes(candidate.uid);
        return {
          highlight: true,
          selected,
          dim: false,
          badge: selected ? "選択中" : "対象",
          label: `${AREA_NAMES[area]}の${candidate.card.name}を${selected ? "選択解除" : "選ぶ"}`,
          onTap: () => toggleResolutionUid(candidate.uid, boardPrompt.max),
        };
      }
      if (boardPrompt.kind === "selectArea") {
        if (side !== g.activeResolution.side || !boardPrompt.areas.includes(area))
          return notTarget;
        return {
          highlight: true,
          selected: false,
          dim: false,
          badge: m ? "入替" : "ここ",
          label: `${AREA_NAMES[area]}を選ぶ${m ? `（${m.card.name}と入替）` : "（空き）"}`,
          onTap: () => apply((x) => advanceResolution(x, { area })),
        };
      }
      if (boardPrompt.kind === "selectEnter") {
        if (enterCardPickOpen) return null;
        if (side !== boardPrompt.side || !boardPrompt.areas.includes(area))
          return notTarget;
        const chosen = boardPrompt.candidates.find(
          (c) => c.uid === resolutionSelection[0],
        );
        return {
          highlight: true,
          selected: false,
          dim: false,
          badge: m ? "控え室へ" : "登場",
          label: chosen
            ? `${AREA_NAMES[area]}に「${chosen.card.name}」を登場させる${m ? `（${m.card.name}は控え室へ）` : ""}`
            : `${AREA_NAMES[area]}（先に登場させるカードを選んでください）`,
          onTap: () => {
            if (!chosen) {
              setEnterCardPickOpen(true);
              return;
            }
            apply((x) =>
              advanceResolution(x, { uids: [chosen.uid], area }),
            );
          },
        };
      }
      // formation: 配置は下部パネルで選ぶ。対象ステージだけ強調する。
      if (side !== g.activeResolution.side) return notTarget;
      return {
        highlight: Boolean(m),
        selected: false,
        dim: false,
        badge: m ? "配置" : undefined,
        label: m ? `${AREA_NAMES[area]}の${m.card.name}` : undefined,
        onTap: () =>
          setNotice("下のパネルでフォーメーションを選んでください。"),
      };
    };

    // ステージは右側に寄せる（成功ライブ置き場は左）。
    // 文字はカードに重ねない。空き枠の中だけに位置ラベルを出す。
    const stageRow = (
      <div
        className="grid h-full min-h-0 min-w-0 flex-1 grid-cols-3 gap-1 lg:gap-3"
        aria-label={`${SIDE_NAMES[side]}のステージ`}
      >
        {p.stage.map((m, area) => {
          const target = playTargetInfo(area);
          const boardInfo = boardAreaInfo(area);
          // P-022: members marked to wait for Kotori's play cost.
          const waitMarked = Boolean(
            m && playSelection?.optionalWaitUids?.includes(m.uid),
          );
          return (
            <div key={area} data-drop={`stage-${area}`} className="flex min-h-0 min-w-0 flex-col">
            <div
              className={`relative min-h-0 min-w-0 flex-1 pb-6 [container-type:size] ${
                target && !target.legal ? "opacity-60" : ""
              } ${boardInfo?.dim ? "opacity-45" : ""} ${
                m && (boardInfo?.highlight || waitMarked)
                  ? "ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--bg)] slot-glow"
                  : m && target?.legal
                    ? "slot-glow"
                    : ""
              }`}
            >
              {m ? (
                <>
                  {enterFx.has(m.uid) && (
                    <span
                      aria-hidden="true"
                      className="enter-label pointer-events-none absolute left-1/2 top-[16%] z-30 drop-shadow-[0_2px_3px_rgba(0,0,0,0.5)]"
                    >
                      <img
                        src="./icons/trigger-toujou.png"
                        alt=""
                        draggable={false}
                        className="block h-8 w-auto"
                      />
                    </span>
                  )}
                  <span
                    {...dragProps("stage", m.uid)}
                    className={`absolute inset-0 ${enterFx.has(m.uid) ? "enter-bounce" : ""}`}
                  >
                  <SoloCardTile
                    fitTurn
                    onLongPress={() => onOpenCard(m.card.id)}
                    rotated={m.wait}
                    card={m.card}
                    selected={Boolean(boardInfo?.selected)}
                    badge={boardInfo?.badge}
                    label={
                      boardInfo?.label ??
                      (target && playingEntry
                        ? `${waitMarked ? "ウェイトにする対象に選択中。" : ""}${m.card.name}にタッチして「${playingEntry.card.name}」とバトンタッチ（${target.label}）${underSummaryOf(m) ? `・${underSummaryOf(m)}` : ""}`
                        : `${AREA_NAMES[area]}の${m.card.name}${m.wait ? "（ウェイト・横向き）" : ""}${underSummaryOf(m) ? `・${underSummaryOf(m)}` : ""}の操作`)
                    }
                    onClick={() => {
                      if (boardInfo?.onTap) boardInfo.onTap();
                      else if (target) playToArea(area);
                      else setSheet({ side, zone: "stage", uid: m.uid });
                    }}
                  />
                  </span>
                  {!boardPrompt && effectIcon(m.uid, m.card, "stage")}
                  {(() => {
                    // 効果で変わったハート・ブレード・コストをカード上に表示する。
                    const d = statDeltaOf(g, side, m, area);
                    const chips: Array<{ key: string; text: string; node?: ReactNode; tone: "up" | "down" }> = [];
                    const icons = (emoji: string, n: number) =>
                      n > 4 ? `${emoji}×${n}` : emoji.repeat(n);
                    // 盤面のチップは絵文字ではなく画像アイコンで並べる。
                    const iconNode = (kind: string, n: number, neg: boolean): ReactNode => {
                      const one = (k: number) =>
                        kind === "blade" ? (
                          <img key={k} src="./icons/blade.png" alt="" draggable={false} className="inline-block h-[1.1em] w-[1.1em] align-[-0.2em]" />
                        ) : kind === "all" ? (
                          <img key={k} src="./icons/heart-all.png" alt="" draggable={false} className="inline-block h-[1.1em] w-[1.1em] align-[-0.2em]" />
                        ) : (
                          <HeartIcon key={k} index={Number(kind)} className="inline-block h-[1.1em] w-[1.1em] align-[-0.2em]" />
                        );
                      return (
                        <>
                          {neg ? "−" : ""}
                          {n > 4 ? <>{one(0)}×{n}</> : Array.from({ length: n }, (_, k) => one(k))}
                        </>
                      );
                    };
                    d.hearts.forEach((n, i) => {
                      if (n !== 0) {
                        chips.push({
                          key: `h${i}`,
                          text: `${n < 0 ? "−" : ""}${icons(HEART_EMOJI[i] ?? "❤️", Math.abs(n))}`,
                          node: iconNode(String(i), Math.abs(n), n < 0),
                          tone: n > 0 ? "up" : "down",
                        });
                      }
                    });
                    if (d.all !== 0) {
                      chips.push({
                        key: "all",
                        text: `${d.all < 0 ? "−" : ""}${icons("🌈", Math.abs(d.all))}`,
                        node: iconNode("all", Math.abs(d.all), d.all < 0),
                        tone: d.all > 0 ? "up" : "down",
                      });
                    }
                    if (d.blade !== 0) {
                      chips.push({
                        key: "blade",
                        text: `${d.blade < 0 ? "−" : ""}${icons("🗡️", Math.abs(d.blade))}`,
                        node: iconNode("blade", Math.abs(d.blade), d.blade < 0),
                        tone: d.blade > 0 ? "up" : "down",
                      });
                    }
                    if (d.cost !== 0) {
                      chips.push({
                        key: "cost",
                        text: `コスト${d.cost > 0 ? "+" : "−"}${Math.abs(d.cost)}`,
                        tone: d.cost < 0 ? "up" : "down",
                      });
                    }
                    if (chips.length === 0) return null;
                    return (
                      <span
                        aria-label={`効果で変化: ${chips.map((c) => c.text).join("、")}`}
                        className="pointer-events-none absolute z-20 flex max-w-[96%] flex-col items-start gap-0.5"
                        style={
                          m.wait
                            ? {
                                left: "calc(50% - min(49cqw, 68.6cqh) + 2px)",
                                top: "calc((100cqh - min(70cqw, 98cqh)) / 2 + 2px)",
                              }
                            : {
                                left: "calc(50% - min(35cqw, 49cqh) + 2px)",
                                top: "calc((100cqh - min(98cqw, 137.2cqh)) / 2 + 2px)",
                              }
                        }
                      >
                        {chips.map((c) => (
                          <span
                            key={c.key}
                            style={{ fontSize: "min(30px, 17cqw)" }}
                            className={`whitespace-nowrap rounded-full px-1.5 py-px font-black leading-tight shadow ring-1 ring-black/30 ${
                              c.tone === "up"
                                ? "bg-white text-black"
                                : "bg-[var(--bad)] text-white"
                            }`}
                          >
                            {c.node ?? c.text}
                          </span>
                        ))}
                      </span>
                    );
                  })()}
                  {((m.underEnergy?.length ?? 0) > 0 ||
                    (m.underCards?.length ?? 0) > 0) && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute z-20 flex flex-col items-start gap-0.5"
                      style={
                        m.wait
                          ? {
                              // 横向きのカードの左下の角に合わせる。
                              left: "calc(50% - min(49cqw, 68.6cqh) + 2px)",
                              bottom:
                                "calc((100cqh - min(70cqw, 98cqh)) / 2 + 2px)",
                            }
                          : {
                              // 縦向きのカードの左下の角に合わせる。
                              left: "calc(50% - min(35cqw, 49cqh) + 2px)",
                              bottom:
                                "calc((100cqh - min(98cqw, 137.2cqh)) / 2 + 2px)",
                            }
                      }
                    >
                      {(m.underCards?.length ?? 0) > 0 && (
                        <span className="whitespace-nowrap rounded-full bg-white px-1.5 py-px text-[10px] font-black leading-tight text-black shadow ring-1 ring-black/40">
                          下×{m.underCards?.length}
                        </span>
                      )}
                      {(m.underEnergy?.length ?? 0) > 0 && (
                        <span className="whitespace-nowrap rounded-full bg-cyan-300 px-1.5 py-px text-[10px] font-black leading-tight text-black shadow ring-1 ring-black/40">
                          {renderCardText(`⚡×${m.underEnergy?.length ?? 0}`)}
                        </span>
                      )}
                    </span>
                  )}
                </>
              ) : boardInfo?.highlight && boardInfo.onTap ? (
                <button
                  type="button"
                  aria-label={boardInfo.label ?? `${AREA_NAMES[area]}を選ぶ`}
                  onClick={boardInfo.onTap}
                  className="lcorner lcorner-pink slot-glow absolute left-1/2 top-1/2 flex aspect-[5/7] -translate-x-1/2 -translate-y-1/2 items-center justify-center border border-[var(--accent)] bg-[var(--accent)]/10 text-xs font-black text-[var(--accent)]"
                  style={{ width: STAGE_CARD_WIDTH }}
                >
                  ここを選ぶ
                </button>
              ) : target && playingEntry ? (
                <button
                  type="button"
                  aria-label={`${AREA_NAMES[area]}に「${playingEntry.card.name}」を登場させる（${target.label}）`}
                  onClick={() => playToArea(area)}
                  className={`lcorner absolute left-1/2 top-1/2 flex aspect-[5/7] -translate-x-1/2 -translate-y-1/2 items-center justify-center border text-xs font-black ${
                    target.legal
                      ? "lcorner-pink slot-glow border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]"
                      : "border-[var(--border)] bg-white/50 text-[var(--dim)]"
                  }`}
                  style={{ width: STAGE_CARD_WIDTH }}
                >
                  {target.legal ? "ここに置く" : "置けません"}
                </button>
              ) : (
                <div
                  aria-hidden="true"
                  className="lcorner absolute left-1/2 top-1/2 flex aspect-[5/7] -translate-x-1/2 -translate-y-1/2 items-center justify-center whitespace-nowrap border border-[var(--border)] bg-white/55 text-[11px] font-bold text-[var(--dim)] lg:text-sm"
                  style={{ width: STAGE_CARD_WIDTH }}
                >
                  メンバー
                </div>
              )}
              {boardInfo?.badge && !m && (
                <span className="absolute bottom-1 left-1/2 z-20 max-w-[96%] -translate-x-1/2 overflow-hidden text-ellipsis whitespace-nowrap rounded-full bg-[var(--accent)] px-1.5 py-px text-[9px] font-black leading-tight text-[var(--on-accent)]">
                  {boardInfo.badge}
                </span>
              )}
              {target && (
                <span
                  className={`absolute bottom-1 left-1/2 z-20 max-w-[96%] -translate-x-1/2 overflow-hidden text-ellipsis whitespace-nowrap rounded-full px-1.5 py-px text-[9px] font-black leading-tight ${
                    target.legal
                      ? "bg-[var(--accent)] text-[var(--on-accent)]"
                      : "bg-[var(--surface2)] text-[var(--dim)]"
                  }`}
                >
                  {target.label}
                </span>
              )}
              {/* カードのすぐ下に LEFT / CENTER / RIGHT（CENTERだけピンク）。 */}
              <span
                aria-hidden="true"
                className={`font-orb pointer-events-none absolute inset-x-0 text-center [@media(max-height:660px)]:hidden lg:!block text-[11px] tracking-[0.3em] lg:text-sm ${area === 1 ? "text-[var(--accent)]" : "text-[var(--cyan-ink)]"}`}
                style={{ top: "calc(50% + min(49cqw, 49.7cqh) + 6px)" }}
              >
                {["LEFT", "CENTER", "RIGHT"][area]}
              </span>
            </div>
            </div>
          );
        })}
      </div>
    );

    // エネルギー: 金色のひし形。使えるもの=金色＋光、使用済み=薄い金色、空き=灰色の枠。
    const energyDiamonds = (size: number, spare = 2) => {
      const energySlots = Math.min(12, Math.max(p.energy.length + spare, spare > 0 ? 6 : 1));
      return (
      <div
        className="flex min-w-0 flex-nowrap items-center"
        style={{ gap: Math.round(size * 0.35) }}
        aria-label={`${SIDE_NAMES[side]}のエネルギー（アクティブ${activeEnergyOf(p)}枚・配置${p.energy.length}枚）`}
      >
        {Array.from({ length: energySlots }, (_, i) => {
          const e = p.energy[i];
          const box = { width: size, height: size };
          if (!e) {
            return (
              <span key={`empty-${i}`} aria-hidden="true" className="flex items-center justify-center" style={box}>
                <span className="block rotate-45 border-2 border-[var(--border)] bg-white" style={{ width: size * 0.7, height: size * 0.7 }} />
              </span>
            );
          }
          return (
            <button
              key={e.uid}
              type="button"
              aria-label={`エネルギー${e.wait ? "（ウェイト・使用済み）" : "（アクティブ）"}の操作`}
              onClick={() => setSheet({ side, zone: "energy", uid: e.uid })}
              className="flex min-h-0 items-center justify-center p-0"
              style={box}
            >
              <span
                className={`block rotate-45 ${
                  e.wait ? "bg-[var(--gold)]/35" : "bg-[var(--gold)] shadow-[0_0_8px_rgba(242,180,0,0.75)]"
                }`}
                style={{ width: size * 0.7, height: size * 0.7 }}
              />
            </button>
          );
        })}
      </div>
      );
    };
    const setRow = (
      <div className="flex h-full min-h-0 gap-1.5">
        <div
          className="grid min-h-0 min-w-0 flex-1 grid-cols-3 gap-2 lg:gap-4"
          data-drop="liveZone"
          aria-label={`${SIDE_NAMES[side]}のセットエリア`}
        >
          {[0, 1, 2].map((i) => {
            const slot = p.liveZone[i];
            return (
              <div
                key={i}
                className="relative min-h-0 min-w-0 [container-type:size]"
                {...(slot ? dragProps("liveZone", slot.uid) : {})}
              >
                {slot ? (
                  <>
                    <SoloCardTile
                      fill
                      landscape
                      onLongPress={() => onOpenCard(slot.card.id)}
                      card={slot.card}
                      faceDown={!slot.faceUp && hideHand}
                      selected={
                        judgmentPick && !cannotSuccessCard(slot.card)
                      }
                      badge={
                        judgmentPick
                          ? cannotSuccessCard(slot.card)
                            ? "対象外"
                            : "成功に置く"
                          : slot.faceUp && check
                            ? check.perLive[i]
                              ? "○"
                              : "×"
                            : undefined
                      }
                      label={
                        judgmentPick
                          ? `${slot.card.name}を成功ライブに置く`
                          : `セットエリアの${slot.faceUp || !hideHand ? slot.card.name : "裏向きカード"}${liveSetting ? "をダブルタップで手札に戻す" : "の操作"}`
                      }
                      onClick={() => {
                        if (judgmentPick) {
                          setPlaceConfirm({ kind: "place", uid: slot.uid, name: slot.card.name });
                        } else if (liveSetting) {
                          doubleTapLive(`live-${slot.uid}`, () =>
                            apply((x) => unsetLiveCard(x, side, slot.uid)),
                          );
                        } else {
                          setSheet({ side, zone: "liveZone", uid: slot.uid });
                        }
                      }}
                    />
                    {effectIcon(slot.uid, slot.card, "liveZone")}
                  </>
                ) : (
                  <span
                    aria-hidden="true"
                    className="lcorner absolute left-1/2 top-1/2 flex aspect-[7/5] -translate-x-1/2 -translate-y-1/2 items-center justify-center whitespace-nowrap border border-[var(--border)] bg-white/55 text-[11px] font-bold text-[var(--dim)] lg:text-sm"
                    style={{ width: "min(100cqw, 140cqh)" }}
                  >
                    ライブ
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );

    // 山札: 黒いカードが3枚重なった形。いちばん上に枚数（Orbitron）と CARDS。
    const deckPile = (
      <button
        type="button"
        data-deck-anchor={side}
        data-drop="deck"
        aria-label={`山札${p.deck.length}枚（押すと中身を表示）`}
        onClick={() => setListZone({ side, zone: "deck" })}
        className="flex min-h-0 flex-col items-center"
      >
        <span className="relative block aspect-[5/7] w-[96px] xl:w-[110px]">
          {[2, 1].map((k) => (
            <span
              key={k}
              aria-hidden="true"
              className="absolute inset-0 border border-[#2a3447] bg-[#243045]"
              style={{ transform: `translate(${k * 4}px, ${k * 4}px)` }}
            />
          ))}
          <span className="absolute inset-0 flex flex-col items-center justify-center bg-[var(--ink)] text-white">
            <span className="font-orb text-4xl leading-none xl:text-5xl">{p.deck.length}</span>
            <span className="font-orb mt-1 text-[10px] tracking-[0.25em] text-[var(--cyan)]">CARDS</span>
          </span>
        </span>
        <span className="mt-3 text-sm font-black">山札</span>
      </button>
    );
    // 控え室: 点線のカードが少し傾いて後ろにあり、手前の白い枠に枚数。
    const waitingPile = (
      <button
        type="button"
        aria-label={`${SIDE_NAMES[side]}の控え室${p.waiting.length}枚を見る`}
        data-drop="waiting"
        onClick={() => setListZone({ side, zone: "waiting" })}
        className="flex min-h-0 flex-col items-center"
      >
        <span className="relative block aspect-[5/7] w-[96px] xl:w-[110px]">
          <span aria-hidden="true" className="absolute inset-0 -rotate-6 border border-dashed border-[var(--dim)]/60" />
          <span className="lcorner absolute inset-0 flex items-center justify-center border border-[var(--border)] bg-white">
            <span className="font-orb text-4xl leading-none xl:text-5xl">{p.waiting.length}</span>
          </span>
        </span>
        <span className="mt-3 text-sm font-black">控え室</span>
      </button>
    );
    // 進めるための操作（戻る・待機中の能力・フェイズの操作ボタンとヒント）。
    const actionButtons = (
      <>
        <button
          type="button"
          aria-label={`戻る（${history.length}アクション前まで戻せます）`}
          className="min-h-11 shrink-0 border border-[var(--border)] bg-white px-4 text-sm font-black disabled:opacity-40"
          onClick={undo}
          disabled={history.length === 0}
        >
          戻る
        </button>
        {renderPendingPanel(g)}
        {renderPhaseActions(g)}
      </>
    );

    if (wideScreen) {
      return (
        <section
          aria-label={`${SIDE_NAMES[side]}の盤面`}
          className="grid min-h-0 flex-1 gap-3 overflow-hidden px-6 pb-3 pt-4"
          style={{ gridTemplateRows: "minmax(96px, 17%) minmax(0, 1fr) auto minmax(110px, 23%)" }}
        >
          <div className="flex min-h-0 gap-4">
            <p className="flex w-16 shrink-0 flex-col justify-center leading-tight">
              <span className="en-label">LIVE</span>
              <span className="text-sm font-black">ライブ</span>
            </p>
            <div className="min-h-0 min-w-0 flex-1">{setRow}</div>
            <div className="w-[250px] shrink-0 self-start xl:w-[270px]">{probaPanel(false)}</div>
          </div>
          <div className="flex min-h-0 gap-6">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="min-h-0 flex-1">{stageRow}</div>
              <div className="stage-floor mt-1" aria-hidden="true" />
            </div>
            <div className="flex w-[260px] shrink-0 items-center justify-center gap-6">
              {deckPile}
              {waitingPile}
            </div>
          </div>
          <div className="flex min-h-[60px] items-center gap-4 border border-[var(--border)] bg-white/85 px-4 py-2">
            <span className="shrink-0 text-sm font-black">エネルギー</span>
            {energyDiamonds(30)}
            <strong className="font-orb shrink-0 text-xl">
              {activeEnergyOf(p)}/{p.energy.length}
            </strong>
            <div
              aria-label="進行操作"
              className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2 [&>p]:order-first [&>p]:min-w-[8rem] [&>p]:flex-1 [&>p]:text-right [&>p]:text-xs [&>p]:leading-tight [&>p]:text-[var(--dim)]"
            >
              {actionButtons}
            </div>
          </div>
          <div className="flex min-h-0 gap-4">
            <p className="flex w-16 shrink-0 flex-col justify-center leading-tight">
              <span className="en-label">HAND</span>
              <span className="text-sm font-black">
                手札 <span className="font-orb text-lg">{p.hand.length}</span>
              </span>
            </p>
            <div className="min-h-0 min-w-0 flex-1">{handRow}</div>
          </div>
        </section>
      );
    }

    // スマホ: 上から ライブ置き場 → 成功確率の帯 → メンバー3枠 → 山札・控え室・エネルギー → 手札。
    // 進めるボタンは画面のいちばん下に固定する。
    return (
      <>
        <section
          aria-label={`${SIDE_NAMES[side]}の盤面`}
          className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden px-2 py-1.5"
        >
          {/* いちばん上の段: 左に成功ライブ置き場、右に成功確率とハート・ブレードの集計。 */}
          <div className="flex h-[88px] shrink-0 gap-1.5">
            <section
              aria-label={`成功ライブ置き場 ${p.success.length}/3`}
              data-drop="success"
              className="flex min-h-0 min-w-0 flex-1 flex-col gap-1 border border-[var(--border)] bg-white/80 px-1.5 py-1"
            >
              <button
                type="button"
                aria-label={`成功ライブ${p.success.length}枚を見る`}
                onClick={() => setListZone({ side, zone: "success" })}
                className="flex min-h-0 shrink-0 items-center gap-1.5 text-left text-xs font-black leading-none"
              >
                成功ライブ
                <Diamonds filled={p.success.length} total={3} size={10} />
                <span className="font-orb">{p.success.length}/3</span>
                <span aria-hidden="true" className="ml-auto text-[var(--dim)]">›</span>
              </button>
              <div className="grid min-h-0 flex-1 grid-cols-3 gap-1">
                {[0, 1, 2].map((i) => {
                  const won = p.success[i];
                  return (
                    <div key={i} className="relative min-h-0 min-w-0 [container-type:size]">
                      {won ? (
                        <SoloCardTile
                          fill
                          landscape
                          card={won.card}
                          label={`成功ライブの${won.card.name}`}
                          onClick={() => setListZone({ side, zone: "success" })}
                        />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="absolute left-1/2 top-1/2 block aspect-[7/5] -translate-x-1/2 -translate-y-1/2 border border-dashed border-[var(--border)] bg-white/55"
                          style={{ width: "min(100cqw, 140cqh)" }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
            <div className="flex min-h-0 min-w-0 flex-1 [&>section]:min-w-0 [&>section]:flex-1">{probaPanel(true)}</div>
          </div>
          <div className="min-h-0" style={{ flex: "0 0 16%" }}>{setRow}</div>
          <div className="min-h-0 flex-1">{stageRow}</div>
          <div className="flex shrink-0 items-stretch gap-1.5">
            <button
              type="button"
              data-deck-anchor={side}
        data-drop="deck"
              aria-label={`山札${p.deck.length}枚（押すと中身を表示）`}
              onClick={() => setListZone({ side, zone: "deck" })}
              className="min-h-11 shrink-0 bg-[var(--ink)] px-3 text-sm font-black text-white"
            >
              山札 <span className="font-orb text-base">{p.deck.length}</span>
            </button>
            <button
              type="button"
              aria-label={`${SIDE_NAMES[side]}の控え室${p.waiting.length}枚を見る`}
              data-drop="waiting"
        onClick={() => setListZone({ side, zone: "waiting" })}
              className="min-h-11 shrink-0 border border-[var(--cyan)] bg-[var(--cyan)]/10 px-3 text-sm font-black text-[var(--cyan-ink)]"
            >
              控え室 <span className="font-orb text-base">{p.waiting.length}</span> ›
            </button>
            <div className="flex min-h-11 min-w-0 flex-1 items-center gap-1.5 border border-[var(--border)] bg-white px-2">
              <span className="shrink-0 text-xs font-black">エネ</span>
              <div className="min-w-0 flex-1 overflow-hidden">{energyDiamonds(18, 0)}</div>
              <strong className="font-orb shrink-0 text-sm">
                {activeEnergyOf(p)}/{p.energy.length}
              </strong>
            </div>
          </div>
          <p className="flex shrink-0 items-baseline gap-2 text-xs font-black leading-tight">
            <span className="shrink-0">
              手札 <span className="font-orb">{p.hand.length}</span>
            </span>
            <span className="min-w-0 truncate font-bold text-[var(--dim)]">{phaseHint(g)}</span>
          </p>
          <div className="min-h-0" style={{ flex: "0 0 23%" }}>{handRow}</div>
        </section>
        <div
          aria-label="進行操作"
          className="z-20 flex shrink-0 flex-wrap items-center gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] [&>button:last-child]:min-h-12 [&>button:last-child]:flex-1 [&>button:last-child]:text-base [&>p]:order-first [&>p]:basis-full [&>p]:text-xs [&>p]:leading-tight [&>p]:text-[var(--dim)]"
        >
          {actionButtons}
        </div>
      </>
    );
  };

  const moveCard = (
    side: Side,
    zone: SoloZone,
    uid: number,
    dest: "hand" | "waiting" | "deckTop" | "deckBottom" | "liveFaceDown" | "liveFaceUp" | "energyDeck",
    label: string,
  ) => {
    apply((g) => {
      if (!effectMode) {
        throw new Error("その移動はカード効果の処理中（効果処理モード）だけ行えます");
      }
      if (zone === "success") {
        throw new Error("成功ライブ置き場のカードは移動できません");
      }
      const p = g.players[side];
      const moving = findInZone(p, zone, uid);
      if (!moving) throw new Error("そのカードはもうそこにありません");
      if (moving.kind === "エネルギー" && dest !== "energyDeck") {
        throw new Error("エネルギーカードは手札・控え室・デッキ・ライブ置き場には置けません");
      }
      if (moving.kind !== "エネルギー" && dest === "energyDeck") {
        throw new Error("エネルギーデッキに戻せるのはエネルギーカードだけです");
      }
      if (dest === "liveFaceDown" || dest === "liveFaceUp") {
        if (p.liveZone.length >= 3) {
          throw new Error("ライブカード置き場には3枚までしか置けません");
        }
      }
      const stageArea = p.stage.findIndex((m) => m?.uid === uid);
      const stageMemberBefore = stageArea >= 0 ? p.stage[stageArea] ?? null : null;
      const taken = takeFromZone(p, zone, uid);
      if (!taken) throw new Error("そのカードはもうそこにありません");
      if (dest === "hand") p.hand.push(taken);
      else if (dest === "waiting") p.waiting.push(taken);
      else if (dest === "deckTop") p.deck.unshift(taken);
      else if (dest === "deckBottom") p.deck.push(taken);
      else if (dest === "liveFaceDown")
        p.liveZone.push({ uid: taken.uid, card: taken.card, faceUp: false });
      else if (dest === "liveFaceUp")
        p.liveZone.push({ uid: taken.uid, card: taken.card, faceUp: true });
      else if (dest === "energyDeck") p.energyDeck.unshift(taken);
      // P-005: manual-assist movements are real events (no source card,
      // so they never satisfy a 『ref』のカードの効果 condition).
      if (dest === "liveFaceDown" || dest === "liveFaceUp") {
        recordLiveZonePlaced(g, side, [taken]);
      }
      if (zone === "liveZone" && dest === "waiting") {
        recordLiveZoneToWaiting(g, side, [taken]);
      }
      if (zone === "energy" && dest === "energyDeck") {
        recordTurnEvent(g, {
          type: "energyToEnergyDeck",
          side,
          uid: taken.uid,
          card: taken.card,
        });
      }
      soloLog(g, `${sideLabel(g, side)}: 「${taken.card.name}」を${label}（効果処理）`);
      if (zone === "stage" && stageMemberBefore) {
        releaseUnderCards(p, stageMemberBefore);
        clearUsedAbilities(p, uid);
        if (dest === "waiting") {
          enqueueStageLeave(g, side, stageMemberBefore, stageArea, null);
        }
        fireAutoEvent(g, { type: "stateCheck" });
      }
    });
    setSheet(null);
  };

  // 手動補助: ステージのメンバーを別のエリアへ動かす（いたメンバーとは入れ替え）。
  const swapStageMember = (side: Side, uid: number, area: number) => {
    apply((x) => {
      const pp = x.players[side];
      const from = pp.stage.findIndex((m) => m?.uid === uid);
      if (from < 0) return;
      const tmp = pp.stage[from] ?? null;
      const other = pp.stage[area] ?? null;
      pp.stage[from] = other;
      pp.stage[area] = tmp;
      // P-005: manual movement is a real area change (no source card).
      if (tmp) recordAreaMoved(x, side, tmp, from, area);
      if (other) recordAreaMoved(x, side, other, area, from);
      soloLog(x, `${sideLabel(x, side)}: 「${tmp?.card.name ?? ""}」を${AREA_NAMES[area]}へ移動（効果処理）`);
    });
    setSheet(null);
  };

  // 手動補助: カード／エネルギーをメンバーの下に敷く。
  const putUnderMember = (
    side: Side,
    zone: SoloZone,
    uid: number,
    holderUid: number,
  ) => {
    apply((g) => {
      if (!effectMode) {
        throw new Error("下に置く操作はカード効果の処理中（効果処理モード）だけ行えます");
      }
      if (zone === "stage" || zone === "success") {
        throw new Error("そのカードはメンバーの下に置けません");
      }
      const p = g.players[side];
      const holder = p.stage.find((m) => m?.uid === holderUid) ?? null;
      if (!holder) throw new Error("下に置く先のメンバーがステージにいません");
      if (holder.underCards?.some((c) => c.uid === uid)) {
        throw new Error("そのカードはすでにこのメンバーの下にあります");
      }
      const taken = takeFromZone(p, zone, uid);
      if (!taken) throw new Error("そのカードはもうそこにありません");
      if (taken.card.kind === "エネルギー") {
        if (!holder.underEnergy) holder.underEnergy = [];
        holder.underEnergy.push(taken);
        soloLog(
          g,
          `${sideLabel(g, side)}: エネルギーを1枚${holder.card.name}の下に置いた（下のエネルギー計${holder.underEnergy.length}枚・効果処理）`,
        );
        if (zone === "energy") {
          fireAutoEvent(g, { type: "energyUnder", side, from: "energyArea" });
        }
      } else {
        if (!holder.underCards) holder.underCards = [];
        holder.underCards.push(taken);
        soloLog(
          g,
          `${sideLabel(g, side)}: 「${taken.card.name}」を${holder.card.name}の下に置いた（下のカード計${holder.underCards.length}枚・効果処理）`,
        );
        if (zone === "cheer") fireAutoEvent(g, { type: "cheerCardMoved", side });
      }
    });
    setSheet(null);
  };

  // 手動補助: エネルギーデッキ／置き場から1枚をメンバーの下へ。
  const manualEnergyUnder = (
    side: Side,
    holderUid: number,
    from: EnergyUnderFrom,
  ) => {
    apply((g) => {
      if (!effectMode) {
        throw new Error("下に置く操作はカード効果の処理中（効果処理モード）だけ行えます");
      }
      const p = g.players[side];
      const holder = p.stage.find((m) => m?.uid === holderUid) ?? null;
      if (!holder) throw new Error("下に置く先のメンバーがステージにいません");
      const moved = moveEnergyUnder(p, holder, 1, from);
      if (moved === 0) {
        throw new Error(`${energyUnderFromLabel(from)}にエネルギーがありません`);
      }
      soloLog(
        g,
        `${sideLabel(g, side)}: ${energyUnderFromLabel(from)}からエネルギーを1枚${holder.card.name}の下に置いた（下のエネルギー計${holder.underEnergy?.length ?? 0}枚・効果処理）`,
      );
      fireAutoEvent(g, { type: "energyUnder", side, from });
    });
  };

  // 手動補助: 下のエネルギーを1枚取り出す。
  const manualUnderEnergyOut = (
    side: Side,
    holderUid: number,
    dest: "energyAreaActive" | "energyAreaWait" | "energyDeck",
  ) => {
    apply((g) => {
      if (!effectMode) {
        throw new Error("取り出す操作はカード効果の処理中（効果処理モード）だけ行えます");
      }
      const p = g.players[side];
      const holder = p.stage.find((m) => m?.uid === holderUid) ?? null;
      const taken = holder?.underEnergy?.pop();
      if (!holder || !taken) {
        throw new Error("このメンバーの下にエネルギーがありません");
      }
      if (dest === "energyDeck") {
        p.energyDeck.unshift(taken);
        soloLog(
          g,
          `${sideLabel(g, side)}: ${holder.card.name}の下のエネルギーを1枚エネルギーデッキに戻した（効果処理）`,
        );
      } else {
        p.energy.push({
          uid: taken.uid,
          card: taken.card,
          wait: dest === "energyAreaWait",
        });
        soloLog(
          g,
          `${sideLabel(g, side)}: ${holder.card.name}の下のエネルギーを1枚エネルギー置き場に${dest === "energyAreaWait" ? "ウェイト" : "アクティブ"}で戻した（効果処理）`,
        );
      }
    });
  };

  // 成功ライブ置き場へ置くカードを選ぶモーダル（盤面タップでも選べる）。
  // マリガンは盤面とは別の全画面で行う。手札6枚を大きく並べ、戻すカードを
  // タップして選び、確定ボタンは右下に置く。
  const renderMulliganScreen = (g: SoloGame) => {
    if (g.phase !== "mulligan" || g.activeResolution) return null;
    const p = g.players[g.actor];
    // 一人回しの相手（練習用・手札なし）のマリガンでは画面を出さない。
    if (p.dummy) return null;
    return (
      <div
        className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label="マリガン"
      >
        <section className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl bg-[var(--surface)] text-[var(--text)] shadow-2xl sm:rounded-2xl">
          <div className="shrink-0 px-4 pb-2 pt-4">
            <h3 className="text-lg font-black">マリガン</h3>
            <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
              引き直すカードを選んでください
            </p>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-2">
            <div className="mx-auto grid max-w-md grid-cols-3 gap-2">
              {p.hand.map((c) => (
                <div key={c.uid} className="relative min-w-0">
                  <SoloCardTile
                    card={c.card}
                    selected={selected.has(c.uid)}
                    badge={selected.has(c.uid) ? "戻す" : undefined}
                    wrapName
                    label={`手札の${c.card.name}を選択`}
                    onClick={() => toggleSelected(c.uid, p.hand.length)}
                  />
                  <button
                    type="button"
                    aria-label={`${c.card.name}の詳細を見る`}
                    className="absolute left-1 top-1 z-10 min-h-0 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-black leading-none text-white shadow"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenCard(c.card.id);
                    }}
                  >
                    詳細
                  </button>
                </div>
              ))}
            </div>
          </div>
          <div className="flex shrink-0 items-center justify-end gap-3 border-t border-[var(--border)] bg-[var(--surface)] px-4 pt-3 pb-[max(env(safe-area-inset-bottom),16px)]">
            <span className="min-w-0 flex-1 text-sm font-bold text-[var(--dim)]">
              {selected.size > 0 ? `${selected.size}枚を選択中` : ""}
            </span>
            <button
              type="button"
              className={primaryButtonClass}
              onClick={() => apply((x) => confirmMulligan(x, x.actor, [...selected]))}
            >
              {selected.size > 0 ? `${selected.size}枚戻して確定` : "キープ"}
            </button>
          </div>
        </section>
      </div>
    );
  };

  // 同時に発動した能力が2件以上あるとき、解決する順番を選ぶ。
  const renderOrderPrompt = (g: SoloGame) => {
    const items = autoPendingItems(g);
    const key = items.map((i) => i.id).join(",");
    if (items.length < 2 || orderKey !== key || orderDismissed === key) return null;
    return (
      <div
        className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label="能力の発動順を選ぶ"
      >
        <section className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-[var(--surface)] shadow-2xl sm:rounded-2xl">
          <div className="shrink-0 px-4 pb-2 pt-4">
            <h3 className="text-lg font-black">発動する順番を選んでください</h3>
            <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
              {items.length}件の能力が同時に発動しています。先に解決する能力を選んでください。
            </p>
          </div>
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-2">
            {items.map((item) => {
              const ability = parsedAbilities(item.sourceCard)[item.abilityIndex];
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-label={`「${item.sourceCard.name}」の【${TRIGGER_LABELS[item.trigger]}】を先に解決する`}
                  className="block w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-left"
                  onClick={() =>
                    beginAbility(abilityLabelOf(item), () =>
                      apply((x) => startResolution(x, item)),
                    )
                  }
                >
                  <span className="block text-sm font-black">
                    「{item.sourceCard.name}」
                    <span className="ml-1 rounded-full bg-[var(--accent)] px-2 py-0.5 text-[11px] font-black text-[var(--on-accent)]">
                      {triggerIcons([TRIGGER_LABELS[item.trigger]])}
                    </span>
                  </span>
                  {ability && (
                    <span className="mt-1 block break-words text-xs leading-relaxed text-[var(--dim)]">
                      {ability.body}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="flex shrink-0 justify-end border-t border-[var(--border)] px-4 pt-3 pb-[max(env(safe-area-inset-bottom),16px)]">
            <button
              type="button"
              className={subButtonClass}
              onClick={() => setOrderDismissed(key)}
            >
              あとで選ぶ
            </button>
          </div>
        </section>
      </div>
    );
  };

  const renderMilled = (g: SoloGame) => {
    const item = milledQueue[0];
    if (!item) return null;
    return (
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="山札から控え室へ移動したカード"
      >
        <div className="flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-[var(--surface)] p-4">
          <p className="font-black">
            {sideLabel(g, item.side)}：山札から控え室へ {item.cards.length}枚 移動しました
          </p>
          <div className="mt-3 grid min-h-0 flex-1 grid-cols-4 gap-2 overflow-y-auto sm:grid-cols-5">
            {item.cards.map((c, i) => (
              <SoloCardTile key={`${c.id}-${i}`} card={c} label={c.name} wrapName />
            ))}
          </div>
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              className="rounded-xl bg-[var(--accent)] px-5 py-2 font-black text-[var(--on-accent)]"
              onClick={() => setMilledQueue((q) => q.slice(1))}
            >
              確認した
            </button>
          </div>
        </div>
      </div>
    );
  };

  const renderPlaceConfirm = (g: SoloGame) => {
    if (!placeConfirm) return null;
    const side = g.phase === "judgment" ? g.judgment?.pending[0] : undefined;
    if (side === undefined) return null;
    const isSkip = placeConfirm.kind === "skip";
    return (
      <div
        className="fixed inset-0 z-[55] flex items-center justify-center bg-black/55 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="成功ライブ置き場の確認"
        onClick={() => setPlaceConfirm(null)}
      >
        <div
          className="w-full max-w-sm rounded-2xl bg-[var(--surface)] p-4"
          onClick={(e) => e.stopPropagation()}
        >
          <p className="font-black">
            {isSkip
              ? "成功ライブ置き場にカードを置きませんか？"
              : `「${placeConfirm.name}」を成功ライブ置き場に置きますか？`}
          </p>
          <p className="mt-2 text-sm text-[var(--dim)]">
            {isSkip
              ? "置かない場合、ライブ置き場のカードはターン終了時にすべて控え室へ行きます。"
              : "ほかのライブ置き場のカードは、ターン終了時に控え室へ行きます。"}
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              className="rounded-xl bg-[var(--surface2)] px-4 py-2 font-black"
              onClick={() => setPlaceConfirm(null)}
            >
              キャンセル
            </button>
            <button
              type="button"
              className="rounded-xl bg-[var(--accent)] px-4 py-2 font-black text-[var(--on-accent)]"
              onClick={() => {
                const c = placeConfirm;
                setPlaceConfirm(null);
                setSuccessPickOpen(false);
                if (c.kind === "skip") apply((x) => skipSuccessLive(x, side));
                else apply((x) => moveSuccessLive(x, side, c.uid));
              }}
            >
              {isSkip ? "置かないで確定" : "置く"}
            </button>
          </div>
        </div>
      </div>
    );
  };

  const renderPerfPopup = () => {
    const r = perfPopup;
    if (!r) return null;
    return (
      <div
        className="fixed inset-0 z-[58] flex items-center justify-center bg-black/55 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="ライブ結果"
      >
        <div className="flex max-h-[85dvh] w-full max-w-sm flex-col overflow-hidden rounded-2xl bg-[var(--surface)] p-4">
          <p
            className={`text-lg font-black ${r.success ? "text-[var(--good,#16a34a)]" : "text-[var(--bad)]"}`}
          >
            {r.success ? "ライブ成功！" : "ライブ失敗"}
          </p>
          <ul className="mt-2 space-y-0.5 text-sm font-bold">
            {r.lives.map((l, i) => (
              <li key={i}>
                「{l.name}」{l.score !== null ? `（スコア${l.score}）` : ""}
              </li>
            ))}
          </ul>
          <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
            {r.success ? (
              <div className="rounded-xl bg-[var(--surface2)] px-3 py-2">
                <p className="text-xs font-black text-[var(--dim)]">スコアの内訳</p>
                <ul className="mt-1 space-y-0.5 text-sm font-bold">
                  {r.breakdown.map((b, i) => (
                    <li key={i} className="flex justify-between gap-2">
                      <span className="min-w-0 break-words">{b.label}</span>
                      <span className="font-display shrink-0">{b.value > 0 ? "+" : ""}{b.value}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 flex justify-between border-t border-[var(--border)] pt-2 font-black">
                  <span>スコア合計</span>
                  <span className="font-display text-xl">{r.score ?? 0}</span>
                </p>
              </div>
            ) : (
              <div className="rounded-xl bg-[var(--surface2)] px-3 py-2">
                <p className="text-xs font-black text-[var(--dim)]">不足していたもの</p>
                <ul className="mt-1 space-y-0.5 text-sm font-bold">
                  {r.shortages.map((t, i) => (
                    <li key={i}>・{renderCardText(t)}</li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-[var(--dim)]">
                  必要：
                  {renderCardText(
                    r.required
                      .map((n, i) => (n > 0 ? `${HEART_EMOJI[i]}×${n}` : ""))
                      .filter(Boolean)
                      .join(" ") || "なし",
                  )}
                  　持っていた：
                  {renderCardText(
                    [
                      ...r.owned.map((n, i) => (n > 0 ? `${HEART_EMOJI[i]}×${n}` : "")),
                      r.ownedAll > 0 ? `🌈×${r.ownedAll}` : "",
                    ]
                      .filter(Boolean)
                      .join(" ") || "なし",
                  )}
                </p>
                <p className="mt-1 text-xs text-[var(--dim)]">ライブカードは控え室へ置かれました。</p>
              </div>
            )}
          </div>
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              className="rounded-xl bg-[var(--accent)] px-5 py-2 font-black text-[var(--on-accent)]"
              onClick={() => setPerfPopup(null)}
            >
              確認した
            </button>
          </div>
        </div>
      </div>
    );
  };

  const renderSuccessPick = (g: SoloGame) => {
    if (!successPickOpen || g.phase !== "judgment") return null;
    const pendingSide = g.judgment?.pending[0];
    if (pendingSide === undefined) return null;
    const p = g.players[pendingSide];
    const score = g.judgment?.scores[pendingSide];
    return (
      <div
        className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center"
        role="dialog"
        aria-modal="true"
        aria-label="成功ライブに置くカードを選ぶ"
      >
        <div
          className="max-h-[88dvh] w-full max-w-lg overflow-y-auto overflow-x-clip rounded-t-2xl bg-[var(--surface)] p-4 pb-safe sm:rounded-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <p className="font-black">
            {sideLabel(g, pendingSide)}：成功ライブ置き場に置くカードを選んでください
          </p>
          <p className="mt-1 text-xs text-[var(--dim)]">
            {score !== null && score !== undefined ? `今回のスコア ${score}。` : ""}
            残りのカードは控え室へ行きます。
          </p>
          <SoloCardPager
            cols={2}
            label="成功ライブに置くカード"
            items={[
              ...p.liveZone
                .filter((slot) => !cannotSuccessCard(slot.card))
                .map((slot) => (
                  <SoloCardTile
                    key={slot.uid}
                    landscape
                    card={slot.card}
                    sub={
                      slot.card.liveScore !== null
                        ? `スコア${slot.card.liveScore}`
                        : undefined
                    }
                    label={`${slot.card.name}を成功ライブに置く`}
                    onClick={() =>
                      setPlaceConfirm({ kind: "place", uid: slot.uid, name: slot.card.name })
                    }
                  />
                )),
              ...(() => {
                const altRef = altSuccessRefOf(g, pendingSide);
                if (!altRef) return [];
                return p.waiting
                  .filter(
                    (c) => c.card.kind === "ライブ" && refMatches(c.card, altRef),
                  )
                  .map((c) => (
                    <SoloCardTile
                      key={c.uid}
                      landscape
                      card={c.card}
                      sub="控え室から"
                      label={`${c.card.name}を控え室から成功ライブに置く`}
                      onClick={() =>
                        setPlaceConfirm({ kind: "place", uid: c.uid, name: c.card.name })
                      }
                    />
                  ));
              })(),
            ]}
          />
          <div className="sticky bottom-0 mt-4 flex justify-end gap-2 bg-[var(--surface)] pt-2">
            <button
              type="button"
              className="rounded-xl bg-[var(--surface2)] px-4 py-2.5 font-black"
              onClick={() => setSuccessPickOpen(false)}
            >
              盤面で見る
            </button>
            <button
              type="button"
              className="rounded-xl bg-[var(--accent)] px-4 py-2.5 font-black text-[var(--on-accent)]"
              onClick={() => setPlaceConfirm({ kind: "skip" })}
            >
              置かない
            </button>
          </div>
        </div>
      </div>
    );
  };

  const renderSheet = (g: SoloGame) => {
    if (!sheet) return null;
    const p = g.players[sheet.side];
    const card = findInZone(p, sheet.zone, sheet.uid);
    if (!card) return null;
    const stageMember =
      sheet.zone === "stage"
        ? p.stage.find((m) => m?.uid === sheet.uid) ?? null
        : null;
    const energySlot =
      sheet.zone === "energy"
        ? p.energy.find((e) => e.uid === sheet.uid) ?? null
        : null;
    const liveSlot =
      sheet.zone === "liveZone"
        ? p.liveZone.find((s) => s.uid === sheet.uid) ?? null
        : null;
    const underHolder =
      sheet.zone === "under"
        ? p.stage.find((m) =>
            m?.underCards?.some((c) => c.uid === sheet.uid),
          ) ?? null
        : null;
    // エネルギーは種類不問。カード自体は確認しなくてよい。
    const isEnergy = sheet.zone === "energy";
    const sheetAbilities = parsedAbilities(card);
    const sheetActivatedZone =
      sheet.zone === "stage" || sheet.zone === "hand" || sheet.zone === "waiting"
        ? sheet.zone
        : null;
    const opButton = (
      label: string,
      onClick: () => void,
      disabled = false,
    ) => (
      <button
        key={label}
        type="button"
        disabled={disabled}
        onClick={onClick}
        className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold disabled:opacity-40"
      >
        {label}
      </button>
    );
    return (
      <div
        className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center"
        role="dialog"
        aria-modal="true"
        aria-label={isEnergy ? "エネルギーの操作" : `${card.name}の操作`}
        onClick={() => setSheet(null)}
      >
        <div
          className="max-h-[88dvh] w-full max-w-lg overflow-y-auto overflow-x-clip rounded-t-2xl bg-[var(--surface)] p-4 pb-safe sm:rounded-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="sticky -top-4 z-10 -mx-4 -mt-4 mb-3 flex items-center justify-between gap-2 bg-[var(--surface)] px-4 py-3">
            <p className="min-w-0 truncate font-black">
              {isEnergy ? "エネルギー" : card.name}
            </p>
            <button
              type="button"
              aria-label="カード操作を閉じる"
              className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] font-bold"
              onClick={() => setSheet(null)}
            >
              ✕
            </button>
          </div>
          {/* ライブカードは横向きの画像を大きく出し、別ページへ行かなくても確認できるようにする。 */}
          {!isEnergy && card.kind === "ライブ" && (
            <CardImage
              card={card}
              alt={`${card.name}（${card.cardNumber}）`}
              className="mb-3 aspect-[88/63] w-full rounded-lg bg-white object-contain"
            />
          )}
          <div className="flex gap-3">
            <div className={`w-24 shrink-0 ${!isEnergy && card.kind === "ライブ" ? "hidden" : ""}`}>
              {isEnergy ? (
                <span className="flex aspect-[5/7] w-full items-center justify-center rounded-lg bg-[var(--surface2)] p-3">
                  <img src="./icons/energy.png" alt="エネルギー" draggable={false} className="w-full object-contain" />
                </span>
              ) : card.kind === "ライブ" ? (
                <span className="relative block aspect-[5/7] w-full overflow-hidden rounded-lg bg-white [container-type:size]">
                  <CardImage
                    size="small"
                    card={card}
                    alt={`${card.name}（${card.cardNumber}）`}
                    className="absolute left-1/2 top-1/2 aspect-[88/63] object-contain"
                    style={{
                      width: "min(98cqh, 137cqw)",
                      maxWidth: "none",
                      transform: "translate(-50%, -50%) rotate(90deg)",
                    }}
                  />
                </span>
              ) : (
                <CardImage
                  size="small"
                  card={card}
                  alt={`${card.name}（${card.cardNumber}）`}
                  className="aspect-[5/7] w-full rounded-lg bg-white object-contain"
                />
              )}
            </div>
            <div className="min-w-0">
              {!isEnergy && (
                <p className="text-xs font-bold text-[var(--dim)]">
                  {`${SIDE_NAMES[sheet.side]} ・ ${card.kind} ・ ${card.cardNumber}`}
                </p>
              )}
              {!isEnergy && card.text && (
                <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed">
                  {renderCardText(card.text)}
                </p>
              )}
              {!isEnergy && sheetAbilities.length > 0 && (
                <div className="mt-3 space-y-1.5">
                  {sheetAbilities.map((ability) => {
                    const activatedState =
                      ability.triggers.includes("activated") && sheetActivatedZone
                        ? activatedAbilityState(
                            g,
                            sheet.side,
                            sheet.uid,
                            card,
                            sheetActivatedZone,
                            ability,
                          )
                        : null;
                    return (
                      <div key={ability.index} className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                        {!ability.supported && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-black ${
                            ability.supported
                              ? "bg-[var(--good)] text-white"
                              : ability.partial
                                ? "bg-[var(--gold)] text-black"
                                : "bg-[var(--bad)] text-white"
                          }`}
                        >
                          {ability.supported ? "自動処理" : ability.partial ? "一部自動" : "手動補助"}
                        </span>
                        )}
                        {activatedState?.legal && sheetActivatedZone && (
                          <button
                            type="button"
                            className="rounded-full bg-[var(--cyan)] px-3 py-1.5 text-xs font-black text-white"
                            onClick={() => {
                              const target = sheet;
                              setSheet(null);
                              beginAbility(`「${card.name}」【起動】`, () => {
                                const base = historyRef.current.length;
                                if (
                                  apply((x) =>
                                    startActivatedAbility(
                                      x,
                                      target.side,
                                      target.uid,
                                      card,
                                      sheetActivatedZone,
                                      ability.index,
                                    ),
                                  )
                                ) {
                                  activatedBaseRef.current = base;
                                }
                              });
                            }}
                          >
                            この起動能力を使う
                          </button>
                        )}
                        {ability.triggers.includes("activated") &&
                          activatedState &&
                          !activatedState.legal && (
                            <p className="basis-full text-[11px] text-[var(--dim)]">
                              起動不可: {activatedState.reason}
                            </p>
                          )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {stageMember?.enteredFrom === "waiting" && (
            <p className="mt-3 text-xs font-bold text-[var(--dim)]">
              控え室から登場
            </p>
          )}
          {underHolder && (
            <p className="mt-3 text-xs font-bold text-[var(--dim)]">
              {underHolder.card.name}の下に置かれているカード
              {effectMode
                ? "（下のボタンで取り出せます）"
                : "（取り出す場合は「効果処理」をONにしてください）"}
            </p>
          )}
          {stageMember &&
            ((stageMember.underEnergy?.length ?? 0) > 0 ||
              (stageMember.underCards?.length ?? 0) > 0) && (
              <div className="mt-4 border-t border-[var(--border)] pt-3">
                <p className="text-sm font-black">
                  このメンバーの下
                  <span className="ml-2 text-xs font-bold text-[var(--dim)]">
                    {renderCardText("⚡")}エネルギー{stageMember.underEnergy?.length ?? 0}枚・
                    カード{stageMember.underCards?.length ?? 0}枚
                  </span>
                </p>
                {(stageMember.underCards?.length ?? 0) > 0 && (
                  <div className="mt-2 grid grid-cols-4 gap-2">
                    {(stageMember.underCards ?? []).map((under) => (
                      <SoloCardTile
                        key={under.uid}
                        card={under.card}
                        sub={under.card.kind}
                        label={`下のカード「${under.card.name}」の操作`}
                        onClick={() =>
                          setSheet({
                            side: sheet.side,
                            zone: "under",
                            uid: under.uid,
                          })
                        }
                      />
                    ))}
                  </div>
                )}
              </div>
            )}

          {stageMember && effectMode && (
            <div className="mt-4 space-y-3">
              <div>
                <p className="text-sm font-black">ハート一時修正（このターン）</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {HEART_COLORS.map((color, i) => (
                    <span key={color} className="inline-flex items-center gap-1 rounded-full bg-[var(--surface2)] px-1.5 py-1 text-xs font-bold">
                      {renderCardText(HEART_EMOJI[i] ?? "")}
                      <button
                        type="button"
                        aria-label={`${card.name}の${color}ハート修正を減らす`}
                        className="h-7 w-7 rounded-full bg-[var(--surface)] font-black"
                        onClick={() =>
                          apply((x) => {
                            const m = x.players[sheet.side].stage.find((s) => s?.uid === sheet.uid);
                            if (m) m.heartBonus[i] = (m.heartBonus[i] ?? 0) - 1;
                          })
                        }
                      >
                        −
                      </button>
                      {stageMember.heartBonus[i] ?? 0}
                      <button
                        type="button"
                        aria-label={`${card.name}の${color}ハート修正を増やす`}
                        className="h-7 w-7 rounded-full bg-[var(--surface)] font-black"
                        onClick={() =>
                          apply((x) => {
                            const m = x.players[sheet.side].stage.find((s) => s?.uid === sheet.uid);
                            if (m) m.heartBonus[i] = (m.heartBonus[i] ?? 0) + 1;
                          })
                        }
                      >
                        ＋
                      </button>
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-black">ブレード一時修正</span>
                <button
                  type="button"
                  aria-label={`${card.name}のブレード修正を減らす`}
                  className="h-9 w-9 rounded-full border border-[var(--border)] font-black"
                  onClick={() =>
                    apply((x) => {
                      const m = x.players[sheet.side].stage.find((s) => s?.uid === sheet.uid);
                      if (m) m.bladeBonus -= 1;
                    })
                  }
                >
                  −
                </button>
                <span className="font-black">{stageMember.bladeBonus}</span>
                <button
                  type="button"
                  aria-label={`${card.name}のブレード修正を増やす`}
                  className="h-9 w-9 rounded-full border border-[var(--border)] font-black"
                  onClick={() =>
                    apply((x) => {
                      const m = x.players[sheet.side].stage.find((s) => s?.uid === sheet.uid);
                      if (m) m.bladeBonus += 1;
                    })
                  }
                >
                  ＋
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {[0, 1, 2]
                  .filter((area) => p.stage[area]?.uid !== sheet.uid)
                  .map((area) =>
                    opButton(`${AREA_NAMES[area]}へ移動（入替）`, () =>
                      swapStageMember(sheet.side, sheet.uid, area),
                    ),
                  )}
              </div>
            </div>
          )}

          {effectMode && (
            <>
          <p className="mt-4 text-sm font-black">効果処理（カードテキストの処理用）</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {stageMember &&
              opButton(stageMember.wait ? "アクティブにする" : "ウェイトにする", () => {
                apply((x) => {
                  const m = x.players[sheet.side].stage.find((s) => s?.uid === sheet.uid);
                  if (m) {
                    if (m.wait) {
                      recordTurnEvent(x, {
                        type: "activatedMember",
                        side: sheet.side,
                        uid: m.uid,
                        card: m.card,
                      });
                    }
                    m.wait = !m.wait;
                    soloLog(x, `${sideLabel(x, sheet.side)}: 「${card.name}」を${m.wait ? "ウェイト" : "アクティブ"}に（効果処理）`);
                  }
                });
                setSheet(null);
              })}
            {energySlot &&
              opButton(energySlot.wait ? "アクティブにする" : "ウェイトにする", () => {
                apply((x) => {
                  const e = x.players[sheet.side].energy.find((s) => s.uid === sheet.uid);
                  if (e) {
                    if (e.wait) {
                      recordTurnEvent(x, {
                        type: "activatedEnergy",
                        side: sheet.side,
                        uid: e.uid,
                        card: e.card,
                      });
                    }
                    e.wait = !e.wait;
                  }
                });
                setSheet(null);
              })}
            {liveSlot &&
              opButton(liveSlot.faceUp ? "裏向きにする" : "表向きにする", () => {
                apply((x) => {
                  const s = x.players[sheet.side].liveZone.find((v) => v.uid === sheet.uid);
                  if (s) s.faceUp = !s.faceUp;
                });
                setSheet(null);
              })}
            {sheet.zone !== "hand" &&
              sheet.zone !== "success" &&
              card.kind !== "エネルギー" &&
              opButton("手札に加える", () =>
                moveCard(sheet.side, sheet.zone, sheet.uid, "hand", "手札に加えた"),
              )}
            {sheet.zone !== "waiting" &&
              sheet.zone !== "success" &&
              card.kind !== "エネルギー" &&
              opButton("控え室に置く", () =>
                moveCard(sheet.side, sheet.zone, sheet.uid, "waiting", "控え室に置いた"),
              )}
            {(sheet.zone === "waiting" ||
              sheet.zone === "hand" ||
              sheet.zone === "under" ||
              sheet.zone === "deckTop") &&
              card.kind === "メンバー" &&
              [0, 1, 2]
                .filter(
                  (area) =>
                    !p.stage[area] || p.stage[area]?.enteredTurn !== g.turn,
                )
                .map((area) =>
                  opButton(
                    `${AREA_NAMES[area]}に登場させる（効果）${p.stage[area] ? `・${p.stage[area]?.card.name}は控え室へ` : ""}`,
                    () => {
                    apply((x) => {
                      const pp = x.players[sheet.side];
                      const existing = pp.stage[area] ?? null;
                      if (existing && existing.enteredTurn === x.turn) {
                        throw new Error(
                          "このターン登場したメンバーがいるエリアは指定できません",
                        );
                      }
                      const taken = takeFromZone(pp, sheet.zone, sheet.uid);
                      if (!taken) throw new Error("そのカードはもうそこにありません");
                      soloLog(x, `${sideLabel(x, sheet.side)}: 「${card.name}」を${AREA_NAMES[area]}に登場（効果処理）`);
                      enterMemberToStage(x, sheet.side, taken, area, false, {
                        from: sheet.zone,
                      });
                    });
                    setSheet(null);
                    },
                  ),
                )}
            {sheet.zone !== "deckTop" &&
              sheet.zone !== "success" &&
              card.kind !== "エネルギー" &&
              opButton("デッキの一番上に置く", () =>
                moveCard(sheet.side, sheet.zone, sheet.uid, "deckTop", "デッキの一番上に置いた"),
              )}
            {sheet.zone !== "success" &&
              card.kind !== "エネルギー" &&
              opButton("デッキの一番下に置く", () =>
                moveCard(sheet.side, sheet.zone, sheet.uid, "deckBottom", "デッキの一番下に置いた"),
              )}
            {sheet.zone !== "liveZone" &&
              sheet.zone !== "success" &&
              card.kind !== "エネルギー" &&
              p.liveZone.length < 3 &&
              opButton("ライブ置き場に裏向きで置く", () =>
                moveCard(sheet.side, sheet.zone, sheet.uid, "liveFaceDown", "ライブ置き場に裏向きで置いた"),
              )}
            {sheet.zone === "energy" &&
              opButton("エネルギーデッキに戻す", () =>
                moveCard(sheet.side, sheet.zone, sheet.uid, "energyDeck", "エネルギーデッキに戻した"),
              )}
            {sheet.zone !== "stage" &&
              sheet.zone !== "success" &&
              p.stage.map((holder, area) =>
                holder && holder.uid !== underHolder?.uid
                  ? opButton(
                      `${AREA_NAMES[area]}の${holder.card.name}の下に置く`,
                      () =>
                        putUnderMember(
                          sheet.side,
                          sheet.zone,
                          sheet.uid,
                          holder.uid,
                        ),
                    )
                  : null,
              )}
            {stageMember &&
              opButton(
                "エネルギーデッキから下へ1枚",
                () => manualEnergyUnder(sheet.side, sheet.uid, "energyDeck"),
                p.energyDeck.length === 0,
              )}
            {stageMember &&
              opButton(
                "エネルギー置き場から下へ1枚",
                () => manualEnergyUnder(sheet.side, sheet.uid, "energyArea"),
                p.energy.length === 0,
              )}
            {stageMember &&
              (stageMember.underEnergy?.length ?? 0) > 0 &&
              opButton("下のエネルギーを置き場へ戻す（アクティブ）", () =>
                manualUnderEnergyOut(sheet.side, sheet.uid, "energyAreaActive"),
              )}
            {stageMember &&
              (stageMember.underEnergy?.length ?? 0) > 0 &&
              opButton("下のエネルギーを置き場へ戻す（ウェイト）", () =>
                manualUnderEnergyOut(sheet.side, sheet.uid, "energyAreaWait"),
              )}
            {stageMember &&
              (stageMember.underEnergy?.length ?? 0) > 0 &&
              opButton("下のエネルギーをエネルギーデッキへ戻す", () =>
                manualUnderEnergyOut(sheet.side, sheet.uid, "energyDeck"),
              )}
            {!isEnergy &&
              opButton("カード詳細を見る", () => {
                setSheet(null);
                onOpenCard(card.id);
              })}
          </div>
            </>
          )}
          {!effectMode && !isEnergy && (
            <div className="mt-3 flex flex-wrap gap-2">
              {opButton("カード詳細を見る", () => {
                setSheet(null);
                onOpenCard(card.id);
              })}
            </div>
          )}
          <button
            type="button"
            className="sticky bottom-0 mt-4 w-full rounded-xl bg-[var(--surface2)] py-2.5 font-black"
            onClick={() => setSheet(null)}
          >
            閉じる
          </button>
        </div>
      </div>
    );
  };

  const renderAssist = (g: SoloGame) => {
    if (!showAssist || !effectMode) return null;
    const side = assistSide;
    const p = g.players[side];
    const btn = (
      label: string,
      fn: (x: SoloGame) => void,
      disabled = false,
    ) => (
      <button
        key={label}
        type="button"
        disabled={disabled}
        className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold disabled:opacity-40"
        onClick={() => apply(fn)}
      >
        {label}
      </button>
    );
    const canCheerExtra =
      g.phase === "performance" &&
      side === g.actor &&
      (g.perfStep === "liveStart" || g.perfStep === "cheer");
    const openPeek = (count: number) => {
      // デッキ上を見る指示で枚数が足りない場合は先にリフレッシュ（10.2.2.2）。
      apply((x) => {
        const pp = x.players[side];
        if (pp.deck.length < count && pp.waiting.length > 0) {
          pp.deck = [...pp.deck, ...shuffle(pp.waiting)];
          pp.waiting = [];
          soloLog(x, `${sideLabel(x, side)}: デッキ上を見る前にリフレッシュ`);
        }
      });
      setShowAssist(false);
      setPeek({ side, count });
    };
    return (
      <div
        className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center"
        role="dialog"
        aria-modal="true"
        aria-label="効果処理"
        onClick={() => setShowAssist(false)}
      >
      <section
        aria-label="効果処理"
        className="max-h-[88dvh] w-full max-w-lg overflow-y-auto overflow-x-clip rounded-t-2xl bg-[var(--surface)] p-4 pb-safe sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky -top-4 z-10 -mx-4 -mt-4 flex flex-wrap items-center gap-2 bg-[var(--surface)] px-4 py-3">
          <h3 className="font-black">効果処理</h3>
          <button
            type="button"
            aria-label="効果処理を閉じる"
            className="ml-auto h-9 w-9 shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] font-bold"
            onClick={() => setShowAssist(false)}
          >
            ✕
          </button>
          <span className="text-xs text-[var(--dim)]">カードテキストの効果を処理するときだけ使ってください。対象:</span>
          {([0, 1] as Side[]).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={assistSide === s}
              onClick={() => setAssistSide(s)}
              className={`rounded-full px-3 py-1.5 text-sm font-black ${
                assistSide === s
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "border border-[var(--border)]"
              }`}
            >
              {SIDE_NAMES[s]}
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {btn("1枚ドロー", (x) => {
            if (x.players[side].deck.length + x.players[side].waiting.length === 0) {
              throw new Error("デッキも控え室も空でドローできません");
            }
            drawCards(x, side, 1, "効果処理");
          })}
          {btn("2枚ドロー", (x) => {
            if (x.players[side].deck.length + x.players[side].waiting.length === 0) {
              throw new Error("デッキも控え室も空でドローできません");
            }
            drawCards(x, side, 2, "効果処理");
          })}
          <button type="button" className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold" onClick={() => openPeek(3)}>
            デッキ上3枚を見る
          </button>
          <button type="button" className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold" onClick={() => openPeek(5)}>
            デッキ上5枚を見る
          </button>
          {btn("デッキをシャッフル", (x) => {
            x.players[side].deck = shuffle(x.players[side].deck);
            soloLog(x, `${sideLabel(x, side)}: デッキをシャッフル（効果処理）`);
          })}
          {btn("エネルギー+1（アクティブ）", (x) => {
            const placed = placeEnergy(x, side, 1, false);
            if (placed === 0) throw new Error("エネルギーデッキが空です");
            soloLog(x, `${sideLabel(x, side)}: エネルギーを${placed}枚アクティブで追加（効果処理）`);
          }, p.energyDeck.length === 0)}
          {btn("エネルギー+1（ウェイト）", (x) => {
            const placed = placeEnergy(x, side, 1, true);
            if (placed === 0) throw new Error("エネルギーデッキが空です");
            soloLog(x, `${sideLabel(x, side)}: エネルギーを${placed}枚ウェイトで追加（効果処理）`);
          }, p.energyDeck.length === 0)}
          {btn("全エネルギーアクティブ化", (x) => {
            for (const e of x.players[side].energy) {
              if (e.wait) {
                recordTurnEvent(x, {
                  type: "activatedEnergy",
                  side,
                  uid: e.uid,
                  card: e.card,
                });
              }
              e.wait = false;
            }
            soloLog(x, `${sideLabel(x, side)}: 全エネルギーをアクティブに（効果処理）`);
          })}
          {btn("追加エール1枚", (x) => cheerExtra(x, side), !canCheerExtra)}
        </div>
        <div className="mt-3">
          <p className="text-sm font-black">メンバーの下（下敷き）</p>
          <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
            カードを下に敷く場合は、そのカードをタップして「〜の下に置く」を選んでください。下のカードを取り出す場合は、メンバーをタップして下のカード一覧から選んでください。
          </p>
          {p.stage.every((m) => !m) ? (
            <p className="mt-1 text-xs text-[var(--dim)]">
              ステージにメンバーがいません
            </p>
          ) : (
            <div className="mt-2 space-y-2">
              {p.stage.map((member, area) =>
                member ? (
                  <div
                    key={member.uid}
                    className="rounded-xl bg-[var(--surface2)] px-3 py-2"
                  >
                    <p className="text-sm font-black">
                      {AREA_NAMES[area]} {member.card.name}
                      <span className="ml-2 text-xs font-bold text-[var(--dim)]">
                        {renderCardText(`⚡×${member.underEnergy?.length ?? 0}`)}・下×
                        {member.underCards?.length ?? 0}
                        {(member.underCards?.length ?? 0) > 0 &&
                          `（${(member.underCards ?? []).map((c) => c.card.name).join("、")}）`}
                      </span>
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        disabled={p.energyDeck.length === 0}
                        className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold disabled:opacity-40"
                        onClick={() =>
                          manualEnergyUnder(side, member.uid, "energyDeck")
                        }
                      >
                        エネルギーデッキから下へ1枚
                      </button>
                      <button
                        type="button"
                        disabled={p.energy.length === 0}
                        className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold disabled:opacity-40"
                        onClick={() =>
                          manualEnergyUnder(side, member.uid, "energyArea")
                        }
                      >
                        エネルギー置き場から下へ1枚
                      </button>
                      {(member.underEnergy?.length ?? 0) > 0 && (
                        <>
                          <button
                            type="button"
                            className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold"
                            onClick={() =>
                              manualUnderEnergyOut(
                                side,
                                member.uid,
                                "energyAreaActive",
                              )
                            }
                          >
                            下のエネルギーを置き場へ（アクティブ）
                          </button>
                          <button
                            type="button"
                            className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold"
                            onClick={() =>
                              manualUnderEnergyOut(
                                side,
                                member.uid,
                                "energyDeck",
                              )
                            }
                          >
                            下のエネルギーをエネルギーデッキへ
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ) : null,
              )}
            </div>
          )}
        </div>
        <div className="mt-3">
          <p className="text-sm font-black">
            所有ハート一時修正（{SIDE_NAMES[side]}・このターン）: {heartsText(p.heartBonus)}
          </p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {HEART_COLORS.map((color, i) => (
              <span key={color} className="inline-flex items-center gap-1 rounded-full bg-[var(--surface2)] px-1.5 py-1 text-xs font-bold">
                {renderCardText(HEART_EMOJI[i] ?? "")}
                <button
                  type="button"
                  aria-label={`${SIDE_NAMES[side]}の${color}ハート修正を減らす`}
                  className="h-7 w-7 rounded-full bg-[var(--surface)] font-black"
                  onClick={() =>
                    apply((x) => {
                      const pp = x.players[side];
                      pp.heartBonus[i] = (pp.heartBonus[i] ?? 0) - 1;
                    })
                  }
                >
                  −
                </button>
                {p.heartBonus[i] ?? 0}
                <button
                  type="button"
                  aria-label={`${SIDE_NAMES[side]}の${color}ハート修正を増やす`}
                  className="h-7 w-7 rounded-full bg-[var(--surface)] font-black"
                  onClick={() =>
                    apply((x) => {
                      const pp = x.players[side];
                      pp.heartBonus[i] = (pp.heartBonus[i] ?? 0) + 1;
                    })
                  }
                >
                  ＋
                </button>
              </span>
            ))}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-sm font-black">スコア一時修正（{SIDE_NAMES[side]}）</span>
          <button
            type="button"
            aria-label={`${SIDE_NAMES[side]}のスコア修正を減らす`}
            className="h-9 w-9 rounded-full border border-[var(--border)] font-black"
            onClick={() => apply((x) => { x.players[side].scoreBonus -= 1; })}
          >
            −
          </button>
          <span className="font-black">{p.scoreBonus}</span>
          <button
            type="button"
            aria-label={`${SIDE_NAMES[side]}のスコア修正を増やす`}
            className="h-9 w-9 rounded-full border border-[var(--border)] font-black"
            onClick={() => apply((x) => { x.players[side].scoreBonus += 1; })}
          >
            ＋
          </button>
        </div>
        {!canCheerExtra && (
          <p className="mt-2 text-xs text-[var(--dim)]">
            追加エールは自分のパフォーマンス中（ライブ公開後）にだけ行えます。
          </p>
        )}
        <button
          type="button"
          className="sticky bottom-0 mt-4 w-full rounded-xl bg-[var(--surface2)] py-2.5 font-black"
          onClick={() => setShowAssist(false)}
        >
          閉じる
        </button>
      </section>
      </div>
    );
  };

  // エールでめくれたカードは画面中央に出す。詳細はボタンから確認する。
  const renderCheerCenter = (g: SoloGame) => {
    if (cheerCenterSide === null) return null;
    const side = cheerCenterSide;
    const p = g.players[side];
    if (p.cheer.length === 0) return null;
    const cols =
      p.cheer.length <= 3
        ? "grid-cols-3"
        : p.cheer.length <= 8
          ? "grid-cols-4"
          : "grid-cols-5";
    return (
      <div
        className="fixed inset-0 z-30 flex items-center justify-center bg-black/60 p-3"
        role="dialog"
        aria-modal="true"
        aria-label={`${SIDE_NAMES[side]}のエールでめくれたカード${p.cheer.length}枚`}
        onClick={() => setCheerCenterSide(null)}
      >
        <section
          aria-label="エールでめくれたカード"
          className="max-h-[88dvh] w-full max-w-lg overflow-y-auto overflow-x-clip rounded-2xl bg-[var(--surface)] p-3 shadow-2xl ring-1 ring-[var(--border)]"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="sticky -top-3 z-10 -mx-3 -mt-3 flex items-center justify-between gap-2 bg-[var(--surface)] px-3 py-2.5">
            <p className="min-w-0 truncate font-black">
              {sideLabel(g, side)}のエール（{p.cheer.length}枚）
            </p>
            <button
              type="button"
              aria-label="エール表示を閉じる"
              className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] font-bold"
              onClick={() => setCheerCenterSide(null)}
            >
              ✕
            </button>
          </div>
          <div className={`mt-2 grid ${cols} gap-1.5`}>
            {p.cheer.map((c) => (
              <div key={c.uid} className="relative aspect-[5/7] min-w-0">
                <SoloCardTile
                  fill
                  card={c.card}
                  label={`エールでめくれた${c.card.name}の操作`}
                  onClick={() => setSheet({ side, zone: "cheer", uid: c.uid })}
                />
              </div>
            ))}
          </div>
          <div className="sticky bottom-0 mt-3 flex justify-end gap-2 bg-[var(--surface)] py-2">
            <button
              type="button"
              className="flex-1 rounded-xl bg-[var(--accent)] px-3 py-2.5 font-black text-[var(--on-accent)]"
              onClick={() => setListZone({ side, zone: "cheer" })}
            >
              詳細を確認
            </button>
            <button
              type="button"
              className="flex-1 rounded-xl bg-[var(--surface2)] px-3 py-2.5 font-black"
              onClick={() => setCheerCenterSide(null)}
            >
              閉じる
            </button>
          </div>
        </section>
      </div>
    );
  };

  const renderListModal = (g: SoloGame) => {
    if (!listZone) return null;
    const p = g.players[listZone.side];
    const list =
      listZone.zone === "waiting"
        ? p.waiting
        : listZone.zone === "cheer"
          ? p.cheer
          : listZone.zone === "deck"
            ? // 山札の中身（並び順はわからないよう、カード番号順に並べる）。
              [...p.deck].sort((a, b) => a.card.cardNumber.localeCompare(b.card.cardNumber))
            : p.success;
    const zoneLabel =
      listZone.zone === "cheer"
        ? "エールでめくれたカード"
        : listZone.zone === "success"
          ? "成功ライブ"
          : listZone.zone === "deck"
            ? "山札の中身（順番は伏せています）"
            : "控え室";
    return (
      <div
        className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center"
        role="dialog"
        aria-modal="true"
        aria-label={`${SIDE_NAMES[listZone.side]}の${zoneLabel}`}
        onClick={() => setListZone(null)}
      >
        <div
          className="max-h-[88dvh] w-full max-w-2xl overflow-y-auto overflow-x-clip rounded-t-2xl bg-[var(--surface)] p-4 pb-safe sm:rounded-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="sticky -top-4 z-10 -mx-4 -mt-4 flex items-center justify-between gap-2 bg-[var(--surface)] px-4 py-3">
            <p className="min-w-0 truncate font-black">
              {SIDE_NAMES[listZone.side]}の{zoneLabel}（{list.length}枚）
            </p>
            <button
              type="button"
              aria-label={`${zoneLabel}一覧を閉じる`}
              className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] font-bold"
              onClick={() => setListZone(null)}
            >
              ✕
            </button>
          </div>
          {listZone.zone === "deck" && list.length > 0 && (
            // 山札に残っているカードのブレードハート内訳（エールの見込みの目安）。
            <div className="mt-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2">
              <BladeHeartChipRow
                scope="山札"
                entries={list.map((c) => ({ card: c.card, count: 1 }))}
              />
            </div>
          )}
          <SoloCardPager
            label={zoneLabel}
            items={list.map((c) => (
              <SoloCardTile
                key={c.uid}
                card={c.card}
                label={`${zoneLabel}の${c.card.name}の操作`}
                onClick={() => {
                  if (listZone.zone === "deck") {
                    // 山札の中身は見るだけ（カード詳細を開く）。
                    onOpenCard(c.card.id);
                    return;
                  }
                  setListZone(null);
                  setSheet({ side: listZone.side, zone: listZone.zone, uid: c.uid });
                }}
              />
            ))}
          />
          {list.length === 0 && (
            <p className="mt-2 text-sm text-[var(--dim)]">{zoneLabel}は空です</p>
          )}
          <button type="button" className="sticky bottom-0 mt-4 w-full rounded-xl bg-[var(--surface2)] py-2.5 font-black" onClick={() => setListZone(null)}>
            閉じる
          </button>
        </div>
      </div>
    );
  };

  const renderPeek = (g: SoloGame) => {
    if (!peek) return null;
    const p = g.players[peek.side];
    const top = p.deck.slice(0, peek.count);
    return (
      <div
        className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center"
        role="dialog"
        aria-modal="true"
        aria-label={`${SIDE_NAMES[peek.side]}のデッキ上${peek.count}枚`}
        onClick={() => setPeek(null)}
      >
        <div
          className="max-h-[88dvh] w-full max-w-2xl overflow-y-auto overflow-x-clip rounded-t-2xl bg-[var(--surface)] p-4 pb-safe sm:rounded-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="sticky -top-4 z-10 -mx-4 -mt-4 flex items-center justify-between gap-2 bg-[var(--surface)] px-4 py-3">
            <p className="min-w-0 truncate font-black">
              {SIDE_NAMES[peek.side]}のデッキ上{top.length}枚（左が一番上）
            </p>
            <button
              type="button"
              aria-label="デッキ上確認を閉じる"
              className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] font-bold"
              onClick={() => setPeek(null)}
            >
              ✕
            </button>
          </div>
          <p className="mt-1 text-xs text-[var(--dim)]">
            効果で手札に加える・控え室に置く・デッキ下に置く場合はタップしてください。閉じれば順番はそのままです。
          </p>
          <SoloCardPager
            label="デッキ上のカード"
            items={top.map((c, i) => (
              <SoloCardTile
                key={c.uid}
                card={c.card}
                badge={`${i + 1}枚目`}
                label={`デッキ上${i + 1}枚目の${c.card.name}の操作`}
                onClick={() => setSheet({ side: peek.side, zone: "deckTop", uid: c.uid })}
              />
            ))}
          />
          {top.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">デッキは空です</p>}
          <button type="button" className="sticky bottom-0 mt-4 w-full rounded-xl bg-[var(--surface2)] py-2.5 font-black" onClick={() => setPeek(null)}>
            閉じる（順番はそのまま）
          </button>
        </div>
      </div>
    );
  };

  // ---------------------------------------------------------------------------
  // エディターのシミュレーション。画面が固まらないよう、少しずつ（1回に50回ずつ）回す。
  // ---------------------------------------------------------------------------
  const EDITOR_SIM_RUNS = 1000;
  const runEditorSim = (
    g: SoloGame,
    onProgress: (summary: CheerSummary, done: boolean) => void,
    isCancelled: () => boolean,
  ) => {
    let base: SoloGame;
    try {
      base = editorSimBase(g);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
      return;
    }
    const summary = emptyCheerSummary();
    const step = () => {
      if (isCancelled()) return;
      const until = Math.min(EDITOR_SIM_RUNS, summary.runs + 50);
      try {
        while (summary.runs < until) addCheerRun(summary, editorRunCheerOnce(base), base.players[0]);
      } catch (e) {
        setNotice(e instanceof Error ? e.message : String(e));
        onProgress({ ...summary }, true);
        return;
      }
      const done = summary.runs >= EDITOR_SIM_RUNS;
      onProgress({ ...summary, colorFails: [...summary.colorFails], unsupported: [...summary.unsupported] }, done);
      if (!done) window.setTimeout(step, 0);
    };
    window.setTimeout(step, 0);
  };
  const edSummaryTokenRef = useRef(0);
  const editorStartSummary = (g: SoloGame) => {
    const key = editorBoardKey(g);
    const token = (edSummaryTokenRef.current += 1);
    setEdSummary({ key, summary: emptyCheerSummary(), done: false });
    setEdSummaryOpen(true);
    runEditorSim(
      g,
      (summary, done) => setEdSummary({ key, summary, done }),
      () => edSummaryTokenRef.current !== token,
    );
  };
  // エールで結果が変わる効果があるときは、盤面が変わるたびに成功率をシミュレーションで出し直す。
  const edAutoKey = game?.editor ? editorBoardKey(game) : null;
  const edAutoNeeds = game?.editor ? editorOddsOf(game).needsSim && editorOddsOf(game).hasLive : false;
  useEffect(() => {
    const g = gameRef.current;
    if (!g?.editor || !edAutoKey || !edAutoNeeds) return;
    let cancelled = false;
    // 連続で動かしている間は待ち、止まってから計算する。
    const timer = window.setTimeout(() => {
      runEditorSim(
        g,
        (summary, done) => {
          if (!cancelled) setEdAutoSim({ key: edAutoKey, summary, done });
        },
        () => cancelled,
      );
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edAutoKey, edAutoNeeds]);

  // ---------------------------------------------------------------------------
  // エディターモードの画面（盤面づくり）。見た目は一人回しの盤面と同じ部品を使う。
  // ---------------------------------------------------------------------------
  const editorCardOf = (g: SoloGame, uid: number): Card | null => {
    const p = g.players[0];
    for (const list of [p.deck, p.hand, p.waiting, p.success]) {
      const hit = list.find((c) => c.uid === uid);
      if (hit) return hit.card;
    }
    const live = p.liveZone.find((s) => s.uid === uid);
    if (live) return live.card;
    for (const m of p.stage) {
      if (!m) continue;
      if (m.uid === uid) return m.card;
      const under = m.underCards?.find((c) => c.uid === uid);
      if (under) return under.card;
    }
    return null;
  };

  /** 選んでいるカードを置く（置けたら選択を外す）。 */
  const editorPlaceSelected = (dest: EditorSpot) => {
    if (edSels.length === 0) return;
    if (edSels.length === 1) {
      editorPlaceCard(edSels[0] as number, dest);
      return;
    }
    const uids = [...edSels];
    if (apply((x) => editorPlaceMany(x, uids, dest))) {
      setEdSels([]);
      setEdSwap(null);
    }
  };
  /** 選択に追加／外す（Ctrl・⌘・Shiftを押しながらのクリック）。 */
  const editorToggleSelect = (uid: number) => {
    setEdSels((cur) => (cur.includes(uid) ? cur.filter((u) => u !== uid) : [...cur, uid]));
    const card = game ? editorCardOf(game, uid) : null;
    if (card) setInspectCardId(card.id);
  };
  const editorPlaceCard = (uid: number, dest: EditorSpot) => {
    if (apply((x) => editorPlace(x, uid, dest))) {
      setEdSel(null);
      setEdSwap(null);
    }
  };

  /** カードをタップ: 何も選んでいなければ選ぶ。選んでいればその場所へ置く。 */
  const editorTapCard = (uid: number, spot: EditorSpot) => {
    if (edMultiKeyRef.current) {
      editorToggleSelect(uid);
      return;
    }
    if (edSels.length === 0) {
      // ステージのメンバーとライブカードは、数値（ハート・ブレード）の小窓を開く。
      if (spot.kind === "stage" || spot.kind === "liveZone") {
        setEdStatsUid(uid);
        const card = game ? editorCardOf(game, uid) : null;
        if (card) setInspectCardId(card.id);
        return;
      }
      editorToggleSelect(uid);
      return;
    }
    if (edSels.includes(uid)) {
      setEdSels((cur) => cur.filter((u) => u !== uid));
      return;
    }
    editorPlaceSelected(spot);
  };

  /** 成功率（エールで結果が変わる効果があるときはシミュレーションの値）。 */
  const editorOddsLine = (g: SoloGame) => {
    const odds = editorOddsOf(g);
    const key = editorBoardKey(g);
    const sim = edAutoSim && edAutoSim.key === key ? edAutoSim : null;
    let chance = odds.chance;
    let approx = false;
    if (odds.needsSim && odds.hasLive) {
      chance = sim && sim.summary.runs > 0 ? sim.summary.successes / sim.summary.runs : null;
      approx = true;
    }
    const text =
      chance === null
        ? odds.needsSim && odds.hasLive
          ? "計算中…"
          : "--%"
        : `${approx ? "約" : ""}${(chance * 100).toFixed(1)}%`;
    return { odds, text, approx, sim };
  };

  /** 所持ハート・必要ハート・不足を並べた表。 */
  const editorHeartTable = (g: SoloGame, compact: boolean) => {
    const owned = ownedHeartsOf(g, 0);
    const players = [...g.players] as SoloGame["players"];
    players[0] = { ...g.players[0], liveZone: g.players[0].liveZone.map((s) => ({ ...s, faceUp: true })) };
    const required = requiredHeartsOf({ ...g, players }, 0);
    const short = heartShortOf(owned, required);
    const cols = [1, 2, 3, 4, 5, 6].filter((i) => (owned.hearts[i] ?? 0) > 0 || (required[i] ?? 0) > 0);
    const cell = compact ? "px-0.5 text-[10px]" : "px-1 text-xs";
    return (
      <table className="w-full border-collapse text-center font-orb leading-tight" aria-label="ハートの集計">
        <thead>
          <tr>
            <th className={`${cell} text-left font-black`} />
            {cols.map((i) => (
              <th key={i} className={cell}>
                {renderCardText(HEART_EMOJI[i] ?? "")}
              </th>
            ))}
            <th className={cell}>{renderCardText("🌈")}</th>
            <th className={`${cell} font-black`}>無</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th className={`${cell} text-left font-black`}>所持</th>
            {cols.map((i) => (
              <td key={i} className={cell}>
                {owned.hearts[i] ?? 0}
              </td>
            ))}
            <td className={cell}>{owned.all}</td>
            <td className={cell}>-</td>
          </tr>
          <tr>
            <th className={`${cell} text-left font-black`}>必要</th>
            {cols.map((i) => (
              <td key={i} className={`${cell} ${(short.colors[i] ?? 0) > 0 ? "font-black text-[var(--bad)]" : ""}`}>
                {required[i] ?? 0}
              </td>
            ))}
            <td className={cell}>-</td>
            <td className={cell}>{required[0] ?? 0}</td>
          </tr>
        </tbody>
      </table>
    );
  };

  /** 成功率の枠（PCは右上、スマホは上の段）。 */
  const editorProbaPanel = (g: SoloGame, compact: boolean) => {
    const { odds, text, approx } = editorOddsLine(g);
    return (
      <section
        aria-label="ライブ成功率"
        className={`flex min-h-0 flex-col overflow-hidden border-2 border-dashed border-[var(--cyan)] bg-white/80 ${compact ? "justify-center gap-0.5 px-1.5 py-1" : "gap-1.5 p-3"}`}
      >
        <p className={`flex min-w-0 items-center gap-1.5 font-black leading-none ${compact ? "text-[11px]" : "text-xs"}`}>
          成功率
          <span className="font-orb text-[var(--dim)]">
            エール{odds.blades}枚・山札{odds.deck}
          </span>
        </p>
        <p className="flex min-w-0 items-baseline gap-2 leading-none">
          <span className={`font-orb ${compact ? "text-base" : "text-2xl"}`} aria-live="polite">
            {text}
          </span>
          {approx && !compact && <span className="text-[10px] font-bold text-[var(--dim)]">1000回の結果</span>}
        </p>
        {!odds.hasLive && (
          <p className={`min-w-0 font-bold leading-tight text-[var(--dim)] ${compact ? "text-[10px]" : "text-[11px]"}`}>
            ライブを置くと計算します
          </p>
        )}
        {odds.cheerEffects.length > 0 && !compact && (
          <p className="min-w-0 text-[11px] font-bold leading-tight text-[var(--cyan-ink)]" title={odds.cheerEffects.join("・")}>
            エールで変わる効果も計算：{odds.cheerEffects.map((n) => `「${n}」`).join("")}
          </p>
        )}
        {!compact && odds.hasLive && editorHeartTable(g, false)}
      </section>
    );
  };

  /** 置き場所の上に出す「ここに置く」ボタン（カードを選んでいるときだけ）。 */
  const editorDropButton = (dest: EditorSpot, className = "") =>
    edSel === null ? null : (
      <button
        type="button"
        aria-label={`選んだカードを${editorSpotLabel(dest)}に置く`}
        onClick={() => editorPlaceSelected(dest)}
        className={`z-20 min-h-0 bg-[var(--accent)] px-2 py-1 text-[11px] font-black leading-none text-[var(--on-accent)] shadow ${className}`}
      >
        ＋ここに置く
      </button>
    );

  const editorStepper = (
    label: string,
    value: number,
    onChange: (next: number) => void,
    min: number,
    max: number,
    small: boolean | "tiny" = false,
  ) => (
    <span className={`inline-flex shrink-0 items-center ${small === "tiny" ? "gap-0.5" : "gap-1"}`}>
      <span className={`font-black ${small === "tiny" ? "text-[10px]" : small ? "text-[11px]" : "text-sm"}`}>{label}</span>
      <button
        type="button"
        aria-label={`${label}を1減らす`}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
        className={`${small === "tiny" ? "h-11 w-6" : small ? "h-8 w-8" : "h-9 w-9"} min-h-0 border border-[var(--border)] bg-white font-black disabled:opacity-40`}
      >
        −
      </button>
      <span className={`font-orb ${small === "tiny" ? "min-w-[1.3em]" : "min-w-[1.5em]"} text-center ${small ? "text-sm" : "text-lg"}`} aria-label={`${label} ${value}`}>
        {value}
      </span>
      <button
        type="button"
        aria-label={`${label}を1増やす`}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
        className={`${small === "tiny" ? "h-11 w-6" : small ? "h-8 w-8" : "h-9 w-9"} min-h-0 border border-[var(--border)] bg-white font-black disabled:opacity-40`}
      >
        ＋
      </button>
    </span>
  );

  const editorEnergyControls = (g: SoloGame, small: false | "tiny") => {
    const p = g.players[0];
    const total = p.energy.length;
    const waits = p.energy.filter((e) => e.wait).length;
    const pool = p.energy.length + p.energyDeck.length;
    return (
      <>
        {editorStepper(small ? "エネ" : "エネルギー", total, (n) => apply((x) => editorSetEnergy(x, n, Math.min(waits, n))), 0, pool, small)}
        {editorStepper(small ? "ウェイト" : "うちウェイト", waits, (n) => apply((x) => editorSetEnergy(x, total, n)), 0, total, small)}
      </>
    );
  };

  /** 未配置のカード（＝山札）。同じカードはまとめて「×枚数」で出す。 */
  const editorUnplacedGroups = (g: SoloGame) => {
    const p = g.players[0];
    const fixed = new Set(p.deck.slice(0, g.editor?.fixedTop ?? 0).map((c) => c.uid));
    const groups = new Map<number, { card: Card; uids: number[] }>();
    for (const c of p.deck) {
      const group = groups.get(c.card.id) ?? { card: c.card, uids: [] };
      group.uids.push(c.uid);
      groups.set(c.card.id, group);
    }
    return [...groups.values()]
      .map((group) => ({
        ...group,
        // 上に固定したカードは最後に選ばれるようにする。
        uids: [...group.uids.filter((u) => !fixed.has(u)), ...group.uids.filter((u) => fixed.has(u))],
      }))
      .sort((a, b) =>
        a.card.kind === b.card.kind
          ? a.card.cardNumber.localeCompare(b.card.cardNumber)
          : a.card.kind === "メンバー"
            ? -1
            : b.card.kind === "メンバー"
              ? 1
              : a.card.kind.localeCompare(b.card.kind),
      );
  };

  const editorUnplacedTile = (group: { card: Card; uids: number[] }, tall: boolean) => {
    const pickedCount = group.uids.filter((u) => edSels.includes(u)).length;
    const selected = pickedCount > 0;
    return (
      <div
        key={group.card.id}
        className={`relative shrink-0 [container-type:size] ${tall ? "h-[112px] w-[80px]" : "h-[84px] w-[60px] [@media(max-height:660px)]:h-[66px] [@media(max-height:660px)]:w-[47px]"}`}
        {...(group.uids[0] !== undefined ? dragProps("unplaced", group.uids[0], tall ? "y" : "x") : {})}
      >
        <SoloCardTile
          fill
          card={group.card}
          selected={selected}
          badge={selected ? `選択${pickedCount}/${group.uids.length}` : `×${group.uids.length}`}
          onLongPress={() => onOpenCard(group.card.id)}
          label={`未配置の${group.card.name}（${group.uids.length}枚）${
            pickedCount >= group.uids.length ? "の選択を外す" : selected ? "をもう1枚選ぶ" : "を選ぶ"
          }`}
          onClick={() => {
            setInspectCardId(group.card.id);
            // 押すたびに同じカードをもう1枚選ぶ。全部選んだ状態で押すと、そのカードの選択を外す。
            if (pickedCount >= group.uids.length) {
              setEdSels((cur) => cur.filter((u) => !group.uids.includes(u)));
              return;
            }
            const next = group.uids.find((u) => !edSels.includes(u));
            if (next === undefined) return;
            setEdSels((cur) => [...cur, next]);
          }}
        />
      </div>
    );
  };

  /** 選んでいるカードの説明と、選択中にできる操作。 */
  const editorSelectionBar = (g: SoloGame) => {
    if (edSel === null) return null;
    const card = editorCardOf(g, edSel);
    const spot = editorLocate(g, edSel);
    if (!card || !spot) return null;
    const many = edSels.length > 1;
    const holder = !many && spot.kind === "stage" ? g.players[0].stage[spot.area] : null;
    const anyPlaced = edSels.some((u) => editorLocate(g, u)?.kind !== "unplaced");
    return (
      <>
        <p className="min-w-0 flex-1 truncate text-xs leading-snug">
          {many ? (
            <strong title={edSels.map((u) => editorCardOf(g, u)?.name ?? "").join("・")}>
              {edSels.length}枚を選択中
            </strong>
          ) : (
            <>
              <strong>「{card.name}」</strong>（{editorSpotLabel(spot)}）を選択中
            </>
          )}
          ：置き場所をクリック（Ctrl＋クリックで追加）
        </p>
        {(holder?.underCards ?? []).map((u) => (
          <button
            key={u.uid}
            type="button"
            className={subButtonClass}
            onClick={() => setEdSel(u.uid)}
            aria-label={`下にある${u.card.name}を選ぶ`}
          >
            下: {u.card.name}
          </button>
        ))}
        {anyPlaced && (
          <button type="button" className={subButtonClass} onClick={() => editorPlaceSelected({ kind: "unplaced" })}>
            未配置に戻す
          </button>
        )}
        <button type="button" className={subButtonClass} onClick={() => setEdSels([])}>
          選択をやめる
        </button>
      </>
    );
  };

  /** 盤面づくりの操作ボタン（補正・全部片付ける・シミュレーション）。 */
  const editorSetupButtons = (g: SoloGame) => {
    const hasLive = g.players[0].liveZone.length > 0;
    return (
      <>
        <p className="min-w-0 flex-1 truncate text-xs leading-snug text-[var(--dim)]">
          {hasLive ? "" : "カードを枠へドラッグ"}
        </p>
        <button type="button" className={subButtonClass} onClick={() => setEdAdjustOpen(true)}>
          補正
        </button>
        <button
          type="button"
          className={subButtonClass}
          onClick={() => {
            setEdSel(null);
            apply((x) => editorClearAll(x));
          }}
        >
          片付ける
        </button>
        <button
          type="button"
          className={subButtonClass}
          disabled={!hasLive}
          onClick={() => {
            setEdSels([]);
            editorStartSummary(g);
          }}
        >
          1000回シミュレーション
        </button>
        <button
          type="button"
          className={`${primaryButtonClass} penlight`}
          disabled={!hasLive}
          onClick={() => {
            setEdSels([]);
            try {
              setEdTrialRun(editorRunCheerOnce(editorSimBase(g)));
            } catch (e) {
              setNotice(e instanceof Error ? e.message : String(e));
            }
          }}
        >
          1回やってみる
        </button>
      </>
    );
  };

  /** メンバーのウェイト切り替えボタン。 */
  const editorWaitButton = (g: SoloGame, area: number, onCard = false) => {
    const m = g.players[0].stage[area];
    if (!m || !g.editor) return null;
    return (
      <button
        style={
          onCard
            ? {
                bottom: m.wait
                  ? "calc((100cqh - min(70cqw, 98cqh)) / 2 + 4px)"
                  : "calc((100cqh - min(98cqw, 137.2cqh)) / 2 + 4px)",
              }
            : undefined
        }
        type="button"
        aria-pressed={m.wait}
        aria-label={`${AREA_NAMES[area]}の${m.card.name}を${m.wait ? "アクティブに戻す" : "ウェイトにする"}`}
        onClick={(e) => {
          e.stopPropagation();
          apply((x) => editorToggleWait(x, area));
        }}
        className={`absolute ${onCard ? "" : "bottom-0"} left-1/2 z-30 min-h-0 -translate-x-1/2 whitespace-nowrap px-2 py-1 text-[11px] font-black leading-none shadow ${
          m.wait ? "bg-[var(--ink)] text-white" : "border border-[var(--border)] bg-white text-[var(--text)]"
        }`}
      >
        {m.wait ? "ウェイト中" : "ウェイト"}
      </button>
    );
  };

  /** 盤面づくりの画面（PC・スマホ）。 */
  const renderEditorBoard = (g: SoloGame) => {
    const p = g.players[0];
    const selecting = edSel !== null;
    const ring = selecting ? "ring-2 ring-[var(--accent)]/70 ring-offset-1 ring-offset-[var(--bg)]" : "";
    const zoneCards = (
      list: Array<{ uid: number; card: Card }>,
      spot: EditorSpot,
      empty: string,
      ariaLabel: string,
    ) => (
      <div className={`relative h-full min-h-0 min-w-0 ${ring}`} aria-label={ariaLabel} data-drop={spot.kind}>
        <div
          className="grid h-full min-h-0 gap-1.5 lg:gap-3"
          style={{ gridTemplateColumns: `repeat(${Math.max(3, list.length)}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: Math.max(3, list.length) }, (_, i) => {
            const c = list[i];
            return (
              <div
                key={c?.uid ?? `empty-${i}`}
                className="relative min-h-0 min-w-0 [container-type:size]"
                {...(c ? dragProps(spot.kind, c.uid) : {})}
              >
                {c ? (
                  <SoloCardTile
                    fill
                    landscape
                    card={c.card}
                    selected={edSels.includes(c.uid)}
                    badge={
                      edSels.includes(c.uid)
                        ? "選択中"
                        : spot.kind === "liveZone" && p.liveZone.find((s) => s.uid === c.uid)?.requiredSet
                          ? "補正あり"
                          : undefined
                    }
                    onLongPress={() => onOpenCard(c.card.id)}
                    label={`${editorSpotLabel(spot)}の${c.card.name}${
                      selecting ? "" : spot.kind === "liveZone" ? "（必要ハートを変える）" : "を選ぶ"
                    }`}
                    onClick={() => editorTapCard(c.uid, spot)}
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="lcorner absolute left-1/2 top-1/2 flex aspect-[7/5] -translate-x-1/2 -translate-y-1/2 items-center justify-center border border-dashed border-[var(--border)] bg-white/55 text-[10px] font-bold text-[var(--dim)] lg:text-sm"
                    style={{ width: "min(100cqw, 140cqh)" }}
                  >
                    {i === 0 ? empty : ""}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {editorDropButton(spot, "absolute right-1 top-1")}
      </div>
    );
    const liveRow = zoneCards(p.liveZone, { kind: "liveZone" }, "ライブ", "ライブカード置き場");
    const successRow = zoneCards(p.success, { kind: "success" }, "成功ライブ", "成功ライブ置き場");

    const stageRow = (
      <div className="grid h-full min-h-0 min-w-0 flex-1 grid-cols-3 gap-1 lg:gap-3" aria-label="自分のステージ">
        {p.stage.map((m, area) => (
          <div key={area} data-drop={`stage-${area}`} className="flex min-h-0 min-w-0 flex-col">
            <div className={`relative min-h-0 min-w-0 flex-1 lg:pb-7 [container-type:size] ${selecting ? "slot-glow" : ""}`}>
              {m ? (
                <>
                  <span className="absolute inset-0 lg:bottom-7" {...dragProps("stage", m.uid)}>
                    <span className="absolute inset-0 [container-type:size]">
                      <SoloCardTile
                        fitTurn
                        rotated={m.wait}
                        card={m.card}
                        selected={edSels.includes(m.uid)}
                        badge={
                          edSels.includes(m.uid)
                            ? "選択中"
                            : m.bladeBonus !== 0 || m.heartBonus.some((n) => n !== 0)
                              ? "補正あり"
                              : (m.underCards?.length ?? 0) > 0
                                ? `下×${m.underCards?.length}`
                                : undefined
                        }
                        onLongPress={() => onOpenCard(m.card.id)}
                        label={`${AREA_NAMES[area]}の${m.card.name}${m.wait ? "（ウェイト）" : ""}${
                          (m.underCards?.length ?? 0) > 0 ? `・下にカード${m.underCards?.length}枚` : ""
                        }${selecting && !edSels.includes(m.uid) ? "（入れ替え／下に置く）" : selecting ? "" : "（数値を変える）"}`}
                        onClick={() => {
                          if (
                            !edMultiKeyRef.current &&
                            edSels.length === 1 &&
                            edSel !== null &&
                            edSel !== m.uid
                          ) {
                            setEdSwap({ uid: edSel, area });
                            return;
                          }
                          editorTapCard(m.uid, { kind: "stage", area });
                        }}
                      />
                    </span>
                  </span>
                  {editorWaitButton(g, area, !wideScreen)}
                </>
              ) : selecting ? (
                <button
                  type="button"
                  aria-label={`選んだカードを${AREA_NAMES[area]}に置く`}
                  onClick={() => editorPlaceSelected({ kind: "stage", area })}
                  className="lcorner lcorner-pink slot-glow absolute left-1/2 top-1/2 lg:top-[calc(50%-14px)] flex aspect-[5/7] -translate-x-1/2 -translate-y-1/2 items-center justify-center border border-[var(--accent)] bg-[var(--accent)]/10 text-xs font-black text-[var(--accent)]"
                  style={{ width: STAGE_CARD_WIDTH }}
                >
                  ここに置く
                </button>
              ) : (
                <div
                  aria-hidden="true"
                  className="lcorner absolute left-1/2 top-1/2 lg:top-[calc(50%-14px)] flex aspect-[5/7] -translate-x-1/2 -translate-y-1/2 items-center justify-center whitespace-nowrap border border-[var(--border)] bg-white/55 text-[11px] font-bold text-[var(--dim)] lg:text-sm"
                  style={{ width: STAGE_CARD_WIDTH }}
                >
                  メンバー
                </div>
              )}
            </div>
            <span
              aria-hidden="true"
              className={`font-orb pointer-events-none mt-0.5 text-center [@media(max-height:660px)]:hidden lg:!block text-[11px] tracking-[0.3em] lg:text-sm ${area === 1 ? "text-[var(--accent)]" : "text-[var(--cyan-ink)]"}`}
            >
              {["LEFT", "CENTER", "RIGHT"][area]}
            </span>
          </div>
        ))}
      </div>
    );

    const handRow = (
      <div className={`relative flex h-full min-h-0 overflow-hidden [container-type:inline-size] ${ring}`} aria-label={`手札${p.hand.length}枚`} data-drop="hand">
        <div className="flex h-full min-h-0 w-full [--hw:min(86px,calc(100cqw/4))] lg:[--hw:min(calc((100cqw-42px)/7),11rem)]">
          {p.hand.map((c, i) => (
            <div
              key={c.uid}
              {...dragProps("hand", c.uid)}
              className="relative h-full shrink-0 [container-type:size] hover:z-20"
              style={{
                width: "var(--hw)",
                marginLeft: i === 0 ? 0 : `min(6px, calc((100cqw - ${p.hand.length} * var(--hw)) / ${Math.max(1, p.hand.length - 1)}))`,
              }}
            >
              <SoloCardTile
                fill
                card={c.card}
                selected={edSels.includes(c.uid)}
                badge={edSels.includes(c.uid) ? "選択中" : undefined}
                onLongPress={() => onOpenCard(c.card.id)}
                label={`手札の${c.card.name}${selecting ? "" : "を選ぶ"}`}
                onClick={() => editorTapCard(c.uid, { kind: "hand" })}
              />
            </div>
          ))}
          {p.hand.length === 0 && (
            <p className="flex h-full w-full items-center justify-center border border-dashed border-[var(--border)] bg-white/55 text-xs font-bold text-[var(--dim)]">
              手札（空）
            </p>
          )}
        </div>
        {editorDropButton({ kind: "hand" }, "absolute right-1 top-1")}
      </div>
    );

    const deckButton = (big: boolean) => (
      <button
        type="button"
        data-drop="deck"
        aria-label={`山札 残り${p.deck.length}枚（押すと中身を表示）`}
        onClick={() => {
          setEdDeckPicks([]);
          setEdDeckOpen(true);
        }}
        className={big ? "flex min-h-0 flex-col items-center" : "min-h-11 shrink-0 bg-[var(--ink)] px-2 text-[13px] font-black text-white"}
      >
        {big ? (
          <>
            <span className="relative block aspect-[5/7] w-[84px] xl:w-[96px]">
              {[2, 1].map((k) => (
                <span
                  key={k}
                  aria-hidden="true"
                  className="absolute inset-0 border border-[#2a3447] bg-[#243045]"
                  style={{ transform: `translate(${k * 4}px, ${k * 4}px)` }}
                />
              ))}
              <span className="absolute inset-0 flex flex-col items-center justify-center bg-[var(--ink)] text-white">
                <span className="font-orb text-4xl leading-none">{p.deck.length}</span>
                <span className="font-orb mt-1 text-[10px] tracking-[0.25em] text-[var(--cyan)]">CARDS</span>
              </span>
            </span>
            <span className="mt-3 text-sm font-black">山札</span>
          </>
        ) : (
          <>
            山札 <span className="font-orb text-base">{p.deck.length}</span>
          </>
        )}
      </button>
    );
    const pileButton = (
      label: string,
      count: number,
      spot: EditorSpot,
      onOpen: () => void,
      big: boolean,
    ) => (
      <button
        type="button"
        data-drop={spot.kind}
        aria-label={selecting ? `選んだカードを${label}に置く` : `${label}${count}枚を見る`}
        onClick={() => (selecting ? editorPlaceSelected(spot) : onOpen())}
        className={
          big
            ? "flex min-h-0 flex-col items-center"
            : `min-h-11 shrink-0 border px-2 text-[13px] font-black ${selecting ? "border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]" : "border-[var(--cyan)] bg-[var(--cyan)]/10 text-[var(--cyan-ink)]"}`
        }
      >
        {big ? (
          <>
            <span className={`relative block aspect-[5/7] w-[84px] xl:w-[96px] ${selecting ? "slot-glow" : ""}`}>
              <span aria-hidden="true" className="absolute inset-0 -rotate-6 border border-dashed border-[var(--dim)]/60" />
              <span
                className={`lcorner absolute inset-0 flex flex-col items-center justify-center border bg-white ${selecting ? "lcorner-pink border-[var(--accent)]" : "border-[var(--border)]"}`}
              >
                <span className="font-orb text-4xl leading-none">{count}</span>
                {selecting && <span className="mt-1 text-[10px] font-black text-[var(--accent)]">ここに置く</span>}
              </span>
            </span>
            <span className="mt-3 text-sm font-black">{label}</span>
          </>
        ) : (
          <>
            {label} <span className="font-orb text-base">{count}</span>
            {selecting ? " ＋" : ""}
          </>
        )}
      </button>
    );
    const openWaiting = () => {
      setEdWaitingPicks([]);
      setEdWaitingOpen(true);
    };
    const groups = editorUnplacedGroups(g);

    if (wideScreen) {
      return (
        <section
          aria-label="エディターモードの盤面"
          className="grid min-h-0 flex-1 gap-3 overflow-hidden px-6 pb-3 pt-4"
          style={{ gridTemplateRows: "minmax(120px, 22%) minmax(0, 1fr) auto minmax(110px, 19%)" }}
        >
          <div className="flex min-h-0 gap-3">
            <p className="flex w-12 shrink-0 flex-col justify-center leading-tight">
              <span className="en-label">LIVE</span>
              <span className="text-sm font-black">ライブ</span>
            </p>
            <div className="min-h-0 min-w-0 flex-1">{liveRow}</div>
            <p className="flex w-12 shrink-0 flex-col justify-center leading-tight">
              <span className="en-label">SUCCESS</span>
              <span className="text-sm font-black">
                成功 <span className="font-orb">{p.success.length}</span>
              </span>
            </p>
            <div className="min-h-0 min-w-0 flex-1">{successRow}</div>
            <div className="min-h-0 w-[270px] shrink-0 overflow-y-auto xl:w-[300px]">{editorProbaPanel(g, false)}</div>
          </div>
          <div className="flex min-h-0 gap-6">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="min-h-0 flex-1">{stageRow}</div>
              <div className="stage-floor mt-1" aria-hidden="true" />
            </div>
            <div className="flex w-[230px] shrink-0 items-center justify-center gap-4">
              {deckButton(true)}
              {pileButton("控え室", p.waiting.length, { kind: "waiting" }, openWaiting, true)}
            </div>
          </div>
          <div className="flex min-h-[60px] flex-wrap items-center gap-3 border border-[var(--border)] bg-white/85 px-4 py-2">
            {editorEnergyControls(g, false)}
            <div
              aria-label="エディターの操作"
              className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2 [&>p]:order-first [&>p]:min-w-[8rem] [&>p]:flex-1 [&>p]:text-right"
            >
              <button
                type="button"
                aria-label={`戻る（${history.length}アクション前まで戻せます）`}
                className="min-h-11 shrink-0 border border-[var(--border)] bg-white px-4 text-sm font-black disabled:opacity-40"
                onClick={undo}
                disabled={history.length === 0}
              >
                戻る
              </button>
              {selecting ? editorSelectionBar(g) : editorSetupButtons(g)}
            </div>
          </div>
          <div className="flex min-h-0 gap-4">
            <p className="flex w-16 shrink-0 flex-col justify-center leading-tight">
              <span className="en-label">HAND</span>
              <span className="text-sm font-black">
                手札 <span className="font-orb text-lg">{p.hand.length}</span>
              </span>
            </p>
            <div className="min-h-0 min-w-0 flex-1">{handRow}</div>
          </div>
        </section>
      );
    }

    // スマホ: 上から 成功ライブ・成功率 → ライブ置き場 → メンバー3枠 → 山札・控え室 → エネルギー → 手札。
    // 未配置の一覧と操作ボタンは画面のいちばん下に固定する。
    return (
      <>
        <section
          aria-label="エディターモードの盤面"
          className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden px-2 py-1.5"
        >
          <div className="flex h-[76px] shrink-0 gap-1.5">
            <section
              aria-label={`成功ライブ置き場 ${p.success.length}枚`}
              className="flex min-h-0 min-w-0 flex-1 flex-col gap-1 border border-[var(--border)] bg-white/80 px-1.5 py-1"
            >
              <p className="flex shrink-0 items-center gap-1.5 text-xs font-black leading-none">
                成功ライブ <span className="font-orb">{p.success.length}</span>
              </p>
              <div className="min-h-0 flex-1">{successRow}</div>
            </section>
            <div className="flex min-h-0 min-w-0 flex-1 [&>section]:min-w-0 [&>section]:flex-1">{editorProbaPanel(g, true)}</div>
          </div>
          <div className="min-h-0" style={{ flex: "0 0 13%" }}>{liveRow}</div>
          <div className="min-h-0 flex-1">{stageRow}</div>
          <div className="flex shrink-0 flex-wrap items-stretch gap-1">
            {deckButton(false)}
            {pileButton("控え室", p.waiting.length, { kind: "waiting" }, openWaiting, false)}
            <div className="flex flex-auto items-center justify-end gap-1.5">{editorEnergyControls(g, "tiny")}</div>
          </div>
          <p className="shrink-0 text-xs font-black">
            手札 <span className="font-orb">{p.hand.length}</span>
          </p>
          <div className="min-h-0" style={{ flex: p.hand.length === 0 ? "0 0 44px" : "0 0 17%" }}>{handRow}</div>
        </section>
        <div
          aria-label="エディターの操作"
          data-drop="unplaced"
          className="z-20 shrink-0 border-t border-[var(--border)] bg-[var(--surface)] px-3 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
        >
          <p className="flex items-baseline gap-2 text-xs font-black leading-tight">
            <span className="shrink-0">
              未配置 <span className="font-orb">{p.deck.length}</span>
            </span>
            <span className="min-w-0 truncate font-bold text-[var(--dim)]">
              {selecting
                ? `「${editorCardOf(g, edSel as number)?.name ?? ""}」の置き場所をタップ`
                : history.length === 0
                  ? "上へドラッグで置く（タップでも可）"
                  : ""}
            </span>
          </p>
          <div className="mt-1 flex gap-1 overflow-x-auto pb-1 [scrollbar-width:thin]" aria-label="未配置のカード">
            {groups.map((group) => editorUnplacedTile(group, false))}
            {groups.length === 0 && <p className="py-4 text-xs text-[var(--dim)]">未配置のカードはありません</p>}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 [&>button:last-child]:min-h-12 [&>button:last-child]:flex-1 [&>button:last-child]:px-3 [&>button:last-child]:text-base [&>p]:hidden">
            <button
              type="button"
              aria-label={`戻る（${history.length}アクション前まで戻せます）`}
              className="min-h-11 shrink-0 border border-[var(--border)] bg-white px-3 text-sm font-black disabled:opacity-40"
              onClick={undo}
              disabled={history.length === 0}
            >
              戻る
            </button>
            {selecting ? editorSelectionBar(g) : editorSetupButtons(g)}
          </div>
        </div>
      </>
    );
  };

  /** PC右側: 未配置のカード一覧（盤面づくりの間はログの代わりに出す）。 */
  const renderEditorUnplacedPanel = (g: SoloGame) => {
    const groups = editorUnplacedGroups(g);
    return (
      <section aria-label="未配置のカード" data-drop="unplaced" className="flex min-h-0 flex-1 flex-col border-t border-[var(--border)] bg-[var(--surface)]">
        <div className="flex shrink-0 items-baseline gap-2 px-4 pt-3">
          <span className="en-label">UNPLACED</span>
          <span className="text-sm font-black">
            未配置 <span className="font-orb">{g.players[0].deck.length}</span>枚
          </span>
        </div>
        <p className="shrink-0 px-4 pt-1 text-[11px] text-[var(--dim)]">置かなかったカードは山札になります</p>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
          <div className="flex flex-wrap gap-1.5">{groups.map((group) => editorUnplacedTile(group, true))}</div>
          {groups.length === 0 && <p className="py-4 text-xs text-[var(--dim)]">未配置のカードはありません</p>}
        </div>
      </section>
    );
  };

  /** エディターのポップアップ（入れ替え／下に置く・山札・控え室・補正）。 */
  const renderEditorModals = (g: SoloGame) => {
    if (!g.editor) return null;
    const p = g.players[0];
    const sheetFrame = (label: string, onClose: () => void, children: ReactNode) => (
      <div
        className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 sm:items-center"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={onClose}
      >
        <div
          className="max-h-[88dvh] w-full max-w-2xl overflow-y-auto overflow-x-clip rounded-t-2xl bg-[var(--surface)] p-4 pb-safe sm:rounded-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="sticky -top-4 z-10 -mx-4 -mt-4 flex items-center justify-between gap-2 bg-[var(--surface)] px-4 py-3">
            <p className="min-w-0 truncate font-black">{label}</p>
            <button
              type="button"
              aria-label={`${label}を閉じる`}
              className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] font-bold"
              onClick={onClose}
            >
              ✕
            </button>
          </div>
          {children}
        </div>
      </div>
    );
    const heartLabel = (i: number) =>
      i === 7 ? (
        <>{renderCardText("🌈")}ALL</>
      ) : i === 0 ? (
        <>無色</>
      ) : (
        <>
          {renderCardText(HEART_EMOJI[i] ?? "")}
          {HEART_COLORS[i]}
        </>
      );
    // 数値の小窓（メンバー: ハート・ブレードの補正／ライブ: 必要ハート）。
    if (edStatsUid !== null) {
      const area = p.stage.findIndex((m) => m?.uid === edStatsUid);
      const member = area >= 0 ? p.stage[area] : null;
      const slot = p.liveZone.find((s) => s.uid === edStatsUid);
      const close = () => setEdStatsUid(null);
      const moveButton = (
        <button
          type="button"
          className="min-h-11 flex-1 border border-[var(--border)] bg-white px-3 text-sm font-black"
          onClick={() => {
            setEdSels([edStatsUid]);
            close();
          }}
        >
          このカードを選んで移動する
        </button>
      );
      if (member && area >= 0) {
        const total = memberHeartsBladeOf(g, 0, member, area);
        const totalBlade = memberBladeOf(g, 0, member, area);
        const printed = member.heartOverride ?? member.card.hearts;
        const rows = [1, 2, 3, 4, 5, 6, 7];
        return sheetFrame(`${AREA_NAMES[area]}「${member.card.name}」の数値`, close, (
          <>
            <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
              【ライブ開始時】などの効果で増える分を「補正」で足し引きします。【常時】の効果は自動で入っています。
            </p>
            <table className="mt-2 w-full border-collapse text-sm">
              <thead>
                <tr className="text-xs text-[var(--dim)]">
                  <th className="py-1 text-left font-black" />
                  <th className="py-1 font-black">カード</th>
                  <th className="py-1 font-black">補正</th>
                  <th className="py-1 font-black">合計</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => (
                  <tr key={i} className="border-t border-[var(--border)]">
                    <th className="py-1 text-left font-black">{heartLabel(i)}</th>
                    <td className="py-1 text-center font-orb">{i === 7 ? 0 : (printed[i] ?? 0)}</td>
                    <td className="py-1 text-center">
                      {editorStepper(
                        "",
                        member.heartBonus[i] ?? 0,
                        (n) => apply((x) => editorSetMemberBonus(x, area, i, n)),
                        -20,
                        20,
                        true,
                      )}
                    </td>
                    <td className="py-1 text-center font-orb font-black">{i === 7 ? total.all : (total.hearts[i] ?? 0)}</td>
                  </tr>
                ))}
                <tr className="border-t border-[var(--border)]">
                  <th className="py-1 text-left font-black">{renderCardText("🗡️")}ブレード</th>
                  <td className="py-1 text-center font-orb">{member.card.blade ?? 0}</td>
                  <td className="py-1 text-center">
                    {editorStepper("", member.bladeBonus, (n) => apply((x) => editorSetMemberBonus(x, area, "blade", n)), -20, 20, true)}
                  </td>
                  <td className="py-1 text-center font-orb font-black">{totalBlade}</td>
                </tr>
              </tbody>
            </table>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={member.wait}
                className={`min-h-11 flex-1 px-3 text-sm font-black ${member.wait ? "bg-[var(--ink)] text-white" : "border border-[var(--border)] bg-white"}`}
                onClick={() => apply((x) => editorToggleWait(x, area))}
              >
                {member.wait ? "ウェイト中（押すとアクティブ）" : "ウェイトにする"}
              </button>
              <button
                type="button"
                className="min-h-11 flex-1 border border-[var(--border)] bg-white px-3 text-sm font-black"
                onClick={() => apply((x) => editorResetStats(x, member.uid))}
              >
                補正を元に戻す
              </button>
              {moveButton}
            </div>
            <p className="mt-3 text-sm font-black">
              いまの成功率：<span className="font-orb">{editorOddsLine(g).text}</span>
            </p>
            <button type="button" className="sticky bottom-0 mt-3 min-h-11 w-full bg-[var(--surface2)] font-black" onClick={close}>
              閉じる
            </button>
          </>
        ));
      }
      if (slot) {
        const now = slot.requiredSet ?? slot.card.hearts;
        return sheetFrame(`ライブ「${slot.card.name}」の必要ハート`, close, (
          <>
            <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
              「必要ハートが減る」などの効果の分を変えます。【常時】の効果は自動で入っています。
            </p>
            <table className="mt-2 w-full border-collapse text-sm">
              <thead>
                <tr className="text-xs text-[var(--dim)]">
                  <th className="py-1 text-left font-black" />
                  <th className="py-1 font-black">カード</th>
                  <th className="py-1 font-black">必要ハート</th>
                </tr>
              </thead>
              <tbody>
                {[1, 2, 3, 4, 5, 6, 0].map((i) => (
                  <tr key={i} className="border-t border-[var(--border)]">
                    <th className="py-1 text-left font-black">{heartLabel(i)}</th>
                    <td className="py-1 text-center font-orb">{slot.card.hearts[i] ?? 0}</td>
                    <td className="py-1 text-center">
                      {editorStepper(
                        "",
                        now[i] ?? 0,
                        (n) => apply((x) => editorSetLiveRequired(x, slot.uid, i, n)),
                        0,
                        30,
                        true,
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className="min-h-11 flex-1 border border-[var(--border)] bg-white px-3 text-sm font-black"
                onClick={() => apply((x) => editorResetStats(x, slot.uid))}
              >
                カードどおりに戻す
              </button>
              {moveButton}
            </div>
            <p className="mt-3 text-sm font-black">
              いまの成功率：<span className="font-orb">{editorOddsLine(g).text}</span>
            </p>
            <button type="button" className="sticky bottom-0 mt-3 min-h-11 w-full bg-[var(--surface2)] font-black" onClick={close}>
              閉じる
            </button>
          </>
        ));
      }
    }
    // 「1回やってみる」の結果。盤面はそのままで、結果だけを見せる。
    if (edTrialRun) {
      const run = edTrialRun;
      const close = () => setEdTrialRun(null);
      const shortText = [
        ...run.short.colors
          .map((n, i) => (i >= 1 && n > 0 && run.short.colorShort ? `${HEART_COLORS[i]}あと${n}` : ""))
          .filter(Boolean),
        ...(run.short.totalShort > 0 ? [`合計あと${run.short.totalShort}`] : []),
      ];
      return sheetFrame("エールチェック（1回）", close, (
        <>
          <p className={`mt-1 text-2xl font-black ${run.success ? "text-[var(--good)]" : "text-[var(--bad)]"}`}>
            {run.success ? "成功" : "失敗"}
            {!run.success && shortText.length > 0 && (
              <span className="ml-2 text-sm">（{shortText.join("・")}）</span>
            )}
          </p>
          <p className="mt-2 text-xs font-black">めくったカード {run.cheered.length}枚</p>
          <div className="mt-1 flex flex-wrap gap-1.5" aria-label="めくったカード">
            {run.cheered.map((c, i) => (
              <div key={`${c.uid}-${i}`} className="relative h-[100px] w-[72px] shrink-0 [container-type:size]">
                <SoloCardTile
                  fill
                  card={c.card}
                  label={`${i + 1}枚目 ${c.card.name}`}
                  badge={`${i + 1}`}
                  onClick={() => setInspectCardId(c.card.id)}
                  onLongPress={() => onOpenCard(c.card.id)}
                />
              </div>
            ))}
          </div>
          <div className="mt-3 border border-[var(--border)] bg-white p-2">
            <table className="w-full border-collapse text-center font-orb text-xs" aria-label="エール後のハート">
              <thead>
                <tr>
                  <th className="px-1 text-left font-black" />
                  {[1, 2, 3, 4, 5, 6].map((i) => (
                    <th key={i} className="px-1">{renderCardText(HEART_EMOJI[i] ?? "")}</th>
                  ))}
                  <th className="px-1">{renderCardText("🌈")}</th>
                  <th className="px-1 font-black">無</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th className="px-1 text-left font-black">所持</th>
                  {[1, 2, 3, 4, 5, 6].map((i) => (
                    <td key={i} className="px-1">{run.owned.hearts[i] ?? 0}</td>
                  ))}
                  <td className="px-1">{run.owned.all}</td>
                  <td className="px-1">-</td>
                </tr>
                <tr>
                  <th className="px-1 text-left font-black">必要</th>
                  {[1, 2, 3, 4, 5, 6].map((i) => (
                    <td key={i} className={`px-1 ${(run.short.colors[i] ?? 0) > 0 ? "font-black text-[var(--bad)]" : ""}`}>
                      {run.required[i] ?? 0}
                    </td>
                  ))}
                  <td className="px-1">-</td>
                  <td className="px-1">{run.required[0] ?? 0}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {run.effectLog.length > 0 && (
            <>
              <p className="mt-3 text-xs font-black">エールの後の効果</p>
              <ul className="mt-1 space-y-0.5 text-xs leading-relaxed">
                {run.effectLog.map((line, i) => (
                  <li key={i}>・{line.replace(/^T\d+ /, "")}</li>
                ))}
              </ul>
            </>
          )}
          {run.unsupported.length > 0 && (
            <p className="mt-2 text-xs font-black text-[var(--bad)]">
              {run.unsupported.map((n) => `「${n}」`).join("")}の効果は自動で処理できず、計算に入っていません
            </p>
          )}
          <div className="sticky bottom-0 mt-3 flex gap-2 bg-[var(--surface)] py-2">
            <button type="button" className="min-h-11 flex-1 bg-[var(--surface2)] font-black" onClick={close}>
              閉じる
            </button>
            <button
              type="button"
              className="min-h-11 flex-1 bg-[var(--accent)] font-black text-[var(--on-accent)]"
              onClick={() => setEdTrialRun(editorRunCheerOnce(editorSimBase(g)))}
            >
              もう1回
            </button>
          </div>
        </>
      ));
    }
    // 1000回シミュレーションの結果。
    if (edSummaryOpen && edSummary) {
      const { summary, done } = edSummary;
      const close = () => {
        edSummaryTokenRef.current += 1;
        setEdSummaryOpen(false);
      };
      const fails = summary.runs - summary.successes;
      const pct = (n: number, d: number) => (d > 0 ? `${((n / d) * 100).toFixed(1)}%` : "--");
      const stale = edSummary.key !== editorBoardKey(g);
      return sheetFrame("1000回シミュレーション", close, (
        <>
          <p className="mt-1 text-xs text-[var(--dim)]">
            {done ? `${summary.runs}回 完了` : `計算中… ${summary.runs}/${EDITOR_SIM_RUNS}回`}
            {stale && "（盤面が変わりました。もう一度押すと今の盤面で計算します）"}
          </p>
          <p className="mt-2 flex items-baseline gap-3">
            <span className="font-orb text-3xl">{pct(summary.successes, summary.runs)}</span>
            <span className="text-sm font-black">
              成功 {summary.successes}回／失敗 {fails}回
            </span>
          </p>
          <p className="mt-3 text-xs font-black">失敗したときに足りなかったもの（失敗{fails}回のうち）</p>
          {fails === 0 ? (
            <p className="mt-1 text-sm text-[var(--dim)]">失敗はありませんでした</p>
          ) : (
            <ul className="mt-1 space-y-1 text-sm">
              {[1, 2, 3, 4, 5, 6]
                .filter((i) => (summary.colorFails[i] ?? 0) > 0)
                .sort((a, b) => (summary.colorFails[b] ?? 0) - (summary.colorFails[a] ?? 0))
                .map((i) => (
                  <li key={i} className="flex items-center gap-2">
                    <span className="w-20 shrink-0 font-black">{heartLabel(i)}不足</span>
                    <span className="h-3 flex-1 bg-[var(--surface2)]">
                      <span
                        className="block h-full bg-[var(--bad)]"
                        style={{ width: `${((summary.colorFails[i] ?? 0) / fails) * 100}%` }}
                      />
                    </span>
                    <span className="w-14 shrink-0 text-right font-orb">{pct(summary.colorFails[i] ?? 0, fails)}</span>
                  </li>
                ))}
              {summary.totalFails > 0 && (
                <li className="flex items-center gap-2">
                  <span className="w-20 shrink-0 font-black">合計不足</span>
                  <span className="h-3 flex-1 bg-[var(--surface2)]">
                    <span className="block h-full bg-[var(--bad)]" style={{ width: `${(summary.totalFails / fails) * 100}%` }} />
                  </span>
                  <span className="w-14 shrink-0 text-right font-orb">{pct(summary.totalFails, fails)}</span>
                </li>
              )}
            </ul>
          )}
          <p className="mt-1 text-[11px] text-[var(--dim)]">1回の失敗で複数の色が足りないこともあるため、合計は100%を超えることがあります。</p>
          <p className="mt-1 text-[11px] text-[var(--dim)]">
            毎回ランダムにめくるので、結果は回すたびに少し（1%前後）変わります。
          </p>
          <p className="mt-3 text-sm">
            1回あたり平均：めくった枚数 <span className="font-orb">{summary.runs > 0 ? (summary.avgCheered / summary.runs).toFixed(1) : "--"}</span>枚・
            ブレードハート <span className="font-orb">{summary.runs > 0 ? (summary.avgBladeHearts / summary.runs).toFixed(2) : "--"}</span>個
          </p>
          {summary.unsupported.length > 0 && (
            <p className="mt-2 text-xs font-black text-[var(--bad)]">
              {summary.unsupported.map((n) => `「${n}」`).join("")}の効果は自動で処理できず、計算に入っていません
            </p>
          )}
          <div className="sticky bottom-0 mt-3 flex gap-2 bg-[var(--surface)] py-2">
            <button type="button" className="min-h-11 flex-1 bg-[var(--surface2)] font-black" onClick={close}>
              閉じる
            </button>
            <button
              type="button"
              className="min-h-11 flex-1 bg-[var(--accent)] font-black text-[var(--on-accent)] disabled:opacity-40"
              disabled={!done}
              onClick={() => editorStartSummary(g)}
            >
              もう一度1000回
            </button>
          </div>
        </>
      ));
    }
    const swap = edSwap;
    const swapHolder = swap ? p.stage[swap.area] : null;
    const swapCard = swap ? editorCardOf(g, swap.uid) : null;
    if (swap && swapHolder && swapCard) {
      return sheetFrame(`${AREA_NAMES[swap.area]}に置く`, () => setEdSwap(null), (
        <div className="mt-2 space-y-2">
          <p className="text-sm leading-relaxed">
            「{swapCard.name}」を、{AREA_NAMES[swap.area]}の「{swapHolder.card.name}」とどうしますか？
          </p>
          <button
            type="button"
            className="min-h-12 w-full bg-[var(--accent)] px-3 font-black text-[var(--on-accent)]"
            onClick={() => editorPlaceCard(swap.uid, { kind: "stage", area: swap.area })}
          >
            入れ替える（「{swapHolder.card.name}」は未配置へ）
          </button>
          <button
            type="button"
            className="min-h-12 w-full border border-[var(--border)] bg-white px-3 font-black"
            onClick={() => editorPlaceCard(swap.uid, { kind: "under", area: swap.area })}
          >
            このメンバーの下に置く
          </button>
          <button type="button" className="min-h-11 w-full bg-[var(--surface2)] font-black" onClick={() => setEdSwap(null)}>
            やめる
          </button>
        </div>
      ));
    }
    if (edDeckOpen) {
      const fixedTop = g.editor.fixedTop;
      const top = p.deck.slice(0, fixedTop);
      const rest = [...p.deck.slice(fixedTop)].sort((a, b) => a.card.cardNumber.localeCompare(b.card.cardNumber));
      const picks = edDeckPicks.filter((u) => p.deck.some((c) => c.uid === u));
      const tile = (c: PlayCard, badge?: string) => {
        const order = picks.indexOf(c.uid);
        return (
          <SoloCardTile
            key={c.uid}
            card={c.card}
            selected={order >= 0}
            badge={order >= 0 ? `選択${order + 1}` : badge}
            label={`山札の${c.card.name}${order >= 0 ? "の選択を外す" : "を選ぶ"}`}
            onClick={() =>
              setEdDeckPicks((cur) => (cur.includes(c.uid) ? cur.filter((u) => u !== c.uid) : [...cur, c.uid]))
            }
          />
        );
      };
      return sheetFrame(`山札 残り${p.deck.length}枚`, () => setEdDeckOpen(false), (
        <>
          <div className="mt-1 flex flex-wrap items-center gap-2 border border-[var(--border)] bg-white p-2">
            {editorStepper("上から", Math.min(edMillCount, Math.max(1, p.deck.length)), setEdMillCount, 1, Math.max(1, p.deck.length), true)}
            <span className="text-sm font-black">枚を</span>
            <button
              type="button"
              className={subButtonClass}
              disabled={p.deck.length === 0}
              onClick={() => {
                const n = Math.min(edMillCount, p.deck.length);
                apply((x) => {
                  editorMillTop(x, n);
                });
                setEdDeckPicks([]);
              }}
            >
              控え室へ送る
            </button>
          </div>
          {top.length > 0 && (
            <>
              <p className="mt-3 text-xs font-black">上から順番を決めたカード（{top.length}枚・左が一番上）</p>
              <SoloCardPager label="上に置いたカード" items={top.map((c, i) => tile(c, `${i + 1}枚目`))} />
            </>
          )}
          <p className="mt-3 text-xs font-black">
            {top.length > 0 ? "その下（シャッフルされます）" : "山札の中身（シャッフルされます）"}
            ：選んで（何枚でも）下のボタンを押してください
          </p>
          <SoloCardPager label="山札のカード" items={rest.map((c) => tile(c))} />
          {p.deck.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">山札は空です</p>}
          <div className="sticky bottom-0 mt-3 flex flex-wrap gap-2 bg-[var(--surface)] py-2">
            <button
              type="button"
              className="min-h-11 flex-1 border border-[var(--border)] bg-white px-3 text-sm font-black disabled:opacity-40"
              disabled={picks.length === 0}
              onClick={() => {
                if (apply((x) => picks.forEach((u) => editorDeckToWaiting(x, u)))) setEdDeckPicks([]);
              }}
            >
              選んだ{picks.length > 0 ? `${picks.length}枚` : "カード"}を控え室へ
            </button>
            <button
              type="button"
              className="min-h-11 flex-1 bg-[var(--accent)] px-3 text-sm font-black text-[var(--on-accent)] disabled:opacity-40"
              disabled={picks.length === 0}
              onClick={() => {
                // 選んだ順に上から並べる（1枚目に選んだカードが一番上）。
                if (apply((x) => [...picks].reverse().forEach((u) => editorDeckToTop(x, u)))) setEdDeckPicks([]);
              }}
            >
              選んだ順に一番上へ置く
            </button>
            <button type="button" className="min-h-11 basis-full bg-[var(--surface2)] font-black" onClick={() => setEdDeckOpen(false)}>
              閉じる
            </button>
          </div>
        </>
      ));
    }
    if (edWaitingOpen) {
      const picks = edWaitingPicks.filter((u) => p.waiting.some((c) => c.uid === u));
      return sheetFrame(`控え室 ${p.waiting.length}枚`, () => setEdWaitingOpen(false), (
        <>
          <p className="mt-1 text-xs text-[var(--dim)]">戻す・置き直すカードを選んでください</p>
          <SoloCardPager
            label="控え室のカード"
            items={p.waiting.map((c) => (
              <SoloCardTile
                key={c.uid}
                card={c.card}
                selected={picks.includes(c.uid)}
                badge={picks.includes(c.uid) ? "選択中" : undefined}
                label={`控え室の${c.card.name}${picks.includes(c.uid) ? "の選択を外す" : "を選ぶ"}`}
                onClick={() =>
                  setEdWaitingPicks((cur) => (cur.includes(c.uid) ? cur.filter((u) => u !== c.uid) : [...cur, c.uid]))
                }
              />
            ))}
          />
          {p.waiting.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">控え室は空です</p>}
          <div className="sticky bottom-0 mt-3 flex flex-wrap gap-2 bg-[var(--surface)] py-2">
            <button
              type="button"
              className="min-h-11 flex-1 border border-[var(--border)] bg-white px-3 text-sm font-black disabled:opacity-40"
              disabled={picks.length === 0}
              onClick={() => {
                if (apply((x) => picks.forEach((u) => editorWaitingToDeck(x, u)))) setEdWaitingPicks([]);
              }}
            >
              選んだ{picks.length > 0 ? `${picks.length}枚` : "カード"}を山札に戻す
            </button>
            <button
              type="button"
              className="min-h-11 flex-1 bg-[var(--accent)] px-3 text-sm font-black text-[var(--on-accent)] disabled:opacity-40"
              disabled={picks.length === 0}
              onClick={() => {
                setEdSels(picks);
                setEdWaitingOpen(false);
              }}
            >
              盤面へ置き直す
            </button>
            <button type="button" className="min-h-11 basis-full bg-[var(--surface2)] font-black" onClick={() => setEdWaitingOpen(false)}>
              閉じる
            </button>
          </div>
        </>
      ));
    }
    if (edAdjustOpen) {
      const change = (fn: (x: SoloGame) => void) => apply((x) => fn(x));
      return sheetFrame("全体の補正（ハート・エール枚数）", () => setEdAdjustOpen(false), (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="flex items-center justify-between gap-1 border border-[var(--border)] bg-white px-2 py-1.5">
                <span className="text-sm font-black">
                  {renderCardText(HEART_EMOJI[i] ?? "")}
                  {HEART_COLORS[i]}
                </span>
                {editorStepper(
                  "",
                  p.heartBonus[i] ?? 0,
                  (n) => change((x) => {
                    x.players[0].heartBonus[i] = n;
                  }),
                  -20,
                  20,
                  true,
                )}
              </div>
            ))}
            <div className="flex items-center justify-between gap-1 border border-[var(--border)] bg-white px-2 py-1.5">
              <span className="text-sm font-black">{renderCardText("🌈")}ALL</span>
              {editorStepper(
                "",
                p.allHeartBonus ?? 0,
                (n) => change((x) => {
                  x.players[0].allHeartBonus = n;
                }),
                -20,
                20,
                true,
              )}
            </div>
            <div className="flex items-center justify-between gap-1 border border-[var(--border)] bg-white px-2 py-1.5">
              <span className="text-sm font-black">エール枚数</span>
              {editorStepper(
                "",
                p.manualBlade ?? 0,
                (n) => change((x) => {
                  x.players[0].manualBlade = n;
                }),
                -30,
                30,
                true,
              )}
            </div>
          </div>
          <p className="mt-3 text-sm font-black">
            いまの成功率：<span className="font-orb">{editorOddsLine(g).text}</span>
          </p>
          <button type="button" className="sticky bottom-0 mt-3 min-h-11 w-full bg-[var(--surface2)] font-black" onClick={() => setEdAdjustOpen(false)}>
            閉じる
          </button>
        </>
      ));
    }
    return null;
  };

  // カードをつまんで動かす: どこからどこへ動かせるか。
  // 効果処理がOFFの間は、タップ操作と同じくルール上できる動きだけを許す。
  const dragAccepts = (source: DragSource, drop: string): boolean => {
    const g = game;
    if (!g || source.zone === drop) return false;
    const p = g.players[0];
    if (g.editor?.stage === "setup") {
      const area = drop.startsWith("stage-") ? Number(drop.slice(6)) : null;
      if (source.zone === "unplaced" && drop === "deck") return false;
      if (source.zone === "stage" && area !== null) return p.stage[area]?.uid !== source.uid;
      return true;
    }
    if (g.editor || g.actor !== 0) return false;
    if (g.activeResolution && !resolutionHidden) return false;
    if (g.phase === "normal" && source.zone === "hand" && drop.startsWith("stage-")) {
      return p.hand.find((c) => c.uid === source.uid)?.card.kind === "メンバー";
    }
    if (g.phase === "liveSet") {
      if (source.zone === "hand" && drop === "liveZone") return true;
      if (source.zone === "liveZone" && drop === "hand") return true;
    }
    if (g.phase === "judgment" && source.zone === "liveZone" && drop === "success") {
      const slot = p.liveZone.find((c) => c.uid === source.uid);
      return g.judgment?.pending[0] === 0 && !!slot && !cannotSuccessCard(slot.card);
    }
    if (!effectMode) return false;
    if (drop.startsWith("stage-")) {
      return source.zone === "stage" && p.stage[Number(drop.slice(6))]?.uid !== source.uid;
    }
    return drop === "hand" || drop === "waiting" || drop === "deck" || (drop === "liveZone" && p.liveZone.length < 3);
  };
  const DROP_KEYS = ["stage-0", "stage-1", "stage-2", "liveZone", "hand", "waiting", "success", "deck", "unplaced"];
  /** つまめるカードにだけ印を付ける（それ以外は普通のタップのまま）。 */
  const dragProps = (zone: string, uid: number, scroll?: "x" | "y") =>
    DROP_KEYS.some((key) => dragAccepts({ zone, uid }, key))
      ? { "data-drag": `${zone}:${uid}`, "data-drag-scroll": scroll }
      : {};
  const onBoardPointerDown = useCardDrag({
    accepts: dragAccepts,
    onStart: (source) => {
      setDragging(source);
      const g = gameRef.current;
      const card = g?.editor
        ? editorCardOf(g, source.uid)
        : g && findInZone(g.players[0], source.zone as SoloZone, source.uid);
      if (card) setInspectCardId(card.id);
    },
    onEnd: (source, drop) => {
      setDragging(null);
      const g = gameRef.current;
      if (!g || drop === null) return;
      const area = drop.startsWith("stage-") ? Number(drop.slice(6)) : null;
      if (g.editor) {
        // 選んでいるカードの1枚をドラッグしたときは、選んだカードをまとめて動かす。
        const group = edSelsRef.current.includes(source.uid) && edSelsRef.current.length > 1 ? [...edSelsRef.current] : null;
        setEdSel(null);
        if (group) {
          const dest: EditorSpot =
            area !== null
              ? { kind: "stage", area }
              : { kind: drop === "deck" ? "unplaced" : (drop as "hand" | "waiting" | "liveZone" | "success" | "unplaced") };
          apply((x) => editorPlaceMany(x, group, dest));
          return;
        }
        if (area !== null) {
          const holder = g.players[0].stage[area];
          if (holder) setEdSwap({ uid: source.uid, area });
          else editorPlaceCard(source.uid, { kind: "stage", area });
        } else {
          editorPlaceCard(source.uid, {
            kind: drop === "deck" ? "unplaced" : (drop as "hand" | "waiting" | "liveZone" | "success" | "unplaced"),
          });
        }
        return;
      }
      if (area !== null) {
        if (source.zone === "stage") swapStageMember(0, source.uid, area);
        else playDropRef.current?.(source.uid, area);
        return;
      }
      if (g.phase === "liveSet" && source.zone === "hand" && drop === "liveZone") {
        apply((x) => setLiveCard(x, 0, source.uid));
        return;
      }
      if (g.phase === "liveSet" && source.zone === "liveZone" && drop === "hand") {
        apply((x) => unsetLiveCard(x, 0, source.uid));
        return;
      }
      if (drop === "success") {
        const slot = g.players[0].liveZone.find((c) => c.uid === source.uid);
        if (slot) setPlaceConfirm({ kind: "place", uid: slot.uid, name: slot.card.name });
        return;
      }
      const zone = source.zone as SoloZone;
      if (drop === "hand") moveCard(0, zone, source.uid, "hand", "手札に加えた");
      else if (drop === "waiting") moveCard(0, zone, source.uid, "waiting", "控え室に置いた");
      else if (drop === "deck") moveCard(0, zone, source.uid, "deckTop", "デッキの一番上に置いた");
      else if (drop === "liveZone") moveCard(0, zone, source.uid, "liveFaceDown", "ライブ置き場に裏向きで置いた");
    },
  });

  // デッキ未選択のまま使えるデッキができたら、先頭を選んでおく。
  useEffect(() => {
    // 選んでいたデッキが一覧から外れたとき（削除・枚数変更）は選び直す。
    const usable = state.decks.filter((d) => soloDeckUsable(d));
    if (usable.some((d) => d.id === myDeckId)) return;
    setMyDeckId(usable[0]?.id ?? null);
  }, [myDeckId, state.decks]);
  // 盤面のお知らせは、読めるだけの時間を置いて自動で閉じる。
  useEffect(() => {
    if (!notice || !game) return;
    const timer = setTimeout(() => setNotice(""), 6000);
    return () => clearTimeout(timer);
  }, [notice, game]);
  // 「本当に終了」は、押さなければ数秒で元に戻す。
  useEffect(() => {
    if (!confirmReset) return;
    const timer = setTimeout(() => setConfirmReset(false), 5000);
    return () => clearTimeout(timer);
  }, [confirmReset]);

  if (!game) {
    // 始められないデッキ（メンバー48・ライブ12がそろっていない）は一覧に出さない。
    const deckOptions = state.decks.filter((d) => soloDeckUsable(d));
    return (
      <div className="min-w-0">
        <h2 className="text-xl font-black">
          <span className="en-label mr-3">SOLO PLAY</span>
          一人回し
        </h2>
        {notice && (
          <p className="mt-3 rounded-lg bg-[var(--surface2)] px-3 py-2 text-sm font-bold text-[var(--bad)]" role="alert">
            {notice}
          </p>
        )}
        {deckOptions.length === 0 ? (
          <p className="mt-6 rounded-[var(--radius)] border border-dashed border-[var(--border)] p-6 text-center text-sm text-[var(--dim)]">
            {state.decks.length === 0
              ? "マイデッキがまだありません。"
              : "メンバー48枚・ライブ12枚がそろったデッキがありません。"}
          </p>
        ) : (
          <div className="lcorner mt-4 space-y-4 border border-[var(--border)] bg-[var(--surface)] p-4">
            {(
              [["自分のデッキ", myDeckId, setMyDeckId]] as Array<
                [string, number | null, (id: number | null) => void]
              >
            ).map(([label, value, setter]) => {
              return (
                <label key={label} className="block min-w-0">
                  <span className="text-sm font-black">
                    <span className="en-label mr-2">DECK</span>
                    {label}
                  </span>
                  <select
                    aria-label={label}
                    value={value ?? ""}
                    onChange={(e) => setter(Number(e.target.value) || null)}
                    className="mt-1 min-h-12 w-full min-w-0 max-w-full border border-[var(--border)] bg-white px-3 py-2.5 text-base"
                  >
                    <option value="" disabled>
                      デッキを選んでください
                    </option>
                    {deckOptions.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}（メンバー{d.memberCount} / ライブ{d.liveCount} / エネルギー{d.energyCount}）
                      </option>
                    ))}
                  </select>
                </label>
              );
            })}
            <label className="flex min-h-12 cursor-pointer items-start gap-3 border border-[var(--border)] bg-white px-3 py-2.5">
              <input
                type="checkbox"
                checked={editorChecked}
                onChange={(e) => setEditorChecked(e.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]"
              />
              <span className="min-w-0">
                <span className="block text-sm font-black">
                  <span className="en-label mr-2">EDITOR</span>
                  エディターモード
                </span>
                <span className="mt-0.5 block text-xs leading-relaxed text-[var(--dim)]">
                  盤面を自由に作って、ライブの成功率を確かめる
                </span>
              </span>
            </label>
            <button
              type="button"
              disabled={
                starting ||
                myDeckId === null ||
                !deckOptions.some((d) => d.id === myDeckId)
              }
              onClick={() => {
                if (myDeckId !== null) void startGame(myDeckId, editorChecked);
              }}
              className="min-h-14 w-full bg-[var(--accent)] py-3 text-lg font-black text-[var(--on-accent)] disabled:opacity-50"
            >
              {starting
                ? "デッキを読み込み中…"
                : editorChecked
                  ? "エディターモードで開始 ›"
                  : "シャッフルして開始 ›"}
            </button>
          </div>
        )}
      </div>
    );
  }

  const phaseShort =
    game.phase === "mulligan"
      ? "マリガン"
      : game.phase === "normal"
        ? "メイン"
        : game.phase === "liveSet"
          ? "ライブセット"
          : game.phase === "performance"
            ? "パフォーマンス"
            : game.phase === "judgment"
              ? "勝敗判定"
              : "終了";
  const nowLabel =
    game.phase === "finished"
      ? "終了"
      : `T${game.turn} ${phaseShort}${game.phase === "mulligan" || game.phase === "judgment" ? "" : "フェイズ"}`;
  const me = game.players[0];
  const zonesNow: ZonesNow = {
    waiting: me.waiting.map(cardRefOf),
    success: me.success.map(cardRefOf),
    deckCount: me.deck.length,
    handCount: me.hand.length,
  };
  const renderLogThumb = (card: { id: number; name: string; cardNumber: string }, className: string) => (
    <CardImage card={card} alt={card.name} size="small" className={`${className} overflow-hidden text-[8px]`} />
  );
  const cardById = new Map<number, Card>();
  for (const list of [me.deck, me.hand, me.waiting, me.success, me.cheer, me.liveZone, me.energy, me.energyDeck]) {
    for (const c of list) cardById.set(c.card.id, c.card);
  }
  for (const m of me.stage) {
    if (!m) continue;
    cardById.set(m.card.id, m.card);
    for (const u of m.underCards ?? []) cardById.set(u.card.id, u.card);
  }
  const pendingCount = pendingList(game).length;
  const statusText =
    game.phase === "finished"
      ? phaseTitle(game)
      : game.activeResolution
        ? "能力解決中"
        : pendingCount > 0
          ? `待機能力${pendingCount}件`
          : "あなたの操作待ち";
  const actorPlayer = game.players[game.actor];
  const actorHearts = ownedHeartsOf(game, game.actor);
  // PC右パネル用: 下敷きのあるメンバー一覧。
  const underHolders = ([0, 1] as Side[]).flatMap((side) =>
    game.players[side].stage.flatMap((member, area) =>
      member &&
      ((member.underEnergy?.length ?? 0) > 0 ||
        (member.underCards?.length ?? 0) > 0)
        ? [{ side, area, member }]
        : [],
    ),
  );
  const phaseIndex =
    game.phase === "normal"
      ? 3
      : game.phase === "liveSet" || game.phase === "performance" || game.phase === "judgment"
        ? 4
        : -1;
  const phaseEn =
    game.phase === "mulligan"
      ? "MULLIGAN"
      : game.phase === "normal"
        ? "MAIN PHASE"
        : game.phase === "liveSet"
          ? "LIVE SET"
          : game.phase === "performance"
            ? "PERFORMANCE"
            : game.phase === "judgment"
              ? "JUDGMENT"
              : "FINISHED";
  const soloMenuGroups: Array<{
    title: string;
    en: string;
    items: Array<{ label: string; run: () => void }>;
  }> = [
    {
      title: "進め方",
      en: "GAME",
      items: [
        ...(game.editor
          ? [
              { label: "最初から作り直す（全部未配置）", run: () => void startGame(game.config.myDeckId, true) },
            ]
          : [{ label: "最初からやり直す", run: () => void startGame(game.config.myDeckId) }]),
        ...(game.editor || game.phase === "mulligan" || game.phase === "finished"
          ? []
          : [
              {
                label: effectMode ? "自由移動を終わる" : "カードを自由に動かす（ルール無視）",
                run: () => {
                  setEffectMode(!effectMode);
                  setNotice(effectMode ? "" : "自由移動ON：手札・ステージ・ライブのカードを好きな場所へドラッグできます");
                },
              },
            ]),
        { label: "デッキを変える", run: () => setConfirmReset(true) },
      ],
    },
  ];
  // ライブ成功確率（今はパフォーマンス中だけ、エールの結果から計算した値を出す）。
  const odds = game.editor ? null : liveOddsOf(game, game.actor);
  const oddsText = !odds
    ? null
    : odds.decided
      ? odds.low >= 1
        ? "成功確定"
        : "失敗確定"
      : (odds.low * 100).toFixed(1) === (odds.high * 100).toFixed(1)
        ? `${(odds.low * 100).toFixed(1)}%`
        : `${(odds.low * 100).toFixed(1)}〜${(odds.high * 100).toFixed(1)}%`;
  // 所持ハート・ブレード・スコアの1行（以前の中央バーの中身）。
  const heartsLine = (
    <span
      className="flex min-w-0 items-center gap-2 overflow-x-auto whitespace-nowrap text-sm font-black [scrollbar-width:none]"
      aria-label="所持ハートとブレードの集計"
    >
      {me.cheer.length > 0 && (
        <button
          type="button"
          aria-label={`エールでめくれたカード${me.cheer.length}枚を中央に表示する`}
          className="min-h-8 shrink-0 bg-[var(--accent)] px-2 text-[11px] font-black text-white"
          onClick={() => setCheerCenterSide(0)}
        >
          エール{me.cheer.length}枚
        </button>
      )}
      {[1, 2, 3, 4, 5, 6]
        .filter((i) => (actorHearts.hearts[i] ?? 0) > 0)
        .map((i) => (
          <span key={i} className="font-orb shrink-0">
            {renderCardText(HEART_EMOJI[i] ?? "")}
            {actorHearts.hearts[i]}
          </span>
        ))}
      {actorHearts.all > 0 && (
        <span className="font-orb shrink-0">
          {renderCardText("🌈")}
          {actorHearts.all}
        </span>
      )}
      <span className="font-orb shrink-0">
        {renderCardText("🗡️")}
        {bladeTotalOf(game, game.actor)}
      </span>
      {actorPlayer.liveZone.length > 0 && (
        <span className="font-orb shrink-0">⭐{liveScoreOf(game, game.actor)}</span>
      )}
    </span>
  );
  // スマホ用: ハート6色・ALL・ブレード・スコアを、0でも常に全部出す（表示の増減で枠がずれないように）。
  const statsGrid = (
    <span
      className="grid grid-cols-5 gap-x-1 gap-y-0.5 text-[11px] font-black leading-tight"
      aria-label="所持ハートとブレードの集計"
    >
      {[1, 2, 3, 4, 5, 6].map((i) => (
        <span key={i} className={`font-orb flex items-center gap-px ${(actorHearts.hearts[i] ?? 0) === 0 ? "opacity-40" : ""}`}>
          {renderCardText(HEART_EMOJI[i] ?? "")}
          {actorHearts.hearts[i] ?? 0}
        </span>
      ))}
      <span className={`font-orb flex items-center gap-px ${actorHearts.all === 0 ? "opacity-40" : ""}`}>
        {renderCardText("🌈")}
        {actorHearts.all}
      </span>
      <span className="font-orb flex items-center gap-px">
        {renderCardText("🗡️")}
        {bladeTotalOf(game, game.actor)}
      </span>
      <span className="font-orb flex items-center gap-px">⭐{liveScoreOf(game, game.actor)}</span>
    </span>
  );
  const probaPanel = (compact: boolean) => game.editor ? editorProbaPanel(game, compact) : compact ? (
    <section
      aria-label="ライブ成功確率"
      className="flex min-h-0 flex-col justify-center gap-0.5 overflow-hidden border border-[var(--cyan)] bg-white/80 px-1.5 py-1"
    >
      <p className="flex min-h-5 min-w-0 items-center gap-1.5 leading-none">
        <span className="shrink-0 text-[11px] font-black">ライブ成功確率</span>
        {me.cheer.length > 0 && (
          <button
            type="button"
            aria-label={`エールでめくれたカード${me.cheer.length}枚を中央に表示する`}
            className="ml-auto min-h-5 shrink-0 bg-[var(--accent)] px-1.5 text-[10px] font-black text-white"
            onClick={() => setCheerCenterSide(0)}
          >
            エール{me.cheer.length}
          </button>
        )}
      </p>
      <p className="flex min-w-0 items-baseline gap-1 leading-none">
        <span className="font-orb text-base">{oddsText ?? "--%"}</span>
        {odds?.incomplete && !odds.decided && (
          <span className="text-[9px] font-black text-[var(--dim)]" title="自動で処理しきれない能力があり、その効果は数字に入っていません">※一部未反映</span>
        )}
      </p>
      {statsGrid}
    </section>
  ) : (
    <section
      aria-label="ライブ成功確率"
      className={`border-2 border-dashed border-[var(--cyan)] bg-white/80 ${compact ? "flex min-h-0 items-center gap-2 overflow-hidden px-2 py-1" : "flex flex-col gap-1.5 p-3"}`}
    >
      <div className={compact ? "min-w-0 flex-1" : ""}>
        <p className="flex items-center gap-1.5 text-xs font-black">
          ライブ成功確率
        </p>
        <p className="flex min-w-0 items-baseline gap-2">
          <span className={`font-orb ${compact ? "text-lg" : "text-2xl"}`}>{oddsText ?? "--%"}</span>
          {odds?.incomplete && !odds.decided && (
            <span className="text-[10px] font-black text-[var(--dim)]" title="自動で処理しきれない能力があり、その効果は数字に入っていません">※一部未反映</span>
          )}
        </p>
        {heartsLine}
      </div>
    </section>
  );

  return (
    <div
      className="flex h-full min-h-0 min-w-0 flex-col text-[var(--text)]"
      onPointerDown={onBoardPointerDown}
    >
      <h2 className="sr-only">一人回し</h2>
      <p className="sr-only" role="status">{statusText}</p>
      {/* 上のバー: ターン・フェイズ／ライブ成功の数／メニュー・終了（PCは横幅いっぱい）。 */}
      <header className="relative z-30 flex h-14 shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] pl-3 pr-2 lg:h-16 lg:gap-3 lg:pl-6 lg:pr-4">
        <p className="flex shrink-0 items-baseline gap-2">
          {game.editor ? (
            wideScreen ? (
              <>
                <span className="font-orb text-2xl lg:text-3xl">EDITOR</span>
                <span className="text-sm font-black">
                  エディターモード
                </span>
              </>
            ) : (
              <span className="text-base font-black">
                エディター
                <span className="ml-1 text-xs text-[var(--dim)]">
                  盤面づくり
                </span>
              </span>
            )
          ) : wideScreen ? (
            <>
              <span className="font-orb text-2xl lg:text-3xl">T{game.turn}</span>
              <span className="en-label">// {phaseEn}</span>
            </>
          ) : (
            // スマホ: 「ターン◯」だけ。フェイズの表示は省いて詰める。
            <span className="text-lg font-black">
              ターン<span className="font-orb ml-0.5 text-2xl">{game.turn}</span>
            </span>
          )}
        </p>
        {wideScreen && !game.editor && (
          <ol aria-label="フェイズ" className="ml-2 flex items-center gap-1">
            {SOLO_PHASES.map((name, i) => (
              <li
                key={name}
                aria-current={i === phaseIndex ? "step" : undefined}
                className={`cut px-3 py-1.5 text-xs font-black ${
                  i === phaseIndex ? "bg-[var(--ink)] text-white" : "bg-[var(--surface2)] text-[var(--dim)]"
                }`}
              >
                {name}
              </li>
            ))}
          </ol>
        )}
        {wideScreen && <EqualizerMark />}
        <span className="flex-1" />
        {/* スマホは盤面の左上に成功ライブ置き場を出すので、ヘッダーには出さない。 */}
        {wideScreen && !game.editor && (
          <p className="flex shrink-0 items-center gap-2" aria-label={`ライブ成功 ${me.success.length}/3`}>
            <span className="en-label">LIVE SUCCESS</span>
            <Diamonds filled={me.success.length} total={3} size={20} />
            <span className="font-orb text-sm lg:text-xl">{me.success.length}/3</span>
          </p>
        )}
        {game.bladeHeartMissing && (
          <button
            type="button"
            aria-label="公式リストを更新する"
            className="min-h-11 shrink-0 bg-[var(--gold)] px-2 text-xs font-black text-black disabled:opacity-50"
            disabled={syncing}
            onClick={onSyncCatalog}
            title="メンバーのブレードハートが未取得のカードがあります。公式リストを更新するとエールのハート判定が正確になります。"
          >
            {syncing ? "更新中…" : "⚠"}
          </button>
        )}
        {effectMode && (
          <button
            type="button"
            aria-label="補助操作を開く"
            className="min-h-11 shrink-0 border border-[var(--border)] bg-white px-2.5 text-xs font-black"
            onClick={() => setShowAssist(true)}
          >
            自由移動中
          </button>
        )}
        {!wideScreen && (
          <button
            type="button"
            className="min-h-11 shrink-0 border border-[var(--ink)] bg-white px-3 text-sm font-black"
            onClick={() => setShowLog(true)}
          >
            ログ
          </button>
        )}
        <div className="relative shrink-0">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="メニュー"
            className="min-h-11 min-w-11 border border-[var(--border)] bg-white px-3 text-sm font-black"
            onClick={() => setMenuOpen((v) => !v)}
          >
            ︙{wideScreen ? " メニュー" : ""}
          </button>
          {menuOpen && wideScreen && (
            <div className="absolute right-0 top-full z-50 mt-1 w-72 border border-[var(--border)] bg-white p-2 shadow-xl" role="menu">
              {soloMenuGroups.map((group) => (
                <div key={group.title} className="py-1">
                  <p className="en-label px-2 py-1">{group.en}</p>
                  {group.items.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      role="menuitem"
                      className="flex min-h-11 w-full items-center justify-between px-2 text-left text-sm font-bold hover:bg-[var(--surface2)]"
                      onClick={() => {
                        setMenuOpen(false);
                        item.run();
                      }}
                    >
                      {item.label}
                      <span aria-hidden className="text-[var(--dim)]">›</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
        {confirmReset ? (
          <button
            type="button"
            className="min-h-11 shrink-0 bg-[var(--bad)] px-3 text-sm font-black text-white"
            onClick={() => {
              setGame(null);
              gameRef.current = null;
              clearHistory();
              setConfirmReset(false);
            }}
          >
            本当に終了
          </button>
        ) : (
          <button
            type="button"
            className="min-h-11 shrink-0 bg-[var(--ink)] px-4 text-sm font-black text-white"
            onClick={() => setConfirmReset(true)}
          >
            終了
          </button>
        )}
      </header>
      {menuOpen && !wideScreen && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={() => setMenuOpen(false)}>
          <section
            aria-label="メニュー"
            className="w-full bg-[var(--surface)] px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <p className="font-black">メニュー</p>
              <button type="button" aria-label="閉じる" className="h-11 w-11 border border-[var(--border)] text-lg" onClick={() => setMenuOpen(false)}>
                ×
              </button>
            </div>
            {soloMenuGroups.map((group) => (
              <div key={group.title} className="mt-2">
                <p className="text-xs font-black text-[var(--dim)]">
                  <span className="en-label mr-2">{group.en}</span>
                  {group.title}
                </p>
                <div className="mt-1 divide-y divide-[var(--line)] border border-[var(--border)] bg-white">
                  {group.items.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      className="flex min-h-12 w-full items-center justify-between px-3 text-left text-sm font-bold"
                      onClick={() => {
                        setMenuOpen(false);
                        item.run();
                      }}
                    >
                      {item.label}
                      <span aria-hidden className="text-[var(--dim)]">›</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </section>
        </div>
      )}
      <div className="flex min-h-0 min-w-0 flex-1">
      {/* 盤面列。スマホではこれが全幅、パソコンでは右に情報パネルが並ぶ。 */}
      <div className="solo-spot relative isolate flex h-full min-h-0 min-w-0 flex-1 flex-col">
      {notice && (
        <p
          className="absolute inset-x-2 top-2 z-30 border border-[var(--border)] border-l-[3px] border-l-[var(--accent)] bg-white px-3 py-2 text-center text-xs font-bold text-[var(--bad)] shadow-lg"
          role="alert"
        >
          {notice}
          <button
            type="button"
            aria-label="お知らせを閉じる"
            className="ml-2 min-h-0 rounded-full bg-[var(--surface2)] px-2 py-0.5 text-[11px] font-black text-[var(--text)]"
            onClick={() => setNotice("")}
          >
            閉じる
          </button>
        </p>
      )}

      {game.editor?.stage === "setup" ? renderEditorBoard(game) : renderPlayer(game, 0)}

      {renderAssist(game)}
      {renderResolution(game)}
      {showLog &&
        (wideScreen ? (
          <LogFullView
            events={game.events ?? []}
            currentTurn={game.turn}
            deckName={game.players[0].deckName}
            zones={zonesNow}
            renderThumb={renderLogThumb}
            onOpenCard={onOpenCardPopup}
            onClose={() => setShowLog(false)}
          />
        ) : (
          <LogMobileScreen
            events={game.events ?? []}
            currentTurn={game.turn}
            zones={zonesNow}
            renderThumb={renderLogThumb}
            onOpenCard={onOpenCard}
            onClose={() => setShowLog(false)}
          />
        ))}

      {renderCheerCenter(game)}
      {renderSheet(game)}
      {renderSuccessPick(game)}
      {renderPlaceConfirm(game)}
      {renderPerfPopup()}
      {renderMilled(game)}
      {renderMulliganScreen(game)}
      {renderOrderPrompt(game)}
      {cutIn && (
        <div
          key={cutIn.key}
          aria-live="polite"
          className="pointer-events-none fixed inset-0 z-[60] flex items-center overflow-hidden"
        >
          <div
            className={`turn-cutin-band w-full px-6 py-5 text-center shadow-2xl ${
              cutIn.tone === "ability"
                ? "bg-[var(--cyan)] text-white"
                : cutIn.tone === "live"
                  ? "bg-[var(--gold)] text-black"
                  : "bg-[var(--accent)] text-[var(--on-accent)]"
            }`}
          >
            <p className="text-xs font-black tracking-[0.3em] opacity-80">{cutIn.top}</p>
            <p className="mt-1 break-words text-2xl font-black">{renderCardText(cutIn.label)}</p>
          </div>
        </div>
      )}
      {renderListModal(game)}
      {renderPeek(game)}
      </div>

      {/* パソコン幅（lg以上）だけの右側パネル: 左にカード情報、右にログ列。
          スマホでは表示されず、従来どおりシート／モーダルで確認する。 */}
      <aside
        aria-label="カード情報と対戦ログ"
        className="hidden h-full min-h-0 w-[340px] shrink-0 flex-col border-l border-[var(--border)] lg:flex xl:w-[400px]"
      >
        <section
          aria-label="カード情報"
          className="flex h-[42%] min-h-[220px] shrink-0 flex-col border-b border-[var(--border)] bg-[var(--surface)] p-3 text-left"
        >
          <p className="en-label mb-1">CARD DATA</p>
          {(() => {
            const card = inspectId === null ? undefined : cardById.get(inspectId);
            if (!card) {
              return (
                <p className="py-2 text-left text-xs leading-relaxed text-[var(--dim)]">
                  カードを選ぶと詳細が表示されます
                </p>
              );
            }
            return (
              <button
                type="button"
                onClick={() => onOpenCard(card.id)}
                aria-label={`${card.name}の詳しい効果を見る`}
                className="flex min-h-0 w-full min-w-0 flex-1 items-start gap-3 text-left"
              >
                <span className="lcorner block h-full max-h-[300px] shrink-0">
                  <CardImage
                    card={card}
                    alt=""
                    size="small"
                    inspectOnHover={false}
                    className="h-full w-auto max-w-[180px] rounded-md object-contain"
                    style={{ aspectRatio: "5 / 7" }}
                  />
                </span>
                <span className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
                  <span className="block text-base font-black leading-snug">{card.name}</span>
                  <span className="block text-[11px] text-[var(--dim)]">{card.cardNumber}</span>
                  <span className="mt-1 min-h-0 flex-1 overflow-y-auto text-[13px] leading-relaxed">
                    {renderCardText(card.text || "（効果なし）")}
                  </span>
                  <span className="mt-1 block shrink-0 text-[11px] font-bold text-[var(--cyan)]">
                    押すと詳しく見る ›
                  </span>
                </span>
              </button>
            );
          })()}
        </section>

        {pendingList(game).length > 0 && (
          <section
            aria-label={`待機中の能力${pendingList(game).length}件`}
            className="max-h-40 shrink-0 overflow-y-auto border-t border-[var(--border)] px-4 py-3"
          >
            <h3 className="text-xs font-black text-[var(--dim)]">
              待機中の能力（{pendingList(game).length}件）
            </h3>
            <ul className="mt-2 space-y-1.5">
              {pendingList(game).map((item) => {
                const ability = parsedAbilities(item.sourceCard)[item.abilityIndex];
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-label={`${item.sourceCard.name}の詳細を右側に表示する`}
                      onClick={() => setInspectCardId(item.sourceCard.id)}
                      className="flex w-full min-w-0 items-center gap-2 rounded-lg bg-[var(--surface2)] px-2.5 py-1.5 text-left text-xs font-bold"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {sideLabel(game, item.side)}「{item.sourceCard.name}」
                        {triggerIcons([TRIGGER_LABELS[item.trigger]])}
                      </span>
                      {!ability?.supported && (
                      <span
                        className={`shrink-0 rounded-full px-1.5 py-px text-[10px] font-black ${
                          ability?.supported
                            ? "bg-[var(--good)] text-white"
                            : ability?.partial
                              ? "bg-[var(--gold)] text-black"
                              : "bg-[var(--bad)] text-white"
                        }`}
                      >
                        {ability?.supported
                          ? "自動処理"
                          : ability?.partial
                            ? "一部自動"
                            : "手動補助"}
                      </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {underHolders.length > 0 && (
          <section
            aria-label="メンバーの下のカード"
            className="max-h-44 shrink-0 overflow-y-auto border-t border-[var(--border)] px-4 py-3"
          >
            <h3 className="text-xs font-black text-[var(--dim)]">メンバーの下</h3>
            <ul className="mt-2 space-y-1.5">
              {underHolders.map(({ side, area, member }) => (
                <li key={`${side}-${member.uid}`} className="text-xs leading-relaxed">
                  <button
                    type="button"
                    aria-label={`${member.card.name}の詳細を右側に表示する`}
                    onClick={() => setInspectCardId(member.card.id)}
                    className="font-black text-[var(--text)] underline decoration-[var(--dim)] underline-offset-2"
                  >
                    {SIDE_NAMES[side]}・{AREA_NAMES[area]} {member.card.name}
                  </button>
                  <span className="text-[var(--dim)]">
                    ：{renderCardText(`⚡×${member.underEnergy?.length ?? 0}`)}・下×
                    {member.underCards?.length ?? 0}
                    {(member.underCards?.length ?? 0) > 0 &&
                      `（${(member.underCards ?? []).map((c) => c.card.name).join("、")}）`}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {game.editor?.stage === "setup" ? (
          renderEditorUnplacedPanel(game)
        ) : (
          <LogPanel
            events={game.events ?? []}
            currentTurn={game.turn}
            nowLabel={nowLabel}
            zones={zonesNow}
            renderThumb={renderLogThumb}
            onOpenCard={onOpenCard}
            onExpand={() => setShowLog(true)}
          />
        )}
      </aside>
      </div>
      {/* エディターのポップアップは右側パネルより手前に出す。 */}
      {renderEditorModals(game)}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ルート
// ---------------------------------------------------------------------------

type Tab = "catalog" | "mydecks" | "solo";

type Toast = {
  id: number;
  message: string;
  kind: "success" | "error" | "info";
  actionLabel?: string;
};

export function App() {
  const queryClient = useQueryClient();
  const invalidateDeckData = useInvalidateDeckData();
  // 起動・再読み込み時は常にカードリストから始める（編集中デッキなし）。
  // 同一セッション内のタブ移動では編集中デッキも検索条件も維持する。
  const [tab, setTab] = useState<Tab>("catalog");
  const [notice, setNotice] = useState("");
  const tabScrollRef = useRef<Partial<Record<Tab, number>>>({});
  const switchTab = useCallback(
    (next: Tab) => {
      setNotice("");
      const scroller = getPageScroller();
      if (scroller) tabScrollRef.current[tab] = scroller.scrollTop;
      setTab(next);
      requestAnimationFrame(() => {
        const el = getPageScroller();
        if (el) el.scrollTop = tabScrollRef.current[next] ?? 0;
      });
    },
    [tab],
  );
  const goCatalogTop = useCallback(() => {
    switchTab("catalog");
    tabScrollRef.current.catalog = 0;
    requestAnimationFrame(() => {
      const el = getPageScroller();
      if (el) el.scrollTop = 0;
    });
  }, [switchTab]);

  // 編集中デッキは保存済みデッキそのもの。枚数・構築メモの変更は
  // その場で画面へ反映し、サーバーへ自動保存する。
  const [editingDeck, setEditingDeck] = useState<EditingDeck | null>(null);
  const editingDeckRef = useRef<EditingDeck | null>(null);
  const startupHandledRef = useRef(false);
  // 前回セッションで編集中だったデッキは、起動時に編集対象へ戻さず
  // 下書きとしてマイデッキに保管する（デッキ自体は自動保存済みで、
  // グループ・メモ・キーカード・デッキコードもそのまま）。
  const [parkedDeckId] = useState<number | null>(() =>
    readStoredDeckId(EDITING_DECK_STORAGE_KEY),
  );
  const [draftDeckId, setDraftDeckId] = useState<number | null>(
    () => parkedDeckId ?? readStoredDeckId(DRAFT_DECK_STORAGE_KEY),
  );
  const draftDeckIdRef = useRef(draftDeckId);
  // 旧方式で端末に残っている編集内容は、起動時に一度だけ移行する。
  const [legacyDraft] = useState<LegacyDeckDraft | null>(() =>
    loadLegacyDeckDraft(),
  );
  const [migrationState, setMigrationState] = useState<
    "pending" | "done" | "failed"
  >(legacyDraft ? "pending" : "done");
  const migrationStartedRef = useRef(false);
  const migrationBlocked = migrationState !== "done";
  const [deckPopupOpen, setDeckPopupOpen] = useState(false);
  const [viewDeckId, setViewDeckId] = useState<number | null>(null);
  const [detail, setDetail] = useState<{ id: number; canEdit: boolean; siblings?: number[]; popup?: boolean } | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [soloGameActive, setSoloGameActive] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SOLO_STORAGE_KEY) !== null;
    } catch {
      return false;
    }
  });

  const state = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}) });
  const data = state.data;
  const editingStats = useMemo(
    () => analyzeDeckEntries(editingDeck?.entries ?? []),
    [editingDeck?.entries],
  );
  const deckCounts = useMemo(
    () => new Map((editingDeck?.entries ?? []).map((e) => [e.card.id, e.count])),
    [editingDeck?.entries],
  );

  const deckBaseTotals = useMemo(() => {
    const totals = new Map<string, number>();
    for (const e of editingDeck?.entries ?? []) {
      totals.set(e.card.baseNumber, (totals.get(e.card.baseNumber) ?? 0) + e.count);
    }
    return totals;
  }, [editingDeck?.entries]);

  const showToast = useCallback(
    (message: string, kind: Toast["kind"] = "success", actionLabel?: string) => {
      if (toastTimerRef.current !== undefined) clearTimeout(toastTimerRef.current);
      setToast({ id: Date.now(), message, kind, actionLabel });
      toastTimerRef.current = setTimeout(() => setToast(null), 3200);
    },
    [],
  );

  const applyDraftDeckId = useCallback((id: number | null) => {
    draftDeckIdRef.current = id;
    setDraftDeckId(id);
    try {
      if (id !== null) {
        localStorage.setItem(DRAFT_DECK_STORAGE_KEY, String(id));
      } else {
        localStorage.removeItem(DRAFT_DECK_STORAGE_KEY);
      }
    } catch {
      // 覚えられなくても下書き表示以外は続けられる。
    }
  }, []);

  // 起動時に前回の編集中デッキを下書きへ移す。以後はこのセッションで
  // 選ぶ・作るまで編集中デッキなしのまま。
  useEffect(() => {
    if (parkedDeckId === null) return;
    try {
      localStorage.removeItem(EDITING_DECK_STORAGE_KEY);
    } catch {
      // 消せなくても次回起動時にまた下書きへ移るだけ。
    }
    applyDraftDeckId(parkedDeckId);
  }, [applyDraftDeckId, parkedDeckId]);

  const applyEditingDeck = useCallback(
    (deck: EditingDeck | null) => {
      editingDeckRef.current = deck;
      setEditingDeck(deck);
      // 下書きを編集再開したら下書き表示を外す。
      if (deck && draftDeckIdRef.current === deck.id) {
        applyDraftDeckId(null);
      }
      try {
        if (deck) {
          localStorage.setItem(EDITING_DECK_STORAGE_KEY, String(deck.id));
        } else {
          localStorage.removeItem(EDITING_DECK_STORAGE_KEY);
        }
      } catch {
        // 覚えられなくても編集は続けられる。
      }
    },
    [applyDraftDeckId],
  );

  const updateEditingDeck = useCallback(
    (id: number, patch: Partial<EditingDeck>) => {
      const current = editingDeckRef.current;
      if (!current || current.id !== id) return;
      const updated = { ...current, ...patch };
      editingDeckRef.current = updated;
      setEditingDeck(updated);
    },
    [],
  );

  // 自動保存キュー。デッキごとに最新の内容だけを保持し、連続した
  // −／＋やメモ入力でも最終状態が保存される。別デッキへ切り替えても
  // 前のデッキの保存はそのまま完了する。
  const recipePendingRef = useRef(new Map<number, DeckEntry[]>());
  const recipeSavingRef = useRef(new Set<number>());
  const recipeTimersRef = useRef(
    new Map<number, ReturnType<typeof setTimeout>>(),
  );
  const savedEntriesRef = useRef(new Map<number, DeckEntry[]>());
  const notePendingRef = useRef(new Map<number, string>());
  const noteSavingRef = useRef(new Set<number>());
  const noteTimersRef = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const savedNoteRef = useRef(new Map<number, string>());
  const deletedDeckIdsRef = useRef(new Set<number>());

  const flushRecipeSave = useCallback(
    async (deckId: number): Promise<void> => {
      const timer = recipeTimersRef.current.get(deckId);
      if (timer) {
        clearTimeout(timer);
        recipeTimersRef.current.delete(deckId);
      }
      if (recipeSavingRef.current.has(deckId)) return;
      const entries = recipePendingRef.current.get(deckId);
      if (!entries) return;
      recipePendingRef.current.delete(deckId);
      recipeSavingRef.current.add(deckId);
      try {
        const result = await api.updateDeckContents({
          deckId,
          entries: entryRefs(entries),
        });
        savedEntriesRef.current.set(deckId, entries);
        updateEditingDeck(deckId, {
          deckCode: result.deckCode,
          deckCodeIssuedAt: result.deckCodeIssuedAt,
          updatedAt: result.updatedAt,
          ...(result.deckCodeRemoved ? { codeRemoved: true } : {}),
        });
        if (result.deckCodeRemoved) {
          showToast(
            "レシピ変更でコードは未発行になりました。再発行が必要です。",
            "info",
          );
        }
        void invalidateDeckData();
      } catch (e) {
        if (!deletedDeckIdsRef.current.has(deckId)) {
          const hasNewer = recipePendingRef.current.has(deckId);
          if (!hasNewer) {
            const saved = savedEntriesRef.current.get(deckId);
            if (saved) updateEditingDeck(deckId, { entries: saved });
          }
          showToast(
            `自動保存に失敗しました${hasNewer ? "" : "。変更前の内容に戻しました"}：${
              e instanceof Error ? e.message : "もう一度お試しください"
            }`,
            "error",
          );
        }
      } finally {
        recipeSavingRef.current.delete(deckId);
        if (recipePendingRef.current.has(deckId)) {
          void flushRecipeSave(deckId);
        }
      }
    },
    [invalidateDeckData, showToast, updateEditingDeck],
  );

  const scheduleRecipeSave = useCallback(
    (deckId: number, entries: DeckEntry[]) => {
      recipePendingRef.current.set(deckId, entries);
      const timer = recipeTimersRef.current.get(deckId);
      if (timer) clearTimeout(timer);
      recipeTimersRef.current.set(
        deckId,
        setTimeout(() => {
          void flushRecipeSave(deckId);
        }, 300),
      );
    },
    [flushRecipeSave],
  );

  const flushNoteSave = useCallback(
    async (deckId: number): Promise<void> => {
      const timer = noteTimersRef.current.get(deckId);
      if (timer) {
        clearTimeout(timer);
        noteTimersRef.current.delete(deckId);
      }
      if (noteSavingRef.current.has(deckId)) return;
      const note = notePendingRef.current.get(deckId);
      if (note === undefined) return;
      notePendingRef.current.delete(deckId);
      noteSavingRef.current.add(deckId);
      try {
        const result = await api.updateDeckNote({ id: deckId, note });
        savedNoteRef.current.set(deckId, note);
        updateEditingDeck(deckId, { updatedAt: result.updatedAt });
        void invalidateDeckData();
      } catch (e) {
        if (!deletedDeckIdsRef.current.has(deckId)) {
          const hasNewer = notePendingRef.current.has(deckId);
          if (!hasNewer) {
            const saved = savedNoteRef.current.get(deckId);
            if (saved !== undefined) updateEditingDeck(deckId, { note: saved });
          }
          showToast(
            `構築メモの自動保存に失敗しました${hasNewer ? "" : "。変更前の内容に戻しました"}：${
              e instanceof Error ? e.message : "もう一度お試しください"
            }`,
            "error",
          );
        }
      } finally {
        noteSavingRef.current.delete(deckId);
        if (notePendingRef.current.has(deckId)) {
          void flushNoteSave(deckId);
        }
      }
    },
    [invalidateDeckData, showToast, updateEditingDeck],
  );

  const scheduleNoteSave = useCallback(
    (deckId: number, note: string) => {
      notePendingRef.current.set(deckId, note);
      const timer = noteTimersRef.current.get(deckId);
      if (timer) clearTimeout(timer);
      noteTimersRef.current.set(
        deckId,
        setTimeout(() => {
          void flushNoteSave(deckId);
        }, 600),
      );
    },
    [flushNoteSave],
  );

  /** 指定デッキの自動保存がすべて終わるまで待つ（発行前など）。 */
  const flushAutosaves = useCallback(
    async (deckId: number): Promise<void> => {
      for (;;) {
        await Promise.all([flushRecipeSave(deckId), flushNoteSave(deckId)]);
        const busy =
          recipePendingRef.current.has(deckId) ||
          recipeSavingRef.current.has(deckId) ||
          notePendingRef.current.has(deckId) ||
          noteSavingRef.current.has(deckId);
        if (!busy) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    },
    [flushNoteSave, flushRecipeSave],
  );

  // 画面を離れる直前にも、待機中の自動保存を送り出す。
  useEffect(() => {
    const flushAll = () => {
      for (const deckId of [...recipePendingRef.current.keys()]) {
        void flushRecipeSave(deckId);
      }
      for (const deckId of [...notePendingRef.current.keys()]) {
        void flushNoteSave(deckId);
      }
    };
    window.addEventListener("pagehide", flushAll);
    return () => window.removeEventListener("pagehide", flushAll);
  }, [flushNoteSave, flushRecipeSave]);

  const loadEditingDeck = useCallback(
    async (id: number): Promise<EditingDeck> => {
      const saved = await api.getDeck({ id });
      const deck = editingDeckFromSaved(saved);
      savedEntriesRef.current.set(id, deck.entries);
      savedNoteRef.current.set(id, deck.note);
      applyEditingDeck(deck);
      return deck;
    },
    [applyEditingDeck],
  );

  // 起動時: 旧方式の編集内容が残っていれば一度だけ保存済みデッキへ
  // 移行してから保存領域を削除する。移行先も前回の編集中デッキも
  // 編集対象には戻さず、下書きとして保管したことを知らせるだけ。
  useEffect(() => {
    if (!data || startupHandledRef.current) return;
    if (legacyDraft && migrationState === "pending") {
      if (migrationStartedRef.current) return;
      migrationStartedRef.current = true;
      void (async () => {
        try {
          const sourceExists =
            legacyDraft.sourceDeckId !== null &&
            data.decks.some((d) => d.id === legacyDraft.sourceDeckId);
          let targetId: number;
          let migrated = false;
          if (legacyDraftNeedsMigration(legacyDraft) || !sourceExists) {
            migrated = true;
            if (sourceExists && legacyDraft.sourceDeckId !== null) {
              targetId = legacyDraft.sourceDeckId;
              await api.updateDeckContents({
                deckId: targetId,
                entries: entryRefs(legacyDraft.entries),
                ...(legacyDraft.name.trim()
                  ? { name: legacyDraft.name.trim() }
                  : {}),
                groupName: legacyDraft.groupName,
                note: legacyDraft.note,
              });
            } else {
              const created = await api.createDeck({
                name: legacyDraft.name.trim(),
                groupName: legacyDraft.groupName,
                note: legacyDraft.note,
                entries: entryRefs(legacyDraft.entries),
              });
              targetId = created.id;
            }
          } else {
            targetId = legacyDraft.sourceDeckId as number;
          }
          try {
            localStorage.removeItem(LEGACY_DECK_DRAFT_STORAGE_KEY);
          } catch {
            // 消せなくても移行自体は完了している。
          }
          setMigrationState("done");
          await invalidateDeckData();
          const saved = await api.getDeck({ id: targetId });
          applyDraftDeckId(targetId);
          setNotice(
            migrated
              ? `以前の編集内容を「${saved.deck.name}」としてマイデッキに保存し、下書きに保管しました。マイデッキから選ぶと編集を再開できます。`
              : `前回編集中だった「${saved.deck.name}」は下書きに保管しました。マイデッキから選ぶと編集を再開できます。`,
          );
        } catch {
          setMigrationState("failed");
          setNotice(
            "以前の編集内容をマイデッキへ移行できませんでした。内容はこの端末に残っているので、再読み込みすると再試行します。",
          );
        }
      })();
      return;
    }
    if (migrationState !== "done") return;
    startupHandledRef.current = true;
    // 旧方式の移行があった場合はそちらの通知で済んでいる。
    if (parkedDeckId === null || legacyDraft) return;
    const parked = data.decks.find((d) => d.id === parkedDeckId);
    if (parked) {
      setNotice(
        `前回編集中だった「${parked.name}」は下書きに保管しました。マイデッキから選ぶと編集を再開できます。`,
      );
    } else if (draftDeckIdRef.current === parkedDeckId) {
      // 保管先のデッキ自体がもう無い場合は下書き表示も残さない。
      applyDraftDeckId(null);
    }
  }, [
    applyDraftDeckId,
    data,
    invalidateDeckData,
    legacyDraft,
    migrationState,
    parkedDeckId,
  ]);

  // 一覧側の名前変更・コード発行などを編集中デッキ表示へ追随させる。
  // 入力中の構築メモは上書きしない。
  const editingSummary = editingDeck
    ? data?.decks.find((d) => d.id === editingDeck.id)
    : undefined;
  useEffect(() => {
    const current = editingDeckRef.current;
    if (!current || !editingSummary) return;
    const noteBusy =
      notePendingRef.current.has(current.id) ||
      noteSavingRef.current.has(current.id) ||
      current.note !== (savedNoteRef.current.get(current.id) ?? current.note);
    const patch: Partial<EditingDeck> = {};
    if (current.name !== editingSummary.name) patch.name = editingSummary.name;
    if (current.groupName !== editingSummary.groupName) {
      patch.groupName = editingSummary.groupName;
    }
    if (!noteBusy && current.note !== editingSummary.note) {
      patch.note = editingSummary.note;
      savedNoteRef.current.set(current.id, editingSummary.note);
    }
    if (current.deckCode !== editingSummary.deckCode) {
      patch.deckCode = editingSummary.deckCode;
    }
    if (current.deckCodeIssuedAt !== editingSummary.deckCodeIssuedAt) {
      patch.deckCodeIssuedAt = editingSummary.deckCodeIssuedAt;
    }
    if (editingSummary.deckCode && current.codeRemoved) {
      patch.codeRemoved = false;
    }
    if (Object.keys(patch).length > 0) updateEditingDeck(current.id, patch);
  }, [editingDeck, editingSummary, updateEditingDeck]);

  // 編集中デッキが一覧から消えていたら、編集中なしに戻して案内する。
  useEffect(() => {
    if (!data || !editingDeck || migrationState !== "done") return;
    if (data.decks.some((d) => d.id === editingDeck.id)) return;
    applyEditingDeck(null);
    setDeckPopupOpen(false);
    setNotice(
      "編集中のデッキがなくなりました（別の端末で消した可能性があります）。",
    );
  }, [applyEditingDeck, data, editingDeck, migrationState]);

  // デッキの自動バックアップ確認: アプリの手直しで保存デッキが消えても、
  // 別保存先のバックアップ（とこの端末に控えた写し）から自動で復元する。
  const backupCheckedRef = useRef<string | null>(null);
  // デッキの読み直しが済むまでは、ほかの端末とそろえる操作をさせない。
  const [syncReady, setSyncReady] = useState(false);
  useEffect(() => {
    const backup = state.data?.deckBackup;
    if (!state.data) return;
    const key = backup?.savedAt ?? "local-only";
    if (backupCheckedRef.current === key) return;
    backupCheckedRef.current = key;
    const loadedDecks = state.data.decks.length;
    void (async () => {
      const savedAtOf = (text: string | null) => {
        if (!text) return 0;
        try {
          const parsed = JSON.parse(text) as { savedAt?: unknown };
          return typeof parsed.savedAt === "number" ? parsed.savedAt : 0;
        } catch {
          return 0;
        }
      };
      let serverText: string | null = null;
      if (backup) {
        try {
          const res = await fetch(backup.url);
          if (res.ok) serverText = await res.text();
        } catch {
          // 端末側の控えで代用する。
        }
      }
      const localText = localStorage.getItem("loveca-deck-backup");
      const text =
        savedAtOf(localText) > savedAtOf(serverText) ? localText : serverText;
      if (!text) {
        startSync();
        setSyncReady(true);
        return;
      }
      try {
        localStorage.setItem("loveca-deck-backup", text);
      } catch {
        // 控えが保存できなくても復元は続ける。
      }
      try {
        const result = await api.restoreDeckBackup({ backup: text });
        if (result.restored > 0) {
          // ページを開いたときの読み直しは毎回のことなので、知らせない。
          if (loadedDecks > 0) setNotice(
            `バックアップから${result.restored}個のデッキを復元しました（${result.restoredNames.join("、")}）`,
          );
          void queryClient.invalidateQueries({ queryKey: ["state"] });
        }
        startSync();
        setSyncReady(true);
      } catch {
        backupCheckedRef.current = null;
      }
    })();
  }, [state.data, queryClient]);

  const sync = useMutation({
    mutationFn: () => api.syncCards({}),
    onError: () => {},
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["state"] });
      void queryClient.invalidateQueries({ queryKey: ["cards"] });
    },
  });

  // 共通のデッキ置き場: 編集の保存中は見送り、届いた変更は編集中の画面にも出す。
  useEffect(() => {
    setSyncHooks({
      busy: () =>
        recipePendingRef.current.size +
          recipeSavingRef.current.size +
          notePendingRef.current.size +
          noteSavingRef.current.size >
        0,
      onApplied: ({ changedIds, copies }) => {
        const editing = editingDeckRef.current;
        if (editing && changedIds.includes(editing.id)) void loadEditingDeck(editing.id);
        if (copies.length > 0) {
          setNotice(
            `2台の端末で別々に変えたデッキがあったので、片方を${copies.map((n) => `「${n}」`).join("")}として残しました。`,
          );
        }
      },
    });
  }, [loadEditingDeck]);
  const [syncOpen, setSyncOpen] = useState(false);
  const [linkCode, setLinkCode] = useState<string | null>(null);
  // QRコードから開いたとき: 合言葉を住所欄から消して、つなぐか確認する。
  useEffect(() => {
    const readLink = () => {
      if (!location.hash.startsWith("#link=")) return;
      const code = parsePassphrase(location.hash);
      history.replaceState(null, "", location.pathname + location.search);
      if (!code) {
        setNotice("つなぐためのリンクが正しくありません。QRコードをもう一度読み取ってください。");
      } else if (syncEngine.getStatus().code === code) {
        setNotice("この端末は、もうつながっています。");
      } else {
        setLinkCode(code);
        setSyncOpen(true);
      }
    };
    readLink();
    window.addEventListener("hashchange", readLink);
    return () => window.removeEventListener("hashchange", readLink);
  }, []);

  const wideScreen = useWideScreen();
  const [wishOpen, setWishOpen] = useState(false);
  const openCard = useCallback(
    (id: number, canEdit = true, siblings?: number[]) => {
      setInspectCardId(id);
      // ポップアップ表示中は、広い画面でも詳細シートを前面に出す。
      if (!wideScreen || tab === "catalog" || deckPopupOpen || viewDeckId !== null) {
        setDetail({ id, canEdit, siblings });
      }
    },
    [wideScreen, tab, deckPopupOpen, viewDeckId],
  );

  const setDeckCount = useCallback(
    (card: Card, next: number): boolean => {
      const current = editingDeckRef.current;
      if (!current) {
        showToast(
          "編集中のデッキがありません。マイデッキでデッキを選ぶか作ってください。",
          "info",
          "マイデッキへ",
        );
        return false;
      }
      const existing = current.entries.find((e) => e.card.id === card.id);
      const currentCount = existing?.count ?? 0;
      if (next === currentCount) return true;
      if (next > currentCount) {
        // 上限を超える追加は、注意を出さずに受け付けない（＋ボタンも押せない）。
        if (next > 12) return false;
        if (card.kind !== "エネルギー") {
          const baseTotal = current.entries
            .filter((e) => e.card.baseNumber === card.baseNumber)
            .reduce((sum, e) => sum + e.count, 0);
          if (baseTotal + (next - currentCount) > 4) return false;
        }
      }
      const entries = sortDeckEntries(
        [
          ...current.entries.filter((e) => e.card.id !== card.id),
          ...(next > 0 ? [{ card, count: next }] : []),
        ].filter((e) => e.count > 0),
      );
      updateEditingDeck(current.id, { entries });
      scheduleRecipeSave(current.id, entries);
      return true;
    },
    [scheduleRecipeSave, showToast, updateEditingDeck],
  );

  const setDeckNote = useCallback(
    (note: string) => {
      const current = editingDeckRef.current;
      if (!current) return;
      updateEditingDeck(current.id, { note });
      scheduleNoteSave(current.id, note);
    },
    [scheduleNoteSave, updateEditingDeck],
  );

  const flushEditingAutosaves = useCallback(async () => {
    const current = editingDeckRef.current;
    if (current) await flushAutosaves(current.id);
  }, [flushAutosaves]);

  const startEditingDeck = useCallback(
    async (
      id: number,
      message?: string | ((deck: EditingDeck) => string),
    ) => {
      try {
        const deck = await loadEditingDeck(id);
        setViewDeckId(null);
        setDeckPopupOpen(false);
        goCatalogTop();
        setNotice(
          typeof message === "function"
            ? message(deck)
            : (message ??
              `「${deck.name}」を編集中にしました。`),
        );
      } catch (e) {
        showToast(
          e instanceof Error ? e.message : "デッキを読み込めませんでした",
          "error",
        );
      }
    },
    [goCatalogTop, loadEditingDeck, showToast],
  );

  const requestEditDeck = useCallback(
    (id: number) => {
      if (migrationBlocked) {
        showToast(
          "以前の編集内容の移行が終わるまで、デッキを切り替えられません。",
          "info",
        );
        return;
      }
      if (editingDeckRef.current?.id === id) {
        setViewDeckId(null);
        goCatalogTop();
        return;
      }
      void startEditingDeck(id);
    },
    [goCatalogTop, migrationBlocked, showToast, startEditingDeck],
  );

  const handleCreatedDeck = useCallback(
    (id: number) => {
      void startEditingDeck(
        id,
        (deck) =>
          `「${deck.name}」を作成し、編集中にしました。`,
      );
    },
    [startEditingDeck],
  );

  const handleImportedDeck = useCallback(
    (id: number, message: string) => {
      void startEditingDeck(id, `${message} 編集中デッキにしました。`);
    },
    [startEditingDeck],
  );

  const handleDeckDeleted = useCallback(
    (id: number) => {
      deletedDeckIdsRef.current.add(id);
      recipePendingRef.current.delete(id);
      notePendingRef.current.delete(id);
      const recipeTimer = recipeTimersRef.current.get(id);
      if (recipeTimer) clearTimeout(recipeTimer);
      recipeTimersRef.current.delete(id);
      const noteTimer = noteTimersRef.current.get(id);
      if (noteTimer) clearTimeout(noteTimer);
      noteTimersRef.current.delete(id);
      if (viewDeckId === id) setViewDeckId(null);
      if (draftDeckIdRef.current === id) applyDraftDeckId(null);
      if (editingDeckRef.current?.id === id) {
        applyEditingDeck(null);
        setDeckPopupOpen(false);
        setNotice(
          "編集中のデッキを削除しました。",
        );
      }
    },
    [applyDraftDeckId, applyEditingDeck, viewDeckId],
  );

  const catalogEmpty = data !== undefined && data.totalCards === 0;
  const soloBoardActive = tab === "solo" && soloGameActive && !!data && !catalogEmpty;
  // 一人回しの盤面は1画面に収まるので、ページ自体は動かない（スマホで指が触れても
  // 上下に揺れない）ように固定する。盤面を閉じたら元に戻す。
  useEffect(() => {
    if (!soloBoardActive) return;
    const html = document.documentElement;
    const body = document.body;
    const saved = {
      htmlOverflow: html.style.overflow,
      htmlOverscroll: html.style.overscrollBehavior,
      bodyOverflow: body.style.overflow,
      bodyOverscroll: body.style.overscrollBehavior,
      bodyPosition: body.style.position,
      bodyInset: body.style.inset,
      bodyWidth: body.style.width,
    };
    window.scrollTo(0, 0);
    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.overflow = "hidden";
    body.style.overscrollBehavior = "none";
    body.style.position = "fixed";
    body.style.inset = "0";
    body.style.width = "100%";
    return () => {
      html.style.overflow = saved.htmlOverflow;
      html.style.overscrollBehavior = saved.htmlOverscroll;
      body.style.overflow = saved.bodyOverflow;
      body.style.overscrollBehavior = saved.bodyOverscroll;
      body.style.position = saved.bodyPosition;
      body.style.inset = saved.bodyInset;
      body.style.width = saved.bodyWidth;
    };
  }, [soloBoardActive]);

  const tabContent = data && !catalogEmpty && (
    <div
      className={
        soloBoardActive ? "h-full min-h-0" : "mt-5 lg:flex lg:items-start lg:gap-5"
      }
    >
      <div
        className={
          soloBoardActive
            ? "h-full min-h-0"
            : tab === "catalog" || tab === "mydecks"
              ? "min-w-0 flex-1"
              : "mx-auto w-full min-w-0 max-w-5xl flex-1"
        }
      >
        {/* Catalog stays mounted (hidden) while other tabs show, so its
            search conditions and loaded pages survive a tab round-trip. */}
        {tab === "catalog" && wishOpen && (
          <WishlistScreen onBack={() => setWishOpen(false)} onOpen={(id, ids) => openCard(id, true, ids)} />
        )}
        <div hidden={tab !== "catalog" || wishOpen}>
          <Catalog
            onOpenWishlist={() => setWishOpen(true)}
            state={data}
            deckCounts={deckCounts}
            deckName={editingDeck?.name ?? null}
            deckSummary={`メンバー${editingStats.memberCount}/48・ライブ${editingStats.liveCount}/12・エネ${editingStats.energyCount}/12・${editingStats.points}pt`}
            onCount={(card, next) => {
              setDeckCount(card, next);
            }}
            onOpen={(id, ids) => openCard(id, true, ids)}
            onShowDeck={() => setDeckPopupOpen(true)}
            onGoMyDecks={() => switchTab("mydecks")}
          />
        </div>
        {tab === "mydecks" && (
          <MyDecks
            state={data}
            editingDeckId={editingDeck?.id ?? null}
            editingDeckName={editingDeck?.name ?? null}
            draftDeckId={draftDeckId}
            actionsDisabled={migrationBlocked}
            onViewDeck={setViewDeckId}
            onRequestEditDeck={requestEditDeck}
            onCreatedDeck={handleCreatedDeck}
            onImportedDeck={handleImportedDeck}
            onDeckDeleted={handleDeckDeleted}
            onGoCatalog={goCatalogTop}
            onOpenSync={() => setSyncOpen(true)}
          />
        )}
        {syncOpen && syncReady && (
          <SyncPanel
            linkCode={linkCode}
            deckCount={data.decks.length}
            onClose={() => {
              setSyncOpen(false);
              setLinkCode(null);
            }}
          />
        )}
        <div hidden={tab !== "solo"} className="h-full min-h-0">
          <SoloPlay
            state={data}
            deckId={editingDeck?.id ?? null}
            onOpenCard={(id) => openCard(id, false)}
            onOpenCardPopup={(id) => {
              setInspectCardId(id);
              setDetail({ id, canEdit: false, popup: true });
            }}
            onSyncCatalog={() => sync.mutate()}
            syncing={sync.isPending}
            onGameActiveChange={setSoloGameActive}
          />
        </div>
      </div>
    </div>
  );

  const renderNav = (fixed: boolean) => (
    <nav
      aria-label="画面切り替え"
      className={
        fixed
          ? "fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border)] bg-[var(--surface)] pb-safe"
          : "shrink-0 border-t border-[var(--border)] bg-[var(--surface)]"
      }
    >
      <div className="mx-auto grid max-w-5xl grid-cols-3 lg:max-w-[1500px]">
        {(
          [
            ["catalog", "カードリスト"],
            ["mydecks", "マイデッキ"],
            ["solo", "一人回し"],
          ] as Array<[Tab, string]>
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-label={`${label}画面へ`}
            aria-current={tab === value ? "page" : undefined}
            onClick={() => switchTab(value)}
            className={`min-h-12 border-t-[3px] text-[13px] font-black sm:text-sm ${
              tab === value
                ? "border-[var(--accent)] bg-[#fbe6f1] text-[var(--accent)]"
                : "border-transparent text-[var(--dim)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </nav>
  );

  const detailModal = detail !== null && (detail.popup || !wideScreen || tab === "catalog" || deckPopupOpen || viewDeckId !== null) && (
    <CardDetailModal
      cardId={detail.id}
      deckCounts={deckCounts}
      canEditDeck={detail.canEdit && editingDeck !== null}
      deckName={editingDeck?.name ?? null}
      onCount={(card, next) => {
        setDeckCount(card, next);
      }}
      onClose={() => setDetail(null)}
      siblings={detail.siblings}
      onNavigate={(id) => {
        setInspectCardId(id);
        setDetail((d) => (d ? { ...d, id } : d));
      }}
    />
  );

  const overlays = (
    <>
      <WishToastHost />
      {deckPopupOpen && editingDeck && (
        <DeckPopupContent
          mode="edit"
          deckName={editingDeck.name}
          groupName={editingDeck.groupName}
          note={editingDeck.note}
          updatedAt={editingDeck.updatedAt}
          entries={editingDeck.entries}
          stats={editingStats}
          deckId={editingDeck.id}
          deckCode={editingDeck.deckCode}
          deckCodeIssuedAt={editingDeck.deckCodeIssuedAt}
          codeRemoved={editingDeck.codeRemoved}
          onOpenCard={(id) => openCard(id, true)}
          onClose={() => {
            void flushEditingAutosaves();
            setDeckPopupOpen(false);
          }}
          onCount={(card, next) => {
            setDeckCount(card, next);
          }}
          onEdit={null}
          onNoteChange={setDeckNote}
          onNoteBlur={() => {
            void flushEditingAutosaves();
          }}
          onBeforePublish={flushEditingAutosaves}
        />
      )}
      {viewDeckId !== null && (
        <SavedDeckPopup
          deckId={viewDeckId}
          onOpenCard={(id) => openCard(id, false)}
          onClose={() => setViewDeckId(null)}
          onEdit={requestEditDeck}
        />
      )}
      {detailModal}
      {toast && (
        <div
          key={toast.id}
          role={toast.kind === "error" ? "alert" : "status"}
          className={`fixed bottom-safe-offset-20 left-1/2 z-[80] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center gap-2 rounded-xl px-4 py-3 text-sm font-black shadow-xl ${
            toast.kind === "error"
              ? "bg-[var(--bad)] text-white"
              : toast.kind === "info"
                ? "bg-[var(--surface)] text-[var(--text)] ring-2 ring-[var(--accent)]"
                : "bg-[var(--good)] text-white"
          }`}
        >
          <span className="min-w-0 flex-1">{toast.message}</span>
          {toast.actionLabel && (
            <button
              type="button"
              onClick={() => {
                setToast(null);
                switchTab("mydecks");
              }}
              className="shrink-0 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-sm font-black text-[var(--on-accent)]"
            >
              {toast.actionLabel}
            </button>
          )}
          <button
            type="button"
            aria-label="通知を閉じる"
            onClick={() => setToast(null)}
            className="shrink-0 px-1 font-black"
          >
            ✕
          </button>
        </div>
      )}
    </>
  );

  if (soloBoardActive) {
    return (
      <div
        id="page-top"
        className="w-full max-w-full overflow-x-clip text-[var(--text)]"
      >
        <SafeAreaTopScrim backgroundColor="#f7f9fc" />
        {/* 一人回しの間は、下の画面切り替えを出さない（「終了」で開始画面へ戻る）。 */}
        <OneScreen maxWidth="100%">
          <OneScreen.Fill className="min-h-0">{tabContent}</OneScreen.Fill>
        </OneScreen>
        {overlays}
      </div>
    );
  }

  return (
    <DeckBaseTotalsContext value={deckBaseTotals}>
    <div
      id="page-top"
      className="min-h-screen w-full max-w-full overflow-x-clip bg-[var(--bg)] text-[var(--text)]"
    >
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto w-full min-w-0 max-w-5xl px-4 pb-28 pt-4 lg:max-w-[1500px] lg:px-6">
        <header className="flex items-center gap-3">
          <h1 className="shrink-0 text-xl font-black leading-tight">ラブカ デッキビルド</h1>
          <span className="en-label hidden sm:inline">// DECK BUILD</span>
          <span aria-hidden className="h-px min-w-6 flex-1 bg-[var(--cyan-ink)]/50" />
        </header>

        {notice && (
          <p className="notice-bar mt-3 flex items-center gap-2 py-1 pl-3 pr-1 text-sm font-bold" role="status">
            <span className="min-w-0 flex-1 py-1">{notice}</span>
            <button
              type="button"
              aria-label="お知らせを閉じる"
              className="h-9 w-9 shrink-0 text-[var(--dim)]"
              onClick={() => setNotice("")}
            >
              ✕
            </button>
          </p>
        )}

        {state.isPending && <p className="py-16 text-center text-[var(--dim)]">読み込み中…</p>}
        {state.error && (
          <p className="py-16 text-center font-bold text-[var(--bad)]">
            データを読み込めませんでした。再読み込みしてください。
          </p>
        )}

        {data && catalogEmpty && (
          <div className="mt-8 rounded-[var(--radius)] border border-dashed border-[var(--border)] p-8 text-center">
            <p className="text-lg font-black">公式カードリストを読み込みましょう</p>
            <p className="mt-2 text-sm text-[var(--dim)]">
              公式カードリストとラブカポイント制限を取り込みます。
            </p>
            <button
              type="button"
              onClick={() => sync.mutate()}
              disabled={sync.isPending}
              className="mt-5 rounded-xl bg-[var(--accent)] px-6 py-3 font-black text-[var(--on-accent)] disabled:opacity-50"
            >
              {sync.isPending ? "読み込み中…" : "公式カードリストを読み込む"}
            </button>
          </div>
        )}

        {tabContent}

        <footer className="mt-8 border-t border-[var(--border)] pt-3 text-[11px] leading-relaxed text-[var(--dim)]">
          カード情報・画像は公式カードリストから取得。©プロジェクトラブライブ！ ©Bushiroad
        </footer>
      </main>


      {renderNav(true)}

      {overlays}
    </div>
    </DeckBaseTotalsContext>
  );
}

/** Engine surface for scenario tests (not used by the UI). */
export const soloEngineForTest = {
  endNormalPhase,
  bladeTotalOf,
  ownedHeartsOf,
  liveScoreOf,
  requiredHeartsOf,
  checkLives,
  liveOddsOf,
  computeSurplus,
  memberHeartsBladeOf,
  playMember,
  enterMemberToStage,
  startNormalPhase,
  revealLives,
  doCheer,
  judgePerformance,
  endPerformance,
  enterJudgment,
  determineJudgment,
  moveSuccessLive,
  finishTurn,
  advanceResolution,
  startResolution,
  getCurrentPrompt,
  autoSelectionForPrompt,
  pendingList,
  fireAutoEvent,
  evaluateCondition,
  successCardScoreOf,
  liveCardRequiredHeartsOf,
  resolveCount,
  stageMemberCount,
  drawCards,
  refreshDeck,
  nextUid,
  cheerExtra,
  abilityUsedCount,
  enqueueTriggeredAbilities,
  recordTurnEvent,
  recordAreaMoved,
  recordLiveZonePlaced,
  recordLiveZoneToWaiting,
  confirmLiveSet,
  setLiveCard,
  unsetLiveCard,
  finishLiveSet,
  confirmMulligan,
  activatedAbilityState,
  canPayCostSteps,
  decideOppDiscardOrGrantScore,
  decideAiScreamAnswer,
  batonSourcesOf,
  resetStageMemberState,
  handKeepValue,
  startActivatedAbility,
  successScoreOf,
  handCostOf,
  memberCostOf,
  cardCostAtReference,
  liveCardsOf,
  liveCardScoreOf,
  matchesRecoverCard,
  optionalActionFeasible,
  detachLiveSlot,
  cheerGrantedBladeHearts,
  cheerBladeHeartOf,
  effectiveCheerCard,
  gainMemberCandidates,
  successChance,
  editorPlace,
  editorLocate,
  editorToggleWait,
  editorSetEnergy,
  editorClearAll,
  editorDeckToWaiting,
  editorMillTop,
  editorDeckToTop,
  editorWaitingToDeck,
  editorOddsOf,
  editorCheerEffectNames,
  editorPlaceMany,
  editorSetMemberBonus,
  editorSetLiveRequired,
  editorResetStats,
  editorSimBase,
  editorRunCheerOnce,
  editorSimulate,
  editorMigrateSaved,
  buildEditorGame,
  soloDeckUsable,
  buildPlayer,
};
