// 一人回しの「見やすいログ」画面。
// ターン → フェイズ（開始〜ドロー／メイン／ライブ）ごとにまとめ、カード画像付きで表示する。
// 能力は枠で囲んで手順（01・02…）で並べ、複数枚動いたカードはリンクから一覧で確認できる。
// パソコンの右パネル（LogPanel）、大きく開いた画面（LogFullView）、スマホの画面
// （LogMobileScreen）の3つで同じまとめ方を使う。

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { LogCardRef, LogMove, LogZone, SoloLogEvent } from "./soloLogData";

type ThumbRef = { id: number; name: string; cardNumber: string };
export type RenderThumb = (card: ThumbRef, className: string) => ReactNode;

const ZONE_LABEL: Record<LogZone, string> = {
  deck: "山札",
  hand: "手札",
  stage: "ステージ",
  under: "メンバーの下",
  energyDeck: "エネルギーデッキ",
  energy: "エネルギー",
  liveZone: "ライブ置き場",
  cheer: "エール",
  waiting: "控え室",
  success: "成功ライブ",
  gone: "",
};
const AREA_LABEL = ["LEFT", "CENTER", "RIGHT"] as const;

function zoneText(zone: LogZone, area?: number): string {
  if (zone === "stage" && area !== undefined) return AREA_LABEL[area] ?? "ステージ";
  return ZONE_LABEL[zone];
}

/** 元のログ文から「自分（先攻）: 」や能力名の前置きを外して短くする。 */
function cleanText(text: string): string {
  return text
    .replace(/^(自分|相手)（[先後]攻）の?[:：]?\s*/, "")
    .replace(/^「[^」]*」【[^】]*】[:：]\s*/, "")
    .replace(/^[:：]\s*/, "")
    .replace(/（コスト\d+）/g, " ")
    .replace(/（支払い\d+）/g, "")
    .replace(/を(左サイド|センター|右サイド)に登場/, (_m, area: string) => {
      const label = area === "左サイド" ? "LEFT" : area === "センター" ? "CENTER" : "RIGHT";
      return `を ${label} に登場`;
    })
    .replace(/\s*\/\s*相手[^。]*?(。|$)/, "$1")
    .replace(/^ライブ勝敗判定[:：]\s*自分\s*/, "ライブ判定: ")
    .replace(/\s+/g, " ")
    .trim();
}

// ---------------------------------------------------------------------------
// まとめ方（ログのデータ → 表示用の形）
// ---------------------------------------------------------------------------

export interface LogLink {
  key: string;
  label: string;
  /** 小窓の見出し（例: 控え室へ置いたカード 4枚）。 */
  title: string;
  /** どの操作か（例: T1 メイン ・ 津島善子の【登場】）。 */
  context: string;
  cards: LogCardRef[];
  strong?: boolean;
}

interface Chip {
  text: string;
}

interface EventRow {
  type: "event";
  key: string;
  thumb?: LogCardRef;
  text: string;
  chips: Chip[];
  links: LogLink[];
  success?: boolean;
  failure?: boolean;
}
interface AbilityRow {
  type: "ability";
  key: string;
  trigger: string;
  card: ThumbRef & { kind: string };
  steps: Array<{ key: string; text: string; thumb?: LogCardRef; links: LogLink[] }>;
}
type Row = EventRow | AbilityRow;

export interface TurnModel {
  /** 0 = 準備 */
  turn: number;
  label: string;
  startLines: string[];
  main: Row[];
  live: Row[];
  setupLines: string[];
  stats: { draw: number; enter: number; waiting: number; success: number };
}

const PHASE_NAME = { main: "メイン", live: "ライブ", start: "開始〜ドロー", setup: "準備" } as const;

function visibleMoves(ev: SoloLogEvent): LogMove[] {
  return ev.moves.filter((m) => m.from !== "gone" && m.to !== "gone");
}

function linksOf(ev: SoloLogEvent, context: string): LogLink[] {
  const links: LogLink[] = [];
  if (ev.looked && ev.looked.length > 0) {
    links.push({
      key: `${ev.seq}-looked`,
      label: `見た${ev.looked.length}枚`,
      title: `見たカード ${ev.looked.length}枚`,
      context,
      cards: ev.looked,
    });
  }
  for (const m of visibleMoves(ev)) {
    if (m.to === "energy" || m.from === "energyDeck") continue;
    const many = m.cards.length >= 2;
    const always = m.to === "waiting" || m.to === "cheer" || m.to === "success" || m.to === "under";
    if (!many && !always) continue;
    const n = m.cards.length;
    const label =
      m.to === "waiting"
        ? `控え室へ ${n}枚`
        : m.to === "cheer"
          ? `エールで公開した${n}枚`
          : m.to === "success"
            ? `成功ライブ ${n}枚`
            : m.to === "hand"
              ? `手札へ ${n}枚`
              : `${zoneText(m.to, m.area)}へ ${n}枚`;
    const title =
      m.to === "waiting"
        ? `控え室へ置いたカード ${n}枚`
        : m.to === "cheer"
          ? `エールで公開したカード ${n}枚`
          : m.to === "success"
            ? `成功ライブに置いたカード ${n}枚`
            : `${zoneText(m.from)}→${zoneText(m.to, m.area)} ${n}枚`;
    links.push({
      key: `${ev.seq}-${m.from}-${m.to}`,
      label,
      title,
      context,
      cards: m.cards,
      strong: m.to === "waiting",
    });
  }
  return links;
}

function chipsOf(ev: SoloLogEvent): Chip[] {
  const chips: Chip[] = [];
  for (const m of visibleMoves(ev)) {
    if (m.to === "energy" && m.from === "energyDeck") {
      chips.push({ text: `エネルギー +${m.cards.length}` });
      continue;
    }
    if (m.cards.length === 1 && (m.to === "stage" || m.to === "hand" || m.to === "liveZone")) {
      chips.push({ text: `${zoneText(m.from)} → ${zoneText(m.to, m.area)}` });
    }
  }
  const pay = /（支払い(\d+)）/.exec(ev.text);
  if (pay) chips.push({ text: `支払い ${pay[1]}` });
  return chips;
}

function mainCardOf(ev: SoloLogEvent): LogCardRef | undefined {
  const moves = visibleMoves(ev).filter((m) => m.to !== "energy");
  const single = moves.find((m) => m.cards.length === 1);
  return single?.cards[0];
}

export function buildLogModel(events: SoloLogEvent[]): TurnModel[] {
  const turns = new Map<number, TurnModel>();
  const turnOf = (n: number): TurnModel => {
    let t = turns.get(n);
    if (!t) {
      t = {
        turn: n,
        label: n === 0 ? "準備" : `TURN ${n}`,
        startLines: [],
        setupLines: [],
        main: [],
        live: [],
        stats: { draw: 0, enter: 0, waiting: 0, success: 0 },
      };
      turns.set(n, t);
    }
    return t;
  };
  turnOf(0);
  // ライブセット（1枚ずつ置く・戻す・確定・置いた枚数だけドロー）は
  // 「ライブに N枚セット → N枚ドロー」の1行にまとめる。
  let liveSet: { turn: number; row: EventRow; cards: Map<number, LogCardRef>; context: string } | null = null;
  const liveSetText = (n: number) => (n > 0 ? `ライブに ${n}枚セット` : "ライブのセットなし");
  for (const ev of events) {
    const turnNo = ev.phase === "setup" ? 0 : ev.turn;
    const t = turnOf(turnNo);
    const text = cleanText(ev.text);
    for (const m of visibleMoves(ev)) {
      if (m.from === "deck" && m.to === "hand") t.stats.draw += m.cards.length;
      if (m.to === "stage" && m.from !== "stage") t.stats.enter += m.cards.length;
      if (m.to === "waiting") t.stats.waiting += m.cards.length;
      if (m.to === "success") t.stats.success += m.cards.length;
    }
    if (ev.phase === "setup") {
      if (/^1人回し開始|^自分のターンだけ|^ターン\d+開始/.test(text)) continue;
      t.setupLines.push(text);
      continue;
    }
    if (/^ターン\d+開始$/.test(text)) continue;
    if (/^残りのライブとエール公開カードを控え室へ/.test(text) && visibleMoves(ev).length === 0) continue;
    if (/^「[^」]+」の【[^】]+】能力を(起動|発動)/.test(text) && visibleMoves(ev).length === 0) continue;
    // 「能力が待機」は解決すると能力の枠に出るので、行としては出さない。
    if (/能力が待機/.test(text) && visibleMoves(ev).length === 0) continue;
    if (ev.phase === "start") {
      t.startLines.push(text.replace(/^通常フェイズ[:：]\s*/, ""));
      continue;
    }
    const list = ev.phase === "main" ? t.main : t.live;
    const context = `T${ev.turn} ${PHASE_NAME[ev.phase]}${ev.ability ? ` ・ ${ev.ability.cardName}の【${ev.ability.trigger}】` : ""}`;
    if (!ev.ability && ev.phase === "live") {
      const placing = /^カードを裏向きにセット（\d+枚目）$|^セットしたカードを手札に戻した/.test(text);
      const confirm = /^カード\d+枚のセットを確定$|^カードを\d+枚裏向きにセット$/.test(text);
      if (placing || confirm) {
        if (!liveSet || liveSet.turn !== turnNo) {
          const row: EventRow = { type: "event", key: `ls-${ev.seq}`, text: "", chips: [], links: [] };
          list.push(row);
          liveSet = { turn: turnNo, row, cards: new Map(), context };
        }
        for (const m of visibleMoves(ev)) {
          if (m.to === "liveZone") for (const c of m.cards) liveSet.cards.set(c.uid, c);
          if (m.from === "liveZone" && m.to === "hand") for (const c of m.cards) liveSet.cards.delete(c.uid);
        }
        const cards = [...liveSet.cards.values()];
        liveSet.row.text = liveSetText(cards.length);
        liveSet.row.links =
          cards.length > 0
            ? [{ key: `${liveSet.row.key}-set`, label: `セット ${cards.length}枚`, title: `ライブにセットしたカード ${cards.length}枚`, context, cards }]
            : [];
        continue;
      }
      const draw = /^ライブセットで(\d+)枚ドロー/.exec(text);
      if (draw && liveSet && liveSet.turn === turnNo) {
        const drawn = visibleMoves(ev)
          .filter((m) => m.from === "deck" && m.to === "hand")
          .flatMap((m) => m.cards);
        liveSet.row.text = `${liveSetText(liveSet.cards.size)} → ${draw[1]}枚ドロー`;
        if (drawn.length > 0) {
          liveSet.row.links.push({
            key: `${liveSet.row.key}-draw`,
            label: `ドロー ${drawn.length}枚`,
            title: `ライブセットで引いたカード ${drawn.length}枚`,
            context: liveSet.context,
            cards: drawn,
          });
        }
        liveSet = null;
        continue;
      }
    }
    if (ev.ability) {
      const last = list[list.length - 1];
      let box: AbilityRow;
      if (last && last.type === "ability" && last.key === `ab-${ev.ability.key}`) {
        box = last;
      } else {
        box = {
          type: "ability",
          key: `ab-${ev.ability.key}`,
          trigger: ev.ability.trigger,
          card: {
            id: ev.ability.cardId,
            name: ev.ability.cardName,
            cardNumber: ev.ability.cardNumber,
            kind: ev.ability.kind,
          },
          steps: [],
        };
        list.push(box);
      }
      box.steps.push({
        key: `s-${ev.seq}`,
        text,
        thumb: mainCardOf(ev),
        links: linksOf(ev, context),
      });
      continue;
    }
    // フェイズの区切りだけを知らせる行は出さない（見出しで分かるため）。
    if (/メインフェイズ終了$|^ライブカードセットフェイズ|^パフォーマンスフェイズ|のパフォーマンスフェイズ$|のライブセット$/.test(text)) {
      continue;
    }
    list.push({
      type: "event",
      key: `e-${ev.seq}`,
      thumb: mainCardOf(ev),
      text,
      chips: chipsOf(ev),
      links: linksOf(ev, context),
      success: /^ライブ成功/.test(text),
      failure: /ライブ失敗/.test(text),
    });
  }
  return [...turns.values()].sort((a, b) => a.turn - b.turn);
}

// ---------------------------------------------------------------------------
// 部品
// ---------------------------------------------------------------------------

const FONT_DISPLAY = { fontFamily: '"Orbitron", "M PLUS 1", sans-serif' } as const;
export const LOG_THEME_CLASS = "solo-log";

function LinkButton({
  link,
  active,
  onLink,
  size = "md",
}: {
  link: LogLink;
  active: boolean;
  onLink: (link: LogLink, anchor: HTMLElement) => void;
  size?: "md" | "lg";
}) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={active}
      onClick={(e) => {
        e.stopPropagation();
        onLink(link, e.currentTarget);
      }}
      className={`shrink-0 whitespace-nowrap rounded-none border px-2.5 font-black ${
        size === "lg" ? "min-h-[44px] text-sm" : "min-h-[34px] text-xs"
      } ${
        link.strong
          ? "border-[var(--lg-ink)] bg-[var(--lg-ink)] text-white"
          : "border-[var(--lg-cyan)] bg-[var(--lg-cyan-soft)] text-[var(--lg-cyan-ink)]"
      } ${active ? "ring-2 ring-[var(--lg-cyan)] ring-offset-1" : ""}`}
    >
      {link.label} ›
    </button>
  );
}

function PhaseTag({ phase }: { phase: "main" | "live" | "start" }) {
  const color =
    phase === "main"
      ? "bg-[var(--lg-teal)] text-white"
      : phase === "live"
        ? "bg-[var(--lg-pink)] text-white"
        : "bg-[var(--lg-slate)] text-white";
  return (
    <span className={`inline-block px-2 py-0.5 text-xs font-black ${color}`}>
      {PHASE_NAME[phase]}
    </span>
  );
}

function TurnStats({ t }: { t: TurnModel }) {
  const items = [
    t.stats.draw > 0 ? `ドロー ${t.stats.draw}` : null,
    t.stats.enter > 0 ? `登場 ${t.stats.enter}` : null,
    t.stats.waiting > 0 ? `控え室へ +${t.stats.waiting}` : null,
  ].filter((x): x is string => x !== null);
  return (
    <div className="flex flex-wrap gap-1">
      {items.map((text) => (
        <span key={text} className="bg-[var(--lg-chip)] px-1.5 py-0.5 text-[11px] font-bold text-[var(--lg-sub)]">
          {text}
        </span>
      ))}
      {t.stats.success > 0 && (
        <span className="bg-[var(--lg-pink)] px-1.5 py-0.5 text-[11px] font-black text-white">
          ライブ成功 {t.stats.success}
        </span>
      )}
    </div>
  );
}

/**
 * 能力は「〇〇の【登場】を使った」ことが分かる1行にたたむ。
 * 手順（01・02…）とリンクは「手順を見る」で開く。大きく開く画面では最初から開く。
 */
function AbilityRowView({
  row,
  renderThumb,
  activeLink,
  onLink,
  big,
  thumbClass,
  smallThumb,
  startOpen,
}: {
  row: AbilityRow;
  renderThumb: RenderThumb;
  activeLink: string | null;
  onLink: (link: LogLink, anchor: HTMLElement) => void;
  big: boolean;
  thumbClass: string;
  smallThumb: string;
  startOpen: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div className="border border-[var(--lg-line)] bg-white p-2">
      <div className="flex items-start gap-2">
        {renderThumb(row.card, thumbClass)}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-sm font-black">
              <span className="bg-[var(--lg-pink)] px-1.5 py-px text-[11px] text-white">{row.trigger}</span>
              <span className="min-w-0 break-words">{row.card.name} の能力を使用</span>
            </p>
            {row.steps.length > 0 && (
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpen((v) => !v)}
                className="min-h-[32px] shrink-0 border border-[var(--lg-line)] bg-white px-2 text-[11px] font-black text-[var(--lg-cyan-ink)]"
              >
                {open ? "閉じる ⌃" : "手順を見る ›"}
              </button>
            )}
          </div>
          {open && (
            <ol className="mt-1 space-y-1">
              {row.steps.map((step, i) => (
                <li key={step.key} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-snug">
                  <span className="shrink-0 font-black text-[var(--lg-cyan-ink)]" style={FONT_DISPLAY}>
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  {step.thumb && renderThumb(step.thumb, smallThumb)}
                  <span className="min-w-0 flex-1 break-words">{step.text}</span>
                  {step.links.length > 0 && (
                    <span className="flex w-full justify-end gap-1 sm:w-auto">
                      {step.links.map((link) => (
                        <LinkButton key={link.key} link={link} active={activeLink === link.key} onLink={onLink} size={big ? "lg" : "md"} />
                      ))}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}

function RowView({
  row,
  renderThumb,
  activeLink,
  onLink,
  big,
  abilityOpen,
}: {
  row: Row;
  renderThumb: RenderThumb;
  activeLink: string | null;
  onLink: (link: LogLink, anchor: HTMLElement) => void;
  big: boolean;
  /** true なら能力の手順を最初から開いて出す（大きく開く画面）。 */
  abilityOpen?: boolean;
}) {
  const thumbClass = big ? "h-14 w-10 shrink-0 rounded-sm object-cover" : "h-11 w-8 shrink-0 rounded-sm object-cover";
  const smallThumb = "h-8 w-6 shrink-0 rounded-sm object-cover";
  if (row.type === "ability") {
    return (
      <AbilityRowView
        row={row}
        renderThumb={renderThumb}
        activeLink={activeLink}
        onLink={onLink}
        big={big}
        thumbClass={thumbClass}
        smallThumb={smallThumb}
        startOpen={!!abilityOpen}
      />
    );
  }
  if (row.success || row.failure) {
    return (
      <div
        className={`flex flex-wrap items-center gap-2 border px-2 py-2 ${
          row.success
            ? "border-[var(--lg-pink)] bg-gradient-to-r from-[var(--lg-pink-soft)] to-white"
            : "border-[var(--lg-line)] bg-[var(--lg-chip)]"
        }`}
      >
        <span
          className={`shrink-0 text-[11px] font-black tracking-widest ${row.success ? "text-[var(--lg-pink)]" : "text-[var(--lg-sub)]"}`}
          style={FONT_DISPLAY}
        >
          {row.success ? "LIVE SUCCESS" : "LIVE FAILED"}
        </span>
        {row.thumb && renderThumb(row.thumb, thumbClass)}
        <span className="min-w-0 flex-1 break-words text-sm font-black">{row.text}</span>
        {row.links.map((link) => (
          <LinkButton key={link.key} link={link} active={activeLink === link.key} onLink={onLink} size={big ? "lg" : "md"} />
        ))}
      </div>
    );
  }
  return (
    <div className="flex items-start gap-2 border border-[var(--lg-line)] bg-white p-2">
      {row.thumb && renderThumb(row.thumb, thumbClass)}
      <div className="min-w-0 flex-1">
        <p className="break-words text-[13px] font-bold leading-snug">{row.text}</p>
        {(row.chips.length > 0 || row.links.length > 0) && (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {row.chips.map((chip) => (
              <span key={chip.text} className="bg-[var(--lg-chip)] px-1.5 py-0.5 text-[11px] font-bold text-[var(--lg-sub)]">
                {chip.text}
              </span>
            ))}
            {row.links.map((link) => (
              <LinkButton key={link.key} link={link} active={activeLink === link.key} onLink={onLink} size={big ? "lg" : "md"} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function PhaseSection({
  phase,
  rows,
  children,
}: {
  phase: "main" | "live";
  rows: Row[];
  children: ReactNode;
}) {
  if (rows.length === 0) return null;
  return (
    <section data-log-phase={phase} className="mt-2">
      <PhaseTag phase={phase} />
      <div
        className={`mt-1 space-y-1.5 border-l-2 pl-2 ${phase === "main" ? "border-[var(--lg-teal)]" : "border-[var(--lg-pink)]"}`}
      >
        {children}
      </div>
    </section>
  );
}

/** 1ターン分（準備・TURN N）の中身。 */
export function TurnBlock({
  t,
  renderThumb,
  activeLink,
  onLink,
  big = false,
  abilityOpen = false,
  setupOpen,
  onToggleSetup,
  isCurrent,
}: {
  t: TurnModel;
  renderThumb: RenderThumb;
  activeLink: string | null;
  onLink: (link: LogLink, anchor: HTMLElement) => void;
  big?: boolean;
  abilityOpen?: boolean;
  setupOpen?: boolean;
  onToggleSetup?: () => void;
  isCurrent?: boolean;
}) {
  if (t.turn === 0) {
    if (t.setupLines.length === 0) return null;
    const summary = t.setupLines
      .map((line) =>
        line
          .replace(/^初手で(\d+)枚ドロー.*$/, "初手$1枚")
          .replace(/^マリガンで(\d+)枚ドロー.*$/, "")
          .replace(/^マリガンで(\d+)枚を戻してシャッフル$/, "マリガン$1枚")
          .replace(/^マリガンなし.*$/, "マリガンなし")
          .replace(/^エネルギーを(\d+)枚置いた$/, "エネルギー$1"),
      )
      .filter((line) => line && line.length <= 14);
    return (
      <div data-log-turn={0} className="border border-[var(--lg-line)] bg-white">
        <button
          type="button"
          aria-expanded={!!setupOpen}
          onClick={onToggleSetup}
          className="flex min-h-[40px] w-full items-center gap-2 px-2.5 text-left text-xs"
        >
          <span className="font-black">準備</span>
          <span className="min-w-0 flex-1 truncate text-[var(--lg-sub)]">{summary.join(" ・ ")}</span>
          <span aria-hidden className="text-[var(--lg-sub)]">{setupOpen ? "⌃" : "›"}</span>
        </button>
        {setupOpen && (
          <ul className="space-y-0.5 border-t border-[var(--lg-line)] px-2.5 py-2 text-xs leading-relaxed text-[var(--lg-sub)]">
            {t.setupLines.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  return (
    <section data-log-turn={t.turn} aria-label={`ターン${t.turn}`} className="pt-2">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className={`${big ? "text-3xl" : "text-lg"} font-black`} style={FONT_DISPLAY}>
          TURN {t.turn}
        </h4>
        <span className="border border-[var(--lg-cyan)] px-1.5 py-px text-[11px] font-black text-[var(--lg-cyan-ink)]">
          自分・先攻
        </span>
        {isCurrent && (
          <span className="flex items-center gap-1 text-[11px] font-bold text-[var(--lg-sub)]">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            進行中
          </span>
        )}
        <span className="h-px min-w-6 flex-1 bg-[var(--lg-cyan)]/50" />
      </div>
      <div className="mt-1">
        <TurnStats t={t} />
      </div>
      {t.startLines.length > 0 && (
        <div data-log-phase="start" className="mt-2">
          <PhaseTag phase="start" />
          <p className="mt-1 border-l-2 border-[var(--lg-line)] pl-2 text-xs leading-relaxed text-[var(--lg-sub)]">
            {t.startLines.join(" ・ ")}
          </p>
        </div>
      )}
      <PhaseSection phase="main" rows={t.main}>
        {t.main.map((row) => (
          <RowView key={row.key} row={row} renderThumb={renderThumb} activeLink={activeLink} onLink={onLink} big={big} abilityOpen={abilityOpen} />
        ))}
      </PhaseSection>
      <PhaseSection phase="live" rows={t.live}>
        {t.live.map((row) => (
          <RowView key={row.key} row={row} renderThumb={renderThumb} activeLink={activeLink} onLink={onLink} big={big} abilityOpen={abilityOpen} />
        ))}
      </PhaseSection>
    </section>
  );
}

// ---------------------------------------------------------------------------
// リンク先のカード一覧
// ---------------------------------------------------------------------------

export interface ZonesNow {
  waiting: LogCardRef[];
  success: LogCardRef[];
  deckCount: number;
  handCount: number;
}

function CardGrid({
  cards,
  highlight,
  renderThumb,
  onOpenCard,
  cols,
}: {
  cards: LogCardRef[];
  highlight?: Set<number>;
  renderThumb: RenderThumb;
  onOpenCard: (id: number) => void;
  cols: string;
}) {
  if (cards.length === 0) {
    return <p className="py-4 text-center text-xs text-[var(--lg-sub)]">カードはありません</p>;
  }
  return (
    <ul className={`grid gap-2 ${cols}`}>
      {cards.map((c) => (
        <li key={c.uid}>
          <button
            type="button"
            onClick={() => onOpenCard(c.id)}
            aria-label={`${c.name}の詳細を見る`}
            className={`block w-full text-left ${highlight?.has(c.uid) ? "outline outline-2 outline-offset-1 outline-[var(--lg-cyan)]" : ""}`}
          >
            {renderThumb(c, "aspect-[5/7] w-full rounded-sm object-cover")}
            <span className="mt-0.5 block truncate text-[11px] font-black">{c.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** パソコン: リンクのすぐ横に開く小窓。 */
function LinkPopover({
  link,
  anchor,
  panelLeft,
  zones,
  renderThumb,
  onOpenCard,
  onClose,
}: {
  link: LogLink;
  anchor: DOMRect;
  /** ログ欄の左端。小窓はその外側（盤面側）に出す。 */
  panelLeft: number;
  zones: ZonesNow;
  renderThumb: RenderThumb;
  onOpenCard: (id: number) => void;
  onClose: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: anchor.top, left: anchor.left - 330 });
  useLayoutEffect(() => {
    const el = ref.current;
    const w = el?.offsetWidth ?? 320;
    const h = el?.offsetHeight ?? 220;
    const left = Math.max(8, Math.min(anchor.left, panelLeft) - w - 12);
    const top = Math.min(Math.max(8, anchor.top + anchor.height / 2 - h / 2), window.innerHeight - h - 8);
    setPos({ top, left });
  }, [anchor, panelLeft, showAll]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const highlight = new Set(link.cards.map((c) => c.uid));
  const cards = showAll ? zones.waiting : link.cards;
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={link.title}
      className={`${LOG_THEME_CLASS} fixed z-50 w-[320px] border border-[var(--lg-cyan)] bg-white p-3 text-[var(--lg-ink)] shadow-xl`}
      style={{ top: pos.top, left: pos.left }}
    >
      <span
        aria-hidden
        className="absolute -right-[7px] h-3 w-3 rotate-45 border-r border-t border-[var(--lg-cyan)] bg-white"
        style={{ top: Math.min(Math.max(12, anchor.top + anchor.height / 2 - pos.top - 6), 400) }}
      />
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black">{showAll ? `控え室 全体 ${zones.waiting.length}枚` : link.title}</p>
          <p className="truncate text-[11px] text-[var(--lg-sub)]">{link.context}</p>
        </div>
        <button type="button" aria-label="閉じる" onClick={onClose} className="h-8 w-8 shrink-0 text-lg">
          ×
        </button>
      </div>
      <div className="mt-2 max-h-[50vh] overflow-y-auto">
        <CardGrid cards={cards} highlight={showAll ? highlight : undefined} renderThumb={renderThumb} onOpenCard={onOpenCard} cols="grid-cols-4" />
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
        <span className="text-[var(--lg-sub)]">押すとカード詳細</span>
        <button type="button" className="min-h-[32px] font-black text-[var(--lg-cyan-ink)]" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "この操作のカードに戻る ›" : `控え室 全体(${zones.waiting.length}枚) ›`}
        </button>
      </div>
    </div>
  );
}

function useAutoScroll(dep: number) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [dep]);
  return ref;
}

// ---------------------------------------------------------------------------
// パソコン: 右パネルのログ欄
// ---------------------------------------------------------------------------

export function LogPanel({
  events,
  currentTurn,
  nowLabel,
  zones,
  renderThumb,
  onOpenCard,
  onExpand,
}: {
  events: SoloLogEvent[];
  currentTurn: number;
  nowLabel: string;
  zones: ZonesNow;
  renderThumb: RenderThumb;
  onOpenCard: (id: number) => void;
  onExpand: () => void;
}) {
  const model = useMemo(() => buildLogModel(events), [events]);
  const [setupOpen, setSetupOpen] = useState(false);
  const [open, setOpen] = useState<{ link: LogLink; rect: DOMRect } | null>(null);
  const scrollRef = useAutoScroll(events.length);
  const panelRef = useRef<HTMLElement | null>(null);
  return (
    <section ref={panelRef} aria-label="対戦ログ" className={`${LOG_THEME_CLASS} flex min-h-0 flex-1 flex-col bg-[var(--lg-bg)] text-[var(--lg-ink)]`}>
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--lg-line)] px-3 py-1.5">
        <h3 className="flex items-center gap-1.5 text-xs font-black tracking-[0.25em] text-[var(--lg-cyan-ink)]" style={FONT_DISPLAY}>
          LOG <span className="h-2 w-2 rounded-full bg-emerald-500" />
        </h3>
        <span className="flex-1" />
        <button
          type="button"
          onClick={onExpand}
          className="min-h-[34px] border border-[var(--lg-line)] bg-white px-2.5 text-xs font-black"
        >
          ⤢ 大きく開く
        </button>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-1 overflow-y-auto px-3 pb-3 pt-2">
        {model.map((t) => (
          <TurnBlock
            key={t.turn}
            t={t}
            renderThumb={renderThumb}
            activeLink={open?.link.key ?? null}
            onLink={(link, el) =>
              setOpen((cur) => (cur?.link.key === link.key ? null : { link, rect: el.getBoundingClientRect() }))
            }
            setupOpen={setupOpen}
            onToggleSetup={() => setSetupOpen((v) => !v)}
            isCurrent={t.turn === currentTurn}
          />
        ))}
      </div>
      <p className="mx-3 mb-2 flex shrink-0 items-center gap-2 border border-dashed border-[var(--lg-cyan)] px-2 py-1.5 text-xs font-black text-[var(--lg-cyan-ink)]">
        <span className="h-2 w-2 rounded-full bg-[var(--lg-cyan)]" />
        <span style={FONT_DISPLAY}>NOW</span> ・ {nowLabel}
      </p>
      {open && (
        <LinkPopover
          link={open.link}
          anchor={open.rect}
          panelLeft={panelRef.current?.getBoundingClientRect().left ?? open.rect.left}
          zones={zones}
          renderThumb={renderThumb}
          onOpenCard={onOpenCard}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// パソコン: 大きく開いたログ画面
// ---------------------------------------------------------------------------

export function LogFullView({
  events,
  currentTurn,
  deckName,
  zones,
  renderThumb,
  onOpenCard,
  onClose,
}: {
  events: SoloLogEvent[];
  currentTurn: number;
  deckName: string;
  zones: ZonesNow;
  renderThumb: RenderThumb;
  onOpenCard: (id: number) => void;
  onClose: () => void;
}) {
  const model = useMemo(() => buildLogModel(events), [events]);
  const [setupOpen, setSetupOpen] = useState(true);
  const [side, setSide] = useState<{ link: LogLink | null; tab: "link" | "waiting" | "success" } | null>(null);
  const scrollRef = useAutoScroll(events.length);
  const jump = (turn: number, phase?: string) => {
    const root = scrollRef.current;
    const turnEl = root?.querySelector<HTMLElement>(`[data-log-turn="${turn}"]`);
    const el = phase ? turnEl?.querySelector<HTMLElement>(`[data-log-phase="${phase}"]`) ?? turnEl : turnEl;
    el?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const highlight = new Set(side?.link?.cards.map((c) => c.uid) ?? []);
  // 盤面の入れ物の中に置くと、上のヘッダーや右のパネルが重なって「盤面に戻る」が
  // 隠れてしまうため、画面いちばん上（body の直下）に出す。
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="ログを大きく表示"
      className={`${LOG_THEME_CLASS} fixed inset-0 z-[45] flex flex-col bg-[var(--lg-bg)] text-[var(--lg-ink)]`}
    >
      <header className="flex shrink-0 items-center gap-3 border-b border-[var(--lg-line)] bg-white px-5 py-2.5">
        <h2 className="text-2xl font-black" style={FONT_DISPLAY}>
          LOG <span className="text-xs tracking-[0.25em] text-[var(--lg-cyan-ink)]">// PLAY HISTORY</span>
        </h2>
        <span className="bg-[var(--lg-ink)] px-2 py-0.5 text-xs font-black text-white">1人回し</span>
        <span className="min-w-0 truncate text-sm font-bold text-[var(--lg-sub)]">{deckName}</span>
        <span className="flex-1" />
        <button
          type="button"
          className="min-h-[40px] border border-[var(--lg-line)] bg-white px-3 text-sm font-black"
          onClick={() => {
            const el = scrollRef.current;
            if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
          }}
        >
          最新へ
        </button>
        <button type="button" className="min-h-[40px] bg-[var(--lg-ink)] px-4 text-sm font-black text-white" onClick={onClose}>
          盤面に戻る
        </button>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="ターン一覧" className="flex w-56 shrink-0 flex-col border-r border-[var(--lg-line)] bg-white">
          <p className="px-4 pt-4 text-[11px] tracking-[0.25em] text-[var(--lg-cyan-ink)]" style={FONT_DISPLAY}>
            TURNS
          </p>
          <ul className="min-h-0 flex-1 overflow-y-auto py-2">
            {model.map((t) =>
              t.turn === 0 && t.setupLines.length === 0 ? null : (
                <li key={t.turn}>
                  <button
                    type="button"
                    className="block w-full px-4 py-2 text-left hover:bg-[var(--lg-pink-soft)]"
                    onClick={() => jump(t.turn)}
                  >
                    <span className="flex items-center gap-2 text-base font-black" style={t.turn === 0 ? undefined : FONT_DISPLAY}>
                      {t.turn === 0 ? "準備" : `T${t.turn}`}
                      {t.turn === currentTurn && (
                        <span className="flex items-center gap-1 text-[11px] font-bold text-[var(--lg-sub)]">
                          <span className="h-2 w-2 rounded-full bg-emerald-500" />
                          進行中
                        </span>
                      )}
                    </span>
                    <span className="block truncate text-[11px] text-[var(--lg-sub)]">
                      {t.turn === 0
                        ? "初手・マリガン・エネルギー"
                        : [
                            t.stats.enter ? `登場${t.stats.enter}` : "",
                            t.stats.waiting ? `控え室へ+${t.stats.waiting}` : "",
                            t.stats.success ? `ライブ成功${t.stats.success}` : "",
                          ]
                            .filter(Boolean)
                            .join(" ・ ") || `ドロー${t.stats.draw}`}
                    </span>
                  </button>
                  {t.turn !== 0 && (
                    <div className="flex gap-1 px-4 pb-1">
                      {(
                        [
                          ["start", "開始〜ドロー", t.startLines.length > 0],
                          ["main", "メイン", t.main.length > 0],
                          ["live", "ライブ", t.live.length > 0],
                        ] as const
                      )
                        .filter(([, , has]) => has)
                        .map(([phase, label]) => (
                          <button
                            key={phase}
                            type="button"
                            className="min-h-[28px] px-1 text-[11px] text-[var(--lg-sub)] underline-offset-2 hover:underline"
                            onClick={() => jump(t.turn, phase)}
                          >
                            {label}
                          </button>
                        ))}
                    </div>
                  )}
                </li>
              ),
            )}
          </ul>
          <div className="border-t border-[var(--lg-line)] p-4">
            <p className="text-[11px] tracking-[0.25em] text-[var(--lg-cyan-ink)]" style={FONT_DISPLAY}>
              ZONES NOW
            </p>
            <button
              type="button"
              className="mt-2 flex min-h-[40px] w-full items-center justify-between border border-[var(--lg-cyan)] bg-[var(--lg-cyan-soft)] px-3 text-sm font-black text-[var(--lg-cyan-ink)]"
              onClick={() => setSide({ link: null, tab: "waiting" })}
            >
              控え室 <span>{zones.waiting.length} ›</span>
            </button>
            <button
              type="button"
              className="mt-2 flex min-h-[40px] w-full items-center justify-between border border-[var(--lg-cyan)] bg-[var(--lg-cyan-soft)] px-3 text-sm font-black text-[var(--lg-cyan-ink)]"
              onClick={() => setSide({ link: null, tab: "success" })}
            >
              成功ライブ <span>{zones.success.length} ›</span>
            </button>
            <p className="mt-2 flex justify-between text-xs text-[var(--lg-sub)]">
              山札 <span className="font-black text-[var(--lg-ink)]">{zones.deckCount}</span>
            </p>
            <p className="flex justify-between text-xs text-[var(--lg-sub)]">
              手札 <span className="font-black text-[var(--lg-ink)]">{zones.handCount}</span>
            </p>
          </div>
        </nav>
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-8 py-4">
          <div className="mx-auto max-w-3xl space-y-2">
            {model.map((t) => (
              <TurnBlock
                key={t.turn}
                t={t}
                renderThumb={renderThumb}
                activeLink={side?.link?.key ?? null}
                onLink={(link) => setSide((cur) => (cur?.link?.key === link.key ? null : { link, tab: "link" }))}
                big
                abilityOpen
                setupOpen={setupOpen}
                onToggleSetup={() => setSetupOpen((v) => !v)}
                isCurrent={t.turn === currentTurn}
              />
            ))}
          </div>
        </div>
        {side && (
          <aside aria-label="リンク先のカード" className="flex w-[390px] shrink-0 flex-col border-l border-[var(--lg-line)] bg-white">
            <div className="flex items-start gap-2 border-b border-[var(--lg-line)] px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-[11px] tracking-[0.25em] text-[var(--lg-cyan-ink)]" style={FONT_DISPLAY}>
                  LINKED CARDS
                </p>
                <p className="text-lg font-black">
                  {side.tab === "success"
                    ? `成功ライブ ${zones.success.length}枚`
                    : side.tab === "waiting" && !side.link
                      ? `控え室 全体 ${zones.waiting.length}枚`
                      : side.link?.title}
                </p>
                {side.link && <p className="truncate text-xs text-[var(--lg-sub)]">{side.link.context}</p>}
              </div>
              <button type="button" aria-label="閉じる" className="h-10 w-10 shrink-0 border border-[var(--lg-line)] text-lg" onClick={() => setSide(null)}>
                ×
              </button>
            </div>
            {side.link && (
              <div className="flex gap-4 border-b border-[var(--lg-line)] px-4 text-sm font-black">
                <button
                  type="button"
                  className={`min-h-[40px] border-b-2 ${side.tab === "link" ? "border-[var(--lg-pink)]" : "border-transparent text-[var(--lg-sub)]"}`}
                  onClick={() => setSide({ ...side, tab: "link" })}
                >
                  この操作の{side.link.cards.length}枚
                </button>
                <button
                  type="button"
                  className={`min-h-[40px] border-b-2 ${side.tab === "waiting" ? "border-[var(--lg-pink)]" : "border-transparent text-[var(--lg-sub)]"}`}
                  onClick={() => setSide({ ...side, tab: "waiting" })}
                >
                  控え室 全体 {zones.waiting.length}枚
                </button>
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <CardGrid
                cards={side.tab === "link" ? (side.link?.cards ?? []) : side.tab === "success" ? zones.success : zones.waiting}
                highlight={side.tab === "waiting" ? highlight : undefined}
                renderThumb={renderThumb}
                onOpenCard={onOpenCard}
                cols="grid-cols-2"
              />
            </div>
            <p className="border-t border-[var(--lg-line)] px-4 py-3 text-xs text-[var(--lg-sub)]">カードを押すと、詳しい効果が見られます</p>
          </aside>
        )}
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------------------
// スマホ: ログ画面
// ---------------------------------------------------------------------------

export function LogMobileScreen({
  events,
  currentTurn,
  zones,
  renderThumb,
  onOpenCard,
  onClose,
}: {
  events: SoloLogEvent[];
  currentTurn: number;
  zones: ZonesNow;
  renderThumb: RenderThumb;
  onOpenCard: (id: number) => void;
  onClose: () => void;
}) {
  const model = useMemo(() => buildLogModel(events), [events]);
  const tabs = model.filter((t) => t.turn !== 0 || t.setupLines.length > 0);
  const [tab, setTab] = useState<number>(currentTurn);
  const shown = tabs.find((t) => t.turn === tab) ?? tabs[tabs.length - 1];
  const [sheet, setSheet] = useState<{ link: LogLink | null; zone: "waiting" | "success" } | null>(null);
  const highlight = new Set(sheet?.link?.cards.map((c) => c.uid) ?? []);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = shown?.turn === currentTurn ? el.scrollHeight : 0;
  }, [shown?.turn, currentTurn, events.length]);
  // 盤面の入れ物の中に置くと、画面の下側が切れてボタンが押せなくなることがあるため、
  // 画面いちばん上（body の直下）に出し、高さは「今見えている画面の高さ」に合わせる。
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="対戦ログ"
      className={`${LOG_THEME_CLASS} fixed inset-x-0 top-0 z-50 flex h-[100dvh] flex-col bg-[var(--lg-bg)] text-[var(--lg-ink)]`}
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-[var(--lg-line)] bg-white px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <h2 className="text-xl font-black" style={FONT_DISPLAY}>
          LOG
        </h2>
        <span className="bg-[var(--lg-ink)] px-2 py-0.5 text-xs font-black text-white">1人回し</span>
        <span className="flex-1" />
        <button type="button" className="min-h-[44px] bg-[var(--lg-ink)] px-4 text-sm font-black text-white" onClick={onClose}>
          盤面に戻る
        </button>
      </header>
      <div role="tablist" aria-label="ターン" className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-[var(--lg-line)] bg-[var(--lg-bg)] px-3 py-2">
        {tabs.map((t) => (
          <button
            key={t.turn}
            type="button"
            role="tab"
            aria-selected={shown?.turn === t.turn}
            onClick={() => setTab(t.turn)}
            className={`flex min-h-[44px] shrink-0 items-center gap-1 px-4 text-sm font-black ${
              shown?.turn === t.turn ? "bg-[var(--lg-pink)] text-white" : "bg-[var(--lg-chip)] text-[var(--lg-sub)]"
            }`}
          >
            {t.turn === 0 ? "準備" : `T${t.turn}`}
            {t.turn === currentTurn && <span className="h-2 w-2 rounded-full bg-emerald-500" />}
          </button>
        ))}
      </div>
      {/* 控え室・成功ライブは、画面の下だと切れて押せないことがあるので上に置く。 */}
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--lg-line)] bg-white px-3 py-2">
        <button
          type="button"
          className="min-h-[44px] flex-1 border border-[var(--lg-cyan)] bg-[var(--lg-cyan-soft)] text-sm font-black text-[var(--lg-cyan-ink)]"
          onClick={() => setSheet({ link: null, zone: "waiting" })}
        >
          控え室 {zones.waiting.length} ›
        </button>
        <button
          type="button"
          className="min-h-[44px] flex-1 border border-[var(--lg-cyan)] bg-[var(--lg-cyan-soft)] text-sm font-black text-[var(--lg-cyan-ink)]"
          onClick={() => setSheet({ link: null, zone: "success" })}
        >
          成功ライブ {zones.success.length} ›
        </button>
        <p className="shrink-0 text-right text-[11px] leading-tight text-[var(--lg-sub)]">
          山札 <b className="text-[var(--lg-ink)]">{zones.deckCount}</b>
          <br />
          手札 <b className="text-[var(--lg-ink)]">{zones.handCount}</b>
        </p>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-3 pb-[calc(env(safe-area-inset-bottom)+2rem)]">
        {shown && (
          <TurnBlock
            t={shown}
            renderThumb={renderThumb}
            activeLink={sheet?.link?.key ?? null}
            onLink={(link) => setSheet({ link, zone: link.cards.some((c) => zones.success.some((s) => s.uid === c.uid)) && !link.strong ? "success" : "waiting" })}
            big
            setupOpen
            isCurrent={shown.turn === currentTurn}
          />
        )}
      </div>
      {sheet && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={() => setSheet(null)}>
          <section
            aria-label={sheet.link?.title ?? (sheet.zone === "waiting" ? "控え室" : "成功ライブ")}
            className="max-h-[80dvh] w-full overflow-y-auto bg-white px-3 pt-3 pb-[calc(env(safe-area-inset-bottom)+1.5rem)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-base font-black">
                  {sheet.link ? sheet.link.title : sheet.zone === "waiting" ? `控え室 ${zones.waiting.length}枚` : `成功ライブ ${zones.success.length}枚`}
                </p>
                {sheet.link && <p className="truncate text-xs text-[var(--lg-sub)]">{sheet.link.context}</p>}
              </div>
              <button type="button" aria-label="閉じる" className="h-11 w-11 shrink-0 border border-[var(--lg-line)] text-lg" onClick={() => setSheet(null)}>
                ×
              </button>
            </div>
            {sheet.link && (
              <div className="mt-3">
                <p className="text-xs font-black text-[var(--lg-sub)]">この操作のカード</p>
                <div className="mt-1">
                  <CardGrid cards={sheet.link.cards} renderThumb={renderThumb} onOpenCard={onOpenCard} cols="grid-cols-3" />
                </div>
              </div>
            )}
            <div className="mt-3">
              <p className="text-xs font-black text-[var(--lg-sub)]">
                {sheet.zone === "waiting" ? "控え室 全体（入った順）" : "成功ライブ"}
              </p>
              <div className="mt-1">
                <CardGrid
                  cards={sheet.zone === "waiting" ? zones.waiting : zones.success}
                  highlight={highlight}
                  renderThumb={renderThumb}
                  onOpenCard={onOpenCard}
                  cols="grid-cols-4"
                />
              </div>
            </div>
          </section>
        </div>
      )}
    </div>,
    document.body,
  );
}
