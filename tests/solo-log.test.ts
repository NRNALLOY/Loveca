// 見やすいログ: 能力の手順がまとまり、山札を見たカード・控え室へ置いたカードが
// リンク用に記録されることを確かめる（ゲームの進行そのものは変えない）。
import { describe, expect, test } from "bun:test";
import { buildLogModel } from "../client/src/SoloLog";
import { engine, fixtureCard, makeCard, makeGame, makePlayer, play, putEnergy, putStage } from "./harness";

describe("見やすいログ", () => {
  test("【登場】で山札の上5枚を見る能力が、1つの能力の手順としてまとまる", () => {
    const ayumu = fixtureCard("PL!N-sd1-001");
    const deck = Array.from({ length: 20 }, (_, i) => play(makeCard({ name: `山札${i}` })));
    const g = makeGame({
      config: { myDeckId: 1, mode: "solo" },
      players: [makePlayer({ deck, hand: [play(makeCard({ name: "捨てる札" }))] }), makePlayer({ dummy: true })],
    });
    putEnergy(g, 0, 4);
    engine.drawCards(g, 0, 1, "ドローフェイズ"); // 記録の起点
    const uid = putStage(g, 0, 1, ayumu).uid;
    const before = new Set(engine.pendingList(g).map((p) => p.id));
    engine.enqueueTriggeredAbilities(g, 0, uid, ayumu, "enter", {});
    const pending = engine.pendingList(g).find((p) => !before.has(p.id));
    expect(pending).toBeDefined();
    engine.startResolution(g, pending!);
    for (let i = 0; i < 50 && g.activeResolution; i += 1) {
      const prompt = engine.getCurrentPrompt(g);
      engine.advanceResolution(g, prompt ? engine.autoSelectionForPrompt(g, g.activeResolution, prompt) : undefined);
    }
    const events = g.events ?? [];
    const abilityEvents = events.filter((e) => e.ability?.cardName === ayumu.name);
    expect(abilityEvents.length).toBeGreaterThan(0);
    const looked = abilityEvents.find((e) => e.looked);
    expect(looked?.looked?.length).toBe(5);
    const model = buildLogModel(events);
    const turn = model.find((t) => t.turn === 1);
    const box = turn?.main.find((r) => r.type === "ability");
    expect(box?.type).toBe("ability");
    if (box?.type === "ability") {
      const labels = box.steps.flatMap((s) => s.links.map((l) => l.label));
      expect(labels.some((l) => l.startsWith("見た5枚"))).toBe(true);
      expect(labels.some((l) => l.startsWith("控え室へ"))).toBe(true);
    }
  });
});
