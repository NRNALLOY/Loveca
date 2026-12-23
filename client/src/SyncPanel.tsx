// 「端末をつなぐ」画面: スマホとPCで同じデッキを見るための設定。
import qrcode from "qrcode-generator";
import { useMemo, useState, type ReactNode } from "react";
import { keepStorage, syncEngine, useSyncStatus } from "./local/sync";
import { formatPassphrase, parsePassphrase } from "./local/syncCrypto";

const clock = (ms: number) =>
  new Date(ms).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

const plain = "min-h-11 border border-[var(--border)] bg-[var(--surface)] px-4 text-sm font-black disabled:opacity-50";
const primary = "min-h-11 bg-[var(--accent)] px-4 text-sm font-black text-[var(--on-accent)] disabled:opacity-50";

/** 通信できない間の表示。つなぎ直しは自動なので、警告にはしない。 */
const offlineText = (count: number) =>
  count < 4 ? "つなぎ直しています…" : "電波が届いたら自動でそろえます（設定は残っています）";

/** マイデッキの上に出す1行。押すと「端末をつなぐ」画面を開く。 */
export function SyncStatusLine({ onOpen }: { onOpen: () => void }) {
  const status = useSyncStatus();
  const waiting = status.offlineCount > 0;
  const text =
    status.phase === "off"
      ? "スマホとPCで同じデッキを見る"
      : waiting
        ? offlineText(status.offlineCount)
        : status.phase === "error"
        ? "⚠ そろえられていません"
        : status.lastSyncedAt > 0
          ? `✓ ほかの端末とそろえました（${clock(status.lastSyncedAt)}）`
          : "ほかの端末とそろえています…";
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`mt-2 flex min-h-11 w-full items-center justify-between gap-2 border bg-[var(--surface)] px-3 text-left text-sm font-bold ${
        waiting
          ? "border-[var(--border)] text-[var(--dim)]"
          : status.phase === "error"
          ? "border-[var(--bad)] text-[var(--bad)]"
          : status.phase === "off"
            ? "border-[var(--cyan)] text-[var(--cyan-ink)]"
            : "border-[var(--border)] text-[var(--good)]"
      }`}
    >
      <span className="min-w-0">{text}</span>
      <span aria-hidden="true">›</span>
    </button>
  );
}

function QrCode({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let d = "";
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
    }
    return { size: n, path: d };
  }, [text]);
  return (
    <svg
      viewBox={`-4 -4 ${size + 8} ${size + 8}`}
      role="img"
      aria-label="つなぐためのQRコード"
      shapeRendering="crispEdges"
      className="mx-auto w-56 max-w-full bg-white"
    >
      <path d={path} fill="#000" />
    </svg>
  );
}

function Confirm({
  title,
  action,
  busy,
  children,
  onRun,
  onCancel,
}: {
  title: string;
  action: string;
  busy: boolean;
  children: ReactNode;
  onRun: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="mt-3 border border-[var(--bad)] bg-[var(--surface)] p-3" role="alertdialog" aria-label={title}>
      <p className="text-sm font-black">{title}</p>
      <p className="mt-1 text-sm leading-relaxed">{children}</p>
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={busy} onClick={onRun} className="min-h-11 bg-[var(--bad)] px-4 text-sm font-black text-white disabled:opacity-50">
          {action}
        </button>
        <button type="button" disabled={busy} onClick={onCancel} className={plain}>
          やめる
        </button>
      </div>
    </div>
  );
}

export function SyncPanel({
  linkCode,
  deckCount,
  onClose,
}: {
  /** QRコードやリンクから開いたときの合言葉。 */
  linkCode: string | null;
  deckCount: number;
  onClose: () => void;
}) {
  const status = useSyncStatus();
  const [input, setInput] = useState(linkCode ? formatPassphrase(linkCode) : "");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [showCode, setShowCode] = useState(false);
  const [confirm, setConfirm] = useState<"leave" | "renew" | "erase" | null>(null);

  const run = async (work: () => Promise<unknown>, message: string) => {
    setWorking(true);
    setError("");
    setDone("");
    try {
      await work();
      keepStorage();
      setDone(message);
      setConfirm(null);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "うまくいきませんでした。もう一度お試しください。");
    } finally {
      setWorking(false);
    }
  };
  const code = status.code;
  const switching = linkCode !== null && code !== null && linkCode !== code && done === "";
  const join = () => {
    const parsed = parsePassphrase(input);
    if (!parsed) {
      setDone("");
      setError("合言葉が正しくありません。打ち間違いがないか確かめてください。");
      return;
    }
    void run(() => syncEngine.join(parsed), "つながりました。デッキは自動でそろいます。");
  };
  // iPhoneでは、Safariとホーム画面のアイコンでデッキの保存場所が別になる。
  const iosBrowser =
    /iPhone|iPad/.test(navigator.userAgent) && !window.matchMedia("(display-mode: standalone)").matches;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end bg-black/60 sm:items-center sm:justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="端末をつなぐ"
      onClick={onClose}
    >
      <div
        className="max-h-[94dvh] w-full overflow-x-clip overflow-y-auto bg-[var(--bg)] px-4 pb-safe sm:max-w-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 -mx-4 flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--bg)] px-4 py-2.5">
          <h2 className="font-black">端末をつなぐ</h2>
          <button type="button" aria-label="端末をつなぐ画面を閉じる" onClick={onClose} className="min-h-10 border border-[var(--border)] bg-[var(--surface)] px-3 text-sm font-black">
            ✕ 閉じる
          </button>
        </div>
        <div className="pb-6 pt-4">
          {error && (
            <p role="alert" className="mb-3 border border-[var(--bad)] bg-[var(--surface)] px-3 py-2 text-sm font-bold text-[var(--bad)]">
              {error}
            </p>
          )}
          {done && (
            <p role="status" className="mb-3 border border-[var(--good)] bg-[var(--surface)] px-3 py-2 text-sm font-bold text-[var(--good)]">
              {done}
            </p>
          )}

          {code === null || switching ? (
            <>
              {linkCode ? (
                <>
                  <h3 className="font-black">この端末をつなぎますか？</h3>
                  <p className="mt-1 text-sm leading-relaxed">
                    {switching ? "今つないでいる置き場から、新しい置き場に切り替えます。" : ""}
                    {deckCount > 0
                      ? `この端末のデッキ${deckCount}個は残したまま、つなぎ先のデッキと1つにまとめます。`
                      : "つなぎ先のデッキが、この端末でも見られるようになります。"}
                  </p>
                  <p className="mt-2 text-sm font-bold leading-relaxed text-[var(--bad)]">
                    自分の端末に表示したQRコードのときだけ、つないでください。
                  </p>
                  {iosBrowser && (
                    <p className="mt-2 text-sm leading-relaxed">
                      ホーム画面のアイコンで使っている場合は、ここではつながず、アイコンから開いたアプリで下の合言葉を貼り付けてください。
                    </p>
                  )}
                </>
              ) : (
                <>
                  <h3 className="font-black">1台目の端末</h3>
                  <button
                    type="button"
                    disabled={working}
                    onClick={() => void run(() => syncEngine.create(), "準備できました。ほかの端末をつないでください。")}
                    className={`${primary} mt-2 w-full`}
                  >
                    {working ? "準備しています…" : "はじめる"}
                  </button>
                  <h3 className="mt-6 font-black">2台目からの端末</h3>
                  <p className="mt-1 text-sm leading-relaxed">
                    つないである端末でこの画面を開き、QRコードを読み取るか、合言葉を入力します。
                  </p>
                </>
              )}
              <form
                className="mt-2 flex flex-col gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!working) join();
                }}
              >
                <input
                  type="text"
                  name="sync-code"
                  aria-label="合言葉"
                  placeholder="合言葉"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  className="min-h-11 w-full border border-[var(--border)] bg-white px-3 font-mono text-base sm:text-sm"
                />
                <button type="submit" disabled={working || input.trim() === ""} className={linkCode ? primary : plain}>
                  {working && linkCode ? "つないでいます…" : "つなぐ"}
                </button>
              </form>
            </>
          ) : (
            <>
              <p className={`text-sm font-bold ${status.offlineCount > 0 ? "text-[var(--dim)]" : status.phase === "error" ? "text-[var(--bad)]" : "text-[var(--good)]"}`}>
                {status.offlineCount > 0
                  ? offlineText(status.offlineCount)
                  : status.phase === "error"
                  ? status.message
                  : status.phase === "syncing"
                    ? "そろえています…"
                    : status.lastSyncedAt > 0
                      ? `✓ そろっています（${clock(status.lastSyncedAt)}）`
                      : ""}
              </p>
              <button type="button" disabled={working || status.phase === "syncing"} onClick={() => void syncEngine.sync()} className={`${plain} mt-2`}>
                今すぐそろえる
              </button>

              <h3 className="mt-6 font-black">ほかの端末をつなぐ</h3>
              {showCode ? (
                <>
                  <p className="mt-1 text-sm leading-relaxed">つなぎたい端末のカメラで読み取ってください。</p>
                  <div className="mt-3 border border-[var(--border)] bg-white p-2">
                    <QrCode text={`${location.origin}${location.pathname}#link=${code}`} />
                  </div>
                  <p className="mt-3 text-sm font-black">合言葉</p>
                  <p className="mt-1 select-all break-all border border-[var(--border)] bg-white px-3 py-2 font-mono text-sm">
                    {formatPassphrase(code)}
                  </p>
                  <button
                    type="button"
                    className={`${plain} mt-2`}
                    onClick={() =>
                      void run(() => navigator.clipboard.writeText(formatPassphrase(code)), "合言葉をコピーしました。")
                    }
                  >
                    合言葉をコピー
                  </button>
                  <p className="mt-3 text-sm leading-relaxed">
                    <b>人には見せないでください。</b>知っている人は、あなたのデッキを見たり変えたりできます。端末をなくしたときのために、合言葉を自分のメモに控えておくと安心です。
                  </p>
                </>
              ) : (
                <button type="button" onClick={() => setShowCode(true)} className={`${primary} mt-2 w-full`}>
                  QRコードと合言葉を表示
                </button>
              )}

              <details className="mt-6 border-t border-[var(--border)] pt-3">
                <summary className="cursor-pointer text-sm font-black text-[var(--dim)]">つなぐのをやめる・作り直す</summary>
                <div className="mt-3 flex flex-col gap-2">
                  <button type="button" className={plain} onClick={() => setConfirm("leave")}>この端末だけ外す</button>
                  <button type="button" className={plain} onClick={() => setConfirm("renew")}>合言葉を作り直す</button>
                  <button type="button" className={`${plain} text-[var(--bad)]`} onClick={() => setConfirm("erase")}>
                    共通の置き場のデータを全部消す
                  </button>
                </div>
                {confirm === "leave" && (
                  <Confirm title="この端末だけ外しますか？" action="外す" busy={working} onCancel={() => setConfirm(null)}
                    onRun={() => void run(syncEngine.leave, "この端末を外しました。")}>
                    この端末のデッキは残ります。もう一度つなぐには合言葉が必要です。
                  </Confirm>
                )}
                {confirm === "renew" && (
                  <Confirm title="合言葉を作り直しますか？" action="作り直す" busy={working} onCancel={() => setConfirm(null)}
                    onRun={() => void run(async () => { await syncEngine.renew(); setShowCode(true); }, "新しい合言葉になりました。ほかの端末をつなぎ直してください。")}>
                    合言葉を人に知られたときに使います。ほかの端末は、新しいQRコードでつなぎ直す必要があります。
                  </Confirm>
                )}
                {confirm === "erase" && (
                  <Confirm title="置き場のデータを全部消しますか？" action="全部消す" busy={working} onCancel={() => setConfirm(null)}
                    onRun={() => void run(syncEngine.erase, "共通の置き場のデータを消しました。")}>
                    元に戻せません。それぞれの端末に入っているデッキは残ります。
                  </Confirm>
                )}
              </details>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
