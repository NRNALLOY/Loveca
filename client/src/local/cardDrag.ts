// カードを指（またはマウス）でつまんで、置き場から置き場へ動かす仕組み。
//
// 画面側は、つまめるカードに data-drag="置き場:カード番号"、置ける場所に
// data-drop="場所の名前" を付けるだけ。動かしてよいかどうかの判断と、置いた後の処理は
// 呼び出し側（一人回し・エディター）が決める。
import { useCallback, useEffect, useRef } from "react";

export interface DragSource {
  zone: string;
  uid: number;
}

export interface DragPoint {
  x: number;
  y: number;
}

export interface DropBox {
  key: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** これだけ動いたら「タップ」ではなく「つまんで移動」とみなす（px）。 */
const START_DISTANCE = 8;
/** 動かさずに押し続けたときは長押し（カード詳細）を優先する。 */
const LONG_PRESS_MS = 480;
/** 枠から少し外れて離しても、この距離までなら置けたことにする（px）。 */
const NEAR_DISTANCE = 28;

export function parseDragSource(value: string | undefined | null): DragSource | null {
  const match = /^([A-Za-z]+):(\d+)$/.exec(value ?? "");
  return match ? { zone: match[1] as string, uid: Number(match[2]) } : null;
}

/**
 * 指の動きから「つまんだ／スクロールしたい／まだ分からない」を決める。
 * scrollAxis は、その方向のスクロールを優先する一覧の中のカードに付ける。
 */
export function dragIntent(
  dx: number,
  dy: number,
  scrollAxis: "x" | "y" | null,
): "drag" | "scroll" | "wait" {
  if (Math.hypot(dx, dy) < START_DISTANCE) return "wait";
  if (scrollAxis === "x" && Math.abs(dx) >= Math.abs(dy)) return "scroll";
  if (scrollAxis === "y" && Math.abs(dy) >= Math.abs(dx)) return "scroll";
  return "drag";
}

const contains = (b: DropBox, p: DragPoint) =>
  p.x >= b.left && p.x <= b.right && p.y >= b.top && p.y <= b.bottom;

/** 指の位置（なければカードの中心、さらに近くの枠）から、置く場所を決める。 */
export function pickDrop(
  boxes: DropBox[],
  pointer: DragPoint,
  cardCenter: DragPoint,
  home: DropBox | null,
): string | null {
  const direct = boxes.find((b) => contains(b, pointer));
  if (direct) return direct.key;
  // 元の置き場の中で離したら、動かすのをやめたとみなす。
  if (home && contains(home, pointer)) return null;
  const byCard = boxes.find((b) => contains(b, cardCenter));
  if (byCard) return byCard.key;
  let best: { key: string; distance: number } | null = null;
  for (const b of boxes) {
    const dx = Math.max(b.left - pointer.x, 0, pointer.x - b.right);
    const dy = Math.max(b.top - pointer.y, 0, pointer.y - b.bottom);
    const distance = Math.hypot(dx, dy);
    if (distance <= NEAR_DISTANCE && (!best || distance < best.distance)) {
      best = { key: b.key, distance };
    }
  }
  return best?.key ?? null;
}

export interface CardDragHandlers {
  accepts: (source: DragSource, drop: string) => boolean;
  onStart: (source: DragSource) => void;
  /** drop が null のときは、どこにも置かずに離した。 */
  onEnd: (source: DragSource, drop: string | null) => void;
}

/** 返り値の関数を、盤面全体を包む要素の onPointerDown に渡す。 */
export function useCardDrag(handlers: CardDragHandlers) {
  const latest = useRef(handlers);
  latest.current = handlers;
  const cancelRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelRef.current?.(), []);

  return useCallback((e: React.PointerEvent) => {
    if (!e.isPrimary || e.button !== 0) return;
    const host = (e.target as Element).closest<HTMLElement>("[data-drag]");
    const source = parseDragSource(host?.dataset.drag);
    if (!host || !source) return;
    cancelRef.current?.();

    const touch = e.pointerType !== "mouse";
    const axis = touch ? ((host.dataset.dragScroll as "x" | "y" | undefined) ?? null) : null;
    const pointerId = e.pointerId;
    const start = { x: e.clientX, y: e.clientY };
    const startedAt = Date.now();
    const home = host.closest<HTMLElement>("[data-drop]");
    let ghost: HTMLElement | null = null;
    let origin = { x: 0, y: 0 };
    let over: HTMLElement | null = null;
    let drops: HTMLElement[] = [];

    const boxOf = (el: HTMLElement): DropBox => {
      const r = el.getBoundingClientRect();
      return { key: el.dataset.drop ?? "", left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    // 指で隠れないよう、タッチのときはカードを少し上に浮かせる。
    const lift = touch ? 34 : 0;

    const setOver = (el: HTMLElement | null) => {
      if (over === el) return;
      over?.removeAttribute("data-drop-over");
      el?.setAttribute("data-drop-over", "");
      over = el;
    };

    const begin = () => {
      const tile = host.querySelector<HTMLElement>(".card-tile") ?? host;
      const r = tile.getBoundingClientRect();
      const width = tile.offsetWidth;
      const height = tile.offsetHeight;
      origin = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      ghost = document.createElement("div");
      ghost.className = "drag-ghost";
      ghost.setAttribute("aria-hidden", "true");
      ghost.style.width = `${width}px`;
      ghost.style.height = `${height}px`;
      ghost.style.left = `${origin.x - width / 2}px`;
      ghost.style.top = `${origin.y - height / 2}px`;
      const copy = tile.cloneNode(true) as HTMLElement;
      copy.removeAttribute("style");
      copy.removeAttribute("aria-pressed");
      copy.setAttribute("tabindex", "-1");
      ghost.appendChild(copy);
      document.body.appendChild(ghost);
      document.body.classList.add("card-dragging");
      host.setAttribute("data-dragging", "");
      latest.current.onStart(source);
      drops = Array.from(document.querySelectorAll<HTMLElement>("[data-drop]")).filter(
        (el) => el.getClientRects().length > 0 && latest.current.accepts(source, el.dataset.drop ?? ""),
      );
      for (const el of drops) el.setAttribute("data-drop-ok", "");
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
      window.removeEventListener("dragstart", stopNativeDrag, true);
      setOver(null);
      for (const el of drops) el.removeAttribute("data-drop-ok");
      host.removeAttribute("data-dragging");
      document.body.classList.remove("card-dragging");
      cancelRef.current = null;
    };

    const target = (x: number, y: number) => {
      const key = pickDrop(
        drops.map(boxOf),
        { x, y },
        { x: origin.x + x - start.x, y: origin.y + y - start.y - lift },
        home ? boxOf(home) : null,
      );
      return key === null ? null : (drops.find((el) => el.dataset.drop === key) ?? null);
    };

    const finish = (drop: string | null) => {
      const g = ghost;
      const wasDragging = g !== null;
      cleanup();
      if (!wasDragging || !g) return;
      // 離した直後に出る「タップ」は無視する（カード操作の画面が開かないように）。
      const swallow = (ev: MouseEvent) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      window.addEventListener("click", swallow, true);
      window.setTimeout(() => window.removeEventListener("click", swallow, true), 60);
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (drop === null && !still) {
        // 置けなかったカードは、元の場所へすっと戻す。
        g.style.transition = "transform 160ms ease-out, opacity 160ms ease-out";
        g.style.transform = "none";
        g.style.opacity = "0.3";
        window.setTimeout(() => g.remove(), 170);
      } else {
        g.remove();
      }
      latest.current.onEnd(source, drop);
    };

    // PC: ブラウザ標準の「画像のドラッグ」が割り込むと操作が途切れるので止める。
    const stopNativeDrag = (ev: Event) => ev.preventDefault();
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      if (!ghost) {
        const intent = dragIntent(dx, dy, axis);
        if (intent === "wait") return;
        if (intent === "scroll" || (touch && Date.now() - startedAt > LONG_PRESS_MS)) {
          cleanup();
          return;
        }
        begin();
      }
      if (ghost) ghost.style.transform = `translate(${dx}px, ${dy - lift}px) scale(1.06)`;
      setOver(target(ev.clientX, ev.clientY));
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      finish(ghost ? (target(ev.clientX, ev.clientY)?.dataset.drop ?? null) : null);
    };
    const cancel = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) finish(null);
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") finish(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    window.addEventListener("dragstart", stopNativeDrag, true);
    cancelRef.current = () => finish(null);
  }, []);
}
