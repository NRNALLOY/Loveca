// カード画像の「縮小版（サムネイル）」の置き場所を決める共通の部品。
// 画像を作るスクリプト（scripts/build-images.ts）と、画面に URL を渡す処理の両方が使う。

export const THUMB_WIDTHS = { small: 192, medium: 256, large: 384 } as const;
export type ThumbSize = keyof typeof THUMB_WIDTHS;

/** 例: "PBLS02/PL!S-pb2-000-R.png" → "PBLS02_PL_S-pb2-000-R.webp" */
export function thumbKey(picture: string): string {
  return picture.replace(/[^A-Za-z0-9._-]/g, "_").replace(/\.png$/i, "") + ".webp";
}

/** 公開サイト内の相対パス（例: ./img/192/xxx.webp） */
export function thumbPath(picture: string, size: ThumbSize): string {
  return `./img/${THUMB_WIDTHS[size]}/${thumbKey(picture)}`;
}
