// エディターモード: エールで結果が変わる効果（実カード）がシミュレーションに入るかの確認。
import { describe, expect, test } from "bun:test";
import deck from "./fixtures/deck-15th-mizugen.json";
import { engine } from "./harness";

type Entry = { card: { name: string; kind: string; hearts: number[] }; count: number };
const entries = (deck as unknown as { entries: Entry[] }).entries;

function setup(withKanan: boolean) {
  const built = engine.buildPlayer("テスト", entries as never);
  const g = engine.buildEditorGame(1, built);
  const p = g.players[0];
  const find = (pred: (c: { card: { name: string; kind: string } }) => boolean) => {
    const c = p.deck.find(pred);
    if (!c) throw new Error("card not found");
    return c.uid;
  };
  const kanan = find((c) => c.card.name === "松浦果南" && c.card.kind === "メンバー");
  const other = find((c) => c.card.kind === "メンバー" && c.card.name !== "松浦果南");
  engine.editorPlace(g, withKanan ? kanan : other, { kind: "stage", area: 1 });
  const live = find((c) => c.card.kind === "ライブ");
  engine.editorPlace(g, live, { kind: "liveZone" });
  return g;
}

describe("エールで結果が変わる効果", () => {
  test("松浦果南（エールにライブがあれば緑ハート）を見つけ、シミュレーションで処理する", () => {
    const g = setup(true);
    const odds = engine.editorOddsOf(g);
    expect(odds.cheerEffects).toContain("松浦果南");
    expect(odds.needsSim).toBe(true);
    // 何回か試して、エールにライブが入った回は効果のログが出ることを確かめる
    let triggered = 0;
    const base = engine.editorSimBase(g);
    for (let i = 0; i < 300; i += 1) {
      const run = engine.editorRunCheerOnce(base);
      const hasLive = run.cheered.some((c) => c.card.kind === "ライブ");
      if (hasLive && run.effectLog.length > 0) triggered += 1;
      expect(run.unsupported).toEqual([]);
    }
    expect(triggered).toBeGreaterThan(0);
  });

  test("下に仕込んだカードのエール効果は数えず、渡辺 曜（下にカードがあるメンバーにブレード）は反映される", () => {
    const built = engine.buildPlayer("テスト", entries as never);
    const g = engine.buildEditorGame(1, built);
    const p = g.players[0];
    const uid = (base: string) => {
      const c = p.deck.find((x) => x.card.baseNumber === base);
      if (!c) throw new Error(`card not found: ${base}`);
      return c.uid;
    };
    engine.editorPlace(g, uid("PL!S-bp7-005"), { kind: "stage", area: 1 });
    engine.editorPlace(g, uid("PL!S-bp3-006"), { kind: "stage", area: 0 });
    engine.editorPlace(g, uid("PL!S-bp3-024"), { kind: "liveZone" });
    const before = engine.editorOddsOf(g);
    engine.editorPlace(g, uid("PL!S-bp2-003"), { kind: "under", area: 0 });
    const after = engine.editorOddsOf(g);
    expect(after.blades).toBe(before.blades + 1);
    expect(after.cheerEffects).toEqual(before.cheerEffects);
    // 2枚目を同じメンバーに仕込んでも増えない。別のメンバー（曜自身）に仕込むともう1つ増える。
    engine.editorPlace(g, uid("PL!S-bp2-009"), { kind: "under", area: 0 });
    expect(engine.editorOddsOf(g).blades).toBe(before.blades + 1);
    engine.editorPlace(g, uid("PL!S-bp7-006"), { kind: "under", area: 1 });
    expect(engine.editorOddsOf(g).blades).toBe(before.blades + 2);
  });
});
