import { describe, expect, test } from "bun:test";
import { dragIntent, parseDragSource, pickDrop, type DropBox } from "../client/src/local/cardDrag";

const box = (key: string, left: number, top: number, w = 100, h = 100): DropBox => ({
  key, left, top, right: left + w, bottom: top + h,
});

describe("カードをつまんで動かす", () => {
  test("置き場とカード番号を読み取る", () => {
    expect(parseDragSource("hand:12")).toEqual({ zone: "hand", uid: 12 });
    expect(parseDragSource("hand")).toBeNull();
    expect(parseDragSource(undefined)).toBeNull();
  });
  test("少し触れただけではつままない・一覧のスクロールを邪魔しない", () => {
    expect(dragIntent(3, 3, null)).toBe("wait");
    expect(dragIntent(0, -20, null)).toBe("drag");
    expect(dragIntent(20, 4, "x")).toBe("scroll");
    expect(dragIntent(4, -20, "x")).toBe("drag");
    expect(dragIntent(4, -20, "y")).toBe("scroll");
  });
  test("指の位置を優先し、次にカードの中心、最後に近くの枠", () => {
    const boxes = [box("a", 0, 0), box("b", 110, 0)];
    expect(pickDrop(boxes, { x: 50, y: 50 }, { x: 150, y: 50 }, null)).toBe("a");
    expect(pickDrop(boxes, { x: 150, y: 140 }, { x: 150, y: 90 }, null)).toBe("b");
    expect(pickDrop(boxes, { x: 50, y: 120 }, { x: 50, y: 500 }, null)).toBe("a");
    expect(pickDrop(boxes, { x: 50, y: 300 }, { x: 50, y: 300 }, null)).toBeNull();
  });
  test("元の置き場の中で離したら動かさない", () => {
    const home = box("hand", 0, 110);
    expect(pickDrop([box("a", 0, 0)], { x: 50, y: 115 }, { x: 50, y: 80 }, home)).toBeNull();
  });
});
