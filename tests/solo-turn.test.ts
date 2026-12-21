// 1人回し: 相手（練習用ダミー）には番がなく、自分のターンだけが続くことを確かめる。
import { describe, expect, test } from "bun:test";
import { engine, makeCard, makeGame, makePlayer, play } from "./harness";

function soloGame() {
  const deck = Array.from({ length: 20 }, () => play(makeCard()));
  const energyDeck = Array.from({ length: 12 }, () => play(makeCard({ kind: "エネルギー" })));
  return makeGame({
    config: { myDeckId: 1, mode: "solo" },
    phase: "mulligan",
    first: 0,
    actor: 0,
    players: [
      makePlayer({ deck, energyDeck, hand: deck.splice(0, 6) }),
      makePlayer({ dummy: true, deckName: "練習用（相手なし）" }),
    ],
  });
}

describe("1人回しの進行（相手のターンなし）", () => {
  test("マリガン→メイン→ライブセット→パフォーマンス→判定→次のターンまで、ずっと自分の番", () => {
    const g = soloGame();
    engine.confirmMulligan(g, 0, []);
    expect(g.phase).toBe("normal");
    expect(g.actor).toBe(0);
    expect(g.players[0].energy.length).toBe(4); // 初期3枚＋通常フェイズ1枚

    engine.endNormalPhase(g);
    expect(g.phase).toBe("liveSet");
    expect(g.actor).toBe(0);

    engine.finishLiveSet(g, 0);
    expect(g.phase).toBe("performance");
    expect(g.actor).toBe(0);

    engine.revealLives(g, 0);
    while (g.perfStep !== "done") {
      engine.doCheer(g, 0);
      if (g.perfStep === "cheer") engine.judgePerformance(g, 0);
    }
    engine.endPerformance(g);
    expect(g.phase).toBe("judgment");

    engine.finishTurn(g);
    expect(g.turn).toBe(2);
    expect(g.phase).toBe("normal");
    expect(g.actor).toBe(0);
    expect(g.first).toBe(0);
    // 相手の番に関するログが出ていない
    expect(g.log.some((line) => line.includes("相手") && line.includes("フェイズ"))).toBe(false);
  });
});
