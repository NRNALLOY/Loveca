// Representative rulings P-001..P-015, frozen as executable scenarios.
//
// Parser coverage for every ability is fixed by the classification
// snapshot; these tests fix the engine semantics behind the rulings:
// what set is referenced, when it is judged, what is fixed at resolution
// time, and what resets when a member leaves the stage. Synthetic cards
// and direct structured steps are used where the ruling is about the
// common part rather than one card's wording.

import { describe, expect, test } from "bun:test";
import type {
  AbilityCondition,
  CardFilter,
  CountFormula,
  EffectStep,
} from "../client/src/abilityParser";
import {
  abilityOf,
  driveResolution,
  engine,
  fixtureCard,
  makeCard,
  makeGame,
  names,
  pendingSummary,
  play,
  putEnergy,
  putLive,
  putStage,
  resolveActivated,
  resolveTriggered,
  runSteps,
  type Card,
  type Game,
  type ResolutionContext,
  type SelectionInput,
  type StageMember,
} from "./harness";

const CONST = "\u3010常時\u3011";
const LIVE_START = "\u3010ライブ開始時\u3011";

function source(
  game: Game,
  overrides: Partial<Card> = {},
  area = 1,
): { card: Card; member: StageMember } {
  const card = makeCard({ name: "発生源", ...overrides });
  return { card, member: putStage(game, 0, area, card) };
}

function condition(
  game: Game,
  member: StageMember,
  cond: AbilityCondition,
  context: Partial<ResolutionContext> = {},
): boolean {
  return engine.evaluateCondition(game, 0, member.uid, member.card, cond, context);
}

function count(
  game: Game,
  member: StageMember,
  formula: CountFormula,
  context: Partial<ResolutionContext> = {},
): number {
  return engine.resolveCount(game, 0, member.uid, formula, context, member.card);
}

function logText(game: Game): string {
  return game.log.join("\n");
}

function promptForStep(
  game: Game,
  member: StageMember,
  step: EffectStep,
) {
  game.activeResolution = {
    pendingId: 999999,
    side: 0,
    sourceUid: member.uid,
    sourceCard: member.card,
    abilityIndex: -1,
    trigger: "enter",
    stage: "steps",
    steps: [step],
    stepIndex: 0,
    context: {
      milled: [],
      discarded: [],
      discardedCheer: [],
      revealedHand: [],
      recovered: [],
      movedToDeckBottom: [],
      movedToDeckTop: [],
      lastActions: [],
      grantedSteps: [step],
      grantedLabel: "verification prompt",
    },
    markedUsed: true,
  };
  engine.advanceResolution(game);
  return engine.getCurrentPrompt(game);
}

function recoverOne(
  filter: CardFilter,
  card: Card,
  options: {
    match: boolean;
    stage?: boolean;
    context?: Partial<ResolutionContext>;
  },
): string[] {
  const game = makeGame();
  const { card: sourceCard, member } = source(game);
  if (options.stage === false) game.players[0].stage[1] = null;
  const candidate = play(card);
  game.players[0].waiting = [candidate];
  runSteps(
    game,
    0,
    member.uid,
    sourceCard,
    [{ type: "recover", count: 1, from: "waiting", to: "hand", filter }],
    options.match ? [{ uids: [candidate.uid] }] : [],
    options.context ?? {},
  );
  return names(game.players[0].hand);
}

describe("P-001 previous action set / all / zero targets", () => {
  test("all requires the specified number actually processed and every card matching", () => {
    const runMill = (deckNames: Array<{ name: string; kind?: string }>) => {
      const game = makeGame();
      const { card, member } = source(game);
      game.players[0].deck = deckNames.map((entry) =>
        play(makeCard({ name: entry.name, kind: entry.kind ?? "メンバー" })),
      );
      runSteps(game, 0, member.uid, card, [
        { type: "mill", count: 3 },
        {
          type: "conditional",
          condition: {
            type: "lastSet",
            source: "lastCards",
            mode: "all",
            filter: { kind: "メンバー" },
          },
          steps: [{ type: "draw", count: 1 }],
        },
      ]);
      return names(game.players[0].hand);
    };

    expect(
      runMill([{ name: "M1" }, { name: "M2" }, { name: "M3" }, { name: "引く" }]),
    ).toEqual(["引く"]);
    expect(
      runMill([
        { name: "M1" },
        { name: "L1", kind: "ライブ" },
        { name: "M2" },
        { name: "引く" },
      ]),
    ).toEqual([]);
    // A mill that runs the deck dry refreshes and continues, so three
    // cards really are processed here.
    expect(runMill([{ name: "M1" }, { name: "M2" }])).toHaveLength(1);
    // The recorded-set judgement itself still rejects a short set:
    // requested three, actually processed two.
    const short = makeGame();
    const shortSource = source(short);
    const processed = [play(makeCard({ name: "M1" })), play(makeCard({ name: "M2" }))];
    expect(
      condition(short, shortSource.member, {
        type: "lastSet",
        source: "lastCards",
        mode: "all",
        filter: { kind: "メンバー" },
      }, {
        lastActions: [{
          kind: "mill",
          side: 0,
          sourceUid: shortSource.member.uid,
          cards: processed,
          from: "deck",
          to: "waiting",
          requested: 3,
          done: true,
        }],
      }),
    ).toBe(false);
    // Zero processed never satisfies all.
    const game = makeGame();
    const { card, member } = source(game);
    game.players[0].deck = [play(makeCard({ name: "引く" }))];
    runSteps(game, 0, member.uid, card, [
      { type: "mill", count: 0 },
      {
        type: "conditional",
        condition: {
          type: "lastSet",
          source: "lastCards",
          mode: "all",
          filter: { kind: "メンバー" },
        },
        steps: [{ type: "draw", count: 1 }],
      },
    ]);
    expect(game.players[0].hand).toEqual([]);
  });

  test("cost cards are in the to-waiting set; zero optional action does not satisfy そうした場合", () => {
    const game = makeGame();
    const { card, member } = source(game);
    const cost = play(makeCard({ name: "コスト", groupName: "Aqours" }));
    game.players[0].hand = [cost];
    game.players[0].deck = [play(makeCard({ name: "引く" }))];
    runSteps(
      game,
      0,
      member.uid,
      card,
      [
        { type: "discard", count: 1, isCost: true },
        {
          type: "conditional",
          condition: {
            type: "lastSet",
            source: "toWaiting",
            mode: "all",
            filter: { ref: "Aqours" },
          },
          steps: [{ type: "draw", count: 1 }],
        },
      ],
      [{ uids: [cost.uid] }],
    );
    expect(names(game.players[0].hand)).toEqual(["引く"]);

    const zero = makeGame();
    const zeroSource = source(zero);
    zero.players[0].hand = [play(makeCard({ name: "残る" }))];
    zero.players[0].deck = [play(makeCard({ name: "引く" }))];
    const zeroContext = runSteps(zero, 0, zeroSource.member.uid, zeroSource.card, [
      { type: "discard", count: 1, upTo: true },
      {
        type: "conditional",
        condition: { type: "previousActionDone" },
        steps: [{ type: "draw", count: 1 }],
      },
    ], [{ uids: [] }]);
    expect(zeroContext.previousActionDone).toBe(false);
    expect(names(zero.players[0].hand)).toEqual(["残る"]);
  });

  test("the referenced set is the latest action of this ability, not an earlier one", () => {
    const game = makeGame();
    const { card, member } = source(game);
    const live = play(makeCard({ name: "捨てるライブ", kind: "ライブ" }));
    game.players[0].hand = [live];
    game.players[0].deck = [
      play(makeCard({ name: "ミルメンバー" })),
      play(makeCard({ name: "引く" })),
    ];
    const context = runSteps(
      game,
      0,
      member.uid,
      card,
      [
        { type: "mill", count: 1 },
        { type: "discard", count: 1 },
        {
          type: "conditional",
          condition: {
            type: "lastSet",
            source: "lastCards",
            mode: "all",
            filter: { kind: "メンバー" },
          },
          steps: [{ type: "draw", count: 1 }],
        },
      ],
      [{ uids: [live.uid] }],
    );
    expect(game.players[0].hand).toEqual([]);
    expect(
      condition(game, member, {
        type: "lastSet",
        source: "toWaiting",
        mode: "count",
        filter: { kind: "メンバー" },
        min: 1,
      }, context),
    ).toBe(false);
  });
});

describe("P-002 cheer resolution area", () => {
  test("conditions read cards still in the resolution area; a cheer trigger reads only its batch", () => {
    const game = makeGame();
    const { member } = source(game);
    const a = play(makeCard({ name: "A" }));
    const b = play(makeCard({ name: "B" }));
    const c = play(makeCard({ name: "C" }));
    const cond: AbilityCondition = {
      type: "cheerCards",
      side: "self",
      filter: { ref: "Aqours", kind: "メンバー" },
      min: 2,
    };
    game.players[0].cheer = [a, b];
    expect(condition(game, member, cond)).toBe(true);
    // B moved out by an effect: no longer in the set.
    game.players[0].cheer = [a];
    expect(condition(game, member, cond)).toBe(false);
    // Additional cheer left in the area counts.
    game.players[0].cheer = [a, c];
    expect(condition(game, member, cond)).toBe(true);
    // But a 自分がエールしたとき judgement sees only that one batch.
    expect(condition(game, member, cond, { cheerCards: [a] })).toBe(false);
    expect(condition(game, member, { ...cond, min: 1 }, { cheerCards: [a] })).toBe(true);
  });

  test("an unmet cheer condition does not trigger or consume the once-per-turn", () => {
    const game = makeGame();
    const card = fixtureCard("PL!-bp5-004");
    const member = putStage(game, 0, 1, card);
    const batch = (namesList: string[]) =>
      namesList.map((name) => play(makeCard({ name, bladeHeart: "-" })));

    const first = batch(["非1", "非2"]);
    game.players[0].cheer = first;
    engine.fireAutoEvent(game, { type: "cheer", side: 0, cards: first });
    expect(pendingSummary(game)).toEqual([]);
    expect(engine.abilityUsedCount(game, 0, member.uid, 1)).toBe(0);

    // Resolution area now holds three, but this batch alone is one.
    const second = batch(["非3"]);
    game.players[0].cheer = [...first, ...second];
    engine.fireAutoEvent(game, { type: "cheer", side: 0, cards: second });
    expect(pendingSummary(game)).toEqual([]);
    expect(engine.abilityUsedCount(game, 0, member.uid, 1)).toBe(0);

    const third = batch(["非4", "非5", "非6"]);
    game.players[0].cheer = [...game.players[0].cheer, ...third];
    engine.fireAutoEvent(game, { type: "cheer", side: 0, cards: third });
    expect(pendingSummary(game).map((pending) => pending.abilityIndex)).toEqual([1]);
  });

  test("all-single-ref needs a non-empty set and ALL is not a held color", () => {
    const game = makeGame();
    const { member } = source(game);
    const cond: AbilityCondition = {
      type: "cheerAllSingleRef",
      kind: "メンバー",
      refs: ["Aqours"],
    };
    game.players[0].cheer = [];
    expect(condition(game, member, cond)).toBe(false);
    game.players[0].cheer = [play(makeCard({ name: "A" })), play(makeCard({ name: "B" }))];
    expect(condition(game, member, cond)).toBe(true);
    game.players[0].cheer.push(
      play(makeCard({
        name: "複数",
        text: `${CONST}すべての領域にあるこのカードは『Liella!』として扱う。`,
      })),
    );
    expect(condition(game, member, cond)).toBe(false);

    game.players[0].cheer = [
      play(makeCard({ name: "ALL", hearts: [0, 0, 0, 0, 0, 0, 0, 1] })),
    ];
    expect(
      condition(game, member, { type: "cheerMemberHeartColors", colors: [1] }),
    ).toBe(false);
    game.players[0].cheer = [
      play(makeCard({ name: "桃", hearts: [0, 1, 0, 0, 0, 0, 0] })),
    ];
    expect(
      condition(game, member, { type: "cheerMemberHeartColors", colors: [1] }),
    ).toBe(true);
  });
});

describe("P-003 stage composition / only", () => {
  test("only is false with zero members and reads the stage at resolution time", () => {
    const game = makeGame();
    const { member } = source(game, { groupName: "Liella!" });
    const onlyAqours: AbilityCondition = { type: "stageOnlyRefs", refs: ["Aqours"] };
    expect(condition(game, member, onlyAqours)).toBe(false);

    const empty = makeGame();
    const emptySource = source(empty);
    empty.players[0].stage[1] = null;
    expect(condition(empty, emptySource.member, onlyAqours)).toBe(false);

    const waited = putStage(game, 0, 2, makeCard({ name: "Aqours" }), { wait: true });
    // State is not specified, so the waited member still counts.
    expect(
      condition(game, member, { type: "stageRefCount", ref: "Aqours", min: 1 }),
    ).toBe(true);
    game.players[0].stage[1] = null;
    expect(condition(game, waited, onlyAqours)).toBe(true);
    // A multi-group member is not "only Aqours", but can be referenced as Liella!.
    waited.card = makeCard({
      name: "複数",
      text: `${CONST}すべての領域にあるこのカードは『Liella!』として扱う。`,
    });
    expect(condition(game, waited, onlyAqours)).toBe(false);
    expect(
      condition(game, waited, { type: "stageRefCount", ref: "Liella!", min: 1 }),
    ).toBe(true);
  });

  test("distinct values are an assignment: one card is never two people", () => {
    const game = makeGame();
    const { member } = source(game, { name: "A＆B" });
    putStage(game, 0, 0, makeCard({ name: "C" }));
    const third = putStage(game, 0, 2, makeCard({ name: "C" }));
    expect(
      condition(game, member, { type: "stageDistinctValues", by: "name", min: 3 }),
    ).toBe(false);
    expect(
      condition(game, member, { type: "stageDistinctValues", by: "name", min: 2 }),
    ).toBe(true);
    expect(
      condition(game, member, { type: "stageAllDistinctValues", by: "name" }),
    ).toBe(false);
    third.card = makeCard({ name: "D" });
    expect(
      condition(game, member, { type: "stageAllDistinctValues", by: "name" }),
    ).toBe(true);

    const groups = makeGame();
    const groupSource = source(groups, {
      name: "複数",
      text: `${CONST}すべての領域にあるこのカードは『Liella!』として扱う。`,
    });
    putStage(groups, 0, 0, makeCard({ name: "L", groupName: "Liella!" }));
    putStage(groups, 0, 2, makeCard({ name: "A", groupName: "Aqours" }));
    expect(
      condition(groups, groupSource.member, {
        type: "stageDistinctValues",
        by: "group",
        min: 3,
      }),
    ).toBe(false);
    expect(
      condition(groups, groupSource.member, {
        type: "stageDistinctValues",
        by: "group",
        min: 2,
      }),
    ).toBe(true);
  });

  test("all-state is false at zero and follows current states", () => {
    const game = makeGame();
    const { member } = source(game);
    const other = putStage(game, 0, 2, makeCard({ name: "他" }), { wait: true });
    expect(condition(game, member, { type: "stageAllState", state: "active" })).toBe(false);
    expect(condition(game, member, { type: "stageAllState", state: "waited" })).toBe(false);
    member.wait = true;
    expect(condition(game, member, { type: "stageAllState", state: "waited" })).toBe(true);
    game.players[0].stage = [null, null, null];
    expect(condition(game, other, { type: "stageAllState", state: "waited" })).toBe(false);
  });
});

describe("P-004 current values / ALL", () => {
  test("heart, blade, and cost read current values; original blade stays printed", () => {
    const game = makeGame();
    const { member } = source(game, {
      cost: 4,
      blade: 1,
      hearts: [0, 1, 0, 0, 0, 0, 0],
    });
    member.heartBonus = [0, 0, 0, 0, 0, 2, 0, 0];
    member.bladeBonus = 2;
    member.costBonus = -1;
    const owned = engine.memberHeartsBladeOf(game, 0, member, 1);
    expect(owned.hearts[1]).toBe(1);
    expect(owned.hearts[5]).toBe(2);
    expect(owned.blade).toBe(3);
    expect(owned.originalBlade).toBe(1);
    expect(engine.memberCostOf(game, 0, member, 1)).toBe(3);
    expect(condition(game, member, { type: "stageBladeMember", min: 3 })).toBe(true);
    expect(
      condition(game, member, { type: "stageHeartTotal", color: 5, min: 2 }),
    ).toBe(true);
  });

  test("ALL counts as one heart in a total but never as a color", () => {
    const game = makeGame();
    const { member } = source(game, { hearts: [0, 0, 0, 0, 0, 0, 0] });
    member.heartBonus = [0, 0, 0, 0, 0, 0, 0, 1];
    putStage(game, 1, 1, makeCard({ name: "相手", hearts: [0, 1, 0, 0, 0, 0, 0] }));
    expect(
      condition(game, member, { type: "stageHeartTotalCompare", relation: "equal" }),
    ).toBe(true);
    expect(
      condition(game, member, { type: "stageHeartColorsAll", colors: [1] }),
    ).toBe(false);
    member.heartBonus[1] = 1;
    expect(
      condition(game, member, { type: "stageHeartColorsAll", colors: [1] }),
    ).toBe(true);
  });

  test("a waited member still has blade; above-original reads the current total", () => {
    const game = makeGame();
    const { member } = source(game, { blade: 1, hearts: [0, 1, 0, 0, 0, 0, 0] });
    const waited = putStage(
      game,
      0,
      2,
      makeCard({ name: "ウェイト", blade: 2, hearts: [0, 1, 0, 0, 0, 0, 0] }),
      { wait: true, bladeBonus: 1 },
    );
    expect(condition(game, member, { type: "stageBladeMember", min: 3 })).toBe(true);
    // Cheer count still excludes the waited member.
    expect(engine.bladeTotalOf(game, 0)).toBe(1);
    expect(
      condition(game, member, { type: "stageHeartAboveOriginal", min: 1 }),
    ).toBe(false);
    waited.heartBonus = [0, 1, 0, 0, 0, 0, 0, 0];
    expect(
      condition(game, member, { type: "stageHeartAboveOriginal", min: 1 }),
    ).toBe(true);
  });
});

describe("P-005 turn history", () => {
  test("debut is not movement and a same-area move records nothing", () => {
    const game = makeGame();
    const entered = engine.enterMemberToStage(
      game,
      0,
      play(makeCard({ name: "登場" })),
      1,
      false,
      { from: "hand" },
    );
    expect(game.turnHistory).toEqual([]);
    engine.recordAreaMoved(game, 0, entered, 1, 1, {
      side: 0,
      card: makeCard({ name: "効果", groupName: "Aqours" }),
    });
    expect(game.turnHistory).toEqual([]);
    expect(entered.movedTurn).toBeUndefined();

    engine.recordAreaMoved(game, 0, entered, 1, 2, {
      side: 0,
      card: makeCard({ name: "効果", groupName: "Aqours" }),
    });
    expect(game.turnHistory).toHaveLength(1);
    expect(
      condition(game, entered, {
        type: "turnHistory",
        event: "selfMovedByRef",
        ref: "Aqours",
      }),
    ).toBe(true);
    expect(
      condition(game, entered, {
        type: "turnHistory",
        event: "selfMovedByRef",
        ref: "Liella!",
      }),
    ).toBe(false);
    const other = putStage(game, 0, 0, makeCard({ name: "他" }));
    expect(
      condition(game, other, { type: "turnHistory", event: "otherStageMoved" }),
    ).toBe(true);
  });

  test("live-set placement counts distinct confirmed cards, not tentative take-backs", () => {
    const game = makeGame();
    game.phase = "liveSet";
    game.actor = 0;
    const { member } = source(game);
    const a = play(makeCard({ name: "A", kind: "ライブ" }));
    const b = play(makeCard({ name: "B", kind: "ライブ" }));
    game.players[0].hand = [a, b];
    game.players[0].deck = [
      play(makeCard({ name: "D1" })),
      play(makeCard({ name: "D2" })),
    ];
    engine.setLiveCard(game, 0, a.uid);
    engine.unsetLiveCard(game, 0, a.uid);
    engine.setLiveCard(game, 0, a.uid);
    engine.setLiveCard(game, 0, b.uid);
    expect(game.turnHistory).toEqual([]);
    engine.finishLiveSet(game, 0);
    expect(
      condition(game, member, {
        type: "turnHistory",
        event: "liveZonePlacedCount",
        max: 2,
      }),
    ).toBe(true);
    expect(
      condition(game, member, {
        type: "turnHistory",
        event: "liveZonePlacedCount",
        max: 1,
      }),
    ).toBe(false);
  });

  test("specified-source actions need that source; already-active activation records nothing", () => {
    const game = makeGame();
    const { card, member } = source(game, { groupName: "Aqours" });
    const waited = putStage(game, 0, 2, makeCard({ name: "対象" }), { wait: true });
    runSteps(game, 0, member.uid, card, [
      { type: "activateMembers", side: "self", count: 1 },
    ], [{ uids: [waited.uid] }]);
    expect(waited.wait).toBe(false);
    expect(
      condition(game, member, {
        type: "turnHistory",
        event: "activatedByRef",
        ref: "Aqours",
        target: "member",
      }),
    ).toBe(true);
    expect(
      condition(game, member, {
        type: "turnHistory",
        event: "activatedByRef",
        ref: "Liella!",
        target: "member",
      }),
    ).toBe(false);

    const again = makeGame();
    const againSource = source(again);
    const active = putStage(again, 0, 2, makeCard({ name: "既アクティブ" }));
    runSteps(again, 0, againSource.member.uid, againSource.card, [
      { type: "activateMembers", side: "self", count: 1 },
    ], [{ uids: [active.uid] }]);
    expect(again.turnHistory).toEqual([]);

    const manual = makeGame();
    const manualSource = source(manual);
    engine.recordTurnEvent(manual, {
      type: "activatedMember",
      side: 0,
      uid: manualSource.member.uid,
      card: manualSource.card,
    });
    expect(
      condition(manual, manualSource.member, {
        type: "turnHistory",
        event: "activatedByRef",
        ref: "Aqours",
        target: "member",
      }),
    ).toBe(false);
  });

  test("refresh, non-blade live-zone exit, and energy return record the actual event", () => {
    const game = makeGame();
    const { card, member } = source(game);
    game.players[0].waiting = [play(makeCard({ name: "控え室" }))];
    expect(engine.refreshDeck(game, 0, "テストのため")).toBe(true);
    expect(
      condition(game, member, { type: "turnHistory", event: "deckRefreshed" }),
    ).toBe(true);

    const nonBlade = play(makeCard({ name: "非ブレード", bladeHeart: "-" }));
    engine.recordLiveZoneToWaiting(game, 0, [nonBlade]);
    expect(
      condition(game, member, {
        type: "turnHistory",
        event: "liveZoneNoBladeMemberToWaiting",
      }),
    ).toBe(true);

    putEnergy(game, 0, 1, true);
    game.players[0].energyDeck = [];
    runSteps(game, 0, member.uid, card, [{ type: "energyReturn", count: 1 }]);
    expect(
      condition(game, member, { type: "turnHistory", event: "energyToEnergyDeck" }),
    ).toBe(true);

    // Energy returning from under a member is not that event.
    const under = makeGame();
    const underSource = source(under);
    underSource.member.underEnergy = [
      play(makeCard({ name: "エネルギー", kind: "エネルギー" })),
    ];
    runSteps(under, 0, underSource.member.uid, underSource.card, [
      { type: "memberToWaiting", count: 1 },
    ], [{ uids: [underSource.member.uid] }]);
    expect(under.players[0].energyDeck).toHaveLength(1);
    expect(
      condition(under, underSource.member, {
        type: "turnHistory",
        event: "energyToEnergyDeck",
      }),
    ).toBe(false);
  });
});

describe("P-006 success-live zone", () => {
  test("either-player count is one zone alone; equal includes 0 vs 0", () => {
    const game = makeGame();
    const { member } = source(game);
    expect(
      condition(game, member, { type: "successCompare", relation: "equal" }),
    ).toBe(true);
    game.players[0].success.push(play(makeCard({ name: "自1", kind: "ライブ" })));
    game.players[1].success.push(play(makeCard({ name: "相1", kind: "ライブ" })));
    expect(condition(game, member, { type: "successCountEither", min: 2 })).toBe(false);
    expect(
      condition(game, member, { type: "successCompare", relation: "equal" }),
    ).toBe(true);
    game.players[0].success.push(play(makeCard({ name: "自2", kind: "ライブ" })));
    expect(condition(game, member, { type: "successCountEither", min: 2 })).toBe(true);
    expect(
      condition(game, member, { type: "successCompare", relation: "equal" }),
    ).toBe(false);
  });

  test("score values need separate cards and read constant changes", () => {
    const game = makeGame();
    const { member } = source(game);
    const constantLive = play(makeCard({
      name: "常時スコア",
      kind: "ライブ",
      liveScore: 2,
      text: `${CONST}このカードが自分の成功ライブカード置き場にあり、かつ自分のステージに『Aqours』のメンバーがいるかぎり、自分の成功ライブカード置き場にあるこのカードのスコアを+1する。`,
    }));
    game.players[0].success.push(constantLive);
    expect(engine.successCardScoreOf(game, 0, constantLive)).toBe(3);
    const both: AbilityCondition = {
      type: "successScoreValues",
      values: [3, 2],
      mode: "both",
    };
    expect(condition(game, member, both)).toBe(false);
    expect(condition(game, member, { ...both, mode: "any" })).toBe(true);
    game.players[0].success.push(
      play(makeCard({ name: "スコア2", kind: "ライブ", liveScore: 2 })),
    );
    expect(condition(game, member, both)).toBe(true);
  });

  test("required hearts read changed values and include this card, not member slots", () => {
    const game = makeGame();
    const { member } = source(game);
    putLive(
      game,
      0,
      makeCard({ name: "自身ライブ", kind: "ライブ", hearts: [0, 1, 0, 0, 0, 0, 0] }),
      { requiredDelta: [0, 1, 0, 0, 0, 0, 0] },
    );
    putLive(
      game,
      0,
      makeCard({ name: "他ライブ", kind: "ライブ", hearts: [0, 2, 0, 0, 0, 0, 0] }),
    );
    putLive(game, 0, makeCard({ name: "メンバー枠", hearts: [0, 9, 0, 0, 0, 0, 0] }));
    // The slot delta is mirrored into the player aggregate when granted.
    game.players[0].requiredHeartDelta = [0, 1, 0, 0, 0, 0, 0];
    expect(engine.requiredHeartsOf(game, 0)[1]).toBe(4);
    expect(
      condition(game, member, { type: "liveRequiredHeartTotal", color: 1, min: 4 }),
    ).toBe(true);
    expect(
      condition(game, member, { type: "liveRequiredHeartTotal", color: 1, min: 5 }),
    ).toBe(false);
    expect(
      condition(game, member, {
        type: "successOrLiveRequiredHeart",
        ref: "Aqours",
        color: 1,
        exact: 2,
      }),
    ).toBe(true);
  });
});

describe("P-007 proportional grants fixed at resolution / refresh", () => {
  test("a proportional grant is fixed when resolved and distinct names assign one per card", () => {
    const game = makeGame();
    const { card, member } = source(game, { name: "A＆B" });
    putStage(game, 0, 0, makeCard({ name: "C" }));
    putStage(game, 0, 2, makeCard({ name: "C" }));
    runSteps(game, 0, member.uid, card, [
      {
        type: "gainBlade",
        count: 1,
        target: "self",
        countFormula: {
          kind: "perStageMembers",
          spec: { side: "self", ref: "Aqours", distinctNames: true },
        },
      },
    ]);
    // A＆B counts as one designated name, plus C: two, not three.
    expect(member.bladeBonus).toBe(2);
    game.players[0].stage[0] = null;
    game.players[0].stage[2] = null;
    expect(member.bladeBonus).toBe(2);
  });

  test("draw refreshes mid-draw and a following discard uses the actual drawn count", () => {
    const game = makeGame();
    const { card, member } = source(game);
    game.players[0].deck = [play(makeCard({ name: "D1" }))];
    game.players[0].waiting = [
      play(makeCard({ name: "W1" })),
      play(makeCard({ name: "W2" })),
      play(makeCard({ name: "W3" })),
    ];
    const context = runSteps(game, 0, member.uid, card, [
      { type: "draw", count: 3 },
      { type: "discard", count: 3, countFormula: { kind: "drawnCount" } },
    ], [
      (_game, prompt) =>
        prompt.kind === "selectCards"
          ? { uids: prompt.candidates.map((candidate) => candidate.uid) }
          : {},
    ]);
    expect(context.drawnCards).toHaveLength(3);
    expect(game.players[0].hand).toEqual([]);
    expect(game.players[0].waiting).toHaveLength(3);
    expect(logText(game)).toContain("リフレッシュ");

    const short = makeGame();
    const shortSource = source(short);
    short.players[0].deck = [play(makeCard({ name: "D1" }))];
    short.players[0].waiting = [play(makeCard({ name: "W1" }))];
    const shortContext = runSteps(short, 0, shortSource.member.uid, shortSource.card, [
      { type: "draw", count: 3 },
      { type: "discard", count: 3, countFormula: { kind: "drawnCount" } },
    ], [
      (_game, prompt) =>
        prompt.kind === "selectCards"
          ? { uids: prompt.candidates.map((candidate) => candidate.uid) }
          : {},
    ]);
    expect(shortContext.drawnCards).toHaveLength(2);
    expect(short.players[0].hand).toEqual([]);
    expect(short.players[0].waiting).toHaveLength(2);
  });

  test("energy activation activates only what exists; required hearts never go below zero", () => {
    const game = makeGame();
    const { card, member } = source(game);
    putStage(game, 0, 0, makeCard({ name: "他1" }));
    putStage(game, 0, 2, makeCard({ name: "他2" }));
    const energy = putEnergy(game, 0, 2, true);
    const firstEnergy = energy[0];
    if (!firstEnergy) throw new Error("energy setup failed");
    firstEnergy.wait = false;
    const context = runSteps(game, 0, member.uid, card, [
      {
        type: "energyActivate",
        count: { kind: "perStageMembers", spec: { side: "self", ref: "Aqours" } },
      },
    ]);
    expect(game.players[0].energy.map((slot) => slot.wait)).toEqual([false, false]);
    expect(context.lastActions[0]).toMatchObject({
      kind: "activatedEnergy",
      requested: 3,
      done: true,
    });

    putLive(
      game,
      0,
      makeCard({ name: "ライブ", kind: "ライブ", hearts: [0, 2, 0, 0, 0, 0, 0] }),
    );
    runSteps(game, 0, member.uid, card, [
      { type: "requiredHeartDelta", hearts: [0, -5, 0, 0, 0, 0, 0], side: "self" },
    ]);
    expect(engine.requiredHeartsOf(game, 0)[1]).toBe(0);
  });
});

describe("P-008 already-state targets / no-target costs", () => {
  test("already active/waited members are selectable but do not count as changed", () => {
    const game = makeGame();
    const { card, member } = source(game);
    const active = putStage(game, 0, 2, makeCard({ name: "既アクティブ" }));
    const activateContext = runSteps(game, 0, member.uid, card, [
      { type: "activateMembers", side: "self", count: 1 },
    ], [{ uids: [active.uid] }]);
    expect(activateContext.lastActions[0]).toMatchObject({
      kind: "activated",
      members: [],
      done: false,
    });
    expect(
      condition(game, member, {
        type: "lastMembers",
        action: "activated",
        min: 1,
      }, activateContext),
    ).toBe(false);

    const waitedGame = makeGame();
    const waitedSource = source(waitedGame);
    const waited = putStage(waitedGame, 0, 2, makeCard({ name: "既ウェイト" }), {
      wait: true,
    });
    const waitContext = runSteps(waitedGame, 0, waitedSource.member.uid, waitedSource.card, [
      { type: "waitMembers", side: "self", count: 1 },
    ], [{ uids: [waited.uid] }]);
    expect(waitContext.lastActions[0]).toMatchObject({
      kind: "waited",
      members: [],
      done: false,
    });

    const changed = makeGame();
    const changedSource = source(changed);
    const target = putStage(changed, 0, 2, makeCard({ name: "対象" }), { wait: true });
    const changedContext = runSteps(changed, 0, changedSource.member.uid, changedSource.card, [
      { type: "activateMembers", side: "self", count: 1 },
    ], [{ uids: [target.uid] }]);
    expect(
      condition(changed, changedSource.member, {
        type: "lastMembers",
        action: "activated",
        min: 1,
      }, changedContext),
    ).toBe(true);
  });

  test("an activated ability can be paid with no recover target", () => {
    const game = makeGame();
    const card = fixtureCard("PL!N-sd1-009");
    const member = putStage(game, 0, 1, card);
    putEnergy(game, 0, 2);
    const cost = play(makeCard({ name: "コスト" }));
    game.players[0].hand = [cost];
    expect(
      engine.activatedAbilityState(game, 0, member.uid, card, "stage", abilityOf(card)),
    ).toEqual({ legal: true });
    resolveActivated(game, 0, member.uid, card, "stage", [{ uids: [cost.uid] }]);
    expect(game.players[0].energy.every((slot) => slot.wait)).toBe(true);
    expect(names(game.players[0].waiting)).toEqual(["コスト"]);
    expect(game.players[0].hand).toEqual([]);
    expect(logText(game)).toContain("指定された枚数を処理できないため、行わなかった");
  });

  test("activate choice offers only feasible branches; grants disappear on leaving", () => {
    const card = fixtureCard("PL!N-bp4-008");

    const memberOnly = makeGame();
    const memberOnlyMember = putStage(memberOnly, 0, 1, card, { wait: true });
    const memberCost = play(makeCard({ name: "コスト" }));
    memberOnly.players[0].hand = [memberCost];
    const memberPrompts = resolveActivated(
      memberOnly,
      0,
      memberOnlyMember.uid,
      card,
      "stage",
      [
        { uids: [memberCost.uid] },
        (_game, prompt) =>
          prompt.kind === "selectMembers" ? { uids: [memberOnlyMember.uid] } : {},
      ],
    );
    // No waited energy, so the energy branch is not offered as a choice.
    expect(memberPrompts.map((prompt) => prompt.kind)).toEqual([
      "selectCards",
      "selectMembers",
    ]);
    expect(memberOnlyMember.wait).toBe(false);

    const both = makeGame();
    const bothMember = putStage(both, 0, 1, card, { wait: true });
    putEnergy(both, 0, 1, true);
    const bothCost = play(makeCard({ name: "コスト" }));
    both.players[0].hand = [bothCost];
    const bothPrompts = resolveActivated(both, 0, bothMember.uid, card, "stage", [
      { uids: [bothCost.uid] },
      { optionIndex: 0 },
    ]);
    expect(bothPrompts.map((prompt) => prompt.kind)).toEqual([
      "selectCards",
      "choice",
    ]);
    expect(both.players[0].energy[0]?.wait).toBe(false);
    expect(bothMember.wait).toBe(true);

    const grant = makeGame();
    const grantSource = source(grant);
    runSteps(grant, 0, grantSource.member.uid, grantSource.card, [
      { type: "gainBlade", count: 2, target: "self" },
    ]);
    expect(grantSource.member.bladeBonus).toBe(2);
    runSteps(grant, 0, grantSource.member.uid, grantSource.card, [
      { type: "memberToWaiting", count: 1 },
    ], [{ uids: [grantSource.member.uid] }]);
    expect(grantSource.member.bladeBonus).toBe(0);
  });
});

describe("P-009 specified counts / order", () => {
  test("an exact placement short of targets places nothing; up-to may place zero", () => {
    const game = makeGame();
    const { card, member } = source(game);
    game.players[0].waiting = [
      play(makeCard({ name: "A", kind: "ライブ" })),
      play(makeCard({ name: "B", kind: "ライブ" })),
    ];
    const context = runSteps(game, 0, member.uid, card, [
      {
        type: "recover",
        count: 3,
        from: "waiting",
        to: "deckBottom",
        filter: { kind: "ライブ" },
      },
    ]);
    expect(names(game.players[0].waiting)).toEqual(["A", "B"]);
    expect(game.players[0].deck).toEqual([]);
    expect(context.lastActions[0]).toMatchObject({ kind: "recover", done: false });

    const zero = makeGame();
    const zeroSource = source(zero);
    zero.players[0].waiting = [play(makeCard({ name: "A", kind: "ライブ" }))];
    const zeroContext = runSteps(zero, 0, zeroSource.member.uid, zeroSource.card, [
      {
        type: "recover",
        count: 2,
        upTo: true,
        from: "waiting",
        to: "deckBottom",
        filter: { kind: "ライブ" },
      },
    ], [{ uids: [] }]);
    expect(names(zero.players[0].waiting)).toEqual(["A"]);
    expect(zeroContext.previousActionDone).toBe(false);
  });

  test("selection order is bottom-first for deck bottom and top-first for deck top", () => {
    for (const to of ["deckBottom", "deckTop"] as const) {
      const game = makeGame();
      const { card, member } = source(game);
      const a = play(makeCard({ name: "A" }));
      const b = play(makeCard({ name: "B" }));
      const c = play(makeCard({ name: "C" }));
      game.players[0].waiting = [a, b, c];
      game.players[0].deck = [play(makeCard({ name: "X" }))];
      runSteps(game, 0, member.uid, card, [
        { type: "recover", count: 3, from: "waiting", to, ordered: true },
      ], [{ uids: [a.uid, b.uid, c.uid] }]);
      expect(names(game.players[0].deck)).toEqual(
        to === "deckBottom" ? ["X", "C", "B", "A"] : ["A", "B", "C", "X"],
      );
    }
  });

  test("deck-position placement refreshes to make room, or goes as low as possible", () => {
    const game = makeGame();
    const { card, member } = source(game);
    const placed = play(makeCard({ name: "R" }));
    game.players[0].waiting = [
      placed,
      play(makeCard({ name: "W1" })),
      play(makeCard({ name: "W2" })),
    ];
    game.players[0].deck = [
      play(makeCard({ name: "D1" })),
      play(makeCard({ name: "D2" })),
    ];
    runSteps(game, 0, member.uid, card, [
      { type: "recover", count: 1, from: "waiting", to: "deckTop", deckPosition: 4 },
    ], [{ uids: [placed.uid] }]);
    expect(names(game.players[0].deck)[3]).toBe("R");
    expect(game.players[0].waiting).toEqual([]);
    expect(logText(game)).toContain("リフレッシュ");

    const short = makeGame();
    const shortSource = source(short);
    const shortPlaced = play(makeCard({ name: "R" }));
    short.players[0].waiting = [shortPlaced];
    short.players[0].deck = [play(makeCard({ name: "D1" }))];
    runSteps(short, 0, shortSource.member.uid, shortSource.card, [
      { type: "recover", count: 1, from: "waiting", to: "deckTop", deckPosition: 4 },
    ], [{ uids: [shortPlaced.uid] }]);
    expect(names(short.players[0].deck)).toEqual(["D1", "R"]);
  });

  test("one card cannot fill two categories; blade-heart includes score/draw/ALL/colorless", () => {
    const game = makeGame();
    const { card, member } = source(game);
    const both = play(makeCard({ name: "両方", kind: "ライブ" }));
    game.players[0].waiting = [both];
    runSteps(game, 0, member.uid, card, [
      {
        type: "recover",
        count: 2,
        from: "waiting",
        to: "hand",
        filterGroups: [
          { filter: { kind: "ライブ" }, count: 1 },
          { filter: { ref: "Aqours" }, count: 1 },
        ],
      },
    ]);
    expect(game.players[0].hand).toEqual([]);
    expect(names(game.players[0].waiting)).toEqual(["両方"]);

    const other = play(makeCard({ name: "他ライブ", kind: "ライブ", groupName: "Liella!" }));
    game.players[0].waiting.push(other);
    runSteps(game, 0, member.uid, card, [
      {
        type: "recover",
        count: 2,
        from: "waiting",
        to: "hand",
        filterGroups: [
          { filter: { kind: "ライブ" }, count: 1 },
          { filter: { ref: "Aqours" }, count: 1 },
        ],
      },
    ], [{ uids: [both.uid, other.uid] }]);
    expect(names(game.players[0].hand)).toEqual(["両方", "他ライブ"]);

    const hasBlade: CardFilter = { bladeHeart: "has" };
    expect(recoverOne(hasBlade, makeCard({ name: "スコア", kind: "ライブ", costText: "スコア" }), { match: true })).toEqual(["スコア"]);
    expect(recoverOne(hasBlade, makeCard({ name: "ドロー", kind: "ライブ", costText: "ドロー" }), { match: true })).toEqual(["ドロー"]);
    expect(recoverOne(hasBlade, makeCard({ name: "ALL", bladeHeart: "ALL1" }), { match: true })).toEqual(["ALL"]);
    expect(recoverOne(hasBlade, makeCard({ name: "無色", bladeHeart: "無2" }), { match: true })).toEqual(["無色"]);
    expect(recoverOne(hasBlade, makeCard({ name: "非ブレード", bladeHeart: "-" }), { match: false })).toEqual([]);
    expect(recoverOne({ bladeHeart: "none" }, makeCard({ name: "非ブレード", bladeHeart: "-" }), { match: true })).toEqual(["非ブレード"]);
  });
});

describe("P-010 fixed grants / tactical judgement", () => {
  test("conditional grants stay after the condition breaks and do not spread to later members", () => {
    const game = makeGame();
    const { card, member } = source(game);
    const other = putStage(game, 0, 2, makeCard({ name: "既存" }));
    runSteps(game, 0, member.uid, card, [
      {
        type: "conditional",
        condition: { type: "stageRefCount", ref: "Aqours", min: 2 },
        steps: [{ type: "grantScore", amount: 1, target: "self" }],
      },
      { type: "gainBlade", count: 2, target: "allRef", ref: "Aqours" },
    ]);
    expect(member.grantedScore).toBe(1);
    expect(member.bladeBonus).toBe(2);
    expect(other.bladeBonus).toBe(2);
    game.players[0].stage[2] = null;
    const later = engine.enterMemberToStage(
      game,
      0,
      play(makeCard({ name: "後発" })),
      2,
      false,
      { from: "hand" },
    );
    expect(member.grantedScore).toBe(1);
    expect(later.bladeBonus).toBe(0);
  });

  test("entered count includes every debut and self, but arriving fourth does not trigger", () => {
    const card = fixtureCard("PL!N-bp3-005");
    for (const [before, expected] of [[2, 1], [3, 0]] as const) {
      const game = makeGame();
      game.players[0].enteredCountThisTurn = before;
      engine.enterMemberToStage(game, 0, play(card), 1, false, { from: "hand" });
      expect(pendingSummary(game)).toHaveLength(expected);
    }

    const game = makeGame();
    putStage(game, 0, 1, card);
    game.players[0].enteredCountThisTurn = 1;
    engine.enterMemberToStage(game, 0, play(makeCard({ name: "2回目" })), 0, false, {
      from: "waiting",
    });
    engine.enterMemberToStage(game, 0, play(makeCard({ name: "3回目" })), 2, false, {
      from: "deck",
    });
    expect(game.players[0].enteredCountThisTurn).toBe(3);
    expect(pendingSummary(game).map((pending) => pending.abilityIndex)).toEqual([0]);
  });

  test("hand reveal may be zero; blade-heart kinds count only the seven kinds", () => {
    const game = makeGame();
    const { card, member } = source(game);
    game.players[0].hand = [play(makeCard({ name: "手札", cost: 0 }))];
    const context = runSteps(game, 0, member.uid, card, [
      { type: "revealHandVariable", filter: { kind: "メンバー" } },
    ], [{ uids: [] }]);
    expect(context.revealedHand).toEqual([]);
    expect(context.lastActions[0]).toMatchObject({ kind: "reveal", done: false });

    const labels = ["桃1", "赤1", "黄1", "緑1", "青1", "紫1", "ALL1", "橙1", "無1"];
    game.players[0].cheer = labels.map((bladeHeart) =>
      play(makeCard({ name: bladeHeart, bladeHeart })),
    );
    game.players[0].cheer.push(
      play(makeCard({ name: "スコア", kind: "ライブ", costText: "スコア" })),
      play(makeCard({ name: "ドロー", kind: "ライブ", costText: "ドロー" })),
    );
    const kinds: AbilityCondition = {
      type: "cheerBladeHeartKinds",
      min: 7,
      colors: [1, 2, 3, 4, 5, 6],
      includeAll: true,
    };
    expect(condition(game, member, kinds)).toBe(true);
    expect(condition(game, member, { ...kinds, min: 8 })).toBe(false);
  });

  test("cost references follow the zone; opponent discard-or-score is a tactical comparison", () => {
    const game = makeGame();
    source(game);
    const handCard = play(makeCard({
      name: "手札コスト",
      cost: 5,
      text: `${CONST}手札にあるこのメンバーカードのコストは、このカード以外の自分の手札1枚につき、1少なくなる。`,
    }));
    game.players[0].hand = [
      handCard,
      play(makeCard({ name: "他1" })),
      play(makeCard({ name: "他2" })),
    ];
    expect(engine.cardCostAtReference(game, 0, handCard, "hand")).toBe(3);
    expect(engine.cardCostAtReference(game, 0, handCard, "waiting")).toBe(5);
    expect(engine.cardCostAtReference(game, 0, handCard, "deck")).toBe(5);

    const low = makeGame();
    source(low);
    low.players[1].hand = [
      play(makeCard({
        name: "弱いライブ",
        kind: "ライブ",
        liveScore: 0,
        hearts: [9, 0, 0, 0, 0, 0, 0],
      })),
    ];
    const discardDecision = engine.decideOppDiscardOrGrantScore(low, 0, 1);
    expect(discardDecision.discard).toBe(true);
    expect(discardDecision.reason).toContain("価値");
    expect(discardDecision.reason).toContain("影響");
    expect(discardDecision.reason).toContain("捨てる");

    const high = makeGame();
    source(high);
    high.players[1].hand = [
      play(makeCard({ name: "強いライブ", kind: "ライブ", liveScore: 5 })),
    ];
    const keepDecision = engine.decideOppDiscardOrGrantScore(high, 0, 1);
    expect(keepDecision.discard).toBe(false);
    expect(keepDecision.reason).toContain("捨てない");
  });
});

describe("P-011 resolution-time fixing", () => {
  test("paired gains fix recipients at resolution and allow partial grants", () => {
    const game = makeGame();
    const { card, member } = source(game);
    runSteps(game, 0, member.uid, card, [
      {
        type: "gainHeart",
        hearts: [0, 1, 0, 0, 0, 0, 0],
        target: "ownMember",
        filter: { ref: "Liella!" },
      },
      {
        type: "gainBlade",
        count: 1,
        target: "ownMember",
        filter: { ref: "Aqours" },
        selectNew: true,
        excludePreviousGain: true,
      },
    ], [{ uids: [member.uid] }]);
    // First recipient did not exist; the second grant still happens.
    expect(member.heartBonus[1]).toBe(0);
    expect(member.bladeBonus).toBe(1);

    const later = engine.enterMemberToStage(
      game,
      0,
      play(makeCard({ name: "後発" })),
      2,
      false,
      { from: "hand" },
    );
    expect(later.bladeBonus).toBe(0);
  });

  test("cost can be paid with no recipient; same-group gain may choose self via one matching group", () => {
    const game = makeGame();
    const card = makeCard({
      name: "複数グループ",
      groupName: "Aqours",
      text: `${CONST}すべての領域にあるこのカードは『Liella!』として扱う。`,
    });
    const member = putStage(game, 0, 1, card);
    const discarded = play(makeCard({ name: "捨て", groupName: "Liella!" }));
    game.players[0].hand = [discarded];
    runSteps(game, 0, member.uid, card, [
      { type: "discard", count: 1, isCost: true },
      { type: "gainBlade", count: 1, target: "sameGroupAsDiscarded" },
    ], [{ uids: [discarded.uid] }, { uids: [member.uid] }]);
    expect(member.bladeBonus).toBe(1);

    const noTarget = makeGame();
    const noTargetSource = source(noTarget, { groupName: "虹ヶ咲" });
    putStage(noTarget, 0, 2, makeCard({ name: "他", groupName: "Aqours" }));
    const noTargetDiscard = play(makeCard({ name: "捨て", groupName: "Liella!" }));
    noTarget.players[0].hand = [noTargetDiscard];
    runSteps(noTarget, 0, noTargetSource.member.uid, noTargetSource.card, [
      { type: "discard", count: 1, isCost: true },
      { type: "gainBlade", count: 1, target: "sameGroupAsDiscarded" },
    ], [{ uids: [noTargetDiscard.uid] }]);
    expect(names(noTarget.players[0].waiting)).toEqual(["捨て"]);
    expect(noTargetSource.member.bladeBonus).toBe(0);
    expect(logText(noTarget)).toContain("付与対象がいないため効果なし");
  });

  test("choose-one-or-more cannot repeat an option; an empty energy option is still choosable", () => {
    const duplicate = makeGame();
    const duplicateSource = source(duplicate);
    duplicate.players[0].deck = [play(makeCard({ name: "D" }))];
    expect(() =>
      runSteps(duplicate, 0, duplicateSource.member.uid, duplicateSource.card, [
        {
          type: "choice",
          multi: { condition: { type: "stageCount", side: "self", min: 1 } },
          options: [
            { label: "draw", steps: [{ type: "draw", count: 1 }], supported: true },
            {
              label: "energy",
              steps: [{ type: "energyPlace", count: 1, wait: false }],
              supported: true,
            },
          ],
        },
      ], [{ optionIndices: [0, 0] }]),
    ).toThrow("同じ選択肢は2回選べません");

    const game = makeGame();
    const { card, member } = source(game);
    game.players[0].deck = [play(makeCard({ name: "D" }))];
    game.players[0].energyDeck = [];
    runSteps(game, 0, member.uid, card, [
      {
        type: "choice",
        multi: { condition: { type: "stageCount", side: "self", min: 1 } },
        options: [
          {
            label: "energy",
            steps: [{ type: "energyPlace", count: 1, wait: false }],
            supported: true,
          },
          { label: "draw", steps: [{ type: "draw", count: 1 }], supported: true },
        ],
      },
    ], [{ optionIndices: [0, 1] }]);
    expect(game.players[0].energy).toEqual([]);
    expect(names(game.players[0].hand)).toEqual(["D"]);
  });

  test("cheer blade-heart grant reads printed cost and pre-grant state, then stacks", () => {
    const game = makeGame();
    const { card, member } = source(game);
    const existing = play(makeCard({ name: "既存エール", cost: 5, bladeHeart: "-" }));
    game.players[0].cheer = [existing];
    runSteps(game, 0, member.uid, card, [
      { type: "grantCheerBladeHeart", colorName: "桃", count: 1, costMax: 5 },
      { type: "grantCheerBladeHeart", colorName: "桃", count: 1, costMax: 5 },
    ]);
    const low = makeCard({ name: "低コスト", cost: 5, bladeHeart: "-" });
    const high = makeCard({ name: "高コスト", cost: 6, bladeHeart: "-" });
    const hasBlade = makeCard({ name: "既ブレード", cost: 4, bladeHeart: "青1" });
    expect(engine.cheerBladeHeartOf(game.players[0], low, 900001).hearts[1]).toBe(2);
    expect(engine.cheerBladeHeartOf(game.players[0], high, 900002).hearts[1]).toBe(0);
    expect(engine.cheerBladeHeartOf(game.players[0], hasBlade, 900003).hearts[5]).toBe(1);
    expect(engine.cheerBladeHeartOf(game.players[0], hasBlade, 900003).hearts[1]).toBe(0);
    // Cards already revealed before the grant are excluded.
    expect(
      engine.cheerBladeHeartOf(game.players[0], existing.card, existing.uid).hearts[1],
    ).toBe(0);
  });
});

describe("P-012 baton source / entry method / leave reset", () => {
  test("baton values snapshot at baton time, survive move/wait, and reset on leaving", () => {
    const game = makeGame();
    const old = putStage(
      game,
      0,
      1,
      makeCard({ name: "元", groupName: "Liella!", cost: 9 }),
      { costBonus: -2 },
    );
    const entered = engine.enterMemberToStage(
      game,
      0,
      play(makeCard({ name: "新", groupName: "Liella!", cost: 11 })),
      1,
      true,
      { from: "hand" },
    );
    expect(entered.entry?.sources[0]?.cost).toBe(7);
    expect(
      condition(game, entered, {
        type: "batonFrom",
        ref: "Liella!",
        costLessThanSelf: true,
        noAbility: true,
      }),
    ).toBe(true);
    expect(condition(game, entered, { type: "batonFrom", costMax: 7 })).toBe(true);
    expect(condition(game, entered, { type: "batonFrom", costMin: 8 })).toBe(false);

    game.players[0].stage[1] = null;
    game.players[0].stage[2] = entered;
    entered.wait = true;
    engine.recordAreaMoved(game, 0, entered, 1, 2);
    entered.bladeBonus = 3;
    entered.grantedScore = 2;
    expect(condition(game, entered, { type: "batonFrom", ref: "Liella!" })).toBe(true);

    runSteps(game, 0, entered.uid, entered.card, [
      { type: "memberToWaiting", count: 1 },
    ], [{ uids: [entered.uid] }]);
    expect(entered.entry).toBeUndefined();
    expect(entered.bladeBonus).toBe(0);
    expect(entered.grantedScore).toBe(0);
    expect(old.costBonus).toBe(0);

    const reentered = engine.enterMemberToStage(
      game,
      0,
      { uid: entered.uid, card: entered.card },
      1,
      false,
      { from: "waiting" },
    );
    expect(condition(game, reentered, { type: "batonFrom" })).toBe(false);
    expect(condition(game, reentered, { type: "enteredFromNotHand" })).toBe(true);
  });

  test("hand以外 debut includes waiting/deck/under/cheer, not effect debut from hand", () => {
    for (const [from, expected] of [
      ["hand", false],
      ["waiting", true],
      ["deck", true],
      ["under", true],
      ["cheer", true],
    ] as const) {
      const game = makeGame();
      const entered = engine.enterMemberToStage(
        game,
        0,
        play(makeCard({ name: from })),
        1,
        false,
        { from },
      );
      expect(condition(game, entered, { type: "enteredFromNotHand" })).toBe(expected);
    }
  });

  test("baton-source recovery chooses only the card that baton put into waiting", () => {
    const game = makeGame();
    const old = putStage(game, 0, 1, makeCard({ name: "元", groupName: "Liella!" }));
    const other = play(makeCard({ name: "他Liella", groupName: "Liella!" }));
    game.players[0].waiting = [other];
    const entered = engine.enterMemberToStage(
      game,
      0,
      play(makeCard({ name: "新", groupName: "Liella!" })),
      1,
      true,
      { from: "hand" },
    );
    game.pendingAbilities = [];
    runSteps(game, 0, entered.uid, entered.card, [
      {
        type: "recoverBatonSource",
        filter: { ref: "Liella!", kind: "メンバー" },
        count: 1,
        to: "hand",
      },
    ], [{ uids: [old.uid] }]);
    expect(names(game.players[0].hand)).toEqual(["元"]);
    expect(names(game.players[0].waiting)).toEqual(["他Liella"]);
  });

  test("both-player hand processing starts with the user; at-or-below size discards/shuffles nothing", () => {
    const game = makeGame();
    const { card, member } = source(game);
    const own = ["自A", "自B", "自C", "自D"].map((name) => play(makeCard({ name })));
    const opp = ["相A", "相B", "相C", "相D"].map((name) => play(makeCard({ name })));
    game.players[0].hand = own;
    game.players[1].hand = opp;
    runSteps(game, 0, member.uid, card, [
      { type: "discardToHandSize", size: 3, side: "self" },
      { type: "discardToHandSize", size: 3, side: "opp" },
    ], [{ uids: [own[0]?.uid ?? -1] }]);
    expect(names(game.players[0].waiting)).toEqual(["自A"]);
    expect(game.players[1].waiting).toHaveLength(1);
    expect(logText(game).indexOf("自A")).toBeLessThan(
      logText(game).indexOf("相手（後攻）は手札が3枚になるまで"),
    );

    const small = makeGame();
    const smallSource = source(small);
    small.players[0].hand = [play(makeCard({ name: "A" })), play(makeCard({ name: "B" }))];
    small.players[0].deck = [play(makeCard({ name: "引く" }))];
    runSteps(small, 0, smallSource.member.uid, smallSource.card, [
      { type: "discardToHandSize", size: 3, side: "self" },
      { type: "draw", count: 1 },
    ]);
    expect(names(small.players[0].hand)).toEqual(["A", "B", "引く"]);
    expect(small.players[0].waiting).toEqual([]);

    const keep = makeGame();
    const keepSource = source(keep);
    keep.players[0].hand = [play(makeCard({ name: "A" })), play(makeCard({ name: "B" }))];
    keep.players[0].deck = [play(makeCard({ name: "X" }))];
    runSteps(keep, 0, keepSource.member.uid, keepSource.card, [
      { type: "keepHandShuffleBottom", keep: 3, side: "self" },
    ]);
    expect(names(keep.players[0].hand)).toEqual(["A", "B"]);
    expect(names(keep.players[0].deck)).toEqual(["X"]);
  });
});

describe("P-013 live-zone cards only", () => {
  test("counts, groups, score, and required hearts exclude member and face-down slots", () => {
    const game = makeGame();
    const { member } = source(game);
    putLive(game, 0, makeCard({
      name: "ライブ1",
      kind: "ライブ",
      liveScore: 2,
      hearts: [0, 0, 2, 0, 0, 0, 0],
    }));
    putLive(game, 0, makeCard({
      name: "メンバー枠",
      liveScore: 9,
      hearts: [0, 0, 9, 0, 0, 0, 0],
    }));
    putLive(
      game,
      0,
      makeCard({
        name: "裏向き",
        kind: "ライブ",
        liveScore: 9,
        hearts: [0, 0, 9, 0, 0, 0, 0],
      }),
      { faceUp: false },
    );
    expect(condition(game, member, { type: "liveZoneCount", min: 1 })).toBe(true);
    expect(condition(game, member, { type: "liveZoneCount", min: 2 })).toBe(false);
    expect(condition(game, member, { type: "liveZoneCount", min: 3, zoneCards: true })).toBe(true);
    expect(condition(game, member, { type: "liveZoneRef", ref: "Aqours", min: 1 })).toBe(true);
    expect(condition(game, member, { type: "liveScoreTotal", min: 2 })).toBe(true);
    expect(condition(game, member, { type: "liveScoreTotal", min: 3 })).toBe(false);
    expect(
      condition(game, member, { type: "liveRequiredHeartTotal", color: 2, min: 2 }),
    ).toBe(true);
    expect(
      condition(game, member, { type: "liveRequiredHeartTotal", color: 2, min: 3 }),
    ).toBe(false);
  });

  test("score/required read current values, original compares printed, ability possession reads text", () => {
    const game = makeGame();
    const { member } = source(game);
    putLive(
      game,
      0,
      makeCard({
        name: "現在値",
        kind: "ライブ",
        liveScore: 3,
        hearts: [0, 0, 0, 0, 0, 3, 0],
      }),
      { grantedScore: -1, requiredDelta: [0, 0, 0, 0, 0, 1, 0] },
    );
    game.players[0].requiredHeartDelta = [0, 0, 0, 0, 0, 1, 0];
    expect(condition(game, member, { type: "liveZoneScoreExists", max: 2 })).toBe(true);
    expect(condition(game, member, { type: "liveZoneScoreAboveOriginal" })).toBe(false);
    expect(
      condition(game, member, { type: "liveRequiredHeartTotal", color: 5, min: 4 }),
    ).toBe(true);

    const above = makeGame();
    const aboveSource = source(above);
    putLive(
      above,
      0,
      makeCard({ name: "上振れ", kind: "ライブ", liveScore: 2 }),
      { grantedScore: 1 },
    );
    expect(
      condition(above, aboveSource.member, { type: "liveZoneScoreAboveOriginal" }),
    ).toBe(true);

    const noLiveStart: CardFilter = { kind: "ライブ", noTriggerAbility: "liveStart" };
    expect(
      recoverOne(noLiveStart, makeCard({ name: "なし", kind: "ライブ" }), { match: true }),
    ).toEqual(["なし"]);
    expect(
      recoverOne(
        noLiveStart,
        makeCard({
          name: "あり",
          kind: "ライブ",
          text: `${LIVE_START}カードを1枚引く。`,
        }),
        { match: false },
      ),
    ).toEqual([]);
  });

  test("leaving the live zone detaches score/required; returned card can be discarded and delta fixes to remaining live", () => {
    const game = makeGame();
    const { card, member } = source(game);
    const leaving = putLive(
      game,
      0,
      makeCard({
        name: "外す",
        kind: "ライブ",
        liveScore: 5,
        hearts: [3, 0, 0, 0, 0, 0, 0],
      }),
      { grantedScore: 2, requiredDelta: [2, 0, 0, 0, 0, 0, 0] },
    );
    putLive(
      game,
      0,
      makeCard({
        name: "残る",
        kind: "ライブ",
        liveScore: 2,
        hearts: [1, 0, 0, 0, 0, 0, 0],
      }),
    );
    game.players[0].requiredHeartDelta = [2, 0, 0, 0, 0, 0, 0];
    game.players[0].deck = [play(makeCard({ name: "X" }))];
    runSteps(game, 0, member.uid, card, [
      { type: "liveZoneToDeckTop", count: 1 },
    ], [{ uids: [leaving.uid] }]);
    expect(names(game.players[0].deck)).toEqual(["外す", "X"]);
    expect(engine.liveScoreOf(game, 0)).toBe(2);
    expect(engine.requiredHeartsOf(game, 0)[0]).toBe(1);
    expect(game.players[0].requiredHeartDelta).toEqual([0, 0, 0, 0, 0, 0, 0]);

    const returned = makeGame();
    const returnedCard = makeCard({
      name: "戻るライブ",
      kind: "ライブ",
      liveScore: 2,
      hearts: [1, 0, 0, 0, 0, 0, 0],
    });
    const returnedSlot = putLive(returned, 0, returnedCard);
    const remaining = putLive(
      returned,
      0,
      makeCard({
        name: "残るライブ",
        kind: "ライブ",
        liveScore: 3,
        hearts: [2, 0, 0, 0, 0, 0, 0],
      }),
    );
    runSteps(
      returned,
      0,
      returnedSlot.uid,
      returnedCard,
      [
        { type: "selfLiveToHand" },
        { type: "discard", count: 1 },
        { type: "liveCardScoreRequiredDelta", score: 1, hearts: [2, 0, 0, 0, 0, 0, 0] },
      ],
      [{ uids: [returnedSlot.uid] }],
      {},
      "liveSuccess",
    );
    expect(names(returned.players[0].waiting)).toEqual(["戻るライブ"]);
    expect(remaining.grantedScore).toBe(1);
    expect(engine.liveScoreOf(returned, 0)).toBe(4);
    expect(engine.requiredHeartsOf(returned, 0)[0]).toBe(4);

    const returnedSource = source(returned);
    returned.players[0].deck = [play(makeCard({ name: "X" }))];
    runSteps(returned, 0, returnedSource.member.uid, returnedSource.card, [
      { type: "liveZoneToDeckTop", count: 1 },
    ]);
    expect(engine.liveScoreOf(returned, 0)).toBe(0);
    expect(engine.requiredHeartsOf(returned, 0)[0]).toBe(0);
  });

  test("an unmet choice branch can still be paid for; blade grant fixes stage members", () => {
    const game = makeGame();
    const { card, member } = source(game);
    putEnergy(game, 0, 1);
    putLive(game, 0, makeCard({ name: "ライブ1枚", kind: "ライブ" }));
    const recoverTarget = play(makeCard({ name: "回収候補", kind: "ライブ" }));
    game.players[0].waiting = [recoverTarget];
    runSteps(game, 0, member.uid, card, [
      { type: "payEnergy", count: 1, isCost: true },
      {
        type: "choice",
        options: [
          { label: "draw", steps: [{ type: "draw", count: 1 }], supported: true },
          {
            label: "recover if two lives",
            steps: [
              {
                type: "conditional",
                condition: { type: "liveZoneCount", min: 2 },
                steps: [
                  {
                    type: "recover",
                    count: 1,
                    from: "waiting",
                    to: "hand",
                    filter: { kind: "ライブ" },
                  },
                ],
              },
            ],
            supported: true,
          },
        ],
      },
    ], [{ optionIndex: 1 }]);
    expect(game.players[0].energy[0]?.wait).toBe(true);
    expect(names(game.players[0].waiting)).toEqual(["回収候補"]);
    expect(game.players[0].hand).toEqual([]);

    const grant = makeGame();
    const grantSource = source(grant);
    const existing = putStage(grant, 0, 2, makeCard({ name: "既存" }));
    runSteps(grant, 0, grantSource.member.uid, grantSource.card, [
      { type: "gainBlade", count: 1, target: "allRef", ref: "Aqours" },
    ]);
    const later = engine.enterMemberToStage(
      grant,
      0,
      play(makeCard({ name: "後発" })),
      0,
      false,
      { from: "hand" },
    );
    expect(existing.bladeBonus).toBe(1);
    expect(later.bladeBonus).toBe(0);
  });
});

describe("P-014 possessed / required / blade hearts", () => {
  test("different-group recovery needs a group, a stage member, and every group different", () => {
    const filter: CardFilter = { differentGroupFromStage: true };
    expect(
      recoverOne(filter, makeCard({ name: "Liella", groupName: "Liella!" }), { match: true }),
    ).toEqual(["Liella"]);
    expect(
      recoverOne(filter, makeCard({ name: "Aqours", groupName: "Aqours" }), { match: false }),
    ).toEqual([]);
    expect(
      recoverOne(filter, makeCard({ name: "無グループ", groupName: "" }), { match: false }),
    ).toEqual([]);
    expect(
      recoverOne(
        filter,
        makeCard({
          name: "複数",
          groupName: "Liella!",
          text: `${CONST}すべての領域にあるこのカードは『Aqours』として扱う。`,
        }),
        { match: false },
      ),
    ).toEqual([]);
    expect(
      recoverOne(filter, makeCard({ name: "Liella", groupName: "Liella!" }), {
        match: false,
        stage: false,
      }),
    ).toEqual([]);
  });

  test("possessed, required, and blade hearts are never conflated", () => {
    const possessed: CardFilter = { kind: "メンバー", heartColor: 3 };
    expect(
      recoverOne(possessed, makeCard({ name: "黄所持", hearts: [0, 0, 0, 1, 0, 0, 0] }), { match: true }),
    ).toEqual(["黄所持"]);
    expect(
      recoverOne(possessed, makeCard({ name: "黄ブレード", bladeHeart: "黄1" }), { match: false }),
    ).toEqual([]);
    expect(
      recoverOne(possessed, makeCard({ name: "ALLブレード", bladeHeart: "ALL1" }), { match: false }),
    ).toEqual([]);
    expect(
      recoverOne(
        possessed,
        makeCard({ name: "ALL所持", hearts: [0, 0, 0, 0, 0, 0, 0, 1] }),
        { match: false },
      ),
    ).toEqual([]);

    const required: CardFilter = { kind: "ライブ", requiredHeartColor: 3 };
    expect(
      recoverOne(
        required,
        makeCard({ name: "黄必要", kind: "ライブ", hearts: [0, 0, 0, 1, 0, 0, 0] }),
        { match: true },
      ),
    ).toEqual(["黄必要"]);
    expect(
      recoverOne(
        required,
        makeCard({ name: "黄ブレードライブ", kind: "ライブ", bladeHeart: "黄1" }),
        { match: false },
      ),
    ).toEqual([]);

    expect(
      recoverOne(
        { kind: "メンバー", bladeHeartColor: "黄" },
        makeCard({ name: "黄ブレード", bladeHeart: "黄1" }),
        { match: true },
      ),
    ).toEqual(["黄ブレード"]);
  });

  test("all revealed names must be included; same-number recovery is capped and exact", () => {
    const revealed = play(makeCard({ name: "A＆B" }));
    const filter: CardFilter = { kind: "ライブ", nameIncludesRevealedNames: true };
    expect(
      recoverOne(filter, makeCard({ name: "AとBの歌", kind: "ライブ" }), {
        match: true,
        context: { revealedHand: [revealed] },
      }),
    ).toEqual(["AとBの歌"]);
    expect(
      recoverOne(filter, makeCard({ name: "Aの歌", kind: "ライブ" }), {
        match: false,
        context: { revealedHand: [revealed] },
      }),
    ).toEqual([]);

    const game = makeGame();
    const { card, member } = source(game);
    const hand = [play(makeCard({ name: "H1" })), play(makeCard({ name: "H2" }))];
    game.players[0].hand = hand;
    const live = play(makeCard({ name: "回収ライブ", kind: "ライブ" }));
    game.players[0].waiting = [live];
    runSteps(game, 0, member.uid, card, [
      {
        type: "discard",
        count: 2,
        upTo: true,
        capByWaitingFilter: { kind: "ライブ", ref: "Aqours" },
      },
      {
        type: "recover",
        count: 2,
        from: "waiting",
        to: "hand",
        filter: { kind: "ライブ", ref: "Aqours" },
        countSameAsDiscarded: true,
      },
    ], [{ uids: [hand[0]?.uid ?? -1] }, { uids: [live.uid] }]);
    expect(names(game.players[0].hand)).toEqual(["H2", "回収ライブ"]);
    expect(names(game.players[0].waiting)).toEqual(["H1"]);

    const zero = makeGame();
    const zeroSource = source(zero);
    zero.players[0].hand = [play(makeCard({ name: "H1" }))];
    zero.players[0].waiting = [play(makeCard({ name: "回収ライブ", kind: "ライブ" }))];
    runSteps(zero, 0, zeroSource.member.uid, zeroSource.card, [
      {
        type: "discard",
        count: 2,
        upTo: true,
        capByWaitingFilter: { kind: "ライブ", ref: "Aqours" },
      },
      {
        type: "recover",
        count: 2,
        from: "waiting",
        to: "hand",
        filter: { kind: "ライブ", ref: "Aqours" },
        countSameAsDiscarded: true,
      },
    ], [{ uids: [] }]);
    expect(names(zero.players[0].hand)).toEqual(["H1"]);
    expect(names(zero.players[0].waiting)).toEqual(["回収ライブ"]);
  });

  test("cost is payable with no target; under-energy may come from either state and returns on leaving", () => {
    const game = makeGame();
    const { card, member } = source(game);
    const cost = play(makeCard({ name: "コスト" }));
    game.players[0].hand = [cost];
    runSteps(game, 0, member.uid, card, [
      { type: "discard", count: 1, isCost: true },
      {
        type: "recover",
        count: 1,
        from: "waiting",
        to: "hand",
        filter: { kind: "ライブ", ref: "Liella!" },
      },
    ], [{ uids: [cost.uid] }]);
    expect(names(game.players[0].waiting)).toEqual(["コスト"]);
    expect(game.players[0].hand).toEqual([]);

    const under = makeGame();
    const underSource = source(under);
    const energy = putEnergy(under, 0, 2, true);
    const secondEnergy = energy[1];
    if (!secondEnergy) throw new Error("energy setup failed");
    secondEnergy.wait = false;
    under.players[0].energyDeck = [
      play(makeCard({ name: "ED", kind: "エネルギー" })),
    ];
    runSteps(under, 0, underSource.member.uid, underSource.card, [
      { type: "energyUnderSelf", count: 2, from: "energyArea" },
    ]);
    expect(underSource.member.underEnergy).toHaveLength(2);
    expect(under.players[0].energy).toEqual([]);
    runSteps(under, 0, underSource.member.uid, underSource.card, [
      { type: "memberToWaiting", count: 1 },
    ], [{ uids: [underSource.member.uid] }]);
    expect(under.players[0].energyDeck).toHaveLength(3);
    expect(names(under.players[0].waiting)).toEqual(["発生源"]);
  });
});

describe("P-015 already-waited excluded / proportional", () => {
  test("wait cost candidates exclude already-waited members and proportional count is actual changes", () => {
    const game = makeGame();
    const { card, member } = source(game);
    const active = putStage(game, 0, 0, makeCard({ name: "可" }));
    const waited = putStage(game, 0, 2, makeCard({ name: "既ウェイト" }), { wait: true });
    const prompt = promptForStep(game, member, {
      type: "waitMembers",
      side: "self",
      count: 1,
      isCost: true,
    });
    expect(prompt?.kind).toBe("selectMembers");
    if (prompt?.kind === "selectMembers") {
      expect(prompt.candidates.map((candidate) => candidate.uid)).toContain(active.uid);
      expect(prompt.candidates.map((candidate) => candidate.uid)).not.toContain(waited.uid);
    }
    game.activeResolution = null;
    game.players[0].deck = [
      play(makeCard({ name: "D1" })),
      play(makeCard({ name: "D2" })),
    ];
    const context = runSteps(game, 0, member.uid, card, [
      { type: "waitMembers", side: "self", count: 2, upTo: true, isCost: true },
      { type: "draw", count: { kind: "perLastWaited" } },
    ], [{ uids: [active.uid, waited.uid] }]);
    expect(active.wait).toBe(true);
    expect(waited.wait).toBe(true);
    expect(names(game.players[0].hand)).toEqual(["D1"]);
    expect(context.lastActions[0]).toMatchObject({ kind: "waited", done: true });
  });

  test("placed cards count duplicates and multi-name as one; heart colors are distinct possessed colors", () => {
    const game = makeGame();
    const { card, member } = source(game);
    const same1 = play(makeCard({ name: "同名" }));
    const same2 = play(makeCard({ name: "同名" }));
    const multi = play(makeCard({ name: "A＆B" }));
    game.players[0].waiting = [same1, same2, multi];
    runSteps(game, 0, member.uid, card, [
      { type: "recover", count: 3, from: "waiting", to: "deckBottom", ordered: true },
      {
        type: "gainBlade",
        count: 1,
        target: "self",
        countFormula: { kind: "perMovedBottom" },
      },
    ], [{ uids: [same1.uid, same2.uid, multi.uid] }]);
    expect(member.bladeBonus).toBe(3);

    const colors = makeGame();
    const colorSource = source(colors, {
      hearts: [0, 1, 1, 0, 0, 0, 0, 1],
      bladeHeart: "黄1",
    });
    putStage(colors, 0, 2, makeCard({
      name: "黄所持",
      hearts: [0, 0, 0, 1, 0, 0, 0],
    }));
    putLive(colors, 0, makeCard({
      name: "緑必要",
      kind: "ライブ",
      hearts: [0, 0, 0, 0, 1, 0, 0],
    }));
    expect(
      count(colors, colorSource.member, { kind: "stageRefHeartColors", ref: "Aqours" }),
    ).toBe(3);
  });

  test("recipient is chosen after cost; zero placement activates zero energy", () => {
    const game = makeGame();
    const { card, member } = source(game, { groupName: "虹ヶ咲" });
    const cost = play(makeCard({ name: "コスト" }));
    game.players[0].hand = [cost];
    runSteps(game, 0, member.uid, card, [
      { type: "discard", count: 1, isCost: true },
      {
        type: "gainBlade",
        count: 1,
        target: "ownMember",
        filter: { ref: "Liella!" },
        countFormula: { kind: "discardedCount" },
      },
    ], [{ uids: [cost.uid] }]);
    expect(names(game.players[0].waiting)).toEqual(["コスト"]);
    expect(member.bladeBonus).toBe(0);

    const zero = makeGame();
    const zeroSource = source(zero);
    putEnergy(zero, 0, 1, true);
    zero.players[0].waiting = [play(makeCard({ name: "置ける" }))];
    const zeroContext = runSteps(zero, 0, zeroSource.member.uid, zeroSource.card, [
      { type: "recover", count: 2, upTo: true, from: "waiting", to: "deckBottom" },
      { type: "energyActivate", count: { kind: "perMovedBottom" } },
    ], [{ uids: [] }]);
    expect(zero.players[0].energy[0]?.wait).toBe(true);
    expect(zeroContext.lastActions.at(-1)).toMatchObject({
      kind: "activatedEnergy",
      requested: 0,
      done: false,
    });
  });

  test("mill proportional counts only matching cards; baton proportional effects stack", () => {
    const game = makeGame();
    const { card, member } = source(game);
    game.players[0].deck = [
      play(makeCard({ name: "Liellaメンバー", groupName: "Liella!" })),
      play(makeCard({ name: "Aqoursメンバー", groupName: "Aqours" })),
      play(makeCard({ name: "Liellaライブ", kind: "ライブ", groupName: "Liella!" })),
    ];
    runSteps(game, 0, member.uid, card, [
      { type: "mill", count: 3 },
      {
        type: "gainBlade",
        count: 1,
        target: "self",
        countFormula: {
          kind: "perLastToWaiting",
          filter: { kind: "メンバー", ref: "Liella!" },
        },
      },
    ]);
    expect(member.bladeBonus).toBe(1);

    const baton = makeGame();
    const old1 = putStage(
      baton,
      0,
      0,
      makeCard({ name: "元1", groupName: "Liella!", bladeHeart: "-" }),
    );
    const old2 = putStage(
      baton,
      0,
      2,
      makeCard({ name: "元2", groupName: "Liella!", bladeHeart: "桃1" }),
    );
    baton.players[0].stage[0] = null;
    baton.players[0].stage[2] = null;
    baton.players[0].waiting = [
      { uid: old1.uid, card: old1.card },
      { uid: old2.uid, card: old2.card },
    ];
    const entered = engine.enterMemberToStage(
      baton,
      0,
      play(makeCard({ name: "新", groupName: "Liella!" })),
      1,
      true,
      {
        from: "hand",
        batonSources: [
          {
            uid: old1.uid,
            card: old1.card,
            cost: 4,
            refs: ["Liella!"],
            hasAbility: false,
            bladeHeartNone: true,
          },
          {
            uid: old2.uid,
            card: old2.card,
            cost: 4,
            refs: ["Liella!"],
            hasAbility: false,
            bladeHeartNone: false,
          },
        ],
      },
    );
    expect(
      count(baton, entered, {
        kind: "perBatonSource",
        filter: { kind: "メンバー", ref: "Liella!" },
      }),
    ).toBe(2);
    expect(
      count(baton, entered, {
        kind: "perBatonSource",
        filter: { kind: "メンバー", ref: "Liella!", bladeHeart: "none" },
      }),
    ).toBe(1);
    baton.players[0].deck = [
      play(makeCard({ name: "D1" })),
      play(makeCard({ name: "D2" })),
    ];
    runSteps(baton, 0, entered.uid, entered.card, [
      {
        type: "draw",
        count: {
          kind: "perBatonSource",
          filter: { kind: "メンバー", ref: "Liella!" },
        },
      },
      {
        type: "gainBlade",
        count: 2,
        target: "self",
        countFormula: {
          kind: "perBatonSource",
          filter: { kind: "メンバー", ref: "Liella!", bladeHeart: "none" },
        },
      },
    ]);
    expect(names(baton.players[0].hand)).toEqual(["D1", "D2"]);
    expect(entered.bladeBonus).toBe(2);
  });
});

describe("P-016 declaration -> reveal -> comparison", () => {
  const BLUE = [0, 0, 0, 0, 0, 1, 0];
  const RED = [0, 0, 1, 0, 0, 0, 0];

  test("Maki: declared color matches all 5 revealed -> take a μ's card, blade +3, rest to waiting", () => {
    const game = makeGame();
    const card = fixtureCard("PL!-bp6-006");
    const member = putStage(game, 0, 1, card);
    const cost = play(makeCard({ name: "コスト" }));
    game.players[0].hand = [cost];
    const m1 = play(makeCard({ name: "青メンバー1", groupName: "μ's", hearts: BLUE }));
    const m2 = play(makeCard({ name: "青メンバー2", groupName: "μ's", hearts: BLUE }));
    const live = play(makeCard({ name: "青ライブ", kind: "ライブ", groupName: "μ's", hearts: BLUE }));
    const m3 = play(makeCard({ name: "青メンバー3", groupName: "μ's", hearts: BLUE }));
    // Not a μ's card: it still counts toward the declared-color total,
    // but it cannot be the card taken to hand.
    const m4 = play(makeCard({ name: "青メンバー4", groupName: "Aqours", hearts: BLUE }));
    game.players[0].deck = [m1, m2, live, m3, m4, play(makeCard({ name: "山札下" }))];
    const prompts = resolveActivated(game, 0, member.uid, card, "stage", [
      { uids: [cost.uid] },
      { color: 5 },
      { uids: [m2.uid] },
    ]);
    expect(prompts.map((prompt) => prompt.kind)).toEqual([
      "selectCards",
      "selectHeart",
      "selectCards",
    ]);
    expect(names(game.players[0].hand)).toEqual(["青メンバー2"]);
    expect(names(game.players[0].waiting)).toEqual([
      "コスト",
      "青メンバー1",
      "青ライブ",
      "青メンバー3",
      "青メンバー4",
    ]);
    expect(member.bladeBonus).toBe(3);
    expect(names(game.players[0].deck)).toEqual(["山札下"]);
  });

  test("Maki: only 4 of 5 revealed match the declared color -> nothing taken, no blade, all 5 to waiting", () => {
    const game = makeGame();
    const card = fixtureCard("PL!-bp6-006");
    const member = putStage(game, 0, 1, card);
    const cost = play(makeCard({ name: "コスト" }));
    game.players[0].hand = [cost];
    const off = play(makeCard({ name: "赤メンバー", groupName: "μ's", hearts: RED }));
    game.players[0].deck = [
      play(makeCard({ name: "青メンバー1", groupName: "μ's", hearts: BLUE })),
      play(makeCard({ name: "青メンバー2", groupName: "μ's", hearts: BLUE })),
      play(makeCard({ name: "青ライブ", kind: "ライブ", groupName: "μ's", hearts: BLUE })),
      play(makeCard({ name: "青メンバー3", groupName: "μ's", hearts: BLUE })),
      off,
      play(makeCard({ name: "山札下" })),
    ];
    const prompts = resolveActivated(game, 0, member.uid, card, "stage", [
      { uids: [cost.uid] },
      { color: 5 },
    ]);
    expect(prompts.map((prompt) => prompt.kind)).toEqual(["selectCards", "selectHeart"]);
    expect(game.players[0].hand).toEqual([]);
    expect(names(game.players[0].waiting)).toEqual([
      "コスト",
      "青メンバー1",
      "青メンバー2",
      "青ライブ",
      "青メンバー3",
      "赤メンバー",
    ]);
    expect(member.bladeBonus).toBe(0);
    expect(names(game.players[0].deck)).toEqual(["山札下"]);
  });

  test("Kanan: bottom card matches the declared name -> to hand, blade +3", () => {
    const game = makeGame();
    const card = fixtureCard("PL!S-pb2-003");
    const member = putStage(game, 0, 1, card);
    const chika = play(makeCard({ name: "高海千歌", groupName: "Aqours" }));
    game.players[0].deck = [
      play(makeCard({ name: "フィラー", groupName: "Aqours" })),
      play(makeCard({ name: "渡辺 曜", groupName: "Aqours" })),
      chika,
    ];
    const pending = resolveTriggered(game, 0, member.uid, card, "liveStart", [
      (_game, prompt) =>
        prompt.kind === "declare"
          ? { optionIndex: prompt.options.indexOf("高海千歌") }
          : {},
      { uids: [chika.uid] },
    ]);
    expect(pending).not.toBeNull();
    expect(names(game.players[0].hand)).toEqual(["高海千歌"]);
    expect(game.players[0].waiting).toEqual([]);
    expect(member.bladeBonus).toBe(3);
  });

  test("Kanan: bottom card does not match the declared name -> stays in waiting, no blade", () => {
    const game = makeGame();
    const card = fixtureCard("PL!S-pb2-003");
    const member = putStage(game, 0, 1, card);
    const chika = play(makeCard({ name: "高海千歌", groupName: "Aqours" }));
    game.players[0].deck = [
      play(makeCard({ name: "フィラー", groupName: "Aqours" })),
      play(makeCard({ name: "渡辺 曜", groupName: "Aqours" })),
      chika,
    ];
    const pending = resolveTriggered(game, 0, member.uid, card, "liveStart", [
      (_game, prompt) =>
        prompt.kind === "declare"
          ? { optionIndex: prompt.options.indexOf("渡辺 曜") }
          : {},
    ]);
    expect(pending).not.toBeNull();
    expect(game.players[0].hand).toEqual([]);
    expect(names(game.players[0].waiting)).toEqual(["高海千歌"]);
    expect(member.bladeBonus).toBe(0);
  });

  function suzuneGame(topCost: number | null) {
    const game = makeGame();
    const card = fixtureCard("PL!HS-pb1-005");
    const member = putStage(game, 0, 1, card);
    const top =
      topCost === null
        ? play(makeCard({ name: "上ライブ", kind: "ライブ" }))
        : play(makeCard({ name: `コスト${topCost}メンバー`, cost: topCost }));
    game.players[0].deck = [
      top,
      play(makeCard({ name: "コスト3メンバー", cost: 3 })),
      play(makeCard({ name: "コスト7メンバー", cost: 7 })),
    ];
    return { game, member, card, top };
  }
  test("Suzune: revealed member cost above the declared number -> hand only, no blade", () => {
    const { game, member, card } = suzuneGame(7);
    // Move a cost-5 member into the deck so 5 is a declarable number.
    game.players[0].deck.push(play(makeCard({ name: "コスト5メンバー", cost: 5 })));
    const pending = resolveTriggered(game, 0, member.uid, card, "liveStart", [
      (_g, prompt) =>
        prompt.kind === "declare"
          ? { optionIndex: prompt.options.indexOf("5") }
          : {},
    ]);
    expect(pending).not.toBeNull();
    expect(names(game.players[0].hand)).toEqual(["コスト7メンバー"]);
    expect(member.bladeBonus).toBe(0);
    expect(game.players[0].deck[0]?.card.name).toBe("コスト3メンバー");
  });

  test("Suzune: revealed member cost below the declared number -> blade only, card stays on top", () => {
    const { game, member, card } = suzuneGame(3);
    game.players[0].deck.push(play(makeCard({ name: "コスト5メンバー", cost: 5 })));
    const pending = resolveTriggered(game, 0, member.uid, card, "liveStart", [
      (_g, prompt) =>
        prompt.kind === "declare"
          ? { optionIndex: prompt.options.indexOf("5") }
          : {},
    ]);
    expect(pending).not.toBeNull();
    expect(game.players[0].hand).toEqual([]);
    expect(member.bladeBonus).toBe(2);
    expect(game.players[0].deck[0]?.card.name).toBe("コスト3メンバー");
    expect(game.players[0].deck).toHaveLength(4);
  });

  test("Suzune: revealed member cost equal to the declared number -> both hand and blade (user ruling)", () => {
    const { game, member, card } = suzuneGame(5);
    const pending = resolveTriggered(game, 0, member.uid, card, "liveStart", [
      (_g, prompt) =>
        prompt.kind === "declare"
          ? { optionIndex: prompt.options.indexOf("5") }
          : {},
    ]);
    expect(pending).not.toBeNull();
    expect(names(game.players[0].hand)).toEqual(["コスト5メンバー"]);
    expect(member.bladeBonus).toBe(2);
    expect(game.players[0].deck[0]?.card.name).toBe("コスト3メンバー");
  });

  test("Suzune: revealed card is not a member -> nothing happens, card stays on top", () => {
    const { game, member, card } = suzuneGame(null);
    game.players[0].deck.push(play(makeCard({ name: "コスト5メンバー", cost: 5 })));
    const pending = resolveTriggered(game, 0, member.uid, card, "liveStart", [
      (_g, prompt) =>
        prompt.kind === "declare"
          ? { optionIndex: prompt.options.indexOf("5") }
          : {},
    ]);
    expect(pending).not.toBeNull();
    expect(game.players[0].hand).toEqual([]);
    expect(member.bladeBonus).toBe(0);
    expect(game.players[0].deck[0]?.card.name).toBe("上ライブ");
    expect(game.players[0].waiting).toEqual([]);
  });
});

describe("P-017 processing rewrites (negation / restriction / cheer source)", () => {
  const LIVE_SUCCESS_DRAW = "【ライブ成功時】カードを1枚引く。";
  const LIVE_START_DRAW = "【ライブ開始時】カードを1枚引く。";

  test("Kotori: negating an opponent member blocks its live-success queueing and grants the heart", () => {
    const game = makeGame();
    const kotoriCard = fixtureCard("PL!-pb2-003");
    const kotori = putStage(game, 0, 1, kotoriCard);
    const oppCard = makeCard({ name: "相手エース", text: LIVE_SUCCESS_DRAW });
    const opp = putStage(game, 1, 1, oppCard);
    const pending = resolveTriggered(game, 0, kotori.uid, kotoriCard, "liveStart", [
      { uids: [opp.uid] },
    ], { sourceArea: 1, triggerZone: "stage" });
    expect(pending).not.toBeNull();
    expect(opp.negatedTriggers).toEqual(["liveSuccess"]);
    // [heart03] = index 3 （黄） until live end, on Kotori herself.
    expect(kotori.heartBonus[3]).toBe(1);
    // The negated ability never enters the pending list.
    engine.enqueueTriggeredAbilities(game, 1, opp.uid, oppCard, "liveSuccess", {
      sourceArea: 1,
      triggerZone: "stage",
    });
    expect(engine.pendingList(game)).toEqual([]);
    // Leaving the stage clears the negation with the other state.
    engine.resetStageMemberState(opp);
    expect(opp.negatedTriggers).toBeUndefined();
    engine.enqueueTriggeredAbilities(game, 1, opp.uid, oppCard, "liveSuccess", {
      sourceArea: 1,
      triggerZone: "stage",
    });
    expect(engine.pendingList(game)).toHaveLength(1);
  });

  test("Kotori: an ability already waiting does not resolve once negated (user ruling)", () => {
    const game = makeGame();
    const oppCard = makeCard({ name: "相手エース", text: LIVE_SUCCESS_DRAW });
    const opp = putStage(game, 1, 1, oppCard);
    engine.enqueueTriggeredAbilities(game, 1, opp.uid, oppCard, "liveSuccess", {
      sourceArea: 1,
      triggerZone: "stage",
    });
    const waiting = engine.pendingList(game)[0];
    if (!waiting) throw new Error("live-success ability was not queued");
    const kotoriCard = fixtureCard("PL!-pb2-003");
    const kotori = putStage(game, 0, 1, kotoriCard);
    resolveTriggered(game, 0, kotori.uid, kotoriCard, "liveStart", [
      { uids: [opp.uid] },
    ], { sourceArea: 1, triggerZone: "stage" });
    expect(opp.negatedTriggers).toEqual(["liveSuccess"]);
    engine.startResolution(game, waiting);
    // No resolution starts, the pending entry is consumed, and the
    // draw never happens.
    expect(game.activeResolution).toBeNull();
    expect(engine.pendingList(game)).toEqual([]);
    expect(game.players[1].hand).toEqual([]);
    expect(
      game.log.some((line) => line.includes("無効化されたため解決しなかった")),
    ).toBe(true);
  });

  test("Kotori: a member with no live-success ability cannot be chosen, so no heart", () => {
    const game = makeGame();
    const kotoriCard = fixtureCard("PL!-pb2-003");
    const kotori = putStage(game, 0, 1, kotoriCard);
    const vanilla = putStage(game, 1, 1, makeCard({ name: "バニラ相手" }));
    const pending = resolveTriggered(game, 0, kotori.uid, kotoriCard, "liveStart", [], {
      sourceArea: 1,
      triggerZone: "stage",
    });
    expect(pending).not.toBeNull();
    expect(vanilla.negatedTriggers).toBeUndefined();
    expect(kotori.heartBonus[3]).toBe(0);
  });

  test("Kanon: only Liella! members holding a live-start ability are candidates; negating recovers", () => {
    const game = makeGame();
    const kanonCard = fixtureCard("PL!SP-bp2-001");
    const kanon = putStage(game, 0, 0, kanonCard);
    const holderCard = makeCard({
      name: "開始時持ち",
      groupName: "Liella!",
      text: LIVE_START_DRAW,
    });
    const holder = putStage(game, 0, 1, holderCard);
    const vanilla = putStage(game, 0, 2, makeCard({ name: "バニラ", groupName: "Liella!" }));
    const recoverCard = play(makeCard({ name: "回収対象", groupName: "Liella!" }));
    game.players[0].waiting = [recoverCard];
    const pending = resolveTriggered(game, 0, kanon.uid, kanonCard, "enter", [
      { yes: true },
      (_game, prompt) => {
        if (prompt.kind !== "selectMembers") return {};
        // The vanilla Liella! member is not offered (user ruling).
        expect(prompt.candidates.map((c) => c.uid)).toEqual([holder.uid]);
        return { uids: [holder.uid] };
      },
      { uids: [recoverCard.uid] },
    ]);
    expect(pending).not.toBeNull();
    expect(holder.negatedTriggers).toEqual(["liveStart"]);
    expect(vanilla.negatedTriggers).toBeUndefined();
    expect(names(game.players[0].hand)).toEqual(["回収対象"]);
    // The negated member's live-start ability no longer queues.
    engine.enqueueTriggeredAbilities(game, 0, holder.uid, holderCard, "liveStart", {
      sourceArea: 1,
      triggerZone: "stage",
    });
    expect(engine.pendingList(game)).toEqual([]);
  });

  test("Kanon: declining the optional negation recovers nothing", () => {
    const game = makeGame();
    const kanonCard = fixtureCard("PL!SP-bp2-001");
    const kanon = putStage(game, 0, 0, kanonCard);
    const holder = putStage(game, 0, 1, makeCard({
      name: "開始時持ち",
      groupName: "Liella!",
      text: LIVE_START_DRAW,
    }));
    game.players[0].waiting = [play(makeCard({ name: "回収対象", groupName: "Liella!" }))];
    resolveTriggered(game, 0, kanon.uid, kanonCard, "enter", [{ yes: false }]);
    expect(holder.negatedTriggers).toBeUndefined();
    expect(game.players[0].hand).toEqual([]);
    expect(game.players[0].waiting).toHaveLength(1);
  });

  test("Kanon: no qualifying member means the negation does nothing even when accepted", () => {
    const game = makeGame();
    const kanonCard = fixtureCard("PL!SP-bp2-001");
    const kanon = putStage(game, 0, 0, kanonCard);
    // A non-Liella! member with a live-start ability is not a target,
    // and neither is a Liella! member without one.
    const aqours = putStage(game, 0, 1, makeCard({
      name: "他校の開始時持ち",
      groupName: "Aqours",
      text: LIVE_START_DRAW,
    }));
    putStage(game, 0, 2, makeCard({ name: "バニラ", groupName: "Liella!" }));
    game.players[0].waiting = [play(makeCard({ name: "回収対象", groupName: "Liella!" }))];
    resolveTriggered(game, 0, kanon.uid, kanonCard, "enter", [{ yes: true }]);
    expect(aqours.negatedTriggers).toBeUndefined();
    expect(game.players[0].hand).toEqual([]);
    expect(game.players[0].waiting).toHaveLength(1);
  });

  function genkiGame(redHearts: number[]) {
    const game = makeGame();
    const genkiCard = fixtureCard("PL!S-pb1-019");
    const slot = putLive(game, 0, genkiCard);
    redHearts.forEach((red, area) => {
      putStage(game, 0, area, makeCard({
        name: `Aqours${area}`,
        groupName: "Aqours",
        hearts: [0, 0, red, 0, 0, 0, 0],
      }));
    });
    return { game, genkiCard, slot };
  }

  test("Genki Zenki: Aqours red hearts >= 6 negate its own live-success ability", () => {
    const { game, genkiCard, slot } = genkiGame([2, 2, 2]);
    const pending = resolveTriggered(game, 0, slot.uid, genkiCard, "liveStart", [], {
      triggerZone: "liveZone",
    });
    expect(pending).not.toBeNull();
    expect(slot.negatedTriggers).toEqual(["liveSuccess"]);
    engine.enterJudgment(game);
    expect(
      pendingSummary(game).some((p) => p.source === "元気全開DAY！DAY！DAY！"),
    ).toBe(false);
  });

  test("Genki Zenki: below 6 red hearts the ability does not activate and live-success still queues", () => {
    const { game, genkiCard, slot } = genkiGame([2, 2, 1]);
    const pending = resolveTriggered(game, 0, slot.uid, genkiCard, "liveStart", [], {
      triggerZone: "liveZone",
    });
    expect(pending).toBeNull();
    expect(slot.negatedTriggers).toBeUndefined();
    engine.enterJudgment(game);
    expect(
      pendingSummary(game).some((p) => p.source === "元気全開DAY！DAY！DAY！"),
    ).toBe(true);
  });

  test("Nico: members do not become active by effects this turn, but rule activation and next turn work", () => {
    const game = makeGame();
    const nicoCard = fixtureCard("PL!-pb1-009");
    const nico = putStage(game, 0, 1, nicoCard);
    runSteps(game, 0, nico.uid, nicoCard, abilityOf(nicoCard, 1).steps);
    expect(game.noEffectActivateTurn).toBe(game.turn);
    const own = putStage(game, 0, 0, makeCard({ name: "自メンバー" }), { wait: true });
    const opp = putStage(game, 1, 0, makeCard({ name: "相手メンバー" }), { wait: true });
    // Effect activation is blocked on both stages.
    runSteps(game, 0, nico.uid, nicoCard, [
      { type: "activateMembers", side: "self", count: 1, filter: { kind: "メンバー" } },
    ], [{ uids: [own.uid] }]);
    expect(own.wait).toBe(true);
    runSteps(game, 0, nico.uid, nicoCard, [
      { type: "activateMembers", side: "opp", count: 1, filter: { kind: "メンバー" } },
    ], [{ uids: [opp.uid] }]);
    expect(opp.wait).toBe(true);
    runSteps(game, 0, own.uid, own.card, [{ type: "activateSelf" }]);
    expect(own.wait).toBe(true);
    // The rule-based active phase is not an effect: it still activates.
    game.players[0].deck = [play(makeCard({ name: "ドロー" }))];
    engine.startNormalPhase(game, 0);
    expect(own.wait).toBe(false);
    expect(opp.wait).toBe(true);
    // Next turn the restriction has expired.
    game.turn += 1;
    own.wait = true;
    runSteps(game, 0, nico.uid, nicoCard, [
      { type: "activateMembers", side: "self", count: 1, filter: { kind: "メンバー" } },
    ], [{ uids: [own.uid] }]);
    expect(own.wait).toBe(false);
  });

  test("Mebius Loop: tied totals at determination block both players; unplaced lives go to waiting", () => {
    const game = makeGame();
    const mebiusCard = fixtureCard("PL!S-pb1-022");
    const ownSlot = putLive(game, 0, mebiusCard);
    putLive(game, 1, makeCard({ name: "相手ライブ", kind: "ライブ", liveScore: 2 }));
    engine.enterJudgment(game);
    const waiting = engine.pendingList(game)[0];
    if (!waiting) throw new Error("Mebius ability was not queued");
    engine.startResolution(game, waiting);
    driveResolution(game, []);
    expect(game.judgment?.determined).toBe(true);
    expect(game.judgment?.winners).toEqual([0, 1]);
    expect(game.judgment?.pending).toEqual([]);
    expect(() => engine.moveSuccessLive(game, 0, ownSlot.uid)).toThrow();
    engine.finishTurn(game);
    // Both unplaced lives left the live zone at live end. Side 1's is
    // in its waiting room; side 0's was shuffled back by the refresh
    // at the next turn's draw and is now in hand — either way it never
    // reached the success-live zone.
    expect(names(game.players[1].waiting)).toEqual(["相手ライブ"]);
    expect(names(game.players[0].hand)).toEqual(["逃走迷走メビウスループ"]);
    expect(game.players[0].success).toEqual([]);
    expect(game.players[1].success).toEqual([]);
    expect(game.players[0].successTieBlock).toBe(false);
  });

  test("Mebius Loop: unequal totals still let the winner place a success live", () => {
    const game = makeGame();
    const mebiusCard = fixtureCard("PL!S-pb1-022");
    const ownSlot = putLive(game, 0, mebiusCard);
    putLive(game, 1, makeCard({ name: "相手ライブ", kind: "ライブ", liveScore: 1 }));
    runSteps(game, 0, ownSlot.uid, mebiusCard, abilityOf(mebiusCard, 0).steps, [], {
      triggerZone: "liveZone",
    });
    expect(game.players[0].successTieBlock).toBe(true);
    game.phase = "judgment";
    game.judgment = {
      scores: [null, null],
      winners: [],
      pending: [],
      moved: [false, false],
      determined: false,
    };
    engine.determineJudgment(game);
    expect(game.judgment?.pending).toEqual([0]);
    engine.moveSuccessLive(game, 0, ownSlot.uid);
    expect(names(game.players[0].success)).toEqual(["逃走迷走メビウスループ"]);
  });

  test("Hanamaru: paying the cost switches her cheer to the deck bottom until live end", () => {
    const game = makeGame();
    const hanamaruCard = fixtureCard("PL!S-cl1-007");
    const hanamaru = putStage(game, 0, 1, hanamaruCard);
    const cost = play(makeCard({ name: "コスト手札" }));
    game.players[0].hand = [cost];
    const pending = resolveTriggered(game, 0, hanamaru.uid, hanamaruCard, "liveStart", [
      { yes: true },
      { uids: [cost.uid] },
    ], { sourceArea: 1, triggerZone: "stage" });
    expect(pending).not.toBeNull();
    expect(game.players[0].cheerFromBottomUntilLiveEnd).toBe(true);
    expect(names(game.players[0].waiting)).toEqual(["コスト手札"]);
  });

  test("cheer from bottom covers the normal cheer and additional cheer; deck runs out into refresh", () => {
    const game = makeGame();
    const member = putStage(game, 0, 1, makeCard({ name: "ブレード2", blade: 2 }));
    runSteps(game, 0, member.uid, member.card, [
      { type: "cheerFromBottomUntilLiveEnd" },
    ]);
    putLive(game, 0, makeCard({ name: "ライブ", kind: "ライブ" }));
    const a = play(makeCard({ name: "一番上" }));
    const b = play(makeCard({ name: "二番目" }));
    const c = play(makeCard({ name: "三番目" }));
    const d = play(makeCard({ name: "一番下" }));
    game.players[0].deck = [a, b, c, d];
    game.phase = "performance";
    game.actor = 0;
    game.perfStep = "liveStart";
    engine.doCheer(game, 0);
    // Blade 2: the bottom two cards, bottom-most first.
    expect(names(game.players[0].cheer)).toEqual(["一番下", "三番目"]);
    expect(names(game.players[0].deck)).toEqual(["一番上", "二番目"]);
    // Additional cheer also comes from the bottom.
    engine.cheerExtra(game, 0, 1);
    expect(names(game.players[0].cheer)).toEqual(["一番下", "三番目", "二番目"]);
    expect(names(game.players[0].deck)).toEqual(["一番上"]);
  });
});

describe("P-018 borrowed enter abilities (Ginco / Kinako)", () => {
  function resolveBorrowed(game: Game, selections: SelectionInput[] = []) {
    const pending = engine.pendingList(game)[0];
    if (!pending) return null;
    engine.startResolution(game, pending);
    driveResolution(game, selections);
    return pending;
  }

  function gincoSetup(borrowedCard: Card) {
    const game = makeGame();
    const gincoCard = fixtureCard("PL!HS-bp8-004");
    const ginco = putStage(game, 0, 1, gincoCard);
    const borrowed = play(borrowedCard);
    game.players[0].hand = [borrowed];
    game.players[0].deck = [
      play(makeCard({ name: "ドロー1" })),
      play(makeCard({ name: "ドロー2" })),
      play(makeCard({ name: "ドロー3" })),
    ];
    return { game, gincoCard, ginco, borrowed };
  }

  function kinakoSetup(borrowedCard: Card, extraHand: Card[] = []) {
    const game = makeGame();
    const kinakoCard = fixtureCard("PL!SP-bp2-006");
    const kinako = putStage(game, 0, 1, kinakoCard);
    const borrowed = play(borrowedCard);
    game.players[0].hand = [borrowed, ...extraHand.map((card) => play(card))];
    game.players[0].deck = [
      play(makeCard({ name: "ドロー1" })),
      play(makeCard({ name: "ドロー2" })),
      play(makeCard({ name: "ドロー3" })),
    ];
    return { game, kinakoCard, kinako, borrowed };
  }

  test("Ginco: a cost-bearing borrowed ability activates for free, as her own ability", () => {
    const { game, gincoCard, ginco, borrowed } = gincoSetup(
      makeCard({
        name: "借用元",
        groupName: "蓮ノ空",
        cost: 5,
        text: "【登場】手札を1枚控え室に置く：カードを2枚引く。",
      }),
    );
    resolveActivated(game, 0, ginco.uid, gincoCard, "stage", [
      { uids: [borrowed.uid] },
    ], 1);
    expect(names(game.players[0].waiting)).toEqual(["借用元"]);
    expect(game.players[0].hand).toEqual([]);
    // The borrowed ability is queued on Ginco herself.
    const pending = engine.pendingList(game)[0];
    if (!pending) throw new Error("borrowed ability was not queued");
    expect(pending.sourceCard.name).toBe("借用元");
    expect(pending.sourceUid).toBe(ginco.uid);
    expect(pending.trigger).toBe("enter");
    expect(pending.context.borrowedActivation).toBe(true);
    expect(pending.context.borrowedFreeCost).toBe(true);
    // Ginco gained the ability until live end; leaving the stage clears it.
    expect(ginco.grantedEnterAbilities).toHaveLength(1);
    expect(ginco.grantedEnterAbilities?.[0]?.card.name).toBe("借用元");
    // Her hand is empty, so the borrowed discard cost could never be
    // paid — the free activation still draws 2.
    resolveBorrowed(game);
    expect(names(game.players[0].hand)).toEqual(["ドロー1", "ドロー2"]);
    expect(game.players[0].deck).toHaveLength(1);
    engine.resetStageMemberState(ginco);
    expect(ginco.grantedEnterAbilities).toBeUndefined();
  });

  test("Ginco: an optional cost on the borrowed ability is skipped too", () => {
    const { game, gincoCard, ginco, borrowed } = gincoSetup(
      makeCard({
        name: "借用元",
        groupName: "蓮ノ空",
        cost: 5,
        text: "【登場】[E]支払ってもよい：カードを1枚引く。",
      }),
    );
    resolveActivated(game, 0, ginco.uid, gincoCard, "stage", [
      { uids: [borrowed.uid] },
    ], 1);
    // No energy at all and no cost decision: the draw still happens.
    resolveBorrowed(game);
    expect(names(game.players[0].hand)).toEqual(["ドロー1"]);
  });

  test("Ginco: 'this member' in the borrowed ability refers to Ginco", () => {
    const { game, gincoCard, ginco, borrowed } = gincoSetup(
      makeCard({
        name: "借用元",
        groupName: "蓮ノ空",
        cost: 5,
        text: "【登場】[heart02]を得る。",
      }),
    );
    const other = putStage(game, 0, 0, makeCard({ name: "ほかのメンバー" }));
    resolveActivated(game, 0, ginco.uid, gincoCard, "stage", [
      { uids: [borrowed.uid] },
    ], 1);
    resolveBorrowed(game);
    // [heart02] = 赤 (index 2), granted to the borrower only.
    expect(ginco.heartBonus[2]).toBe(1);
    expect(other.heartBonus[2]).toBe(0);
  });

  test("Ginco: a borrowed ability whose condition is unmet fizzles", () => {
    const { game, gincoCard, ginco, borrowed } = gincoSetup(
      makeCard({
        name: "借用元",
        groupName: "蓮ノ空",
        cost: 5,
        text: "【登場】自分のステージに『Aqours』のメンバーがいる場合、カードを2枚引く。",
      }),
    );
    resolveActivated(game, 0, ginco.uid, gincoCard, "stage", [
      { uids: [borrowed.uid] },
    ], 1);
    resolveBorrowed(game);
    expect(game.players[0].hand).toEqual([]);
    expect(game.players[0].deck).toHaveLength(3);
  });

  test("Ginco: a debut-method condition never holds for a borrowed activation, even when she baton-entered", () => {
    const game = makeGame();
    const gincoCard = fixtureCard("PL!HS-bp8-004");
    const batonSourceCard = makeCard({ name: "バトン元", groupName: "蓮ノ空", cost: 5 });
    const ginco = putStage(game, 0, 1, gincoCard, {
      entry: {
        turn: 1,
        area: 1,
        from: "hand",
        selfCost: 17,
        sources: [{
          uid: 4242,
          card: batonSourceCard,
          cost: 5,
          refs: ["蓮ノ空"],
          hasAbility: false,
          bladeHeartNone: true,
        }],
      },
    });
    // Sanity: read as her own debut, the baton condition does hold.
    expect(
      engine.evaluateCondition(game, 0, ginco.uid, gincoCard, { type: "batonFrom" }, {}),
    ).toBe(true);
    const borrowed = play(makeCard({
      name: "借用元",
      groupName: "蓮ノ空",
      cost: 5,
      text: "【登場】バトンタッチして登場した場合、カードを2枚引く。",
    }));
    game.players[0].hand = [borrowed];
    game.players[0].deck = [
      play(makeCard({ name: "ドロー1" })),
      play(makeCard({ name: "ドロー2" })),
    ];
    resolveActivated(game, 0, ginco.uid, gincoCard, "stage", [
      { uids: [borrowed.uid] },
    ], 1);
    resolveBorrowed(game);
    // A borrowed activation is not a debut: no draw.
    expect(game.players[0].hand).toEqual([]);
    expect(game.players[0].deck).toHaveLength(2);
  });

  test("Ginco: an out-of-scope discarded card is only a cost (other group / cost 14+ / live card)", () => {
    const cases: Array<{ label: string; card: Card }> = [
      {
        label: "他グループのメンバー",
        card: makeCard({
          name: "対象外メンバー",
          groupName: "Aqours",
          cost: 5,
          text: "【登場】カードを1枚引く。",
        }),
      },
      {
        label: "コスト14以上の蓮ノ空メンバー",
        card: makeCard({
          name: "高コストメンバー",
          groupName: "蓮ノ空",
          cost: 14,
          text: "【登場】カードを1枚引く。",
        }),
      },
      {
        label: "蓮ノ空のライブカード",
        card: makeCard({
          name: "対象外ライブ",
          kind: "ライブ",
          groupName: "蓮ノ空",
          text: "【ライブ開始時】カードを1枚引く。",
        }),
      },
    ];
    for (const { label, card } of cases) {
      const { game, gincoCard, ginco, borrowed } = gincoSetup(card);
      resolveActivated(game, 0, ginco.uid, gincoCard, "stage", [
        { uids: [borrowed.uid] },
      ], 1);
      expect(names(game.players[0].waiting), label).toEqual([card.name]);
      expect(engine.pendingList(game), label).toEqual([]);
      expect(ginco.grantedEnterAbilities, label).toBeUndefined();
      expect(game.players[0].hand, label).toEqual([]);
      expect(game.players[0].deck, label).toHaveLength(3);
    }
  });

  test("Kinako: the borrowed ability's cost is paid, then it activates", () => {
    const fodder = makeCard({ name: "コスト用手札" });
    const { game, kinakoCard, kinako, borrowed } = kinakoSetup(
      makeCard({
        name: "借用元",
        groupName: "Liella!",
        cost: 4,
        text: "【登場】手札を1枚控え室に置く：カードを1枚引く。",
      }),
      [fodder],
    );
    const fodderPlay = game.players[0].hand[1];
    if (!fodderPlay) throw new Error("fodder missing");
    resolveActivated(game, 0, kinako.uid, kinakoCard, "stage", [
      { uids: [borrowed.uid] },
    ], 1);
    expect(names(game.players[0].waiting)).toEqual(["借用元"]);
    const pending = engine.pendingList(game)[0];
    if (!pending) throw new Error("borrowed ability was not queued");
    expect(pending.context.borrowedFreeCost).toBe(false);
    // Paying the borrowed ability's own discard cost draws the card.
    resolveBorrowed(game, [{ uids: [fodderPlay.uid] }]);
    expect(names(game.players[0].waiting)).toEqual(["借用元", "コスト用手札"]);
    expect(names(game.players[0].hand)).toEqual(["ドロー1"]);
  });

  test("Kinako: an unpayable borrowed cost means the discard happens but nothing activates", () => {
    const { game, kinakoCard, kinako, borrowed } = kinakoSetup(
      makeCard({
        name: "借用元",
        groupName: "Liella!",
        cost: 4,
        text: "【登場】手札を2枚控え室に置く：カードを1枚引く。",
      }),
    );
    resolveActivated(game, 0, kinako.uid, kinakoCard, "stage", [
      { uids: [borrowed.uid] },
    ], 1);
    expect(names(game.players[0].waiting)).toEqual(["借用元"]);
    // Her hand is now empty, so the borrowed 2-card cost cannot be paid.
    resolveBorrowed(game);
    expect(game.players[0].hand).toEqual([]);
    expect(game.players[0].deck).toHaveLength(3);
    expect(logText(game)).toContain("コストを払えないため発動しなかった");
  });

  test("Kinako: a card with no enter ability can be discarded as cost but activates nothing", () => {
    const { game, kinakoCard, kinako, borrowed } = kinakoSetup(
      makeCard({ name: "バニラ", groupName: "Liella!", cost: 3, text: "" }),
    );
    resolveActivated(game, 0, kinako.uid, kinakoCard, "stage", [
      { uids: [borrowed.uid] },
    ], 1);
    expect(names(game.players[0].waiting)).toEqual(["バニラ"]);
    expect(engine.pendingList(game)).toEqual([]);
    expect(logText(game)).toContain("【登場】能力を持たないため、発動しなかった");
    expect(game.players[0].hand).toEqual([]);
  });

  test("Kinako: with several enter abilities, the player chooses which one to borrow", () => {
    const { game, kinakoCard, kinako, borrowed } = kinakoSetup(
      makeCard({
        name: "借用元",
        groupName: "Liella!",
        cost: 4,
        text: "【登場】カードを1枚引く。\n【登場】カードを2枚引く。",
      }),
    );
    resolveActivated(game, 0, kinako.uid, kinakoCard, "stage", [
      { uids: [borrowed.uid] },
      { optionIndex: 1 },
    ], 1);
    const pending = engine.pendingList(game)[0];
    if (!pending) throw new Error("borrowed ability was not queued");
    expect(pending.abilityIndex).toBe(1);
    resolveBorrowed(game);
    expect(names(game.players[0].hand)).toEqual(["ドロー1", "ドロー2"]);
  });
});

describe("P-019 opponent dialogue / opponent choice", () => {
  function startPending(game: Game, side: 0 | 1, uid: number, card: Card, trigger: "enter" | "liveStart") {
    engine.enqueueTriggeredAbilities(game, side, uid, card, trigger, {
      triggerZone: trigger === "enter" ? "stage" : "liveZone",
    });
    const pending = engine.pendingList(game).find((p) => p.sourceUid === uid);
    if (!pending) throw new Error("pending was not queued");
    engine.startResolution(game, pending);
    return pending;
  }

  // --- 愛♡スクリ～ム！ LL-PR-004 -------------------------------------

  test("AiScream: the flavor answer makes both players discard 1, each choosing their own", () => {
    // The opponent's live asks, so the human answers with the buttons.
    const game = makeGame();
    const card = fixtureCard("LL-PR-004");
    const slot = putLive(game, 1, card);
    const mine1 = play(makeCard({ name: "自分の手札1" }));
    const mine2 = play(makeCard({ name: "自分の手札2" }));
    const opp1 = play(makeCard({ name: "相手の手札1" }));
    const opp2 = play(makeCard({ name: "相手の手札2" }));
    game.players[0].hand = [mine1, mine2];
    game.players[1].hand = [opp1, opp2];
    startPending(game, 1, slot.uid, card, "liveStart");
    // The question is answered by the opponent, in three effect groups.
    const prompt = engine.getCurrentPrompt(game);
    if (prompt?.kind !== "choice") throw new Error("choice prompt expected");
    expect(prompt.ownerSide).toBe(0);
    expect(prompt.options.map((o) => o.label)).toEqual([
      "チョコミント／ストロベリーフレイバー／クッキー＆クリーム",
      "あなた",
      "それ以外",
    ]);
    driveResolution(game, [
      { optionIndex: 0 },
      // Ability user (side 1) discards first, then the opponent (side 0).
      { uids: [opp2.uid] },
      { uids: [mine1.uid] },
    ]);
    expect(names(game.players[1].hand)).toEqual(["相手の手札1"]);
    expect(names(game.players[1].waiting)).toEqual(["相手の手札2"]);
    expect(names(game.players[0].hand)).toEqual(["自分の手札2"]);
    expect(names(game.players[0].waiting)).toEqual(["自分の手札1"]);
  });

  test("AiScream: the 'あなた' answer makes both players draw 1", () => {
    const game = makeGame();
    const card = fixtureCard("LL-PR-004");
    const slot = putLive(game, 1, card);
    game.players[0].deck = [
      play(makeCard({ name: "自分のドロー" })),
      play(makeCard({ name: "自分の山2" })),
    ];
    game.players[1].deck = [
      play(makeCard({ name: "相手のドロー" })),
      play(makeCard({ name: "相手の山2" })),
    ];
    resolveTriggered(game, 1, slot.uid, card, "liveStart", [{ optionIndex: 1 }], {
      triggerZone: "liveZone",
    });
    expect(names(game.players[0].hand)).toEqual(["自分のドロー"]);
    expect(names(game.players[1].hand)).toEqual(["相手のドロー"]);
  });

  test("AiScream: the other answer gives every member on both stages a blade", () => {
    const game = makeGame();
    const card = fixtureCard("LL-PR-004");
    const slot = putLive(game, 1, card);
    const mine1 = putStage(game, 0, 0, makeCard({ name: "自分メンバー1" }));
    const mine2 = putStage(game, 0, 2, makeCard({ name: "自分メンバー2" }));
    const opp1 = putStage(game, 1, 1, makeCard({ name: "相手メンバー" }));
    resolveTriggered(game, 1, slot.uid, card, "liveStart", [{ optionIndex: 2 }], {
      triggerZone: "liveZone",
    });
    expect(mine1.bladeBonus).toBe(1);
    expect(mine2.bladeBonus).toBe(1);
    expect(opp1.bladeBonus).toBe(1);
  });

  test("AiScream: the auto opponent answers tactically and logs its reasoning", () => {
    const game = makeGame();
    const card = fixtureCard("LL-PR-004");
    const slot = putLive(game, 0, card);
    // The answerer (side 1) has three active members and a large
    // required-heart deficit, while the source has no stage members:
    // the both-stages blade answer is worth far more to the answerer
    // than the symmetric discard/draw answers.
    const oppMembers = [0, 1, 2].map((area) =>
      putStage(game, 1, area, makeCard({ name: `相手メンバー${area}` })),
    );
    putLive(game, 1, makeCard({
      kind: "ライブ",
      name: "相手のライブ",
      hearts: [3, 3, 0, 0, 0, 0, 0],
    }));
    game.players[0].deck = [play(makeCard({ name: "自分の山" }))];
    game.players[1].deck = [play(makeCard({ name: "相手の山" }))];
    // Starting the resolution is enough: the auto opponent answers
    // the question itself, without ever prompting the human.
    startPending(game, 0, slot.uid, card, "liveStart");
    expect(game.activeResolution).toBeNull();
    for (const member of oppMembers) expect(member.bladeBonus).toBe(1);
    expect(logText(game)).toContain("回答側の判断");
    expect(logText(game)).toContain("「それ以外」を選んだ");
  });

  test("AiScream answer decision: flavor wins when the source's loss dwarfs the answerer's", () => {
    const game = makeGame();
    game.players[0].hand = [
      play(makeCard({ kind: "ライブ", name: "高価値ライブ", liveScore: 5 })),
    ];
    game.players[1].hand = [play(makeCard({ name: "安いメンバー", cost: 9 }))];
    const decision = engine.decideAiScreamAnswer(game, 0);
    expect(decision.optionIndex).toBe(0);
    expect(decision.reason).toContain("フレーバーは相手の最安手札「高価値ライブ」");
  });

  test("AiScream answer decision: draw wins when the answerer's hand is empty and the source's is full of cheap cards", () => {
    const game = makeGame();
    game.players[0].hand = Array.from({ length: 6 }, (_, i) =>
      play(makeCard({ name: `安いメンバー${i}`, cost: 9 })),
    );
    game.players[0].deck = [play(makeCard({ name: "自分の山" }))];
    game.players[1].deck = [play(makeCard({ name: "相手の山" }))];
    const decision = engine.decideAiScreamAnswer(game, 0);
    expect(decision.optionIndex).toBe(1);
    expect(decision.reason).toContain("「あなた」は両者1ドロー");
  });

  // --- エマ・ヴェルデ PL!N-PR-022 --------------------------------------

  function emmaGame(prev: "success" | "fail" | "none" | null) {
    const game = makeGame();
    const card = fixtureCard("PL!N-PR-022");
    const emma = putStage(game, 0, 1, card);
    const opp1 = putStage(game, 1, 0, makeCard({ name: "相手メンバー1" }));
    const opp2 = putStage(game, 1, 2, makeCard({ name: "相手メンバー2" }));
    const mine = putStage(game, 0, 0, makeCard({ name: "自分メンバー" }));
    game.players[1].prevPerfResult = prev;
    return { game, card, emma, opp1, opp2, mine };
  }

  test("Emma: asking (answer treated as お願いします) grants blades to every opponent member", () => {
    const { game, card, emma, opp1, opp2, mine } = emmaGame("fail");
    resolveTriggered(game, 0, emma.uid, card, "enter", [{ yes: true }], {
      triggerZone: "stage",
    });
    expect(opp1.bladeBonus).toBe(1);
    expect(opp2.bladeBonus).toBe(1);
    expect(mine.bladeBonus).toBe(0);
    expect(emma.bladeBonus).toBe(0);
  });

  test("Emma: not asking does nothing", () => {
    const { game, card, emma, opp1, opp2 } = emmaGame("fail");
    resolveTriggered(game, 0, emma.uid, card, "enter", [{ yes: false }], {
      triggerZone: "stage",
    });
    expect(opp1.bladeBonus).toBe(0);
    expect(opp2.bladeBonus).toBe(0);
  });

  test("Emma: no question at all when the opponent's previous live succeeded", () => {
    const { game, card, emma, opp1 } = emmaGame("success");
    startPending(game, 0, emma.uid, card, "enter");
    const prompts = driveResolution(game, []);
    expect(prompts).toEqual([]);
    expect(opp1.bladeBonus).toBe(0);
    expect(logText(game)).toContain("条件を満たさなかった");
  });

  test("Emma: no question when the opponent set no live last turn, or on turn 1", () => {
    for (const prev of ["none", null] as const) {
      const { game, card, emma, opp1 } = emmaGame(prev);
      startPending(game, 0, emma.uid, card, "enter");
      const prompts = driveResolution(game, []);
      expect(prompts).toEqual([]);
      expect(opp1.bladeBonus).toBe(0);
    }
  });

  test("Emma: the auto opponent asks, and the grant runs automatically", () => {
    const game = makeGame();
    const card = fixtureCard("PL!N-PR-022");
    const emma = putStage(game, 1, 1, card);
    const mine = putStage(game, 0, 0, makeCard({ name: "自分メンバー" }));
    game.players[0].prevPerfResult = "fail";
    startPending(game, 1, emma.uid, card, "enter");
    const prompt = engine.getCurrentPrompt(game);
    if (prompt?.kind !== "optional" || !game.activeResolution) {
      throw new Error("optional prompt expected");
    }
    const selection = engine.autoSelectionForPrompt(game, game.activeResolution, prompt);
    expect(selection.yes).toBe(true);
    engine.advanceResolution(game, selection);
    expect(game.activeResolution).toBeNull();
    expect(mine.bladeBonus).toBe(1);
  });

  test("prevTurnOppLiveFailed reads only the previous turn's failed live", () => {
    const card = fixtureCard("PL!N-PR-022");
    const condition = { type: "prevTurnOppLiveFailed" } as const;
    for (const [prev, expected] of [
      ["fail", true],
      ["success", false],
      ["none", false],
      [null, false],
    ] as const) {
      const game = makeGame();
      const emma = putStage(game, 0, 1, card);
      game.players[1].prevPerfResult = prev;
      expect(
        engine.evaluateCondition(game, 0, emma.uid, card, condition, {}),
      ).toBe(expected);
    }
  });

  // --- 鬼塚冬毬 PL!SP-bp2-011 ------------------------------------------

  function livePlay(name: string, liveScore: number) {
    return play(makeCard({ kind: "ライブ", name, liveScore }));
  }

  function tomariGame(waiting: ReturnType<typeof play>[]) {
    const game = makeGame();
    const card = fixtureCard("PL!SP-bp2-011");
    const tomari = putStage(game, 0, 1, card);
    game.players[0].waiting = waiting;
    return { game, card, tomari };
  }

  test("Tomari: the opponent picks one of the two chosen lives and that card goes to hand", () => {
    const a = livePlay("ライブA", 3);
    const b = livePlay("ライブB", 1);
    const c = livePlay("ライブC", 2);
    const { game, card, tomari } = tomariGame([a, b, c]);
    startPending(game, 0, tomari.uid, card, "enter");
    const first = engine.getCurrentPrompt(game);
    if (first?.kind !== "selectCards") throw new Error("select prompt expected");
    expect(first.candidates.map((x) => x.card.name)).toEqual([
      "ライブA",
      "ライブB",
      "ライブC",
    ]);
    // The auto opponent then makes its pick itself (the less valuable
    // ライブB) without prompting the human.
    engine.advanceResolution(game, { uids: [a.uid, b.uid] });
    expect(game.activeResolution).toBeNull();
    expect(names(game.players[0].hand)).toEqual(["ライブB"]);
    expect(names(game.players[0].waiting)).toEqual(["ライブA", "ライブC"]);
    expect(logText(game)).toContain("相手は「ライブB」を選んだ");
  });

  test("Tomari: fewer than two live cards in the waiting room fizzles", () => {
    const a = livePlay("ライブA", 3);
    const member = play(makeCard({ name: "メンバー1" }));
    const { game, card, tomari } = tomariGame([a, member]);
    startPending(game, 0, tomari.uid, card, "enter");
    const prompts = driveResolution(game, []);
    expect(prompts).toEqual([]);
    expect(game.players[0].hand).toEqual([]);
    expect(names(game.players[0].waiting)).toEqual(["ライブA", "メンバー1"]);
    expect(logText(game)).toContain("選べなかった");
  });

  test("Tomari: only same-name lives fizzle even with two or more copies", () => {
    const a1 = livePlay("同じライブ", 3);
    const a2 = livePlay("同じライブ", 3);
    const a3 = livePlay("同じライブ", 3);
    const { game, card, tomari } = tomariGame([a1, a2, a3]);
    startPending(game, 0, tomari.uid, card, "enter");
    const prompts = driveResolution(game, []);
    expect(prompts).toEqual([]);
    expect(game.players[0].hand).toEqual([]);
    expect(game.players[0].waiting).toHaveLength(3);
  });

  test("Tomari: same-name copies plus one different name can be chosen", () => {
    const a1 = livePlay("同じライブ", 3);
    const a2 = livePlay("同じライブ", 3);
    const b = livePlay("別のライブ", 1);
    const { game, card, tomari } = tomariGame([a1, a2, b]);
    startPending(game, 0, tomari.uid, card, "enter");
    // Present one copy plus the different name; the auto opponent
    // hands back the less valuable 別のライブ.
    engine.advanceResolution(game, { uids: [a2.uid, b.uid] });
    expect(game.activeResolution).toBeNull();
    expect(names(game.players[0].hand)).toEqual(["別のライブ"]);
    expect(names(game.players[0].waiting)).toEqual(["同じライブ", "同じライブ"]);
  });

  test("Tomari: the auto opponent hands over the less valuable of the two", () => {
    const a = livePlay("高スコアライブ", 5);
    const b = livePlay("低スコアライブ", 0);
    const { game, card, tomari } = tomariGame([a, b]);
    startPending(game, 0, tomari.uid, card, "enter");
    engine.advanceResolution(game, { uids: [a.uid, b.uid] });
    expect(game.activeResolution).toBeNull();
    expect(names(game.players[0].hand)).toEqual(["低スコアライブ"]);
    expect(names(game.players[0].waiting)).toEqual(["高スコアライブ"]);
  });

  test("Tomari: the human picks which card the auto opponent receives", () => {
    const game = makeGame();
    const card = fixtureCard("PL!SP-bp2-011");
    const tomari = putStage(game, 1, 1, card);
    const a = livePlay("ライブA", 3);
    const b = livePlay("ライブB", 1);
    game.players[1].waiting = [a, b];
    startPending(game, 1, tomari.uid, card, "enter");
    driveResolution(game, [
      { uids: [a.uid, b.uid] },
      { uids: [a.uid] },
    ]);
    expect(names(game.players[1].hand)).toEqual(["ライブA"]);
    expect(names(game.players[1].waiting)).toEqual(["ライブB"]);
  });
});

describe("P-020 composite comparison / set reference", () => {
  test("parser: all three P-020 abilities are fully automatic", () => {
    for (const baseNumber of ["PL!-bp8-025", "PL!N-bp3-011", "PL!N-bp8-028"]) {
      const ability = abilityOf(fixtureCard(baseNumber));
      expect(ability.supported).toBe(true);
      expect(ability.partial).toBe(false);
    }
  });

  // --- にこぷり♡女子道 PL!-bp8-025 -------------------------------------

  function nicoGame() {
    const game = makeGame();
    const card = fixtureCard("PL!-bp8-025");
    const slot = putLive(game, 0, card);
    return { game, card, slot };
  }

  test("Nico: exceeding on all three metrics scores +3", () => {
    const { game, card, slot } = nicoGame();
    const nico = putStage(game, 0, 1, makeCard({
      name: "矢澤にこ",
      hearts: [0, 3, 0, 0, 0, 2, 0],
      blade: 3,
      cost: 9,
    }));
    putStage(game, 0, 0, makeCard({
      name: "味方メンバー",
      hearts: [0, 2, 0, 0, 0, 0, 0],
      blade: 1,
      cost: 4,
    }));
    putStage(game, 1, 2, makeCard({
      name: "相手メンバー",
      hearts: [0, 4, 0, 0, 0, 0, 0],
      blade: 2,
      cost: 8,
    }));
    resolveTriggered(game, 0, slot.uid, card, "liveStart", [{ uids: [nico.uid] }], {
      triggerZone: "liveZone",
    });
    expect(slot.grantedScore ?? 0).toBe(3);
  });

  test("Nico: a tie on hearts fails only that metric (+2)", () => {
    const { game, card, slot } = nicoGame();
    const nico = putStage(game, 0, 1, makeCard({
      name: "矢澤にこ",
      hearts: [0, 3, 0, 0, 0, 2, 0],
      blade: 3,
      cost: 9,
    }));
    putStage(game, 1, 0, makeCard({
      name: "相手メンバー",
      hearts: [0, 5, 0, 0, 0, 0, 0],
      blade: 2,
      cost: 8,
    }));
    resolveTriggered(game, 0, slot.uid, card, "liveStart", [{ uids: [nico.uid] }], {
      triggerZone: "liveZone",
    });
    expect(slot.grantedScore ?? 0).toBe(2);
  });

  test("Nico: with no other member on either stage every metric is satisfied (+3)", () => {
    const { game, card, slot } = nicoGame();
    const nico = putStage(game, 0, 1, makeCard({
      name: "矢澤にこ",
      hearts: [0, 1, 0, 0, 0, 0, 0],
      blade: 1,
      cost: 2,
    }));
    resolveTriggered(game, 0, slot.uid, card, "liveStart", [{ uids: [nico.uid] }], {
      triggerZone: "liveZone",
    });
    expect(slot.grantedScore ?? 0).toBe(3);
  });

  test("Nico: metrics read current values, effect-gained hearts included", () => {
    const { game, card, slot } = nicoGame();
    // Printed heart total is 1, but +4 gained hearts make it 5, above
    // the opponent's 4; blade and cost stay below, so only +1.
    const nico = putStage(game, 0, 1, makeCard({
      name: "矢澤にこ",
      hearts: [0, 1, 0, 0, 0, 0, 0],
      blade: 1,
      cost: 2,
    }), { heartBonus: [0, 4, 0, 0, 0, 0, 0] });
    putStage(game, 1, 1, makeCard({
      name: "相手メンバー",
      hearts: [0, 4, 0, 0, 0, 0, 0],
      blade: 5,
      cost: 9,
    }));
    resolveTriggered(game, 0, slot.uid, card, "liveStart", [{ uids: [nico.uid] }], {
      triggerZone: "liveZone",
    });
    expect(slot.grantedScore ?? 0).toBe(1);
  });

  test("Nico: no 矢澤にこ on the own stage scores nothing", () => {
    const { game, card, slot } = nicoGame();
    putStage(game, 0, 1, makeCard({
      name: "別人メンバー",
      hearts: [0, 9, 0, 0, 0, 0, 0],
      blade: 9,
      cost: 9,
    }));
    resolveTriggered(game, 0, slot.uid, card, "liveStart", [], {
      triggerZone: "liveZone",
    });
    expect(slot.grantedScore ?? 0).toBe(0);
  });

  // --- ミア・テイラー PL!N-bp3-011 ---------------------------------------
  // Fixture Mia: cost 7, original blade 1, hearts 黄2・紫1.

  function miaGame() {
    const game = makeGame();
    const card = fixtureCard("PL!N-bp3-011");
    const mia = putStage(game, 0, 1, card);
    return { game, card, mia };
  }

  test("Mia: a shared heart color alone grants one blade", () => {
    const { game, card, mia } = miaGame();
    const target = putStage(game, 1, 0, makeCard({
      name: "相手メンバー",
      hearts: [0, 0, 0, 1, 0, 0, 0],
      blade: 2,
      cost: 5,
    }));
    resolveTriggered(game, 0, mia.uid, card, "enter", [{ uids: [target.uid] }], {
      triggerZone: "stage",
    });
    expect(mia.bladeBonus).toBe(1);
  });

  test("Mia: color, cost and original blade all matching stack to three blades", () => {
    const { game, card, mia } = miaGame();
    const target = putStage(game, 1, 2, makeCard({
      name: "相手メンバー",
      hearts: [0, 0, 0, 0, 0, 0, 1],
      blade: 1,
      cost: 7,
    }));
    resolveTriggered(game, 0, mia.uid, card, "enter", [{ uids: [target.uid] }], {
      triggerZone: "stage",
    });
    expect(mia.bladeBonus).toBe(3);
  });

  test("Mia: ALL hearts never count as a shared color, not even ALL with ALL", () => {
    const game = makeGame();
    const card = fixtureCard("PL!N-bp3-011");
    const mia = putStage(game, 0, 1, card, {
      heartBonus: [0, 0, 0, 0, 0, 0, 0, 1],
    });
    const target = putStage(game, 1, 0, makeCard({
      name: "相手メンバー",
      hearts: [0, 0, 0, 0, 0, 0, 0],
      blade: 2,
      cost: 5,
    }), { heartBonus: [0, 0, 0, 0, 0, 0, 0, 2] });
    resolveTriggered(game, 0, mia.uid, card, "enter", [{ uids: [target.uid] }], {
      triggerZone: "stage",
    });
    expect(mia.bladeBonus).toBe(0);
  });

  test("Mia: equal current cost alone grants one blade", () => {
    const { game, card, mia } = miaGame();
    const target = putStage(game, 1, 1, makeCard({
      name: "相手メンバー",
      hearts: [0, 1, 0, 0, 0, 0, 0],
      blade: 2,
      cost: 7,
    }));
    resolveTriggered(game, 0, mia.uid, card, "enter", [{ uids: [target.uid] }], {
      triggerZone: "stage",
    });
    expect(mia.bladeBonus).toBe(1);
  });

  test("Mia: original blade compares printed counts, ignoring current bonuses", () => {
    const { game, card, mia } = miaGame();
    // Printed blade 1 equals Mia's 1 even though a +2 bonus makes the
    // current count 3.
    const target = putStage(game, 1, 0, makeCard({
      name: "相手メンバー",
      hearts: [0, 1, 0, 0, 0, 0, 0],
      blade: 1,
      cost: 5,
    }), { bladeBonus: 2 });
    resolveTriggered(game, 0, mia.uid, card, "enter", [{ uids: [target.uid] }], {
      triggerZone: "stage",
    });
    expect(mia.bladeBonus).toBe(1);
  });

  test("Mia: equal current blade does not satisfy the original-blade match", () => {
    const { game, card, mia } = miaGame();
    // Printed blade 3 with a -2 bonus: current 1 equals Mia's current
    // 1, but the original counts differ.
    const target = putStage(game, 1, 0, makeCard({
      name: "相手メンバー",
      hearts: [0, 1, 0, 0, 0, 0, 0],
      blade: 3,
      cost: 5,
    }), { bladeBonus: -2 });
    resolveTriggered(game, 0, mia.uid, card, "enter", [{ uids: [target.uid] }], {
      triggerZone: "stage",
    });
    expect(mia.bladeBonus).toBe(0);
  });

  test("Mia: an opponent ミア・テイラー cannot be chosen", () => {
    const { game, card, mia } = miaGame();
    putStage(game, 1, 0, makeCard({
      name: "ミア・テイラー",
      hearts: [0, 0, 0, 1, 0, 0, 1],
      blade: 1,
      cost: 7,
    }));
    resolveTriggered(game, 0, mia.uid, card, "enter", [], {
      triggerZone: "stage",
    });
    expect(mia.bladeBonus).toBe(0);
  });

  // --- Dress Code PL!N-bp8-028 ------------------------------------------

  function dressGame(topCard: Card) {
    const game = makeGame();
    const card = fixtureCard("PL!N-bp8-028");
    const slot = putLive(game, 0, card);
    game.players[0].deck = [play(topCard), play(makeCard({ name: "山札2枚目" }))];
    return { game, card, slot };
  }

  function colorlessDelta(game: Game): number {
    return (game.players[0].requiredHeartDelta ?? [0, 0, 0, 0, 0, 0, 0])[0] ?? 0;
  }

  test("Dress Code: fully covered colors reduce by distinct color kinds", () => {
    const milled = makeCard({
      name: "対象メンバー",
      hearts: [0, 2, 0, 0, 0, 3, 0],
    });
    const { game, card, slot } = dressGame(milled);
    putStage(game, 0, 0, makeCard({ name: "桃持ち", hearts: [0, 1, 0, 0, 0, 0, 0] }));
    putStage(game, 0, 2, makeCard({ name: "青持ち", hearts: [0, 0, 0, 0, 0, 1, 0] }));
    resolveTriggered(game, 0, slot.uid, card, "liveStart", [], {
      triggerZone: "liveZone",
    });
    expect(names(game.players[0].waiting)).toEqual(["対象メンバー"]);
    // 桃×2 and 青×3 on the milled card still count as two color kinds.
    expect(colorlessDelta(game)).toBe(-2);
  });

  test("Dress Code: one uncovered color means no reduction at all", () => {
    const milled = makeCard({
      name: "対象メンバー",
      hearts: [0, 1, 1, 0, 0, 0, 0],
    });
    const { game, card, slot } = dressGame(milled);
    putStage(game, 0, 0, makeCard({ name: "桃持ち", hearts: [0, 1, 0, 0, 0, 0, 0] }));
    resolveTriggered(game, 0, slot.uid, card, "liveStart", [], {
      triggerZone: "liveZone",
    });
    expect(names(game.players[0].waiting)).toEqual(["対象メンバー"]);
    expect(colorlessDelta(game)).toBe(0);
  });

  test("Dress Code: a non-member card on top does nothing beyond the mill", () => {
    const milled = makeCard({
      kind: "ライブ",
      name: "対象ライブ",
      hearts: [0, 1, 0, 0, 0, 0, 0],
    });
    const { game, card, slot } = dressGame(milled);
    putStage(game, 0, 0, makeCard({ name: "桃持ち", hearts: [0, 1, 0, 0, 0, 0, 0] }));
    resolveTriggered(game, 0, slot.uid, card, "liveStart", [], {
      triggerZone: "liveZone",
    });
    expect(names(game.players[0].waiting)).toEqual(["対象ライブ"]);
    expect(colorlessDelta(game)).toBe(0);
  });

  test("Dress Code: stage coverage reads current hearts, effect-gained included", () => {
    const milled = makeCard({
      name: "対象メンバー",
      hearts: [0, 1, 0, 0, 0, 0, 0],
    });
    const { game, card, slot } = dressGame(milled);
    putStage(game, 0, 1, makeCard({
      name: "付与で桃持ち",
      hearts: [0, 0, 0, 0, 0, 0, 0],
    }), { heartBonus: [0, 1, 0, 0, 0, 0, 0] });
    resolveTriggered(game, 0, slot.uid, card, "liveStart", [], {
      triggerZone: "liveZone",
    });
    expect(colorlessDelta(game)).toBe(-1);
  });
});

describe("P-021 repetition / combined-set proportions", () => {
  test("parser: all four P-021 abilities are fully automatic", () => {
    expect(abilityOf(fixtureCard("PL!-pb2-017"), 1).supported).toBe(true);
    expect(abilityOf(fixtureCard("PL!-pb2-017"), 1).partial).toBe(false);
    expect(abilityOf(fixtureCard("PL!S-cl1-012"), 0).supported).toBe(true);
    expect(abilityOf(fixtureCard("PL!-pb2-039"), 1).supported).toBe(true);
    const natsumi = abilityOf(fixtureCard("PL!SP-bp5-009"), 0);
    expect(natsumi.supported).toBe(true);
    expect(natsumi.partial).toBe(false);
  });

  // --- 小泉花陽 PL!-pb2-017 ---------------------------------------------
  // Ability 0 (put exactly 4 Printemps members from the waiting room
  // under her) was already automatic under the specified-count rule;
  // ability 1 is the repetition procedure tested here.

  function hanayoGame(underCount: number) {
    const game = makeGame();
    const card = fixtureCard("PL!-pb2-017");
    const under = Array.from({ length: underCount }, (_, i) =>
      play(makeCard({ name: `下カード${i + 1}` })),
    );
    const member = putStage(game, 0, 1, card, { underCards: under });
    return { game, card, member, under };
  }
  const printemps = (name: string) =>
    makeCard({ name, groupName: "μ's", unitName: "Printemps" });

  test("Hanayo: placing 0 cards generates no state-change choices", () => {
    const { game, card, member } = hanayoGame(2);
    const target = putStage(game, 0, 0, printemps("対象メンバー"), { wait: true });
    const promptKinds: string[] = [];
    resolveTriggered(game, 0, member.uid, card, "liveStart", [
      (_g, prompt) => {
        promptKinds.push(prompt.kind);
        return { uids: [] };
      },
    ], { triggerZone: "stage" });
    expect(promptKinds).toEqual(["selectCards"]);
    expect(member.underCards?.length).toBe(2);
    expect(game.players[0].waiting).toEqual([]);
    expect(target.wait).toBe(true);
  });

  test("Hanayo: each placed card re-chooses the target and the branch", () => {
    const { game, card, member, under } = hanayoGame(3);
    const waitedTarget = putStage(game, 0, 0, printemps("ウェイト対象"), { wait: true });
    const activeTarget = putStage(game, 0, 2, printemps("アクティブ対象"));
    resolveTriggered(game, 0, member.uid, card, "liveStart", [
      { uids: [under[0]!.uid, under[1]!.uid] },
      { optionIndex: 0 },
      { uids: [waitedTarget.uid] },
      { optionIndex: 1 },
      { uids: [activeTarget.uid] },
    ], { triggerZone: "stage" });
    expect(names(game.players[0].waiting)).toEqual(["下カード1", "下カード2"]);
    expect(member.underCards?.length).toBe(1);
    expect(waitedTarget.wait).toBe(false);
    expect(activeTarget.wait).toBe(true);
  });

  test("Hanayo: the same member may be chosen repeatedly", () => {
    const { game, card, member, under } = hanayoGame(2);
    const target = putStage(game, 0, 0, printemps("往復対象"));
    resolveTriggered(game, 0, member.uid, card, "liveStart", [
      { uids: [under[0]!.uid, under[1]!.uid] },
      { optionIndex: 1 },
      { uids: [target.uid] },
      { optionIndex: 0 },
      { uids: [target.uid] },
    ], { triggerZone: "stage" });
    // Waited in round 1, activated again in round 2.
    expect(target.wait).toBe(false);
    expect(game.players[0].waiting.length).toBe(2);
  });

  test("Hanayo: three placed cards give three choice rounds", () => {
    const { game, card, member, under } = hanayoGame(4);
    const promptKinds: string[] = [];
    const track =
      (selection: SelectionInput): SelectionInput =>
      (_g, prompt) => {
        promptKinds.push(prompt.kind);
        return typeof selection === "function" ? selection(_g, prompt) : selection;
      };
    const selections: SelectionInput[] = [
      track({ uids: [under[0]!.uid, under[1]!.uid, under[2]!.uid] }),
    ];
    for (let i = 0; i < 3; i += 1) {
      selections.push(track({ optionIndex: 0 }), track({ uids: [member.uid] }));
    }
    resolveTriggered(game, 0, member.uid, card, "liveStart", selections, {
      triggerZone: "stage",
    });
    // 1 under-card selection + 3 rounds of (choice + member selection).
    expect(promptKinds).toEqual([
      "selectCards",
      "choice",
      "selectMembers",
      "choice",
      "selectMembers",
      "choice",
      "selectMembers",
    ]);
    expect(member.underCards?.length).toBe(1);
    expect(game.players[0].waiting.length).toBe(3);
  });

  // --- キセキヒカル PL!S-cl1-012 -----------------------------------------

  const aqoursLive = (name: string) =>
    makeCard({ kind: "ライブ", name, groupName: "Aqours" });

  function kisekiGame() {
    const game = makeGame();
    const card = fixtureCard("PL!S-cl1-012");
    const slot = putLive(game, 0, card);
    return { game, card, slot };
  }

  test("Kiseki: duplicate success copies each allow one pick of that name", () => {
    const { game, card, slot } = kisekiGame();
    game.players[0].success = [
      play(aqoursLive("青空Jumping Heart")),
      play(aqoursLive("青空Jumping Heart")),
    ];
    const w1 = play(aqoursLive("青空Jumping Heart"));
    const w2 = play(aqoursLive("青空Jumping Heart"));
    const w3 = play(aqoursLive("青空Jumping Heart"));
    const other = play(aqoursLive("恋になりたいAQUARIUM"));
    game.players[0].waiting = [w1, w2, w3, other];
    let promptMax = -1;
    resolveTriggered(game, 0, slot.uid, card, "liveStart", [
      (_g, prompt) => {
        if (prompt.kind === "selectCards") promptMax = prompt.max;
        return { uids: [w1.uid, w2.uid, w3.uid] };
      },
    ], { triggerZone: "liveZone" });
    // Two success copies cap the picks at two, in the UI and in the
    // engine; the third copy and the unmatched live stay waiting.
    expect(promptMax).toBe(2);
    expect(names(game.players[0].deck)).toEqual([
      "青空Jumping Heart",
      "青空Jumping Heart",
    ]);
    expect(game.players[0].deck[0]?.uid).toBe(w1.uid);
    expect(game.players[0].deck[1]?.uid).toBe(w2.uid);
    expect(names(game.players[0].waiting)).toEqual([
      "青空Jumping Heart",
      "恋になりたいAQUARIUM",
    ]);
  });

  test("Kiseki: the chosen order becomes the deck-top order across names", () => {
    const { game, card, slot } = kisekiGame();
    game.players[0].success = [
      play(aqoursLive("曲A")),
      play(aqoursLive("曲B")),
    ];
    const a = play(aqoursLive("曲A"));
    const b = play(aqoursLive("曲B"));
    game.players[0].waiting = [a, b];
    game.players[0].deck = [play(makeCard({ name: "既存トップ" }))];
    resolveTriggered(game, 0, slot.uid, card, "liveStart", [
      { uids: [b.uid, a.uid] },
    ], { triggerZone: "liveZone" });
    expect(game.players[0].deck.map((c) => c.uid)).toEqual([
      b.uid,
      a.uid,
      game.players[0].deck[2]!.uid,
    ]);
    expect(names(game.players[0].deck)).toEqual(["曲B", "曲A", "既存トップ"]);
    expect(game.players[0].waiting).toEqual([]);
  });

  test("Kiseki: no same-named live in the waiting room means nothing happens", () => {
    const { game, card, slot } = kisekiGame();
    game.players[0].success = [play(aqoursLive("曲A"))];
    game.players[0].waiting = [play(aqoursLive("曲X"))];
    game.players[0].deck = [play(makeCard({ name: "既存トップ" }))];
    resolveTriggered(game, 0, slot.uid, card, "liveStart", [], {
      triggerZone: "liveZone",
    });
    expect(names(game.players[0].deck)).toEqual(["既存トップ"]);
    expect(names(game.players[0].waiting)).toEqual(["曲X"]);
  });

  test("Kiseki: choosing none is allowed", () => {
    const { game, card, slot } = kisekiGame();
    game.players[0].success = [play(aqoursLive("曲A"))];
    game.players[0].waiting = [play(aqoursLive("曲A"))];
    resolveTriggered(game, 0, slot.uid, card, "liveStart", [{ uids: [] }], {
      triggerZone: "liveZone",
    });
    expect(game.players[0].deck).toEqual([]);
    expect(names(game.players[0].waiting)).toEqual(["曲A"]);
  });

  // --- 僕たちはひとつの光 PL!-pb2-039 -------------------------------------

  function bokutachiGame() {
    const game = makeGame();
    const card = fixtureCard("PL!-pb2-039");
    const slot = putLive(game, 0, card);
    return { game, card, slot };
  }
  const museMember = (name: string) => makeCard({ name, groupName: "μ's" });

  test("Bokutachi: distinct names across stage and cheer add up", () => {
    const { game, card, slot } = bokutachiGame();
    putStage(game, 0, 0, museMember("高坂穂乃果"));
    putStage(game, 0, 1, museMember("園田海未"));
    game.players[0].cheer = [
      play(museMember("絢瀬絵里")),
      // A live card revealed by cheer is not a member card.
      play(makeCard({ kind: "ライブ", name: "Snow halation", groupName: "μ's" })),
    ];
    resolveTriggered(game, 0, slot.uid, card, "liveSuccess", [], {
      triggerZone: "liveZone",
    });
    expect(slot.grantedScore ?? 0).toBe(3);
  });

  test("Bokutachi: the same name on stage and in cheer counts once", () => {
    const { game, card, slot } = bokutachiGame();
    putStage(game, 0, 0, museMember("高坂穂乃果"));
    game.players[0].cheer = [
      play(museMember("高坂穂乃果")),
      play(museMember("南ことり")),
    ];
    resolveTriggered(game, 0, slot.uid, card, "liveSuccess", [], {
      triggerZone: "liveZone",
    });
    expect(slot.grantedScore ?? 0).toBe(2);
  });

  test("Bokutachi: a multi-name cheer card designates the maximizing name", () => {
    const { game, card, slot } = bokutachiGame();
    putStage(game, 0, 0, museMember("小泉花陽"));
    game.players[0].cheer = [play(museMember("星空 凛&小泉花陽"))];
    resolveTriggered(game, 0, slot.uid, card, "liveSuccess", [], {
      triggerZone: "liveZone",
    });
    // The duo card designates 星空 凛, so stage 花陽 + cheer 凛 = 2.
    expect(slot.grantedScore ?? 0).toBe(2);
  });

  test("Bokutachi: members of other groups count for nothing", () => {
    const { game, card, slot } = bokutachiGame();
    putStage(game, 0, 0, makeCard({ name: "高海千歌", groupName: "Aqours" }));
    game.players[0].cheer = [
      play(makeCard({ name: "上原歩夢", groupName: "虹ヶ咲" })),
    ];
    resolveTriggered(game, 0, slot.uid, card, "liveSuccess", [], {
      triggerZone: "liveZone",
    });
    expect(slot.grantedScore ?? 0).toBe(0);
  });

  // --- 鬼塚夏美 PL!SP-bp5-009 ---------------------------------------------

  function natsumiGame(deckCards: ReturnType<typeof play>[]) {
    const game = makeGame();
    const card = fixtureCard("PL!SP-bp5-009");
    const member = putStage(game, 0, 1, card);
    game.players[0].deck = deckCards;
    return { game, card, member };
  }
  const deckMember = (name: string) => play(makeCard({ name }));
  const deckLive = (name: string) => play(makeCard({ name, kind: "ライブ" }));

  test("Natsumi: one round then stop — blade gained, member card does not wait her", () => {
    const { game, card, member } = natsumiGame([
      deckMember("メンバー1"),
      deckMember("メンバー2"),
    ]);
    resolveTriggered(game, 0, member.uid, card, "liveStart", [
      { yes: true },
      { yes: false },
    ], { triggerZone: "stage" });
    expect(member.bladeBonus).toBe(1);
    expect(member.wait).toBe(false);
    expect(names(game.players[0].waiting)).toEqual(["メンバー1"]);
    expect(game.players[0].deck.length).toBe(1);
  });

  test("Natsumi: milling a live card waits her, and she may keep repeating while waited", () => {
    const { game, card, member } = natsumiGame([
      deckLive("ライブ1"),
      deckMember("メンバー1"),
      deckMember("メンバー2"),
    ]);
    resolveTriggered(game, 0, member.uid, card, "liveStart", [
      { yes: true },
      { yes: true },
      { yes: true },
      { yes: false },
    ], { triggerZone: "stage" });
    expect(member.bladeBonus).toBe(2);
    expect(member.wait).toBe(true);
    expect(names(game.players[0].waiting)).toEqual(["ライブ1", "メンバー1"]);
  });

  test("Natsumi: five rounds total at most (1 + 4 repeats)", () => {
    const { game, card, member } = natsumiGame([
      deckMember("メンバー1"),
      deckMember("メンバー2"),
      deckMember("メンバー3"),
      deckMember("メンバー4"),
      deckMember("メンバー5"),
      deckMember("メンバー6"),
    ]);
    const selections: SelectionInput[] = [];
    for (let i = 0; i < 5; i += 1) {
      selections.push({ yes: true });
      if (i < 4) selections.push({ yes: true });
    }
    resolveTriggered(game, 0, member.uid, card, "liveStart", selections, {
      triggerZone: "stage",
    });
    expect(member.bladeBonus).toBe(5);
    expect(game.players[0].waiting.length).toBe(5);
    expect(game.players[0].deck.length).toBe(1);
  });

  test("Natsumi: declining a round's mill gains nothing and does not re-read the earlier card", () => {
    const { game, card, member } = natsumiGame([
      deckLive("ライブ1"),
      deckMember("メンバー1"),
      deckMember("メンバー2"),
    ]);
    resolveTriggered(game, 0, member.uid, card, "liveStart", [
      { yes: true },
      { yes: true },
      { yes: false },
      { yes: false },
    ], { triggerZone: "stage" });
    expect(member.bladeBonus).toBe(1);
    expect(member.wait).toBe(true);
    expect(names(game.players[0].waiting)).toEqual(["ライブ1"]);
    expect(game.players[0].deck.length).toBe(2);
  });

  test("Natsumi: deck-out mid-repetition interrupts with a refresh", () => {
    const { game, card, member } = natsumiGame([deckMember("メンバーA")]);
    game.players[0].waiting = [deckLive("ライブX"), deckMember("メンバーY")];
    resolveTriggered(game, 0, member.uid, card, "liveStart", [
      { yes: true },
      { yes: true },
      { yes: true },
      { yes: false },
    ], { triggerZone: "stage" });
    expect(member.bladeBonus).toBe(2);
    // 3 cards total are conserved: 2 milled into the waiting room
    // across the refresh, the rest back in the deck.
    expect(game.players[0].waiting.length).toBe(1);
    expect(game.players[0].deck.length).toBe(2);
  });
});

describe("P-022 special cost shapes (play-cost wait / discard-or-return)", () => {
  test("parser: both P-022 abilities are fully automatic", () => {
    const kotori = abilityOf(fixtureCard("PL!-pb2-012"), 0);
    expect(kotori.supported).toBe(true);
    expect(kotori.partial).toBe(false);
    expect(kotori.constantEffects).toEqual([
      {
        kind: "optionalPlayCost",
        mode: "waitDistinctRef",
        ref: "Printemps",
        count: 2,
        amount: 2,
      },
    ]);
    const wien = abilityOf(fixtureCard("PL!SP-pb2-010"), 0);
    expect(wien.supported).toBe(true);
    expect(wien.partial).toBe(false);
    expect(wien.steps).toEqual([
      { type: "discardOrEnergyReturn", discard: 1, energy: 1 },
    ]);
  });

  // --- 南 ことり PL!-pb2-012 -------------------------------------------
  // 【常時】プレイする際、名前の異なる『Printemps』メンバー2人をウェイトに
  // してもよい。そうしたときコスト-2。すでにウェイトのメンバーは対象に
  // 選べず2人に数えない (user ruling); バトンタッチ元も対象に含めてよい
  // (Q320). The reduction stacks with the baton reduction.

  const printempsMember = (name: string) =>
    makeCard({ name, groupName: "μ's", unitName: "Printemps" });

  function kotoriGame() {
    const game = makeGame();
    const kotori = fixtureCard("PL!-pb2-012");
    const entry = play(kotori);
    game.players[0].hand = [entry];
    return { game, kotori, entry };
  }
  const waitedEnergy = (game: Game) =>
    game.players[0].energy.filter((e) => e.wait).length;

  test("Kotori: waiting two differently-named Printemps members reduces the cost by 2", () => {
    const { game, entry } = kotoriGame();
    const a = putStage(game, 0, 0, printempsMember("高坂穂乃果"));
    const b = putStage(game, 0, 2, printempsMember("園田海未"));
    putEnergy(game, 0, 11);
    engine.playMember(game, 0, entry.uid, 1, false, {
      optionalCost: true,
      optionalWaitUids: [a.uid, b.uid],
    });
    expect(a.wait).toBe(true);
    expect(b.wait).toBe(true);
    // 13 - 2 = 11 energy paid.
    expect(waitedEnergy(game)).toBe(11);
    expect(game.players[0].stage[1]?.card.name).toBe("南 ことり");
    expect(game.log.join("\n")).toContain("コスト-2");
  });

  test("Kotori: an already-waited member cannot be chosen and does not count", () => {
    const { game, entry } = kotoriGame();
    const a = putStage(game, 0, 0, printempsMember("高坂穂乃果"), { wait: true });
    const b = putStage(game, 0, 2, printempsMember("園田海未"));
    putEnergy(game, 0, 13);
    expect(() =>
      engine.playMember(game, 0, entry.uid, 1, false, {
        optionalCost: true,
        optionalWaitUids: [a.uid, b.uid],
      }),
    ).toThrow(/すでにウェイト状態/);
    // Nothing was waited or paid by the failed attempt.
    expect(b.wait).toBe(false);
    expect(waitedEnergy(game)).toBe(0);
    expect(game.players[0].hand.length).toBe(1);
    // Choosing only one member is not enough either.
    expect(() =>
      engine.playMember(game, 0, entry.uid, 1, false, {
        optionalCost: true,
        optionalWaitUids: [b.uid],
      }),
    ).toThrow(/名前の異なる/);
  });

  test("Kotori: two members without distinct names do not satisfy the cost", () => {
    const { game, entry } = kotoriGame();
    const a = putStage(game, 0, 0, printempsMember("高坂穂乃果"));
    const b = putStage(game, 0, 2, printempsMember("高坂穂乃果"));
    putEnergy(game, 0, 13);
    expect(() =>
      engine.playMember(game, 0, entry.uid, 1, false, {
        optionalCost: true,
        optionalWaitUids: [a.uid, b.uid],
      }),
    ).toThrow(/名前の異なる/);
    expect(a.wait).toBe(false);
    expect(b.wait).toBe(false);
  });

  test("Kotori: a non-Printemps member cannot be chosen", () => {
    const { game, entry } = kotoriGame();
    const a = putStage(game, 0, 0, printempsMember("高坂穂乃果"));
    const other = putStage(
      game,
      0,
      2,
      makeCard({ name: "高海千歌", groupName: "Aqours", unitName: "CYaRon！" }),
    );
    putEnergy(game, 0, 13);
    expect(() =>
      engine.playMember(game, 0, entry.uid, 1, false, {
        optionalCost: true,
        optionalWaitUids: [a.uid, other.uid],
      }),
    ).toThrow(/『Printemps』メンバーではありません/);
  });

  test("Kotori: the baton source may be one of the two waited members (Q320)", () => {
    const { game, entry } = kotoriGame();
    const sourceMember = putStage(game, 0, 0, printempsMember("高坂穂乃果"), {
      enteredTurn: 0,
    });
    const other = putStage(game, 0, 2, printempsMember("園田海未"));
    // (13 - 2) - baton reduction 4 (the source's cost) = 7.
    putEnergy(game, 0, 7);
    engine.playMember(game, 0, entry.uid, 0, true, {
      optionalCost: true,
      optionalWaitUids: [sourceMember.uid, other.uid],
    });
    expect(game.players[0].stage[0]?.card.name).toBe("南 ことり");
    expect(names(game.players[0].waiting)).toEqual(["高坂穂乃果"]);
    expect(other.wait).toBe(true);
    expect(waitedEnergy(game)).toBe(7);
  });

  test("Kotori: without the optional cost the full cost is paid", () => {
    const { game, entry } = kotoriGame();
    const a = putStage(game, 0, 0, printempsMember("高坂穂乃果"));
    putEnergy(game, 0, 13);
    engine.playMember(game, 0, entry.uid, 1, false);
    expect(a.wait).toBe(false);
    expect(waitedEnergy(game)).toBe(13);
  });

  // --- ウィーン・マルガレーテ PL!SP-pb2-010 ------------------------------
  // 【ライブ開始時】手札を1枚控え室に置かないかぎり、自分のエネルギー1枚を
  // エネルギーデッキに置く。手札0枚なら必ずエネルギーを戻す (Q262);
  // 戻すエネルギーはアクティブ/ウェイトを問わず自分で選ぶ (user ruling);
  // エネルギーが0枚なら戻す処理は行われない。

  function wienGame(handCount: number) {
    const game = makeGame();
    const card = fixtureCard("PL!SP-pb2-010");
    const member = putStage(game, 0, 1, card);
    const hand = Array.from({ length: handCount }, (_, i) =>
      play(makeCard({ name: `手札${i + 1}` })),
    );
    game.players[0].hand = [...hand];
    return { game, card, member, hand };
  }
  const energyStates = (game: Game) => ({
    active: game.players[0].energy.filter((e) => !e.wait).length,
    waited: game.players[0].energy.filter((e) => e.wait).length,
    deck: game.players[0].energyDeck.length,
  });

  test("Wien: discarding a hand card avoids the energy return", () => {
    const { game, card, member, hand } = wienGame(2);
    putEnergy(game, 0, 3);
    const prompts: string[] = [];
    const track =
      (selection: SelectionInput): SelectionInput =>
      (_g, prompt) => {
        prompts.push(prompt.kind);
        return typeof selection === "function"
          ? selection(_g, prompt)
          : selection;
      };
    resolveTriggered(game, 0, member.uid, card, "liveStart", [
      track({ yes: true }),
      track({ uids: [hand[0]!.uid] }),
    ], { triggerZone: "stage" });
    expect(prompts).toEqual(["optional", "selectCards"]);
    expect(names(game.players[0].waiting)).toEqual(["手札1"]);
    expect(game.players[0].hand.length).toBe(1);
    expect(energyStates(game)).toEqual({ active: 3, waited: 0, deck: 0 });
  });

  test("Wien: declining the discard returns an active energy when chosen", () => {
    const { game, card, member } = wienGame(2);
    putEnergy(game, 0, 2);
    putEnergy(game, 0, 1, true);
    resolveTriggered(game, 0, member.uid, card, "liveStart", [
      { yes: false },
      { optionIndex: 0 },
    ], { triggerZone: "stage" });
    expect(energyStates(game)).toEqual({ active: 1, waited: 1, deck: 1 });
    expect(game.players[0].hand.length).toBe(2);
  });

  test("Wien: declining the discard returns a waited energy when chosen", () => {
    const { game, card, member } = wienGame(2);
    putEnergy(game, 0, 2);
    putEnergy(game, 0, 1, true);
    resolveTriggered(game, 0, member.uid, card, "liveStart", [
      { yes: false },
      { optionIndex: 1 },
    ], { triggerZone: "stage" });
    expect(energyStates(game)).toEqual({ active: 2, waited: 0, deck: 1 });
    expect(game.players[0].hand.length).toBe(2);
  });

  test("Wien: an empty hand forces the return without the discard choice (Q262)", () => {
    const { game, card, member } = wienGame(0);
    putEnergy(game, 0, 2);
    putEnergy(game, 0, 1, true);
    const prompts: string[] = [];
    resolveTriggered(game, 0, member.uid, card, "liveStart", [
      (_g, prompt) => {
        prompts.push(prompt.kind);
        return { optionIndex: 1 };
      },
    ], { triggerZone: "stage" });
    // No optional (discard-or-not) prompt: only the energy-state choice.
    expect(prompts).toEqual(["choice"]);
    expect(energyStates(game)).toEqual({ active: 2, waited: 0, deck: 1 });
  });

  test("Wien: with a single energy state the return needs no state choice", () => {
    const { game, card, member } = wienGame(1);
    putEnergy(game, 0, 2);
    resolveTriggered(game, 0, member.uid, card, "liveStart", [
      { yes: false },
    ], { triggerZone: "stage" });
    expect(energyStates(game)).toEqual({ active: 1, waited: 0, deck: 1 });
  });

  test("Wien: with no energy the return does nothing", () => {
    const { game, card, member } = wienGame(1);
    resolveTriggered(game, 0, member.uid, card, "liveStart", [
      { yes: false },
    ], { triggerZone: "stage" });
    expect(energyStates(game)).toEqual({ active: 0, waited: 0, deck: 0 });
    expect(game.players[0].hand.length).toBe(1);
    expect(game.players[0].waiting).toEqual([]);
  });
});
