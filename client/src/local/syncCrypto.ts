// 共通のデッキ置き場: 合言葉の作り方と、中身の暗号化。
// 合言葉から「置き場の番号」「入るための鍵」「中身を読むための鍵」を別々に作る。
// 置き場（Cloudflare）へ送るのは番号と入るための鍵だけなので、中身は管理者にも読めない。

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // 読み間違えやすい I L O U を除く
const RANDOM_CHARS = 26; // 130ビット分
const CHECK_CHARS = 2;

export interface VaultKeys {
  id: string;
  token: string;
  key: CryptoKey;
}

/** 打ち間違いに気づくための確認用の2文字。 */
function checkChars(body: string): string {
  let sum = 7;
  for (const ch of body) sum = (sum * 33 + ALPHABET.indexOf(ch)) % 1021;
  return (ALPHABET[Math.floor(sum / 32)] ?? "0") + (ALPHABET[sum % 32] ?? "0");
}

export function createPassphrase(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(RANDOM_CHARS));
  const body = Array.from(bytes, (b) => ALPHABET[b % 32]).join("");
  return body + checkChars(body);
}

/** 画面に出すとき: 4文字ずつ区切る。 */
export function formatPassphrase(code: string): string {
  return code.match(/.{1,4}/g)?.join("-") ?? code;
}

/** 入力（合言葉そのもの、またはつなぐためのリンク）を整える。正しくなければ null。 */
export function parsePassphrase(input: string): string | null {
  const linked = /#link=([^&\s]+)/.exec(input)?.[1] ?? input;
  const code = linked
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[\s\-ー‐−–—_]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (code.length !== RANDOM_CHARS + CHECK_CHARS) return null;
  if ([...code].some((ch) => !ALPHABET.includes(ch))) return null;
  const body = code.slice(0, RANDOM_CHARS);
  return checkChars(body) === code.slice(RANDOM_CHARS) ? code : null;
}

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export async function deriveKeys(code: string): Promise<VaultKeys> {
  const enc = new TextEncoder();
  const material = await crypto.subtle.importKey("raw", enc.encode(code), "HKDF", false, [
    "deriveBits",
    "deriveKey",
  ]);
  const params = (info: string) => ({
    name: "HKDF",
    hash: "SHA-256",
    salt: enc.encode("loveca-deck-sync-v1"),
    info: enc.encode(info),
  });
  const [id, token, key] = await Promise.all([
    crypto.subtle.deriveBits(params("id"), material, 128),
    crypto.subtle.deriveBits(params("token"), material, 256),
    crypto.subtle.deriveKey(params("data"), material, { name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]),
  ]);
  return { id: hex(new Uint8Array(id)), token: hex(new Uint8Array(token)), key };
}

export async function encryptText(keys: VaultKeys, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, keys.key, new TextEncoder().encode(text)),
  );
  let binary = "";
  for (const part of [iv, body]) {
    for (let i = 0; i < part.length; i += 8192) {
      binary += String.fromCharCode(...part.subarray(i, i + 8192));
    }
  }
  return btoa(binary);
}

export async function decryptText(keys: VaultKeys, data: string): Promise<string> {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.slice(0, 12) },
    keys.key,
    bytes.slice(12),
  );
  return new TextDecoder().decode(plain);
}
