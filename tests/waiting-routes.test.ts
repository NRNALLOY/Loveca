// Waiting-room movement side effects, frozen route by route.
//
// These tests intentionally record the current differences between routes
// (recorded action, legacy context arrays, auto-event triggers, and log
// wording). A future consolidation may unify them, but only by deliberately
// updating this baseline—not by silently changing one route.

import { describe, expect, test} from "bun:test";
import {
actionSummary,
engine,
makeCard,
makeGame,
names,
pendingSummary,
play,
putEnergy,
putLive,
putStage,
resolveActivated,
runSteps,
type Game,
} from "./harness";

const HAND_WATCHER =
"【自動】自分の手札からカードが1枚以上控え室に置かれるたび、カードを1枚引く。";
const WAITING_WATCHER =
"【自動】自分のメインフェイズの間、自分のカードが1枚以上いずれかの領域から控え室に置かれるたび、カードを1枚引く。";
const DECK_SELF_WATCHER =
"【自動】このカードがデッキから控え室に置かれたとき、カードを1枚引く。";
const CHEER_MOVED_WATCHER =
"【自動】エールによって公開された自分のカードが、自分のカードの効果によっていずれかの領域に移動したとき、カードを1枚引く。";
const LEAVE_WATCHER =
"【自動】このメンバーがステージから控え室に置かれたとき、カードを1枚引く。";
const LIVE_ZONE_WATCHER =
"【自動】『Aqours』のライブカードが自分のライブカード置き場から控え室に置かれたとき、カードを1枚引く。";

function sourceStage(game: Game, name = "発生源") {
const card = makeCard({ name});
const member = putStage(game, 0, 1, card);
return { card, member};
}

function addWatchers(game: Game) {
putStage(game, 0, 0, makeCard({ name: "手札監視", text: HAND_WATCHER}));
putStage(game, 0, 2, makeCard({ name: "控え室監視", text: WAITING_WATCHER}));
}

function logText(game: Game): string {
return game.log.join("\n");
}

describe("waiting-room routes: hand discard", () => {
test("discard records the action, legacy context, both triggers, and names in the log", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
addWatchers(game);
const discarded = play(makeCard({ name: "捨てるライブ", kind: "ライブ"}));
const kept = play(makeCard({ name: "残る"}));
game.players[0].hand = [discarded, kept];

const context = runSteps(
game,
0,
member.uid,
card,
[{ type: "discard", count: 1}],
[{ uids: [discarded.uid]}],
);

expect(names(game.players[0].hand)).toEqual(["残る"]);
expect(names(game.players[0].waiting)).toEqual(["捨てるライブ"]);
expect(names(context.discarded)).toEqual(["捨てるライブ"]);
expect(actionSummary(context)).toEqual([
{
kind: "discard",
side: 0,
from: "hand",
to: "waiting",
requested: 1,
done: true,
cards: ["捨てるライブ"],
members: [],
},
]);
expect(context.previousActionDone).toBe(true);
expect(pendingSummary(game).map((pending) => pending.source)).toEqual([
"手札監視",
"控え室監視",
]);
expect(logText(game)).toContain("手札1枚（捨てるライブ）を控え室に置いた");
});

test("cost discard is included in the same recorded to-waiting set", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
const costCard = play(makeCard({ name: "コストライブ", kind: "ライブ"}));
game.players[0].hand = [costCard];

const context = runSteps(
game,
0,
member.uid,
card,
[
{ type: "discard", count: 1, isCost: true},
{
type: "conditional",
condition: {
type: "lastSet",
source: "toWaiting",
mode: "any",
filter: { kind: "ライブ"},
},
steps: [{ type: "score", amount: 2}],
},
],
[{ uids: [costCard.uid]}],
);

expect(game.players[0].scoreBonus).toBe(2);
expect(actionSummary(context)[0]).toMatchObject({
kind: "discard",
from: "hand",
to: "waiting",
done: true,
cards: ["コストライブ"],
});
});

test("zero up-to discard records a failed action without triggers or a discard log", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
addWatchers(game);
const hand = play(makeCard({ name: "手札"}));
game.players[0].hand = [hand];
const logStart = game.log.length;

const context = runSteps(
game,
0,
member.uid,
card,
[{ type: "discard", count: 1, upTo: true}],
[{ uids: []}],
);

expect(names(game.players[0].hand)).toEqual(["手札"]);
expect(game.players[0].waiting).toEqual([]);
expect(context.discarded).toEqual([]);
expect(actionSummary(context)).toEqual([
{
kind: "discard",
side: 0,
from: "hand",
to: "waiting",
requested: 1,
done: false,
cards: [],
members: [],
},
]);
expect(pendingSummary(game)).toEqual([]);
expect(game.log.slice(logStart).join("\n")).not.toContain("控え室に置いた");
});

test("exact discard below the specified number performs no partial discard", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
addWatchers(game);
const hand = play(makeCard({ name: "1枚だけ"}));
game.players[0].hand = [hand];

const context = runSteps(
game,
0,
member.uid,
card,
[{ type: "discard", count: 2, exact: true}],
);

expect(names(game.players[0].hand)).toEqual(["1枚だけ"]);
expect(game.players[0].waiting).toEqual([]);
expect(actionSummary(context)[0]).toMatchObject({
kind: "discard",
requested: 2,
done: false,
cards: [],
});
expect(pendingSummary(game)).toEqual([]);
expect(logText(game)).toContain("手札を2枚控え室に置けないため、行わなかった");
});

test("discardToHandSize own side matches discard; opponent side does not fill legacy discarded", () => {
const own = makeGame();
const ownSource = sourceStage(own);
addWatchers(own);
const ownCards = ["A", "B", "C", "D"].map((name) =>
play(makeCard({ name})),
);
own.players[0].hand = ownCards;
const ownContext = runSteps(
own,
0,
ownSource.member.uid,
ownSource.card,
[{ type: "discardToHandSize", size: 3, side: "self"}],
[{ uids: [ownCards[0]!.uid]}],
);
expect(names(ownContext.discarded)).toEqual(["A"]);
expect(actionSummary(ownContext)[0]).toMatchObject({
kind: "discard",
side: 0,
requested: 1,
done: true,
});
expect(pendingSummary(own).map((pending) => pending.source)).toEqual([
"手札監視",
"控え室監視",
]);
expect(logText(own)).toContain("手札が3枚になるまで1枚（A）を控え室に置いた");

const oppGame = makeGame();
const oppSource = sourceStage(oppGame);
putStage(
oppGame,
1,
0,
makeCard({ name: "相手手札監視", text: HAND_WATCHER}),
);
const oppCards = ["相手A", "相手B", "相手C", "相手D"].map((name) =>
play(makeCard({ name})),
);
oppGame.players[1].hand = oppCards;
const oppContext = runSteps(
oppGame,
0,
oppSource.member.uid,
oppSource.card,
[{ type: "discardToHandSize", size: 3, side: "opp"}],
);
expect(names(oppGame.players[1].waiting)).toEqual(["相手A"]);
expect(oppContext.discarded).toEqual([]);
expect(actionSummary(oppContext)[0]).toMatchObject({
kind: "discard",
side: 1,
requested: 1,
done: true,
cards: ["相手A"],
});
expect(pendingSummary(oppGame).map((pending) => pending.source)).toEqual([
"相手手札監視",
]);
});

test("discardAllHand records all cards and fires both hand triggers", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
addWatchers(game);
game.players[0].hand = [
play(makeCard({ name: "全A"})),
play(makeCard({ name: "全B", kind: "ライブ"})),
];

const context = runSteps(game, 0, member.uid, card, [
{ type: "discardAllHand"},
]);

expect(names(game.players[0].waiting)).toEqual(["全A", "全B"]);
expect(names(context.discarded)).toEqual(["全A", "全B"]);
expect(actionSummary(context)).toEqual([
{
kind: "discard",
side: 0,
from: "hand",
to: "waiting",
requested: undefined,
done: true,
cards: ["全A", "全B"],
members: [],
},
]);
expect(pendingSummary(game).map((pending) => pending.source)).toEqual([
"手札監視",
"控え室監視",
]);
expect(logText(game)).toContain("手札2枚をすべて控え室に置いた");
});

test("opponent discard records side=opp but only fires the opponent hand trigger", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
addWatchers(game);
putStage(
game,
1,
0,
makeCard({ name: "相手手札監視", text: HAND_WATCHER}),
);
putStage(
game,
1,
2,
makeCard({ name: "相手控え室監視", text: WAITING_WATCHER}),
);
const target = play(makeCard({ name: "相手の手札"}));
game.players[1].hand = [target];

const context = runSteps(
game,
0,
member.uid,
card,
[{ type: "discard", count: 1, side: "opp"}],
);

expect(names(game.players[1].waiting)).toEqual(["相手の手札"]);
expect(names(context.discarded)).toEqual(["相手の手札"]);
expect(actionSummary(context)[0]).toMatchObject({
kind: "discard",
side: 1,
from: "hand",
to: "waiting",
done: true,
});
// Current route: handDiscarded fires for the opponent, cardToWaiting
// does not. The opponent waiting watcher also requires the opponent to
// be the actor in their main phase.
expect(pendingSummary(game).map((pending) => pending.source)).toEqual([
"相手手札監視",
]);
expect(logText(game)).toContain("相手（後攻）は手札1枚（相手の手札）を控え室に置いた");
});

test("oppDiscardOrGrantScore records the discard but does not fill legacy discarded or cardToWaiting", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
putStage(
game,
1,
0,
makeCard({ name: "相手手札監視", text: HAND_WATCHER}),
);
const live = play(
makeCard({
name: "相手ライブ",
kind: "ライブ",
liveScore: 0,
hearts: [9, 0, 0, 0, 0, 0, 0],
}),
);
game.players[1].hand = [live];

const context = runSteps(game, 0, member.uid, card, [
{ type: "oppDiscardOrGrantScore", amount: 1},
]);

expect(names(game.players[1].waiting)).toEqual(["相手ライブ"]);
expect(context.discarded).toEqual([]);
expect(actionSummary(context)[0]).toMatchObject({
kind: "discard",
side: 1,
from: "hand",
to: "waiting",
requested: 1,
done: true,
cards: ["相手ライブ"],
});
expect(pendingSummary(game).map((pending) => pending.source)).toEqual([
"相手手札監視",
]);
expect(logText(game)).toContain("相手の判断");
expect(logText(game)).toContain("→ 捨てる");
expect(logText(game)).toContain("相手は手札の「相手ライブ」を控え室に置いた");
});

test("selfHandToWaiting records the discard but fires neither hand trigger", () => {
const game = makeGame();
addWatchers(game);
const self = play(
makeCard({
name: "手札の自身",
text: "【起動】このカードを手札から控え室に置く：カードを1枚引く。この能力は、このカードが手札にある場合のみ起動できる。",
}),
);
const drawn = play(makeCard({ name: "引くカード"}));
game.players[0].hand = [self];
game.players[0].deck = [drawn];

resolveActivated(game, 0, self.uid, self.card, "hand");

expect(names(game.players[0].waiting)).toEqual(["手札の自身"]);
expect(names(game.players[0].hand)).toEqual(["引くカード"]);
expect(pendingSummary(game)).toEqual([]);
expect(logText(game)).toContain("手札の自身を手札から控え室に置いた");
});
});

describe("waiting-room routes: deck mill and peek rest", () => {
test("mill records milled cards and fires deck-self plus card-to-waiting triggers", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
putStage(game, 0, 2, makeCard({ name: "控え室監視", text: WAITING_WATCHER}));
const watched = play(makeCard({ name: "デッキ監視", text: DECK_SELF_WATCHER}));
const live = play(makeCard({ name: "ミルライブ", kind: "ライブ"}));
const rest = play(makeCard({ name: "残り"}));
game.players[0].deck = [watched, live, rest];

const context = runSteps(game, 0, member.uid, card, [
{ type: "mill", count: 2},
]);

expect(names(game.players[0].waiting)).toEqual(["デッキ監視", "ミルライブ"]);
expect(names(game.players[0].deck)).toEqual(["残り"]);
expect(names(context.milled)).toEqual(["デッキ監視", "ミルライブ"]);
expect(actionSummary(context)).toEqual([
{
kind: "mill",
side: 0,
from: "deck",
to: "waiting",
requested: 2,
done: true,
cards: ["デッキ監視", "ミルライブ"],
members: [],
},
]);
expect(pendingSummary(game).map((pending) => pending.source)).toEqual([
"デッキ監視",
"控え室監視",
]);
expect(logText(game)).toContain(
"デッキの上から2枚（デッキ監視、ミルライブ）を控え室に置いた",
);
});

test("mill with no cards records done=false and fires nothing", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
addWatchers(game);

const context = runSteps(game, 0, member.uid, card, [
{ type: "mill", count: 3},
]);

expect(context.milled).toEqual([]);
expect(actionSummary(context)[0]).toMatchObject({
kind: "mill",
requested: 3,
done: false,
cards: [],
});
expect(context.previousActionDone).toBe(false);
expect(pendingSummary(game)).toEqual([]);
expect(logText(game)).toContain("デッキの上から0枚（なし）を控え室に置いた");
});

test("peek search rest has no recorded action but fires deck/waiting triggers", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
putStage(game, 0, 2, makeCard({ name: "控え室監視", text: WAITING_WATCHER}));
const picked = play(makeCard({ name: "拾う"}));
const watchedRest = play(
makeCard({ name: "残りデッキ監視", text: DECK_SELF_WATCHER}),
);
const rest = play(makeCard({ name: "残りライブ", kind: "ライブ"}));
const below = play(makeCard({ name: "下"}));
game.players[0].deck = [picked, watchedRest, rest, below];

const context = runSteps(
game,
0,
member.uid,
card,
[
{
type: "peek",
count: 3,
action: "search",
pickCount: 1,
optionalPick: false,
},
],
[{ uids: [picked.uid]}],
);

expect(names(game.players[0].hand)).toEqual(["拾う"]);
expect(names(game.players[0].waiting)).toEqual([
"残りデッキ監視",
"残りライブ",
]);
expect(names(game.players[0].deck)).toEqual(["下"]);
expect(names(context.recovered)).toEqual(["拾う"]);
expect(context.discarded).toEqual([]);
expect(context.milled).toEqual([]);
expect(actionSummary(context)).toEqual([]);
expect(context.previousActionDone).toBeUndefined();
expect(pendingSummary(game)).toEqual([
{ abilityIndex: 0, side: 0, source: "残りデッキ監視", trigger: "autoEvent"},
{ abilityIndex: 0, side: 0, source: "控え室監視", trigger: "autoEvent"},
]);
expect(logText(game)).toContain(
"デッキ上3枚を見て、「拾う」を手札に加え、残り2枚を控え室に置いた",
);
});

test("peek reorder rest goes to waiting and fires deck/waiting triggers", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
putStage(game, 0, 2, makeCard({ name: "控え室監視", text: WAITING_WATCHER}));
const top = play(makeCard({ name: "上へ"}));
const rest = play(makeCard({ name: "控え室へ", text: DECK_SELF_WATCHER}));
game.players[0].deck = [rest, top];

const context = runSteps(
game,
0,
member.uid,
card,
[
{
type: "peek",
count: 2,
action: "reorderTop",
pickCount: 1,
optionalPick: false,
},
],
[{ uids: [top.uid]}],
);

expect(names(game.players[0].deck)).toEqual(["上へ"]);
expect(names(game.players[0].waiting)).toEqual(["控え室へ"]);
expect(actionSummary(context)).toEqual([]);
expect(pendingSummary(game)).toEqual([
{ abilityIndex: 0, side: 0, source: "控え室へ", trigger: "autoEvent"},
{ abilityIndex: 0, side: 0, source: "控え室監視", trigger: "autoEvent"},
]);
expect(logText(game)).toContain("デッキ上2枚を見て処理した");
});

test("revealUntil rest has no recorded action but fires deck/waiting triggers", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
putStage(game, 0, 2, makeCard({ name: "控え室監視", text: WAITING_WATCHER}));
game.players[0].deck = [
play(makeCard({ name: "公開メンバー", text: DECK_SELF_WATCHER})),
play(makeCard({ name: "見つかるライブ", kind: "ライブ"})),
];

const context = runSteps(game, 0, member.uid, card, [
{ type: "revealUntil", filter: { kind: "ライブ"}},
]);

expect(names(game.players[0].waiting)).toEqual(["公開メンバー"]);
expect(names(game.players[0].hand)).toEqual(["見つかるライブ"]);
expect(actionSummary(context)).toEqual([]);
expect(pendingSummary(game)).toEqual([
{ abilityIndex: 0, side: 0, source: "公開メンバー", trigger: "autoEvent"},
{ abilityIndex: 0, side: 0, source: "控え室監視", trigger: "autoEvent"},
]);
expect(logText(game)).toContain(
"1枚公開して「見つかるライブ」を手札に加え、ほかを控え室に置いた",
);
});

test("discardRevealedDeckCards records resolution-to-waiting and fires deck/card triggers", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
putStage(game, 0, 2, makeCard({ name: "控え室監視", text: WAITING_WATCHER}));
const revealed = [
play(makeCard({ name: "公開監視", text: DECK_SELF_WATCHER})),
play(makeCard({ name: "公開ライブ", kind: "ライブ"})),
];

const context = runSteps(
game,
0,
member.uid,
card,
[{ type: "discardRevealedDeckCards"}],
[],
{ revealedDeckCards: revealed},
);

expect(names(game.players[0].waiting)).toEqual(["公開監視", "公開ライブ"]);
expect(context.revealedDeckCards).toEqual([]);
expect(actionSummary(context)).toEqual([
{
kind: "discard",
side: 0,
from: "resolution",
to: "waiting",
requested: 2,
done: true,
cards: ["公開監視", "公開ライブ"],
members: [],
},
]);
expect(pendingSummary(game).map((pending) => pending.source)).toEqual([
"公開監視",
"控え室監視",
]);
expect(logText(game)).toContain("公開したカード2枚をすべて控え室に置いた");
});

test("peekTopOptionalWaiting sets previousActionDone and deck-self trigger only", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
putStage(game, 0, 2, makeCard({ name: "控え室監視", text: WAITING_WATCHER}));
const top = play(makeCard({ name: "一番上監視", text: DECK_SELF_WATCHER}));
game.players[0].deck = [top];

const context = runSteps(
game,
0,
member.uid,
card,
[{ type: "peekTopOptionalWaiting"}],
[{ uids: [top.uid]}],
);

expect(names(game.players[0].waiting)).toEqual(["一番上監視"]);
expect(actionSummary(context)).toEqual([]);
expect(context.previousActionDone).toBe(true);
expect(pendingSummary(game).map((pending) => pending.source)).toEqual([
"一番上監視",
]);
expect(logText(game)).toContain("デッキの一番上の「一番上監視」を控え室に置いた");
});
});

describe("waiting-room routes: stage members", () => {
test("memberToWaiting releases under cards/energy, resets grants, and has no recorded action/card trigger", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
putStage(game, 0, 2, makeCard({ name: "控え室監視", text: WAITING_WATCHER}));
const under = play(makeCard({ name: "下カード"}));
const underEnergy = play(makeCard({ name: "下エネルギー", kind: "エネルギー"}));
const target = putStage(
game,
0,
0,
makeCard({ name: "離脱対象", text: LEAVE_WATCHER}),
{
heartBonus: [0, 2, 0, 0, 0, 0, 0],
bladeBonus: 3,
grantedScore: 2,
underCards: [under],
underEnergy: [underEnergy],
},
);
game.players[0].usedAbilities = { [`${target.uid}:0`]: 1};

const context = runSteps(
game,
0,
member.uid,
card,
[{ type: "memberToWaiting", count: 1}],
[{ uids: [target.uid]}],
);

expect(game.players[0].stage[0]).toBeNull();
expect(names(game.players[0].waiting)).toEqual(["下カード", "離脱対象"]);
expect(names(game.players[0].energyDeck)).toEqual(["下エネルギー"]);
expect(target.heartBonus).toEqual([0, 0, 0, 0, 0, 0, 0]);
expect(target.bladeBonus).toBe(0);
expect(target.grantedScore).toBe(0);
expect(game.players[0].usedAbilities).toEqual({});
expect(context.removedMember?.card.name).toBe("離脱対象");
expect(context.lastSelectedMemberUid).toBe(target.uid);
expect(actionSummary(context)).toEqual([]);
expect(pendingSummary(game).map((pending) => pending.source)).toEqual([
"離脱対象",
]);
expect(logText(game)).toContain("離脱対象をステージから控え室に置いた");
});

test("memberToWaiting with two targets does not set removedMember", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
const a = putStage(game, 0, 0, makeCard({ name: "対象A"}));
const b = putStage(game, 0, 2, makeCard({ name: "対象B"}));

const context = runSteps(
game,
0,
member.uid,
card,
[{ type: "memberToWaiting", count: 2}],
[{ uids: [a.uid, b.uid]}],
);

expect(names(game.players[0].waiting)).toEqual(["対象A", "対象B"]);
expect(context.removedMember).toBeUndefined();
expect(context.lastSelectedMemberUid).toBeUndefined();
expect(actionSummary(context)).toEqual([]);
expect(logText(game)).toContain("対象A、対象Bをステージから控え室に置いた");
});

test("memberToWaiting with no selection logs 対象なし and records nothing", () => {
const game = makeGame();
const { card, member} = sourceStage(game);

const context = runSteps(
game,
0,
member.uid,
card,
[{ type: "memberToWaiting", count: 1}],
[{ uids: []}],
);

expect(game.players[0].waiting).toEqual([]);
expect(context.removedMember).toBeUndefined();
expect(actionSummary(context)).toEqual([]);
expect(pendingSummary(game)).toEqual([]);
expect(logText(game)).toContain("対象なしをステージから控え室に置いた");
});

test("selfToWaiting sets removedMember and fires leave plus card-to-waiting triggers", () => {
const game = makeGame();
putStage(game, 0, 2, makeCard({ name: "控え室監視", text: WAITING_WATCHER}));
const selfCard = makeCard({ name: "自身離脱", text: LEAVE_WATCHER});
const self = putStage(game, 0, 1, selfCard, {
heartBonus: [0, 1, 0, 0, 0, 0, 0],
bladeBonus: 2,
});

const context = runSteps(game, 0, self.uid, selfCard, [
{ type: "selfToWaiting"},
]);

expect(game.players[0].stage[1]).toBeNull();
expect(names(game.players[0].waiting)).toEqual(["自身離脱"]);
expect(context.removedMember?.card.name).toBe("自身離脱");
expect(actionSummary(context)).toEqual([]);
expect(pendingSummary(game).map((pending) => pending.source)).toEqual([
"自身離脱",
"控え室監視",
]);
expect(logText(game)).toContain("自身離脱をステージから控え室に置いた");
});

test("baton touch puts the replaced member and under cards into waiting without a resolution record", () => {
const game = makeGame();
putStage(game, 0, 2, makeCard({ name: "控え室監視", text: WAITING_WATCHER}));
const under = play(makeCard({ name: "バトン下"}));
const old = putStage(
game,
0,
1,
makeCard({ name: "バトン元", text: LEAVE_WATCHER, cost: 9}),
{ costBonus: -2, underCards: [under]},
);
const entered = play(makeCard({ name: "登場", cost: 11}));

const member = engine.enterMemberToStage(game, 0, entered, 1, true, {
from: "hand",
});

expect(names(game.players[0].waiting)).toEqual(["バトン下", "バトン元"]);
expect(member.entry?.sources).toHaveLength(1);
expect(member.entry?.sources[0]?.cost).toBe(7);
expect(old.costBonus).toBe(0);
expect(pendingSummary(game).map((pending) => pending.source)).toEqual([
"バトン元",
]);
});
});

describe("waiting-room routes: cheer and live zone", () => {
test("discardCheerCards records cheer-to-waiting and fires cheer-moved only", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
putLive(
game,
0,
makeCard({ name: "エール監視ライブ", kind: "ライブ", text: CHEER_MOVED_WATCHER}),
);
const discarded = play(makeCard({ name: "エール捨て"}));
const kept = play(makeCard({ name: "エール残り"}));
game.players[0].cheer = [discarded, kept];

const context = runSteps(
game,
0,
member.uid,
card,
[{ type: "discardCheerCards", count: 1}],
[{ uids: [discarded.uid]}],
);

expect(names(game.players[0].cheer)).toEqual(["エール残り"]);
expect(names(game.players[0].waiting)).toEqual(["エール捨て"]);
expect(names(context.discardedCheer)).toEqual(["エール捨て"]);
expect(actionSummary(context)).toEqual([
{
kind: "discard",
side: 0,
from: "cheer",
to: "waiting",
requested: undefined,
done: true,
cards: ["エール捨て"],
members: [],
},
]);
expect(pendingSummary(game).map((pending) => pending.source)).toEqual([
"エール監視ライブ",
]);
expect(logText(game)).toContain("エール公開カード1枚を控え室に置いた");
});

test("discardAllCheer discards only the triggering batch when one is recorded", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
putLive(
game,
0,
makeCard({ name: "エール監視ライブ", kind: "ライブ", text: CHEER_MOVED_WATCHER}),
);
const batch = [
play(makeCard({ name: "バッチA"})),
play(makeCard({ name: "バッチB"})),
];
const additional = play(makeCard({ name: "追加エール"}));
game.players[0].cheer = [...batch, additional];

const context = runSteps(
game,
0,
member.uid,
card,
[{ type: "discardAllCheer"}],
[],
{
cheerCards: batch,
lastActions: [
{
kind: "cheer",
side: 0,
sourceUid: member.uid,
cards: batch,
from: "deck",
to: "cheer",
done: true,
},
],
},
);

expect(names(game.players[0].cheer)).toEqual(["追加エール"]);
expect(names(game.players[0].waiting)).toEqual(["バッチA", "バッチB"]);
expect(actionSummary(context).at(-1)).toMatchObject({
kind: "discard",
from: "cheer",
to: "waiting",
requested: 2,
done: true,
cards: ["バッチA", "バッチB"],
});
expect(pendingSummary(game).map((pending) => pending.source)).toEqual([
"エール監視ライブ",
]);
expect(logText(game)).toContain("エール公開カード2枚をすべて控え室に置いた");
});

test("reCheer discards the old batch without a discard record, then records the new cheer batch", () => {
const game = makeGame();
const { card, member} = sourceStage(game);
member.card = {...card, blade: 2};
putLive(
game,
0,
makeCard({ name: "エール監視ライブ", kind: "ライブ", text: CHEER_MOVED_WATCHER}),
);
const oldBatch = [
play(makeCard({ name: "旧エールA"})),
play(makeCard({ name: "旧エールB"})),
];
game.players[0].cheer = [...oldBatch];
game.players[0].lastCheerBatch = oldBatch;
game.players[0].cheerDrawnIcons = 1;
game.players[0].deck = [
play(makeCard({ name: "新エールA"})),
play(makeCard({ name: "新エールB"})),
];

const context = runSteps(
game,
0,
member.uid,
member.card,
[{ type: "reCheer"}],
[],
{
cheerCards: oldBatch,
lastActions: [
{
kind: "cheer",
side: 0,
sourceUid: member.uid,
cards: oldBatch,
from: "deck",
to: "cheer",
done: true,
},
],
},
);

expect(names(game.players[0].waiting)).toEqual(["旧エールA", "旧エールB"]);
expect(names(game.players[0].cheer)).toEqual(["新エールA", "新エールB"]);
expect(context.discardedCheer).toEqual([]);
expect(actionSummary(context).map((action) => action.kind)).toEqual([
"cheer",
"cheer",
]);
expect(actionSummary(context).at(-1)).toMatchObject({
from: "deck",
to: "cheer",
done: true,
cards: ["新エールA", "新エールB"],
});
expect(pendingSummary(game)).toEqual([]);
expect(game.log.join("\n")).toContain("エール公開カードを控え室に置き、もう一度エールする");
});

test("revealLives non-live route records turn history but fires no waiting trigger", () => {
const game = makeGame({ phase: "performance", actor: 0, perfStep: "reveal"});
putStage(game, 0, 2, makeCard({ name: "控え室監視", text: WAITING_WATCHER}));
putLive(game, 0, makeCard({ name: "セットメンバー"}), { faceUp: false});
putLive(game, 0, makeCard({ name: "セットライブ", kind: "ライブ"}), {
faceUp: false,
});

engine.revealLives(game, 0);

expect(names(game.players[0].waiting)).toEqual(["セットメンバー"]);
expect(game.players[0].liveZone.map((slot) => slot.card.name)).toEqual([
"セットライブ",
]);
expect(game.turnHistory).toEqual([
expect.objectContaining({ type: "liveZoneToWaiting", side: 0}),
]);
expect(pendingSummary(game)).toEqual([]);
expect(game.log.join("\n")).toContain("セットした非ライブ1枚（セットメンバー）を控え室へ");
});

test("failed live route records turn history and fires live-zone-live trigger", () => {
const game = makeGame({ phase: "performance", actor: 0, perfStep: "cheer"});
putStage(game, 0, 0, makeCard({ name: "ライブ置き場監視", text: LIVE_ZONE_WATCHER}));
putLive(
game,
0,
makeCard({
name: "失敗ライブ",
kind: "ライブ",
hearts: [0, 9, 0, 0, 0, 0, 0],
}),
);

engine.judgePerformance(game, 0);

expect(names(game.players[0].waiting)).toEqual(["失敗ライブ"]);
expect(game.players[0].liveZone).toEqual([]);
expect(game.turnHistory).toEqual([
expect.objectContaining({ type: "liveZoneToWaiting", side: 0}),
]);
expect(pendingSummary(game).map((pending) => pending.source)).toEqual([
"ライブ置き場監視",
]);
expect(logText(game)).toContain("必要ハートを満たせずライブ失敗。「失敗ライブ」はすべて控え室へ");
});

test("finishTurn leftover live/cheer route records only live-zone history and fires no waiting trigger", () => {
const game = makeGame({
phase: "judgment",
judgment: {
scores: [1, null],
winners: [0],
pending: [],
moved: [false, false],
determined: true,
},
});
putStage(game, 0, 2, makeCard({ name: "控え室監視", text: WAITING_WATCHER}));
putLive(game, 0, makeCard({ name: "残りライブ", kind: "ライブ"}));
game.players[0].cheer = [play(makeCard({ name: "残りエール"}))];
game.players[0].deck = [play(makeCard({ name: "次ドロー"}))];
putEnergy(game, 0, 1);

engine.finishTurn(game);

expect(names(game.players[0].waiting)).toEqual(["残りライブ", "残りエール"]);
expect(game.players[0].liveZone).toEqual([]);
expect(game.players[0].cheer).toEqual([]);
expect(game.turnHistory).toEqual([]);
expect(pendingSummary(game)).toEqual([]);
expect(game.log.join("\n")).toContain(
"残りのライブとエール公開カードを控え室へ。一時修正をリセット",
);
});
});
