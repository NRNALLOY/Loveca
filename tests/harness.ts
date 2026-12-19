// Minimal scenario harness over the engine already exported for tests.
//
// The solo-play engine intentionally stays in client/src/App.tsx for now;
// this file only constructs plain game states and drives the existing
// soloEngineForTest surface. It is not imported by production code.

import { soloEngineForTest } from "../client/src/App";
import {
  parseCardAbilities,
  type AbilityTrigger,
  type EffectStep,
} from "../client/src/abilityParser";
import type { CatalogFixture } from "./classification";
import catalogJson from "./fixtures/catalog.json";

export const engine = soloEngineForTest;
export type Game = Parameters<typeof engine.pendingList>[0];
export type Player = Game["players"][number];
export type PlayCard = Player["hand"][number];
export type Card = PlayCard["card"];
export type StageMember = NonNullable<Player["stage"][number]>;
export type LiveSlot = Player["liveZone"][number];
export type Pending = ReturnType<typeof engine.pendingList>[number];
export type Prompt = NonNullable<ReturnType<typeof engine.getCurrentPrompt>>;
export type Selection = NonNullable<
  Parameters<typeof engine.advanceResolution>[1]
>;
export type ResolutionContext = NonNullable<Game["activeResolution"]>["context"];

const catalog = catalogJson as unknown as CatalogFixture;
let cardSeq = 0;
let uidSeq = 1000;

export function nextTestUid(): number {
  uidSeq += 1;
  return uidSeq;
}

export function makeCard(overrides: Partial<Card> = {}): Card {
  cardSeq += 1;
  const kind = overrides.kind ?? "メンバー";
  const cost = overrides.cost === undefined ? (kind === "メンバー" ? 4 : null) : overrides.cost;
  const baseNumber = overrides.baseNumber ?? `TEST-${String(cardSeq).padStart(3, "0")}`;
  return {
    id: 900000 + cardSeq,
    cardNumber: `${baseNumber}-N`,
    baseNumber,
    name: `テスト${cardSeq}`,
    kind,
    rare: "N",
    expansion: "TEST",
    expansionName: "テスト",
    color: "",
    costText: cost === null ? "-" : String(cost),
    cost,
    blade: kind === "メンバー" ? 1 : null,
    bladeHeart: "-",
    hearts: [0, 0, 0, 0, 0, 0, 0],
    heartText: "",
    text: "",
    picture: "",
    groupName: "Aqours",
    unitName: "",
    liveScore: kind === "ライブ" ? 1 : null,
    tags: [],
    refs: [],
    points: 0,
    ...overrides,
  };
}

export function fixtureCard(baseNumber: string): Card {
  const found = catalog.cards.find((card) => card.baseNumber === baseNumber);
  if (!found) throw new Error(`fixture card not found: ${baseNumber}`);
  return makeCard({
    ...found,
    rare: found.cardNumber.split("-").at(-1) ?? "",
    expansion: "FIXTURE",
    expansionName: "fixture",
    color: "",
    heartText: "",
    picture: "",
    tags: [],
    refs: [],
    points: 0,
  });
}

export function play(card: Card, uid = nextTestUid()): PlayCard {
  return { uid, card };
}

export function makePlayer(overrides: Partial<Player> = {}): Player {
  return {
    deckName: "test",
    deck: [],
    hand: [],
    stage: [null, null, null],
    energyDeck: [],
    energy: [],
    liveZone: [],
    cheer: [],
    waiting: [],
    success: [],
    heartBonus: [0, 0, 0, 0, 0, 0, 0],
    scoreBonus: 0,
    perfResult: null,
    perfScore: null,
    cheerDrawnIcons: 0,
    usedAbilities: {},
    enteredCountThisTurn: 0,
    enteredRefsThisTurn: [],
    ...overrides,
  };
}

export function makeGame(overrides: Partial<Game> = {}): Game {
  return {
    config: { myDeckId: 1, oppDeckId: 2 },
    players: [makePlayer(), makePlayer()],
    first: 0,
    turn: 1,
    phase: "normal",
    actor: 0,
    perfStep: "reveal",
    judgment: null,
    winner: null,
    bladeHeartMissing: false,
    log: [],
    pendingAbilities: [],
    activeResolution: null,
    abilitySeq: 0,
    deferredAuto: [],
    turnHistory: [],
    ...overrides,
  };
}

export function putStage(
  game: Game,
  side: 0 | 1,
  area: number,
  card: Card,
  overrides: Partial<StageMember> = {},
): StageMember {
  const member: StageMember = {
    uid: nextTestUid(),
    card,
    wait: false,
    enteredTurn: game.turn,
    heartBonus: [0, 0, 0, 0, 0, 0, 0],
    bladeBonus: 0,
    underEnergy: [],
    underCards: [],
    ...overrides,
  };
  game.players[side].stage[area] = member;
  return member;
}

export function putLive(
  game: Game,
  side: 0 | 1,
  card: Card,
  overrides: Partial<LiveSlot> = {},
): LiveSlot {
  const slot: LiveSlot = {
    uid: nextTestUid(),
    card,
    faceUp: true,
    ...overrides,
  };
  game.players[side].liveZone.push(slot);
  return slot;
}

export function putEnergy(
  game: Game,
  side: 0 | 1,
  count: number,
  wait = false,
): Player["energy"] {
  const slots = Array.from({ length: count }, () => {
    const card = makeCard({ kind: "エネルギー", name: "エネルギー" });
    return { uid: nextTestUid(), card, wait };
  });
  game.players[side].energy.push(...slots);
  return slots;
}

export function names(cards: Array<{ card: Card }>): string[] {
  return cards.map((entry) => entry.card.name);
}

export type SelectionInput =
  | Selection
  | ((game: Game, prompt: Prompt) => Selection);

function takeSelection(
  game: Game,
  prompt: Prompt,
  selections: SelectionInput[],
): Selection {
  const next = selections.shift();
  if (!next) {
    throw new Error(
      `selection exhausted at prompt ${prompt.kind}; log:\n${game.log.join("\n")}`,
    );
  }
  return typeof next === "function" ? next(game, prompt) : next;
}

export function driveResolution(
  game: Game,
  selections: SelectionInput[] = [],
): Prompt[] {
  const prompts: Prompt[] = [];
  const queue = [...selections];
  for (let guard = 0; guard < 100 && game.activeResolution; guard += 1) {
    const prompt = engine.getCurrentPrompt(game);
    if (!prompt) {
      engine.advanceResolution(game);
      continue;
    }
    prompts.push(prompt);
    engine.advanceResolution(game, takeSelection(game, prompt, queue));
  }
  if (game.activeResolution) throw new Error("resolution did not finish");
  if (queue.length > 0) {
    throw new Error(`unused selections: ${queue.length}; log:\n${game.log.join("\n")}`);
  }
  return prompts;
}

export function resolveTriggered(
  game: Game,
  side: 0 | 1,
  sourceUid: number,
  sourceCard: Card,
  trigger: AbilityTrigger,
  selections: SelectionInput[] = [],
  context: Pending["context"] = {},
): Pending | null {
  const before = new Set(engine.pendingList(game).map((pending) => pending.id));
  engine.enqueueTriggeredAbilities(game, side, sourceUid, sourceCard, trigger, context);
  const pending = engine
    .pendingList(game)
    .find((item) => !before.has(item.id) && item.sourceUid === sourceUid);
  if (!pending) return null;
  engine.startResolution(game, pending);
  driveResolution(game, selections);
  return pending;
}

export function resolveActivated(
  game: Game,
  side: 0 | 1,
  sourceUid: number,
  sourceCard: Card,
  zone: "stage" | "hand" | "waiting",
  selections: SelectionInput[] = [],
  abilityIndex = 0,
): Prompt[] {
  engine.startActivatedAbility(game, side, sourceUid, sourceCard, zone, abilityIndex);
  return driveResolution(game, selections);
}

const CAPTURE_REASON = "__verification_capture__";

/**
 * Execute structured steps directly and stop before a capture step so the
 * resolution context (lastActions / discarded / milled / previousActionDone)
 * can be asserted. Parser coverage is fixed separately by the snapshot.
 */
export function runSteps(
  game: Game,
  side: 0 | 1,
  sourceUid: number,
  sourceCard: Card,
  steps: EffectStep[],
  selections: SelectionInput[] = [],
  context: Partial<ResolutionContext> = {},
  trigger: AbilityTrigger = "enter",
): ResolutionContext {
  game.activeResolution = {
    pendingId: 999999,
    side,
    sourceUid,
    sourceCard,
    abilityIndex: -1,
    trigger,
    stage: "steps",
    steps: [...steps, { type: "manual", reason: CAPTURE_REASON }],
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
      grantedSteps: steps,
      grantedLabel: "verification steps",
      ...context,
    },
    markedUsed: true,
  };
  const queue = [...selections];
  engine.advanceResolution(game);
  for (let guard = 0; guard < 100 && game.activeResolution; guard += 1) {
    const prompt = engine.getCurrentPrompt(game);
    if (!prompt) {
      engine.advanceResolution(game);
      continue;
    }
    if (prompt.kind === "manual" && prompt.reason === CAPTURE_REASON) {
      const captured = game.activeResolution.context;
      game.activeResolution = null;
      if (queue.length > 0) throw new Error(`unused selections: ${queue.length}`);
      return captured;
    }
    engine.advanceResolution(game, takeSelection(game, prompt, queue));
  }
  throw new Error(`capture step was not reached; log:\n${game.log.join("\n")}`);
}

export function actionSummary(context: ResolutionContext) {
  return context.lastActions.map((action) => ({
    kind: action.kind,
    side: action.side,
    from: action.from,
    to: action.to,
    requested: action.requested,
    done: action.done,
    cards: names(action.cards ?? []),
    members: (action.members ?? []).map((member) => member.card.name),
  }));
}

export function abilityOf(card: Card, index = 0) {
  const ability = parseCardAbilities(card)[index];
  if (!ability) throw new Error(`ability ${index} not found for ${card.baseNumber}`);
  return ability;
}

export function pendingSummary(game: Game) {
  return engine.pendingList(game).map((pending) => ({
    side: pending.side,
    source: pending.sourceCard.name,
    trigger: pending.trigger,
    abilityIndex: pending.abilityIndex,
  }));
}
