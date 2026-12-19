// メモリ上だけの小さなファイル置き場（テストとカード一覧の作成スクリプト用）。
import type { BlobStore } from "./sdk";

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i] ?? 0);
  return btoa(binary);
}

export function createMemoryBlobs(): BlobStore {
  const store = new Map<
    string,
    { bytes: Uint8Array; contentType: string; updatedAtMs: number }
  >();
  return {
    async put(key, data, opts) {
      const bytes =
        typeof data === "string" ? new TextEncoder().encode(data) : data;
      store.set(key, {
        bytes,
        contentType: opts?.contentType ?? "application/octet-stream",
        updatedAtMs: Date.now(),
      });
    },
    async head(key) {
      const item = store.get(key);
      return item
        ? {
            size: item.bytes.byteLength,
            contentType: item.contentType,
            updatedAtMs: item.updatedAtMs,
          }
        : null;
    },
    async getUrl(key) {
      const item = store.get(key);
      if (!item) throw new Error(`blob not found: ${key}`);
      return `data:${item.contentType};base64,${toBase64(item.bytes)}`;
    },
    async list(prefix) {
      return [...store.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, v]) => ({
          key,
          size: v.bytes.byteLength,
          updatedAtMs: v.updatedAtMs,
        }));
    },
    async delete(key) {
      store.delete(key);
    },
  };
}
