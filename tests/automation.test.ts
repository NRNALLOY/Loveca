// Scenario tests for the existing-parts automation pass.
//
// Each group from the audit (conditions / deck reveal / under placement /
// cheer recovery, plus the extra connections) gets at least one success
// case and, where the wording allows it, a zero/no-target or decline case.
// Parser status for every card is fixed separately by the classification
// snapshot in verification.test.ts.

import { describe, expect, test } from "bun:test";
import {
  abilityOf,
  engine,
  fixtureCard,
  makeCard,
  makeGame,
  names,
  play,
  putLive,
  putStage,
  runSteps,
  type Game,
  type Prompt,
  type Selection,
} from "./harness";

function pickNames(...wanted: string[]) {
  return (_game: Game, prompt: Prompt): Selection => {
    const candidates = (prompt as { candidates?: Array<{ uid: number; card: { name: string } }> })
      .candidates ?? [];
    const uids = wanted
      .map((name) => candidates.find((c) => c.card.name === name)?.uid)
      .filter((uid): uid is number => uid !== undefined);
    return { uids };
  };
}

function pickFirst(count: number) {
  return (_game: Game, prompt: Prompt): Selection => {
    const candidates = (prompt as { candidates?: Array<{ uid: number }> }).candidates ?? [];
    return { uids: candidates.slice(0, count).map((c) => c.uid) };
  };
}

describe("condition connections", () => {
  test("waiting room 10 or more draws, 9 does not （徒町小鈴）", () => {
    const card = fixtureCard("PL!HS-bp2-017");
    const ability = abilityOf(card, 0);
    for (const [waitingCount, drawn] of [[9, 0], [10, 1]] as const) {
      const game = makeGame();
      const source = putStage(game, 0, 1, card);
      game.players[0].waiting = Array.from({ length: waitingCount }, () =>
        play(makeCard()),
      );
      game.players[0].deck = [play(makeCard({ name: "引くカード" }))];
      runSteps(game, 0, source.uid, card, ability.steps);
      expect(game.players[0].hand.map((c) => c.card.name)).toEqual(
        drawn ? ["引くカード"] : [],
      );
    }
  });

  test("named members in the named areas score +2 （みらくりえーしょん）", () => {
    const card = fixtureCard("PL!HS-bp2-026");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const slot = putLive(game, 0, card);
    putStage(game, 0, 2, makeCard({ name: "大沢瑠璃乃" }));
    putStage(game, 0, 0, makeCard({ name: "安養寺姫芽" }));
    putStage(game, 0, 1, makeCard({ name: "藤島 慈" }));
    runSteps(game, 0, slot.uid, card, ability.steps);
    expect(slot.grantedScore ?? 0).toBe(2);

    const missing = makeGame();
    const slot2 = putLive(missing, 0, card);
    putStage(missing, 0, 2, makeCard({ name: "大沢瑠璃乃" }));
    runSteps(missing, 0, slot2.uid, card, ability.steps);
    expect(slot2.grantedScore ?? 0).toBe(0);
  });

  test("area member heart total grants blades to that member （ノンフィクション!!)", () => {
    const card = fixtureCard("PL!SP-bp4-024");
    const ability = abilityOf(card, 1);
    const game = makeGame();
    const slot = putLive(game, 0, card);
    const left = putStage(
      game, 0, 0,
      makeCard({ groupName: "Liella!", hearts: [0, 0, 3, 0, 0, 0, 0] }),
    );
    runSteps(game, 0, slot.uid, card, ability.steps);
    expect(left.bladeBonus).toBe(2);
  });

  test("stage member with energy under it （上原歩夢）", () => {
    const card = fixtureCard("PL!N-bp5-013");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const slot = putLive(game, 0, card);
    const holder = putStage(game, 0, 0, makeCard());
    holder.underEnergy = [play(makeCard({ kind: "エネルギー" }))];
    runSteps(game, 0, slot.uid, card, ability.steps);
    expect(game.players[0].heartBonus[1]).toBe(1);

    const empty = makeGame();
    const slot2 = putLive(empty, 0, card);
    putStage(empty, 0, 0, makeCard());
    runSteps(empty, 0, slot2.uid, card, ability.steps);
    expect(empty.players[0].heartBonus[1]).toBe(0);
  });

  test("under-card count cap 2 allows, 3 blocks （絢瀬絵里 auto)", () => {
    const card = fixtureCard("PL!-pb2-011");
    const ability = abilityOf(card, 1);
    for (const [underCount, added] of [[2, 1], [3, 0]] as const) {
      const game = makeGame();
      const source = putStage(game, 0, 1, card);
      source.underCards = Array.from({ length: underCount }, () => play(makeCard()));
      const waitingCard = play(
        makeCard({ name: "BiBiカード", groupName: "μ's", unitName: "BiBi" }),
      );
      game.players[0].waiting = [waitingCard];
      runSteps(game, 0, source.uid, card, ability.steps, added ? [pickFirst(1)] : []);
      expect(source.underCards?.length).toBe(underCount + added);
    }
  });

  test("opponent hand 6+ makes the opponent place 2 on deck top in order （津島善子）", () => {
    const card = fixtureCard("PL!S-pb2-006");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const source = putStage(game, 0, 1, card);
    game.players[1].hand = ["A", "B", "C", "D", "E", "F"].map((name) =>
      play(makeCard({ name })),
    );
    runSteps(game, 0, source.uid, card, ability.steps, [{ optionIndex: 0 }]);
    expect(game.players[1].deck).toHaveLength(2);
    expect(game.players[1].hand).toHaveLength(4);
  });
});

describe("deck reveal / peek connections", () => {
  test("reveal until the chosen kind （高坂穂乃果）", () => {
    const card = fixtureCard("PL!-pb1-001");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const source = putStage(game, 0, 1, card);
    game.players[0].deck = [
      play(makeCard({ name: "先頭メンバー" })),
      play(makeCard({ name: "目的ライブ", kind: "ライブ" })),
      play(makeCard({ name: "末尾" })),
    ];
    runSteps(game, 0, source.uid, card, ability.steps, [{ optionIndex: 0 }]);
    expect(names(game.players[0].hand)).toEqual(["目的ライブ"]);
    expect(names(game.players[0].waiting)).toEqual(["先頭メンバー"]);
    expect(names(game.players[0].deck)).toEqual(["末尾"]);
  });

  test("reveal top: matching member to hand + position change, else waiting （朝香果林）", () => {
    const card = fixtureCard("PL!N-pb1-004");
    const ability = abilityOf(card, 1);
    const game = makeGame();
    const source = putStage(game, 0, 0, card);
    game.players[0].deck = [play(makeCard({ name: "低コスト", cost: 5 }))];
    runSteps(game, 0, source.uid, card, ability.steps, [pickNames("低コスト"), { area: 2 }]);
    expect(names(game.players[0].hand)).toEqual(["低コスト"]);
    expect(game.players[0].stage[2]?.uid).toBe(source.uid);

    const other = makeGame();
    const source2 = putStage(other, 0, 0, card);
    other.players[0].deck = [play(makeCard({ name: "ライブ", kind: "ライブ" }))];
    runSteps(other, 0, source2.uid, card, ability.steps);
    expect(names(other.players[0].waiting)).toEqual(["ライブ"]);
    expect(other.players[0].stage[0]?.uid).toBe(source2.uid);
  });

  test("all revealed are the unit: take a live, rest waiting; mixed: all waiting （園田海未）", () => {
    const card = fixtureCard("PL!-pb2-013");
    const ability = abilityOf(card, 0);
    const lily = (name: string, kind: "メンバー" | "ライブ") =>
      makeCard({ name, kind, unitName: "lily white" });
    const game = makeGame();
    const source = putStage(game, 0, 1, card);
    game.players[0].deck = [
      play(lily("一枚目", "メンバー")),
      play(lily("目的ライブ", "ライブ")),
      play(lily("三枚目", "メンバー")),
      play(lily("四枚目", "メンバー")),
    ];
    runSteps(game, 0, source.uid, card, ability.steps, [pickNames("目的ライブ")]);
    expect(names(game.players[0].hand)).toEqual(["目的ライブ"]);
    expect(game.players[0].waiting).toHaveLength(3);

    const mixed = makeGame();
    const source2 = putStage(mixed, 0, 1, card);
    mixed.players[0].deck = [
      play(lily("一枚目", "メンバー")),
      play(makeCard({ name: "他ユニット", unitName: "BiBi" })),
      play(lily("三枚目", "メンバー")),
      play(lily("四枚目", "メンバー")),
    ];
    runSteps(mixed, 0, source2.uid, card, ability.steps);
    expect(mixed.players[0].hand).toHaveLength(0);
    expect(mixed.players[0].waiting).toHaveLength(4);
  });

  test("reveal top to hand, blade-heart-less member scores +1 （東條 希）", () => {
    const card = fixtureCard("PL!-bp6-007");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const slot = putLive(game, 0, makeCard({ kind: "ライブ", name: "場のライブ" }));
    const source = putStage(game, 0, 1, card);
    void slot;
    game.players[0].deck = [
      play(makeCard({ name: "公開メンバー", bladeHeart: "-" })),
    ];
    runSteps(game, 0, source.uid, card, ability.steps);
    expect(names(game.players[0].hand)).toEqual(["公開メンバー"]);
    expect(game.players[0].scoreBonus).toBe(1);
  });

  test("optional bottom mill takes the named card to hand （小原鞠莉）", () => {
    const card = fixtureCard("PL!S-bp7-008");
    const ability = abilityOf(card, 1);
    const kanan = makeCard({ name: "松浦果南" });
    const game = makeGame();
    const source = putStage(game, 0, 1, card);
    game.players[0].deck = [play(makeCard({ name: "上" })), play(kanan)];
    runSteps(game, 0, source.uid, card, ability.steps, [{ yes: true }, pickNames("松浦果南")]);
    expect(names(game.players[0].hand)).toEqual([kanan.name]);
    expect(game.players[0].waiting).toHaveLength(0);
  });
});

describe("under placement connections", () => {
  test("waiting member card under another member （渡辺 曜）; none in waiting: no-op", () => {
    const card = fixtureCard("PL!S-bp7-005");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const source = putStage(game, 0, 1, card);
    const other = putStage(game, 0, 0, makeCard({ name: "対象メンバー" }));
    game.players[0].waiting = [play(makeCard({ name: "下に置くカード" }))];
    runSteps(game, 0, source.uid, card, ability.steps, [
      pickNames("下に置くカード"),
      pickNames("対象メンバー"),
    ]);
    expect(names(other.underCards ?? [])).toEqual(["下に置くカード"]);
    expect(game.players[0].waiting).toHaveLength(0);

    const empty = makeGame();
    const source2 = putStage(empty, 0, 1, card);
    runSteps(empty, 0, source2.uid, card, ability.steps);
    expect(empty.players[0].stage.every((m) => (m?.underCards ?? []).length === 0)).toBe(true);
  });

  test("under-energy return any number grants hearts per card returned (Awakening Promise)", () => {
    const card = fixtureCard("PL!N-bp3-025");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const slot = putLive(game, 0, card);
    const holder = putStage(game, 0, 1, makeCard({ name: "保持者" }));
    holder.underEnergy = [
      play(makeCard({ kind: "エネルギー" })),
      play(makeCard({ kind: "エネルギー" })),
    ];
    runSteps(game, 0, slot.uid, card, ability.steps, [
      { yes: true },
      pickNames("保持者"),
      { count: 2 },
    ]);
    expect(game.players[0].energyDeck).toHaveLength(2);
    expect(holder.heartBonus[2]).toBe(6);
  });

  test("under-energy return all + energy 10 scores +1 (Burn!!); below 10 does not", () => {
    const card = fixtureCard("PL!N-bp7-029");
    const ability = abilityOf(card, 0);
    for (const [extra, bonus] of [[8, 1], [7, 0]] as const) {
      const game = makeGame();
      const slot = putLive(game, 0, card);
      const holder = putStage(game, 0, 1, makeCard({ name: "保持者" }));
      holder.underEnergy = [
        play(makeCard({ kind: "エネルギー" })),
        play(makeCard({ kind: "エネルギー" })),
      ];
      game.players[0].energy = Array.from({ length: extra }, () => ({
        uid: 5000 + extra + Math.random(),
        card: makeCard({ kind: "エネルギー" }),
        wait: false,
      }));
      runSteps(game, 0, slot.uid, card, ability.steps, [
        { yes: true },
        pickNames("保持者"),
      ]);
      expect(game.players[0].energy).toHaveLength(extra + 2);
      expect(slot.grantedScore ?? 0).toBe(bonus);
    }
  });

  test("under-energy return one, then draw and discard （上原歩夢 live success)", () => {
    const card = fixtureCard("PL!N-bp8-001");
    const ability = abilityOf(card, 1);
    const game = makeGame();
    const source = putStage(game, 0, 1, card);
    source.underEnergy = [play(makeCard({ kind: "エネルギー" }))];
    game.players[0].deck = [play(makeCard({ name: "引くカード" }))];
    game.players[0].hand = [play(makeCard({ name: "捨てるカード" }))];
    runSteps(game, 0, source.uid, card, ability.steps, [
      { yes: true },
      pickNames(card.name),
      pickNames("捨てるカード"),
    ]);
    expect(game.players[0].energy).toHaveLength(1);
    expect(game.players[0].energy[0]?.wait).toBe(true);
    expect(names(game.players[0].hand)).toEqual(["引くカード"]);
    expect(names(game.players[0].waiting)).toEqual(["捨てるカード"]);
  });

  test("under member count is capped at 3 （村野さやか）", () => {
    const card = fixtureCard("PL!HS-pb1-002");
    const ability = abilityOf(card, 1);
    const game = makeGame();
    const source = putStage(game, 0, 1, card);
    source.underCards = Array.from({ length: 4 }, (_, i) =>
      play(makeCard({ name: `下${i}` })),
    );
    runSteps(game, 0, source.uid, card, ability.steps);
    expect(source.costBonus).toBe(12);
    expect(source.heartBonus[5]).toBe(3);
  });

  test("distinct under member names count once （桜坂しずく）", () => {
    const card = fixtureCard("PL!N-bp7-003");
    const ability = abilityOf(card, 1);
    const game = makeGame();
    const source = putStage(game, 0, 1, card);
    source.underCards = [
      play(makeCard({ name: "同じ名前" })),
      play(makeCard({ name: "同じ名前" })),
      play(makeCard({ name: "別の名前" })),
    ];
    runSteps(game, 0, source.uid, card, ability.steps);
    expect(source.bladeBonus).toBe(2);
  });
});

describe("cheer recovery connections", () => {
  test("optional cheer recovery: decline keeps the card, accept puts it on deck top (START!! True dreams)", () => {
    const card = fixtureCard("PL!SP-bp7-023");
    const ability = abilityOf(card, 0);
    const cheerCard = makeCard({ name: "エール公開", groupName: "Liella!" });
    const game = makeGame();
    const slot = putLive(game, 0, makeCard({ kind: "ライブ" }));
    game.players[0].cheer = [play(cheerCard)];
    runSteps(game, 0, slot.uid, card, ability.steps, [{ uids: [] }]);
    expect(game.players[0].cheer).toHaveLength(1);
    expect(game.players[0].deck).toHaveLength(0);

    const game2 = makeGame();
    const slot2 = putLive(game2, 0, makeCard({ kind: "ライブ" }));
    game2.players[0].cheer = [play(cheerCard)];
    runSteps(game2, 0, slot2.uid, card, ability.steps, [
      pickNames("エール公開"),
    ]);
    expect(names(game2.players[0].deck)).toEqual(["エール公開"]);
    expect(game2.players[0].cheer).toHaveLength(0);
  });

  test("cheer recovery respects the source member's current blade cap （嵐 千砂都）", () => {
    const card = fixtureCard("PL!SP-PR-033");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const source = putStage(game, 0, 1, makeCard({ ...card, blade: 2 }));
    const low = makeCard({
      name: "ブレード1",
      groupName: "Liella!",
      blade: 1,
    });
    const high = makeCard({
      name: "ブレード3",
      groupName: "Liella!",
      blade: 3,
    });
    game.players[0].cheer = [play(low), play(high)];
    game.players[0].hand = [play(makeCard({ name: "コスト手札" }))];
    const prompts = runSteps(game, 0, source.uid, card, [
      ...ability.costSteps,
      ...ability.steps,
    ], [
      pickNames("コスト手札"),
      (_g, prompt) => {
        const candidates = (prompt as { candidates?: Array<{ uid: number; card: { name: string } }> }).candidates ?? [];
        expect(candidates.map((c) => c.card.name)).toEqual(["ブレード1"]);
        return { uids: candidates.map((c) => c.uid) };
      },
    ]);
    void prompts;
    expect(names(game.players[0].hand)).toEqual(["ブレード1"]);
  });

  test("cheer-only restriction card returns itself when the score is higher （桜内梨子）", () => {
    const card = fixtureCard("PL!S-bp3-002");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const sourcePlay = play(card);
    game.players[0].cheer = [sourcePlay];
    putLive(game, 0, makeCard({ kind: "ライブ", liveScore: 3 }));
    putLive(game, 1, makeCard({ kind: "ライブ", liveScore: 1 }));
    runSteps(game, 0, sourcePlay.uid, card, ability.steps, [{ yes: true }, pickNames(card.name)]);
    expect(names(game.players[0].hand)).toEqual([card.name]);
    expect(game.players[0].cheer).toHaveLength(0);
  });
});

describe("other existing-part connections", () => {
  test("optional draw then place 2 hand cards on deck top in order （黒澤ダイヤ）", () => {
    const card = fixtureCard("PL!S-sd1-004");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const source = putStage(game, 0, 1, card);
    game.players[0].hand = [play(makeCard({ name: "A" })), play(makeCard({ name: "B" }))];
    game.players[0].deck = [play(makeCard({ name: "引くカード" })), play(makeCard({ name: "残り" }))];
    runSteps(game, 0, source.uid, card, ability.steps, [
      { yes: true },
      pickNames("B", "引くカード"),
    ]);
    expect(names(game.players[0].deck)).toEqual(["B", "引くカード", "残り"]);
  });

  test("discard any number of unit members, draw that many +1 （大沢瑠璃乃）", () => {
    const card = fixtureCard("PL!HS-pb1-003");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const source = putStage(game, 0, 1, card);
    const unit = { groupName: "蓮ノ空", unitName: "みらくらぱーく！" };
    game.players[0].hand = [
      play(makeCard({ name: "ユニット1", ...unit })),
      play(makeCard({ name: "ユニット2", ...unit })),
      play(makeCard({ name: "対象外" })),
    ];
    game.players[0].deck = [1, 2, 3].map((i) => play(makeCard({ name: `山${i}` })));
    runSteps(game, 0, source.uid, card, ability.steps, [
      pickNames("ユニット1", "ユニット2"),
    ]);
    expect(game.players[0].hand).toHaveLength(4);
    expect(names(game.players[0].waiting)).toEqual(["ユニット1", "ユニット2"]);
  });

  test("heart choice per stage member with energy under （優木せつ菜）", () => {
    const card = fixtureCard("PL!N-bp8-007");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const slot = putLive(game, 0, makeCard({ kind: "ライブ" }));
    for (const area of [0, 2]) {
      const member = putStage(game, 0, area, makeCard({ groupName: "虹ヶ咲" }));
      member.underEnergy = [play(makeCard({ kind: "エネルギー" }))];
    }
    runSteps(game, 0, slot.uid, card, ability.steps, [{ color: 1 }]);
    expect(game.players[0].heartBonus[1]).toBe(2);
  });

  test("draw per stage member with energy under （虹色Passions！)", () => {
    const card = fixtureCard("PL!N-bp8-025");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const slot = putLive(game, 0, card);
    for (const area of [0, 2]) {
      const member = putStage(game, 0, area, makeCard({ groupName: "虹ヶ咲" }));
      member.underEnergy = [play(makeCard({ kind: "エネルギー" }))];
    }
    game.players[0].deck = [1, 2, 3].map((i) => play(makeCard({ name: `山${i}` })));
    runSteps(game, 0, slot.uid, card, ability.steps);
    expect(game.players[0].hand).toHaveLength(2);
  });

  test("both players position-change their center （ウィーン・マルガレーテ）", () => {
    const card = fixtureCard("PL!SP-bp5-010");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const source = putStage(game, 0, 0, card);
    const ownCenter = putStage(game, 0, 1, makeCard({ name: "自センター" }));
    const oppCenter = putStage(game, 1, 1, makeCard({ name: "敵センター" }));
    void source;
    runSteps(game, 0, source.uid, card, ability.steps, [{ area: 2 }]);
    expect(game.players[0].stage[2]?.uid).toBe(ownCenter.uid);
    expect(game.players[1].stage[0]?.uid).toBe(oppCenter.uid);
  });

  test("swap with the occupant of the chosen area （若菜四季）", () => {
    const card = fixtureCard("PL!SP-bp2-008");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const source = putStage(game, 0, 0, card);
    const other = putStage(game, 0, 2, makeCard({ name: "相手エリア" }));
    game.players[0].energy = [{
      uid: 424242,
      card: makeCard({ kind: "エネルギー", name: "エネルギー" }),
      wait: false,
    }];
    runSteps(game, 0, source.uid, card, [...ability.costSteps, ...ability.steps], [
      { area: 2 },
    ]);
    expect(game.players[0].stage[2]?.uid).toBe(source.uid);
    expect(game.players[0].stage[0]?.uid).toBe(other.uid);
  });

  test("position-change a member to the center （黒澤ルビィ）", () => {
    const card = fixtureCard("PL!S-bp7-018");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const source = putStage(game, 0, 1, card);
    const sideMember = putStage(game, 0, 0, makeCard({ name: "サイド" }));
    runSteps(game, 0, source.uid, card, ability.steps, [pickNames("サイド")]);
    expect(game.players[0].stage[1]?.uid).toBe(sideMember.uid);
    expect(game.players[0].stage[0]?.uid).toBe(source.uid);
  });

  test("success <-> waiting swap （三船栞子 enter)", () => {
    const card = fixtureCard("PL!N-bp4-010");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const source = putStage(game, 0, 1, card);
    game.players[0].success = [
      play(makeCard({ name: "成功A", kind: "ライブ", groupName: "虹ヶ咲" })),
    ];
    game.players[0].waiting = [
      play(makeCard({ name: "控えB", kind: "ライブ", groupName: "虹ヶ咲" })),
    ];
    runSteps(game, 0, source.uid, card, ability.steps, [
      { yes: true },
      pickNames("成功A"),
      pickNames("控えB"),
    ]);
    expect(names(game.players[0].success)).toEqual(["控えB"]);
    expect(names(game.players[0].waiting)).toEqual(["成功A"]);
  });

  test("chosen live name in success zone grants a heart （三船栞子 live start)", () => {
    const card = fixtureCard("PL!N-bp4-010");
    const ability = abilityOf(card, 1);
    const game = makeGame();
    const source = putStage(game, 0, 1, card);
    putLive(game, 0, makeCard({ kind: "ライブ", name: "同じ曲", groupName: "虹ヶ咲" }));
    game.players[0].success = [
      play(makeCard({ name: "同じ曲", kind: "ライブ", groupName: "虹ヶ咲" })),
    ];
    runSteps(game, 0, source.uid, card, ability.steps, [pickNames("同じ曲")]);
    expect(source.heartBonus[4]).toBe(1);
  });

  test("recover up to opponent waited count, ordered to deck top （朝香果林）", () => {
    const card = fixtureCard("PL!N-bp4-004");
    const ability = abilityOf(card, 1);
    const game = makeGame();
    const source = putStage(game, 0, 1, card);
    putStage(game, 1, 0, makeCard(), { wait: true });
    putStage(game, 1, 2, makeCard(), { wait: true });
    game.players[0].waiting = ["W1", "W2", "W3"].map((name) =>
      play(makeCard({ name, groupName: "虹ヶ咲" })),
    );
    runSteps(game, 0, source.uid, card, ability.steps, [pickNames("W2", "W1")]);
    expect(names(game.players[0].deck)).toEqual(["W2", "W1"]);
    expect(game.players[0].waiting).toHaveLength(1);
  });

  test("waited members skip their next active phase （アイシイ cost)", () => {
    const card = fixtureCard("PL!HS-bp8-020");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const slot = putLive(game, 0, card);
    const a = putStage(game, 0, 0, makeCard({ name: "A" }));
    const b = putStage(game, 0, 2, makeCard({ name: "B" }));
    runSteps(game, 0, slot.uid, card, [...ability.costSteps, ...ability.steps], [
      pickNames("A", "B"),
    ]);
    expect(a.wait).toBe(true);
    expect(b.wait).toBe(true);
    expect(a.skipNextActive).toBe(true);
    expect(b.skipNextActive).toBe(true);
  });

  test("opponent draws when chosen; chosen cost-10 member gains （トモダチになれる場所）", () => {
    const card = fixtureCard("PL!HS-bp8-022");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const slot = putLive(game, 0, card);
    const target = putStage(
      game, 0, 1,
      makeCard({ name: "対象", cost: 12, unitName: "みらくらぱーく！" }),
    );
    game.players[1].deck = [play(makeCard({ name: "相手の山" }))];
    runSteps(game, 0, slot.uid, card, ability.steps, [
      { yes: true },
      pickNames("対象"),
    ]);
    expect(game.players[1].hand).toHaveLength(1);
    expect(target.heartBonus[1]).toBe(1);
  });

  test("self to deck bottom from waiting, then wait an opponent member （絢瀬絵里 auto leave)", () => {
    const card = fixtureCard("PL!-bp8-002");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const selfPlay = play(card);
    game.players[0].waiting = [selfPlay];
    const opp = putStage(
      game, 1, 0,
      makeCard({ name: "敵", hearts: [1, 1, 0, 0, 0, 0, 0] }),
    );
    runSteps(game, 0, selfPlay.uid, card, ability.steps, [
      { yes: true },
      pickNames("敵"),
    ]);
    expect(game.players[0].deck.at(-1)?.uid).toBe(selfPlay.uid);
    expect(opp.wait).toBe(true);
  });

  test("hand-size proportional blade gain （鬼塚夏美）", () => {
    const card = fixtureCard("PL!SP-bp2-009");
    const ability = abilityOf(card, 0);
    const game = makeGame();
    const source = putStage(game, 0, 1, card);
    game.players[0].hand = [1, 2, 3, 4, 5].map((i) => play(makeCard({ name: `H${i}` })));
    runSteps(game, 0, source.uid, card, ability.steps);
    expect(source.bladeBonus).toBe(2);
  });

  test("engine condition evaluator stays consistent for stage area hearts", () => {
    const game = makeGame();
    const member = putStage(
      game, 0, 0,
      makeCard({ groupName: "Liella!", hearts: [0, 0, 3, 0, 0, 0, 0] }),
    );
    expect(
      engine.evaluateCondition(game, 0, member.uid, member.card, {
        type: "stageAreaMemberHeart",
        area: 0,
        ref: "Liella!",
        color: 2,
        min: 3,
      } as never, {} as never),
    ).toBe(true);
  });
});
