// 「…場合、代わりに…」: 上位の条件を満たしたとき、下位の効果と重ならず
// 上位の効果だけが適用されることを、カードごとに確かめる。
// （報告: stars we chase のスコアが +1 と +2 の両方で 5 になっていた）

import { describe, expect, test } from "bun:test";
import {
  fixtureCard,
  makeCard,
  makeGame,
  play,
  putLive,
  putStage,
  resolveTriggered,
} from "./harness";

function liveStartBonus(base: string, setup: (game: ReturnType<typeof makeGame>) => void): number {
  const game = makeGame();
  const card = fixtureCard(base);
  const slot = putLive(game, 0, card);
  setup(game);
  resolveTriggered(game, 0, slot.uid, card, "liveStart");
  return (slot.grantedScore ?? 0) + game.players[0].scoreBonus;
}

const niji = (name: string) => play(makeCard({ kind: "ライブ", name, groupName: "虹ヶ咲" }));

describe("代わりに: stars we chase (PL!N-bp4-028)", () => {
  const waitingWith = (n: number) => (game: ReturnType<typeof makeGame>) => {
    for (let i = 0; i < n; i += 1) game.players[0].waiting.push(niji(`ライブ${i}`));
  };
  test("3枚: 加算なし", () => expect(liveStartBonus("PL!N-bp4-028", waitingWith(3))).toBe(0));
  test("4枚: +1", () => expect(liveStartBonus("PL!N-bp4-028", waitingWith(4))).toBe(1));
  test("5枚: +1", () => expect(liveStartBonus("PL!N-bp4-028", waitingWith(5))).toBe(1));
  test("6枚: 代わりに+2（+3にならない）", () =>
    expect(liveStartBonus("PL!N-bp4-028", waitingWith(6))).toBe(2));
  test("24枚: +2のまま", () => expect(liveStartBonus("PL!N-bp4-028", waitingWith(24))).toBe(2));
  test("同名は1枚と数える", () => {
    expect(
      liveStartBonus("PL!N-bp4-028", (game) => {
        for (let i = 0; i < 8; i += 1) game.players[0].waiting.push(niji("同じ名前"));
      }),
    ).toBe(0);
  });
});

// ---- 残りの「代わりに」カードを順に確認 -------------------------------

import { abilityOf, putEnergy, runSteps } from "./harness";
import { parseCardAbilities } from "../client/src/abilityParser";

const live = (liveScore: number, name = `ライブ${liveScore}`) =>
  play(makeCard({ kind: "ライブ", name, liveScore }));

describe("代わりに: サイコーハート (PL!N-bp3-026)", () => {
  const withSuccess = (scores: number[]) => (game: ReturnType<typeof makeGame>) => {
    scores.forEach((s, i) => game.players[0].success.push(live(s, `成功${i}`)));
  };
  test("1も5もない: 0", () => expect(liveStartBonus("PL!N-bp3-026", withSuccess([2, 3]))).toBe(0));
  test("1だけ: +1", () => expect(liveStartBonus("PL!N-bp3-026", withSuccess([1]))).toBe(1));
  test("5だけ: +1", () => expect(liveStartBonus("PL!N-bp3-026", withSuccess([5]))).toBe(1));
  test("1が2枚: +1", () => expect(liveStartBonus("PL!N-bp3-026", withSuccess([1, 1]))).toBe(1));
  test("1と5が両方: 代わりに+2", () =>
    expect(liveStartBonus("PL!N-bp3-026", withSuccess([1, 5]))).toBe(2));
});

describe("代わりに: 夜空はなんでも知ってるの？ (PL!S-bp7-023)", () => {
  const steps = abilityOf(fixtureCard("PL!S-bp7-023"), 0).steps;
  // 2つ目の conditional（そうしたとき）の中身だけを直接動かす
  const inner = (steps[1] as unknown as { steps: never[] }).steps;
  function bonus(own: number, opp: number): number {
    const game = makeGame();
    const card = fixtureCard("PL!S-bp7-023");
    const slot = putLive(game, 0, card);
    putEnergy(game, 0, own);
    putEnergy(game, 1, opp);
    runSteps(game, 0, slot.uid, card, inner);
    return (slot.grantedScore ?? 0) + game.players[0].scoreBonus;
  }
  test("同数: 0", () => expect(bonus(3, 3)).toBe(0));
  test("1枚多い: +1", () => expect(bonus(3, 4)).toBe(1));
  test("2枚多い: 代わりに+2", () => expect(bonus(3, 5)).toBe(2));
  test("5枚多い: +2のまま", () => expect(bonus(3, 8)).toBe(2));
});

describe("代わりに: 小原鞠莉の得るライブ成功時能力 (PL!S-bp2-008)", () => {
  const granted = parseCardAbilities(fixtureCard("PL!S-bp2-008"))[1]!.constantEffects!.find(
    (e) => e.kind === "grantLiveSuccess",
  ) as unknown as { steps: never[] };
  function bonus(liveCount: number): number {
    const game = makeGame();
    const card = fixtureCard("PL!S-bp2-008");
    const holder = putStage(game, 0, 1, card);
    const cheerCards = Array.from({ length: liveCount }, (_, i) => live(1, `エール${i}`));
    runSteps(game, 0, holder.uid, card, granted.steps, [], { cheerCards });
    return game.players[0].scoreBonus;
  }
  test("0枚: 0", () => expect(bonus(0)).toBe(0));
  test("1枚: +1", () => expect(bonus(1)).toBe(1));
  test("2枚: +1", () => expect(bonus(2)).toBe(1));
  test("3枚: 代わりに+2", () => expect(bonus(3)).toBe(2));
  test("5枚: +2のまま", () => expect(bonus(5)).toBe(2));
});

describe("代わりに: 条件が重ならない作りになっている（構造の確認）", () => {
  test("園田海未 PL!-pb1-004: 1枚だけ→+1、2枚以上→+2", () => {
    const steps = abilityOf(fixtureCard("PL!-pb1-004"), 0).steps as Array<{
      condition: { min?: number; max?: number };
      steps: Array<{ amount: number }>;
    }>;
    expect(steps[0]!.condition.min).toBe(1);
    expect(steps[0]!.condition.max).toBe(1);
    expect(steps[0]!.steps[0]!.amount).toBe(1);
    expect(steps[1]!.condition.min).toBe(2);
    expect(steps[1]!.steps[0]!.amount).toBe(2);
  });
  test("Cara Tesoro PL!N-pb1-037: エネだけ→+1、エネ+メンバー両方→+2", () => {
    const steps = abilityOf(fixtureCard("PL!N-pb1-037"), 0).steps as Array<{
      condition: { conditions: Array<{ target: string; negate?: boolean }> };
      steps: Array<{ amount: number }>;
    }>;
    const first = steps[0]!.condition.conditions;
    expect(first.some((c) => c.target === "member" && c.negate)).toBe(true);
    expect(steps[0]!.steps[0]!.amount).toBe(1);
    const second = steps[1]!.condition.conditions;
    expect(second.map((c) => c.target).sort()).toEqual(["energy", "member"]);
    expect(steps[1]!.steps[0]!.amount).toBe(2);
  });
  test("Daydream Mermaid PL!N-bp4-030: 虹ヶ咲の成功ライブがあれば1つ以上選べる", () => {
    const step = abilityOf(fixtureCard("PL!N-bp4-030"), 0).steps[0] as {
      multi?: { condition: { type: string; ref: string; min: number } };
    };
    expect(step.multi?.condition).toEqual({ type: "successCount", ref: "虹ヶ咲", min: 1 });
  });
  test("唐 可可 PL!SP-pb2-002: 置いたカードがブレードハートなしメンバーなら1つ以上選べる", () => {
    const step = abilityOf(fixtureCard("PL!SP-pb2-002"), 0).steps[0] as {
      multi?: { condition: { type: string; filter: { bladeHeart: string; kind: string } } };
    };
    expect(step.multi?.condition.filter).toEqual({ bladeHeart: "none", kind: "メンバー" });
  });
});
