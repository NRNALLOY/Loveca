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

  test("ライブセットは「ライブに N枚セット → N枚ドロー」の1行にまとまる", () => {
    const deck = Array.from({ length: 20 }, (_, i) => play(makeCard({ name: `山札${i}` })));
    const hand = Array.from({ length: 4 }, (_, i) => play(makeCard({ name: `手札${i}` })));
    const g = makeGame({
      config: { myDeckId: 1, mode: "solo" },
      players: [makePlayer({ deck, hand }), makePlayer({ dummy: true })],
    });
    engine.drawCards(g, 0, 1, "ドローフェイズ"); // 記録の起点
    g.phase = "liveSet";
    g.actor = 0;
    const uids = g.players[0].hand.slice(0, 3).map((c) => c.uid);
    for (const uid of uids) engine.setLiveCard(g, 0, uid);
    engine.unsetLiveCard(g, 0, uids[2]!);
    engine.setLiveCard(g, 0, uids[2]!);
    engine.finishLiveSet(g, 0);
    const model = buildLogModel(g.events ?? []);
    const live = model.find((t) => t.turn === 1)?.live ?? [];
    const texts = live.map((r) => (r.type === "event" ? r.text : ""));
    expect(texts.filter((x) => /セット|ドロー/.test(x))).toEqual(["ライブに 3枚セット → 3枚ドロー"]);
    const row = live[0];
    if (row?.type === "event") {
      expect(row.links.map((l) => l.label)).toEqual(["セット 3枚", "ドロー 3枚"]);
    }
  });
});
