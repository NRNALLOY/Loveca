// エディターモード: MIRAI TICKET（控え室に置いたカードのコスト5につき追加で1枚エール）で、
// 追加のエールがいちばん多くなるカードを選ぶことの確認。
import { describe, expect, test } from "bun:test";
import { engine, fixtureCard, makeCard, type Card } from "./harness";

/** 上から costs の順に「ブレードハートなしの『Aqours』メンバー」がめくれる盤面で、エールを1回行う。 */
function runWith(costs: number[]) {
  const revealed = costs.map((cost) => makeCard({ cost, bladeHeart: "-", groupName: "Aqours" }));
  const stage = makeCard({ blade: costs.length, groupName: "Aqours" });
  const live = fixtureCard("PL!S-bp6-021");
  const rest = makeCard({ bladeHeart: "赤1", groupName: "Aqours" });
  const list: Array<[Card, number]> = [[stage, 1], ...revealed.map((c): [Card, number] => [c, 1]), [live, 1], [rest, 40]];
  const g = engine.buildEditorGame(
    1,
    engine.buildPlayer("テスト", list.map(([card, count]) => ({ card, count })) as never),
  );
  const p = g.players[0];
  const uidOf = (card: Card) => p.deck.find((c) => c.card.id === card.id)!.uid;
  engine.editorPlace(g, uidOf(stage), { kind: "stage", area: 1 });
  engine.editorPlace(g, uidOf(live), { kind: "liveZone" });
  for (const card of [...revealed].reverse()) engine.editorDeckToTop(g, uidOf(card));
  const run = engine.editorRunCheerOnce(engine.editorSimBase(g));
  expect(run.unsupported).toEqual([]);
  const left = run.cheered.map((c) => c.card.id);
  return {
    sent: revealed.filter((c) => !left.includes(c.id)).map((c) => c.cost),
    extra: run.cheered.filter((c) => c.card.id === rest.id).length,
  };
}

describe("MIRAI TICKET の自動処理", () => {
  test("先にめくれた低コストではなく、追加エールが最も多いカードを控え室に置く", () => {
    expect(runWith([2, 9, 15, 4])).toEqual({ sent: [15], extra: 3 });
    expect(runWith([5, 11, 9])).toEqual({ sent: [11], extra: 2 });
  });
  test("追加枚数が同じなら、先にめくれたカードを置く", () => {
    expect(runWith([2, 15, 17])).toEqual({ sent: [15], extra: 3 });
  });
  test("小原鞠莉（コスト17）は追加3枚。最初の枚数・送ったカード・追加の内訳が結果に入る", () => {
    const mari = fixtureCard("PL!S-bp2-008");
    expect(mari.cost).toBe(17);
    const g = engine.buildEditorGame(
      1,
      engine.buildPlayer("テスト", [
        { card: makeCard({ blade: 5, groupName: "Aqours", name: "ステージ" }), count: 1 },
        { card: mari, count: 1 },
        { card: fixtureCard("PL!S-bp6-021"), count: 1 },
        { card: makeCard({ bladeHeart: "赤1", groupName: "Aqours" }), count: 40 },
      ] as never),
    );
    const uidOf = (name: string) => g.players[0].deck.find((c) => c.card.name === name)!.uid;
    engine.editorPlace(g, uidOf("ステージ"), { kind: "stage", area: 1 });
    engine.editorPlace(g, uidOf("MIRAI TICKET"), { kind: "liveZone" });
    engine.editorDeckToTop(g, uidOf(mari.name));
    const run = engine.editorRunCheerOnce(engine.editorSimBase(g));
    expect(run.firstCount).toBe(5);
    expect(run.sent.map((c) => c.card.name)).toEqual([mari.name]);
    expect(run.added.length).toBe(3);
    expect(run.cheered.length).toBe(7);
  });
  test("追加は4枚まで", () => {
    expect(runWith([20, 25])).toEqual({ sent: [20], extra: 4 });
  });
  test("コスト4以下しか無ければ、追加が0枚なので何も置かない", () => {
    expect(runWith([4, 2])).toEqual({ sent: [], extra: 0 });
  });
});
