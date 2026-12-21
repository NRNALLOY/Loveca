// 一人回しログの「データ」部分。
// 文章だけの記録をやめ、1つの出来事を「いつ・何が・どこからどこへ・どの能力で」
// を持つデータとして残す。ゲームの進行や効果処理の中身には関わらず、
// 記録のたびに自分のカードの置き場所を見比べて、動いたカードを拾う。

/** カードの置き場所（ログの表示用）。 */
export type LogZone =
  | "deck"
  | "hand"
  | "stage"
  | "under"
  | "energyDeck"
  | "energy"
  | "liveZone"
  | "cheer"
  | "waiting"
  | "success"
  | "gone";

/** 準備（初手・マリガン・最初のエネルギー）／開始〜ドロー／メイン／ライブ。 */
export type LogPhase = "setup" | "start" | "main" | "live";

export interface LogCardRef {
  uid: number;
  id: number;
  name: string;
  kind: string;
  cardNumber: string;
}

export interface LogMove {
  from: LogZone;
  to: LogZone;
  /** ステージに出たときのエリア（0=左 1=センター 2=右）。 */
  area?: number;
  cards: LogCardRef[];
}

export interface LogAbilityRef {
  /** 同じ能力の手順をまとめるための番号（解決中の能力ごとに別）。 */
  key: number;
  trigger: string;
  cardId: number;
  cardName: string;
  cardNumber: string;
  kind: string;
}

export interface SoloLogEvent {
  seq: number;
  turn: number;
  phase: LogPhase;
  /** 元のログ文（表示用に短くするのは画面側）。 */
  text: string;
  moves: LogMove[];
  /** 山札の上を見た、など「見ただけ」のカード。 */
  looked?: LogCardRef[];
  ability?: LogAbilityRef;
  /** その時点の控え室の並び（入った順）。リンク先の「控え室 全体」用。 */
  waitingAfter?: number[];
}

/** 置き場所の記録（uid → 場所とカード情報）。 */
export type ZoneSnapshot = Record<string, [LogZone, number, string, string, string, number]>;

interface SnapCard {
  uid: number;
  card: { id: number; name: string; kind: string; cardNumber: string };
}
interface SnapPlayer {
  deck: SnapCard[];
  hand: SnapCard[];
  stage: Array<(SnapCard & { underCards?: SnapCard[]; underEnergy?: SnapCard[] }) | null>;
  energyDeck: SnapCard[];
  energy: SnapCard[];
  liveZone: SnapCard[];
  cheer: SnapCard[];
  waiting: SnapCard[];
  success: SnapCard[];
}

export function takeZoneSnapshot(p: SnapPlayer): ZoneSnapshot {
  const snap: ZoneSnapshot = {};
  const put = (list: SnapCard[], zone: LogZone, area = -1) => {
    for (const c of list) {
      snap[c.uid] = [zone, c.card.id, c.card.name, c.card.kind, c.card.cardNumber, area];
    }
  };
  put(p.deck, "deck");
  put(p.hand, "hand");
  p.stage.forEach((m, area) => {
    if (!m) return;
    put([m], "stage", area);
    put(m.underCards ?? [], "under", area);
    put(m.underEnergy ?? [], "under", area);
  });
  put(p.energyDeck, "energyDeck");
  put(p.energy, "energy");
  put(p.liveZone, "liveZone");
  put(p.cheer, "cheer");
  put(p.waiting, "waiting");
  put(p.success, "success");
  return snap;
}

/** 2つの記録を見比べて、場所が変わったカードを「どこからどこへ」ごとにまとめる。 */
export function diffZoneSnapshots(before: ZoneSnapshot, after: ZoneSnapshot): LogMove[] {
  const groups = new Map<string, LogMove>();
  const add = (from: LogZone, to: LogZone, area: number, ref: LogCardRef) => {
    const key = `${from}>${to}>${to === "stage" ? area : ""}`;
    let move = groups.get(key);
    if (!move) {
      move = { from, to, cards: [] };
      if (to === "stage" && area >= 0) move.area = area;
      groups.set(key, move);
    }
    move.cards.push(ref);
  };
  for (const [uidText, now] of Object.entries(after)) {
    const prev = before[uidText];
    const [zone, id, name, kind, cardNumber, area] = now;
    const ref = { uid: Number(uidText), id, name, kind, cardNumber };
    if (!prev) {
      add("gone", zone, area, ref);
      continue;
    }
    const moved = prev[0] !== zone || (zone === "stage" && prev[5] !== area);
    if (moved) add(prev[0], zone, area, ref);
  }
  for (const [uidText, prev] of Object.entries(before)) {
    if (after[uidText]) continue;
    const [zone, id, name, kind, cardNumber] = prev;
    add(zone, "gone", -1, { uid: Number(uidText), id, name, kind, cardNumber });
  }
  return [...groups.values()];
}

export function cardRefOf(c: SnapCard): LogCardRef {
  return {
    uid: c.uid,
    id: c.card.id,
    name: c.card.name,
    kind: c.card.kind,
    cardNumber: c.card.cardNumber,
  };
}

function addToMoves(list: LogMove[], from: LogZone, to: LogZone, area: number | undefined, card: LogCardRef) {
  let move = list.find((m) => m.from === from && m.to === to && m.area === area);
  if (!move) {
    move = { from, to, cards: [] };
    if (area !== undefined) move.area = area;
    list.push(move);
  }
  move.cards.push(card);
}

/**
 * 「手札から取り出した → ログを書いた → ステージに置いた」のように、記録の
 * 合間にカードが一時的にどこにも無い（gone）状態になることがある。新しく
 * 見つかった移動のうち「gone から」のものを、直前の出来事の「gone へ」と
 * つないで「手札→ステージ」のような1つの移動に直す。つなげなかった移動を返す。
 */
export function settleLimboMoves(events: SoloLogEvent[], moves: LogMove[]): LogMove[] {
  const rest: LogMove[] = [];
  for (const m of moves) {
    if (m.from !== "gone") {
      rest.push(m);
      continue;
    }
    for (const card of m.cards) {
      let linked = false;
      for (let i = events.length - 1; i >= 0 && i >= events.length - 30 && !linked; i -= 1) {
        const ev = events[i];
        if (!ev) continue;
        const limbo = ev.moves.find((x) => x.to === "gone" && x.cards.some((c) => c.uid === card.uid));
        if (!limbo) continue;
        limbo.cards = limbo.cards.filter((c) => c.uid !== card.uid);
        if (limbo.from !== m.to) addToMoves(ev.moves, limbo.from, m.to, m.area, card);
        ev.moves = ev.moves.filter((x) => x.cards.length > 0);
        linked = true;
      }
      if (!linked) addToMoves(rest, "gone", m.to, m.area, card);
    }
  }
  return rest;
}

/** 最後の記録のあとに動いたカードを、最後の出来事に足す（操作の終わりに呼ぶ）。 */
export function appendMovesToLast(events: SoloLogEvent[], moves: LogMove[]) {
  const last = events[events.length - 1];
  if (!last) return;
  for (const m of moves) for (const c of m.cards) addToMoves(last.moves, m.from, m.to, m.area, c);
}
