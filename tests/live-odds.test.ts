// ライブ成功率（山札からエールで n 枚めくる確率）の計算を、手計算できる小さな山札で確かめる。
import { describe, expect, test } from "bun:test";
import { engine, makeCard, makeGame, play, putLive, putStage } from "./harness";

function setup(deckHearts: string[], blades: number, need: number[]) {
  const g = makeGame();
  const p = g.players[0];
  putStage(g, 0, 1, makeCard({ blade: blades }));
  putLive(g, 0, makeCard({ kind: "ライブ", hearts: need }));
  p.deck = deckHearts.map((bh) => play(makeCard({ bladeHeart: bh })));
  return g;
}

describe("ライブ成功率", () => {
  test("赤2が必要・山札4枚中の赤1が2枚・2枚めくる → 1/6", () => {
    const g = setup(["赤1", "赤1", "-", "-"], 2, [0, 0, 2, 0, 0, 0, 0]);
    const o = engine.liveOddsOf(g, 0)!;
    expect(o.low).toBeCloseTo(1 / 6, 6);
    expect(o.high).toBeCloseTo(1 / 6, 6);
  });
  test("ALLは好きな色の代わりになる: 赤2必要・ALL1が2枚＋空2枚・2枚めくる → 1/6、3枚めくれる場合は 1/2", () => {
    const g = setup(["ALL1", "ALL1", "-", "-"], 2, [0, 0, 2, 0, 0, 0, 0]);
    expect(engine.liveOddsOf(g, 0)!.low).toBeCloseTo(1 / 6, 6);
    const g3 = setup(["ALL1", "ALL1", "-", "-"], 3, [0, 0, 2, 0, 0, 0, 0]);
    expect(engine.liveOddsOf(g3, 0)!.low).toBeCloseTo(2 / 4, 6);
  });
  test("すでに必要ハートを満たしていれば100%", () => {
    const g = setup(["-", "-"], 1, [0, 0, 0, 0, 0, 0, 0]);
    expect(engine.liveOddsOf(g, 0)!.low).toBe(1);
  });
  test("ライブカードが無ければ表示しない", () => {
    const g = makeGame();
    expect(engine.liveOddsOf(g, 0)).toBeNull();
  });
});
