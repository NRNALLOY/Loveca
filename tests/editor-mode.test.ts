// エディターモード（盤面を自由に作って、ライブ開始後の成功率を確かめる）の確認。
import { describe, expect, test } from "bun:test";
import { engine, makeCard, type Card } from "./harness";

function entriesOf(cards: Array<[Card, number]>) {
  return cards.map(([card, count]) => ({ card, count }));
}

/** メンバー（ブレード2）×4・赤1のエール札×20・空札×30・赤2必要のライブ×6・エネルギー12。 */
function newEditor() {
  const member = makeCard({ blade: 2, hearts: [0, 0, 0, 0, 0, 0, 0] });
  const red = makeCard({ bladeHeart: "赤1" });
  const blank = makeCard({ bladeHeart: "-" });
  const live = makeCard({ kind: "ライブ", hearts: [0, 0, 2, 0, 0, 0, 0] });
  const energy = makeCard({ kind: "エネルギー", cost: null, blade: null });
  const built = engine.buildPlayer(
    "テスト",
    entriesOf([
      [member, 4],
      [red, 20],
      [blank, 30],
      [live, 6],
      [energy, 12],
    ]) as never,
  );
  const g = engine.buildEditorGame(1, built);
  return { g, member, red, blank, live };
}

function uidOf(g: ReturnType<typeof newEditor>["g"], card: Card): number {
  const found = g.players[0].deck.find((c) => c.card.id === card.id);
  if (!found) throw new Error("not found");
  return found.uid;
}

describe("エディターモード", () => {
  test("最初はメインデッキ60枚が全部未配置（山札）", () => {
    const { g } = newEditor();
    expect(g.players[0].deck.length).toBe(60);
    expect(g.editor?.stage).toBe("setup");
  });

  test("自由に置ける: 成功ライブ置き場に何枚でも、配置したカードは移動・未配置に戻せる", () => {
    const { g, live, member } = newEditor();
    for (let i = 0; i < 5; i += 1) engine.editorPlace(g, uidOf(g, live), { kind: "success" });
    expect(g.players[0].success.length).toBe(5);
    const m = uidOf(g, member);
    engine.editorPlace(g, m, { kind: "stage", area: 1 });
    expect(g.players[0].stage[1]?.uid).toBe(m);
    engine.editorPlace(g, m, { kind: "hand" });
    expect(g.players[0].stage[1]).toBeNull();
    expect(g.players[0].hand.map((c) => c.uid)).toEqual([m]);
    engine.editorPlace(g, m, { kind: "unplaced" });
    expect(g.players[0].deck.length).toBe(55);
  });

  test("まとめてメンバーの下に置ける。ステージの中で動かすと、下のカードも一緒に動く", () => {
    const { g, member, red, blank } = newEditor();
    const holder = uidOf(g, member);
    engine.editorPlace(g, holder, { kind: "stage", area: 0 });
    const uids = [uidOf(g, red), uidOf(g, blank)];
    engine.editorPlaceMany(g, uids, { kind: "under", area: 0 });
    expect(g.players[0].stage[0]?.underCards?.map((c) => c.uid)).toEqual(uids);
    expect(g.players[0].deck.length).toBe(57);
    engine.editorPlace(g, holder, { kind: "stage", area: 2 });
    expect(g.players[0].stage[0]).toBeNull();
    expect(g.players[0].stage[2]?.underCards?.map((c) => c.uid)).toEqual(uids);
    expect(g.players[0].deck.length).toBe(57);
  });

  test("ステージに置き直すと入れ替え、居たメンバーと下のカードは未配置へ", () => {
    const { g, member, blank } = newEditor();
    const a = uidOf(g, member);
    engine.editorPlace(g, a, { kind: "stage", area: 0 });
    const under = uidOf(g, blank);
    engine.editorPlace(g, under, { kind: "under", area: 0 });
    expect(g.players[0].stage[0]?.underCards?.length).toBe(1);
    const b = uidOf(g, member);
    engine.editorPlace(g, b, { kind: "stage", area: 0 });
    expect(g.players[0].stage[0]?.uid).toBe(b);
    expect(g.players[0].stage[0]?.underCards?.length).toBe(0);
    expect(engine.editorLocate(g, a)).toEqual({ kind: "unplaced" });
    expect(engine.editorLocate(g, under)).toEqual({ kind: "unplaced" });
  });

  test("エネルギーの枚数とウェイトの枚数を指定できる", () => {
    const { g } = newEditor();
    engine.editorSetEnergy(g, 5, 2);
    const p = g.players[0];
    expect(p.energy.length).toBe(5);
    expect(p.energy.filter((e) => e.wait).length).toBe(2);
    expect(p.energy.length + p.energyDeck.length).toBe(12);
    engine.editorSetEnergy(g, 3, 9);
    expect(p.energy.filter((e) => e.wait).length).toBe(3);
  });

  test("全部片付けると全カードが未配置に戻る", () => {
    const { g, member, live, blank } = newEditor();
    engine.editorPlace(g, uidOf(g, member), { kind: "stage", area: 2 });
    engine.editorPlace(g, uidOf(g, live), { kind: "liveZone" });
    engine.editorPlace(g, uidOf(g, blank), { kind: "waiting" });
    engine.editorClearAll(g);
    expect(g.players[0].deck.length).toBe(60);
    expect(g.players[0].stage.every((m) => m === null)).toBe(true);
  });

  test("山札の操作: 選んで控え室へ・上から○枚を控え室へ・一番上に置く・控え室から戻す", () => {
    const { g, red } = newEditor();
    const r = uidOf(g, red);
    engine.editorDeckToTop(g, r);
    expect(g.players[0].deck[0]?.uid).toBe(r);
    expect(g.editor?.fixedTop).toBe(1);
    expect(engine.editorMillTop(g, 3)).toBe(3);
    expect(g.players[0].waiting.length).toBe(3);
    expect(g.editor?.fixedTop).toBe(0);
    engine.editorWaitingToDeck(g, r);
    expect(engine.editorLocate(g, r)).toEqual({ kind: "unplaced" });
    const other = g.players[0].deck[5]!.uid;
    engine.editorDeckToWaiting(g, other);
    expect(engine.editorLocate(g, other)).toEqual({ kind: "waiting" });
  });

  test("ウェイトのメンバーのブレードはエールに数えず、成功率も変わる", () => {
    const { g, member, live } = newEditor();
    engine.editorPlace(g, uidOf(g, member), { kind: "stage", area: 0 });
    engine.editorPlace(g, uidOf(g, member), { kind: "stage", area: 1 });
    engine.editorPlace(g, uidOf(g, live), { kind: "liveZone" });
    expect(engine.bladeTotalOf(g, 0)).toBe(4);
    const before = engine.editorOddsOf(g).chance!;
    engine.editorToggleWait(g, 0);
    expect(engine.bladeTotalOf(g, 0)).toBe(2);
    const after = engine.editorOddsOf(g).chance!;
    expect(after).toBeLessThan(before);
    // 山札57枚中 赤1が20枚、2枚めくって2枚とも赤 = C(20,2)/C(57,2)
    expect(after).toBeCloseTo((20 * 19) / (57 * 56), 6);
  });

  test("一番上に置いたカードは必ずめくれるものとして計算する", () => {
    const { g, member, live, red } = newEditor();
    engine.editorPlace(g, uidOf(g, member), { kind: "stage", area: 1 });
    engine.editorPlace(g, uidOf(g, live), { kind: "liveZone" });
    const reds = g.players[0].deck.filter((c) => c.card.id === red.id).slice(0, 2);
    for (const c of reds) engine.editorDeckToTop(g, c.uid);
    expect(g.editor?.fixedTop).toBe(2);
    expect(engine.editorOddsOf(g).chance).toBe(1);
  });

  test("ブレードの手動補正でめくる枚数が増える", () => {
    const { g, member, live } = newEditor();
    engine.editorPlace(g, uidOf(g, member), { kind: "stage", area: 1 });
    engine.editorPlace(g, uidOf(g, live), { kind: "liveZone" });
    const base = engine.editorOddsOf(g).chance!;
    g.players[0].manualBlade = 2;
    expect(engine.bladeTotalOf(g, 0)).toBe(4);
    expect(engine.editorOddsOf(g).chance!).toBeGreaterThan(base);
  });

  test("複数のカードをまとめて置ける（ステージは空いている枠へ順に）", () => {
    const { g, member, blank } = newEditor();
    const ms = g.players[0].deck.filter((c) => c.card.id === member.id).slice(0, 3).map((c) => c.uid);
    engine.editorPlaceMany(g, ms, { kind: "stage", area: 1 });
    expect(g.players[0].stage.map((m) => m?.uid)).toEqual([ms[1], ms[0], ms[2]]);
    const blanks = g.players[0].deck.filter((c) => c.card.id === blank.id).slice(0, 4).map((c) => c.uid);
    engine.editorPlaceMany(g, blanks, { kind: "waiting" });
    expect(g.players[0].waiting.length).toBe(4);
    // 空き枠が足りないときは何も動かさない
    const more = g.players[0].deck.filter((c) => c.card.id === blank.id).slice(0, 2).map((c) => c.uid);
    expect(() => engine.editorPlaceMany(g, more, { kind: "stage", area: 0 })).toThrow();
  });

  test("メンバーのハート・ブレード、ライブの必要ハートを変えると成功率が変わる", () => {
    const { g, member, live } = newEditor();
    engine.editorPlace(g, uidOf(g, member), { kind: "stage", area: 1 });
    const liveUid = uidOf(g, live);
    engine.editorPlace(g, liveUid, { kind: "liveZone" });
    const base = engine.editorOddsOf(g).chance!;
    engine.editorSetMemberBonus(g, 1, 2, 1); // 赤ハート＋1
    expect(engine.ownedHeartsOf(g, 0).hearts[2]).toBe(1);
    const withHeart = engine.editorOddsOf(g).chance!;
    expect(withHeart).toBeGreaterThan(base);
    engine.editorSetMemberBonus(g, 1, "blade", 2);
    expect(engine.bladeTotalOf(g, 0)).toBe(4);
    engine.editorSetLiveRequired(g, liveUid, 2, 1); // 必要ハート 赤2 → 赤1
    expect(engine.editorOddsOf(g).chance).toBe(1);
    engine.editorResetStats(g, liveUid);
    expect(g.players[0].liveZone[0]?.requiredSet).toBeNull();
  });

  test("1回やってみる・1000回シミュレーションは盤面を変えず、確率は正確な計算に近い", () => {
    const { g, member, live } = newEditor();
    engine.editorPlace(g, uidOf(g, member), { kind: "stage", area: 1 });
    engine.editorPlace(g, uidOf(g, live), { kind: "liveZone" });
    const deckBefore = g.players[0].deck.map((c) => c.uid).join(",");
    const run = engine.editorRunCheerOnce(engine.editorSimBase(g));
    expect(run.cheered.length).toBe(2);
    expect(g.players[0].deck.map((c) => c.uid).join(",")).toBe(deckBefore);
    expect(g.players[0].cheer.length).toBe(0);
    const exact = engine.editorOddsOf(g).chance!;
    const sum = engine.editorSimulate(g, 1000);
    expect(sum.runs).toBe(1000);
    expect(Math.abs(sum.successes / 1000 - exact)).toBeLessThan(0.06);
    // 失敗はすべて赤不足
    expect(sum.colorFails[2]).toBe(1000 - sum.successes);
  });

  test("以前の版で「ライブ開始」後に保存した盤面は、盤面づくりの状態に戻して読み込む", () => {
    const { g, member } = newEditor();
    engine.editorPlace(g, uidOf(g, member), { kind: "stage", area: 0 });
    const old = structuredClone(g);
    const saved = structuredClone(g);
    saved.editor = { stage: "live", fixedTop: 0, setupBase: old };
    saved.players[0].stage = [null, null, null];
    const migrated = engine.editorMigrateSaved(saved)!;
    expect(migrated.editor?.stage).toBe("setup");
    expect(migrated.players[0].stage[0]?.uid).toBe(g.players[0].stage[0]?.uid);
  });

  test("エールで結果が変わる効果のカードを見つける", () => {
    const { g, live } = newEditor();
    const cheerMember = makeCard({
      blade: 1,
      text: "【自動】自分がエールしたとき、このメンバーはブレードを得る。",
    });
    const p = g.players[0];
    p.deck.push({ uid: 999999, card: cheerMember });
    engine.editorPlace(g, 999999, { kind: "stage", area: 0 });
    engine.editorPlace(g, uidOf(g, live), { kind: "liveZone" });
    expect(engine.editorCheerEffectNames(g)).toContain(cheerMember.name);
  });
});

describe("エールで結果が変わる効果の判定", () => {
  test("ライブ成功時のスコアだけの付与は対象外、エールした時の自動能力は対象", () => {
    const { g } = newEditor();
    const scoreOnly = makeCard({
      text: "【常時】自分のステージのエリアすべてに『Aqours』のメンバーが登場している場合、「【ライブ成功時】エールにより公開された自分のカードの中にライブカードが1枚以上ある場合、ライブの合計スコアを＋１する。」を得る。",
    });
    const onCheer = makeCard({
      text: "【自動】［ターン1回］エールにより公開された自分のカードの中にライブカードが1枚以上あるとき、ライブ終了時まで、［緑ハート］を得る。",
    });
    const p = g.players[0];
    p.deck.push({ uid: 888001, card: scoreOnly }, { uid: 888002, card: onCheer });
    engine.editorPlace(g, 888001, { kind: "stage", area: 0 });
    engine.editorPlace(g, 888002, { kind: "stage", area: 1 });
    const names = engine.editorCheerEffectNames(g);
    expect(names).not.toContain(scoreOnly.name);
    expect(names).toContain(onCheer.name);
  });
});

describe("一人回し・エディターモードで使えるデッキ", () => {
  const deck = { memberCount: 48, liveCount: 12 };
  test("メンバー48・ライブ12がそろったデッキだけ使える", () => {
    expect(engine.soloDeckUsable(deck)).toBe(true);
    expect(engine.soloDeckUsable({ ...deck, memberCount: 47 })).toBe(false);
    expect(engine.soloDeckUsable({ ...deck, liveCount: 13 })).toBe(false);
  });
  test("エネルギーが0枚・不足・超過でも12枚として始められる", () => {
    for (const n of [0, 3, 12, 15]) {
      const list: [ReturnType<typeof makeCard>, number][] = [
        [makeCard(), 48],
        [makeCard({ kind: "ライブ" }), 12],
      ];
      if (n > 0) list.push([makeCard({ kind: "エネルギー" }), n]);
      const built = engine.buildPlayer("テスト", entriesOf(list) as never);
      expect(built.player.energyDeck.length).toBe(12);
      expect(built.player.deck.length).toBe(60);
    }
  });
});

describe("ターン数とスコア", () => {
  test("ターン数を変えられ、成功した回のスコアを集計する", () => {
    const { g, member, live } = newEditor();
    engine.editorSetTurn(g, 5);
    expect(g.turn).toBe(5);
    engine.editorPlace(g, uidOf(g, member), { kind: "stage", area: 1 });
    engine.editorPlace(g, uidOf(g, live), { kind: "liveZone" });
    const sum = engine.editorSimulate(g, 200);
    const counted = Object.values(sum.scores).reduce((a, b) => a + b, 0);
    expect(counted).toBe(sum.successes);
    expect(engine.editorBaseScore(g)).toBeGreaterThanOrEqual(0);
  });
});
