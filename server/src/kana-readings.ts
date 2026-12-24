// 英語の曲名・ユニット名を、カタカナ（ひらがな）でも検索できるようにするための読み。
//
// - 単語ごとに登録するので、新しい曲でも、登録済みの単語が使われていれば自動で見つかる。
// - 「・」で区切ると、その途中からでも見つかる（ハート・ビート → 「ビート」でも可）。
// - 「|」で区切ると、読み方を複数登録できる。
// - 「ー」「ッ」や、ヴ／ブ、ティ／チ などの書き方の違いは normalizeKana が吸収する。

const WORD_LIST = `
a ア|エー
alone アローン
amazing アメイジング
and アンド
angel エンジェル
angelic エンジェリック
aquarium アクアリウム
aqours アクア
aspire アスパイア
aurora オーロラ
awaken アウェイクン
awakening アウェイクニング|アウェイキング
awoke アウォーク
azalea アゼリア
b ビー
bring ブリング
be ビー
believe ビリーブ
believers ビリーバーズ
bella ベラ|ベッラ
beyond ビヨンド
bibi ビビ
bird バード
bloom ブルーム
blue ブルー
brand ブランド
braveheart ブレイブ・ハート
bubble バブル
burn バーン
butterfly バタフライ
c シー
cara カーラ|カラ
catchu キャッチュ
challenger チャレンジャー
chance チャンス
chase チェイス
cheer チアー|チア
circle サークル
coaster コースター
coco ココ
color カラー
colorful カラフル
compass コンパス
control コントロール
cooking クッキング
crossroads クロス・ローズ|クロス・ロード
cutie キューティー
cyaron シャロン
daisuki ダイスキ
dancing ダンシング
dash ダッシュ
day デイ
daydream デイ・ドリーム
days デイズ
dazzling ダズリング
dears ディアーズ|ディアズ
deep ディープ
departure デパーチャー
dive ダイブ
diverdiva ダイバー・ディーバ
dna ディーエヌエー
dollchestra ドルケストラ
dream ドリーム
dreamer ドリーマー
dreamin ドリーミン
dreaming ドリーミング
dreams ドリームス|ドリームズ
dreamy ドリーミー
dress ドレス
code コード
echoes エコーズ
edel エーデル
edelied エーデリート|エーデル・リート
edelinien エーデリーニエン|エーデル・リーニエン
emotion エモーション
eternalize エターナライズ
eutopia ユートピア
fantastic ファンタスティック
fire ファイア|ファイヤー
flower フラワー
for フォー
full フル
future フューチャー
galaxy ギャラクシー
game ゲーム
girls ガールズ
go ゴー
guilty ギルティ
halation ハレーション
happy ハッピー
heartbeat ハート・ビート
heart ハート
hello ハロー
heroes ヒーローズ
hide ハイド
high ハイ
hitori ヒトリ
holiday ホリデイ|ホリデー
horizon ホライズン
hot ホット
hours アワーズ
i アイ
in イン
into イントゥ
jellyfish ジェリー・フィッシュ
jimo ジモ
ai アイ
jump ジャンプ
jumping ジャンピング
just ジャスト
kaleidoscore カレイドスコア
kira キラ
kiss キス|キッス
kokoro ココロ
la ラ
landing ランディング
action アクション
let's レッツ
liella リエラ
life ライフ
like ライク
lily リリー
link リンク
live ライブ|リブ
love ラブ
lover ラバー
magic マジック
map マップ
marginal マージナル
me ミー
memories メモリーズ
mermaid マーメイド
mirage ミラージュ
miracle ミラクル
mirai ミライ
mirror ミラー
mode モード
monster モンスター
moon ムーン
music ミュージック
my マイ
mystery ミステリー
neo ネオ
new ニュー
next ネクスト
night ナイト
no ノー
not ノット
note ノート
now ナウ
of オブ
oh オー
on オン
one ワン
panther パンサー
party パーティー
passion パッション
passions パッションズ
pastel パステル
patria パトリア
peace ピース
phoenix フェニックス
please プリーズ
poppin ポッピン
power パワー
powerful パワフル
printemps プランタン
private プライベート
prologue プロローグ
promise プロミス
proof プルーフ
psychic サイキック
rain レイン
reflection リフレクション
resonance レゾナンス
retrofuture レトロ・フューチャー
rise ライズ
romantic ロマンティック
runners ランナーズ
rush ラッシュ
sailors セイラーズ
saint セイント
second セカンド
secret シークレット
seek シーク
self セルフ
sensation センセーション
sentimental センチメンタル
shangri シャングリ
shine シャイン
shooting シューティング
shower シャワー
sing シング
singing シンギング
sky スカイ
smile スマイル
smiles スマイルズ
snow スノー
solitude ソリチュード
someday サムデイ
song ソング
sparkle スパークル
sparkling スパークリング
sparkly スパークリー
special スペシャル
spot スポット
starlight スター・ライト
stars スターズ
start スタート
stay ステイ
stellar ステラ|ステラー
step ステップ
steps ステップス
strawberry ストロベリー
stream ストリーム
suki スキ
summer サマー
sunny サニー
sweet スイート|スウィート
symphony シンフォニー
tesoro テソーロ
the ザ|ジ
ticket チケット
tiny タイニー|ティニー
to トゥ|ツー
tokimeki トキメキ
tonight トゥナイト
train トレイン
trapper トラッパー
travel トラベル
treasure トレジャー
true トゥルー
tune チューン
type タイプ
u ユー
universe ユニバース
up アップ
ver バージョン
very ベリー
vivid ビビッド
voice ボイス
voyage ボヤージュ|ボイジ
wake ウェイク
wao ワオ
wars ウォーズ
water ウォーター
wave ウェーブ
way ウェイ
we ウィー
welcome ウェルカム
what ホワット|ワット
white ホワイト
will ウィル
wing ウィング
bell ベル
wish ウィッシュ
with ウィズ
wonder ワンダー
wonderful ワンダフル
world ワールド
yeah イェー|イエイ
you ユー
friends フレンズ
story ストーリー
z ゼット
zero ゼロ
zone ゾーン
μ's ミューズ
1 ワン
2 ツー
365 サンロクゴ|サンビャクロクジュウゴ
`;

/** 単語の区切りでは読めない名前（小文字・全角英字は半角にそろえて書く）。 */
const NAME_READINGS: Record<string, string> = {
  "?←heartbeat": "ハテナ・ハート・ビート",
  "a-rise": "アライズ",
  "a・zu・na": "アズナ",
  "qu4rtz": "クォーツ",
  "r3birth": "リバース",
  "5yncri5e!": "シンクライズ",
  "aiscream": "アイスクリーム",
  "music s.t.a.r.t!!": "ミュージック・スタート",
  "my舞☆tonight": "マイ・マイ・トゥナイト|マイ・舞・トゥナイト",
  "sweet&sweet holiday": "スイート・スイート・ホリデイ|スイート・アンド・スイート・ホリデイ",
  "stars we chase": "スターズ・ウィー・チェイス",
  "ミはμ'sicのミ": "ミハ・ミュージックノミ",
};

const WORDS = new Map(
  WORD_LIST.trim()
    .split("\n")
    .map((line): [string, string[]] => {
      const at = line.indexOf(" ");
      return [line.slice(0, at), line.slice(at + 1).split("|")];
    }),
);

const LATIN = /[a-zμ]/;
/** 1つの名前から作る読みの組み合わせの上限。 */
const MAX_VARIANTS = 16;

function fold(value: string): string {
  // NFKC は「μ」をギリシャ文字のμにそろえるので、辞書側と同じ文字になる。
  return value.normalize("NFKC").replace(/[’‘]/g, "'").toLowerCase();
}

/** かなの書き方の違い（長音・促音・ひらがな・ヴ・ティ など）をそろえる。 */
export function normalizeKana(value: string): string {
  return fold(value)
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .replace(/[^\p{L}\p{N}]|[ーッ]/gu, "")
    .replace(/ヴ([ァィェォ])/g, (_, v: string) => ({ ァ: "バ", ィ: "ビ", ェ: "ベ", ォ: "ボ" })[v] ?? "ブ")
    .replace(/ヴ/g, "ブ")
    .replace(/テ[ィュ]/g, (m) => (m === "ティ" ? "チ" : "チュ"))
    .replace(/デ[ィュ]/g, (m) => (m === "ディ" ? "ジ" : "ジュ"))
    .replace(/トゥ/g, "ト")
    .replace(/ドゥ/g, "ド")
    .replace(/ヂ/g, "ジ")
    .replace(/ヅ/g, "ズ")
    .replace(/[ァィゥェォャュョヮ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 1))
    .replace(/([エケセテネヘメレゲゼデベペ])[イエ]/g, "$1")
    .replace(/([オコソトノホモヨロヲゴゾドボポ])[ウオ]/g, "$1");
}

/** 読みに直せなかった英単語（辞書の登録もれの確認用）。 */
export function unknownWordsOf(name: string): string[] {
  const folded = fold(name);
  if (NAME_READINGS[folded]) return [];
  return tokensOf(folded).filter((t) => LATIN.test(t) && !WORDS.has(t));
}

function tokensOf(folded: string): string[] {
  return folded.match(/μ's|[a-z]+(?:'s)?|\d+|[^\x00-\x7f“”☆∞]+/g) ?? [];
}

/** 名前の読みの候補。それぞれ、単語ごとの配列。 */
function variantsOf(name: string): string[][] {
  const folded = fold(name);
  if (!LATIN.test(folded)) return [];
  const fixed = NAME_READINGS[folded];
  if (fixed) return fixed.split("|").map((v) => v.split("・"));
  let variants: string[][] = [[]];
  for (const token of tokensOf(folded)) {
    const readings = WORDS.get(token) ?? [token];
    variants = variants
      .flatMap((head) => readings.map((r) => [...head, ...r.split("・")]))
      .slice(0, MAX_VARIANTS);
  }
  return variants;
}

/**
 * 英字を含む名前の、かな検索用の文字列。どの単語の先頭からでも一致するよう、
 * 「その単語から最後まで」を1行ずつ並べる（単語の途中からは一致させず、
 * 短い言葉で無関係なカードが混ざるのを防ぐ）。
 */
export function kanaReadingLines(names: string[]): string {
  const lines = new Set<string>();
  for (const name of names) {
    for (const words of variantsOf(name)) {
      for (let i = 0; i < words.length; i++) lines.add(normalizeKana(words.slice(i).join("")));
    }
  }
  return lines.size > 0 ? `\n${[...lines].join("\n")}` : "";
}

/** 検索語（空白で区切った1語）が、かなの読みに一致するか。 */
export function matchesKanaReading(lines: string, word: string): boolean {
  if (!lines || !/[ぁ-ゖァ-ヺｦ-ﾟ]/.test(word)) return false;
  const kana = normalizeKana(word);
  return kana.length >= 2 && lines.includes(`\n${kana}`);
}
