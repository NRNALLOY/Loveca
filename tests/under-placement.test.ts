// Reproduction / regression tests for 「メンバーを下に置く」 effects.
//
// User report (2026-12-18): putting cards under a member is not
// processed correctly. The engine-level paths for 小泉花陽
// PL!-pb2-017 (putUnderSelf) and 渡辺 曜 PL!S-bp7-005
// (putUnderMember) already worked, but 高海千歌 PL!S-pb2-001's
// 「『Aqours』のライブカードが自分のライブカード置き場から
// 控え室に置かれるたび、そのライブカードをこのメンバーの下に置いて
// もよい」 never fired for the normal route — performed lives that stay
// in the live zone until turn end are moved to the waiting room by
// finishTurn, which recorded the move but never fired the
// liveZoneLiveToWaiting auto event (the heart-failure route in
// judgePerformance did fire it).

import { describe, expect, test} from "bun:test";
import {
abilityOf,
runSteps,
driveResolution,
engine,
fixtureCard,
makeCard,
makeGame,
names,
pendingSummary,
play,
putLive,
putStage,
resolveTriggered,
type Game,
} from "./harness";

function judgmentGame(): Game {
return makeGame({
phase: "judgment",
judgment: {
scores: [1, null],
winners: [0],
pending: [],
moved: [false, false],
determined: true,
},
});
}

describe("put-under effects: live zone -> waiting at turn end （高海千歌）", () => {
test("leftover Aqours live at finishTurn offers to go under Chika instead of waiting", () => {
const game = judgmentGame();
const chika = fixtureCard("PL!S-pb2-001");
const holder = putStage(game, 0, 1, chika);
putLive(game, 0, makeCard({ kind: "ライブ", name: "残りライブ", groupName: "Aqours"}));
game.players[0].deck = [play(makeCard({ name: "次ドロー"}))];

engine.finishTurn(game);

// The live reached the waiting room, and Chika's auto ability is
// waiting to ask whether to put it under her instead.
expect(names(game.players[0].waiting)).toEqual(["残りライブ"]);
const pending = pendingSummary(game);
expect(pending.map((p) => p.source)).toEqual(["高海千歌"]);
expect(pending[0]?.trigger).toBe("autoEvent");

const item = engine.pendingList(game)[0];
if (!item) throw new Error("pending missing");
engine.startResolution(game, item);
driveResolution(game, [{ yes: true}]);

expect(names(holder.underCards?? [])).toEqual(["残りライブ"]);
expect(names(game.players[0].waiting)).toEqual([]);
});

test("declining leaves the live in the waiting room", () => {
const game = judgmentGame();
const chika = fixtureCard("PL!S-pb2-001");
const holder = putStage(game, 0, 1, chika);
putLive(game, 0, makeCard({ kind: "ライブ", name: "残りライブ", groupName: "Aqours"}));
game.players[0].deck = [play(makeCard({ name: "次ドロー" }))];

engine.finishTurn(game);
const item = engine.pendingList(game)[0];
if (!item) throw new Error("pending missing");
engine.startResolution(game, item);
driveResolution(game, [{ yes: false}]);

expect(holder.underCards?? []).toEqual([]);
expect(names(game.players[0].waiting)).toEqual(["残りライブ"]);
});

test("a non-Aqours leftover live does not trigger Chika", () => {
const game = judgmentGame();
const chika = fixtureCard("PL!S-pb2-001");
putStage(game, 0, 1, chika);
putLive(game, 0, makeCard({ kind: "ライブ", name: "他グループライブ", groupName: "Liella!"}));
game.players[0].deck = [play(makeCard({ name: "次ドロー" }))];

engine.finishTurn(game);

expect(pendingSummary(game)).toEqual([]);
expect(names(game.players[0].waiting)).toEqual(["他グループライブ"]);
});

test("the opponent's leftover live triggers their own Chika (both sides cleaned up)", () => {
const game = judgmentGame();
const chika = fixtureCard("PL!S-pb2-001");
putStage(game, 1, 1, chika);
putLive(game, 1, makeCard({ kind: "ライブ", name: "相手の残りライブ", groupName: "Aqours"}));
game.players[0].deck = [play(makeCard({ name: "次ドロー" }))];
game.players[1].deck = [play(makeCard({ name: "相手の次ドロー" }))];

engine.finishTurn(game);

const pending = pendingSummary(game);
expect(pending.map((p) => [p.side, p.source])).toEqual([[1, "高海千歌"]]);
});
});

describe("put-under effects: regression guards", () => {
const printemps = (name: string) =>
makeCard({ name, groupName: "μ's", unitName: "Printemps"});

test("Hanayo places 4 Printemps under herself; they go to waiting when she leaves the stage", () => {
const game = makeGame();
const card = fixtureCard("PL!-pb2-017");
const member = putStage(game, 0, 1, card);
const w = [
play(printemps("穂乃果")),
play(printemps("絵里")),
play(printemps("ことり")),
play(printemps("海未")),
];
game.players[0].waiting = [...w];
resolveTriggered(game, 0, member.uid, card, "enter", [
{ uids: w.map((c) => c.uid)},
]);
expect(names(member.underCards?? [])).toEqual([
"穂乃果",
"絵里",
"ことり",
"海未",
]);
expect(game.players[0].waiting).toEqual([]);

// Baton-replace her: the under cards follow the stage-leave rule
// (under cards -> waiting room, under energy -> energy deck).
const incoming = play(makeCard({ name: "後任"}));
game.players[0].hand = [incoming];
engine.enterMemberToStage(game, 0, incoming, 1, true);
// releaseUnderCards sends the under cards first, then the member.
expect(names(game.players[0].waiting)).toEqual([
"穂乃果",
"絵里",
"ことり",
"海未",
"小泉花陽",
]);
});

test("You places a waiting member under another member; count and stage-leave routing hold", () => {
const game = makeGame();
const card = fixtureCard("PL!S-bp7-005");
const you = putStage(game, 0, 1, card);
const holder = putStage(game, 0, 0, makeCard({ name: "保持者", groupName: "Aqours"}));
const target = play(makeCard({ name: "下にするカード"}));
game.players[0].waiting = [target];
resolveTriggered(game, 0, you.uid, card, "enter", [
{ uids: [target.uid]},
{ uids: [holder.uid]},
]);
expect(holder.underCards?.length).toBe(1);
expect(names(holder.underCards?? [])).toEqual(["下にするカード"]);
expect(game.players[0].waiting).toEqual([]);

const incoming = play(makeCard({ name: "後任2"}));
engine.enterMemberToStage(game, 0, incoming, 0, true);
expect(names(game.players[0].waiting)).toEqual(["下にするカード", "保持者"]);
});
});

describe("渡辺 曜 【起動】: ほかの『Aqours』メンバーを選んで【登場】を発動させる", () => {
  test("Aqoursが2人いるときは選んだほうの【登場】だけが待機に入る", () => {
    const game = makeGame();
    const you = fixtureCard("PL!S-bp7-005");
    const source = putStage(game, 0, 1, you);
    putStage(game, 0, 0, makeCard({ name: "メンバーA", groupName: "Aqours", text: "【登場】カードを1枚引く。" }));
    const b = putStage(game, 0, 2, makeCard({ name: "メンバーB", groupName: "Aqours", text: "【登場】カードを1枚引く。" }));
    const ability = abilityOf(you, 2);
    runSteps(game, 0, source.uid, you, ability.steps, [
      (_g, prompt) => {
        const cands = (prompt as { candidates?: Array<{ uid: number }> }).candidates ?? [];
        expect(cands.length).toBe(2);
        return { uids: [b.uid] };
      },
    ]);
    const pending = engine.pendingList(game).map((item) => item.sourceCard.name).sort();
    expect(pending).toEqual(["メンバーB", "渡辺 曜"].sort());
  });
});
