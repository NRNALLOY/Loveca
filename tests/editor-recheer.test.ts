// エディターモード: エールをやり直す効果（黒澤ダイヤ・ダイスキだったらダイジョウブ！）は、
// いまのエールで失敗しているときだけ使うことの確認。
import { describe, expect, test } from "bun:test";
import { engine, fixtureCard, makeCard, type Card } from "./harness";

/** 1枚目に first、その下はすべて赤1。赤1が必要なライブで、エールを1枚だけ行う。 */
function runWith(card: Card, first: Card, need: number[]) {
  const isLive = card.kind === "ライブ";
  const stage = isLive
    ? makeCard({ blade: 1, hearts: [0, 0, 0, 0, 0, 0, 0] })
    : { ...card, blade: 1, hearts: [0, 0, 0, 0, 0, 0, 0] };
  const live = isLive ? { ...card, hearts: need } : makeCard({ kind: "ライブ", hearts: need });
  const rest = makeCard({ bladeHeart: "赤1" });
  const g = engine.buildEditorGame(
    1,
    engine.buildPlayer("テスト", [
      { card: stage, count: 1 },
      { card: first, count: 1 },
      { card: live, count: 1 },
      { card: rest, count: 40 },
    ] as never),
  );
  const p = g.players[0];
  const uidOf = (c: Card) => p.deck.find((x) => x.card.id === c.id)!.uid;
  engine.editorPlace(g, uidOf(stage), { kind: "stage", area: 1 });
  engine.editorPlace(g, uidOf(live), { kind: "liveZone" });
  engine.editorDeckToTop(g, uidOf(first));
  const run = engine.editorRunCheerOnce(engine.editorSimBase(g));
  expect(run.unsupported).toEqual([]);
  return { success: run.success, redone: !run.cheered.some((c) => c.card.id === first.id) };
}

for (const base of ["PL!S-bp2-004", "PL!S-bp3-020"]) {
  describe(`エールのやり直し ${fixtureCard(base).name}`, () => {
    const need = [0, 0, 1, 0, 0, 0, 0];
    test("成功していればやり直さない", () => {
      expect(runWith(fixtureCard(base), makeCard({ bladeHeart: "赤1" }), need)).toEqual({ success: true, redone: false });
    });
    test("失敗していればやり直す", () => {
      expect(runWith(fixtureCard(base), makeCard({ bladeHeart: "-" }), need)).toEqual({ success: true, redone: true });
    });
  });
}
