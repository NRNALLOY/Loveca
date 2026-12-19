// Museの画面部品（OneScreen / SafeAreaTopScrim）の代わりになる最小実装。
import type { CSSProperties, ReactNode } from "react";

/** 画面いっぱいに広がる縦並びの枠。 */
export function OneScreen({
  maxWidth,
  className,
  children,
}: {
  maxWidth?: string;
  className?: string;
  children?: ReactNode;
}) {
  const style: CSSProperties = {
    maxWidth,
    width: "100%",
    height: "100dvh",
    marginInline: "auto",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    paddingTop: "env(safe-area-inset-top, 0px)",
    boxSizing: "border-box",
  };
  return (
    <div className={className} style={style}>
      {children}
    </div>
  );
}

/** OneScreen の中で、残りの高さを使う部分。 */
OneScreen.Fill = function OneScreenFill({
  className,
  children,
}: {
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={className}
      style={{
        flex: "1 1 0%",
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        position: "relative",
      }}
    >
      {children}
    </div>
  );
};

/** スマホの上端（ノッチ・時計の領域）を背景色で塗る。 */
export function SafeAreaTopScrim({ backgroundColor }: { backgroundColor: string }) {
  return (
    <div
      aria-hidden
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        height: "env(safe-area-inset-top, 0px)",
        backgroundColor,
        zIndex: 60,
        pointerEvents: "none",
      }}
    />
  );
}
