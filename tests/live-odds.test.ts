// ライブ成功率（山札からエールで n 枚めくる確率）の計算を、手計算できる小さな山札で確かめる。
import { describe, expect, test } from "bun:test";
import { engine, fixtureCard, makeCard, makeGame, play, putEnergy, putLive, putStage } from "./harness";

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
  test("伏せてセットしたライブカードも必要ハートとして数える", () => {
    const g = makeGame();
    const p = g.players[0];
    putStage(g, 0, 1, makeCard({ blade: 2 }));
    putLive(g, 0, makeCard({ kind: "ライブ", hearts: [0, 0, 2, 0, 0, 0, 0] }), { faceUp: false });
    p.deck = ["赤1", "赤1", "-", "-"].map((bh) => play(makeCard({ bladeHeart: bh })));
    expect(engine.liveOddsOf(g, 0)!.low).toBeCloseTo(1 / 6, 6);
  });
  test("手札は母数に入れず、山札だけから計算する", () => {
    const g = setup(["赤1", "-"], 1, [0, 0, 1, 0, 0, 0, 0]);
    g.players[0].hand = [play(makeCard({ bladeHeart: "赤1" })), play(makeCard({ bladeHeart: "赤1" }))];
    // 山札2枚のうち赤1は1枚、1枚めくる → 1/2（手札の赤は数えない）
    expect(engine.liveOddsOf(g, 0)!.low).toBeCloseTo(1 / 2, 6);
  });
  test("山札40枚に赤4枚・ブレード3・赤1必要 → 1 - C(36,3)/C(40,3)", () => {
    const g = setup([...Array(4).fill("赤1"), ...Array(36).fill("-")], 3, [0, 0, 1, 0, 0, 0, 0]);
    g.players[0].hand = Array.from({ length: 6 }, (_, i) => play(makeCard({ bladeHeart: i < 4 ? "赤1" : "-" })));
    expect(engine.liveOddsOf(g, 0)!.low).toBeCloseTo(1 - 7140 / 9880, 9);
  });
  test("ライブカードが無ければ表示しない", () => {
    const g = makeGame();
    expect(engine.liveOddsOf(g, 0)).toBeNull();
  });
});

// 検証: 全ての選び方を1通りずつ実際の判定（checkLives）にかけた結果と、計算式の結果が一致するか。
describe("ライブ成功率の総当たり照合", () => {
  const POOL = ["-", "-", "-", "赤1", "緑1", "青1", "桃1", "黄1", "紫1", "ALL1", "赤2", "ALL2", "橙1"];
  function rng(seed: number) {
    let s = seed;
    return () => {
      s = (s * 1664525 + 1013904223) % 4294967296;
      return s / 4294967296;
    };
  }
  function combos(n: number, k: number): number[][] {
    const out: number[][] = [];
    const rec = (start: number, cur: number[]) => {
      if (cur.length === k) return void out.push([...cur]);
      for (let i = start; i < n; i += 1) rec(i + 1, [...cur, i]);
    };
    rec(0, []);
    return out;
  }
  test("ランダムな12組の盤面・山札で総当たりと一致する", () => {
    const r = rng(12345);
    for (let t = 0; t < 12; t += 1) {
      const deckSize = 9 + Math.floor(r() * 4);
      const blades = 2 + Math.floor(r() * 3);
      const need = [0, 0, 0, 0, 0, 0, 0].map((_, i) => (i === 0 ? Math.floor(r() * 2) : Math.floor(r() * 2)));
      const bhs = Array.from({ length: deckSize }, () => POOL[Math.floor(r() * POOL.length)]!);
      const g = setup(bhs, blades, need);
      const p = g.players[0];
      p.heartBonus = [0, 1, 0, 0, 0, 0, 0];
      const fast = engine.liveOddsOf(g, 0)!.low;
      const deck = [...p.deck];
      let good = 0;
      const all = combos(deck.length, blades);
      for (const idx of all) {
        p.cheer = idx.map((i) => deck[i]!);
        if (engine.checkLives(g, 0).success) good += 1;
      }
      p.cheer = [];
      expect(fast).toBeCloseTo(good / all.length, 9);
    }
  });
});

describe("ユーザー報告の盤面（赤1緑1青1のライブ、青1所持、ブレード2）", () => {
  test("母数58枚（赤8・緑6・ALL3・青21・スコア9・非ブレ11）→ 93/1653", () => {
    const bhs = [
      ...Array(8).fill("赤1"),
      ...Array(6).fill("緑1"),
      ...Array(3).fill("ALL1"),
      ...Array(21).fill("青1"),
      ...Array(9).fill("-"), // スコア持ちは色ハートなし
      ...Array(11).fill("-"),
    ];
    const g = setup(bhs, 2, [0, 0, 1, 0, 1, 1, 0]);
    g.players[0].heartBonus = [0, 0, 0, 0, 0, 1, 0];
    expect(engine.liveOddsOf(g, 0)!.low).toBeCloseTo(93 / 1653, 9);
  });
});

describe("ライブ開始時能力を実際に処理して上限を出す", () => {
  test("若菜四季: エネルギー1支払いでブレード+2 → 下限は据え置き、上限が上がる", () => {
    const g = makeGame();
    const p = g.players[0];
    const shiki = fixtureCard("PL!SP-bp2-019");
    putStage(g, 0, 1, makeCard({ ...shiki, blade: 1 }));
    putEnergy(g, 0, 3);
    putLive(g, 0, makeCard({ kind: "ライブ", hearts: [0, 0, 2, 0, 0, 0, 0] }), { faceUp: false });
    p.deck = ["赤1", "赤1", "-", "-"].map((bh) => play(makeCard({ bladeHeart: bh })));
    const o = engine.liveOddsOf(g, 0)!;
    // 払わない: ブレード1で1枚 → 赤2は不可能 = 0
    expect(o.low).toBeCloseTo(0, 9);
    // 払う: ブレード3で3枚 → 赤2枚を両方引く確率 = 2/4
    expect(o.high).toBeCloseTo(1 / 2, 9);
    // ゲーム本体は変わっていない
    expect(g.players[0].energy.every((e) => !e.wait)).toBe(true);
    expect(g.players[0].liveZone[0]!.faceUp).toBe(false);
  });
});

describe("ライブ開始時の効果を処理した後の成功率", () => {
  function liveStartGame() {
    const g = makeGame({ phase: "performance", perfStep: "reveal" });
    const p = g.players[0];
    putStage(g, 0, 1, makeCard({ blade: 1, text: "【ライブ開始時】ライブ終了時まで、[赤ハート]を得る。" }));
    putLive(g, 0, makeCard({ kind: "ライブ", hearts: [0, 0, 2, 0, 0, 0, 0] }));
    p.deck = ["赤1", "-", "-", "-"].map((bh) => play(makeCard({ bladeHeart: bh })));
    engine.revealLives(g, 0);
    return g;
  }
  test("処理前（待機中）は効果を見込んで計算する", () => {
    const g = liveStartGame();
    expect(engine.pendingList(g).length).toBe(1);
    // 赤1を得た後、山札4枚から1枚めくって赤1 → 1/4
    expect(engine.liveOddsOf(g, 0)!.high).toBeCloseTo(1 / 4, 6);
  });
  test("処理し終えた後は二重に数えない", () => {
    const g = liveStartGame();
    for (let k = 0; k < 10; k += 1) {
      if (g.activeResolution) engine.advanceResolution(g, {});
      else {
        const next = engine.pendingList(g)[0];
        if (!next) break;
        engine.startResolution(g, next);
      }
    }
    expect(engine.ownedHeartsOf(g, 0).hearts[2]).toBe(1);
    const o = engine.liveOddsOf(g, 0)!;
    expect(o.low).toBeCloseTo(1 / 4, 6);
    expect(o.high).toBeCloseTo(1 / 4, 6);
  });
});
