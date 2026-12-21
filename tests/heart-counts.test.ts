// 基本ハート／必要ハート検索（色ごとに 1・2・3・4+・含まない）の確認。
import { describe, expect, test } from "bun:test";
import { matchesHeartCounts } from "../server/src/actions";

const member = { kind: "メンバー" } as any;
const energy = { kind: "エネルギー" } as any;
// hearts は [無, 桃, 赤, 黄, 緑, 青, 紫]
const hearts = [0, 0, 1, 0, 2, 5, 0];
const pick = (i: number, v: string[]) => {
  const all: string[][] = [[], [], [], [], [], []];
  all[i] = v;
  return all;
};

describe("基本ハートの個数ボタン", () => {
  test("ちょうどの個数", () => {
    expect(matchesHeartCounts(member, hearts, pick(1, ["1"]))).toBe(true); // 赤1
    expect(matchesHeartCounts(member, hearts, pick(1, ["2"]))).toBe(false);
    expect(matchesHeartCounts(member, hearts, pick(3, ["2"]))).toBe(true); // 緑2
  });
  test("4+ は4個以上", () => {
    expect(matchesHeartCounts(member, hearts, pick(4, ["4+"]))).toBe(true); // 青5
    expect(matchesHeartCounts(member, hearts, pick(3, ["4+"]))).toBe(false);
  });
  test("含まない", () => {
    expect(matchesHeartCounts(member, hearts, pick(0, ["0"]))).toBe(true); // 桃なし
    expect(matchesHeartCounts(member, hearts, pick(1, ["0"]))).toBe(false);
  });
  test("同じ色はどれか、色どうしはすべて", () => {
    expect(matchesHeartCounts(member, hearts, pick(1, ["2", "1"]))).toBe(true);
    const both = pick(1, ["1"]);
    both[5] = ["1"]; // 紫1 は満たさない
    expect(matchesHeartCounts(member, hearts, both)).toBe(false);
  });
  test("エネルギーは対象外", () => {
    expect(matchesHeartCounts(energy, [0, 0, 0, 0, 0, 0, 0], pick(0, ["0"]))).toBe(false);
  });
});
