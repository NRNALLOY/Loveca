// ブラウザ版では画像の縮小処理（サーバー専用機能）を使わないため、
// 互換のための空の約束事だけを置いている。
export const contracts = {
  transcodeCardThumb: { id: "transcodeCardThumb" } as const,
};
