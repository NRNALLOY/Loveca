// Card-text structuring for solo play (一人回し) ability auto-resolution.
//
// Approach (method 2 from the design discussion): card text is converted
// *ahead of time* into structured data by pattern matching against the
// frequent sentence shapes found in the official catalog, and only
// abilities that match a known shape are auto-resolved. Anything that does
// not match is explicitly marked manual so the player processes it with the
// effect-assist tools instead of the engine guessing wrong.

export interface AbilityCardLike {
id: number;
baseNumber: string;
cardNumber: string;
name: string;
kind: string;
groupName: string;
unitName: string;
cost: number | null;
/** Raw cost field: a number for members, an icon label (ドロー/スコア) for lives. */
costText?: string;
blade: number | null;
liveScore: number | null;
hearts: number[];
bladeHeart: string;
text: string;
}

export type AbilityTrigger =
| "enter"
| "liveStart"
| "liveSuccess"
| "activated"
| "autoLeave"
| "autoEnterFromWaiting"
| "autoEvent"
| "autoOther"
| "constant";

export const TRIGGER_LABELS: Record<AbilityTrigger, string> = {
enter: "登場",
liveStart: "ライブ開始時",
liveSuccess: "ライブ成功時",
activated: "起動",
autoLeave: "自動（ステージから控え室）",
autoEnterFromWaiting: "自動（控え室から登場）",
autoEvent: "自動",
autoOther: "自動",
constant: "常時",
};

/**
 * Structured trigger event of an 【自動】 ability whose timing is not one of
 * the fixed 【登場】/【ライブ開始時】/【ライブ成功時】 timings. The engine
 * enqueues the ability when the named event happens; an optional trigger
 * condition is checked at that moment (official Q&A: a conditional trigger
 * that is not met does not trigger at all and does not consume ターンN回).
 */
export type AutoEventSpec =
| { kind: "cheer"; condition?: AbilityCondition }
| { kind: "moveSelf"; mainPhaseOnly?: boolean; waitedOnly?: boolean }
| { kind: "enterOrMoveSelf" }
| { kind: "centerMemberMoved" }
| { kind: "refMovedToCenter"; ref: string }
| {
kind: "memberEntered";
ref?: string;
costExact?: number;
excludeSelf?: boolean;
batonOnly?: boolean;
}
| { kind: "enteredCount"; count: number }
| { kind: "energyPlacedByEffect"; ownEffectOnly?: boolean }
| { kind: "moveOrEnergyPlaced" }
| { kind: "refresh" }
| { kind: "successPlacedSelf" }
| { kind: "waitingToDeck" }
| { kind: "handDiscarded" }
| {
kind: "memberWaited";
scope:
| "any"
| "oppByOwnEffect"
| "selfMainPhase"
| "refLivePhase"
| "ref"
| "selfByOwn"
| "oppByRefEffect";
ref?: string;
filter?: CardFilter;
}
| { kind: "cardToWaitingMainPhase" }
| { kind: "energyUnderMember" }
| { kind: "liveZoneLiveToWaiting"; ref?: string }
| { kind: "deckToWaitingSelf" }
| { kind: "recoveredToHandMainPhaseSelf" }
| { kind: "placedLiveZoneSelf" }
| {
kind: "abilityResolved";
timing: "liveStart" | "liveSuccess";
centerRef?: string;
}
| { kind: "cheerCardMoved" }
| { kind: "noOtherRef"; ref: string }
| { kind: "energyReturnedOrEnterSelf" }
| { kind: "liveSuccessOrMoveSelf" }
| { kind: "batonLeave"; ref: string; costMin: number }
| { kind: "millByLiveSuccess" };

export interface CardFilter {
kind?: "メンバー" | "ライブ";
/** Group or unit name in 『…』. */
ref?: string;
/** 『…』以外のメンバー (no-unit and other-unit members both match). */
excludeRef?: string;
name?: string;
names?: string[];
excludeName?: string;
costMin?: number;
costMax?: number;
scoreMin?: number;
scoreMax?: number;
/**
 * P-014 heart reading, kept strictly apart:
 * - `heartColor` is a member card's possessed hearts （所持ハート,
 *   [heart03]を持つメンバーカード). On stage it reads current values;
 *   in other zones the printed value.
 * - `requiredHeartColor` is a live card's required hearts （必要ハート,
 *   必要ハートに[heart03]を含むライブカード).
 * - Blade hearts （ブレードハート) are a third thing, read only through
 *   `bladeHeart` / `bladeHeartColor` / `bladeHeartExact` / `icon`.
 *   A [黄ブレードハート] or [ALLブレード] never satisfies a possessed
 *   or required yellow heart, and an ALL heart is not a color substitute
 *   here. The stored `hearts` array holds possessed hearts for members
 *   and required hearts for lives, which is why the kind in the filter
 *   decides which reading applies.
 */
heartColor?: number;
heartColorsAny?: number[];
/** Basic hearts include every listed color at least once. */
heartColorsAll?: number[];
heartMin?: number;
heartTotalMin?: number;
heartTotalMax?: number;
requiredHeartColor?: number;
requiredHeartMin?: number;
requiredHeartTotalMin?: number;
bladeMin?: number;
bladeMax?: number;
/**
 * P-011 (304): 「[ブレード]をNつ以上持つ」 reads the current blade count
 * at resolution time (effect gains included), unlike 元々持つ[ブレード]
 * (bladeMin/bladeMax, the original blade). On stage the engine checks
 * the current value; in other zones the printed value is the current one.
 */
currentBladeMin?: number;
currentBladeMax?: number;
bladeLessThanSelf?: boolean;
/** Printed blade at most this member's current blade (cheer-zone card). */
bladeAtMostSelf?: boolean;
bladeHeart?: "has" | "none";
/** Blade-heart color name （桃・赤・黄・緑・青・紫・橙）: [黄ブレードハート]を持つ. */
bladeHeartColor?: string;
/**
 * Exact blade-heart label （無2 / ALL1 / 桃2): [無2]を持つ (160). The old
 * [ALLブレードハート] notation is the ALL blade heart, never a separate
 * 「全」 concept.
 */
bladeHeartExact?: string;
/** Live card carrying a [スコア] / [ドロー] icon, or an [ALLブレード]. */
icon?: "score" | "draw" | "allBlade";
/** Card with no ability text (reminder text only counts as no ability). */
noAbility?: boolean;
/** Card whose text includes a 【常時】 ability. */
hasConstantAbility?: boolean;
/**
 * P-013 (130): card whose printed text has no ability of this timing
 * (【ライブ開始時】能力を持たない). Read from the printed text; a granted
 * ability does not count as possessing it.
 */
noTriggerAbility?: AbilityTrigger;
sameUnit?: boolean;
sameGroup?: boolean;
/**
 * P-014 (167): card whose group name differs from every member on the
 * own stage. Strict reading (user ruling): a card with no group name
 * cannot be recovered, with no stage member nothing can be recovered,
 * and when the card has several group names every one of them must
 * differ from every stage member's group names. Dynamic: evaluated by
 * the engine against the stage, never by `matchesFilter` alone.
 */
differentGroupFromStage?: boolean;
/**
 * P-014 (170): live card whose name includes every constituent name
 * of the card revealed by this ability （公開したカードのカード名が
 * すべて含まれる). Dynamic: evaluated by the engine against the
 * revealed card, never by `matchesFilter` alone.
 */
nameIncludesRevealedNames?: boolean;
distinctNames?: boolean;
/** Selection must not repeat a group name (各グループ名につき1枚). */
distinctGroups?: boolean;
/** Cost lower than the member card discarded as cost by this ability. */
costLessThanDiscarded?: boolean;
costExactList?: number[];
activeOnly?: boolean;
/** Stage member in a side area (not center). */
sideAreaOnly?: boolean;
waitedOnly?: boolean;
excludeSelf?: boolean;
alternatives?: CardFilter[];
}

/**
 * P-007 common part: how many stage members a proportional effect counts.
 * The count is read when the ability resolves and then fixed into the
 * resulting blade / score / required-heart change; later stage changes do
 * not track it. Active/waited both count unless the text specifies a
 * state, and cards under a member never count as members. A group/unit
 * ref matches a member currently having that property (one matching
 * property is enough when it has several). `distinctNames` assigns one
 * constituent name per card and maximizes the distinct-name count.
 * `differentNameFrom` designates the baseline card as one constituent
 * name (official Q&A: a DUO selected member counts as either one of its
 * names, so Rin + Hanayo opposite it yields one different member) and
 * maximizes how many target members can designate a different name;
 * duplicate target names each count. Heart conditions read current
 * hearts: for `heartOtherThan`, a member holding any other color heart
 * counts, and a member holding an ALL heart counts too. For
 * `heartTotalMin`, ALL hearts count as one heart in the total.
 */
export interface StageMemberCountSpec {
side?: "self" | "opp" | "both";
ref?: string;
excludeSelf?: boolean;
distinctNames?: boolean;
differentNameFrom?: "self" | "selected";
waitedOnly?: boolean;
activeOnly?: boolean;
heartOtherThan?: number[];
heartTotalMin?: number;
history?: "activatedByRef" | "enteredOrMoved";
historyRef?: string;
/** Member with at least one energy card under it. */
underEnergy?: boolean;
}

export type CountFormula =
| { kind: "perStageMembers"; spec: StageMemberCountSpec; divisor?: number; multiplier?: number }
| { kind: "perSuccess"; ref?: string; name?: string; divisor?: number}
| { kind: "perOtherRef"; ref?: string; divisor?: number}
| { kind: "perStageRef"; ref?: string; divisor?: number}
| { kind: "perLiveZone"; ref?: string; excludeSelfCard?: boolean; divisor?: number}
| { kind: "perMovedBottom"; divisor?: number}
| { kind: "scorePlus"; plus: number}
| { kind: "discardedCount"; divisor?: number}
| { kind: "handSizeMinus"; base: number}
| { kind: "perOppWaited"; divisor?: number}
| { kind: "perUnderEnergy"; divisor?: number}
| { kind: "perUnderMember"; ref?: string; cardKind?: "メンバー" | "ライブ"; distinctNames?: boolean; cap?: number; divisor?: number}
| { kind: "perSuccessScore"; divisor: number}
| { kind: "successDiff" }
| { kind: "energyDiffAbove"; base: number }
| { kind: "handDiffBelow"; base: number }
| { kind: "perOwnCost"; divisor: number }
| { kind: "sideWaitedBladeSumRef"; ref: string }
| { kind: "perSuccessIconRef"; ref: string; icon: "score" | "draw" | "allBlade" }
| { kind: "stageCountPlus"; plus: number }
| { kind: "selectedMemberMaxHeartColor" }
| { kind: "perCheerKind"; cardKind: "メンバー" | "ライブ"; cap?: number; divisor?: number }
| { kind: "perOppDistinctFromSelected" }
| { kind: "waitingDiffBelow"; base: number }
| { kind: "discardedCheerCostDiv"; divisor: number; cap?: number }
| { kind: "discardedCheerCount" }
| { kind: "perCheerIconRef"; ref: string; icon: "score" | "draw" | "allBlade" }
| { kind: "perMovedTop"; divisor?: number }
/**
 * P-009: cards this ability actually placed on/in the deck in its latest
 * placement action （これによりデッキに置かれた／下に置いたカードN枚につき).
 * Only cards really placed count; an up-to placement counts the chosen
 * number, and a placement that could not be performed counts zero.
 */
| { kind: "perLastDeckPlaced"; divisor?: number }
| { kind: "perCheerFilter"; filter: CardFilter; divisor: number }
| { kind: "centerHeartPer"; color: number; divisor: number }
| { kind: "perStageFilter"; filter: CardFilter; divisor?: number }
| { kind: "perHandOther" }
| { kind: "perHand"; divisor?: number }
| { kind: "perReturnedUnderEnergy"; divisor?: number }
| { kind: "discardedPlus"; plus: number }
| { kind: "underEnergyPlus"; plus: number }
| { kind: "perEnergyDeck" }
| { kind: "perUnderDistinctCost" }
| { kind: "stageRefHeartColors"; ref: string }
| { kind: "perEnergy"; divisor: number }
| { kind: "paidEnergyDiv"; divisor: number }
/** P-005: stage members activated this turn by an own 『ref』 card's effect. */
| { kind: "perActivatedByRef"; ref: string; divisor?: number }
/** Stage members of 『ref』 that entered or area-moved this turn. */
| { kind: "perEnteredOrMovedRef"; ref: string; divisor?: number }
/** Cards actually drawn by the preceding draw of this ability (208). */
| { kind: "drawnCount"; divisor?: number }
/** Cards of the kind among those this ability just revealed (202). */
| { kind: "perRevealedKind"; cardKind: "メンバー" | "ライブ"; divisor?: number }
/** P-008 (281): members this ability actually changed wait -> active. */
| { kind: "perLastActivated"; divisor?: number }
/**
 * P-012: cards put into the waiting room by this member's baton touch
 * （このバトンタッチによって控え室に置かれた…1枚につき), read from the
 * entry record snapshotted at baton time.
 */
| { kind: "perBatonSource"; filter?: CardFilter; divisor?: number }
/**
 * P-015 (218/220): members this ability actually changed active -> wait
 * （これによりウェイト状態にしたメンバー1人につき). The wait cost only
 * offers members that can actually wait, so an already-waited member is
 * neither selectable nor counted (user ruling).
 */
| { kind: "perLastWaited"; divisor?: number }
/**
 * P-015 (223): cards matching the filter among those this ability just
 * put into the waiting room （これにより控え室に置いた『Liella!』の
 * メンバーカード1枚につき), e.g. the milled cards of a mill cost.
 * Only the matching kind/group counts; other milled cards do not.
 */
| { kind: "perLastToWaiting"; filter?: CardFilter; divisor?: number }
/**
 * P-020 (PL!N-bp8-028): distinct held-heart colors (six colors only;
 * colorless and ALL are not colors) of the member card this ability
 * just put into the waiting room. Zero when that card is not a member
 * card. Duplicate colors count once (user ruling).
 */
| { kind: "milledMemberColorKinds" }
/**
 * P-021 (僕たちはひとつの光 PL!-pb2-039): distinct names among the
 * combined set of own stage members and own member cards revealed by
 * cheer and still in the resolution area, filtered to 『ref』
 * members. One card designates one name so the distinct count is
 * maximized (the P-002/P-007 distinct-name principle applied to the
 * combined stage + cheer set).
 */
| { kind: "perStageCheerDistinct"; ref: string };

export type AbilityCondition =
| { type: "all"; conditions: AbilityCondition[]}
/** Aか、Bか、C場合: at least one alternative holds. */
| { type: "any"; conditions: AbilityCondition[]}
| { type: "stageOther"; ref?: string; min: number; max?: number }
| { type: "stageWaitedRef"; ref: string }
| { type: "stageActiveName"; name: string }
| { type: "stageRefCount"; ref?: string; min?: number; max?: number; exact?: number; distinctNames?: boolean}
| { type: "stageOnlyRefs"; refs: string[]}
/**
 * P-003: stage composition read at resolution time. Members count
 * regardless of active/wait unless the text specifies a state; the source
 * member counts unless the text says このメンバー以外 (stageOther).
 * Distinct group/unit/name counts assign one value per card (a card with
 * several values may be designated as any one of them, never as two
 * people); a member with no value in that category is not counted.
 */
| {
type: "stageDistinctValues";
by: "group" | "unit" | "name";
min: number;
ref?: string;
/** Specified names only （「A」、「B」のうち名前の異なるメンバー). */
names?: string[];
}
/** Every stage member's value differs （それらの…がそれぞれ異なる); 0人 is false. */
| { type: "stageAllDistinctValues"; by: "unit" | "name"; min?: number }
/** At least `count` stage members share one name / one unit name. */
| {
type: "stageSameValue";
by: "name" | "unit";
ref?: string;
count: number;
/** The shared-unit group also has pairwise different names (063). */
distinctNames?: boolean;
}
/** All stage members are in the specified state; 0人 is false. */
| { type: "stageAllState"; state: "active" | "waited" }
/**
 * Ref members on stage share a common heart color (062). Effect-gained
 * hearts count; ALL hearts are ALL, not a color, and cannot be chosen.
 */
| { type: "stageCommonHeart"; ref: string; min: number }
/** A stage member currently has the named ability, activated or not (069). */
| { type: "stageHasAbility"; trigger: AbilityTrigger }
/**
 * P-004: stage members' heart / blade / cost read as current values
 * (effect gains and losses included) unless the text says 元々持つ, which
 * reads the printed stats. ALL hearts are ALL hearts: they count as one
 * heart in a total, but never as another color in a color total or an
 * all-colors check (only a blade heart revealed by cheer is wild for live
 * success). A waited member still has its blade count; it just cannot
 * cheer.
 */
/** Own stage heart total vs the opponent's (ALL counts as one; 070). */
| { type: "stageHeartTotalCompare"; relation: "more" | "less" | "equal" }
/** A stage (or center) member whose current blade is at least `min` (071/072). */
| {
type: "stageBladeMember";
ref?: string;
area?: "center";
min: number;
/** いない場合: no such member (the source member itself counts). */
negate?: boolean;
}
/** This member's current blade count (074). */
| { type: "selfBladeMin"; min: number }
/**
 * At least `min` stage members whose current heart total is greater than
 * the printed heart total (075/076). ALL hearts count in the current
 * total; the printed total is the card's printed hearts.
 */
| { type: "stageHeartAboveOriginal"; ref?: string; min: number }
/** Every listed heart color is held by some stage member (078/079). */
| { type: "stageHeartColorsAll"; colors: number[]; ref?: string }
/** The member whose ability just resolved holds no ALL heart (080). */
| { type: "resolvedMemberNoAllHeart" }
/**
 * P-005: this-turn history. 「このターン」 runs from the first player's
 * normal phase through the live phase; the history is cleared when the
 * next turn starts, and events are recorded whether or not the card that
 * later references them had entered / been revealed / been used yet.
 * - Entering the stage is not area movement; a member whose area did not
 *   change in a formation change has not moved. Only an actual area
 *   change records `areaMoved`.
 * - An action caused by a specified card's effect requires the source
 *   card to carry the specified property (group/unit, treat-as included);
 *   the source card's kind does not matter. Rule actions and manual-assist
 *   actions have no source card, so they never satisfy a 『ref』 source.
 * - Activating an already-active member/energy changes nothing and is
 *   not recorded.
 * - `liveZonePlacedCount` counts distinct cards placed in the live-card
 *   zone this turn (086: at most 1 means this card alone was placed;
 *   any other live/member card placed makes it fail). Tentative live-set
 *   placements that are taken back before confirmation are not placed.
 * - `liveZoneNoBladeMemberToWaiting` / `deckRefreshed` /
 *   `energyToEnergyDeck` record the actual event regardless of reason
 *   (089/091/097); energy returning from under a member is not energy
 *   moving from the energy area to the energy deck.
 */
| {
type: "turnHistory";
event:
| "liveZonePlacedCount"
| "activatedMembersByRef"
| "activatedByRef"
| "gameTurn"
| "liveZoneNoBladeMemberToWaiting"
| "deckRefreshed"
| "energyToEnergyDeck"
| "oppLiveSucceeded"
| "selfMovedByRef"
| "otherStageMoved"
| "centerRefMoved";
ref?: string;
min?: number;
max?: number;
/** activatedByRef target kind (090). */
target?: "member" | "energy";
negate?: boolean;
}
/**
 * P-019: in the immediately preceding turn the opponent performed a
 * live and it did not succeed （直前のターンに相手がライブをし、それが
 * 成功していない場合）. Reads the per-player snapshot taken when the
 * previous turn ended, because perfResult itself is reset then. A
 * turn where the opponent set no live card ("none") is not ライブをした.
 */
| { type: "prevTurnOppLiveFailed" }
/**
 * P-020 (PL!-bp8-025): the member chosen by the preceding selectMember
 * step holds strictly more of the metric than every other member on
 * both stages, judged per metric with current values (heart total
 * counts ALL as one heart). A tie on that metric fails it. When there
 * is no other member to compare against, every metric counts as
 * satisfied (user ruling).
 */
| { type: "selectedExceedsAllOthers"; metric: "hearts" | "blade" | "cost" }
/**
 * P-020 (PL!N-bp3-011): this member and the member chosen by the
 * preceding selectMember step (on the opponent's stage) share at least
 * one held-heart color. Colors are the six color hearts only: an ALL
 * heart is never a color, so ALL never matches, not even ALL with ALL
 * (user ruling). Effect-gained hearts count (current values).
 */
| { type: "selectedSharesColorWithSelf" }
/**
 * P-020 (PL!N-bp3-011): this member and the chosen opponent member are
 * equal on the metric. Cost reads the current value; originalBlade
 * reads the printed/original blade count.
 */
| { type: "selectedEqualsSelf"; metric: "cost" | "originalBlade" }
/**
 * P-020 (PL!N-bp8-028): the card this ability just put into the waiting
 * room from the deck top is a member card, and every distinct
 * held-heart color of that card (six colors; colorless and ALL are not
 * colors) is held by at least one member on the own stage, reading the
 * stage members' current hearts (effect-gained included).
 */
| { type: "milledMemberColorsCovered" }
| { type: "deckCount"; min?: number; max?: number }
| { type: "handTotalBoth"; min: number }
| { type: "waitingNameIncludes"; name: string; kind?: "メンバー" | "ライブ" }
| {
type: "energyDiff";
more: "self" | "opp";
min: number;
max?: number;
}
| {
type: "handDiff";
more: "self" | "opp";
min: number;
max?: number;
}
| { type: "stageCount"; side: "self" | "opp"; min?: number; max?: number; exact?: number}
| { type: "energyCount"; min?: number; max?: number; exact?: number; compare?: "oppLess" | "oppMore"}
| { type: "successCount"; ref?: string; min?: number; max?: number; exact?: number}
| { type: "successScore"; min: number}
/**
 * P-013: ライブ中／ライブカード置き場の状態. The set is the face-up live
 * cards in the live-card zone, this card itself included; member cards
 * placed there never count toward counts, group judgements, score or
 * required-heart totals. Score and required hearts read current values
 * (effect changes included); 元々のスコア is the printed score.
 * `zoneCards` on liveZoneCount is the plain zone-emptiness wording
 * （ライブカード置き場にカードがない), which counts every card there.
 */
| { type: "liveZoneRef"; ref: string; min?: number; excludeName?: string}
| { type: "liveZoneCount"; min?: number; max?: number; zoneCards?: boolean}
/** A ライブ中 live card whose current score is at most `max` (128). */
| { type: "liveZoneScoreExists"; max: number }
/** A ライブ中 live card whose current score exceeds its printed score (132). */
| { type: "liveZoneScoreAboveOriginal" }
/**
 * P-014: このカードのスコアがNの場合 — the source live card's current
 * score (printed score adjusted by このカードのスコア±N grants fixed
 * to that card), read while it is still in the live-card zone.
 */
| { type: "ownCardScore"; exact?: number; min?: number; max?: number }
| { type: "handCount"; min?: number; max?: number; side?: "self" | "opp" }
| { type: "handNoKind"; kind: "メンバー" | "ライブ"}
| { type: "waitingCount"; min?: number; max?: number; kind?: "メンバー" | "ライブ" }
| { type: "waitingRefCount"; ref: string; kind?: "メンバー" | "ライブ"; min: number; max?: number; distinctNames?: boolean}
| { type: "cheerCount"; side: "self" | "opp"; min?: number; max?: number}
| { type: "cheerRefCount"; side: "self" | "opp"; ref?: string; kind?: "メンバー" | "ライブ"; min: number; max?: number; bladeHeart?: "has" | "none"}
| { type: "cheerCompare"; relation: "less" | "more"; kind?: "メンバー" | "ライブ"}
/**
 * P-002: count of cards in the cheer-revealed set matching a filter.
 * The set is the cards revealed by cheer and still left in the resolution
 * area （解決領域） at judgement time — additional-cheer cards left there
 * count, re-cheer discards and cards moved out by effects do not. For a
 * 【自動】「自分がエールしたとき」 ability the set is that one cheer batch.
 * filter.distinctNames counts distinct names (one card = one name).
 */
| {
type: "cheerCards";
side: "self" | "opp";
filter?: CardFilter;
min?: number;
max?: number;
exact?: number;
}
/** P-002: every cheer-revealed card of the kind belongs to one single ref. */
| { type: "cheerAllSingleRef"; kind?: "メンバー" | "ライブ"; refs: string[] }
/** P-002: held hearts of cheer-revealed member cards cover every listed color. */
| { type: "cheerMemberHeartColors"; ref?: string; colors: number[] }
/** Hearts held by own stage members (effect gains included, ALL is not a color). */
| { type: "stageHeartColorKinds"; colors: number[]; min: number }
/** Either player's success-live count. */
| { type: "successCountEither"; min: number }
/**
 * P-006: success-live zone reference, read at judgement time from the
 * cards actually in the zone. 「自分か相手の…2枚以上」 is either player's
 * zone alone reaching the count, never the combined total
 * (successCountEither). A ライブ成功時／置かれたとき ability reads the
 * count after this card has been placed (102). Score values read the
 * printed score plus constant-effect changes, and 「両方」 needs a
 * separate card for each value (107). Required hearts read the printed
 * requirement, or the changed value when an effect has changed it; the
 * ライブ中 set includes this card itself (110/111). Equal counts include
 * 0 vs 0 (108), and 「Aか、B場合」 is an OR (113). Cheer-revealed cards
 * are the cards left in the resolution area, whether the text says
 * エールにより or エールによって (112/114).
 */
| {
type: "successScoreValues";
values: number[];
mode: "any" | "both" | "exactlyOne";
}
| {
type: "successOrLiveRequiredHeart";
ref: string;
color: number;
exact: number;
}
/**
 * P-007 (212): this card's own required hearts after the preceding
 * increase/decrease of the same ability have been applied.
 */
| { type: "ownRequiredHeart"; color: number; min: number }
| { type: "milledAllSameUnit"}
| { type: "milledAllHeart"; color: number}
| { type: "discardedKind"; kind: "メンバー" | "ライブ"}
| { type: "recoveredMatches"; filter: CardFilter}
| { type: "stageHeartTotal"; color: number; min: number}
| { type: "liveRequiredHeartTotal"; color: number; min: number}
| { type: "liveScoreTotal"; min: number}
| { type: "scoreCompare"; relation: "higher" | "equal"}
/**
 * P-012: the baton-touch source(s) of this member's current stage entry,
 * snapshotted at baton time (cost / group / unit / ability possession as
 * they were then; ability removal is not considered). Area movement and
 * waiting keep the record; leaving the stage resets it with every other
 * state-based grant, and a re-debut overwrites it. No criteria at all is
 * plain 「バトンタッチして登場した／バトンタッチしていた」. With two
 * sources, any one source satisfying every criterion satisfies the
 * condition; `negate` is 「…からバトンタッチして登場していないかぎり」
 * (124), satisfied when no source matches.
 */
| { type: "batonFrom"; name?: string; ref?: string; costMin?: number; costMax?: number; costLessThanSelf?: boolean; excludeName?: string; bladeHeart?: "none"; noAbility?: boolean; negate?: boolean }
| { type: "batonEnteredRefCount"; ref?: string; min: number}
| { type: "oppWaitedExists"}
| { type: "stageHigherCostThanSelf"}
| { type: "mainPhase"}
| { type: "movedBottomCount"; ref?: string; kind?: "メンバー" | "ライブ"; min: number}
| { type: "stageNames"; names: string[]; mode: "any" | "all"}
| { type: "stageCenter"; ref?: string; costMin?: number}
| { type: "discardedMatches"; filter: CardFilter}
| { type: "milledAny"; filter: CardFilter}
| { type: "successCompare"; relation: "less" | "more" | "equal"}
| { type: "handCompare"; relation: "less" | "more"}
| { type: "enteredFromWaiting" }
| { type: "stageRefCost"; ref?: string; costMin: number; min?: number }
/** P-012 (002): `thisTurn` additionally requires the entry to be this turn's. */
| { type: "batonFromCount"; ref?: string; count: number; thisTurn?: boolean }
| { type: "energyTotalBoth"; min: number }
| { type: "successTotalBoth"; min: number }
| { type: "successScoreBoth"; min: number }
| { type: "successScoreOpp"; min: number }
| { type: "successScoreCompare" }
| { type: "successCountSide"; side: "self" | "opp"; min?: number; max?: number; exact?: number }
| { type: "stageTotalBoth"; min?: number; exact?: number }
| { type: "stageCostCompareLess" }
| { type: "centerHighestCost" }
| { type: "liveZoneAllRef"; ref: string }
| { type: "liveZoneNoAbilityExists" }
| { type: "liveRequiredAllColors" }
| { type: "liveZoneRefRequiredTotal"; ref: string; min: number }
| { type: "stageDistinctNames"; min: number }
| { type: "stageDistinctCosts"; min: number }
| { type: "stageAllAreasRefDistinct"; ref: string }
| { type: "underEnergyCount"; min: number }
| { type: "underMemberCount"; min: number; max?: number; ref?: string }
| { type: "movedThisTurn"; negate?: boolean }
| { type: "selfWaited" }
| { type: "activeEnergyExists" }
| { type: "oppWaitedCount"; min: number }
| { type: "stageRefHeartTotal"; ref: string; color: number; min: number }
| { type: "surplus"; side: "self" | "opp"; min?: number; max?: number; color?: number }
| { type: "oppSucceededNoSurplus" }
| { type: "surplusLost"; side: "self" | "opp"; min: number }
| { type: "frontOppCostHigher" }
| { type: "stageSideOriginalBlade"; blade: number }
| { type: "mostHeartsSelf" }
| { type: "stageCostMinExists"; costMin: number; scope: "self" | "either" }
| { type: "cheerBladeHeartKinds"; min: number; colors?: number[]; includeAll?: boolean }
| { type: "cheerSameGroupMembers"; min: number }
| { type: "cheerIconRef"; ref: string; icon: "score" | "draw" | "allBlade"; min: number }
| { type: "selectedMemberBladeMin"; min: number }
| { type: "selectedMemberMostBlade" }
| { type: "selfCostMin"; min: number }
| { type: "waitingDistinctLive"; by: "name" | "group"; min: number }
| { type: "discardedNotRef"; ref: string }
| { type: "movedBottomHeartTotal"; min: number }
| { type: "movedBottomCostTotalIn"; values: number[] }
| { type: "revealedCostTotalIn"; values: number[] }
| { type: "enteredCountThisTurn"; min: number }
| { type: "stageRefCostTotal"; ref: string; min: number }
| { type: "successIconRef"; ref: string; icon: "score" | "draw" | "allBlade"; min?: number; max?: number }
| { type: "batonFromCostTotal"; total: number }
| { type: "revealedHandKind"; kind: "メンバー" | "ライブ" }
| { type: "cheerDiscardedCount"; min: number }
| { type: "positionCenter" }
| { type: "stageRefMovedThisTurn"; ref: string }
| { type: "successScoreMax"; max: number }
| { type: "stageBladeTotal"; min: number }
| { type: "stageWaitingDistinctRef"; ref: string; min: number }
| { type: "stageMemberHeartMin"; color: number; min: number }
| { type: "revealedOppHandNoLive" }
| { type: "waitingHasBoth"; ref: string }
| { type: "movedBottomAny"; filter: CardFilter }
| { type: "liveZoneOnlyRefRequiredColorsTotal"; ref: string; colors: number[]; min: number }
| { type: "previousActionDone" }
| { type: "previousActionNotDone" }
/**
 * P-001: condition over the set of cards the immediately preceding action
 * of this same ability actually revealed / moved （それら・これにより…）.
 * - source "lastCards": latest card set produced by this ability
 *   (mill / discard / reveal / recover / cheer trigger batch …)
 * - source "toWaiting": latest set this ability put into the waiting room
 *   (cost payments included)
 * - source "movedBottom": latest set this ability put under the deck
 * - source "revealed": latest set this ability revealed
 * - source "cheer": the cheer batch that triggered this ability
 * mode "all" additionally requires the requested number of cards to have
 * actually been processed (3枚指定で2枚しか置けなければ不成立、0枚も不成立).
 */
| {
type: "lastSet";
source: "lastCards" | "toWaiting" | "movedBottom" | "revealed" | "cheer";
mode: "all" | "any" | "count";
filter?: CardFilter;
min?: number;
max?: number;
exact?: number;
/** Distinct blade-heart colors （桃赤黄緑青紫橙のみ） among matching cards. */
bladeHeartColorKindsMin?: number;
}
/** P-001: members the preceding action actually activated / entered / moved. */
| {
type: "lastMembers";
action: "activated" | "entered" | "moved";
side?: "self" | "opp";
filter?: CardFilter;
min?: number;
}
| { type: "resolvedMemberMoved" }
| { type: "cheerNoBladeHeart" }
| { type: "cheerNoKind"; kind: "メンバー" | "ライブ" }
| { type: "lastGainCostMin"; min: number }
| { type: "enteredFromNotHand" }
| { type: "enteredRefThisTurn"; ref: string }
| { type: "milledAllKind"; kind: "メンバー" | "ライブ" }
| { type: "positionSide"; side: "left" | "right" }
| { type: "stageCostCompareHigher" }
| { type: "stageRefCostTotal"; ref: string; min: number }
| { type: "allAreasRefCostTotal"; ref: string; min: number }
| { type: "stageRefsCostTotal"; refs: string[]; min: number }
| { type: "stageOtherCostExact"; cost: number }
| { type: "centerCostHigherOpp"; ref: string }
| { type: "stageDistinctNamesCosts"; min: number }
| { type: "stageNamedCostHigher"; lowerName: string; higherName: string }
| { type: "sideSameCost" }
| { type: "ownHigherThanAllOpp" }
| { type: "cheerNamesAll"; names: string[] }
| { type: "cheerAllRef"; ref: string; kind?: "メンバー" | "ライブ" }
| { type: "revealedCostTotalIn"; values: number[] }
| { type: "batonCostTotalExact"; total: number }
/**
 * P-016: declaration -> reveal -> comparison. The declare steps store
 * declaredColor / declaredName / declaredNumber in the resolution
 * context; these conditions read the stored value against the set this
 * ability actually revealed / milled. The set is the recorded action
 * set, so a card already moved to hand by an earlier branch still
 * counts for a later branch (user ruling: an exact cost match runs
 * both branches).
 */
/** Revealed member cards holding the declared color as a possessed
 * heart plus revealed live cards whose required hearts include the
 * declared color total at least `min` （現在値: deck cards read printed). */
| { type: "revealedDeclaredColorCount"; min: number }
/** A member card milled by this ability whose name includes the declared name. */
| { type: "milledDeclaredName" }
/** The revealed card is a member card and its cost compares to the declared number. */
| { type: "revealedMemberCostVsDeclared"; relation: "gte" | "lte" }
/** Every own energy is active; no energy at all is false. */
| { type: "energyAllActive" }
| { type: "selectedLiveNameInSuccess" }
/** Named members in specified areas (0=left, 1=center, 2=right). */
| { type: "stageAreaNames"; areas: Array<{ area: number; name: string }> }
/** The member in the specified area has the ref and current heart count. */
| { type: "stageAreaMemberHeart"; area: number; ref?: string; color: number; min: number }
/** A stage member (optionally of the ref) has energy under it. */
| { type: "stageUnderEnergyExists"; ref?: string };

export type GainTarget =
| "self"
| "player"
| "ownMember"
| "allRef"
| "allOtherRef"
| "centerRef"
| "lastSelected"
| "batonEntered"
/** Own stage members that actually changed area this turn (P-005). */
| "movedMembers"
/** Member sharing a constituent name with the card just put into the waiting room. */
| "sameNameAsDiscarded"
/**
 * P-011 (300): member sharing a group name with the card just put into
 * the waiting room. One matching group is enough when either card has
 * several; the source member itself may be chosen.
 */
| "sameGroupAsDiscarded"
/** P-008 (283): the member(s) this ability actually activated, plus itself. */
| "lastActivatedAndSelf"
/**
 * P-015: the members just chosen by a selectMembersUpToDiscarded step
 * （それらは…を得る), fixed at resolution time.
 */
| "selectedMembers"
/** The member in the specified area (gain step `area`). */
| "areaMember"
/** Members that entered this turn, optionally excluding a ref (gain step `excludeRef`). */
| "enteredMembers"
/** P-019: every member on the opponent's stage （相手のステージにいるすべてのメンバー). */
| "allOppMembers"
/** P-019: every member on both stages （自分と相手のステージにいるメンバー). */
| "allMembersBoth";

export type EffectStep = (
| { type: "draw"; count: number | CountFormula; side?: "self" | "opp" | "both"}
| { type: "drawToHandSize"; size: number}
| {
type: "discard";
count: number;
countFormula?: CountFormula;
filter?: CardFilter;
upTo?: boolean;
side?: "self" | "opp";
/**
 * P-014: an optional action that discards exactly this many cards
 * （手札を2枚控え室に置いてもよい。そうした場合、…). With fewer cards
 * the action cannot be performed at all — never a partial discard
 * that still satisfies そうした場合.
 */
exact?: boolean;
/**
 * P-014 (173): the discard count may not exceed how many cards
 * matching this filter can currently be recovered from the waiting
 * room, because the same number must then be recovered
 * （置いた枚数と同じ枚数回収する。0枚は0枚）.
 */
capByWaitingFilter?: CardFilter;
}
| { type: "handToDeckBottom"; count: number; filter?: CardFilter; ordered?: boolean; side?: "self" | "opp" }
| { type: "handToDeckTop"; count: number; filter?: CardFilter; ordered?: boolean; side?: "self" | "opp" }
| { type: "mill"; count: number | CountFormula; from?: "top" | "bottom"; side?: "self" | "opp" | "both" }
| {
type: "peek";
count: number | CountFormula;
action:
| "search"
| "reorderTop"
| "handTopWaiting"
| "reorderAllTop"
| "reorderTopBottom"
| "searchRestTop"
| "topOne"
| "topUpTo"
| "searchUnderSelf"
| "searchEnterOrHand";
filter?: CardFilter;
pickCount: number;
optionalPick: boolean;
/** Peek at the bottom of the deck instead of the top. */
fromBottom?: boolean;
/** Whose deck is peeked (player-choice effects). */
side?: "self" | "chosen";
}
| {
type: "recover";
filter?: CardFilter;
count: number;
upTo?: boolean;
from: "waiting" | "cheer" | "success" | "milled";
to: "hand" | "deckTop" | "deckBottom" | "liveZone" | "waiting" | "success";
countFormula?: CountFormula;
/**
 * P-009: the player indicates the order in the selection UI. For a
 * deck-bottom placement the first selected card becomes the bottom-most
 * card and each next selection stacks on top of it; for deck-top the
 * first selected card is the top-most.
 */
ordered?: boolean;
shuffle?: boolean;
optional?: boolean;
/** Whose waiting room / deck ("opp": 相手の控え室→相手のデッキ, 161). */
side?: "self" | "chosen" | "opp";
/** 062: only cards holding a heart color common to the stage ref members. */
commonHeartRef?: string;
/**
 * P-009 (162): insert at this position counted from the deck top
 * (4 = 上から4枚目, three cards above it). When the deck holds fewer
 * cards above the position, refresh fills the gap from the waiting
 * room (the chosen card itself is held out of the refresh).
 */
deckPosition?: number;
/**
 * P-009 (160): several categories chosen in one selection, each up to
 * its own count. One physical card can fill only one category, even
 * when it matches several.
 */
filterGroups?: Array<{ filter: CardFilter; count: number; upTo?: boolean }>;
/**
 * P-014 (173): recover exactly as many cards as this ability put into
 * the waiting room （これにより控え室に置いたカードと同じ枚数).
 * Zero placed recovers zero; a shortfall recovers nothing rather
 * than a partial number. The discard side is capped beforehand
 * (`capByWaitingFilter`) so the same number is always recoverable.
 */
countSameAsDiscarded?: boolean;
/**
 * P-014: the opponent chooses from their own waiting room and adds
 * the card to their own hand （相手は自身の控え室から…手札に加える),
 * unlike 161 where the ability user chooses the opponent's cards.
 */
chooser?: "opp";
}
/**
 * P-014 (174): choose a live card in the waiting room and optionally
 * pay energy equal to its score; only then add that card to hand
 * （そのカードのスコアに等しい数の[E]を支払ってもよい。そうした場合、
 * そのライブカードを手札に加える). The score is the printed score
 * of the waiting-room card. No target, or not paying, recovers
 * nothing; the preceding cost may still have been paid.
 */
| { type: "recoverByScoreEnergy"; filter?: CardFilter }
/**
 * P-011 paired gains (302/306): consecutive gain steps normally share
 * the member chosen for the first step （ハートとブレードを同じメンバーが
 * 得る). `selectNew` instead chooses a second member at resolution
 * time; `excludePreviousGain` keeps it a different member, and
 * `differentNameFromPreviousGain` additionally requires a name
 * designation different from the first member's (one card, one name,
 * maximized). When the first member could not be chosen, the second
 * gain still proceeds on its own (partial grant).
 */
| { type: "gainHeart"; hearts: number[]; target: GainTarget; ref?: string; name?: string; names?: string[]; filter?: CardFilter; countFormula?: CountFormula; cap?: number; selectNew?: boolean; excludePreviousGain?: boolean; differentNameFromPreviousGain?: boolean; area?: number; excludeRef?: string }
| { type: "gainHeartChoice"; colors: number[]; count: number; target: GainTarget; ref?: string; filter?: CardFilter; countFormula?: CountFormula; setHearts?: boolean; selectNew?: boolean; excludePreviousGain?: boolean; differentNameFromPreviousGain?: boolean; area?: number; excludeRef?: string }
| { type: "gainBlade"; count: number; target: GainTarget; ref?: string; name?: string; names?: string[]; filter?: CardFilter; countFormula?: CountFormula; cap?: number; selectNew?: boolean; excludePreviousGain?: boolean; differentNameFromPreviousGain?: boolean; area?: number; excludeRef?: string }
/**
 * P-011 (298): until live end, own member cards revealed by cheer after
 * this grant that meet the printed-cost ceiling and held no blade heart
 * before the grant have the named blade heart. The cost is the printed
 * value and the non-blade check reads the pre-grant state, so several
 * such grants stack.
 */
| { type: "grantCheerBladeHeart"; colorName: string; count: number; costMax: number }
| { type: "score"; amount: number; target?: "card" | "total"; countFormula?: CountFormula; cap?: number }
| {
type: "waitMembers";
/** "both": 自分と相手のステージ (282); the source member is included. */
side: "self" | "opp" | "both";
count: number;
upTo?: boolean;
filter?: CardFilter;
excludeSelf?: boolean;
skipNextActive?: boolean;
/**
* P-008: the original-blade ceiling is read at resolution time.
* underEnergyPlus (286): energy cards under this member (the cost one
* included) + plus. waitedOriginalMinus (289): the original blade of
* the member waited as this ability's cost, minus this many.
*/
bladeMaxFormula?:
| { kind: "underEnergyPlus"; plus: number }
| { kind: "waitedOriginalMinus"; minus: number };
/** The opponent chooses which of their members waits (相手は、自身の…). */
chooser?: "opp";
}
| {
type: "activateMembers";
/** "both": no side qualifier in the text (either stage may be chosen). */
side: "self" | "opp" | "both";
count: number;
upTo?: boolean;
filter?: CardFilter;
excludeSelf?: boolean;
}
| { type: "energyPlace"; count: number | CountFormula; wait: boolean; side?: "self" | "opp" | "both"; skipNextActive?: boolean}
| { type: "energyActivate"; count: number | "all" | CountFormula}
| { type: "energyReturn"; count: number}
| { type: "payEnergy"; count: number}
| { type: "waitSelf"; skipNextActive?: boolean}
| { type: "activateSelf"}
| { type: "memberToWaiting"; count: number; filter?: CardFilter; excludeSelf?: boolean}
| { type: "discardAllHand"}
/**
 * P-012 (116): discard from hand until `size` cards remain. A hand at or
 * below the size discards nothing. Both-players text expands to two
 * steps, ability user first, then the opponent; each player chooses
 * from their own hand.
 */
| { type: "discardToHandSize"; size: number; side: "self" | "opp" }
/**
 * P-012 (125): choose up to `keep` hand cards to keep; the rest are
 * shuffled under the deck. A hand at or below `keep` keeps everything
 * with no shuffle (user ruling). Both-players text expands user first.
 */
| { type: "keepHandShuffleBottom"; keep: number; side: "self" | "opp" }
/**
 * P-012 (120/123): the very card(s) this baton touch put into the
 * waiting room, chosen among the entry record's sources still there.
 */
| { type: "recoverBatonSource"; filter?: CardFilter; count: number; to: "hand" | "underSelf" }
/**
 * P-012 (122): this card (in the waiting room after a baton touch) goes
 * under the member that entered by that baton touch; if that member has
 * left the stage, nothing happens.
 */
| { type: "selfUnderBatonEntered" }
| { type: "setHeartsColor"; color: number; ref?: string }
/** P-008: ライブ終了時まで、元々持つ[ブレード]の数はNつになる (center ref member). */
| { type: "setOriginalBlade"; count: number; ref?: string }
| { type: "selfToWaiting"}
| { type: "selfHandToWaiting"}
| { type: "selfWaitingToDeckBottom"}
| { type: "revealHand"; filter?: CardFilter; count?: number}
| { type: "positionChangeSelf"; optional?: boolean; areaRefs?: string[]; excludeCenter?: boolean}
| { type: "formationChange"; optional?: boolean}
| {
type: "enterFromHand";
filter?: CardFilter;
count: number;
area?: "any" | "empty" | "sourceArea";
optional?: boolean;
/** Only the card just recovered to hand by this ability （そのカード). */
recoveredOnly?: boolean;
}
| {
type: "enterFromWaiting";
filter?: CardFilter;
count: number;
area: "sourceArea" | "empty" | "any" | "removedArea";
/** Enter in wait state （ウェイト状態で登場させる). */
waited?: boolean;
/** Up to `count` members may enter (sequential prompts, may stop early). */
upTo?: boolean;
/** Sum of entered members' costs must stay at or below this. */
costTotalMax?: number;
/** The exact card just put into the waiting room by this ability. */
sameCardAsRemoved?: boolean;
/** Cost equals the removed member's cost plus this amount. */
costEqualsRemovedPlus?: number;
/** Whose waiting room / stage (both-players effects use "opp" for the other). */
side?: "self" | "opp";
}
/** Energy under this member; `from` is where the card text takes it from. */
| { type: "energyUnderSelf"; count: number; from: "energyDeck" | "energyArea" }
| { type: "enterSelfFromWaiting"}
| { type: "triggerEnter"; ref?: string; optional?: boolean}
| { type: "requiredHeartDelta"; hearts: number[]; side: "self" | "opp"; countFormula?: CountFormula; cap?: number }
| { type: "memberToHand"; filter: CardFilter; count: number; optional?: boolean }
| { type: "selfLiveToHand" }
| { type: "enterFromHandSameCostAsReturned"; ref: string }
| { type: "liveCardScoreRequiredDelta"; score: number; hearts: number[] }
| { type: "cheerExtra"; count: number | CountFormula; cap?: number }
| { type: "shuffleDeck"}
| { type: "waitingAllToDeckBottom"; filter?: CardFilter; side?: "self" | "both"}
| { type: "revealUntil"; filter: CardFilter}
| { type: "revealUntilChoice"; filters: CardFilter[]}
/** Grant 「【常時】ライブの合計スコアを+Nする。」until live end. */
| {
type: "grantScore";
amount: number;
target: "self" | "waitedMember" | "ownMembersUpTo" | "mostHeartsMember";
count?: number;
ref?: string;
}
/** Grant a 【ライブ成功時】 ability until live end. */
| { type: "grantLiveSuccess"; steps: EffectStep[]; label: string }
/** Grant 「【自動】相手のパフォーマンスフェイズ終了時、相手は余剰ハートをすべて失う。」 */
| { type: "grantSurplusLoss" }
/** Grant 「【常時】自分のステージにいる『REF』のメンバーは、[tokens]を得る。」 */
| { type: "grantConstantGainAllRef"; ref: string; hearts: number[]; blade: number }
| { type: "loseSurplus"; side: "self" | "opp" }
| { type: "scorePerSurplus"; color: number; per: number; cap: number }
| { type: "scoreSet"; value: number }
/** 自分か相手を選ぶ: later steps with side:"chosen" apply to that player. */
| { type: "choosePlayer" }
/** ステージのメンバー1人を選ぶ (stored for later steps). */
| { type: "selectMember"; filter: CardFilter; side?: "self" | "opp" }
| { type: "triggerLiveStartSelected"; optional?: boolean }
| { type: "triggerEnterSelfAndOther"; ref: string }
| {
type: "convertHeartsSelected";
fromColors: number[];
toColor: number;
threshold: number;
scoreAmount: number;
}
| { type: "setCostFromSelected"; minus: number }
| { type: "memberCostDelta"; amount: number; target: "selected" | "self" | "ownMember"; ref?: string; countFormula?: CountFormula; cap?: number }
/** Energy from the energy deck / energy area under a chosen own member. */
| { type: "energyUnderMember"; count: number; from: "energyDeck" | "energyArea"; ref?: string; excludeSelf?: boolean; optional?: boolean }
/** Put a card under this member. */
| {
type: "putUnderSelf";
from: "waiting" | "hand" | "cheer" | "liveZone";
filter?: CardFilter;
count: number;
optional?: boolean;
}
| {
type: "positionChangeSelected";
side?: "self" | "opp";
/** Move to the area in front of this member (mirror-image assumption). */
destination?: "frontOfSelf" | "center";
}
/** Both players rotate center->left, left->right, right->center (068). */
| { type: "rotateStageBoth" }
/** Both players position-change their center member (each chooses own destination). */
| { type: "centerPositionChangeBoth" }
/** Choose one own live-zone card (stored for a following condition). */
| { type: "selectLiveCard"; filter?: CardFilter }
/** Reveal the top N deck cards into the resolution area (057/202). */
| { type: "revealDeckCards"; count: number | CountFormula }
/**
 * P-016: declare a heart color （好きなハートの色を1つ指定する). The
 * chosen color is stored in the resolution context and read by the
 * revealedDeclaredColorCount condition after the reveal.
 */
| { type: "declareColor" }
/** P-016: declare one member name of the ref （『REF』のメンバーの名前を1つ選ぶ). */
| { type: "declareName"; ref: string }
/** P-016: declare one number （数1つを選ぶ), read by revealedMemberCostVsDeclared. */
| { type: "declareNumber" }
/** P-016: move every card still in the revealed set to hand. */
| { type: "revealedToHand" }
/** P-016: return every card still in the revealed set to the deck top, in reveal order. */
| { type: "revealedToDeckTop" }
/** Choose one revealed card; no candidate means 対象不在で処理しない. */
| { type: "chooseRevealedCard"; filter: CardFilter }
/** Grant each heart color the chosen card holds, one each (057). */
| { type: "grantHeartsFromChosenCard" }
/**
 * P-015 (217): this member gains, until live end, one heart of each
 * distinct held-heart color among the member cards this ability just
 * put into the waiting room （それらのカードが持つハートの色1つにつき、
 * その色のハートを1つずつ得る). Colors are the six held-heart colors;
 * colorless and ALL are not colors, and duplicate colors count once.
 */
| { type: "gainDiscardedHeartColors" }
/**
 * P-015: choose up to as many own stage members matching the filter as
 * cards this ability just put into the waiting room （これにより控え室に
 * 置いたカードの枚数に等しい数まで選ぶ); a following それらは gain
 * applies to exactly those members. Zero placed chooses nobody.
 */
| { type: "selectMembersUpToDiscarded"; filter: CardFilter }
/** Put every card revealed by revealDeckCards into the waiting room. */
| { type: "discardRevealedDeckCards" }
| { type: "cannotWaitGrant"; filter: CardFilter }
| { type: "cheerCountDelta"; amount: number }
| { type: "cannotLive" }
| { type: "negateLiveStart" }
/**
 * P-017: negate every ability of one trigger kind on one stage member
 * until live end （メンバー1人のすべての【ライブ成功時】能力を、ライブ
 * 終了時まで、無効にする). Candidates are members that actually hold a
 * not-yet-negated ability of that trigger (user ruling: a member that
 * cannot be negated cannot be chosen). The step records whether it
 * newly negated anything, which a following これにより無効にした場合
 * (previousActionDone) reads.
 */
| { type: "negateMemberAbilities"; side: "self" | "opp"; trigger: "liveStart" | "liveSuccess"; filter?: CardFilter }
/**
 * P-017: negate this card's own abilities of one trigger kind
 * （このカードの【ライブ成功時】能力を無効にする). The flag lives on
 * the source member / live slot itself and lasts until live end.
 */
| { type: "negateSelfAbilities"; trigger: "liveStart" | "liveSuccess" }
/**
 * P-017: this turn, members on both stages do not become active by
 * effects （効果によってはアクティブにならない). Rule-based active
 * phase activation is not an effect and is not blocked.
 */
| { type: "noEffectActivateThisTurn" }
/**
 * P-017: arm the tie block — when the live winner is determined, if
 * both players' live score totals are equal, neither player may place
 * a card into the success-live zone until live end.
 */
| { type: "armSuccessTieBlock" }
/** P-017: until live end, own cheer is performed from the deck bottom. */
| { type: "cheerFromBottomUntilLiveEnd" }
| { type: "requiredHeartSet"; hearts: number[] }
| { type: "delayedRequiredDelta"; hearts: number[]; side: "opp" }
| { type: "liveSetLimitDelta"; amount: number }
| { type: "revealTop" }
/** Move a live-zone card matching the filter to the top of the deck. */
| { type: "liveZoneToDeckTop"; filter?: CardFilter; count: number }
/** Move the card(s) revealed by this ability from hand to the success-live zone. */
| { type: "revealedToSuccess" }
| { type: "waitOppByRevealedCost"; bladeMax: number }
| { type: "revealedHandToDeckBottom" }
| { type: "revealHandVariable"; filter: CardFilter }
| { type: "oppDiscardOrGrantScore"; amount: number }
| { type: "revealRandomHand" }
| { type: "revealOppHandRandom"; count: number }
| { type: "discardAllCheer" }
| { type: "reCheer" }
| { type: "discardCheerCards"; filter?: CardFilter; count: number; upTo?: boolean; optional?: boolean }
| { type: "peekTopOptionalBottom"; side?: "self" | "chosen" }
| { type: "peekTopOptionalWaiting"; side?: "self" | "chosen" }
| { type: "peekBottomInsert"; position: number }
| { type: "energyUnderBatonEntered"; count: number; from: "energyDeck" | "energyArea" }
| { type: "energyUnderEntered"; count: number; from: "energyDeck" | "energyArea" }
| { type: "enterFromUnderSelf"; filter: CardFilter; optional?: boolean }
| { type: "underCardsToDeckTop"; ref: string }
| { type: "bladeHeartColorConvert"; toColor: number }
| { type: "revealedHandToDeckTop" }
| { type: "requiredDeltaPerMovedHeart"; color: number }
| { type: "gainHeartChoiceConditionalNoColor"; ref: string; min: number }
| { type: "activateLastWaited"; hearts: number[]; blade: number }
| { type: "recoverMovedToWaiting" }
| { type: "movedLiveToDeckTopOrBottom" }
| { type: "movedLiveUnderSelf" }
| { type: "selfWaitingToHand" }
| { type: "placeLiveFromHand"; name: string }
| { type: "gainResolvedMember"; hearts: number[]; blade: number; ifNoAllHeart?: boolean }
| { type: "positionChangeResolvedMember" }
| { type: "payEnergyOrDiscard"; energy: number; discard: number }
/**
 * P-022 (ウィーン・マルガレーテ): 手札をN枚控え室に置かないかぎり、自分の
 * エネルギーM枚をエネルギーデッキに置く. The player chooses the discard
 * or the return; with an empty hand the return is forced (Q262), and the
 * returned energy is any one energy, active or waited (user ruling).
 */
| { type: "discardOrEnergyReturn"; discard: number; energy: number }
| { type: "payEnergyVariable"; max?: number }
| { type: "enterFromCheer"; filter: CardFilter; optional?: boolean }
| { type: "triggerEnterWaiting"; filter: CardFilter }
/**
 * P-018: activate one 【登場】 ability of the card this ability just put
 * into the waiting room as its cost （これにより控え室に置いたカードの
 * 【登場】能力1つを発動させる). The borrowed ability resolves as the
 * source member's own ability: 「このメンバー」 in its text refers to
 * the borrowing member, and its conditions are judged then — an unmet
 * condition (including every debut-method condition, because a borrowed
 * activation is not a debut) makes it fizzle. `filter`, when present,
 * gates the whole step on the discarded card matching it (Ginco: a card
 * outside the filter is simply discarded as cost and nothing happens).
 * `freeCost` activates without paying the borrowed ability's cost
 * (Ginco); otherwise its cost is paid normally and an unpayable cost
 * means no activation (Kinako, user ruling). `gain` records the
 * borrowed ability on the source member until live end (Ginco's
 * 「ライブ終了時まで…得る」); it leaves with the member.
 */
| { type: "borrowDiscardedEnter"; filter?: CardFilter; freeCost: boolean; gain?: boolean }
/**
 * P-019: choose `count` cards matching the filter (名前の異なるライブ
 * カード2枚) from the own waiting room and hold them in the resolution
 * context; the opponent then picks one of them (oppChosenToHand). The
 * cards stay in the waiting room until the opponent has chosen. When
 * fewer than `count` candidates can satisfy the filter (distinct
 * names included) the step does nothing at all — the ability fizzles
 * (user ruling: 2枚なければ不発、同名のカードしかない場合も不発).
 */
| { type: "selectWaitingForOppChoice"; filter: CardFilter; count: number }
/**
 * P-019: the opponent chooses one of the cards held by
 * selectWaitingForOppChoice; the chosen card moves from the waiting
 * room to the ability user's hand and the rest stay where they are.
 */
| { type: "oppChosenToHand" }
| { type: "additionalCostChoice" }
| { type: "setHeartsFromUnder" }
/** Put chosen waiting-room card(s) under a chosen own stage member. */
| { type: "putUnderMember"; from: "waiting"; filter?: CardFilter; count: number }
/** Reveal the deck top and add it to hand (recorded as recovered). */
| { type: "revealTopToHand" }
/** Move the card chosen by chooseRevealedCard from the revealed set to hand. */
| { type: "revealedChosenToHand"; filter?: CardFilter }
/** Members this ability actually waited do not activate next active phase. */
| { type: "skipNextActiveLastWaited" }
/**
 * Return energy from under a chosen own member: any number / all / one,
 * to the energy deck or waited into the energy area. The number actually
 * returned is recorded for a following proportional grant / condition.
 */
| { type: "underEnergyReturn"; mode: "any" | "all" | "one"; to: "energyDeck" | "energyAreaWaited"; optional?: boolean }
/**
 * P-021 (小泉花陽 PL!-pb2-017): move up to `count` cards from under
 * this member into the waiting room, chosen by the player
 * （このメンバーの下にあるカードをN枚まで控え室に置いてもよい). The
 * cards actually moved are recorded as a to-waiting action, so a
 * following perLastToWaiting count reads exactly the placed number
 * (zero placed generates zero follow-up choices).
 */
| { type: "underToWaiting"; count: number; upTo?: boolean }
/**
 * P-021: expand `steps` `count` times in place when this step is
 * reached （置いたカード1枚につき、…する). The count is resolved
 * once, at that moment; every expansion re-prompts its choices, so
 * the target and the branch are chosen fresh each time and the same
 * member may be chosen repeatedly (user ruling for 小泉花陽).
 */
| { type: "repeatSteps"; count: number | CountFormula; steps: EffectStep[] }
/**
 * P-021 (鬼塚夏美 PL!SP-bp5-009): the procedure in `steps` has just
 * run once; offer to run it again, up to `remaining` more times
 * （この手順をさらにN回まで繰り返してもよい). Continuing or
 * stopping is chosen every time; a member waited by the procedure
 * may keep repeating, and a deck-out mid-procedure interrupts with
 * the usual refresh (user rulings).
 */
| { type: "repeatOptional"; remaining: number; steps: EffectStep[] }
/**
 * P-021 (キセキヒカル PL!S-cl1-012): for each 『ref』 live card in
 * the own success-live zone — duplicate names count per copy — the
 * player may choose up to one waiting-room live card with the same
 * name per success card (user ruling), then places the chosen cards
 * on the deck top in the chosen order (first selected = top-most).
 * Choosing none at all is allowed (1枚まで).
 */
| { type: "successMatchToDeckTop"; ref: string }
| { type: "conditional"; condition: AbilityCondition; conditionText?: string; steps: EffectStep[]}
| {
type: "choice";
options: Array<{ label: string; steps: EffectStep[]; supported: boolean}>;
/** Condition met: choose 1 or more distinct options instead of exactly 1. */
multi?: { condition: AbilityCondition; conditionText?: string };
/** Repeat the choice this many times (同じ選択肢を2回以上選んでもよい). */
repeat?: CountFormula;
allowDuplicate?: boolean;
/**
* P-008 (284/287): exactly one of member-activate / energy-activate.
* A branch is only choosable when its specified count can be met
* (energy branch: that many waited energy; member branch: that many
* matching members, already-active ones included when the text does
* not specify a state).
*/
activateChoice?: boolean;
/** The opponent makes this choice (相手は…か…に置く). */
chooser?: "opp";
/**
 * P-019: the opponent answers a printed question （相手に「…？」と聞く).
 * "aiScream" is 愛♡スクリ～ム！'s 「何が好き？」: the three flavor
 * answers share one effect, so the options are the three effect
 * groups (flavors / あなた / それ以外). When the answering side is
 * the auto opponent it answers with a tactical judgment and logs its
 * reasoning; a human answerer picks with the choice buttons.
 */
oppQuestion?: "aiScream";
}
| { type: "optional"; label: string; steps: EffectStep[]}
| { type: "manual"; reason: string}
) & { isCost?: boolean};

/**
 * One structured effect of a 【常時】 ability. Constant abilities are not
 * resolved once; the engine re-evaluates them whenever hearts, blades,
 * score, required hearts or costs are computed, so each effect carries the
 * zone it applies in and an optional condition checked at that moment.
 */
export type ConstantEffect =
| {
kind: "gain";
hearts: number[];
blade: number;
bladeSet?: number;
condition?: AbilityCondition;
countFormula?: CountFormula;
target:
| "self"
| "centerRef"
| "allRef"
| "allMembersBoth"
| "frontOpp"
| "membersWithUnderRef"
| "holderOfUnderRef";
ref?: string;
zone: "stage" | "success";
/** Front-opponent gain only applies to members at or below this cost. */
costMax?: number;
}
| {
kind: "score";
amount: number;
condition?: AbilityCondition;
nonStacking?: boolean;
zone: "stage" | "liveZoneOrSuccess";
}
| { kind: "successScoreSelf"; amount: number; condition?: AbilityCondition }
| {
kind: "stageCost";
amount: number;
condition?: AbilityCondition;
countFormula?: CountFormula;
}
| {
kind: "handCost";
amount: number;
condition?: AbilityCondition;
countFormula?: CountFormula;
}
| {
kind: "playCostReduction";
amount: number;
filter: CardFilter;
condition?: AbilityCondition;
zone: "stage" | "success";
nonStacking?: boolean;
}
| {
kind: "requiredHeart";
hearts: number[];
side: "self" | "opp";
filter?: CardFilter;
condition?: AbilityCondition;
zone: "stage" | "success";
nonStacking?: boolean;
}
| { kind: "treatAs"; refs: string[] }
| { kind: "doubleBaton" }
| { kind: "cannotBaton"; ref?: string }
| { kind: "cannotLiveAlone" }
| { kind: "cannotSuccess" }
| { kind: "altSuccessFromWaiting"; ref: string }
| { kind: "noActivePhaseSelf" }
| { kind: "oppNoActivePhase" }
| { kind: "cheerFromBottom" }
| { kind: "negateLiveStart" }
| { kind: "cannotPlayUnlessRef"; ref: string }
| { kind: "activatedLock"; costMax: number; condition?: AbilityCondition }
| { kind: "cannotWaitByOpp"; condition?: AbilityCondition }
| {
kind: "grantLiveSuccess";
steps: EffectStep[];
label: string;
condition?: AbilityCondition;
}
| { kind: "batonReductionBonus"; ref: string }
| { kind: "frontWaitedEnter"; heartTotalMax: number }
| { kind: "successCountDouble"; ref: string }
| { kind: "successScoreRefBonus"; amount: number; condition?: AbilityCondition }
| {
kind: "underGrant";
timings: Array<"activated" | "liveStart" | "liveSuccess">;
filter: CardFilter;
}
| {
kind: "optionalPlayCost";
mode: "shuffleWaitingMembers" | "discardNamed" | "waitDistinctRef";
amount?: number;
costSet?: number;
names?: string[];
/** waitDistinctRef: unit/group ref of the members to wait. */
ref?: string;
/** waitDistinctRef: how many differently-named members to wait. */
count?: number;
};

/**
* The common classification every ability is reduced to, whether or not it
* can be auto-resolved:
* - when: trigger timing （登場時 / ライブ開始時 / 起動 / 常時 / 自動の誘発文 …)
* - condition: どんなときに（判定条件。判定できないものは手動に倒す）
* - cost: 「：」より前の文章。支払いが命令列の先頭で必ず実行される
* - commands: 何をする（決まった命令部品の並び）
*/
export interface AbilityClassification {
when: string[];
condition: string[];
conditionSupported: boolean;
cost: string | null;
costOptional: boolean;
commands: string[];
status: "auto" | "partial" | "manual";
}

export interface ParsedAbility {
index: number;
triggers: AbilityTrigger[];
/** Event phrase of an 【自動】 ability （いつ), when it is not a fixed timing. */
triggerText?: string;
/** Structured trigger event for autoEvent abilities. */
autoEvent?: AutoEventSpec;
/** Structured effects for 【常時】 abilities (re-evaluated continuously). */
constantEffects?: ConstantEffect[];
raw: string;
body: string;
supported: boolean;
partial: boolean;
manualReason?: string;
oncePerTurn?: number;
position?: "center" | "left" | "right" | "side";
activationZone: "stage" | "hand" | "waiting";
activationCondition?: AbilityCondition;
activationConditionText?: string;
optionalCost: boolean;
costCondition?: AbilityCondition;
costConditionText?: string;
/** Raw cost text before 「：」 (null when the ability has no cost). */
costText: string | null;
/** Discard cost reduced by 1 per success-live card. */
costReductionPerSuccess?: boolean;
/** Energy cost reduced by 1 per distinct group name on own stage. */
costReductionPerStageGroup?: boolean;
/** Effect text after the cost colon. */
effectText: string;
costSteps: EffectStep[];
steps: EffectStep[];
classification: AbilityClassification;
}

const HEART_TOKEN_INDEX: Record<string, number> = {
"[heart0]": 0,
"[heart01]": 1,
"[heart02]": 2,
"[heart03]": 3,
"[heart04]": 4,
"[heart05]": 5,
"[heart06]": 6,
};
export const HEART_COLOR_NAMES = ["無", "桃", "赤", "黄", "緑", "青", "紫"];

function normalize(text: string): string {
return text
.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
.replace(/［/g, "[")
.replace(/］/g, "]")
.replace(/＋/g, "+")
.replace(/－/g, "-")
.replace(/:/g, "：")
.replace(/『([^』」]+)」/g, "『$1』")
.replace(/\[桃ハート\]/g, "[heart01]")
.replace(/\[赤ハート\]/g, "[heart02]")
.replace(/\[黄ハート\]/g, "[heart03]")
.replace(/\[緑ハート\]/g, "[heart04]")
.replace(/\[青ハート\]/g, "[heart05]")
.replace(/\[紫ハート\]/g, "[heart06]")
.replace(/\r/g, "");
}

/** Human-readable label for an ability/option text (icon tokens spelled out). */
export function abilityTextLabel(text: string): string {
return normalize(text)
.replace(/\[heart0\]/g, "🤍")
.replace(/\[heart01\]/g, "🩷")
.replace(/\[heart02\]/g, "❤️")
.replace(/\[heart03\]/g, "💛")
.replace(/\[heart04\]/g, "💚")
.replace(/\[heart05\]/g, "💙")
.replace(/\[heart06\]/g, "💜")
.replace(/\[ALLハート\]/g, "🌈ALLハート")
.replace(/\[ブレード\]/g, "🗡️ブレード")
.replace(/\[スコア\]/g, "⭐スコア")
.replace(/\[ドロー\]/g, "🃏ドロー")
.replace(/\[E\]/g, "⚡エネルギー")
.trim();
}

function countLabel(count: number | CountFormula): string {
return typeof count === "number" ? `${count}` : "条件に応じた数";
}

function heartsLabel(hearts: number[]): string {
const parts: string[] = [];
hearts.forEach((n, i) => {
if (n > 0) parts.push(i === 7 ? `🌈ALLハート${n}` : `${HEART_COLOR_NAMES[i] ?? ""}ハート${n}`);
});
return parts.join("・") || "ハート";
}

/** One fixed command of the 命令列, in plain words. */
export function effectStepLabel(step: EffectStep): string {
switch (step.type) {
case "draw": return `カードを${countLabel(step.count)}枚引く`;
case "drawToHandSize": return `手札が${step.size}枚になるまで引く`;
case "discard": return `手札の${filterLabel(step.filter)}を${step.upTo ? "最大" : ""}${step.countFormula ? countLabel(step.countFormula) : step.count}枚控え室に置く`;
case "discardAllHand": return "手札をすべて控え室に置く";
case "discardToHandSize": return `${step.side === "opp" ? "相手は" : ""}手札が${step.size}枚になるまで手札を控え室に置く`;
case "keepHandShuffleBottom": return `${step.side === "opp" ? "相手は" : ""}手札を${step.keep}枚まで残し、残りをシャッフルしてデッキの下に置く`;
case "recoverBatonSource": return `このバトンタッチで控え室に置かれた${filterLabel(step.filter)}を${step.count}枚${step.to === "hand" ? "手札に加える" : "このメンバーの下に置く"}`;
case "selfUnderBatonEntered": return "このカードをそのバトンタッチで登場したメンバーの下に置く";
case "handToDeckBottom": return `${step.side === "opp" ? "相手は" : ""}手札の${filterLabel(step.filter)}を${step.count}枚${step.ordered ? "好きな順番で" : ""}デッキの一番下に置く`;
case "handToDeckTop": return `${step.side === "opp" ? "相手は" : ""}手札の${filterLabel(step.filter)}を${step.count}枚${step.ordered ? "好きな順番で" : ""}デッキの一番上に置く`;
case "mill": return `${step.side === "both" ? "自分と相手はそれぞれ" : step.side === "opp" ? "相手は" : ""}デッキの${step.from === "bottom" ? "下" : "上"}から${countLabel(step.count)}枚控え室に置く`;
case "peek": return step.action === "reorderTop"
? `デッキ${step.fromBottom ? "下" : "上"}${countLabel(step.count)}枚を見て並べ替え、残りを控え室に置く`
: step.action === "reorderAllTop"
? `デッキ上${countLabel(step.count)}枚を見て好きな順番でデッキの上に置く`
: step.action === "reorderTopBottom"
? `デッキ上${countLabel(step.count)}枚を見てデッキの上と下に振り分ける`
: step.action === "handTopWaiting"
? `デッキ上${countLabel(step.count)}枚を見て手札・デッキ上・控え室に1枚ずつ置く`
: step.action === "searchRestTop"
? `デッキ上${countLabel(step.count)}枚を見て${filterLabel(step.filter)}を${step.pickCount}枚手札に加え、残りをデッキの上に戻す`
: step.action === "topOne" || step.action === "topUpTo"
? `デッキ上${countLabel(step.count)}枚を見て${step.action === "topUpTo" ? "最大" : ""}1枚をデッキの上に置き、残りを控え室に置く`
: step.action === "searchUnderSelf"
? `デッキ上${countLabel(step.count)}枚を見て${filterLabel(step.filter)}をこのメンバーの下に置く`
: step.action === "searchEnterOrHand"
? `デッキ上${countLabel(step.count)}枚を見て${filterLabel(step.filter)}を登場させるか手札に加える`
: `デッキ上${countLabel(step.count)}枚を見て${filterLabel(step.filter)}を${step.optionalPick ? "最大" : ""}${step.pickCount}枚手札に加え、残りを控え室に置く`;
case "recover": {
const owner = step.side === "chosen" ? "選んだプレイヤーの" : step.side === "opp" ? "相手の" : "";
const zone = step.from === "waiting" ? "控え室" : step.from === "cheer" ? "エール公開カード" : step.from === "milled" ? "これにより控え室に置いたカード" : "成功ライブ";
const what = step.filterGroups
? step.filterGroups.map((group) => `${filterLabel(group.filter)}を${group.upTo ? "最大" : ""}${group.count}枚`).join("と、")
: step.countSameAsDiscarded
? `これにより控え室に置いたカードと同じ枚数の${filterLabel(step.filter)}`
: `${filterLabel(step.filter)}を${step.upTo || step.optional ? "最大" : ""}${step.count}枚`;
const dest = step.deckPosition
? `デッキの一番上から${step.deckPosition}枚目に置く`
: step.to === "hand" ? "手札に加える" : step.to === "deckTop" ? "デッキの一番上に置く" : step.to === "deckBottom" ? "デッキの一番下に置く" : "ライブカード置き場に置く";
return `${owner}${zone}から${what}${step.ordered ? "好きな順番で" : ""}${dest}`;
}
case "gainHeart": return `${heartsLabel(step.hearts)}を得る`;
case "gainHeartChoice": return `選んだハートを${step.count}つ得る`;
case "gainBlade": return `🗡️ブレード+${step.count}`;
case "grantCheerBladeHeart": return `ライブ終了時まで、エールで公開されるコスト${step.costMax}以下の非ブレードメンバーカードは[${step.colorName}ブレードハート]を持つ`;
case "score": return `スコア${step.amount >= 0 ? "+" : ""}${step.amount}`;
case "waitMembers": return `${step.side === "opp" ? "相手の" : step.side === "both" ? "自分と相手の" : ""}メンバーを${step.upTo ? "最大" : ""}${step.count >= 99 ? "すべて" : `${step.count}人`}ウェイトにする`;
case "activateMembers": return `メンバーを${step.upTo ? "最大" : ""}${step.count >= 99 ? "すべて" : `${step.count}人`}アクティブにする`;
case "energyPlace": return `エネルギーを${countLabel(step.count)}枚${step.wait ? "ウェイト" : "アクティブ"}状態で置く`;
case "energyActivate": return `エネルギーを${step.count === "all" ? "すべて" : `${countLabel(step.count)}枚`}アクティブにする`;
case "energyReturn": return `エネルギーを${step.count}枚エネルギーデッキに戻す`;
case "payEnergy": return `⚡エネルギーを${step.count}枚支払う`;
case "waitSelf": return "このメンバーをウェイトにする";
case "activateSelf": return "このメンバーをアクティブにする";
case "memberToWaiting": return `メンバー${step.count}人をステージから控え室に置く`;
case "setHeartsColor": return `元々持つハートをすべて${HEART_COLOR_NAMES[step.color] ?? ""}ハートにする`;
case "setOriginalBlade": return `元々持つ[ブレード]の数を${step.count}つにする`;
case "selfToWaiting": return "このメンバーをステージから控え室に置く";
case "selfHandToWaiting": return "このカードを手札から控え室に置く";
case "selfWaitingToDeckBottom": return "このカードを控え室からデッキの一番下に置く";
case "revealHand": return "手札を公開する";
case "positionChangeSelf": return "ポジションチェンジする";
case "formationChange": return "フォーメーションチェンジする";
case "enterFromHand": return `${step.recoveredOnly ? "回収したそのカード" : `手札から${filterLabel(step.filter)}`}を${step.optional ? "登場させてもよい" : "登場させる"}`;
case "enterFromWaiting": return `${step.side === "opp" ? "相手は自身の" : ""}控え室から${step.sameCardAsRemoved ? "これにより控え室に置いたメンバーカード" : filterLabel(step.filter)}を${step.upTo ? "最大" : ""}${step.count}枚${step.costTotalMax !== undefined ? `（コスト合計${step.costTotalMax}以下）` : ""}${step.waited ? "ウェイト状態で" : ""}登場させる`;
case "energyUnderSelf": return `${step.from === "energyDeck" ? "エネルギーデッキ" : "エネルギー置き場"}からエネルギーを${step.count}枚このメンバーの下に置く`;
case "enterSelfFromWaiting": return "このカードを控え室から登場させる";
case "triggerEnter": return "【登場】能力を発動させる";
case "requiredHeartDelta": return "必要ハートを増減する";
case "memberToHand": return `${filterLabel(step.filter)}を手札に戻す`;
case "selfLiveToHand": return "このカードをライブカード置き場から手札に戻す";
case "enterFromHandSameCostAsReturned": return `手札から手札に戻したメンバーと同じコストの『${step.ref}』のメンバーを登場させる（【登場】能力は発動しない）`;
case "liveCardScoreRequiredDelta": return `ライブカード置き場のカード1枚のスコアを+${step.score}し、必要ハートを増やす`;
case "cheerExtra": return `追加で${countLabel(step.count)}枚エールする`;
case "shuffleDeck": return "デッキをシャッフルする";
case "waitingAllToDeckBottom": return `控え室の${filterLabel(step.filter)}をすべてデッキの下に置く`;
case "revealUntil": return `${filterLabel(step.filter)}が公開されるまでデッキ上を公開し、手札に加える`;
case "revealUntilChoice": return "対象が公開されるまでデッキ上を公開する（手動補助）";
case "grantScore": return `ライブ終了時まで「ライブの合計スコアを+${step.amount}する」を得る`;
case "grantLiveSuccess": return `ライブ終了時まで「【ライブ成功時】${step.label}」を得る`;
case "grantSurplusLoss": return "ライブ終了時まで「相手のパフォーマンスフェイズ終了時、相手は余剰ハートをすべて失う」を得る";
case "grantConstantGainAllRef": return `ライブ終了時まで「自分のステージにいる『${step.ref}』のメンバーは${heartsLabel(step.hearts)}${step.blade > 0 ? `・ブレード+${step.blade}` : ""}を得る」を得る`;
case "loseSurplus": return `${step.side === "opp" ? "相手は" : "自分は"}余剰ハートをすべて失う`;
case "scorePerSurplus": return `余剰ハートの${HEART_COLOR_NAMES[step.color] ?? ""}ハート${step.per}つにつきスコア+1（最大+${step.cap}）`;
case "scoreSet": return `このカードのスコアは${step.value}になる`;
case "choosePlayer": return "自分か相手を選ぶ";
case "selectMember": return `${filterLabel(step.filter)}1人を選ぶ`;
case "triggerLiveStartSelected": return "選んだメンバーの【ライブ開始時】能力1つを発動させる";
case "triggerEnterSelfAndOther": return `このメンバーとほかの『${step.ref}』のメンバー1人の【登場】能力それぞれ1つを発動させる`;
case "convertHeartsSelected": return `選んだメンバーのハートを${HEART_COLOR_NAMES[step.toColor] ?? ""}ハートにする`;
case "setCostFromSelected": return `このメンバーのコストを選んだメンバーの元々のコスト-${step.minus}にする`;
case "memberCostDelta": return `メンバーのコストを${step.amount >= 0 ? "+" : ""}${step.amount}する`;
case "energyUnderMember": return `${step.from === "energyDeck" ? "エネルギーデッキ" : "エネルギー置き場"}からエネルギーを${step.count}枚メンバーの下に置く`;
case "putUnderSelf": return `${filterLabel(step.filter)}をこのメンバーの下に置く`;
case "positionChangeSelected": return step.destination === "center"
? "選んだメンバーをセンターエリアにポジションチェンジさせる"
: step.destination === "frontOfSelf"
? "選んだメンバーをこのメンバーの正面のエリアにポジションチェンジさせる"
: "選んだメンバーをポジションチェンジさせる";
case "centerPositionChangeBoth": return "自分と相手はセンターのメンバーをポジションチェンジする";
case "selectLiveCard": return "ライブカードを1枚選ぶ";
case "rotateStageBoth": return "自分と対戦相手はセンター→左サイド→右サイド→センターへ同時に移動させる";
case "revealDeckCards": return `デッキの上からカードを${countLabel(step.count)}枚公開する`;
case "chooseRevealedCard": return `公開したカードの中から${filterLabel(step.filter)}を1枚選ぶ`;
case "grantHeartsFromChosenCard": return "選んだメンバーは、選んだカードが持つ色のハートを1つずつ得る";
case "gainDiscardedHeartColors": return "ライブ終了時まで、これにより控え室に置いたカードが持つハートの色ごとに、その色のハートを1つずつ得る";
case "selectMembersUpToDiscarded": return `自分のステージにいる${filterLabel(step.filter)}を、これにより控え室に置いたカードの枚数に等しい数まで選ぶ`;
case "discardRevealedDeckCards": return "公開したカードをすべて控え室に置く";
case "cannotWaitGrant": return "ライブ終了時まで、対象メンバーは相手の効果によってはウェイトしない";
case "cheerCountDelta": return `エールで公開する枚数を${step.amount >= 0 ? "+" : ""}${step.amount}する`;
case "cannotLive": return "ライブできない";
case "negateLiveStart": return "自分のステージにいるメンバーの【ライブ開始時】能力は発動しない";
case "negateMemberAbilities": return `${step.side === "opp" ? "相手" : "自分"}のステージにいる${step.filter ? filterLabel(step.filter) : "メンバー"}1人のすべての【${step.trigger === "liveStart" ? "ライブ開始時" : "ライブ成功時"}】能力をライブ終了時まで無効にする`;
case "negateSelfAbilities": return `このカードの【${step.trigger === "liveStart" ? "ライブ開始時" : "ライブ成功時"}】能力を無効にする`;
case "noEffectActivateThisTurn": return "このターン、自分と相手のステージにいるメンバーは効果によってはアクティブにならない";
case "armSuccessTieBlock": return "ライブに勝利するプレイヤーを決定するとき合計スコアが同じ場合、ライブ終了時まで両者は成功ライブカード置き場にカードを置くことができない";
case "cheerFromBottomUntilLiveEnd": return "ライブ終了時まで、自分のエールはデッキの下から行う";
case "requiredHeartSet": return `必要ハートは${heartsLabel(step.hearts)}になる`;
case "delayedRequiredDelta": return "相手のライブ開始時、相手の必要ハートを増やす";
case "liveSetLimitDelta": return `次のライブカードセットフェイズで置けるカード枚数の上限を${step.amount}枚変える`;
case "revealTop": return "デッキの一番上のカードを公開する";
case "liveZoneToDeckTop": return `ライブカード置き場にある${filterLabel(step.filter)}を${step.count}枚デッキの一番上に置く`;
case "revealedToSuccess": return "これにより公開したカードを成功ライブカード置き場に置く";
case "waitOppByRevealedCost": return "公開したカードのコスト以下でブレードの少ない相手メンバーをすべてウェイトにする";
case "revealedHandToDeckBottom": return "公開したカードをデッキの一番下に置く";
case "revealHandVariable": return `手札の${filterLabel(step.filter)}を好きな枚数公開する`;
case "oppDiscardOrGrantScore": return "相手は手札からライブカードを1枚控え室に置いてもよい";
case "revealRandomHand": return "自分の手札を、相手は見ないで1枚選び公開する";
case "revealOppHandRandom": return `相手の手札を、自分は見ないで${step.count}枚選び公開する`;
case "discardAllCheer": return "エールにより公開されたカードをすべて控え室に置く";
case "reCheer": return "そのエールで得たブレードハートを失い、もう一度エールを行う";
case "discardCheerCards": return `エールにより公開されたカードの中から${filterLabel(step.filter)}を${step.upTo ? "最大" : ""}${step.count}枚控え室に置く`;
case "peekTopOptionalBottom": return "デッキの一番上のカードを見て、デッキの一番下に置いてもよい";
case "peekTopOptionalWaiting": return "デッキの一番上のカードを見て、控え室に置いてもよい";
case "peekBottomInsert": return `デッキの一番下のカードを見て、デッキの上から${step.position}番目に置いてもよい`;
case "energyUnderBatonEntered": return `${step.from === "energyDeck" ? "エネルギーデッキ" : "エネルギー置き場"}からエネルギーを${step.count}枚バトンタッチで登場したメンバーの下に置く`;
case "energyUnderEntered": return `${step.from === "energyDeck" ? "エネルギーデッキ" : "エネルギー置き場"}からエネルギーを${step.count}枚登場したメンバーの下に置く`;
case "enterFromUnderSelf": return `このメンバーの下にある${filterLabel(step.filter)}をメンバーのいないエリアに登場させる`;
case "underCardsToDeckTop": return `このメンバーの下に置かれているすべての『${step.ref}』のライブカードをデッキの上に置く`;
case "bladeHeartColorConvert": return `エールで公開されるカードのブレードハートはすべて${HEART_COLOR_NAMES[step.toColor] ?? ""}ブレードハートになる`;
case "revealedHandToDeckTop": return "公開したカードをデッキの一番上に置く";
case "requiredDeltaPerMovedHeart": return `デッキに置かれたメンバーカードが持つ${HEART_COLOR_NAMES[step.color] ?? ""}ハート1つにつき必要ハートを減らす`;
case "gainHeartChoiceConditionalNoColor": return "指定した色のハートがない場合、そのハートを1つ得る";
case "activateLastWaited": return "ウェイト状態になったメンバーをアクティブにする";
case "recoverMovedToWaiting": return "控え室に置かれたカードの中から1枚手札に加える";
case "recoverByScoreEnergy": return `控え室の${filterLabel(step.filter)}を1枚選び、そのスコアに等しいエネルギーを支払って手札に加える`;
case "movedLiveToDeckTopOrBottom": return "そのライブカードをデッキの一番上か一番下に置く";
case "movedLiveUnderSelf": return "そのライブカードをこのメンバーの下に置く";
case "selfWaitingToHand": return "控え室からこのカードを手札に加える";
case "placeLiveFromHand": return `手札から「${step.name}」を表向きでライブカード置き場に置く`;
case "gainResolvedMember": return "能力が解決したメンバーがハート/ブレードを得る";
case "positionChangeResolvedMember": return "能力が解決したメンバーをポジションチェンジする";
case "payEnergyOrDiscard": return `エネルギー${step.energy}枚を支払わない場合、手札を${step.discard}枚控え室に置く`;
case "discardOrEnergyReturn": return `手札を${step.discard}枚控え室に置かないかぎり、エネルギー${step.energy}枚をエネルギーデッキに置く`;
case "payEnergyVariable": return "エネルギーを好きな数支払う";
case "enterFromCheer": return `エールで公開された${filterLabel(step.filter)}をメンバーのいないエリアに登場させる`;
case "triggerEnterWaiting": return `控え室の${filterLabel(step.filter)}の【登場】能力を発動させる`;
case "borrowDiscardedEnter": return `これにより控え室に置いたカードの【登場】能力1つを${step.freeCost ? "コストを支払わずに" : ""}発動させる`;
case "selectWaitingForOppChoice": return `控え室にある${filterLabel(step.filter)}を${step.count}枚選ぶ`;
case "oppChosenToHand": return "これにより相手に選ばれたカードを手札に加える";
case "additionalCostChoice": return "追加コストとして手札を置くかメンバーをウェイトにする";
case "setHeartsFromUnder": return "元々持つハートは下に置いたメンバーカードが持つハートと同じになる";
case "putUnderMember": return `控え室の${filterLabel(step.filter)}を${step.count}枚ステージのメンバー1人の下に置く`;
case "revealTopToHand": return "デッキの一番上のカードを公開し、手札に加える";
case "revealedChosenToHand": return "公開したカードの中から選んだカードを手札に加える";
case "declareColor": return "好きなハートの色を1つ指定する";
case "declareName": return `『${step.ref}』のメンバーの名前を1つ選ぶ`;
case "declareNumber": return "数を1つ選ぶ";
case "revealedToHand": return "公開したカードを手札に加える";
case "revealedToDeckTop": return "公開したカードをデッキの一番上に戻す";
case "skipNextActiveLastWaited": return "これによりウェイトにしたメンバーは次のターンのアクティブフェイズにアクティブしない";
case "underEnergyReturn": return `メンバーの下にあるエネルギーカードを${step.mode === "all" ? "すべて" : step.mode === "one" ? "1枚" : "好きな枚数"}${step.to === "energyDeck" ? "エネルギーデッキ" : "エネルギー置き場にウェイト状態で"}に置く`;
case "underToWaiting": return `このメンバーの下にあるカードを${step.upTo ? "最大" : ""}${step.count}枚控え室に置く`;
case "repeatSteps": return `以下を${countLabel(step.count)}回繰り返す：${step.steps.map(effectStepLabel).join(" → ")}`;
case "repeatOptional": return `この手順をさらに${step.remaining}回まで繰り返してもよい`;
case "successMatchToDeckTop": return `成功ライブ置き場にある『${step.ref}』のライブカード1曲につき、控え室にある同じ名前のライブカードを1枚まで選び、好きな順番でデッキの上に置く`;
case "conditional": return `条件を満たす場合：${step.steps.map(effectStepLabel).join(" → ")}`;
case "choice": return step.multi
? `以下から1つ選ぶ（条件を満たす場合、代わりに1つ以上選ぶ）（${step.options.map((o) => o.label).join("／")}）`
: step.repeat
? `以下から1つ選ぶことを繰り返す（${step.options.map((o) => o.label).join("／")}）`
: `以下から1つ選ぶ（${step.options.map((o) => o.label).join("／")}）`;
case "optional": return `任意：${step.label}`;
case "manual": return `手動補助：${step.reason}`;
}
}

function stripReminders(text: string): string {
// Reminder text in parentheses never changes the instruction itself.
// (Activation restrictions inside parentheses are extracted before this.)
return text
.replace(/（[^）]*）/g, "")
.replace(/\([^)]*\)/g, "")
.trim();
}

function heartTokens(text: string): number[] {
const hearts = [0, 0, 0, 0, 0, 0, 0, 0];
for (const [token, idx] of Object.entries(HEART_TOKEN_INDEX)) {
const count = text.split(token).length - 1;
hearts[idx] = (hearts[idx]?? 0) + count;
}
hearts[7] = text.split("[ALLハート]").length - 1;
return hearts;
}

function bladeTokenCount(text: string): number {
return text.split("[ブレード]").length - 1;
}

function compactName(name: string): string {
return name.replace(/[\s　]/g, "");
}

/**
 * Constituent names of a card name. A multi-name card (星空 凛&小泉花陽) has
 * each constituent name (official Q&A Q62); a plain card has just its name.
 */
export function constituentNames(name: string): string[] {
return name
.split(/[&＆]/)
.map((part) => compactName(part))
.filter(Boolean);
}

/**
 * Whether a card counts as the named card/member. True when a constituent
 * name equals the wanted name, or when the card name includes the wanted
 * name (official Q&A Q90/Q237: a title containing a member name counts as
 * that name; Dream Believers（104期Ver.） counts as Dream Believers, but
 * not the other way round).
 */
export function matchesName(cardName: string, wanted: string): boolean {
const target = compactName(wanted);
if (!target) return false;
if (constituentNames(cardName).includes(target)) return true;
return compactName(cardName).includes(target);
}

/**
 * Refs a card is treated as in every zone by its own 【常時】 ability
 * (すべての領域にあるこのカードは『A』、『B』として扱う).
 */
export function treatAsRefsOf(card: AbilityCardLike): string[] {
const m = normalize(card.text ?? "").match(
/すべての領域にあるこのカードは((?:『[^』]+』、?)+)として扱う/,
);
if (!m) return [];
return [...(m[1] ?? "").matchAll(/『([^』]+)』/g)].map((r) => r[1] ?? "");
}

/** School/group names （学校・グループ). Every other ref is a unit name. */
export const GROUP_REF_NAMES = [
"μ's",
"Aqours",
"虹ヶ咲",
"Liella!",
"蓮ノ空",
"いきづらい部！",
"シリーズ共通",
"スクールアイドルミュージカル",
"幻日のヨハネ",
];

/** Group names a card currently has, including treat-as refs. */
export function groupRefsOf(card: AbilityCardLike): string[] {
const refs = new Set<string>();
if (card.groupName) refs.add(card.groupName);
for (const ref of treatAsRefsOf(card)) {
if (GROUP_REF_NAMES.includes(ref)) refs.add(ref);
}
return [...refs];
}

/** Unit names a card currently has, including treat-as refs. */
export function unitRefsOf(card: AbilityCardLike): string[] {
const refs = new Set<string>();
if (card.unitName) refs.add(card.unitName);
for (const ref of treatAsRefsOf(card)) {
if (!GROUP_REF_NAMES.includes(ref)) refs.add(ref);
}
return [...refs];
}

/**
 * 「『X』のみ／すべて『X』」 for one card (P-003): every property the card
 * has in X's category is referenced, so a card that also has another
 * school (when X is a school) or another unit (when X is a unit) does not
 * satisfy it. A card with no property in that category does not satisfy
 * it either. Properties in the other category are not referenced.
 */
export function cardOnlyRefs(card: AbilityCardLike, refs: string[]): boolean {
const groupRefs = refs.filter((ref) => GROUP_REF_NAMES.includes(ref));
const unitRefs = refs.filter((ref) => !GROUP_REF_NAMES.includes(ref));
const check = (values: string[], allowed: string[]): boolean =>
values.length > 0 && values.every((value) => allowed.includes(value));
if (groupRefs.length > 0 && unitRefs.length === 0) {
return check(groupRefsOf(card), groupRefs);
}
if (unitRefs.length > 0 && groupRefs.length === 0) {
return check(unitRefsOf(card), unitRefs);
}
return refs.some((ref) => cardMatchesRef(card, ref));
}

/** Whether a card belongs to a group/unit ref, including treat-as refs. */
export function cardMatchesRef(card: AbilityCardLike, ref?: string): boolean {
if (!ref) return true;
return (
card.groupName === ref ||
card.unitName === ref ||
treatAsRefsOf(card).includes(ref)
);
}

/**
 * Number of distinct member names among cards. One card counts as one
 * name: a multi-name card may satisfy several specified names at once, but
 * for an N-or-more-people requirement it can be designated as only one of
 * its constituent names, so it never counts as two people. The count is
 * therefore the largest assignment of distinct constituent names to cards
 * (maximum bipartite matching), not the union size capped by card count —
 * {A,B} + {C} + {C} is 2, not 3.
 */
export function distinctValueCount(valueSets: string[][]): number {
const assignedCardByValue = new Map<string, number>();
const tryAssign = (cardIndex: number, seen: Set<string>): boolean => {
for (const value of valueSets[cardIndex] ?? []) {
if (seen.has(value)) continue;
seen.add(value);
const holder = assignedCardByValue.get(value);
if (holder === undefined || tryAssign(holder, seen)) {
assignedCardByValue.set(value, cardIndex);
return true;
}
}
return false;
};
let count = 0;
for (let i = 0; i < valueSets.length; i += 1) {
if (tryAssign(i, new Set())) count += 1;
}
return count;
}

export function distinctNameCount(cards: AbilityCardLike[]): number {
return distinctValueCount(cards.map((card) => constituentNames(card.name)));
}

/** Whether a card carries any blade-heart icon, including [ALLブレード],
 * [ドロー] and [スコア] icons (official Q&A Q112/Q113). */
export function hasBladeHeartIcon(card: AbilityCardLike): boolean {
const label = (card.bladeHeart ?? "").trim();
if (label && label !== "-") return true;
return card.kind === "ライブ" && (card.costText === "ドロー" || card.costText === "スコア");
}

/**
 * Blade-heart color name of a card （桃・赤・黄・緑・青・紫・橙）, or null when
 * the blade heart has no color (ALL / 無色 / スコア / ドロー / 非ブレ).
 * Used for 「ブレードハートの色の種類」 counts, which only count colors.
 */
export function bladeHeartColorOf(card: AbilityCardLike): string | null {
const m = (card.bladeHeart ?? "").trim().match(/^(桃|赤|黄|緑|青|紫|橙)\d+$/);
return m?.[1] ?? null;
}

export function matchesFilter(card: AbilityCardLike, filter?: CardFilter): boolean {
if (!filter) return true;
if (filter.alternatives) {
return filter.alternatives.some((alt) => matchesFilter(card, alt));
}
if (filter.kind && card.kind!== filter.kind) return false;
if (filter.ref && !cardMatchesRef(card, filter.ref)) {
return false;
}
if (filter.excludeRef && cardMatchesRef(card, filter.excludeRef)) return false;
if (filter.name && !matchesName(card.name, filter.name)) return false;
if (filter.excludeName && matchesName(card.name, filter.excludeName)) return false;
if (
filter.names &&
!filter.names.some((n) => matchesName(card.name, n))
) {
return false;
}
if (filter.icon === "score" && !(card.kind === "ライブ" && card.costText === "スコア")) return false;
if (filter.icon === "draw" && !(card.kind === "ライブ" && card.costText === "ドロー")) return false;
if (filter.icon === "allBlade" && !/^ALL/.test((card.bladeHeart ?? "").trim())) return false;
if (filter.noAbility) {
const text = normalize(card.text ?? "").trim();
const stripped = stripReminders(text).replace(/【[^】]+】/g, "").trim();
if (text && text !== "-" && stripped) return false;
}
if (filter.hasConstantAbility && !normalize(card.text ?? "").includes("【常時】")) {
return false;
}
if (filter.noTriggerAbility) {
const bracket = {
enter: "登場",
liveStart: "ライブ開始時",
liveSuccess: "ライブ成功時",
activated: "起動",
autoEvent: "自動",
autoOther: "自動",
autoLeave: "自動",
autoEnterFromWaiting: "自動",
constant: "常時",
}[filter.noTriggerAbility];
// Printed text only (130): granted abilities are not possession.
if (bracket && normalize(card.text ?? "").includes(`【${bracket}】`)) {
return false;
}
}
if (filter.costMin!== undefined && (card.cost?? -1) < filter.costMin) return false;
if (filter.costMax!== undefined && (card.cost?? 999) > filter.costMax) return false;
if (filter.scoreMin!== undefined && (card.liveScore?? -1) < filter.scoreMin) return false;
if (filter.scoreMax!== undefined && (card.liveScore?? 999) > filter.scoreMax) return false;
if (filter.heartColorsAny && !filter.heartColorsAny.some((c) => (card.hearts[c] ?? 0) > 0)) {
return false;
}
if (filter.heartColorsAll && !filter.heartColorsAll.every((c) => (card.hearts[c] ?? 0) > 0)) {
return false;
}
if (filter.heartColor!== undefined) {
if ((card.hearts[filter.heartColor]?? 0) < (filter.heartMin?? 1)) return false;
}
const heartTotal = card.hearts.reduce((a, b) => a + b, 0);
if (filter.heartTotalMin!== undefined && heartTotal < filter.heartTotalMin) return false;
if (filter.heartTotalMax!== undefined && heartTotal > filter.heartTotalMax) return false;
if (filter.requiredHeartColor!== undefined) {
if ((card.hearts[filter.requiredHeartColor]?? 0) < (filter.requiredHeartMin?? 1)) {
return false;
}
}
if (filter.requiredHeartTotalMin!== undefined && heartTotal < filter.requiredHeartTotalMin) {
return false;
}
if (filter.bladeMin!== undefined && (card.blade?? -1) < filter.bladeMin) return false;
if (filter.bladeMax!== undefined && (card.blade?? 999) > filter.bladeMax) return false;
// Current blade: printed here; the stage candidate check replaces this
// with the resolution-time value including effect gains (304).
if (filter.currentBladeMin!== undefined && (card.blade?? -1) < filter.currentBladeMin) return false;
if (filter.currentBladeMax!== undefined && (card.blade?? 999) > filter.currentBladeMax) return false;
if (filter.bladeHeart === "has" && !hasBladeHeartIcon(card)) {
return false;
}
if (filter.bladeHeart === "none" && hasBladeHeartIcon(card)) {
return false;
}
if (filter.bladeHeartColor && bladeHeartColorOf(card) !== filter.bladeHeartColor) {
return false;
}
if (
filter.bladeHeartExact &&
(card.bladeHeart ?? "").trim() !== filter.bladeHeartExact
) {
return false;
}
// Dynamic P-014 filters need the stage / revealed card; the engine
// evaluates them in its recover candidate check. Alone they match
// nothing, so a caller that forgets the dynamic check fails safe
// instead of recovering a card the text does not allow.
if (filter.differentGroupFromStage || filter.nameIncludesRevealedNames || filter.bladeAtMostSelf) {
return false;
}
return true;
}

export function filterLabel(filter?: CardFilter): string {
if (!filter) return "カード";
if (filter.alternatives) return filter.alternatives.map(filterLabel).join("か、");
const parts: string[] = [];
if (filter.costMin!== undefined) parts.push(`コスト${filter.costMin}以上`);
if (filter.costMax!== undefined) parts.push(`コスト${filter.costMax}以下`);
if (filter.scoreMin!== undefined) parts.push(`スコア${filter.scoreMin}以上`);
if (filter.scoreMax!== undefined) parts.push(`スコア${filter.scoreMax}以下`);
if (filter.ref) parts.push(`『${filter.ref}』`);
if (filter.excludeRef) parts.push(`『${filter.excludeRef}』以外の`);
if (filter.name) parts.push(`「${filter.name}」`);
if (filter.names) parts.push(filter.names.map((n) => `「${n}」`).join("か"));
if (filter.bladeHeart === "has") parts.push("ブレードハートを持つ");
if (filter.bladeHeart === "none") parts.push("ブレードハートを持たない");
if (filter.bladeHeartColor) parts.push(`[${filter.bladeHeartColor}ブレードハート]を持つ`);
if (filter.bladeHeartExact) parts.push(`[${filter.bladeHeartExact}]を持つ`);
if (filter.currentBladeMin !== undefined) parts.push(`[ブレード]を${filter.currentBladeMin}つ以上持つ`);
if (filter.currentBladeMax !== undefined) parts.push(`[ブレード]を${filter.currentBladeMax}つ以下持つ`);
if (filter.distinctNames) parts.push("名前が異なる");
if (filter.differentGroupFromStage) {
parts.push("自分のステージにいるすべてのメンバーと異なるグループ名を持つ");
}
if (filter.nameIncludesRevealedNames) {
parts.push("これにより公開したカードのカード名がすべて含まれる");
}
if (filter.requiredHeartColor !== undefined) {
parts.push(`必要ハートに${HEART_COLOR_NAMES[filter.requiredHeartColor] ?? ""}ハートを含む`);
}
if (filter.icon === "score") parts.push("[スコア]を持つ");
if (filter.icon === "draw") parts.push("[ドロー]を持つ");
if (filter.icon === "allBlade") parts.push("[ALLブレード]を持つ");
if (filter.bladeAtMostSelf) parts.push("このメンバーが持つ[ブレード]の数以下の[ブレード]を持つ");
if (filter.noAbility) parts.push("能力を持たない");
if (filter.hasConstantAbility) parts.push("【常時】能力を持つ");
if (filter.noTriggerAbility) {
parts.push(`【${TRIGGER_LABELS[filter.noTriggerAbility]}】能力を持たない`);
}
if (filter.heartColor !== undefined) {
parts.push(`ハートに${HEART_COLOR_NAMES[filter.heartColor] ?? ""}ハートを${filter.heartMin ?? 1}つ以上持つ`);
}
if (filter.heartColorsAny) {
parts.push(`ハートに${filter.heartColorsAny.map((c) => `${HEART_COLOR_NAMES[c] ?? ""}ハート`).join("か")}を持つ`);
}
if (filter.heartColorsAll) {
parts.push(`${filter.heartColorsAll.map((c) => `${HEART_COLOR_NAMES[c] ?? ""}ハート`).join("と")}をすべて持つ`);
}
parts.push(filter.kind? `${filter.kind}カード`: "カード");
return parts.join("");
}

/**
* Parse a filter phrase such as コスト9以上の『Aqours』のメンバーカード,
* 『Guilty Kiss』のライブカード, ハートに[heart05]を1個以上持つメンバーカード.
* Returns null when the phrase shape is unknown.
*/
function parseFilterPhrase(raw: string): CardFilter | null {
let phrase = raw.trim().replace(/^、/, "").replace(/の$/, "");
if (!phrase) return null;
// Alternatives: コスト4以下のメンバーカードか、スコア3以下のライブカード
if (phrase.includes("か、")) {
const parts = phrase.split("か、").map((p) => parseFilterPhrase(p));
if (parts.every((p) => p!== null)) {
return { alternatives: parts as CardFilter[]};
}
return null;
}
// Alternatives without 、: 『Sunny Passion』のメンバーカードかブレードハートを
// 持つ『Liella!』のメンバーカード / 能力を持たない『μ's』のカードか【常時】
// 能力を持つ『μ's』のカード. Only split when both sides parse on their own.
if (phrase.includes("か") && !phrase.includes("カード名") && !phrase.startsWith("「")) {
const idx = phrase.indexOf("か");
const left = parseFilterPhrase(phrase.slice(0, idx));
const right = parseFilterPhrase(phrase.slice(idx + 1));
if (left && right) {
return { alternatives: [left, right] };
}
}
const filter: CardFilter = {};
let rest = phrase;
const take = (re: RegExp, apply: (m: RegExpMatchArray) => void): boolean => {
const m = rest.match(re);
if (!m) return false;
apply(m);
rest = rest.replace(re, "").trim();
return true;
};
take(/(\d+)コスト以上/, (m) => { filter.costMin = Number(m[1]);});
take(/(\d+)コスト以下/, (m) => { filter.costMax = Number(m[1]);});
take(/元々のコストが(\d+)以上/, (m) => { filter.costMin = Number(m[1]);});
take(/元々のコストが(\d+)以下/, (m) => { filter.costMax = Number(m[1]);});
take(/コスト(\d+)以上(\d+)以下/, (m) => { filter.costMin = Number(m[1]); filter.costMax = Number(m[2]);});
take(/コスト(\d+)以上/, (m) => { filter.costMin = Number(m[1]);});
take(/コスト(\d+)以下/, (m) => { filter.costMax = Number(m[1]);});
take(/元々のスコアが(\d+)以上/, (m) => { filter.scoreMin = Number(m[1]);});
take(/元々のスコアが(\d+)以下/, (m) => { filter.scoreMax = Number(m[1]);});
take(/スコア(\d+)以上/, (m) => { filter.scoreMin = Number(m[1]);});
take(/スコア(\d+)以下/, (m) => { filter.scoreMax = Number(m[1]);});
take(/【(登場|ライブ開始時|ライブ成功時|起動|自動|常時)】能力を持たない/, (m) => {
filter.noTriggerAbility = TRIGGER_BY_BRACKET[m[1] ?? ""];
});
take(/能力を持たない/, () => { filter.noAbility = true; });
take(/【常時】能力を持つ/, () => { filter.hasConstantAbility = true; });
take(/\[スコア\]を持つ/, () => { filter.icon = "score"; filter.kind = "ライブ"; });
take(/\[ドロー\]を持つ/, () => { filter.icon = "draw"; filter.kind = "ライブ"; });
take(/\[ALLブレード(?:ハート)?\]を持つ/, () => { filter.icon = "allBlade"; });
take(/\[ALL(\d+)\]を持つ/, (m) => { filter.bladeHeartExact = `ALL${m[1]}`; });
// [無2]を持つ / [桃2ブレードハート]を持つ: an exact blade-heart label.
take(/\[(桃|赤|黄|緑|青|紫|橙|無)(\d+)(?:ブレードハート)?\]を持つ/, (m) => {
filter.bladeHeartExact = `${m[1]}${m[2]}`;
});
take(/\[(桃|赤|黄|緑|青|紫|橙)ブレードハート\]を持つ/, (m) => { filter.bladeHeartColor = m[1]; });
take(/必要ハートに(\[heart0[0-6]?\]|\[heart0\])を(\d+)以上含む/, (m) => {
filter.requiredHeartColor = HEART_TOKEN_INDEX[m[1]?? ""]?? 0;
filter.requiredHeartMin = Number(m[2]);
filter.kind = "ライブ";
});
take(/必要ハートに(\[heart0[0-6]?\]|\[heart0\])を含む/, (m) => {
filter.requiredHeartColor = HEART_TOKEN_INDEX[m[1] ?? ""] ?? 0;
filter.requiredHeartMin = 1;
filter.kind = "ライブ";
});
take(/(?:カード)?名前(?:の|が)異なる/, () => { filter.distinctNames = true; });
take(/必要ハートの合計が(\d+)以上/, (m) => {
filter.requiredHeartTotalMin = Number(m[1]);
filter.kind = "ライブ";
});
take(/ハートに(\[heart0[0-6]?\]|\[heart0\])を(\d+)[個つ]以上持つ/, (m) => {
filter.heartColor = HEART_TOKEN_INDEX[m[1]?? ""]?? 0;
filter.heartMin = Number(m[2]);
filter.kind = "メンバー";
});
take(/ハートに((?:\[heart0[0-6]?\]|\[heart0\])(?:か(?:\[heart0[0-6]?\]|\[heart0\]))+)を持つ/, (m) => {
filter.heartColorsAny = [...(m[1] ?? "").matchAll(/\[heart0[0-6]?\]|\[heart0\]/g)].map((tok) => HEART_TOKEN_INDEX[tok[0]] ?? 0);
filter.kind = "メンバー";
});
take(/((?:\[heart0[0-6]?\]|\[heart0\])(?:と(?:\[heart0[0-6]?\]|\[heart0\]))+)をすべて持つ/, (m) => {
filter.heartColorsAll = [...(m[1] ?? "").matchAll(/\[heart0[0-6]?\]|\[heart0\]/g)].map((tok) => HEART_TOKEN_INDEX[tok[0]] ?? 0);
filter.kind = "メンバー";
});
// P-008: 元々持つ[ブレード] reads the original blade count (printed,
 // or the value a text sets as the original); normal gains/losses do
// not count. ちょうどNつ / Nつ以下 / Nつ以上 / bare Nつ (exact).
take(/元々持つ\[ブレード\](?:の数)?が(ちょうど)?(\d+)つ(以下|以上)?/, (m) => {
const n = Number(m[2]);
if (m[3] === "以下") filter.bladeMax = n;
else if (m[3] === "以上") filter.bladeMin = n;
else { filter.bladeMin = n; filter.bladeMax = n; }
filter.kind = "メンバー";
});
// P-011 (304): [ブレード]をNつ以上持つ reads the current blade count
// at resolution time, gains included — not the original blade.
take(/\[ブレード\]を(\d+)つ(以下|以上)?持つ/, (m) => {
const n = Number(m[1]);
if (m[2] === "以下") filter.currentBladeMax = n;
else if (m[2] === "以上") filter.currentBladeMin = n;
else { filter.currentBladeMin = n; filter.currentBladeMax = n; }
filter.kind = "メンバー";
});
take(/元々持つハートの数が(\d+)つ以下/, (m) => {
filter.heartTotalMax = Number(m[1]);
filter.kind = "メンバー";
});
take(/このメンバーが持つ\[ブレード\]の数以下の\[ブレード\]を持つ/, () => { filter.bladeAtMostSelf = true; filter.kind = "メンバー"; });
take(/ブレードハートを持たない/, () => { filter.bladeHeart = "none";});
take(/ブレードハートを持つ/, () => { filter.bladeHeart = "has";});
take(/((?:\[heart0[0-6]?\]|\[heart0\])(?:か(?:\[heart0[0-6]?\]|\[heart0\]))+)を持つ/, (m) => {
filter.heartColorsAny = [...(m[1] ?? "").matchAll(/\[heart0[0-6]?\]|\[heart0\]/g)].map((tok) => HEART_TOKEN_INDEX[tok[0]] ?? 0);
filter.kind = "メンバー";
});
// P-011 (301): [heart06]を持つメンバー — held hearts read as current
// values on stage (effect gains included), printed values elsewhere.
// After the か-alternatives above so [heart02]か[heart04]を持つ stays any-of.
take(/(?:ハートに)?(\[heart0[0-6]?\]|\[heart0\])を持つ/, (m) => {
filter.heartColor = HEART_TOKEN_INDEX[m[1] ?? ""] ?? 0;
filter.kind = "メンバー";
});
take(/『([^』]+)』以外の/, (m) => { filter.excludeRef = m[1]; });
take(/『([^』]+)』の/, (m) => { filter.ref = m[1];});
take(/コスト(\d+)の/, (m) => {
filter.costMin = Number(m[1]);
filter.costMax = Number(m[1]);
});
take(/((?:「[^」]+」[か、])+「[^」]+」)の/, (m) => {
filter.names = [...(m[1] ?? "").matchAll(/「([^」]+)」/g)].map((n) => n[1] ?? "");
});
take(/「([^」]+)」の/, (m) => { filter.name = m[1];});
const namesMatch = rest.match(/^((?:「[^」]+」と?)+)$/);
if (namesMatch) {
filter.names = [...rest.matchAll(/「([^」]+)」/g)].map((n) => n[1] ?? "");
rest = "";
}
rest = rest.replace(/の/g, "").trim();
if (rest === "メンバーカード" || rest === "メンバー") filter.kind = "メンバー";
else if (rest === "ライブカード" || rest === "ライブ") filter.kind = "ライブ";
else if (rest === "カード" || rest === "") {
// kind stays unset
} else {
return null;
}
phrase = "";
return filter;
}

function parseConditionPhrase(raw: string): AbilityCondition | null {
// P-006: エールによって公開された is a wording variant of
// エールにより公開された; both mean the cards left in the resolution area.
const phrase = raw.trim()
.replace(/エールによって公開された/g, "エールにより公開された")
.replace(/エールによって公開されている/g, "エールにより公開されている")
.replace(/、$/, "").replace(/の$/, "")
.replace(/バトンタッチして登場しており/g, "バトンタッチして登場している")
.replace(/メンバーがおり$/, "メンバーがいる")
.replace(/のみで$/, "のみ")
.replace(/メンバーがいて$/, "メンバーがいる")
.replace(/人以上いて$/, "人以上いる")
.replace(/人以上おり$/, "人以上いる")
.replace(/であるかぎり$/, "")
.replace(/である$/, "")
.replace(/かぎり$/, "")
.replace(/であり$/, "")
.replace(/、かつ$/, "")
.replace(/かつ$/, "")
.trim()
.replace(/、$/, "");
// Compound conditions joined by かつ. When a part does not parse on its
// own, fall through: several whole-phrase shapes contain かつ themselves.
if (phrase.includes("かつ")) {
const parts = phrase.split(/、?かつ/).map((p) => parseConditionPhrase(p));
if (parts.every((p) => p!== null)) {
return { type: "all", conditions: parts as AbilityCondition[]};
}
}
// Compound condition joined by 「あり、このターン、…」 (082): both halves
// must hold; the first half's あり is the continuative of ある.
if (phrase.includes("あり、このターン、")) {
const [left, ...rest] = phrase.split("あり、このターン、");
const conditions = [
parseConditionPhrase(`${left}ある`),
parseConditionPhrase(`このターン、${rest.join("あり、このターン、")}`),
];
if (conditions.every((c) => c !== null)) {
return { type: "all", conditions: conditions as AbilityCondition[] };
}
}
let m: RegExpMatchArray | null;
if ((m = phrase.match(/^自分のステージにほかの『([^』]+)』のメンバーがいる$/))) {
return { type: "stageOther", ref: m[1], min: 1};
}
if (/^自分のステージにほかのメンバーがいる$/.test(phrase) ||
/^自分のステージにこのメンバー以外のメンバーがいる$/.test(phrase) ||
/^自分のステージにこのメンバー以外の『[^』]+』のメンバーがいる$/.test(phrase)) {
const ref = phrase.match(/『([^』]+)』/)?.[1];
return { type: "stageOther", ref, min: 1};
}
if ((m = phrase.match(/^自分のステージに『([^』]+)』のメンバーが(\d+)人以上いる$/))) {
return { type: "stageRefCount", ref: m[1], min: Number(m[2])};
}
if ((m = phrase.match(/^自分のステージに名前の異なる『([^』]+)』のメンバーが(\d+)人以上いる$/))) {
return { type: "stageRefCount", ref: m[1], min: Number(m[2]), distinctNames: true};
}
if ((m = phrase.match(/^自分のステージにいるメンバーが『([^』]+)』のみ$/))) {
return { type: "stageOnlyRefs", refs: [m[1]?? ""]};
}
if ((m = phrase.match(/^自分のステージに『([^』]+)』か『([^』]+)』のメンバーのみがいる$/))) {
return { type: "stageOnlyRefs", refs: [m[1]?? "", m[2]?? ""]};
}
// --- P-003: ステージ構成・参照・人数・名前 ---------------------------------
if ((m = phrase.match(/^自分のステージにグループ名がそれぞれ異なるメンバーが(\d+)人以上いる$/))) {
return { type: "stageDistinctValues", by: "group", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分のステージにユニット名がそれぞれ異なるメンバーが(\d+)人以上いる$/))) {
return { type: "stageDistinctValues", by: "unit", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分のステージに((?:「[^」]+」、?)+)のうち、名前の異なるメンバーが(\d+)人以上いる$/))) {
return {
type: "stageDistinctValues",
by: "name",
min: Number(m[2]),
names: [...(m[1] ?? "").matchAll(/「([^」]+)」/g)].map((n) => n[1] ?? ""),
};
}
if ((m = phrase.match(/^自分のステージに同じ名前の『([^』]+)』のメンバーが(\d+)人以上いる$/))) {
return { type: "stageSameValue", by: "name", ref: m[1], count: Number(m[2]) };
}
if ((m = phrase.match(/^自分のステージに同じユニット名を持つ『([^』]+)』のメンバーが(\d+)人(?:以上)?いる$/))) {
return { type: "stageSameValue", by: "unit", ref: m[1], count: Number(m[2]) };
}
if ((m = phrase.match(/^自分のステージに『([^』]+)』のメンバーが(\d+)人以上おり、かつ、?それらのメンバーが同じ色のハートを持つ$/))) {
return { type: "stageCommonHeart", ref: m[1] ?? "", min: Number(m[2]) };
}
if ((m = phrase.match(/^自分のステージにいるメンバーがすべて『([^』]+)』$/))) {
return { type: "stageOnlyRefs", refs: [m[1] ?? ""] };
}
if ((m = phrase.match(/^自分のステージにいるすべてのメンバーが(アクティブ|ウェイト)状態$/)) ||
(m = phrase.match(/^自分のステージにいるメンバーがすべて(アクティブ|ウェイト)状態$/))) {
return { type: "stageAllState", state: m[1] === "アクティブ" ? "active" : "waited" };
}
if ((m = phrase.match(/^自分のステージに【(登場|ライブ開始時|ライブ成功時|起動|自動|常時)】能力を持つメンバーがいる$/))) {
const trigger = TRIGGER_BY_BRACKET[m[1] ?? ""];
if (trigger) return { type: "stageHasAbility", trigger };
}
// --- P-004: ステージメンバーのハート／ブレード／コスト現在値・比較 -------
// 元々持つの記載がなければ参照時点の最終スタッツ（増減後）を見る。
if ((m = phrase.match(/^自分のステージにいるメンバーが持つハートの総数が、相手のステージにいるメンバーが持つハートの総数より(多い|少ない)$/))) {
return { type: "stageHeartTotalCompare", relation: m[1] === "多い" ? "more" : "less" };
}
if (/^自分のステージにいるメンバーが持つハートの総数が、相手のステージにいるメンバーが持つハートの総数と同じ$/.test(phrase)) {
return { type: "stageHeartTotalCompare", relation: "equal" };
}
if ((m = phrase.match(/^自分のステージに\[ブレード\]を(\d+)つ以上持つ(?:『([^』]+)』の)?メンバーが(いる|いない)$/))) {
return {
type: "stageBladeMember",
min: Number(m[1]),
ref: m[2],
negate: m[3] === "いない",
};
}
if ((m = phrase.match(/^自分のセンターエリアに\[ブレード\]を(\d+)つ以上持つ(?:『([^』]+)』の)?メンバーが(いる|いない)$/))) {
return {
type: "stageBladeMember",
area: "center",
min: Number(m[1]),
ref: m[2],
negate: m[3] === "いない",
};
}
if ((m = phrase.match(/^このメンバーが持つ\[ブレード\]の数が(\d+)つ以上$/))) {
return { type: "selfBladeMin", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分のステージに、元々持つハートの数より多い数のハートを持つ(?:『([^』]+)』の)?メンバーが(\d+)人以上いる$/))) {
return { type: "stageHeartAboveOriginal", ref: m[1], min: Number(m[2]) };
}
if ((m = phrase.match(/^自分のステージに、元々持つハートの数より多い数のハートを持つ(?:『([^』]+)』の)?メンバーがいる$/))) {
return { type: "stageHeartAboveOriginal", ref: m[1], min: 1 };
}
if ((m = phrase.match(/^自分のステージにいる(?:『([^』]+)』の)?メンバーが持つハートの中に((?:\[heart0[0-6]?\]、)+\[heart0[0-6]?\]|\[heart0\])がすべてある$/))) {
return {
type: "stageHeartColorsAll",
ref: m[1],
colors: [...(m[2] ?? "").matchAll(/\[heart0[0-6]?\]|\[heart0\]/g)].map((tok) => HEART_TOKEN_INDEX[tok[0]] ?? 0),
};
}
if (/^そのメンバーが\[ALLハート\]を持たない$/.test(phrase)) {
return { type: "resolvedMemberNoAllHeart" };
}
if ((m = phrase.match(/^自分のステージにいる『([^』]+)』のメンバーが持つハートの総数が(\d+)以上$/))) {
// color -1: heart total, ALL hearts count as one each (084).
return { type: "stageRefHeartTotal", ref: m[1] ?? "", color: -1, min: Number(m[2]) };
}
if ((m = phrase.match(/^自分のステージにいるメンバーが持つハートの総数が(\d+)以上$/))) {
return { type: "stageHeartTotal", color: -1, min: Number(m[1]) };
}
if ((m = phrase.match(/^この(?:メンバー|カード)のコストが(\d+)以上$/))) {
// Current cost after increases/decreases at reference time (085).
return { type: "selfCostMin", min: Number(m[1]) };
}
// --- P-005: このターン／直前ターンの履歴 ----------------------------------
// 履歴の記録範囲・発生源の扱いは turnHistory 条件のコメント参照。
if ((m = phrase.match(/^このターン、自分のライブカード置き場に置かれたカードの枚数が(\d+)枚以下$/))) {
return { type: "turnHistory", event: "liveZonePlacedCount", max: Number(m[1]) };
}
if ((m = phrase.match(/^自分のステージに、このターン中に自分の『([^』]+)』のカードの効果によってウェイト状態からアクティブにしていたメンバーが(\d+)人以上いる$/))) {
return { type: "turnHistory", event: "activatedMembersByRef", ref: m[1], min: Number(m[2]) };
}
if ((m = phrase.match(/^このゲームの(\d+)ターン目のライブフェイズ$/))) {
return { type: "turnHistory", event: "gameTurn", min: Number(m[1]), max: Number(m[1]) };
}
if (/^このターン、ブレードハートを持たないメンバーカードが自分のライブカード置き場から控え室に置かれている$/.test(phrase)) {
return { type: "turnHistory", event: "liveZoneNoBladeMemberToWaiting" };
}
if ((m = phrase.match(/^このターン、自分の『([^』]+)』のカードの効果によってウェイト状態の自分のエネルギーをアクティブにしていた$/))) {
return { type: "turnHistory", event: "activatedByRef", ref: m[1], target: "energy" };
}
if ((m = phrase.match(/^(?:このターン、)?自分の『([^』]+)』のカードの効果によって自分のステージにいるウェイト状態のメンバーもアクティブにしていた$/))) {
return { type: "turnHistory", event: "activatedByRef", ref: m[1], target: "member" };
}
if (/^このターン、自分のデッキがリフレッシュしていた$/.test(phrase)) {
return { type: "turnHistory", event: "deckRefreshed" };
}
if (/^このターン、このメンバーがエリアを移動している$/.test(phrase)) {
// 登場はエリア移動ではない (093/094/100).
return { type: "movedThisTurn" };
}
if ((m = phrase.match(/^自分のステージのセンターエリアにいる『([^』]+)』のメンバーが、このターン中に移動している$/))) {
return { type: "turnHistory", event: "centerRefMoved", ref: m[1] };
}
if (/^このターン、自分のステージにいるほかのメンバーがエリアを移動している$/.test(phrase)) {
return { type: "turnHistory", event: "otherStageMoved" };
}
if (/^このターン、自分のエネルギーがエネルギー置き場からエネルギーデッキに置かれていた$/.test(phrase)) {
return { type: "turnHistory", event: "energyToEnergyDeck" };
}
if ((m = phrase.match(/^このターン、自分の『([^』]+)』のカードの効果によってこのメンバーがエリアを移動していた$/))) {
return { type: "turnHistory", event: "selfMovedByRef", ref: m[1] };
}
if (/^このターン、相手もライブを成功している$/.test(phrase)) {
return { type: "turnHistory", event: "oppLiveSucceeded" };
}
if (/^直前のターンに相手がライブをし、それが成功していない$/.test(phrase)) {
return { type: "prevTurnOppLiveFailed" };
}
if ((m = phrase.match(/^自分のステージにこのメンバー以外のメンバーが(\d+)人以上いる$/))) {
return { type: "stageOther", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分のステージに『([^』]+)』のメンバー(\d+)人を含むメンバーが(\d+)人以上(?:おり|いる)$/))) {
return {
type: "all",
conditions: [
{ type: "stageCount", side: "self", min: Number(m[3]) },
{ type: "stageRefCount", ref: m[1], min: Number(m[2]) },
],
};
}
if (/^それらのメンバーのユニット名がそれぞれ異なる$/.test(phrase)) {
return { type: "stageAllDistinctValues", by: "unit" };
}
if (/^それらのメンバーの名前がそれぞれ異なる$/.test(phrase) ||
/^それぞれ名前が異なる$/.test(phrase)) {
return { type: "stageAllDistinctValues", by: "name" };
}
if ((m = phrase.match(/^(\d+)人以上(?:いる|おり)$/))) {
// Bare stage count continuing a stage-composition sentence (052).
return { type: "stageCount", side: "self", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分のデッキにカードが(\d+)枚以上ある$/))) {
return { type: "deckCount", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分と相手の手札の枚数の合計が(\d+)枚以上ある$/))) {
return { type: "handTotalBoth", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分の控え室にカード名に「([^」]+)」を含む(メンバー|ライブ)カードがある$/))) {
return {
type: "waitingNameIncludes",
name: m[1] ?? "",
kind: m[2] as "メンバー" | "ライブ",
};
}
if ((m = phrase.match(/^相手のエネルギーが自分より(\d+)枚以上多い$/))) {
return { type: "energyDiff", more: "opp", min: Number(m[1]) };
}
if ((m = phrase.match(/^相手のエネルギーが自分より(\d+)枚多い$/))) {
return { type: "energyDiff", more: "opp", min: Number(m[1]), max: Number(m[1]) };
}
if ((m = phrase.match(/^自分のエネルギーが相手より(\d+)枚以上多い$/))) {
return { type: "energyDiff", more: "self", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分のエネルギーが相手より(\d+)枚多い$/))) {
return { type: "energyDiff", more: "self", min: Number(m[1]), max: Number(m[1]) };
}
if ((m = phrase.match(/^相手の手札の枚数が自分より(\d+)枚以上多い$/))) {
return { type: "handDiff", more: "opp", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分の手札の枚数が相手より(\d+)枚以上多い$/))) {
return { type: "handDiff", more: "self", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分のステージにメンバーが(\d+)人以上いる$/))) {
return { type: "stageCount", side: "self", min: Number(m[1])};
}
if ((m = phrase.match(/^自分のステージにいるメンバーがちょうど(\d+)人$/))) {
return { type: "stageCount", side: "self", exact: Number(m[1])};
}
if ((m = phrase.match(/^自分のステージに、このターン中にバトンタッチして登場した『([^』]+)』のメンバーが(\d+)人以上いる$/))) {
return { type: "batonEnteredRefCount", ref: m[1], min: Number(m[2])};
}
if ((m = phrase.match(/^自分のステージに、このメンバーよりコストが高いメンバーがいる$/))) {
return { type: "stageHigherCostThanSelf"};
}
if ((m = phrase.match(/^自分のステージにいるメンバーが持つハートに(\[heart0[0-6]?\]|\[heart0\])が合計(\d+)つ以上ある$/))) {
return {
type: "stageHeartTotal",
color: HEART_TOKEN_INDEX[m[1]?? ""]?? 0,
min: Number(m[2]),
};
}
if ((m = phrase.match(/^自分のエネルギーが(\d+)枚以上ある$/))) {
return { type: "energyCount", min: Number(m[1])};
}
if ((m = phrase.match(/^自分のエネルギーがちょうど(\d+)枚ある$/))) {
return { type: "energyCount", exact: Number(m[1])};
}
if ((m = phrase.match(/^自分のエネルギーが(\d+)枚以下$/))) {
return { type: "energyCount", max: Number(m[1])};
}
if (/^自分のエネルギーが相手より少ない$/.test(phrase)) {
return { type: "energyCount", compare: "oppLess"};
}
if (/^自分のエネルギーが相手より多い$/.test(phrase)) {
return { type: "energyCount", compare: "oppMore"};
}
if ((m = phrase.match(/^自分の成功ライブカード置き場に『([^』]+)』のカードがある$/))) {
return { type: "successCount", ref: m[1], min: 1};
}
if ((m = phrase.match(/^自分の成功ライブカード置き場にあるカードが(\d+)枚以上ある$/))) {
return { type: "successCount", min: Number(m[1])};
}
if ((m = phrase.match(/^自分の成功ライブカード置き場にあるカードのスコアの合計が(\d+)以上$/))) {
return { type: "successScore", min: Number(m[1])};
}
// --- P-006: 成功ライブ置き場の有無・枚数・スコア・必要ハート -----------------
if (/^自分の成功ライブカード置き場にカードがある$/.test(phrase)) {
return { type: "successCount", min: 1};
}
if ((m = phrase.match(/^自分の成功ライブカード置き場にあるカードが(\d+)枚以下$/))) {
return { type: "successCount", max: Number(m[1])};
}
if ((m = phrase.match(/^自分の成功ライブカード置き場のカードが(\d+)枚で?$/))) {
return { type: "successCount", exact: Number(m[1])};
}
if ((m = phrase.match(/^自分の成功ライブカード置き場に『([^』]+)』のカードが(\d+)枚以上ある$/))) {
return { type: "successCount", ref: m[1], min: Number(m[2])};
}
if ((m = phrase.match(/^自分の成功ライブカード置き場にスコアが(\d+)か(\d+)のカードがある$/))) {
return {
type: "successScoreValues",
values: [Number(m[1]), Number(m[2])],
mode: "any",
};
}
if (/^自分と相手の成功ライブカード置き場にあるカードの枚数が同じ$/.test(phrase)) {
return { type: "successCompare", relation: "equal"};
}
if ((m = phrase.match(/^自分の成功ライブカード置き場にあるカードの枚数が相手より(少ない|多い)$/))) {
return { type: "successCompare", relation: m[1] === "少ない" ? "less" : "more"};
}
if ((m = phrase.match(/^自分の成功ライブカード置き場かライブ中のライブカードの中に、必要ハートに含まれる(\[heart0[0-6]?\]|\[heart0\])が(\d+)の『([^』]+)』のライブカードがある$/))) {
return {
type: "successOrLiveRequiredHeart",
color: HEART_TOKEN_INDEX[m[1]?? ""]?? 0,
exact: Number(m[2]),
ref: m[3]?? "",
};
}
// --- P-013: ライブ置き場／ライブ中カードの状態 -------------------------
// Counts and group judgements read live cards only (126/127/129/130/133);
// score / required hearts read current values (128/131), 元々のスコア
// the printed score (132).
if ((m = phrase.match(/^自分の(?:ライブ中の|ライブカード置き場に)『([^』]+)』のカードが(\d+)枚以上ある$/))) {
return { type: "liveZoneRef", ref: m[1] ?? "", min: Number(m[2]) };
}
if ((m = phrase.match(/^自分の(?:ライブ中のカード|ライブカード置き場にカード|ライブカード置き場にあるカード)が(\d+)枚以上ある$/))) {
return { type: "liveZoneCount", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分のライブ中のカードにスコア(\d+)以下のライブカードがある$/))) {
return { type: "liveZoneScoreExists", max: Number(m[1]) };
}
if (/^自分のライブカード置き場の中に元々のスコアより高いスコアのライブカードがある$/.test(phrase)) {
return { type: "liveZoneScoreAboveOriginal" };
}
if ((m = phrase.match(/^自分のライブカード置き場に『([^』]+)』のカードがある$/))) {
return { type: "liveZoneRef", ref: m[1]?? ""};
}
if ((m = phrase.match(/^自分のライブカード置き場にカードがない$/))) {
return { type: "liveZoneCount", max: 0, zoneCards: true };
}
// P-007 (212): read after this ability's own required-heart change.
if ((m = phrase.match(/^このカードの必要ハートに含まれる(\[heart0[0-6]?\]|\[heart0\])が(\d+)以上$/))) {
return {
type: "ownRequiredHeart",
color: HEART_TOKEN_INDEX[m[1] ?? ""] ?? 0,
min: Number(m[2]),
};
}
if ((m = phrase.match(/^自分の(?:ライブカード置き場にあるカード|ライブ中のライブカード|ライブカード置き場にあるライブカード)の必要ハートに含まれる(\[heart0[0-6]?\]|\[heart0\])の合計が(\d+)以上$/))) {
return {
type: "liveRequiredHeartTotal",
color: HEART_TOKEN_INDEX[m[1]?? ""]?? 0,
min: Number(m[2]),
};
}
if ((m = phrase.match(/^自分のライブカード置き場にあるライブカードのスコアの合計が(\d+)以上$/))) {
return { type: "liveScoreTotal", min: Number(m[1])};
}
if ((m = phrase.match(/^自分の手札が(\d+)枚以下$/))) {
return { type: "handCount", max: Number(m[1])};
}
if ((m = phrase.match(/^自分の手札が(\d+)枚以上$/))) {
return { type: "handCount", min: Number(m[1])};
}
if (/^これにより公開した手札の中にライブカードがない$/.test(phrase) ||
/^自分の手札にライブカードがない$/.test(phrase)) {
return { type: "handNoKind", kind: "ライブ"};
}
if ((m = phrase.match(/^自分の控え室にあるカードが(\d+)枚以下$/))) {
return { type: "waitingCount", max: Number(m[1])};
}
// P-014 (175): 控え室にライブカードがN枚以上ある (kind-counted waiting room).
if ((m = phrase.match(/^自分の控え室に(メンバー|ライブ)カードが(\d+)枚以上ある$/))) {
return {
type: "waitingCount",
kind: m[1] as "メンバー" | "ライブ",
min: Number(m[2]),
};
}
if ((m = phrase.match(/^自分の控え室に(メンバー|ライブ)カードが(\d+)枚以下$/))) {
return {
type: "waitingCount",
kind: m[1] as "メンバー" | "ライブ",
max: Number(m[2]),
};
}
if ((m = phrase.match(/^このカードのスコアが(\d+)$/))) {
return { type: "ownCardScore", exact: Number(m[1]) };
}
if ((m = phrase.match(/^このカードのスコアが(\d+)以上$/))) {
return { type: "ownCardScore", min: Number(m[1]) };
}
if ((m = phrase.match(/^このカードのスコアが(\d+)以下$/))) {
return { type: "ownCardScore", max: Number(m[1]) };
}
if ((m = phrase.match(/^自分の控え室にカード名の異なる『([^』]+)』のライブカードが(\d+)枚以上ある$/))) {
return { type: "waitingRefCount", ref: m[1]?? "", kind: "ライブ", min: Number(m[2]), distinctNames: true};
}
if ((m = phrase.match(/^自分の控え室に『([^』]+)』の(メンバー|ライブ)カードが(\d+)枚以上ある$/))) {
return {
type: "waitingRefCount",
ref: m[1]?? "",
kind: m[2] as "メンバー" | "ライブ",
min: Number(m[3]),
};
}
if ((m = phrase.match(/^エールにより公開された自分のカードの中に『([^』]+)』のカードが(\d+)枚以上ある$/))) {
return { type: "cheerRefCount", side: "self", ref: m[1], min: Number(m[2])};
}
if ((m = phrase.match(/^エールにより公開された自分のカードの中に(メンバー|ライブ)カードが(\d+)枚以上ある$/))) {
return {
type: "cheerRefCount",
side: "self",
kind: m[1] as "メンバー" | "ライブ",
min: Number(m[2]),
};
}
if (/^エールにより公開された自分のカードの中にブレードハートを持つカードがない$/.test(phrase)) {
return { type: "cheerRefCount", side: "self", min: 0, bladeHeart: "has"};
}
if ((m = phrase.match(/^エールにより公開された相手のカードの枚数が(\d+)枚以上ある$/))) {
return { type: "cheerCount", side: "opp", min: Number(m[1])};
}
if ((m = phrase.match(/^エールにより公開された自分のカードの枚数が(\d+)枚以上ある$/))) {
return { type: "cheerCount", side: "self", min: Number(m[1])};
}
if (/^エールにより公開された自分のカードの枚数が、相手がエールによって公開したカードの枚数より少ない$/.test(phrase)) {
return { type: "cheerCompare", relation: "less"};
}
if (/^エールにより公開された自分のカードの枚数が、相手がエールによって公開したカードの枚数より多い$/.test(phrase)) {
return { type: "cheerCompare", relation: "more"};
}
// --- P-002: エール公開カード（解決領域に残された集合）の条件 -----------------
if ((m = phrase.match(/^エールにより公開されている自分の(メンバー|ライブ)カードの枚数が、エールにより公開されている相手の(メンバー|ライブ)カードの枚数より(多い|少ない)$/))) {
return {
type: "cheerCompare",
relation: m[3] === "多い" ? "more" : "less",
kind: m[1] as "メンバー" | "ライブ",
};
}
if ((m = phrase.match(/^エールにより公開された(自分|相手)のカードが(\d+)枚以上ある$/))) {
return { type: "cheerCount", side: m[1] === "自分" ? "self" : "opp", min: Number(m[2]) };
}
if ((m = phrase.match(/^エールにより公開された自分の(メンバー|ライブ)?カードがすべて((?:『[^』]+』か、すべて)+『[^』]+』)のいずれか$/))) {
const refs = [...(m[2] ?? "").matchAll(/『([^』]+)』/g)].map((r) => r[1] ?? "");
return {
type: "cheerAllSingleRef",
kind: m[1] as "メンバー" | "ライブ" | undefined,
refs,
};
}
if ((m = phrase.match(/^エールにより公開された自分の『([^』]+)』のメンバーカードが持つハートの中に((?:\[heart0[0-6]?\]、?)+)がある$/))) {
return {
type: "cheerMemberHeartColors",
ref: m[1],
colors: [...(m[2] ?? "").matchAll(/\[heart0[0-6]?\]|\[heart0\]/g)].map((tok) => HEART_TOKEN_INDEX[tok[0]] ?? 0),
};
}
if ((m = phrase.match(/^エールにより公開された自分のカードの中に、?((?:\[heart0[0-6]?\]、)+\[heart0[0-6]?\]|\[heart0\])を持つ『([^』]+)』のメンバーカードがそれぞれある$/))) {
return {
type: "cheerMemberHeartColors",
ref: m[2],
colors: [...(m[1] ?? "").matchAll(/\[heart0[0-6]?\]|\[heart0\]/g)].map((tok) => HEART_TOKEN_INDEX[tok[0]] ?? 0),
};
}
if ((m = phrase.match(/^エールにより公開された自分のカードの中に((?:\[heart0[0-6]?\]、)+\[heart0[0-6]?\]|\[heart0\])のうち、(\d+)種類以上ある$/))) {
// 036: the listed hearts are blade-heart colors.
return {
type: "cheerBladeHeartKinds",
min: Number(m[2]),
colors: [...(m[1] ?? "").matchAll(/\[heart0[0-6]?\]|\[heart0\]/g)].map((tok) => HEART_TOKEN_INDEX[tok[0]] ?? 0),
};
}
if ((m = phrase.match(/^自分のステージにいるメンバーが持つハートの中に((?:\[heart0[0-6]?\]、)+\[heart0[0-6]?\]|\[heart0\])のうち合計(\d+)種類以上ある$/))) {
return {
type: "stageHeartColorKinds",
colors: [...(m[1] ?? "").matchAll(/\[heart0[0-6]?\]|\[heart0\]/g)].map((tok) => HEART_TOKEN_INDEX[tok[0]] ?? 0),
min: Number(m[2]),
};
}
if (/^このターンに自分のステージにいるメンバーがエリアを移動している$/.test(phrase)) {
return { type: "stageRefMovedThisTurn", ref: "" };
}
if ((m = phrase.match(/^自分のセンターエリアにコスト(\d+)以上の『([^』]+)』のメンバーがいる$/))) {
return { type: "stageCenter", ref: m[2], costMin: Number(m[1]) };
}
if ((m = phrase.match(/^自分のセンターエリアに『([^』]+)』のメンバーがいる$/))) {
return { type: "stageCenter", ref: m[1] };
}
if ((m = phrase.match(/^自分か相手の成功ライブカード置き場にカードが(\d+)枚以上あ(?:り|る)$/))) {
return { type: "successCountEither", min: Number(m[1]) };
}
if (/^それらがすべて同じユニット名を持つカード$/.test(phrase)) {
return { type: "milledAllSameUnit"};
}
if ((m = phrase.match(/^それらがすべて(\[heart0[0-6]?\]|\[heart0\])を持つメンバーカード$/))) {
return { type: "milledAllHeart", color: HEART_TOKEN_INDEX[m[1]?? ""]?? 0};
}
// --- P-001: 直前処理の結果（それら・これにより・そうしなかった） -------------
if (phrase === "それと同じカード名のカードが自分の成功ライブカード置き場にある") {
return { type: "selectedLiveNameInSuccess" };
}
if ((m = phrase.match(/^これによりエネルギーカードを(\d+)枚以上置いており、かつ自分のエネルギーが(\d+)枚以上ある$/))) {
return {
type: "all",
conditions: [
{ type: "previousActionDone" },
{ type: "energyCount", min: Number(m[2]) },
],
};
}
if (phrase === "そうしなかった") {
return { type: "previousActionNotDone" };
}
// P-017: これにより無効にした場合 — the preceding negate step records
// done only when it actually negated an ability.
if (phrase === "これにより無効にした") {
return { type: "previousActionDone" };
}
if ((m = phrase.match(/^それらのメンバーカードの中に(\d+)種類以上のブレードハートの色がある$/))) {
return {
type: "lastSet",
source: "lastCards",
mode: "count",
filter: { kind: "メンバー" },
bladeHeartColorKindsMin: Number(m[1]),
};
}
if ((m = phrase.match(/^それら(?:のカード)?がすべて(.+)$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return { type: "lastSet", source: "lastCards", mode: "all", filter };
}
if ((m = phrase.match(/^それら(?:のカード)?の中に(.+?)が(\d+)枚(以上|以下)(?:ある)?$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return {
type: "lastSet",
source: "lastCards",
mode: "count",
filter,
...(m[3] === "以上" ? { min: Number(m[2]) } : { max: Number(m[2]) }),
};
}
}
if ((m = phrase.match(/^それら(?:のカード)?の中に(.+?)がある$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return { type: "lastSet", source: "lastCards", mode: "any", filter };
}
if ((m = phrase.match(/^これにより控え室に置いたカードの中に(.+?)が(\d+)枚(以上|以下)(?:ある)?$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return {
type: "lastSet",
source: "toWaiting",
mode: "count",
filter,
...(m[3] === "以上" ? { min: Number(m[2]) } : { max: Number(m[2]) }),
};
}
}
if ((m = phrase.match(/^これにより『([^』]+)』の(メンバー|ライブ)?カードが(\d+)枚以上デッキの下に置かれた$/))) {
return {
type: "lastSet",
source: "movedBottom",
mode: "count",
filter: { ref: m[1], kind: m[2] as "メンバー" | "ライブ" | undefined },
min: Number(m[3]),
};
}
// P-008 (280): only members that actually changed wait -> active count.
if ((m = phrase.match(/^これによりウェイト状態のメンバーが(\d+)人以上アクティブ状態になった$/))) {
return { type: "lastMembers", action: "activated", min: Number(m[1]) };
}
if ((m = phrase.match(/^これによりアクティブにしたメンバーが(\d+)人以上(?:いる)?$/))) {
return { type: "lastMembers", action: "activated", min: Number(m[1]) };
}
if (/^これにより相手のステージにいるメンバーをアクティブにした$/.test(phrase)) {
return { type: "lastMembers", action: "activated", side: "opp", min: 1 };
}
if (/^これにより自分のステージにいるメンバーをアクティブにした$/.test(phrase)) {
return { type: "lastMembers", action: "activated", side: "self", min: 1 };
}
if (/^これにより登場したメンバーがブレードハートを持つ$/.test(phrase)) {
return {
type: "lastMembers",
action: "entered",
filter: { kind: "メンバー", bladeHeart: "has" },
min: 1,
};
}
if ((m = phrase.match(/^この効果によって『([^』]+)』のメンバーが移動した$/))) {
return {
type: "lastMembers",
action: "moved",
filter: { kind: "メンバー", ref: m[1] },
min: 1,
};
}
// --- P-016: 宣言→公開→照合 -------------------------------------------------
// The declaration itself is stored by the declare steps; these phrases
// only name the comparison against the revealed / milled set.
if ((m = phrase.match(/^公開されたカードの中に指定した色のハートを持つメンバーカードと必要ハートに指定した色を含むライブカードが合計(\d+)枚含まれる$/))) {
return { type: "revealedDeclaredColorCount", min: Number(m[1]) };
}
if (/^これにより選んだ名前を持つメンバーカードが控え室に置かれた$/.test(phrase)) {
return { type: "milledDeclaredName" };
}
if (/^公開したカードがメンバーカードで、かつコストが選んだ数以上$/.test(phrase)) {
return { type: "revealedMemberCostVsDeclared", relation: "gte" };
}
if (/^選んだ数以下$/.test(phrase)) {
return { type: "revealedMemberCostVsDeclared", relation: "lte" };
}
if (/^これによりライブカードを公開した$/.test(phrase)) {
return { type: "lastSet", source: "revealed", mode: "any", filter: { kind: "ライブ" } };
}
if (/^これによりメンバーカードを公開した$/.test(phrase)) {
return { type: "lastSet", source: "revealed", mode: "any", filter: { kind: "メンバー" } };
}
if (/^これによりライブカードを控え室に置いた$/.test(phrase)) {
return { type: "discardedKind", kind: "ライブ"};
}
if (/^これによりメンバーカードを控え室に置いた$/.test(phrase)) {
return { type: "discardedKind", kind: "メンバー"};
}
if ((m = phrase.match(/^それが(.+)$/))) {
const filter = parseFilterPhrase(m[1]?? "");
if (filter) return { type: "recoveredMatches", filter};
}
if (/^ライブの合計スコアが相手より高い$/.test(phrase)) {
return { type: "scoreCompare", relation: "higher"};
}
if (/^自分と相手のライブの合計スコアが同じ$/.test(phrase)) {
return { type: "scoreCompare", relation: "equal"};
}
// --- P-012: バトンタッチ元・登場方法・登場エリア ---------------------------
// The entry record is snapshotted at baton time and survives area
// movement / waiting; leaving the stage resets it (see batonFrom).
if ((m = phrase.match(/^このターン、このメンバーが『([^』]+)』のメンバー(\d+)人からバトンタッチして登場している$/))) {
return { type: "batonFromCount", ref: m[1], count: Number(m[2]), thisTurn: true };
}
if ((m = phrase.match(/^(?:このメンバーが)?『([^』]+)』のメンバーからバトンタッチして登場していない$/))) {
return { type: "batonFrom", ref: m[1], negate: true };
}
if (/^(?:このメンバーが)?バトンタッチして登場していない$/.test(phrase)) {
return { type: "batonFrom", negate: true };
}
if (/^能力を持たないメンバーからバトンタッチして登場(?:した|している)$/.test(phrase)) {
return { type: "batonFrom", noAbility: true };
}
if (/^バトンタッチして登場(?:した|している)$/.test(phrase) || /^バトンタッチしていた$/.test(phrase)) {
return { type: "batonFrom" };
}
if (/^(?:このメンバーが)?手札以外から(?:ステージに)?登場(?:した|している)$/.test(phrase)) {
return { type: "enteredFromNotHand" };
}
if ((m = phrase.match(/^「([^」]+)」からバトンタッチして登場(?:した|している)$/))) {
return { type: "batonFrom", name: m[1]};
}
if ((m = phrase.match(/^『([^』]+)』のメンバーからバトンタッチして登場(?:した|している)$/))) {
return { type: "batonFrom", ref: m[1]};
}
if ((m = phrase.match(/^このメンバーがコスト(\d+)以上のメンバーとバトンタッチしていた$/))) {
return { type: "batonFrom", costMin: Number(m[1])};
}
if ((m = phrase.match(/^このメンバーがコスト(\d+)以下のメンバーとバトンタッチしていた$/))) {
return { type: "batonFrom", costMax: Number(m[1])};
}
if ((m = phrase.match(/^このメンバーが『([^』]+)』のメンバーとバトンタッチしていた$/))) {
return { type: "batonFrom", ref: m[1]};
}
if (/^相手のステージにウェイト状態のメンバーがいる$/.test(phrase)) {
return { type: "oppWaitedExists"};
}
if (/^自分のメインフェイズ$/.test(phrase)) {
return { type: "mainPhase"};
}
if ((m = phrase.match(/^これにより『([^』]+)』の(メンバー|ライブ)?カードを(\d+)枚以上デッキの下に置いた$/))) {
return {
type: "movedBottomCount",
ref: m[1],
kind: m[2] as "メンバー" | "ライブ" | undefined,
min: Number(m[3]),
};
}
if ((m = phrase.match(/^これにより自分と相手のカードが合計(\d+)枚以上デッキの下に置かれた$/))) {
return { type: "movedBottomCount", min: Number(m[1])};
}
if ((m = phrase.match(/^自分のステージに名前の異なる『([^』]+)』のメンバーが(\d+)人いる$/))) {
return { type: "stageRefCount", ref: m[1], min: Number(m[2]), distinctNames: true };
}
if ((m = phrase.match(/^自分のステージのセンターエリアにコスト(\d+)以上の『([^』]+)』のメンバーがいる$/))) {
return { type: "stageCenter", ref: m[2], costMin: Number(m[1]) };
}
if ((m = phrase.match(/^自分のステージに((?:「[^」]+」(?:か|と)?)+)がいる$/))) {
const names = [...(m[1] ?? "").matchAll(/「([^」]+)」/g)].map((n) => n[1] ?? "");
return { type: "stageNames", names, mode: (m[1] ?? "").includes("と") ? "all" : "any" };
}
if ((m = phrase.match(/^これにより(.+?)を控え室に置いた$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return { type: "discardedMatches", filter };
}
if ((m = phrase.match(/^これによ(?:り|って)((?:「[^」]+」(?:か|と)?)+)を手札に加えた$/))) {
const names = [...(m[1] ?? "").matchAll(/「([^」]+)」/g)].map((n) => n[1] ?? "");
return { type: "recoveredMatches", filter: { names } };
}
if ((m = phrase.match(/^これにより控え室に置いたカードの中に(.+?)がある$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return { type: "lastSet", source: "toWaiting", mode: "any", filter };
}
if ((m = phrase.match(/^「([^」]+)」とバトンタッチして登場(?:した|している)$/))) {
return { type: "batonFrom", name: m[1] };
}
if ((m = phrase.match(/^自分のステージに『([^』]+)』のメンバーがいる$/))) {
return { type: "stageRefCount", ref: m[1], min: 1 };
}
if ((m = phrase.match(/^自分のステージに『([^』]+)』のメンバーが(\d+)人いる$/))) {
return { type: "stageRefCount", ref: m[1], exact: Number(m[2]) };
}
if ((m = phrase.match(/^自分のステージに「([^」]+)」がいる$/))) {
return { type: "stageNames", names: [m[1] ?? ""], mode: "any" };
}
if ((m = phrase.match(/^自分の(?:ライブ中のカード|ライブカード置き場にあるカード)が(\d+)枚以上ある$/))) {
return { type: "liveZoneCount", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分の成功ライブカード置き場にカードが(\d+)枚以上ある$/))) {
return { type: "successCount", min: Number(m[1]) };
}
if ((m = phrase.match(/^エールにより公開された自分のカードの中に『([^』]+)』の(メンバー|ライブ)カードが(\d+)枚以上ある$/))) {
return {
type: "cheerRefCount",
side: "self",
ref: m[1],
kind: m[2] as "メンバー" | "ライブ",
min: Number(m[3]),
};
}
if ((m = phrase.match(/^このメンバーよりコストが低い『([^』]+)』のメンバーからバトンタッチして登場(?:した|している)$/))) {
return { type: "batonFrom", ref: m[1], costLessThanSelf: true };
}
if (/^このメンバーよりコストが低いメンバーからバトンタッチして登場(?:した|している)$/.test(phrase)) {
return { type: "batonFrom", costLessThanSelf: true };
}
if ((m = phrase.match(/^コスト(\d+)のメンバーからバトンタッチして登場(?:した|している)$/))) {
return { type: "batonFrom", costMin: Number(m[1]), costMax: Number(m[1]) };
}
if ((m = phrase.match(/^「([^」]+)」以外の『([^』]+)』のメンバーからバトンタッチして登場(?:した|している)$/))) {
return { type: "batonFrom", ref: m[2], excludeName: m[1] };
}
if (/^これにより控え室に置いたカードがメンバーカード$/.test(phrase)) {
return { type: "discardedKind", kind: "メンバー" };
}
if (/^これにより控え室に置いたカードがライブカード$/.test(phrase)) {
return { type: "discardedKind", kind: "ライブ" };
}
if ((m = phrase.match(/^これにより控え室に置いたカードが『([^』]+)』のカード$/))) {
return { type: "discardedMatches", filter: { ref: m[1] } };
}
if (/^自分の成功ライブカード置き場のカード枚数が相手より少ない$/.test(phrase)) {
return { type: "successCompare", relation: "less" };
}
if (/^自分の成功ライブカード置き場のカード枚数が相手より多い$/.test(phrase)) {
return { type: "successCompare", relation: "more" };
}
if (/^自分の手札の枚数が相手より多い$/.test(phrase)) {
return { type: "handCompare", relation: "more" };
}
if (/^自分の手札の枚数が相手より少ない$/.test(phrase)) {
return { type: "handCompare", relation: "less" };
}
if (/^控え室から登場している$/.test(phrase)) {
return { type: "enteredFromWaiting" };
}
if ((m = phrase.match(/^自分のステージにコスト(\d+)以上の『([^』]+)』のメンバーが(\d+)人以上いる$/))) {
return { type: "stageRefCost", costMin: Number(m[1]), ref: m[2], min: Number(m[3]) };
}
if ((m = phrase.match(/^自分のステージにコスト(\d+)以上の『([^』]+)』のメンバーがいる$/))) {
return { type: "stageRefCost", costMin: Number(m[1]), ref: m[2], min: 1 };
}
if ((m = phrase.match(/^自分のステージにコスト(\d+)以上のメンバーがいる$/))) {
return { type: "stageRefCost", costMin: Number(m[1]), min: 1 };
}
if ((m = phrase.match(/^『([^』]+)』のメンバー(\d+)人からバトンタッチして登場している$/)) ||
(m = phrase.match(/^『([^』]+)』のメンバー(\d+)人からバトンタッチして登場(?:した|している)$/))) {
return { type: "batonFromCount", ref: m[1], count: Number(m[2]) };
}
// --- constant-ability / surplus / cheer conditions -------------------------
if ((m = phrase.match(/^自分と相手のエネルギーの合計が(\d+)枚以上ある$/))) {
return { type: "energyTotalBoth", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分と相手の成功ライブカード置き場にカードが合計(\d+)枚以上ある$/))) {
return { type: "successTotalBoth", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分と相手の成功ライブカード置き場にあるすべてのライブカードのスコアの合計が(\d+)以上$/))) {
return { type: "successScoreBoth", min: Number(m[1]) };
}
if ((m = phrase.match(/^相手の成功ライブカード置き場にあるカードのスコアの合計が(\d+)以上$/))) {
return { type: "successScoreOpp", min: Number(m[1]) };
}
if (/^自分の成功ライブカード置き場にあるカードのスコアの合計が相手より高い$/.test(phrase)) {
return { type: "successScoreCompare" };
}
if ((m = phrase.match(/^自分の成功ライブカード置き場にあるカードのスコアの合計が(\d+)以上$/))) {
return { type: "successScore", min: Number(m[1]) };
}
if ((m = phrase.match(/^スコアの合計が(\d+)以下$/))) {
return { type: "successScoreMax", max: Number(m[1]) };
}
if ((m = phrase.match(/^自分の成功ライブカード置き場にカードが(\d+)枚以上あり$/)) ||
(m = phrase.match(/^自分の成功ライブカード置き場にカードが(\d+)枚以上ある$/))) {
return { type: "successCount", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分の成功ライブカード置き場にカードがない$/))) {
return { type: "successCount", max: 0 };
}
if ((m = phrase.match(/^相手の成功ライブカード置き場にカードが(\d+)枚以上ある$/))) {
return { type: "successCountSide", side: "opp", min: Number(m[1]) };
}
if (/^自分の成功ライブカード置き場のカードが0枚で、かつ相手の成功ライブカード置き場にカードが1枚以上ある$/.test(phrase)) {
return { type: "all", conditions: [
{ type: "successCountSide", side: "self", max: 0 },
{ type: "successCountSide", side: "opp", min: 1 },
] };
}
if (/^自分の成功ライブカード置き場にカードがなく、かつ相手の成功ライブカード置き場にカードが2枚以上ある$/.test(phrase)) {
return { type: "all", conditions: [
{ type: "successCountSide", side: "self", max: 0 },
{ type: "successCountSide", side: "opp", min: 2 },
] };
}
if ((m = phrase.match(/^自分の成功ライブカード置き場にある『([^』]+)』のカードの中に、\[(スコア|ドロー|ALLブレード)\]を持つカードがある$/))) {
return { type: "successIconRef", ref: m[1] ?? "", icon: m[2] === "スコア" ? "score" : m[2] === "ドロー" ? "draw" : "allBlade", min: 1 };
}
if ((m = phrase.match(/^\[(スコア|ドロー|ALLブレード)\]を持つカードがある$/))) {
return { type: "successIconRef", ref: "", icon: m[1] === "スコア" ? "score" : m[1] === "ドロー" ? "draw" : "allBlade", min: 1 };
}
if ((m = phrase.match(/^自分の成功ライブカード置き場に\[(スコア|ドロー|ALLブレード)\]を持つ『([^』]+)』のカードが(\d+)枚ある$/))) {
return { type: "successIconRef", ref: m[2] ?? "", icon: m[1] === "スコア" ? "score" : m[1] === "ドロー" ? "draw" : "allBlade", min: Number(m[3]), max: Number(m[3]) };
}
if ((m = phrase.match(/^(\d+)枚以上ある$/))) {
// Bare count continuing a success-icon condition (園田海未 2枚以上ある場合).
return { type: "successIconRef", ref: "", icon: "score", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分と相手のステージにメンバーが合計(\d+)人いる$/))) {
return { type: "stageTotalBoth", exact: Number(m[1]) };
}
if ((m = phrase.match(/^自分のステージにメンバーがちょうど(\d+)人おり、かつ相手のステージにメンバーが(\d+)人以上いる$/))) {
return { type: "all", conditions: [
{ type: "stageCount", side: "self", exact: Number(m[1]) },
{ type: "stageCount", side: "opp", min: Number(m[2]) },
] };
}
if (/^自分のステージにいるメンバーのコストの合計が相手より低い$/.test(phrase)) {
return { type: "stageCostCompareLess" };
}
if (/^自分のステージにいるメンバーのうち、センターエリアにいるメンバーが最も大きいコストを持つ$/.test(phrase)) {
return { type: "centerHighestCost" };
}
if ((m = phrase.match(/^自分のライブカード置き場にあるカードがすべて『([^』]+)』$/))) {
return { type: "liveZoneAllRef", ref: m[1] ?? "" };
}
if (/^自分のライブ中のライブカードに、【ライブ開始時】能力も【ライブ成功時】能力も持たないカードがある$/.test(phrase)) {
return { type: "liveZoneNoAbilityExists" };
}
if (/^自分のライブ中のライブカードの必要ハートの中に\[heart01\]、\[heart02\]、\[heart03\]、\[heart04\]、\[heart05\]、\[heart06\]がそれぞれ1以上含まれる$/.test(phrase)) {
return { type: "liveRequiredAllColors" };
}
if ((m = phrase.match(/^自分のライブカード置き場に必要ハートの合計が(\d+)以上の『([^』]+)』のライブカードがある$/))) {
return { type: "liveZoneRefRequiredTotal", ref: m[2] ?? "", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分のライブ中のカードが(\d+)枚以上あり、その中に『([^』]+)』のライブカードを(\d+)枚以上含む$/))) {
return { type: "all", conditions: [
{ type: "liveZoneCount", min: Number(m[1]) },
{ type: "liveZoneRef", ref: m[2] ?? "" },
] };
}
if ((m = phrase.match(/^自分のライブ中のライブカードが(\d+)枚以上ある$/))) {
return { type: "liveZoneCount", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分のステージに名前[がの]異なるメンバーが(\d+)人以上いる$/))) {
return { type: "stageDistinctNames", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分のステージにコストがそれぞれ異なるメンバーが(\d+)人以上いる$/))) {
return { type: "stageDistinctCosts", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分のステージのエリアすべてに『([^』]+)』のメンバーが登場しており、かつ名前が異なる$/))) {
return { type: "stageAllAreasRefDistinct", ref: m[1] ?? "" };
}
if ((m = phrase.match(/^このメンバーの下にエネルギーカードが(\d+)枚以上置かれている$/))) {
return { type: "underEnergyCount", min: Number(m[1]) };
}
if ((m = phrase.match(/^このメンバーの下にメンバーカードが(\d+)枚以上置かれている$/))) {
return { type: "underMemberCount", min: Number(m[1]) };
}
if (/^このターンにこのメンバーが移動していない$/.test(phrase)) {
return { type: "movedThisTurn", negate: true };
}
if (/^このメンバーがウェイト状態$/.test(phrase)) {
return { type: "selfWaited" };
}
if (/^自分のアクティブ状態のエネルギーがある$/.test(phrase)) {
return { type: "activeEnergyExists" };
}
if ((m = phrase.match(/^相手のステージにウェイト状態のメンバーが(\d+)人以上いる$/))) {
return { type: "oppWaitedCount", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分のステージにいる『([^』]+)』のメンバーが持つハートに、(\[heart0[0-6]?\]|\[heart0\])が合計(\d+)[個つ]?以上ある$/))) {
return { type: "stageRefHeartTotal", ref: m[1] ?? "", color: HEART_TOKEN_INDEX[m[2] ?? ""] ?? 0, min: Number(m[3]) };
}
if ((m = phrase.match(/^自分のステージにいるメンバーが持つハートに、(\[heart0[0-6]?\]|\[heart0\])が合計(\d+)[個つ]?以上ある$/))) {
return { type: "stageHeartTotal", color: HEART_TOKEN_INDEX[m[1] ?? ""] ?? 0, min: Number(m[2]) };
}
if ((m = phrase.match(/^(?:このターン、)?相手の余剰ハートが(\d+)つ以上ある$/))) {
return { type: "surplus", side: "opp", min: Number(m[1]) };
}
if ((m = phrase.match(/^(?:このターン、)?自分が余剰ハートを(\d+)つ以上持っている$/)) ||
(m = phrase.match(/^(?:このターン、)?自分が余剰ハートを(\d+)つ以上持つ$/))) {
return { type: "surplus", side: "self", min: Number(m[1]) };
}
if (/^(?:このターン、)?自分が余剰ハートを持たない$/.test(phrase) ||
/^(?:このターン、)?自分が余剰ハートを持っていない$/.test(phrase)) {
return { type: "surplus", side: "self", max: 0 };
}
if ((m = phrase.match(/^(?:このターン、)?自分が余剰ハートに(\[heart0[0-6]?\]|\[heart0\])を(\d+)つ以上持っており$/)) ||
(m = phrase.match(/^(?:このターン、)?自分が余剰ハートに(\[heart0[0-6]?\]|\[heart0\])を(\d+)つ以上持つ$/))) {
return { type: "surplus", side: "self", color: HEART_TOKEN_INDEX[m[1] ?? ""] ?? 0, min: Number(m[2]) };
}
if (/^(?:このターン、)?相手が余剰のハートを持たずにライブを成功させていた$/.test(phrase)) {
return { type: "oppSucceededNoSurplus" };
}
if ((m = phrase.match(/^これにより相手が余剰ハートを(\d+)つ以上失っている$/))) {
return { type: "surplusLost", side: "opp", min: Number(m[1]) };
}
if (/^このメンバーの正面のエリアにいる相手のメンバーのコストが、このメンバーのコストより高い$/.test(phrase)) {
return { type: "frontOppCostHigher" };
}
if ((m = phrase.match(/^自分のステージの右サイドエリアと左サイドエリアに、元々持つ\[ブレード\]の数が(\d+)つのメンバーがいる$/))) {
return { type: "stageSideOriginalBlade", blade: Number(m[1]) };
}
if (/^自分と相手のステージの中で、このメンバーがほかのすべてのメンバーより多くのハートを持つ$/.test(phrase)) {
return { type: "mostHeartsSelf" };
}
if ((m = phrase.match(/^自分か相手のステージにコスト(\d+)以上のメンバーがいる$/))) {
return { type: "stageCostMinExists", costMin: Number(m[1]), scope: "either" };
}
if ((m = phrase.match(/^自分のステージにコスト(\d+)以上のメンバーがいる$/))) {
return { type: "stageCostMinExists", costMin: Number(m[1]), scope: "self" };
}
if ((m = phrase.match(/^自分のステージにこのメンバーよりコストの大きいメンバーがいる$/))) {
return { type: "stageHigherCostThanSelf" };
}
if (/^相手のエネルギーが自分より多い$/.test(phrase)) {
return { type: "energyCount", compare: "oppLess" };
}
if ((m = phrase.match(/^自分のエネルギーが(\d+)枚以上あり、かつ自分のエネルギーが相手より多い$/))) {
return { type: "all", conditions: [
{ type: "energyCount", min: Number(m[1]) },
{ type: "energyCount", compare: "oppMore" },
] };
}
if ((m = phrase.match(/^自分のエネルギーが(\d+)枚以上ある$/))) {
return { type: "energyCount", min: Number(m[1]) };
}
if (/^ステージのセンターエリアにいる$/.test(phrase)) {
return { type: "positionCenter" };
}
if ((m = phrase.match(/^自分のステージにいる『([^』]+)』のメンバーがこのターンにエリアを移動している$/))) {
return { type: "stageRefMovedThisTurn", ref: m[1] ?? "" };
}
if ((m = phrase.match(/^自分のステージにウェイト状態の『([^』]+)』のメンバーがいる$/))) {
return { type: "stageWaitedRef", ref: m[1] ?? "" };
}
if ((m = phrase.match(/^自分のステージにアクティブ状態の「([^」]+)」がいる$/))) {
return { type: "stageActiveName", name: m[1] ?? "" };
}
if ((m = phrase.match(/^自分のステージにほかのメンバーがいない$/))) {
return { type: "stageOther", min: 0, max: 0 };
}
if ((m = phrase.match(/^自分のステージに『([^』]+)』のメンバーがいない$/))) {
return { type: "stageRefCount", ref: m[1], max: 0 };
}
if ((m = phrase.match(/^エールにより公開された自分のカードが持つブレードハートの中に\[heart01\]、\[heart02\]、\[heart03\]、\[heart04\]、\[heart05\]、\[heart06\]、\[ALLハート\]のうち、(\d+)種類以上ある$/))) {
// Only the six listed blade colors plus ALL count; score/draw icons do not.
return { type: "cheerBladeHeartKinds", min: Number(m[1]), colors: [1, 2, 3, 4, 5, 6], includeAll: true };
}
if ((m = phrase.match(/^(\d+)種類以上ある$/))) {
return { type: "cheerBladeHeartKinds", min: Number(m[1]) };
}
if ((m = phrase.match(/^エールにより公開された自分のカードの中に同じグループ名を持つメンバーカードが(\d+)枚以上ある$/))) {
return { type: "cheerSameGroupMembers", min: Number(m[1]) };
}
if ((m = phrase.match(/^エールにより公開された自分のカードの中に、\[(スコア|ドロー|ALLブレード)\]を持つ『([^』]+)』のライブカードが(\d+)枚以上ある$/))) {
return { type: "cheerIconRef", ref: m[2] ?? "", icon: m[1] === "スコア" ? "score" : m[1] === "ドロー" ? "draw" : "allBlade", min: Number(m[3]) };
}
if ((m = phrase.match(/^エールにより公開された自分のカードの中にブレードハートを持たないメンバーカードが(\d+)枚以上ある$/))) {
return { type: "cheerRefCount", side: "self", kind: "メンバー", min: Number(m[1]), bladeHeart: "none" };
}
if ((m = phrase.match(/^エールにより公開された相手のカードの中にライブカードがある$/))) {
return { type: "cheerRefCount", side: "opp", kind: "ライブ", min: 1 };
}
if (/^エールにより公開された自分のカードの中にブレードハートを持つカードがない$/.test(phrase)) {
return { type: "cheerRefCount", side: "self", min: 0, bladeHeart: "has" };
}
if ((m = phrase.match(/^エールにより公開された自分のカードの中にライブカードが(\d+)枚以上ある$/))) {
return { type: "cheerRefCount", side: "self", kind: "ライブ", min: Number(m[1]) };
}
if (/^エールにより公開された自分のカードの中にライブカードがない$/.test(phrase)) {
return { type: "cheerRefCount", side: "self", kind: "ライブ", min: 0 };
}
if ((m = phrase.match(/^そのメンバーが持つ\[ブレード\]が(\d+)つ以上$/))) {
return { type: "selectedMemberBladeMin", min: Number(m[1]) };
}
if (/^そのメンバーが、自分と相手のステージにいるほかのすべてのメンバーより多くの\[ブレード\]を持つ$/.test(phrase)) {
return { type: "selectedMemberMostBlade" };
}
if ((m = phrase.match(/^これによりこのカードのコストが(\d+)以上になった$/))) {
return { type: "selfCostMin", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分の控え室にカード名が異なるライブカードが(\d+)枚以上ある$/))) {
return { type: "waitingDistinctLive", by: "name", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分の控え室にグループ名が異なるライブカードが(\d+)枚以上ある$/))) {
return { type: "waitingDistinctLive", by: "group", min: Number(m[1]) };
}
if ((m = phrase.match(/^『([^』]+)』のカード以外$/))) {
return { type: "discardedNotRef", ref: m[1] ?? "" };
}
if ((m = phrase.match(/^これによりデッキの下に置いたメンバーカードが持つハートの総数が(\d+)以上$/))) {
return { type: "movedBottomHeartTotal", min: Number(m[1]) };
}
if ((m = phrase.match(/^それらのカードのコストの合計が、(\d+)$/)) ||
(m = phrase.match(/^合計が(\d+)$/))) {
return { type: "movedBottomCostTotalIn", values: [Number(m[1])] };
}
if ((m = phrase.match(/^公開したカードのコストの合計が、([\d、]+)のいずれか$/))) {
return { type: "revealedCostTotalIn", values: (m[1] ?? "").split("、").map(Number) };
}
if ((m = phrase.match(/^このターン、自分のステージにメンバーが(\d+)回以上登場している$/))) {
return { type: "enteredCountThisTurn", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分のステージにいる『([^』]+)』のメンバーのコストが合計(\d+)以上$/))) {
return { type: "stageRefCostTotal", ref: m[1] ?? "", min: Number(m[2]) };
}
if ((m = phrase.match(/^そのメンバー(\d+)人のコストの合計が(\d+)$/))) {
return { type: "batonFromCostTotal", total: Number(m[2]) };
}
if (/^これにより公開されたカードがライブカード$/.test(phrase)) {
return { type: "revealedHandKind", kind: "ライブ" };
}
if ((m = phrase.match(/^これにより(\d+)枚以上のカードが控え室に置かれた$/))) {
return { type: "cheerDiscardedCount", min: Number(m[1]) };
}
if ((m = phrase.match(/^このメンバーがコスト(\d+)以上のメンバーとバトンタッチしていた$/))) {
return { type: "batonFrom", costMin: Number(m[1]) };
}
if ((m = phrase.match(/^このメンバーがコスト(\d+)以下のメンバーとバトンタッチしていた$/))) {
return { type: "batonFrom", costMax: Number(m[1]) };
}
if ((m = phrase.match(/^このメンバーが『([^』]+)』のメンバーとバトンタッチしていた$/))) {
return { type: "batonFrom", ref: m[1] };
}
if ((m = phrase.match(/^自分の控え室に『([^』]+)』のカードが(\d+)枚以上ある$/))) {
return { type: "waitingRefCount", ref: m[1] ?? "", min: Number(m[2]) };
}
if ((m = phrase.match(/^自分のステージにいるメンバーが(\d+)人以上いる$/))) {
return { type: "stageCount", side: "self", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分のステージに「([^」]+)」か「([^」]+)」がいる$/))) {
return { type: "stageNames", names: [m[1] ?? "", m[2] ?? ""], mode: "any" };
}
if ((m = phrase.match(/^(\d+)人ともいる$/))) {
return { type: "stageNames", names: [], mode: "all" };
}
if ((m = phrase.match(/^自分のステージにいるメンバーが持つ\[ブレード\]の合計が(\d+)以上$/))) {
return { type: "stageBladeTotal", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分の、ステージと控え室に名前の異なる『([^』]+)』のメンバーが(\d+)人以上いる$/))) {
return { type: "stageWaitingDistinctRef", ref: m[1] ?? "", min: Number(m[2]) };
}
if ((m = phrase.match(/^自分のステージに(\[heart0[0-6]?\]|\[heart0\])を(\d+)つ以上持つメンバーがいる$/))) {
return { type: "stageMemberHeartMin", color: HEART_TOKEN_INDEX[m[1] ?? ""] ?? 0, min: Number(m[2]) };
}
if ((m = phrase.match(/^自分のライブカード置き場にカードが(\d+)枚以上あり$/))) {
return { type: "liveZoneCount", min: Number(m[1]) };
}
if ((m = phrase.match(/^『([^』]+)』のみ$/))) {
return { type: "liveZoneAllRef", ref: m[1] ?? "" };
}
if ((m = phrase.match(/^自分のステージにいるメンバーが『([^』]+)』のみ$/))) {
return { type: "stageOnlyRefs", refs: [m[1] ?? ""] };
}
if ((m = phrase.match(/^自分の控え室にあるカードの枚数が(\d+)枚未満$/))) {
return { type: "waitingCount", max: Number(m[1]) - 1 };
}
if (/^これにより公開されたカードの中にライブカードがない$/.test(phrase)) {
return { type: "revealedOppHandNoLive" };
}
if ((m = phrase.match(/^自分の控え室に『([^』]+)』のライブカードと、ブレードハートを持たない『([^』]+)』のメンバーカードがある$/))) {
return { type: "waitingHasBoth", ref: m[1] ?? "" };
}
if ((m = phrase.match(/^これによりデッキの下に置いたカードの中に(.+?)が(\d+)枚以上ある$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return { type: "movedBottomAny", filter };
}
if ((m = phrase.match(/^自分のライブカード置き場にあるカードが『([^』]+)』のみで、かつそれらの必要ハートに含まれる((?:\[heart0[0-6]?\]|\[heart0\])(?:と(?:\[heart0[0-6]?\]|\[heart0\]))+)の合計が(\d+)以上$/))) {
return {
type: "liveZoneOnlyRefRequiredColorsTotal",
ref: m[1] ?? "",
colors: [...(m[2] ?? "").matchAll(/\[heart0[0-6]?\]|\[heart0\]/g)].map((tok) => HEART_TOKEN_INDEX[tok[0]] ?? 0),
min: Number(m[3]),
};
}
if ((m = phrase.match(/^これにより『([^』]+)』のカードを手札に加えた$/))) {
return { type: "recoveredMatches", filter: { ref: m[1] } };
}
if ((m = phrase.match(/^これにより控え室に置いたカードが(.+)$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return { type: "discardedMatches", filter };
}
if ((m = phrase.match(/^自分のステージにいるメンバーが、『([^』]+)』のみ$/))) {
return { type: "stageOnlyRefs", refs: [m[1] ?? ""] };
}
if (/^エールにより公開された自分のカードの中にブレードハートを持つカードがない$/.test(phrase)) {
return { type: "cheerNoBladeHeart" };
}
if ((m = phrase.match(/^エールにより公開された自分のカードの中に(メンバー|ライブ)カードがない$/))) {
return { type: "cheerNoKind", kind: m[1] as "メンバー" | "ライブ" };
}
if ((m = phrase.match(/^エールにより公開された自分のカードの中に(メンバー|ライブ)カードが(\d+)枚以上ある$/))) {
return { type: "cheerRefCount", side: "self", kind: m[1] as "メンバー" | "ライブ", min: Number(m[2]) };
}
if ((m = phrase.match(/^そのメンバーがこのターン中に移動している$/))) {
return { type: "resolvedMemberMoved" };
}
if ((m = phrase.match(/^自分のステージにいるメンバーがちょうど(\d+)人(?:である)?$/))) {
return { type: "stageCount", side: "self", exact: Number(m[1]) };
}
if ((m = phrase.match(/^このメンバーが『([^』]+)』のメンバーとバトンタッチしていた$/))) {
return { type: "batonFrom", ref: m[1] };
}
if ((m = phrase.match(/^そのメンバーのコストが(\d+)以上$/))) {
return { type: "lastGainCostMin", min: Number(m[1]) };
}
if (/^自分のステージにいるメンバーが持つハートが合計(\d+)つ以上ある$/.test(phrase)) {
const mm = phrase.match(/(\d+)つ以上/);
return { type: "stageHeartTotal", color: -1, min: Number(mm?.[1] ?? 0) };
}
if (/^手札以外から登場した$/.test(phrase)) {
return { type: "enteredFromNotHand" };
}
if ((m = phrase.match(/^このターン、自分のステージに『([^』]+)』のメンバーが登場している$/))) {
return { type: "enteredRefThisTurn", ref: m[1] ?? "" };
}
if ((m = phrase.match(/^それらがすべて(メンバー|ライブ)カード$/))) {
return { type: "milledAllKind", kind: m[1] as "メンバー" | "ライブ" };
}
if (/^ライブの合計スコアが相手より高(?:い|く)$/.test(phrase)) {
return { type: "scoreCompare", relation: "higher" };
}
if (/^自分のステージにいるメンバーのコストの合計が相手より低い$/.test(phrase)) {
return { type: "stageCostCompareLess" };
}
if (/^自分のステージにいる『[^』]+』のメンバーのコストの合計が、相手のステージにいるメンバーのコストの合計より高い$/.test(phrase)) {
return { type: "stageCostCompareHigher" };
}
if ((m = phrase.match(/^自分のステージにいる『([^』]+)』のメンバーのコストが合計(\d+)以上$/))) {
return { type: "stageRefCostTotal", ref: m[1] ?? "", min: Number(m[2]) };
}
if ((m = phrase.match(/^自分のステージのエリアすべてに『([^』]+)』のメンバーがいて、かつそれらのコストの合計が(\d+)以上$/))) {
return { type: "allAreasRefCostTotal", ref: m[1] ?? "", min: Number(m[2]) };
}
if ((m = phrase.match(/^自分のステージに『([^』]+)』のメンバーと『([^』]+)』のメンバーがいて、かつそれらのメンバーのコストが合計(\d+)以上$/))) {
return { type: "stageRefsCostTotal", refs: [m[1] ?? "", m[2] ?? ""], min: Number(m[3]) };
}
if ((m = phrase.match(/^自分のステージにこのメンバー以外のコスト(\d+)のメンバーがいる$/))) {
return { type: "stageOtherCostExact", cost: Number(m[1]) };
}
if ((m = phrase.match(/^自分のセンターエリアにいる『([^』]+)』のメンバーのコストが、相手のセンターエリアにいるメンバーより高い$/))) {
return { type: "centerCostHigherOpp", ref: m[1] ?? "" };
}
if ((m = phrase.match(/^自分のステージに名前とコストが両方ともそれぞれ異なるメンバーが(\d+)人以上いる$/))) {
return { type: "stageDistinctNamesCosts", min: Number(m[1]) };
}
if ((m = phrase.match(/^自分のステージに「([^」]+)」が登場しており、かつ「([^」]+)」よりコストの大きい「([^」]+)」が登場している$/))) {
return { type: "stageNamedCostHigher", lowerName: m[1] ?? "", higherName: m[3] ?? "" };
}
if (/^自分のステージの右サイドエリアと左サイドエリアにいるメンバーのコストが同じ$/.test(phrase)) {
return { type: "sideSameCost" };
}
if (/^相手のステージにいるすべてのメンバーのそれぞれのコストよりコストが高いメンバーが自分のステージにいる$/.test(phrase)) {
return { type: "ownHigherThanAllOpp" };
}
if ((m = phrase.match(/^エールにより公開された自分のカードの中に((?:「[^」]+」と)+「[^」]+」)のメンバーカードがあり$/))) {
const names = [...(m[1] ?? "").matchAll(/「([^」]+)」/g)].map((r) => r[1] ?? "");
return { type: "cheerNamesAll", names };
}
if ((m = phrase.match(/^エールにより公開された自分の(メンバー|ライブ)?カードがすべて『([^』]+)』$/))) {
return {
type: "cheerAllRef",
ref: m[2] ?? "",
kind: m[1] as "メンバー" | "ライブ" | undefined,
};
}
if ((m = phrase.match(/^公開したカードのコストの合計が、([0-9、]+)のいずれか$/))) {
return { type: "revealedCostTotalIn", values: (m[1] ?? "").split("、").map(Number) };
}
if ((m = phrase.match(/^そのメンバー2人のコストの合計が(\d+)$/))) {
return { type: "batonCostTotalExact", total: Number(m[1]) };
}
if ((m = phrase.match(/^このメンバーがコスト(\d+)以上のブレードハートを持たない『([^』]+)』のメンバーとバトンタッチしていた$/))) {
return { type: "batonFrom", costMin: Number(m[1]), ref: m[2], bladeHeart: "none" };
}
if ((m = phrase.match(/^このメンバーがコスト(\d+)以上の『([^』]+)』のメンバーとバトンタッチしていた$/))) {
return { type: "batonFrom", costMin: Number(m[1]), ref: m[2] };
}
if ((m = phrase.match(/^コスト(\d+)以上のブレードハートを持たない『([^』]+)』のメンバー$/))) {
return { type: "batonFrom", costMin: Number(m[1]), ref: m[2], bladeHeart: "none" };
}
if (/^このメンバーよりコストが低いメンバーからバトンタッチして登場(?:した|している)$/.test(phrase)) {
return { type: "batonFrom", costLessThanSelf: true };
}
if ((m = phrase.match(/^『([^』]+)』のメンバー2人からバトンタッチして登場(?:した|している)$/))) {
return { type: "batonFromCount", ref: m[1], count: 2 };
}
// --- P-002 generic: エール公開カードの中に<filter>がN枚以上ある／がある ---
// Card count, not icon count: a card with two [黄ブレードハート] is 1枚.
if ((m = phrase.match(/^(?:このターン、)?エールにより公開された(自分|相手)のカードの中に、?(.+?)が(\d+)枚以上ある$/))) {
const filter = parseFilterPhrase(m[2] ?? "");
if (filter) {
return { type: "cheerCards", side: m[1] === "自分" ? "self" : "opp", filter, min: Number(m[3]) };
}
}
if ((m = phrase.match(/^(?:このターン、)?エールにより公開された(自分|相手)のカードの中に、?(.+?)が(\d+)枚$/))) {
const filter = parseFilterPhrase(m[2] ?? "");
if (filter) {
return { type: "cheerCards", side: m[1] === "自分" ? "self" : "opp", filter, exact: Number(m[3]) };
}
}
if ((m = phrase.match(/^(?:このターン、)?エールにより公開された(自分|相手)のカードの中に、?(.+?)がある$/))) {
const filter = parseFilterPhrase(m[2] ?? "");
if (filter) {
return { type: "cheerCards", side: m[1] === "自分" ? "self" : "opp", filter, min: 1 };
}
}
if ((m = phrase.match(/^(?:このターン、)?エールにより公開された(自分|相手)のカードの中に、?(.+?)がない$/))) {
const filter = parseFilterPhrase(m[2] ?? "");
if (filter) {
return { type: "cheerCards", side: m[1] === "自分" ? "self" : "opp", filter, exact: 0 };
}
}

// --- existing-part connections: condition wording variants -----------------
if ((m = phrase.match(/^自分の控え室にカードが(\d+)枚以上ある$/))) {
return { type: "waitingCount", min: Number(m[1]) };
}
if (/^自分のエネルギーがすべてアクティブ状態$/.test(phrase)) {
return { type: "energyAllActive" };
}
if (/^アクティブ状態の自分のエネルギーがある$/.test(phrase)) {
return { type: "activeEnergyExists" };
}
if (/^自分のステージのエリアすべてにメンバーが登場している$/.test(phrase)) {
return { type: "stageCount", side: "self", exact: 3 };
}
if (/^自分のステージに、?このメンバーよりコストの(?:大きい|高い)メンバーがいる$/.test(phrase)) {
return { type: "stageHigherCostThanSelf" };
}
if ((m = phrase.match(/^自分のライブカード置き場に「([^」]+)」以外の『([^』]+)』のライブカードがある$/))) {
return { type: "liveZoneRef", ref: m[2] ?? "", excludeName: m[1] };
}
if ((m = phrase.match(/^自分の成功ライブカード置き場に\[(スコア|ドロー|ALLブレード)\]を持つ『([^』]+)』のカードがある$/))) {
return { type: "successIconRef", ref: m[2] ?? "", icon: m[1] === "スコア" ? "score" : m[1] === "ドロー" ? "draw" : "allBlade", min: 1 };
}
if ((m = phrase.match(/^自分のステージに(\d+)人の『([^』]+)』のメンバーのみがいる$/))) {
return { type: "all", conditions: [
{ type: "stageCount", side: "self", exact: Number(m[1]) },
{ type: "stageOnlyRefs", refs: [m[2] ?? ""] },
] };
}
if ((m = phrase.match(/^自分のステージの右サイドエリアに「([^」]+)」が、左サイドエリアに「([^」]+)」が、センターエリアに「([^」]+)」がそれぞれ登場している$/))) {
return { type: "stageAreaNames", areas: [
{ area: 2, name: m[1] ?? "" },
{ area: 0, name: m[2] ?? "" },
{ area: 1, name: m[3] ?? "" },
] };
}
if ((m = phrase.match(/^自分のステージの(左サイド|センター|右サイド)エリアにいる『([^』]+)』のメンバーが(\[heart0[0-6]?\]|\[heart0\])を(\d+)つ以上持つ$/))) {
return {
type: "stageAreaMemberHeart",
area: m[1] === "左サイド" ? 0 : m[1] === "センター" ? 1 : 2,
ref: m[2],
color: HEART_TOKEN_INDEX[m[3] ?? ""] ?? 0,
min: Number(m[4]),
};
}
if (/^自分のステージにエネルギーカードが下にあるメンバーがいる$/.test(phrase)) {
return { type: "stageUnderEnergyExists" };
}
if ((m = phrase.match(/^相手の手札の枚数が(\d+)枚以上ある$/))) {
return { type: "handCount", side: "opp", min: Number(m[1]) };
}
if ((m = phrase.match(/^このメンバーの下に置かれているカードが(\d+)枚以下$/))) {
// 下に置かれているカード counts member/live cards under the member;
// energy under it is エネルギーカード wording, a separate pile.
return { type: "underMemberCount", min: 0, max: Number(m[1]) };
}
// --- Aか、Bか、C場合: alternatives, only when no whole-phrase shape matched ---
if (phrase.includes("か、")) {
const parts = phrase
.split(/か、(?:または)?/)
.map((p) => p.replace(/場合$/, "").replace(/のいずれか$/, ""));
if (parts.length >= 2) {
const conditions = parts.map((p) => parseConditionPhrase(p));
if (conditions.every((c) => c !== null)) {
return { type: "any", conditions: conditions as AbilityCondition[] };
}
}
}
return null;
}

/**
* Split an effect body into sentences. A 。 inside 「…」 (a granted ability
* such as 「【常時】ライブの合計スコアを+1する。」) does not end the sentence,
* so the grant stays one command instead of fragmenting into manual pieces.
*/
function splitSentences(text: string): string[] {
const sentences: string[] = [];
let current = "";
let quoteDepth = 0;
for (const ch of text) {
if (ch === "「") quoteDepth += 1;
if (ch === "」") quoteDepth = Math.max(0, quoteDepth - 1);
if (ch === "。" && quoteDepth === 0) {
const s = current.trim().replace(/^、/, "");
if (s) sentences.push(s);
current = "";
} else {
current += ch;
}
}
const tail = current.trim().replace(/^、/, "");
if (tail) sentences.push(tail);
return sentences;
}

interface ParseContext {
sourceKind: string;
areaMemberArea?: number;
}

function gainSteps(
tokensText: string,
target: GainTarget,
ref?: string,
name?: string,
countFormula?: CountFormula,
opts?: {
names?: string[];
filter?: CardFilter;
selectNew?: boolean;
excludePreviousGain?: boolean;
differentNameFromPreviousGain?: boolean;
area?: number;
},
): EffectStep[] {
const hearts = heartTokens(tokensText);
const blades = bladeTokenCount(tokensText);
const steps: EffectStep[] = [];
if (hearts.some((n) => n > 0)) {
steps.push({
type: "gainHeart",
hearts,
target,
ref,
name,
names: opts?.names,
filter: opts?.filter,
countFormula,
selectNew: opts?.selectNew,
excludePreviousGain: opts?.excludePreviousGain,
differentNameFromPreviousGain: opts?.differentNameFromPreviousGain,
area: opts?.area,
});
}
if (blades > 0) {
steps.push({
type: "gainBlade",
count: blades,
target,
ref,
name,
names: opts?.names,
filter: opts?.filter,
countFormula,
selectNew: opts?.selectNew,
excludePreviousGain: opts?.excludePreviousGain,
differentNameFromPreviousGain: opts?.differentNameFromPreviousGain,
area: opts?.area,
});
}
return steps;
}

function defaultGainTarget(ctx: ParseContext): GainTarget {
return ctx.sourceKind === "ライブ"? "player": "self";
}

/**
 * Parse an ability-grant sentence (「【常時】…。」を得る etc.) into the
 * tracked grant steps the engine can apply until live end. Returns null
 * for grant shapes we cannot track, so they stay manual assist.
 */
function parseGrantSentence(s: string, ctx: ParseContext): EffectStep[] | null {
const grantScoreConst = s.match(/^「【常時】ライブの合計スコアを\+(\d+)する。」を得る$/);
if (grantScoreConst) {
return [{ type: "grantScore", amount: Number(grantScoreConst[1]), target: "self" }];
}
let m: RegExpMatchArray | null;
// ライブ終了時まで、[heart05]と、「【自動】…余剰ハートをすべて失う。」を得る
if ((m = s.match(/^ライブ終了時まで、((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)と、「【自動】相手のパフォーマンスフェイズ終了時、相手は余剰ハートをすべて失う。」を得る$/))) {
return [
...gainSteps(m[1] ?? "", defaultGainTarget(ctx)),
{ type: "grantSurplusLoss" },
];
}
// ライブ終了時まで、「【常時】ライブの合計スコアを+Nする。」を得る
if ((m = s.match(/^ライブ終了時まで、「【常時】ライブの合計スコアを\+(\d+)する。」を得る$/))) {
return [{ type: "grantScore", amount: Number(m[1]), target: "self" }];
}
if ((m = s.match(/^ライブ終了時まで、このメンバーは「【常時】ライブの合計スコアを\+(\d+)する。」を得る$/))) {
return [{ type: "grantScore", amount: Number(m[1]), target: "self" }];
}
// ライブ終了時まで、これによってウェイト状態になったメンバーは、「…」を得る
if ((m = s.match(/^ライブ終了時まで、これによってウェイト状態になったメンバーは、「【常時】ライブの合計スコアを\+(\d+)する。」を得る$/))) {
return [{ type: "grantScore", amount: Number(m[1]), target: "waitedMember" }];
}
// ライブ終了時まで、自分のステージにいる『REF』のメンバーN人までは「…」を得る
if ((m = s.match(/^ライブ終了時まで、自分のステージにいる『([^』]+)』のメンバー(\d+)人までは「【常時】ライブの合計スコアを\+(\d+)する。」を得る$/))) {
return [{
type: "grantScore",
amount: Number(m[3]),
target: "ownMembersUpTo",
count: Number(m[2]),
ref: m[1],
}];
}
// 自分と相手のステージの中で、ほかのすべてのメンバーより多くのハートを持つ
// メンバーは、ライブ終了時まで、「…」を得る (Eutopia)
if ((m = s.match(/^自分と相手のステージの中で、ほかのすべてのメンバーより多くのハートを持つメンバーは、ライブ終了時まで、「【常時】ライブの合計スコアを\+(\d+)する。」を得る$/))) {
return [{ type: "grantScore", amount: Number(m[1]), target: "mostHeartsMember" }];
}
// このカードは「【ライブ成功時】…。」を得る
if ((m = s.match(/^このカードは「【ライブ成功時】(.+)。」を得る$/))) {
const inner = parseEffectText(m[1] ?? "", ctx);
if (inner.manualReasons.length === 0) {
return [{ type: "grantLiveSuccess", steps: inner.steps, label: abilityTextLabel(m[1] ?? "") }];
}
return null;
}
// ライブ終了時まで、「【常時】自分のステージにいる『REF』のメンバーは、[tokens]を得る。」を得る
if ((m = s.match(/^ライブ終了時まで、「【常時】自分のステージにいる『([^』]+)』のメンバーは、((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る。」を得る$/))) {
return [{
type: "grantConstantGainAllRef",
ref: m[1] ?? "",
hearts: heartTokens(m[2] ?? ""),
blade: bladeTokenCount(m[2] ?? ""),
}];
}
return null;
}

/**
 * P-007: parse the counted-member phrase of a proportional sentence
 * (「自分のステージにいる…メンバー1人につき」 without the 1人につき).
 * Returns null for phrases outside the common stage-member shapes, so
 * other proportional groups (cards under a member, previous-action
 * counts, cheer cards) stay with their own handling / manual assist.
 */
function parseStageMemberCountPhrase(raw: string): StageMemberCountSpec | null {
let phrase = raw.trim();
let side: StageMemberCountSpec["side"] = "self";
if (phrase.startsWith("自分と相手のステージにいる")) {
side = "both";
phrase = phrase.slice("自分と相手のステージにいる".length);
} else if (phrase.startsWith("自分のステージにいる")) {
phrase = phrase.slice("自分のステージにいる".length);
} else if (phrase.startsWith("相手のステージにいる")) {
side = "opp";
phrase = phrase.slice("相手のステージにいる".length);
} else {
return null;
}
let m: RegExpMatchArray | null;
if (phrase === "メンバー") return { side };
if ((m = phrase.match(/^エネルギーカードが下にある『([^』]+)』のメンバー$/))) {
return { side, ref: m[1], underEnergy: true };
}
if (phrase === "エネルギーカードが下にあるメンバー") return { side, underEnergy: true };
if ((m = phrase.match(/^『([^』]+)』のメンバー$/))) return { side, ref: m[1] };
if ((m = phrase.match(/^ほかの『([^』]+)』のメンバー$/))) {
return { side, ref: m[1], excludeSelf: true };
}
if (phrase === "ほかのメンバー") return { side, excludeSelf: true };
if ((m = phrase.match(/^このメンバー以外の『([^』]+)』のメンバー$/))) {
return { side, ref: m[1], excludeSelf: true };
}
if (phrase === "このメンバー以外のメンバー") return { side, excludeSelf: true };
if ((m = phrase.match(/^名前の異なる『([^』]+)』のメンバー$/))) {
return { side, ref: m[1], distinctNames: true };
}
if (phrase === "名前の異なるメンバー") return { side, distinctNames: true };
if ((m = phrase.match(/^(ウェイト|アクティブ)状態のメンバー$/))) {
return m[1] === "ウェイト" ? { side, waitedOnly: true } : { side, activeOnly: true };
}
if ((m = phrase.match(/^(ウェイト|アクティブ)状態の『([^』]+)』のメンバー$/))) {
return m[1] === "ウェイト"
? { side, ref: m[2], waitedOnly: true }
: { side, ref: m[2], activeOnly: true };
}
if ((m = phrase.match(/^このメンバーと名前の異なる『([^』]+)』のメンバー$/))) {
return { side, ref: m[1], differentNameFrom: "self" };
}
if (phrase === "このメンバーと名前の異なるメンバー") {
return { side, differentNameFrom: "self" };
}
if ((m = phrase.match(/^そのメンバーと名前の異なる『([^』]+)』のメンバー$/))) {
return { side, ref: m[1], differentNameFrom: "selected" };
}
if (phrase === "そのメンバーと名前の異なるメンバー") {
return { side, differentNameFrom: "selected" };
}
if ((m = phrase.match(/^ハートを(\d+)つ以上持つ『([^』]+)』のメンバー$/))) {
return { side, ref: m[2], heartTotalMin: Number(m[1]) };
}
if ((m = phrase.match(/^ハートを(\d+)つ以上持つメンバー$/))) {
return { side, heartTotalMin: Number(m[1]) };
}
if ((m = phrase.match(/^((?:\[heart0[0-6]?\]|\[heart0\])(?:と(?:\[heart0[0-6]?\]|\[heart0\]))*)以外の色のハートを持つメンバー$/))) {
const colors = [...(m[1] ?? "").matchAll(/\[heart0[0-6]?\]|\[heart0\]/g)].map(
(token) => HEART_TOKEN_INDEX[token[0]] ?? 0,
);
return { side, heartOtherThan: colors };
}
// Turn-history stage members (205/209): the same member counts once.
if ((m = phrase.match(/^、このターン中に自分の『([^』]+)』のカードの効果によってウェイト状態からアクティブにしていたメンバー$/))) {
return { side, history: "activatedByRef", historyRef: m[1] };
}
if ((m = phrase.match(/^、このターン中に登場、またはエリアを移動した『([^』]+)』のメンバー$/))) {
return { side, ref: m[1], history: "enteredOrMoved" };
}
return null;
}

function stageCountFormula(
spec: StageMemberCountSpec,
multiplier = 1,
): CountFormula {
return multiplier === 1
? { kind: "perStageMembers", spec }
: { kind: "perStageMembers", spec, multiplier };
}

/**
 * P-007 proportional sentences: a stage-member count (fixed at
 * resolution) scaling a draw / energy activation / score / required
 * hearts / gain, plus the follow-up sentences that read what the
 * preceding proportional action actually did (202/208).
 */
function parseProportionalSentence(s: string, ctx: ParseContext): EffectStep[] | null {
let m: RegExpMatchArray | null;
// 202: reveal one card per member on both stages.
if ((m = s.match(/^自分のデッキの上から、(.+?)1人につき、(\d+)枚公開する$/))) {
const spec = parseStageMemberCountPhrase(m[1] ?? "");
if (spec) {
return [{ type: "revealDeckCards", count: stageCountFormula(spec, Number(m[2])) }];
}
return null;
}
// 202: score per live card among the revealed cards.
if ((m = s.match(/^それらの中にあるライブカード(\d+)枚につき、このカードのスコアを\+(\d+)する$/))) {
return [{
type: "score",
amount: Number(m[2]),
target: "card",
countFormula: { kind: "perRevealedKind", cardKind: "ライブ", divisor: Number(m[1]) },
}];
}
if (s === "これにより公開したカードを控え室に置く") {
return [{ type: "discardRevealedDeckCards" }];
}
// 208: discard as many as were actually drawn (refresh included).
if (s === "これにより引いた枚数と同じ枚数を手札から控え室に置く") {
return [{ type: "discard", count: 0, countFormula: { kind: "drawnCount" } }];
}
// 214: the selected member gains per different-name opponent member.
if ((m = s.match(/^ライブ終了時まで、そのメンバーは、(.+?)1人につき、((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
const spec = parseStageMemberCountPhrase(m[1] ?? "");
if (spec) {
return gainSteps(m[2] ?? "", "lastSelected", undefined, undefined, stageCountFormula(spec));
}
return null;
}
if ((m = s.match(/^(?:ライブ終了時まで、)?(.+?)1人につき、(.+)$/))) {
const spec = parseStageMemberCountPhrase(m[1] ?? "");
if (!spec) return null;
const action = m[2] ?? "";
let a: RegExpMatchArray | null;
if ((a = action.match(/^カードを(\d+)枚引く$/))) {
return [{ type: "draw", count: stageCountFormula(spec, Number(a[1])) }];
}
if ((a = action.match(/^エネルギーを(\d+)枚アクティブにする$/))) {
return [{ type: "energyActivate", count: stageCountFormula(spec, Number(a[1])) }];
}
if ((a = action.match(/^(このカードのスコア|ライブの合計スコア)を\+(\d+)する$/))) {
return [{
type: "score",
amount: Number(a[2]),
target: a[1] === "このカードのスコア" ? "card" : "total",
countFormula: stageCountFormula(spec),
}];
}
if ((a = action.match(/^(このカードのスコア|ライブの合計スコア)を-(\d+)する$/))) {
return [{
type: "score",
amount: -Number(a[2]),
target: a[1] === "このカードのスコア" ? "card" : "total",
countFormula: stageCountFormula(spec),
}];
}
// 212: reduce some required hearts and increase others, per member.
if ((a = action.match(/^(?:このカードの必要ハート|このカードを成功させるための必要ハート)を((?:\[heart0[0-6]?\]|\[heart0\])+)減らし、((?:\[heart0[0-6]?\]|\[heart0\])+)増やす$/))) {
const hearts = heartTokens(a[2] ?? "").slice(0, 7);
heartTokens(a[1] ?? "").slice(0, 7).forEach((n, i) => {
hearts[i] = (hearts[i] ?? 0) - n;
});
return [{
type: "requiredHeartDelta",
hearts,
side: "self",
countFormula: stageCountFormula(spec),
}];
}
if ((a = action.match(/^(?:このカードの必要ハート|このカードを成功させるための必要ハート)を((?:\[heart0[0-6]?\]|\[heart0\])+)減らす$/))) {
return [{
type: "requiredHeartDelta",
hearts: heartTokens(a[1] ?? "").slice(0, 7).map((n) => -n),
side: "self",
countFormula: stageCountFormula(spec),
}];
}
if ((a = action.match(/^(?:このカードの必要ハート|このカードを成功させるための必要ハート)を((?:\[heart0[0-6]?\]|\[heart0\])+)増やす$/))) {
return [{
type: "requiredHeartDelta",
hearts: heartTokens(a[1] ?? "").slice(0, 7),
side: "self",
countFormula: stageCountFormula(spec),
}];
}
if ((a = action.match(/^((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(a[1] ?? "", defaultGainTarget(ctx), undefined, undefined, stageCountFormula(spec));
}
return null;
}
return null;
}

/**
 * P-009 common part: 控え室→デッキ上／下（順序・上限・フィルタ）.
 * One recover step carries the whole placement: whose waiting room and
 * deck, the filter (printed cost for コストN以下, blade-heart presence
 * including score/draw/ALL/colorless icons), the exact or up-to count,
 * the indicated order, an optional deck position counted from the top,
 * and multi-category selections where one card fills only one category.
 * 「N枚まで」 allows zero; an exact count that cannot be placed cannot
 * be performed at all (the engine refuses a partial placement). An
 * optional placement （置いてもよい) wraps the step so a following
 * 「そうした場合」 reads whether cards were actually placed.
 */
function parseWaitingToDeckSentence(raw: string): EffectStep[] | null {
const s = raw.trim().replace(/^(その後|さらに|そして)、?/, "");
const optionalSuffix = s.endsWith("置いてもよい");
const body = optionalSuffix ? s.replace(/置いてもよい$/, "置く") : s;
let m: RegExpMatchArray | null;
const wrap = (step: EffectStep, optional: boolean): EffectStep[] =>
optional
? [{ type: "optional", label: abilityTextLabel(s), steps: [step] }]
: [step];
// 160: several categories in one selection, each up to its own count.
if ((m = body.match(/^(?:自分の)?控え室(?:にある|から)、?(.+?)を選び、それらを好きな順番でデッキの(?:一番)?(上|下)に置く$/))) {
const groups: Array<{ filter: CardFilter; count: number; upTo?: boolean }> = [];
for (const part of (m[1] ?? "").split("と、")) {
const groupMatch = part.trim().match(/^(.+?)(\d+)枚(まで)?$/);
const filter = groupMatch ? parseFilterPhrase(groupMatch[1] ?? "") : null;
if (!groupMatch || !filter) return null;
groups.push({
filter,
count: Number(groupMatch[2]),
upTo: Boolean(groupMatch[3]),
});
}
if (groups.length < 2) return null;
return wrap(
{
type: "recover",
filterGroups: groups,
count: groups.reduce((sum, group) => sum + group.count, 0),
upTo: groups.every((group) => group.upTo),
from: "waiting",
to: m[2] === "上" ? "deckTop" : "deckBottom",
ordered: true,
},
optionalSuffix,
);
}
// 161: 相手の控え室→相手のデッキ (the ability user chooses and orders).
if ((m = body.match(/^相手の控え室(?:にある|から)(.+?)を(\d+)枚(まで)?(?:選び、)?相手のデッキの(?:一番)?(上|下)に(好きな順番で)?置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (!filter) return null;
return wrap(
{
type: "recover",
filter,
count: Number(m[2]),
upTo: Boolean(m[3]),
from: "waiting",
to: m[4] === "上" ? "deckTop" : "deckBottom",
ordered: Boolean(m[5]),
side: "opp",
},
optionalSuffix,
);
}
// 162: デッキの一番上からN枚目に置く.
if ((m = body.match(/^(?:自分の)?控え室(?:にある|から)(.+?)(?:を(\d+)枚|(\d+)枚を)(まで)?(?:自分の)?デッキの一番上から(\d+)枚目に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (!filter) return null;
return wrap(
{
type: "recover",
filter,
count: Number(m[2] ?? m[3]),
upTo: Boolean(m[4]),
from: "waiting",
to: "deckTop",
deckPosition: Number(m[5]),
},
optionalSuffix,
);
}
// 選び、自分のデッキの上／下に好きな順番で置く.
if ((m = body.match(/^(?:自分の)?控え室(?:にある|から)(.+?)を(\d+)枚(まで)?選び、(?:自分の)?デッキの(?:一番)?(上|下)に好きな順番で置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (!filter) return null;
return wrap(
{
type: "recover",
filter,
count: Number(m[2]),
upTo: Boolean(m[3]),
from: "waiting",
to: m[4] === "上" ? "deckTop" : "deckBottom",
ordered: true,
},
optionalSuffix,
);
}
// General: 控え室にある／から<filter>をN枚（まで）／<filter>N枚を、
// 好きな順番でデッキの（一番）上／下に（好きな順番で）置く（てもよい）.
if ((m = body.match(/^(?:自分の)?控え室(?:にある|から)、?(.+?)(?:を(\d+)枚|(\d+)枚を)(まで)?(好きな順番で)?デッキの(?:一番)?(上|下)に(好きな順番で)?置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (!filter) return null;
return wrap(
{
type: "recover",
filter,
count: Number(m[2] ?? m[3]),
upTo: Boolean(m[4]),
from: "waiting",
to: m[6] === "上" ? "deckTop" : "deckBottom",
ordered: true,
},
optionalSuffix,
);
}
return null;
}

/** Parse one effect sentence. Returns null when the shape is unknown. */
function parseSentence(raw: string, ctx: ParseContext): EffectStep[] | null {
let s = raw.trim().replace(/^(その後|さらに|そして)、?/, "").replace(/^代わりに、?/, "")
// P-006: エールによって公開された = エールにより公開された (resolution area).
.replace(/エールによって公開された/g, "エールにより公開された");
if (!s) return [];
// Sentences that only restate an engine rule / clamp.
if (/ライブの合計スコアは0未満にはならない$/.test(s)) return [];
if (/この能力ではスコアは\+\d+までしか増えない$/.test(s)) return [];
if (/この能力では\[heart0[0-6]?\]\は\d+つまでしか得られない$/.test(s)) return [];
if (/この能力では\d+枚までしか追加でエールできない$/.test(s)) return [];
// P-010 (260): 「Aし、さらに、B場合、C」 — an unconditional first action
// followed by a conditional second action in one sentence. The first
// clause is in continuative form (手札に加え), so try it as-is and with
// the dictionary ending restored. Both halves must parse without a
// manual step; otherwise the whole sentence stays manual as before.
const seqMatch = s.match(/^(.+?)、さらに、(.+?場合、.+)$/);
if (seqMatch && !(seqMatch[1] ?? "").includes("場合")) {
const leftText = seqMatch[1] ?? "";
const left =
parseSentence(leftText, ctx) ??
(/え$/.test(leftText) ? parseSentence(`${leftText}る`, ctx) : null);
const right = parseSentence(seqMatch[2] ?? "", ctx);
const clean = (steps: EffectStep[] | null): steps is EffectStep[] =>
steps !== null &&
steps.length > 0 &&
!steps.some((step) => step.type === "manual");
if (clean(left) && clean(right)) return [...left, ...right];
}
if (s.includes("「【")) {
const grant = parseGrantSentence(s, ctx);
if (grant) return grant;
// Conditional grant (〜場合、さらにライブ終了時まで、「【…」を得る):
// fall through to the condition-prefix handling below when the condition
// phrase before the grant quote parses.
const grantCond = s.match(/^(.+?)(?:場合|とき)、(.+)$/);
const grantCondOk =
grantCond !== null &&
!(grantCond[1] ?? "").includes("「") &&
parseConditionPhrase(grantCond[1] ?? "") !== null;
if (!grantCondOk) {
// Granting an ability we cannot track: hand it to manual assist whole.
return [{ type: "manual", reason: `能力付与「${abilityTextLabel(s)}」は手動補助で処理してください` }];
}
}

let m: RegExpMatchArray | null;

// --- P-018: 他カード能力の借用・発動（吟子） ---------------------------------
// The sentence contains の場合 but is one indivisible instruction (the
// condition gates which discarded card may be borrowed from), so it is
// matched here, before the condition-prefix split below. The following
// sentence (その【登場】能力をコストを支払わずに発動させる) is the
// activation half of the same instruction and adds no step of its own.
if ((m = s.match(/^これにより控え室に置いたカードがコスト(\d+)以下の『([^』]+)』のメンバーカードの場合、ライブ終了時まで、このメンバーは、そのカードが持つ\u3010登場\u3011能力1つを得る$/))) {
return [{
type: "borrowDiscardedEnter",
filter: { kind: "メンバー", ref: m[2], costMax: Number(m[1]) },
freeCost: true,
gain: true,
}];
}
if (s === "その【登場】能力をコストを支払わずに発動させる") return [];

// --- P-017: 処理の書き換え（無効化・制限・エール方法変更） -------------------
// These sentences rewrite how later processing runs. The Mebius Loop
// sentence contains とき／場合 but is one indivisible instruction, so
// it is matched here, before the condition-prefix split below.
if (s === "このターン、ライブに勝利するプレイヤーを決定するとき、自分と相手のライブの合計スコアが同じ場合、ライブ終了時まで、自分と相手は成功ライブカード置き場にカードを置くことができない") {
return [{ type: "armSuccessTieBlock" }];
}
if (s === "このターン、自分と相手のステージにいるメンバーは、効果によってはアクティブにならない") {
return [{ type: "noEffectActivateThisTurn" }];
}
if (s === "ライブ終了時まで、自分のエールは、デッキの上から行う代わりにデッキの下から行う") {
return [{ type: "cheerFromBottomUntilLiveEnd" }];
}
if ((m = s.match(/^このカードの【(ライブ開始時|ライブ成功時)】能力を無効にする$/))) {
return [{
type: "negateSelfAbilities",
trigger: m[1] === "ライブ開始時" ? "liveStart" : "liveSuccess",
}];
}
if ((m = s.match(/^(相手|自分)のステージにいる(.+?)(\d+)人のすべての【(ライブ開始時|ライブ成功時)】能力を、ライブ終了時まで、無効にする$/))) {
if (Number(m[3]) === 1) {
const filter = parseMemberFilter(m[2] ?? "");
if (filter) {
return [{
type: "negateMemberAbilities",
side: m[1] === "相手" ? "opp" : "self",
trigger: m[4] === "ライブ開始時" ? "liveStart" : "liveSuccess",
filter,
}];
}
}
return null;
}

// --- alternative conditions: A場合か、またはB場合、〜 (092) -------------
// Either alternative satisfying the condition runs the effect; this must
// be split before the plain condition prefix, which would nest B inside A
// and turn the OR into an AND. For 092 the cheer side reads the cards
// revealed by cheer and still left in the resolution area (P-002 set),
// and the score sentence overwrites this card's score.
const orCondMatch = s.match(/^(.+?)場合か、または(.+?)場合、(.+)$/);
if (orCondMatch) {
const left = parseConditionPhrase(orCondMatch[1] ?? "");
const right = parseConditionPhrase(orCondMatch[2] ?? "");
if (left && right) {
const inner = parseSentence(orCondMatch[3] ?? "", ctx);
if (inner) {
return [{
type: "conditional",
condition: { type: "any", conditions: [left, right] },
conditionText: `${orCondMatch[1]}場合か、または${orCondMatch[2]}場合`,
steps: inner,
}];
}
return null;
}
}

// --- alternative conditions: Aか、B場合、〜 (113) --------------------------
// Either alternative satisfying the condition runs the effect. Only split
// when every alternative parses as a condition on its own; shapes like
// 「すべて『A』か、すべて『B』のいずれかの場合」 keep their own handling.
const orAltMatch = s.match(/^(.+?)場合、(.+)$/);
if (orAltMatch && (orAltMatch[1] ?? "").includes("か、")) {
const alternatives = (orAltMatch[1] ?? "").split("か、");
const conditions = alternatives.map((alt) => parseConditionPhrase(alt));
if (conditions.every((c) => c !== null)) {
const inner = parseSentence(orAltMatch[2] ?? "", ctx);
if (inner) {
return [{
type: "conditional",
condition: { type: "any", conditions: conditions as AbilityCondition[] },
conditionText: `${orAltMatch[1]}場合`,
steps: inner,
}];
}
return null;
}
}

// --- condition prefix: 〜場合、〜 / 〜とき、〜 / 〜かぎり、〜 (124) ------
// かぎり only splits when the phrase parses as a condition, so
// 「[E]支払わないかぎり、…」 keeps its own handling below.
const condMatch = s.match(/^(.+?)(?:場合|とき|かぎり)、(.+)$/);
if (condMatch &&!s.startsWith("その中から")) {
const condition = parseConditionPhrase(condMatch[1]?? "");
if (condition) {
// P-004 (080): そのメンバー here is the member whose ability just
// resolved, not a selected member, so the gain targets that member.
if (condition.type === "resolvedMemberNoAllHeart") {
const gain = (condMatch[2] ?? "").match(
new RegExp(`^(?:ライブ終了時まで、)?そのメンバーは(${TOKENS})を得る$`),
);
if (gain) {
return [{
type: "conditional",
condition,
conditionText: condMatch[1],
steps: [{
type: "gainResolvedMember",
hearts: heartTokens(gain[1] ?? ""),
blade: bladeTokenCount(gain[1] ?? ""),
}],
}];
}
}
const inner = parseSentence(condMatch[2]?? "", condition.type === "stageAreaMemberHeart" ? { ...ctx, areaMemberArea: condition.area } : ctx);
if (inner) return [{ type: "conditional", condition, conditionText: condMatch[1], steps: inner}];
// Inner shape unknown: fall through to manual for the whole sentence.
return null;
}
// Unknown condition: do not guess.
if (/場合、|とき、/.test(s) &&!/場合、以下から/.test(s)) {
// Some sentences contain 場合 inside a filter; only bail when the
// condition-like prefix is at the start.
if (/^(自分の|相手の|この|それ|これにより|エール|ライブの|手札|控え室)/.test(s)) {
return null;
}
}
}

// --- P-012: 両者手札処理・バトンタッチ元カード ---------------------------
// Both-players hand processing runs ability user first, then opponent;
// each player chooses from their own hand (116/125).
if ((m = s.match(/^自分と相手はそれぞれ、?自身の手札の枚数が(\d+)枚になるまで手札を控え室に置き、その後、自分と相手はそれぞれカードを(\d+)枚引く$/))) {
const size = Number(m[1]);
const draw = Number(m[2]);
return [
{ type: "discardToHandSize", size, side: "self" },
{ type: "discardToHandSize", size, side: "opp" },
{ type: "draw", count: draw },
{ type: "draw", count: draw, side: "opp" },
];
}
if ((m = s.match(/^自分と相手はそれぞれ、?自身の手札の枚数が(\d+)枚になるまで手札を控え室に置く$/))) {
return [
{ type: "discardToHandSize", size: Number(m[1]), side: "self" },
{ type: "discardToHandSize", size: Number(m[1]), side: "opp" },
];
}
if ((m = s.match(/^自分と相手はそれぞれ、?自身の手札のカードを(\d+)枚まで選び、選んだカード以外のカードをシャッフルし、自身のデッキの下に置く$/))) {
return [
{ type: "keepHandShuffleBottom", keep: Number(m[1]), side: "self" },
{ type: "keepHandShuffleBottom", keep: Number(m[1]), side: "opp" },
];
}
if ((m = s.match(/^このバトンタッチ(?:で|によって)控え室に置かれた(.+?)を(\d+)枚手札に加える$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "recoverBatonSource", filter, count: Number(m[2]), to: "hand" }];
return null;
}
if ((m = s.match(/^このバトンタッチ(?:で|によって)控え室に置かれた(.+?)を(\d+)枚、このメンバーの下に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "recoverBatonSource", filter, count: Number(m[2]), to: "underSelf" }];
return null;
}
if (s === "このカードをそのバトンタッチで登場したメンバーの下に置く") {
return [{ type: "selfUnderBatonEntered" }];
}
// Per baton-source card (嵐 千砂都＆鬼塚夏美): the second sentence omits
// 「このバトンタッチによって控え室に置かれた」 but reads the same set.
if ((m = s.match(/^このバトンタッチ(?:で|によって)控え室に置かれた(.+?)(\d+)枚につき、カードを(\d+)枚引く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return [{
type: "draw",
count: { kind: "perBatonSource", filter, divisor: Number(m[2]) / Number(m[3]) },
}];
}
return null;
}
if ((m = s.match(new RegExp(`^(ブレードハートを持たない『[^』]+』のメンバーカード)(\\d+)枚につき、ライブ終了時まで、(${TOKENS})を得る$`)))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return gainSteps(m[3] ?? "", defaultGainTarget(ctx), undefined, undefined, {
kind: "perBatonSource",
filter,
divisor: Number(m[2]),
});
}
return null;
}

// --- P-007: proportional to a stage-member count -------------------------
const proportional = parseProportionalSentence(s, ctx);
if (proportional) return proportional;

// --- P-009: 控え室→デッキ上／下（順序・上限・フィルタ） -------------------
const waitingToDeck = parseWaitingToDeckSentence(s);
if (waitingToDeck) return waitingToDeck;


// --- existing-part connections ---------------------------------------------
// Formation / position-change wording variants.
if (s === "自分のステージにいるメンバーを、それぞれ好きなエリアに移動させてもよい") {
return [{ type: "formationChange", optional: true }];
}
if (s === "自分のステージにいるメンバーを、それぞれ好きなエリアに移動させる") {
return [{ type: "formationChange" }];
}
// Activation restrictions the engine already enforces from the raw text /
// activation zone; the sentence itself is not an effect command.
if (
s === "この能力は、このカードが自分のエールによって公開されている場合のみ発動する" ||
s === "この能力は、このカードが手札にある場合のみ起動できる"
) {
return [];
}
// Under-energy return (member choice, then count for 好きな枚数).
if (s === "自分のステージにいるメンバー1人の下にあるエネルギーカードを、好きな枚数エネルギーデッキに置く") {
return [{ type: "underEnergyReturn", mode: "any", to: "energyDeck" }];
}
if (s === "自分のステージにいるメンバー1人の下にあるすべてのエネルギーカードを、自分のエネルギー置き場にウェイト状態で置く") {
return [{ type: "underEnergyReturn", mode: "all", to: "energyAreaWaited" }];
}
if (s === "自分のステージにいるメンバー1人の下にあるエネルギーカード1枚を、自分のエネルギー置き場にウェイト状態で置く") {
return [{ type: "underEnergyReturn", mode: "one", to: "energyAreaWaited" }];
}
if ((m = s.match(new RegExp(`^ライブ終了時まで、そのメンバーは、これによって置いたエネルギーカード(\\d+)枚につき、(${TOKENS})を得る$`)))) {
return gainSteps(m[2] ?? "", "lastSelected", undefined, undefined, {
kind: "perReturnedUnderEnergy",
divisor: Number(m[1]),
});
}
// Cheer recover optional (filter may carry bladeAtMostSelf).
if ((m = s.match(/^エールにより公開された自分のカードの中から、(.+?)(\d+)枚を手札に加えてもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return [{
type: "recover",
filter,
count: Number(m[2]),
from: "cheer",
to: "hand",
optional: true,
}];
}
return null;
}
if (s === "このカードをデッキの一番下に置く") {
return [{ type: "selfWaitingToDeckBottom" }];
}
if ((m = s.match(/^自分のステージにいる『([^』]+)』のメンバー(\d+)人をアクティブにする$/))) {
return [{ type: "activateMembers", side: "self", count: Number(m[2]), filter: { kind: "メンバー", ref: m[1] } }];
}
if ((m = s.match(new RegExp(`^カードを(\\d+)枚引き、ライブ終了時まで、自分のステージにいる『([^』]+)』のメンバー1人は(${TOKENS})を得る$`)))) {
return [
{ type: "draw", count: Number(m[1]) },
...gainSteps(m[3] ?? "", "ownMember", m[2], undefined, undefined, {
filter: { kind: "メンバー", ref: m[2] },
}),
];
}
if (s === "このメンバーを控え室に置く") {
return [{ type: "selfToWaiting" }];
}
// Chosen ref member's original hearts all become one color.
if ((m = s.match(/^ライブ終了時まで、自分のステージにいる『([^』]+)』のメンバー1人が元々持つハートをすべて(\[heart0[0-6]?\]|\[heart0\])にする$/))) {
return [{ type: "setHeartsColor", color: HEART_TOKEN_INDEX[m[2] ?? ""] ?? 0, ref: m[1] }];
}
if ((m = s.match(/^ライブ終了時まで、自分のステージにいる『([^』]+)』のメンバー1人は、元々持つハートがすべて(\[heart0[0-6]?\]|\[heart0\])になる$/))) {
return [{ type: "setHeartsColor", color: HEART_TOKEN_INDEX[m[2] ?? ""] ?? 0, ref: m[1] }];
}
// Success zone <-> waiting room.
if ((m = s.match(/^自分の成功ライブカード置き場にある(.+?)を(\d+)枚控え室に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "recover", filter, count: Number(m[2]), from: "success", to: "waiting" }];
return null;
}
if ((m = s.match(/^自分の控え室にある(.+?)を(\d+)枚成功ライブカード置き場に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "recover", filter, count: Number(m[2]), from: "waiting", to: "success" }];
return null;
}
// Recover up to opponent waited count, ordered to deck top (two sentences
// are handled by the select sentence encoding the placement).
if ((m = s.match(/^相手のステージにいるウェイト状態のメンバーの数まで、自分の控え室にある(.+?)を選ぶ$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return [{
type: "recover",
filter,
count: 0,
countFormula: { kind: "perOppWaited" },
upTo: true,
from: "waiting",
to: "deckTop",
ordered: true,
}];
}
return null;
}
if (s === "それらを好きな順番でデッキの上に置く") {
return [];
}
// Discard any number, then draw that many + N.
if ((m = s.match(/^手札の(.+?)を好きな枚数控え室に置き、その後、その枚数に(\d+)を足した枚数のカードを引く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return [
{ type: "discard", count: 99, upTo: true, filter },
{ type: "draw", count: { kind: "discardedPlus", plus: Number(m[2]) } },
];
}
return null;
}
// Energy place equal to under-energy + N.
if ((m = s.match(/^自分のエネルギーデッキから、このメンバーの下にあるエネルギーカードの枚数に(\d+)を足した枚数のエネルギーカードをウェイト状態で置く$/))) {
return [{ type: "energyPlace", count: { kind: "underEnergyPlus", plus: Number(m[1]) }, wait: true }];
}
// Draw per stage member with energy under it.
if ((m = s.match(/^自分のステージにいるエネルギーカードが下にある『([^』]+)』のメンバー1人につき、カードを(\d+)枚引く$/))) {
return [{
type: "draw",
count: {
kind: "perStageMembers",
spec: { side: "self", ref: m[1], underEnergy: true },
multiplier: Number(m[2]),
},
}];
}
// Opponent draws if chosen; then a chosen member gains.
if (s === "自分は、相手がカードを1枚引くことを選んでもよい") {
return [{ type: "optional", label: s, steps: [{ type: "draw", count: 1, side: "opp" }] }];
}
// Revealed hand card to deck bottom/top wording variants.
if (s === "これにより公開したカードをデッキの一番下に置く") {
return [{ type: "revealedHandToDeckBottom" }];
}
if (s === "このカードをデッキの一番下に置く" && ctx.sourceKind === "メンバー") {
return [{ type: "revealedHandToDeckBottom" }];
}
// Ruby: revealed card to deck top or bottom, then gain.
if ((m = s.match(new RegExp(`^これにより公開したカードをデッキの一番上か一番下に置き、ライブ終了時まで、(${TOKENS})を得る$`)))) {
return [
{
type: "choice",
options: [
{ label: "デッキの一番上に置く", steps: [{ type: "revealedHandToDeckTop" }], supported: true },
{ label: "デッキの一番下に置く", steps: [{ type: "revealedHandToDeckBottom" }], supported: true },
],
},
...gainSteps(m[1] ?? "", defaultGainTarget(ctx)),
];
}
// Shioriko: choose a live-zone card; same name in success zone.
if ((m = s.match(/^自分のライブ中の『([^』]+)』のライブカードを1枚選ぶ$/))) {
return [{ type: "selectLiveCard", filter: { kind: "ライブ", ref: m[1] } }];
}
if ((m = s.match(new RegExp(`^それと同じカード名のカードが自分の成功ライブカード置き場にある場合、ライブ終了時まで、(${TOKENS})を得る$`)))) {
return [{
type: "conditional",
condition: { type: "selectedLiveNameInSuccess" },
conditionText: "それと同じカード名のカードが自分の成功ライブカード置き場にある",
steps: gainSteps(m[1] ?? "", defaultGainTarget(ctx)),
}];
}
// Both players center position change.
if (s === "自分と相手は、自身のステージのセンターにいるメンバーをポジションチェンジする") {
return [{ type: "centerPositionChangeBoth" }];
}
// Aishii: waited members do not become active next turn.
if (s === "これによりウェイトにしたメンバーは、次のターンのアクティブフェイズにアクティブしない") {
return [{ type: "skipNextActiveLastWaited" }];
}
// Umi conditional revealed take.
if ((m = s.match(/^それらがすべて『([^』]+)』のカードの場合、公開したカードの中から『([^』]+)』のライブカードを1枚手札に加え、残りを控え室に置く$/))) {
return [
{
type: "conditional",
condition: {
type: "lastSet",
source: "lastCards",
mode: "all",
filter: { ref: m[1] },
},
conditionText: `それらがすべて『${m[1]}』のカード`,
steps: [{ type: "revealedChosenToHand", filter: { kind: "ライブ", ref: m[2] } }],
},
{ type: "discardRevealedDeckCards" },
];
}
// Mari: milled named card to hand.
if ((m = s.match(/^それが(「[^」]+」か「[^」]+」)の場合、それを手札に加える$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return [{
type: "conditional",
condition: { type: "milledAny", filter },
conditionText: `それが${m[1]}`,
steps: [{ type: "recover", filter, count: 1, from: "milled", to: "hand" }],
}];
}
return null;
}

if ((m = s.match(/^自分のステージにいるほかの『([^』]+)』のメンバーがいるエリアにポジションチェンジしてもよい$/))) {
return [{ type: "positionChangeSelf", optional: true, areaRefs: [m[1] ?? ""] }];
}
if (s === "メンバー1人をポジションチェンジさせてもよい") {
return [{
type: "optional",
label: s,
steps: [
{ type: "selectMember", filter: { kind: "メンバー" } },
{ type: "positionChangeSelected" },
],
}];
}
if (s === "自分のステージにいるメンバー1人をセンターエリアにポジションチェンジさせる") {
return [
{ type: "selectMember", filter: { kind: "メンバー", sideAreaOnly: true } },
{ type: "positionChangeSelected", destination: "center" },
];
}
if (s === "そのメンバーの【ライブ開始時】能力1つを発動させてもよい") {
return [{ type: "optional", label: s, steps: [{ type: "triggerLiveStartSelected" }] }];
}
if (s === "そのメンバーの【ライブ開始時】能力1つを発動させる") {
return [{ type: "triggerLiveStartSelected" }];
}
// Paired gain: this member and one other ref member gain the same tokens.
// The second recipient is chosen at resolution and excludes this member.
if ((m = s.match(new RegExp(`^ライブ終了時まで、このメンバーと自分のステージにいるほかの『([^』]+)』のメンバー1人は、?(${TOKENS})を得る$`)))) {
const other = gainSteps(m[2] ?? "", "ownMember", m[1], undefined, undefined, {
filter: { kind: "メンバー", ref: m[1], excludeSelf: true },
selectNew: true,
excludePreviousGain: true,
});
other.forEach((step, idx) => {
if (idx > 0 && (step.type === "gainHeart" || step.type === "gainBlade")) {
step.selectNew = undefined;
}
});
return [...gainSteps(m[2] ?? "", "self"), ...other];
}
// Gain to the member in a specified area (そのメンバー = that member).
if ((m = s.match(new RegExp(`^そのメンバーは、ライブ終了時まで、(${TOKENS})を得る$`)))) {
// Only reachable inside the stageAreaMemberHeart conditional, whose
// condition fixes the area; the gain step carries it via ctx below.
return gainSteps(m[1] ?? "", "areaMember", undefined, undefined, undefined, { area: ctx.areaMemberArea });
}
// Hand to deck, ordered / opponent's hand.
if ((m = s.match(/^(?:自分の)?手札を(\d+)枚好きな順番でデッキの(?:一番)?(上|下)に置く$/))) {
return [m[2] === "上"
? { type: "handToDeckTop", count: Number(m[1]), ordered: true }
: { type: "handToDeckBottom", count: Number(m[1]), ordered: true }];
}
if ((m = s.match(/^手札(\d+)枚を好きな順番でデッキの(?:一番)?(上|下)に置く$/))) {
return [m[2] === "上"
? { type: "handToDeckTop", count: Number(m[1]), ordered: true }
: { type: "handToDeckBottom", count: Number(m[1]), ordered: true }];
}
if ((m = s.match(/^相手は手札を(\d+)枚好きな順番でデッキの上か下に置く$/))) {
const count = Number(m[1]);
return [{
type: "choice",
chooser: "opp",
options: [
{ label: "デッキの上に置く", steps: [{ type: "handToDeckTop", count, ordered: true, side: "opp" }], supported: true },
{ label: "デッキの下に置く", steps: [{ type: "handToDeckBottom", count, ordered: true, side: "opp" }], supported: true },
],
}];
}
// Draw then put hand cards on deck (ordered).
if ((m = s.match(/^カードを(\d+)枚引き、(?:自分の)?手札を(\d+)枚好きな順番でデッキの(?:一番)?(上|下)に置く$/))) {
return [
{ type: "draw", count: Number(m[1]) },
m[3] === "上"
? { type: "handToDeckTop", count: Number(m[2]), ordered: true }
: { type: "handToDeckBottom", count: Number(m[2]), ordered: true },
];
}
// Cheer resolution area -> deck top/bottom / hand (optional / up-to / ordered).
if ((m = s.match(/^エールにより公開された自分のカードの中から、?(.+?)(?:を(\d+)枚|(\d+)枚を)(まで)?、?好きな順番でデッキの(?:一番)?(上|下)に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{
type: "recover", filter, count: Number(m[2] ?? m[3]), upTo: Boolean(m[4]),
from: "cheer", to: m[5] === "上" ? "deckTop" : "deckBottom", ordered: true,
}];
}
if ((m = s.match(/^エールにより公開された自分のカードの中から、?(.+?)を(\d+)枚(まで)?デッキの(?:一番)?(上|下)に置いてもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{
type: "recover", filter, count: Number(m[2]), upTo: Boolean(m[3]),
from: "cheer", to: m[4] === "上" ? "deckTop" : "deckBottom", optional: true,
}];
}
if ((m = s.match(/^エールにより公開された自分のカードの中から、?(.+?)を(\d+)枚(まで)?デッキの(?:一番)?(上|下)に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{
type: "recover", filter, count: Number(m[2]), upTo: Boolean(m[3]),
from: "cheer", to: m[4] === "上" ? "deckTop" : "deckBottom",
}];
}
if ((m = s.match(/^エールにより公開された自分のカードの中から、?(.+?)を(\d+)枚手札に加えてもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{
type: "recover", filter, count: Number(m[2]),
from: "cheer", to: "hand", optional: true,
}];
}
// Put under this member: count-before-を / comma / hand variants.
if ((m = s.match(/^自分の控え室(?:にある|から)、?(.+?)(\d+)枚を、?このメンバーの下に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "putUnderSelf", from: "waiting", filter, count: Number(m[2]) }];
}
if ((m = s.match(/^自分の控え室(?:にある|から)、?(.+?)を(\d+)枚、?このメンバーの下に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "putUnderSelf", from: "waiting", filter, count: Number(m[2]) }];
}
if ((m = s.match(/^自分の手札から(.+?)(\d+)枚をこのメンバーの下に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "putUnderSelf", from: "hand", filter, count: Number(m[2]) }];
}
// Put a waiting card under a chosen own stage member.
if ((m = s.match(/^自分の控え室にある(.+?)(\d+)枚を、自分のステージにいるメンバー1人の下に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "putUnderMember", from: "waiting", filter, count: Number(m[2]) }];
}
// Energy under this member from the energy deck (count-before-を).
if ((m = s.match(/^自分のエネルギーデッキから、エネルギーカード(\d+)枚をこのメンバーの下に置く$/))) {
return [{ type: "energyUnderSelf", count: Number(m[1]), from: "energyDeck" }];
}
// Energy under this member and one other ref member, up to 1 each.
if ((m = s.match(/^このメンバーと自分のステージにいるほかの『([^』]+)』のメンバー1人の下に、自分のエネルギー置き場にあるエネルギーをそれぞれ(\d+)枚まで置く$/))) {
return [
{ type: "optional", label: "このメンバーの下にエネルギーを置く", steps: [{ type: "energyUnderSelf", count: Number(m[2]), from: "energyArea" }] },
{ type: "energyUnderMember", count: Number(m[2]), from: "energyArea", ref: m[1], excludeSelf: true, optional: true },
];
}
// Deck bottom/top mill variants.
if (s === "自分のデッキの一番下のカードを控え室に置く") {
return [{ type: "mill", count: 1, from: "bottom" }];
}
if (s === "自分のデッキの一番下のカードを控え室に置いてもよい") {
return [{ type: "optional", label: s, steps: [{ type: "mill", count: 1, from: "bottom" }] }];
}
if ((m = s.match(/^自分と相手はそれぞれ、自身のデッキの上からカードを(\d+)枚控え室に置く$/))) {
return [{ type: "mill", count: Number(m[1]), side: "both" }];
}
// Reveal deck top and add to hand.
if (s === "自分のデッキの一番上のカードを公開し、手札に加える") {
return [{ type: "revealTopToHand" }];
}
// Opponent places energy waited from their energy deck.
if ((m = s.match(/^相手は、?エネルギーデッキからエネルギーカードを(\d+)枚ウェイト状態で置く$/))) {
return [{ type: "energyPlace", count: Number(m[1]), wait: true, side: "opp" }];
}
// Wait self and skip next active phase.
if (s === "このメンバーをウェイトにし、次のターンのアクティブフェイズにアクティブしない") {
return [{ type: "waitSelf", skipNextActive: true }];
}
// Proportional: hand size / under-member distinct names.
if ((m = s.match(new RegExp(`^ライブ終了時まで、自分の手札(\\d+)枚につき、(${TOKENS})を得る$`)))) {
return gainSteps(m[2] ?? "", defaultGainTarget(ctx), undefined, undefined, {
kind: "perHand", divisor: Number(m[1]),
});
}
if ((m = s.match(new RegExp(`^ライブ終了時まで、このメンバーの下に置かれている名前の異なるメンバーカード1枚につき、(${TOKENS})を得る$`)))) {
return gainSteps(m[1] ?? "", defaultGainTarget(ctx), undefined, undefined, {
kind: "perUnderMember", cardKind: "メンバー", distinctNames: true,
});
}
// Proportional score + required hearts per success / live-zone card.
if ((m = s.match(/^自分の成功ライブカード置き場にあるカード名が「([^」]+)」のカード1枚につき、このカードのスコアを\+(\d+)し、(?:成功させるための)?必要ハートを((?:\[heart0[0-6]?\]|\[heart0\])+)増やす$/))) {
const formula: CountFormula = { kind: "perSuccess", name: m[1] };
return [
{ type: "score", amount: Number(m[2]), target: "card", countFormula: formula },
{ type: "requiredHeartDelta", hearts: heartTokens(m[3] ?? "").slice(0, 7), side: "self", countFormula: formula },
];
}
if ((m = s.match(/^自分の成功ライブカード置き場にある(?:『([^』]+)』の)?カード1枚につき、このカードのスコアを\+(\d+)し、(?:成功させるための)?必要ハートを((?:\[heart0[0-6]?\]|\[heart0\])+)増やす$/))) {
const formula: CountFormula = { kind: "perSuccess", ref: m[1] };
return [
{ type: "score", amount: Number(m[2]), target: "card", countFormula: formula },
{ type: "requiredHeartDelta", hearts: heartTokens(m[3] ?? "").slice(0, 7), side: "self", countFormula: formula },
];
}
if ((m = s.match(/^自分のライブカード置き場にあるこのカード以外の『([^』]+)』のカード1枚につき、このカードの必要ハートを((?:\[heart0[0-6]?\]|\[heart0\])+)減らす$/))) {
return [{
type: "requiredHeartDelta",
hearts: heartTokens(m[2] ?? "").slice(0, 7).map((n) => -n),
side: "self",
countFormula: { kind: "perLiveZone", ref: m[1], excludeSelfCard: true },
}];
}
// Chosen-player waiting -> deck bottom (wording variants).
if ((m = s.match(/^自分は、そのプレイヤーの控え室にある(.+?)を(\d+)枚まで、好きな順番でデッキの一番下に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{
type: "recover", from: "waiting", filter, count: Number(m[2]), upTo: true,
to: "deckBottom", ordered: true, side: "chosen",
}];
}
if ((m = s.match(/^自分は、そのプレイヤーの控え室にある(.+?)を(\d+)枚まで好きな順番でデッキの下に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{
type: "recover", from: "waiting", filter, count: Number(m[2]), upTo: true,
to: "deckBottom", ordered: true, side: "chosen",
}];
}
// Waiting -> deck bottom shuffled, then proportional gain per placed.
if ((m = s.match(/^自分の控え室にある、?(.+?)を(\d+)枚まで選ぶ$/))) {
// Only the select half; the shuffle sentence follows in parseEffectText.
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{
type: "recover", from: "waiting", filter, count: Number(m[2]), upTo: true,
to: "deckBottom", shuffle: true,
}];
}

// --- member cost delta / paid-energy scaling ----------------------------
if ((m = s.match(/^ライブ終了時まで、このメンバーのコストを\+(\d+)する$/))) {
return [{ type: "memberCostDelta", amount: Number(m[1]), target: "self" }];
}
if ((m = s.match(/^ライブ終了時まで、(?:自分のステージにいる)?『([^』]+)』のメンバー1人のコストを\+(\d+)する$/))) {
return [{ type: "memberCostDelta", amount: Number(m[2]), target: "ownMember", ref: m[1] }];
}
if ((m = s.match(new RegExp(`^ライブ終了時まで、このメンバーの下にあるメンバーカード1枚につき、このカードのコストを\\+(\\d+)して(${TOKENS})を得る$`)))) {
const formula: CountFormula = { kind: "perUnderMember", cardKind: "メンバー" };
return [
{ type: "memberCostDelta", amount: Number(m[1]), target: "self", countFormula: formula },
...gainSteps(m[2] ?? "", defaultGainTarget(ctx), undefined, undefined, formula),
];
}
if ((m = s.match(new RegExp(`^ライブ終了時まで、支払った\\[E\\]につき、(${TOKENS})を得る$`)))) {
return gainSteps(m[1] ?? "", defaultGainTarget(ctx), undefined, undefined, { kind: "paidEnergyDiv", divisor: 1 });
}
if ((m = s.match(/^これにより支払った\[E\](\d+)つにつき、このカードのスコアを\+(\d+)する$/))) {
return [{ type: "score", amount: Number(m[2]), target: "card", countFormula: { kind: "paidEnergyDiv", divisor: Number(m[1]) } }];
}
if ((m = s.match(/^自分の控え室にある(.+?)を(\d+)枚このメンバーの下に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "putUnderSelf", from: "waiting", filter, count: Number(m[2]) }];
}
if ((m = s.match(/^自分のステージにいる(.+?)をすべてアクティブにする$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "activateMembers", side: "self", count: 99, filter }];
}
if ((m = s.match(/^エールにより公開された自分のカードの中から、?(.+?)を(\d+)枚手札に加える$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "recover", filter, count: Number(m[2]), from: "cheer", to: "hand" }];
}
if ((m = s.match(/^(?:それら|エールにより公開された自分のカード)の中から、?(.+?)(?:を(\d+)枚|(\d+)枚を)、メンバーのいないエリアに登場させてもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "enterFromCheer", filter, optional: true }];
}
if ((m = s.match(/^自分の控え室にある(.+?)を1枚選ぶ$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "triggerEnterWaiting", filter }];
}
if (s === "そのカードの【登場】能力1つを発動させる") return [];
if (s === "この能力を起動するための追加コストとして、手札を2枚控え室に置くか、『Printemps』のメンバーを2人ウェイトにする") {
return [{ type: "additionalCostChoice" }];
}
if (s === "ライブ終了時まで、このメンバーが元々持つハートは、これにより下に置いたメンバーカードが持つハートと同じになる") {
return [{ type: "setHeartsFromUnder" }];
}
if ((m = s.match(/^自分の控え室にある『([^』]+)』と『([^』]+)』のライブカードを(\d+)枚まで好きな順番でデッキの上に置いてもよい$/))) {
return [{
type: "recover",
filter: { alternatives: [{ kind: "ライブ", ref: m[1] }, { kind: "ライブ", ref: m[2] }] },
count: Number(m[3]),
upTo: true,
from: "waiting",
to: "deckTop",
ordered: true,
optional: true,
}];
}

// --- misc one-off shapes ------------------------------------------------
if ((m = s.match(/^((?:\[E\])+)支払わないかぎり、自分の手札を(\d+)枚控え室に置く$/))) {
return [{ type: "payEnergyOrDiscard", energy: (m[1] ?? "").split("[E]").length - 1, discard: Number(m[2]) }];
}
// P-022: 手札を置かないかぎりエネルギーを戻す (Q262: empty hand forces
// the return; the returned energy is the player's choice of state).
if ((m = s.match(/^手札を(\d+)枚控え室に置かないかぎり、自分のエネルギー(\d+)枚をエネルギーデッキに置く$/))) {
return [{ type: "discardOrEnergyReturn", discard: Number(m[1]), energy: Number(m[2]) }];
}
if ((m = s.match(new RegExp(`^さらに(${TOKENS})を得る$`)))) {
return gainSteps(m[1] ?? "", "lastSelected");
}
if ((m = s.match(/^自分のエネルギーデッキから、エネルギーカード(\d+)枚をこのバトンタッチで登場したメンバーの下に置く$/))) {
return [{ type: "energyUnderBatonEntered", count: Number(m[1]), from: "energyDeck" }];
}
if ((m = s.match(/^自分の控え室から(.+?)を(\d+)枚このメンバーの下に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "putUnderSelf", from: "waiting", filter, count: Number(m[2]) }];
}
if ((m = s.match(/^自分の控え室から、これにより控え室に置いたメンバーカードより、コストの低いメンバーカードを(\d+)枚手札に加える$/))) {
return [{ type: "recover", filter: { kind: "メンバー", costLessThanDiscarded: true }, count: Number(m[1]), from: "waiting", to: "hand" }];
}
if ((m = s.match(/^自分のステージにいる『([^』]+)』のメンバーが持つ(?:\[heart0[0-6]?\]、?)+のうち(\d+)色につき、このカードのスコアを\+(\d+)する$/))) {
return [{ type: "score", amount: Number(m[3]), target: "card", countFormula: { kind: "stageRefHeartColors", ref: m[1] ?? "" } }];
}
if ((m = s.match(/^ステージの(左|右)サイドエリアに登場しているなら、(.+)$/))) {
const inner = parseSentence(m[2] ?? "", ctx);
if (inner) return [{ type: "conditional", condition: { type: "positionSide", side: m[1] === "左" ? "left" : "right" }, steps: inner }];
return null;
}
if ((m = s.match(new RegExp(`^ライブ終了時まで、自分のステージにいる「([^」]+)」1人は(${TOKENS})を、「([^」]+)」1人は(${TOKENS})を得る$`)))) {
return [
...gainSteps(m[2] ?? "", "ownMember", undefined, m[1]),
...gainSteps(m[4] ?? "", "ownMember", undefined, m[3]),
];
}
if ((m = s.match(/^自分のエネルギー(\d+)枚につき、カードを(\d+)枚引く$/))) {
return [{ type: "draw", count: { kind: "perEnergy", divisor: Number(m[1]) } }];
}
if ((m = s.match(/^自分はカードを(\d+)枚引く$/))) {
return [{ type: "draw", count: Number(m[1]) }];
}

// --- auto-ability effect sentences --------------------------------------
if (s === "それらのカードをすべて控え室に置いてもよい") {
return [{ type: "optional", label: abilityTextLabel(s), steps: [{ type: "discardAllCheer" }] }];
}
if (s === "それらのカードをすべて控え室に置く") {
return [{ type: "discardAllCheer" }];
}
if (s === "そのエールで得たブレードハートを失い、もう一度エールを行う") {
return [{ type: "conditional", condition: { type: "previousActionDone" }, steps: [{ type: "reCheer" }] }];
}
if ((m = s.match(/^エールにより公開された自分のカードの中から(.+?)を(\d+)枚まで控え室に置いてもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "discardCheerCards", filter, count: Number(m[2]), upTo: true, optional: true }];
}
if ((m = s.match(/^エールにより公開された自分の(.+?)を(\d+)枚まで控え室に置いてもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "discardCheerCards", filter, count: Number(m[2]), upTo: true, optional: true }];
}
if ((m = s.match(/^これにより控え室に置いたカードのコスト(\d+)につき、追加で(\d+)枚エールを行う$/))) {
return [{ type: "cheerExtra", count: { kind: "discardedCheerCostDiv", divisor: Number(m[1]) } }];
}
if (s === "これにより控え室に置いた数に等しい枚数のエールを追加で行う") {
return [{ type: "cheerExtra", count: { kind: "discardedCheerCount" } }];
}
if ((m = s.match(/^エールにより公開された自分のカードの中にある\[(スコア|ドロー|ALLブレード)\]を持つ『([^』]+)』のカード1枚につき、(\d+)枚追加でエールを行う$/))) {
const icon = m[1] === "スコア" ? "score" : m[1] === "ドロー" ? "draw" : "allBlade";
return [{ type: "cheerExtra", count: { kind: "perCheerIconRef", ref: m[2] ?? "", icon } }];
}
if (s === "そのメンバーをアクティブにする") {
return [{ type: "activateLastWaited", hearts: [0, 0, 0, 0, 0, 0, 0, 0], blade: 0 }];
}
if ((m = s.match(new RegExp(`^そのメンバーをアクティブにし、ライブ終了時まで、そのメンバーは(${TOKENS})を得る$`)))) {
return [{ type: "activateLastWaited", hearts: heartTokens(m[1] ?? ""), blade: bladeTokenCount(m[1] ?? "") }];
}
if (s === "それらのカードの中から1枚手札に加える") {
return [{ type: "recoverMovedToWaiting" }];
}
if (s === "そのライブカードをデッキの一番上か一番下に置いてもよい") {
return [{ type: "optional", label: abilityTextLabel(s), steps: [{ type: "movedLiveToDeckTopOrBottom" }] }];
}
if (s === "そのライブカードをこのメンバーの下に置いてもよい") {
return [{ type: "optional", label: abilityTextLabel(s), steps: [{ type: "movedLiveUnderSelf" }] }];
}
if (s === "控え室からこのカードを手札に加える") {
return [{ type: "selfWaitingToHand" }];
}
if ((m = s.match(/^自分の手札からカード名が「([^」]+)」のライブカード1枚を表向きでライブカード置き場に置いてもよい$/))) {
return [{ type: "optional", label: abilityTextLabel(s), steps: [{ type: "placeLiveFromHand", name: m[1] ?? "" }] }];
}

if (s === "そのメンバーをポジションチェンジする") {
return [{ type: "positionChangeResolvedMember" }];
}
if ((m = s.match(/^それらのカードの中から『([^』]+)』のライブカードを1枚手札に加えてもよい$/))) {
return [{ type: "recover", filter: { kind: "ライブ", ref: m[1] }, count: 1, to: "hand", from: "milled", optional: true }];
}

// --- player choice ----------------------------------------------------
if (s === "自分か相手を選ぶ") return [{ type: "choosePlayer" }];
if ((m = s.match(/^自分は、そのプレイヤーの控え室にある(.+?)を(\d+)枚、そのプレイヤーのデッキの一番下に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "recover", from: "waiting", filter, count: Number(m[2]), to: "deckBottom", side: "chosen" }];
}
if ((m = s.match(/^そのプレイヤーの控え室にある(.+?)を(\d+)枚まで、?好きな順番でデッキ(?:の一番)?下に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "recover", from: "waiting", filter, count: Number(m[2]), upTo: true, to: "deckBottom", ordered: true, side: "chosen" }];
}
if ((m = s.match(/^自分は、そのプレイヤーのデッキの上からカードを(\d+)枚見る$/))) {
return [{ type: "peek", count: Number(m[1]), action: "reorderTop", pickCount: 0, optionalPick: true, side: "chosen" }];
}
if (s === "その中から好きな枚数を好きな順番でデッキの上に置き、残りを控え室に置く") {
// Only reachable as the follow-up of a chosen-player peek above; the
// peek step already encodes reorderTop + rest to waiting.
return [];
}
if (s === "自分は、そのプレイヤーのデッキの一番上のカードを見る") {
return [{ type: "peekTopOptionalWaiting", side: "chosen" }];
}
if (s === "自分はそのカードを控え室に置いてもよい") return [];

// --- energy / cards under a member (effect sentences) ------------------
if ((m = s.match(/^自分のエネルギー置き場にあるエネルギー(\d+)枚をこのメンバーの下に置いてもよい$/))) {
return [{ type: "optional", label: abilityTextLabel(s), steps: [{ type: "energyUnderSelf", count: Number(m[1]), from: "energyArea" }] }];
}
if ((m = s.match(/^手札にある(.+?)を(\d+)枚公開し、このメンバーの下に置いてもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "putUnderSelf", from: "hand", filter, count: Number(m[2]), optional: true }];
}
if ((m = s.match(/^このメンバーの下にある(.+?)を(\d+)枚、メンバーのいないエリアに登場させてもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "enterFromUnderSelf", filter, optional: true }];
}
if ((m = s.match(/^このメンバーの下に置かれているすべての『([^』]+)』のライブカードを好きな順番でデッキの上に置く$/))) {
return [{ type: "underCardsToDeckTop", ref: m[1] ?? "" }];
}
if ((m = s.match(/^ライブ終了時まで、これによりデッキに置かれたカード(\d+)枚につき、((?:\[ブレード\])+)を得る$/))) {
const blades = (m[2] ?? "").split("[ブレード]").length - 1;
return [{ type: "gainBlade", count: blades, target: defaultGainTarget(ctx), countFormula: { kind: "perLastDeckPlaced", divisor: Number(m[1]) } }];
}

if ((m = s.match(new RegExp(`^ライブ終了時まで、自分のステージにいる『([^』]+)』のメンバー1人は、これによりデッキの下に置いたカード(\\d+)枚につき、(${TOKENS})を得る$`)))) {
return gainSteps(m[3] ?? "", "ownMember", m[1], undefined, {
kind: "perLastDeckPlaced",
divisor: Number(m[2]),
}, { filter: { kind: "メンバー", ref: m[1] } });
}
// P-009 (160): the center ref member gains per card actually placed.
if ((m = s.match(new RegExp(`^ライブ終了時まで、自分のセンターエリアにいる『([^』]+)』のメンバーは、これによりデッキの下に置いたカード(\\d+)枚につき、(${TOKENS})を得る$`)))) {
return gainSteps(m[3] ?? "", "centerRef", m[1], undefined, {
kind: "perLastDeckPlaced",
divisor: Number(m[2]),
});
}
if (s === "これにより公開したカードをこのメンバーの下に置く") {
return [{ type: "putUnderSelf", from: "hand", count: 1 }];
}
if (s === "これにより公開したカードをデッキの一番上に置く") {
return [{ type: "revealedHandToDeckTop" }];
}
if (s === "これにより公開したカードを自分の成功ライブカード置き場に置く") {
return [{ type: "revealedToSuccess" }];
}
// P-001 follow-up commands referencing the preceding action's result.
if ((m = s.match(new RegExp(`^(?:これにより)?控え室に置いたカードと同じ名前を持つメンバー(\\d+)人は、ライブ終了時まで、(${TOKENS})を得る$`)))) {
return gainSteps(m[2] ?? "", "sameNameAsDiscarded");
}
if ((m = s.match(/^自分のライブカード置き場にある(.+?)(\d+)枚をデッキの一番上に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "liveZoneToDeckTop", filter, count: Number(m[2]) }];
return null;
}
// P-013 (130): その中から<filter>をN枚選び、デッキの一番上に置いてもよい.
// The moved card leaves the live set, so it drops out of the success
// check and the total score; そうした場合 reads whether it moved.
if ((m = s.match(/^その中から(.+?)を(\d+)枚選び、デッキの一番上に置いてもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return [{
type: "optional",
label: abilityTextLabel(s),
steps: [{ type: "liveZoneToDeckTop", filter, count: Number(m[2]) }],
}];
}
return null;
}
if ((m = s.match(/^自分の控え室からライブカードとメンバーカードをそれぞれ(\d+)枚(まで)?手札に加える$/))) {
return [
{ type: "recover", filter: { kind: "ライブ" }, count: Number(m[1]), upTo: Boolean(m[2]), from: "waiting", to: "hand" },
{ type: "recover", filter: { kind: "メンバー" }, count: Number(m[1]), upTo: Boolean(m[2]), from: "waiting", to: "hand" },
];
}
if ((m = s.match(/^これによりデッキに置かれたメンバーカードが持つ(\[heart0[0-6]?\]|\[heart0\])(\d+)つにつき、このカードの必要ハートを(\[heart0[0-6]?\]|\[heart0\])減らす$/))) {
return [{ type: "requiredDeltaPerMovedHeart", color: HEART_TOKEN_INDEX[m[1] ?? ""] ?? 0 }];
}

// --- blade-heart color conversion --------------------------------------
if ((m = s.match(/^ライブ終了時まで、エールによって公開される自分のカードが持つ.+は、すべて\[(桃|赤|黄|緑|青|紫)ブレードハート\]になる$/))) {
const colorName = m[1] ?? "";
const toColor = HEART_COLOR_NAMES.indexOf(colorName);
if (toColor > 0) return [{ type: "bladeHeartColorConvert", toColor }];
}

// --- per-cheer score / heart -------------------------------------------
if ((m = s.match(/^エールにより公開された自分のカードの中にある(.+?)(\d+)枚につき、ライブの合計スコアを[＋+](\d+)する$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "score", amount: Number(m[3]), target: "total", countFormula: { kind: "perCheerFilter", filter, divisor: Number(m[2]) } }];
}
if ((m = s.match(/^ライブ終了時まで、エールにより公開された自分のカードの中のライブカード(\d+)枚につき、(\[heart0[0-6]?\]|\[heart0\])を得る$/))) {
const hearts = [0, 0, 0, 0, 0, 0, 0];
hearts[HEART_TOKEN_INDEX[m[2] ?? ""] ?? 0] = 1;
return [{ type: "gainHeart", hearts, target: defaultGainTarget(ctx), countFormula: { kind: "perCheerKind", cardKind: "ライブ", divisor: Number(m[1]) } }];
}
if ((m = s.match(/^そのメンバーが持つ(\[heart0[0-6]?\]|\[heart0\])(\d+)つにつき、このカードの必要ハートを(\[heart0[0-6]?\]|\[heart0\])減らす$/))) {
const hearts = [0, 0, 0, 0, 0, 0, 0];
hearts[HEART_TOKEN_INDEX[m[3] ?? ""] ?? 0] = -1;
return [{ type: "requiredHeartDelta", hearts, side: "self", countFormula: { kind: "centerHeartPer", color: HEART_TOKEN_INDEX[m[1] ?? ""] ?? 0, divisor: Number(m[2]) } }];
}

// --- recover each ref / shuffle variants --------------------------------
if ((m = s.match(/^自分の控え室から、((?:『[^』]+』と)+『[^』]+』)のカードをそれぞれ(\d+)枚ずつ選び、それらを好きな順番でデッキの下に置いてもよい$/))) {
const refs = [...(m[1] ?? "").matchAll(/『([^』]+)』/g)].map((r) => r[1] ?? "");
if (refs.length >= 2) {
return [{
type: "optional",
label: abilityTextLabel(s),
steps: refs.map((ref) => ({ type: "recover", from: "waiting", filter: { ref }, count: Number(m?.[2] ?? 1), to: "deckBottom", ordered: true }) as EffectStep),
}];
}
}
if ((m = s.match(/^自分の控え室にある(.+?)を(\d+)枚選び、それらをシャッフルし、デッキの一番下に置いてもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "optional", label: abilityTextLabel(s), steps: [{ type: "recover", from: "waiting", filter, count: Number(m[2]), to: "deckBottom" }] }];
}
if ((m = s.match(/^自分の控え室にあるすべての(.+?)をシャッフルし、デッキの下に置いてもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "optional", label: abilityTextLabel(s), steps: [{ type: "waitingAllToDeckBottom", filter, side: "self" }] }];
}
// P-015 (222): これによりデッキに置かれたカード1枚につき、エネルギーを
// 1枚アクティブにする. Only cards actually placed count (an up-to
// placement of zero activates zero), and a shortage of waited energy
// activates only what is there.
if ((m = s.match(/^これによりデッキに置(?:いた|かれた)カード(\d+)枚につき、エネルギーを(\d+)枚アクティブにする$/))) {
return [{ type: "energyActivate", count: { kind: "perLastDeckPlaced", divisor: Number(m[1]) / Number(m[2]) } }];
}
if ((m = s.match(/^自分のデッキの一番下のカードを見る$/))) {
return [{ type: "peekBottomInsert", position: 0 }];
}
if ((m = s.match(/^それをデッキの上から(\d+)番目に置いてもよい$/))) {
return [{ type: "peekBottomInsert", position: Number(m[1]) }];
}

// P-003 compound sentences.
if ((m = s.match(/^自分と相手はカードを(\d+)枚引き、手札を(\d+)枚控え室に置く$/))) {
return [
{ type: "draw", count: Number(m[1]), side: "both" },
{ type: "discard", count: Number(m[2]) },
{ type: "discard", count: Number(m[2]), side: "opp" },
];
}
if ((m = s.match(/^このカードのスコアを\+(\d+)し、カードを(\d+)枚引き、手札からカードを(\d+)枚デッキの一番上か一番下に置く$/))) {
return [
{ type: "score", amount: Number(m[1]), target: "card" },
{ type: "draw", count: Number(m[2]) },
{
type: "choice",
options: [
{ label: "手札をデッキの一番上に置く", steps: [{ type: "handToDeckTop", count: Number(m[3]) }], supported: true },
{ label: "手札をデッキの一番下に置く", steps: [{ type: "handToDeckBottom", count: Number(m[3]) }], supported: true },
],
},
];
}
if ((m = s.match(/^自分のステージにいる『([^』]+)』のメンバー(\d+)人は、ライブ終了時まで、((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[3] ?? "", "ownMember", m[1]);
}
// --- draw -------------------------------------------------------------
if ((m = s.match(/^カードを(\d+)枚引く$/))) {
return [{ type: "draw", count: Number(m[1])}];
}
if ((m = s.match(/^相手はカードを(\d+)枚引く$/))) {
return [{ type: "draw", count: Number(m[1]), side: "opp"}];
}
if ((m = s.match(/^自分と相手はそれぞれカードを(\d+)枚引く$/))) {
return [{ type: "draw", count: Number(m[1]), side: "both"}];
}
if ((m = s.match(/^(?:自分の)?手札が(\d+)枚になるまでカードを引く$/))) {
return [{ type: "drawToHandSize", size: Number(m[1])}];
}
if ((m = s.match(/^カードを(\d+)枚引き、手札を(\d+)枚控え室に置く$/))) {
return [
{ type: "draw", count: Number(m[1])},
{ type: "discard", count: Number(m[2])},
];
}
if ((m = s.match(/^カードを(\d+)枚引き、手札を(\d+)枚デッキの一番下に置く$/))) {
return [
{ type: "draw", count: Number(m[1])},
{ type: "handToDeckBottom", count: Number(m[2])},
];
}

if ((m = s.match(/^カードを(\d+)枚引き、(.+)$/))) {
const inner = parseSentence(m[2] ?? "", ctx);
if (inner) return [{ type: "draw", count: Number(m[1]) }, ...inner];
return null;
}
if ((m = s.match(/^これによりアクティブにしたメンバー(\d+)人につき、カードを(\d+)枚引く$/))) {
// 281: one card per member actually activated (divisor = people per card).
if (Number(m[2]) === 1) {
return [{ type: "draw", count: { kind: "perLastActivated", divisor: Number(m[1]) } }];
}
return null;
}
if (s === "これにより置いた枚数分カードを引く" || s === "これにより控え室に置いた枚数分カードを引く") {
return [{ type: "draw", count: { kind: "discardedCount" } }];
}
if ((m = s.match(/^((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[1] ?? "", defaultGainTarget(ctx));
}
// --- P-015: proportional to what the preceding action just did --------
// The count is the number actually moved / paid by this ability's cost
// or preceding step, read at resolution and fixed into the grant; an
// optional cost of zero therefore grants zero. Grants stack on the
// receiving member and disappear when it leaves the stage.
if ((m = s.match(/^これによりウェイト(?:状態)?にしたメンバー(\d+)人につき、カードを(\d+)枚引く$/))) {
// 218: one card per member actually waited by the cost.
return [{ type: "draw", count: { kind: "perLastWaited", divisor: Number(m[1]) / Number(m[2]) } }];
}
if ((m = s.match(/^これによりウェイト(?:状態)?にしたメンバー(\d+)人につき、このカードのスコアを\+(\d+)する$/))) {
// 220: score per member actually waited by the cost.
return [{ type: "score", amount: Number(m[2]), target: "card", countFormula: { kind: "perLastWaited", divisor: Number(m[1]) } }];
}
if (s === "ライブ終了時まで、これにより控え室に置いたそれらのカードが持つハートの色1つにつき、その色のハートを1つずつ得る") {
// 217: distinct held-heart colors of the discarded member cards.
return [{ type: "gainDiscardedHeartColors" }];
}
if ((m = s.match(new RegExp(`^ライブ終了時まで、自分のステージのメンバー1人は、これによ(?:り|って)控え室に置いたカード(\\d+)枚につき、(${TOKENS})を得る$`)))) {
// 219: the recipient is chosen after the cost is paid; with no stage
// member the cost may still be paid and the grant simply has no target.
return gainSteps(m[2] ?? "", "ownMember", undefined, undefined, { kind: "discardedCount", divisor: Number(m[1]) });
}
if ((m = s.match(new RegExp(`^(?:ライブ終了時まで、)?これによ(?:り|って)控え室に置いた(?:枚数|カード)(\\d+)枚につき、(${TOKENS})を得る$`)))) {
// 216: cards placed count as placed, duplicates included; a multi-name
// card is one card.
return gainSteps(m[2] ?? "", defaultGainTarget(ctx), undefined, undefined, { kind: "discardedCount", divisor: Number(m[1]) });
}
if ((m = s.match(new RegExp(`^(?:ライブ終了時まで、)?これによ(?:り|って)控え室に置いた(.+?)(\\d+)枚につき、(${TOKENS})を得る$`)))) {
// 223: only matching cards among those just put into the waiting room
// (the milled cards) count.
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return gainSteps(m[3] ?? "", defaultGainTarget(ctx), undefined, undefined, {
kind: "perLastToWaiting",
filter,
divisor: Number(m[2]),
});
}
return null;
}
if ((m = s.match(/^自分のステージにいる(.+?)を、これにより控え室に置いたカードの枚数に等しい数まで選ぶ$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "selectMembersUpToDiscarded", filter }];
return null;
}
if ((m = s.match(new RegExp(`^ライブ終了時まで、それらは(${TOKENS})を得る$`)))) {
return gainSteps(m[1] ?? "", "selectedMembers");
}
// --- discard / hand to deck bottom ------------------------------------
if ((m = s.match(/^手札を(\d+)枚控え室に置く$/))) {
return [{ type: "discard", count: Number(m[1])}];
}
if ((m = s.match(/^手札の(.+?)を(\d+)枚控え室に置く$/))) {
const filter = parseFilterPhrase(m[1]?? "");
if (filter) return [{ type: "discard", count: Number(m[2]), filter}];
return null;
}
if ((m = s.match(/^(?:自分の)?手札を(\d+)枚デッキの一番下に置く$/))) {
return [{ type: "handToDeckBottom", count: Number(m[1])}];
}
if ((m = s.match(/^(?:自分の)?手札を(\d+)枚デッキの一番上に置く$/))) {
return [{ type: "handToDeckTop", count: Number(m[1])}];
}
if ((m = s.match(/^相手は手札を(\d+)枚控え室に置く$/))) {
return [{ type: "discard", count: Number(m[1]), side: "opp"}];
}

// --- mill --------------------------------------------------------------
if ((m = s.match(/^(?:自分の)?デッキの上からカードを(\d+)枚控え室に置く$/))) {
return [{ type: "mill", count: Number(m[1]), from: "top"}];
}
if ((m = s.match(/^(?:自分の)?デッキの下からカードを(\d+)枚控え室に置く$/))) {
return [{ type: "mill", count: Number(m[1]), from: "bottom"}];
}

// P-003: independent hand/energy total clauses (064); both may apply.
if ((m = s.match(/^自分と相手の手札の枚数の合計が(\d+)枚以上あるなら、このカードのスコアを\+(\d+)して必要ハートを((?:\[heart0[0-6]?\]|\[heart0\])+)増やし、自分と相手のエネルギーの合計が(\d+)枚以上あるなら、このカードのスコアを\+(\d+)して必要ハートを((?:\[heart0[0-6]?\]|\[heart0\])+)増やす$/))) {
return [
{
type: "conditional",
condition: { type: "handTotalBoth", min: Number(m[1]) },
conditionText: `自分と相手の手札の枚数の合計が${m[1]}枚以上ある`,
steps: [
{ type: "score", amount: Number(m[2]), target: "card" },
{ type: "requiredHeartDelta", hearts: heartTokens(m[3] ?? "").slice(0, 7), side: "self" },
],
},
{
type: "conditional",
condition: { type: "energyTotalBoth", min: Number(m[4]) },
conditionText: `自分と相手のエネルギーの合計が${m[4]}枚以上ある`,
steps: [
{ type: "score", amount: Number(m[5]), target: "card" },
{ type: "requiredHeartDelta", hearts: heartTokens(m[6] ?? "").slice(0, 7), side: "self" },
],
},
];
}
// P-003: recover a cheer card holding the common heart color (062).
if ((m = s.match(/^エールにより公開された自分のカードの中から、その色のハートを持つ『([^』]+)』のメンバーカード(\d+)枚を手札に加える$/))) {
return [{
type: "recover",
filter: { kind: "メンバー", ref: m[1] },
count: Number(m[2]),
from: "cheer",
to: "hand",
commonHeartRef: m[1],
}];
}
// P-016: declaration sentences （宣言→公開→照合の共通部品). The chosen
// value is stored in the resolution context; following reveal / mill
// sentences and the P-016 conditions read it back.
if (s === "好きなハートの色を1つ指定する") {
return [{ type: "declareColor" }];
}
if ((m = s.match(/^『([^』]+)』のメンバーの名前を1つ選ぶ$/))) {
return [{ type: "declareName", ref: m[1] ?? "" }];
}
// P-016 （西木野真姫）: take one ref card from the revealed set to hand
// and gain, as one conditional inner sentence.
if ((m = s.match(new RegExp(`^その中から『([^』]+)』のカードを1枚手札に加え、ライブ終了時まで、(${TOKENS})を得る$`)))) {
return [
{ type: "revealedChosenToHand", filter: { ref: m[1] ?? "" } },
...gainSteps(m[2] ?? "", defaultGainTarget(ctx)),
];
}
// P-016 （松浦果南）: the milled card matching the declared name goes
// to hand and this member gains, as one conditional inner sentence.
if ((m = s.match(new RegExp(`^そのカードを手札に加え、ライブ終了時まで、(${TOKENS})を得る$`)))) {
return [
{ type: "recover", filter: { kind: "メンバー" }, count: 1, from: "milled", to: "hand" },
...gainSteps(m[1] ?? "", defaultGainTarget(ctx)),
];
}
if (s === "公開した残りのカードを控え室に置く") {
return [{ type: "discardRevealedDeckCards" }];
}
// P-003: reveal / choose / grant-colors / discard pieces (057).
if ((m = s.match(/^自分のデッキの上からカードを(\d+)枚公開する$/))) {
return [{ type: "revealDeckCards", count: Number(m[1]) }];
}
if ((m = s.match(/^自分はそれらの中から「([^」]+)」のカードを1枚選ぶ$/))) {
return [{ type: "chooseRevealedCard", filter: { kind: "メンバー", name: m[1] } }];
}
if ((m = s.match(/^ライブ終了時まで、自分のステージにいる「([^」]+)」1人は、これにより選んだカードが持つ色のハートを1つずつ得る$/))) {
return [
{ type: "selectMember", filter: { kind: "メンバー", name: m[1] } },
{ type: "grantHeartsFromChosenCard" },
];
}
if (s === "公開したカードをすべて控え室に置く") {
return [{ type: "discardRevealedDeckCards" }];
}
// --- recover from waiting / cheer / success ----------------------------
// P-014 common part: 控え室→手札（参照・種類・条件フィルタ). The
// recovery target is chosen after any cost has been paid, so a card
// put into the waiting room as cost can itself be recovered (168),
// and a cost may be paid even when no target exists (169/172/174/175:
// the effect then simply recovers nothing, other parts still run).
// 167: every group name of the card differs from every stage member.
if ((m = s.match(/^自分の控え室(?:にある|から)、?自分のステージにいるすべてのメンバーと異なるグループ名を持つ(.+?)(\d+)枚を手札に加える$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return [{
type: "recover",
filter: { ...filter, differentGroupFromStage: true },
count: Number(m[2]),
from: "waiting",
to: "hand",
}];
}
return null;
}
// 170: the recovered card's name includes every name of the revealed card.
if ((m = s.match(/^自分の控え室から、これにより公開したカードのカード名がすべて含まれる(.+?)を(\d+)枚手札に加える$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return [{
type: "recover",
filter: { ...filter, nameIncludesRevealedNames: true },
count: Number(m[2]),
from: "waiting",
to: "hand",
}];
}
return null;
}
// 173: recover exactly as many as were put into the waiting room.
if ((m = s.match(/^自分の控え室から、これにより控え室に置いたカードと同じ枚数の(.+?)を手札に加える$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return [{
type: "recover",
filter,
count: 0,
countSameAsDiscarded: true,
from: "waiting",
to: "hand",
}];
}
return null;
}
// 168/175: two kinds recovered separately, each up to / exactly its
// count (メンバー1枚までと、ライブ1枚まで / メンバー1枚とライブ1枚).
// A shortfall in one kind does not block the other. Member hearts are
// possessed hearts and live hearts are required hearts; blade hearts
// are not referenced by these filters (see CardFilter).
if ((m = s.match(/^自分の控え室(?:にある|から)、?(.+?)(\d+)枚(まで)?と、?(.+?)(\d+)枚(まで)?を手札に加える$/))) {
const first = parseFilterPhrase(m[1] ?? "");
const second = parseFilterPhrase(m[4] ?? "");
if (first && second) {
return [
{
type: "recover",
filter: first,
count: Number(m[2]),
upTo: Boolean(m[3]),
from: "waiting",
to: "hand",
},
{
type: "recover",
filter: second,
count: Number(m[5]),
upTo: Boolean(m[6]),
from: "waiting",
to: "hand",
},
];
}
return null;
}
// Both players / the opponent recover from their own waiting room to
// their own hand; each player chooses their own card.
if ((m = s.match(/^自分と相手はそれぞれ、自身の控え室から(.+?)を(\d+)枚(まで)?手札に加える$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return [
{ type: "recover", filter, count: Number(m[2]), upTo: Boolean(m[3]), from: "waiting", to: "hand" },
{ type: "recover", filter, count: Number(m[2]), upTo: Boolean(m[3]), from: "waiting", to: "hand", side: "opp", chooser: "opp" },
];
}
return null;
}
if ((m = s.match(/^相手は自身の控え室から(.+?)を(\d+)枚(まで)?手札に加える$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return [{
type: "recover",
filter,
count: Number(m[2]),
upTo: Boolean(m[3]),
from: "waiting",
to: "hand",
side: "opp",
chooser: "opp",
}];
}
return null;
}
// P-010: 「控え室にある〜を手札に加える」 is the same recovery as
// 「控え室から〜」 (260 and the same-shape cards).
if ((m = s.match(/^自分の控え室(?:から|にある、?)(.+?)(?:を(\d+)枚|(\d+)枚を)(まで)?手札に加える$/))) {
const filter = parseFilterPhrase(m[1]?? "");
if (filter) {
return [{
type: "recover",
filter,
count: Number(m[2] ?? m[3]),
upTo: Boolean(m[4]),
from: "waiting",
to: "hand",
}];
}
return null;
}
if ((m = s.match(/^エールにより公開された自分のカードの中から、?(.+?)を(\d+)枚(まで)?手札に加える$/))) {
const filter = parseFilterPhrase(m[1]?? "");
if (filter) {
return [{
type: "recover",
filter,
count: Number(m[2]),
upTo: Boolean(m[3]),
from: "cheer",
to: "hand",
}];
}
return null;
}
if ((m = s.match(/^自分の成功ライブカード置き場にあるカードを(\d+)枚手札に加える$/))) {
return [{ type: "recover", count: Number(m[1]), from: "success", to: "hand"}];
}
if ((m = s.match(/^このカードを手札に加えてもよい$/))) {
// Cheer-revealed source card returns to hand (ライブ成功時).
return [{
type: "optional",
label: "このカードを手札に加える",
steps: [{ type: "recover", count: 1, from: "cheer", to: "hand", optional: true}],
}];
}
// Waiting -> deck top/bottom.
if ((m = s.match(/^自分の控え室から(.+?)を(\d+)枚(まで)?デッキの一番(上|下)に置く$/))) {
const filter = parseFilterPhrase(m[1]?? "");
if (filter) {
return [{
type: "recover",
filter,
count: Number(m[2]),
upTo: Boolean(m[3]),
from: "waiting",
to: m[4] === "上"? "deckTop": "deckBottom",
ordered: true,
}];
}
return null;
}
if ((m = s.match(/^(?:自分の)?控え室にある(.+?)(\d+)枚を好きな順番でデッキの(?:一番)?(上|下)に置く$/))) {
const filter = parseFilterPhrase(m[1]?? "");
if (filter) {
return [{
type: "recover",
filter,
count: Number(m[2]),
from: "waiting",
to: m[3] === "上"? "deckTop": "deckBottom",
ordered: true,
}];
}
return null;
}
if ((m = s.match(/^自分の控え室にある(.+?)を(\d+)枚(まで)?選び、自分のデッキの(上|下)に好きな順番で置く$/))) {
const filter = parseFilterPhrase(m[1]?? "");
if (filter) {
return [{
type: "recover",
filter,
count: Number(m[2]),
upTo: Boolean(m[3]),
from: "waiting",
to: m[4] === "上"? "deckTop": "deckBottom",
ordered: true,
}];
}
return null;
}
if ((m = s.match(/^自分の控え室にあるすべての(.+?)をシャッフルし、デッキの下に置く$/))) {
const filter = parseFilterPhrase(m[1]?? "");
if (filter) return [{ type: "waitingAllToDeckBottom", filter, side: "self"}];
return null;
}
if ((m = s.match(/^自分と相手はそれぞれ、自身の控え室にあるすべての(.+?)をシャッフルし、自身のデッキの下に置く$/))) {
const filter = parseFilterPhrase(m[1]?? "");
if (filter) return [{ type: "waitingAllToDeckBottom", filter, side: "both"}];
return null;
}
if ((m = s.match(/^自分の控え室にある(.+?)を(\d+)枚選び、それらをシャッフルし、デッキの一番下に置いてもよい$/))) {
const filter = parseFilterPhrase(m[1]?? "");
if (filter) {
return [{
type: "optional",
label: s,
steps: [{
type: "recover",
filter,
count: Number(m[2]),
from: "waiting",
to: "deckBottom",
shuffle: true,
}],
}];
}
return null;
}

if ((m = s.match(/^自分の控え室から(.+?)を?(\d+)枚を?、?表向きでライブカード置き場に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "recover", filter, count: Number(m[2]), from: "waiting", to: "liveZone" }];
return null;
}
// --- gain heart / blade -------------------------------------------------
// P-005 同型: このターン中にエリアを移動した（すべての）メンバーは得る。
// 登場だけのメンバーは対象外（登場はエリア移動ではない）。
if ((m = s.match(/^ライブ終了時まで、自分のステージにいる、このターン中にエリアを移動した(?:すべての)?(?:『([^』]+)』の)?メンバーは、?((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[2] ?? "", "movedMembers", m[1]);
}
// P-011 common part: targeted heart/blade grants until live end. The
// recipient(s) are fixed at resolution time — a member entering or
// area-moving afterwards does not gain — grants stack, and they vanish
// when the recipient leaves the stage. An optional cost may be paid
// even when no recipient exists, and a shortfall grants to as many as
// can be chosen. 298 is the exception in shape: it applies to cheer
// revealed after the grant (printed cost, pre-grant non-blade check).
if ((m = s.match(/^ライブ終了時まで、エールによ[りっ]て公開される自分のコスト(\d+)以下のブレードハートを持たないメンバーカードは\[(桃|赤|黄|緑|青|紫|橙)ブレードハート\]を持つ$/))) {
return [{
type: "grantCheerBladeHeart",
colorName: m[2] ?? "",
count: 1,
costMax: Number(m[1]),
}];
}
// 299: ほかのメンバー全員 (resolution-time members only).
if ((m = s.match(/^ライブ終了時まで、自分のステージにいる(?:ほかの|このメンバー以外の)メンバーは、?((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[1] ?? "", "allOtherRef");
}
// 300: これにより控え室に置いたカードと同じグループ名を持つメンバー1人。
if ((m = s.match(/^ライブ終了時まで、これにより控え室に置いたカードと同じグループ名を持つメンバー(\d+)人は、?((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
if (Number(m[1]) !== 1) return null;
return gainSteps(m[2] ?? "", "sameGroupAsDiscarded");
}
// 302: 『ref』のメンバー1人は[tokens]を得て、そのメンバーとは名前の異なる
// 『ref』のメンバー1人は[tokens]を得る (two different members; the
// second designation must differ, one card one name maximized).
if ((m = s.match(/^ライブ終了時まで、自分のステージにいる『([^』]+)』のメンバー(\d+)人は、((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得て、そのメンバーとは名前の異なる『([^』]+)』のメンバー(\d+)人は、((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
if (Number(m[2]) !== 1 || Number(m[5]) !== 1) return null;
return [
...gainSteps(m[3] ?? "", "ownMember", m[1]),
...gainSteps(m[6] ?? "", "ownMember", m[4], undefined, undefined, {
selectNew: true,
excludePreviousGain: true,
differentNameFromPreviousGain: true,
}),
];
}
// 306: 「A」「B」「C」のうちのメンバー1人と、これにより選んだメンバー以外の
// 『ref』のメンバー1人は[tokens]を得る. When no named member exists the
// other 『ref』 member still gains (partial grant).
if ((m = s.match(/^ライブ終了時まで、自分のステージにいる、((?:「[^」]+」)+)のうちのメンバー(\d+)人と、これにより選んだメンバー以外の『([^』]+)』のメンバー(\d+)人は、((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
if (Number(m[2]) !== 1 || Number(m[4]) !== 1) return null;
const names = [...(m[1] ?? "").matchAll(/「([^」]+)」/g)].map((n) => n[1] ?? "");
return [
...gainSteps(m[5] ?? "", "ownMember", undefined, undefined, undefined, { names }),
...gainSteps(m[5] ?? "", "ownMember", m[3], undefined, undefined, {
selectNew: true,
excludePreviousGain: true,
}),
];
}
// 301/304: 自分のステージにいる<filter>1人は、ライブ終了時まで、[tokens]を得る.
// The filter reads current values ([heart]を持つ / [ブレード]をNつ以上持つ).
if ((m = s.match(/^自分のステージにいる(.+?)(\d+)人は、ライブ終了時まで、?((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
if (Number(m[2]) !== 1) return null;
const filter = parseMemberFilter(m[1] ?? "");
if (filter) {
return gainSteps(m[3] ?? "", "ownMember", undefined, undefined, undefined, { filter });
}
return null;
}
// ライブ終了時まで、[tokens]を得る
if ((m = s.match(/^ライブ終了時まで、((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)(?:を|の)得る$/)) ||
(m = s.match(/^ライブ終了時まで、((?:(?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])(?:と(?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\]))*))を得る$/))) {
return gainSteps(m[1]?? "", defaultGainTarget(ctx));
}
// Dynamic: ライブ終了時まで、自分の成功ライブカード置き場にあるカード1枚につき、[tokens]を得る
if ((m = s.match(/^ライブ終了時まで、自分の成功ライブカード置き場にある(?:『([^』]+)』の)?カード(\d+)枚につき、((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[3]?? "", defaultGainTarget(ctx), undefined, undefined, {
kind: "perSuccess",
ref: m[1],
divisor: Number(m[2]),
});
}
if ((m = s.match(/^ライブ終了時まで、自分のステージにいるほかの『([^』]+)』のメンバー(\d+)人につき、((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[3]?? "", defaultGainTarget(ctx), undefined, undefined, {
kind: "perOtherRef",
ref: m[1],
divisor: Number(m[2]),
});
}
if ((m = s.match(/^ライブ終了時まで、自分のライブ中のカード(\d+)枚につき、((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[2]?? "", defaultGainTarget(ctx), undefined, undefined, {
kind: "perLiveZone",
divisor: Number(m[1]),
});
}
// Member-targeted gains.
if ((m = s.match(/^ライブ終了時まで、自分のステージにいる『([^』]+)』のメンバー(\d+)人は、((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[3]?? "", "ownMember", m[1]);
}
// P-006 (111): ライブ終了時まで、自分のステージにいる[heart]を持つ『ref』の
// メンバー1人は[tokens]を得る. 「持つ」は現在値で判定する (P-004).
if ((m = s.match(/^ライブ終了時まで、自分のステージにいる(\[heart0[0-6]?\]|\[heart0\])を持つ『([^』]+)』のメンバー(\d+)人は、?((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
const hearts = heartTokens(m[4] ?? "");
const blades = bladeTokenCount(m[4] ?? "");
const filter: CardFilter = {
kind: "メンバー",
ref: m[2],
heartColor: HEART_TOKEN_INDEX[m[1]?? ""]?? 0,
};
const steps: EffectStep[] = [];
if (hearts.some((n) => n > 0)) {
steps.push({ type: "gainHeart", hearts, target: "ownMember", ref: m[2], filter });
}
if (blades > 0) {
steps.push({ type: "gainBlade", count: blades, target: "ownMember", ref: m[2], filter });
}
return steps;
}
if ((m = s.match(/^ライブ終了時まで、自分のステージにいる(?:すべての)?『([^』]+)』のメンバーは、?((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[2]?? "", "allRef", m[1]);
}
if ((m = s.match(/^ライブ終了時まで、自分のステージにいるほかの『([^』]+)』のメンバーは、?((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[2]?? "", "allOtherRef", m[1]);
}
if ((m = s.match(/^ライブ終了時まで、自分のセンターエリアにいる『([^』]+)』のメンバーは、?((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[2]?? "", "centerRef", m[1]);
}
if ((m = s.match(/^ライブ終了時まで、自分のステージにいる「([^」]+)」(\d+)人は、?((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[3]?? "", "ownMember", undefined, m[1]);
}
if ((m = s.match(/^ライブ終了時まで、自分のステージにいるメンバー(\d+)人は、((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[2] ?? "", "ownMember");
}
if ((m = s.match(/^ライブ終了時まで、自分のステージにいる((?:「[^」]+」か?)+)のうち1人は、?((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
const names = [...(m[1] ?? "").matchAll(/「([^」]+)」/g)].map((n) => n[1] ?? "");
const hearts = heartTokens(m[2] ?? "");
const blades = bladeTokenCount(m[2] ?? "");
const steps: EffectStep[] = [];
if (hearts.some((n) => n > 0)) steps.push({ type: "gainHeart", hearts, target: "ownMember", names });
if (blades > 0) steps.push({ type: "gainBlade", count: blades, target: "ownMember", names });
return steps;
}
if ((m = s.match(/^ライブ終了時まで、自分のステージにいるすべてのメンバーは、?((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[1]?? "", "allRef");
}
// Snapshot gain: members on stage at resolution time only (017 premise).
if ((m = s.match(/^ライブ終了時まで、自分のステージにいるメンバーは、?((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[1]?? "", "allRef");
}

if ((m = s.match(/^ライブ終了時まで、自分のステージにいる(.+?)1人は、((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
const filter = parseMemberFilter(m[1] ?? "");
if (filter) {
const hearts = heartTokens(m[2] ?? "");
const blades = bladeTokenCount(m[2] ?? "");
const steps: EffectStep[] = [];
if (hearts.some((n) => n > 0)) steps.push({ type: "gainHeart", hearts, target: "ownMember", filter });
if (blades > 0) steps.push({ type: "gainBlade", count: blades, target: "ownMember", filter });
return steps;
}
return null;
}
if ((m = s.match(/^ライブ終了時まで、自分のステージのメンバーは、?((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[1] ?? "", "allRef");
}
if ((m = s.match(/^ライブ終了時まで、そのメンバーは、?((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[1] ?? "", "lastSelected");
}
// P-008 (283): the actually-activated member and this member each gain.
if ((m = s.match(/^ライブ終了時まで、これによりアクティブにしたメンバーと、このメンバーは、それぞれ((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[1] ?? "", "lastActivatedAndSelf");
}
if ((m = s.match(/^ウェイト状態のメンバー(\d+)人をアクティブにする$/))) {
return [{ type: "activateMembers", side: "both", count: Number(m[1]), filter: { kind: "メンバー", waitedOnly: true } }];
}
if ((m = s.match(/^自分のステージにいるウェイト状態の「([^」]+)」(\d+)人をアクティブにする$/))) {
return [{ type: "activateMembers", side: "self", count: Number(m[2]), filter: { kind: "メンバー", name: m[1], waitedOnly: true } }];
}
if ((m = s.match(/^ライブ終了時まで、自分のステージにいるほかの『([^』]+)』のメンバー(\d+)人は、?((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
const hearts = heartTokens(m[3] ?? "");
const blades = bladeTokenCount(m[3] ?? "");
const steps: EffectStep[] = [];
const filter: CardFilter = { kind: "メンバー", ref: m[1], excludeSelf: true };
if (hearts.some((n) => n > 0)) steps.push({ type: "gainHeart", hearts, target: "ownMember", filter });
if (blades > 0) steps.push({ type: "gainBlade", count: blades, target: "ownMember", filter });
return steps;
}
if ((m = s.match(/^ライブ終了時まで、自分のステージのセンターエリアにいる『([^』]+)』のメンバーが元々持つ\[ブレード\]の数は(\d+)つになる$/))) {
return [{ type: "setOriginalBlade", count: Number(m[2]), ref: m[1] }];
}
if ((m = s.match(/^ライブ終了時まで、このメンバーが元々持つハートはすべて(\[heart0[0-6]?\]|\[heart0\])になる$/))) {
return [{ type: "setHeartsColor", color: HEART_TOKEN_INDEX[m[1] ?? ""] ?? 0 }];
}
if ((m = s.match(/^このメンバー以外の『([^』]+)』のメンバー(\d+)人を自分のステージから控え室に置く$/))) {
return [{ type: "memberToWaiting", count: Number(m[2]), excludeSelf: true, filter: { kind: "メンバー", ref: m[1] } }];
}
if ((m = s.match(/^自分のステージにいるこのメンバー以外の『([^』]+)』のメンバー(\d+)人を控え室に置く$/))) {
return [{ type: "memberToWaiting", count: Number(m[2]), excludeSelf: true, filter: { kind: "メンバー", ref: m[1] } }];
}
if ((m = s.match(/^自分のステージにいる『([^』]+)』のメンバー(\d+)人を控え室に置く$/))) {
return [{ type: "memberToWaiting", count: Number(m[2]), filter: { kind: "メンバー", ref: m[1] } }];
}
// --- score --------------------------------------------------------------
if ((m = s.match(/^(このカードのスコア|ライブの合計スコア)を\+(\d+)する$/))) {
return [{ type: "score", amount: Number(m[2]), target: m[1] === "このカードのスコア" ? "card" : "total" }];
}
if ((m = s.match(/^(このカードのスコア|ライブの合計スコア)を-(\d+)する$/))) {
return [{ type: "score", amount: -Number(m[2]), target: m[1] === "このカードのスコア" ? "card" : "total" }];
}

// --- wait / activate members --------------------------------------------
// P-008 common part. Targets are read at resolution time and applied
// simultaneously; a member already in the target state does not change
// and never counts as 「これによりアクティブ／ウェイトにした」. When the
// text does not specify a state, already-active / already-waited members
// are still selectable (user ruling); a specified state （ウェイト状態の…)
// restricts the targets. Cost waits are different: the cost member must
// actually become waited, so cost steps carry activeOnly. An optional
// cost may be paid even when no effect target exists; the effect then
// does nothing and a following そうした場合 does not hold.
const wrapStateOptional = (step: EffectStep, optional: boolean): EffectStep[] =>
optional ? [{ type: "optional", label: s, steps: [step] }] : [step];
if ((m = s.match(/^相手のステージの右サイドエリアか左サイドエリアにいるコスト(\d+)以上のメンバー(\d+)人をウェイトにする$/))) {
return [{ type: "waitMembers", side: "opp", count: Number(m[2]), filter: { kind: "メンバー", costMin: Number(m[1]), sideAreaOnly: true } }];
}
// 284/287: exactly one of energy-activate / member-activate.
if ((m = s.match(/^エネルギー(\d+)枚か(.+?)(\d+)人をアクティブにする$/))) {
const filter = parseMemberFilter(m[2] ?? "");
if (filter) {
return [{
type: "choice",
activateChoice: true,
options: [
{ label: `エネルギー${m[1]}枚をアクティブにする`, steps: [{ type: "energyActivate", count: Number(m[1]) }], supported: true },
{ label: `${m[2]}${m[3]}人をアクティブにする`, steps: [{ type: "activateMembers", side: "self", count: Number(m[3]), filter }], supported: true },
],
}];
}
return null;
}
if ((m = s.match(/^自分のステージにいる(.+?)(\d+)人か、エネルギーを(\d+)枚アクティブにする$/))) {
const filter = parseMemberFilter(m[1] ?? "");
if (filter) {
return [{
type: "choice",
activateChoice: true,
options: [
{ label: `${m[1]}${m[2]}人をアクティブにする`, steps: [{ type: "activateMembers", side: "self", count: Number(m[2]), filter }], supported: true },
{ label: `エネルギーを${m[3]}枚アクティブにする`, steps: [{ type: "energyActivate", count: Number(m[3]) }], supported: true },
],
}];
}
return null;
}
// 288: all matching members and all own energy activate together.
if ((m = s.match(/^自分のステージにいるすべての『([^』]+)』のメンバーと、自分のすべてのエネルギーをアクティブにする$/))) {
return [
{ type: "activateMembers", side: "self", count: 99, filter: { kind: "メンバー", ref: m[1] } },
{ type: "energyActivate", count: "all" },
];
}
// 282: both stages, every matching member (the source included).
if ((m = s.match(/^自分と相手のステージにいる(.+?)のすべてのメンバーを(ウェイト|アクティブ)にする$/))) {
const filter = parseMemberFilter(m[1] ?? "");
if (filter) {
return [m[2] === "ウェイト"
? { type: "waitMembers", side: "both", count: 99, filter }
: { type: "activateMembers", side: "both", count: 99, filter }];
}
return null;
}
// 278: every matching member on one stage.
if ((m = s.match(/^(相手|自分)のステージにいるすべての(.+?)を(アクティブ|ウェイト)にする$/))) {
const filter = parseMemberFilter(m[2] ?? "");
if (filter) {
const side = m[1] === "相手" ? "opp" : "self";
return [m[3] === "ウェイト"
? { type: "waitMembers", side, count: 99, filter }
: { type: "activateMembers", side, count: 99, filter }];
}
return null;
}
// <filter>のすべてのメンバー (081: 元々持つ[ブレード]の数がNつ以下).
if ((m = s.match(/^(相手|自分)のステージにいる(.+?)のすべてのメンバーを(ウェイト|アクティブ)にする$/))) {
const filter = parseMemberFilter(m[2] ?? "");
if (filter) {
const side = m[1] === "相手" ? "opp" : "self";
return [m[3] === "ウェイト"
? { type: "waitMembers", side, count: 99, filter }
: { type: "activateMembers", side, count: 99, filter }];
}
return null;
}
// 286: original blade at most (energy under this member + N), the cost
// energy included because the cost step runs first.
if ((m = s.match(/^(相手|自分)のステージにいる、元々持つ\[ブレード\]の数がこのメンバーの下にあるエネルギーカードの枚数に(\d+)を足した数以下のメンバー(\d+)人をウェイトにする$/))) {
return [{
type: "waitMembers",
side: m[1] === "相手" ? "opp" : "self",
count: Number(m[3]),
filter: { kind: "メンバー" },
bladeMaxFormula: { kind: "underEnergyPlus", plus: Number(m[2]) },
}];
}
// 289: original blade at least N less than the cost-waited member's.
if ((m = s.match(/^(相手|自分)のステージにいる元々持つ\[ブレード\]の数がこれによりウェイトにしたメンバーが元々持つ\[ブレード\]の数より(\d+)つ以上少ないメンバー(\d+)人をウェイトにする$/))) {
return [{
type: "waitMembers",
side: m[1] === "相手" ? "opp" : "self",
count: Number(m[3]),
filter: { kind: "メンバー" },
bladeMaxFormula: { kind: "waitedOriginalMinus", minus: Number(m[2]) },
}];
}
// Counted targets, をN人(まで) form (281/290 optional included).
if ((m = s.match(/^(相手|自分)のステージにいる(.+?)を(\d+)人(まで)?(アクティブ|ウェイト)にする(してもよい)?$/))) {
const filter = parseMemberFilter(m[2] ?? "");
if (filter) {
const side = m[1] === "相手" ? "opp" : "self";
const step: EffectStep = m[5] === "ウェイト"
? { type: "waitMembers", side, count: Number(m[3]), upTo: Boolean(m[4]), filter }
: { type: "activateMembers", side, count: Number(m[3]), upTo: Boolean(m[4]), filter };
return wrapStateOptional(step, Boolean(m[6]));
}
return null;
}
// Counted targets, N人を form (279 ほかのメンバー / 283 このメンバー以外の
// ウェイト状態のメンバー / 285 元々持つ[ブレード]の数がちょうどNつのメンバー).
if ((m = s.match(/^(相手|自分)のステージにいる(.+?)(\d+)人を(アクティブ|ウェイト)にする(してもよい)?$/))) {
const filter = parseMemberFilter(m[2] ?? "");
if (filter) {
const side = m[1] === "相手" ? "opp" : "self";
const step: EffectStep = m[4] === "ウェイト"
? { type: "waitMembers", side, count: Number(m[3]), filter }
: { type: "activateMembers", side, count: Number(m[3]), filter };
return wrapStateOptional(step, Boolean(m[5]));
}
return null;
}
// Uncounted matching members all change state (280 『Printemps』のメンバー).
if ((m = s.match(/^(相手|自分)のステージにいる(.+?)のメンバーを(アクティブ|ウェイト)にする$/))) {
const filter = parseMemberFilter(`${m[2] ?? ""}のメンバー`);
if (filter) {
const side = m[1] === "相手" ? "opp" : "self";
return [m[3] === "ウェイト"
? { type: "waitMembers", side, count: 99, filter }
: { type: "activateMembers", side, count: 99, filter }];
}
return null;
}
if ((m = s.match(/^(相手|自分)のステージにいるメンバーを(アクティブ|ウェイト)にする$/))) {
const side = m[1] === "相手" ? "opp" : "self";
return [m[2] === "ウェイト"
? { type: "waitMembers", side, count: 99, filter: { kind: "メンバー" } }
: { type: "activateMembers", side, count: 99, filter: { kind: "メンバー" } }];
}
if ((m = s.match(/^メンバー(\d+)人をアクティブにしてもよい$/))) {
return [{
type: "optional",
label: s,
steps: [{ type: "activateMembers", side: "self", count: Number(m[1]), upTo: true}],
}];
}
if ((m = s.match(/^相手は、自身のステージにいるアクティブ状態のメンバー(\d+)人をウェイトにする$/))) {
return [{
type: "waitMembers",
side: "opp",
count: Number(m[1]),
filter: { kind: "メンバー", activeOnly: true},
}];
}
if (s === "このメンバーをウェイトにする") return [{ type: "waitSelf"}];
if (s === "このメンバーをアクティブにする") return [{ type: "activateSelf"}];

// --- energy ---------------------------------------------------------------
if ((m = s.match(/^自分のエネルギー(\d+)枚をエネルギーデッキに置く$/))) {
return [{ type: "energyReturn", count: Number(m[1]) }];
}
// P-014 (171): エネルギー置き場にあるエネルギーをエネルギーデッキに置く.
// Active or waited energy may be returned; the engine returns waited
// energy first so the choice never hurts.
if ((m = s.match(/^(?:自分の)?エネルギー置き場にあるエネルギー(\d+)枚をエネルギーデッキに置く$/))) {
return [{ type: "energyReturn", count: Number(m[1]) }];
}
if ((m = s.match(/^自分のエネルギーデッキから、エネルギーカードを(\d+)枚(ウェイト|アクティブ)状態で置く$/))) {
return [{ type: "energyPlace", count: Number(m[1]), wait: m[2] === "ウェイト"}];
}
if ((m = s.match(/^自分と相手はそれぞれ、自身のエネルギーデッキから、エネルギーカードを(\d+)枚(ウェイト|アクティブ)状態で置く$/))) {
return [{
type: "energyPlace",
count: Number(m[1]),
wait: m[2] === "ウェイト",
side: "both",
}];
}
if ((m = s.match(/^エネルギーを(\d+)枚(まで)?アクティブにする$/))) {
return [{ type: "energyActivate", count: Number(m[1])}];
}
if (s === "すべてのエネルギーをアクティブにする" || s === "エネルギーをすべてアクティブにする") {
return [{ type: "energyActivate", count: "all"}];
}
if ((m = s.match(/^自分の成功ライブカード置き場にある『([^』]+)』のカード(\d+)枚につき、エネルギーを(\d+)枚アクティブにする$/))) {
// Approximation guard: only the common 1-per-1 shape is auto-resolved.
if (Number(m[2]) === 1 && Number(m[3]) === 1) {
return [{ type: "energyActivate", count: { kind: "perSuccess", ref: m[1]}}];
}
return null;
}

// --- position / formation change -----------------------------------------
if (s === "このメンバーをポジションチェンジしてもよい") {
return [{ type: "positionChangeSelf", optional: true}];
}
if (s === "このメンバーをポジションチェンジする" || s === "このメンバーはポジションチェンジする") {
return [{ type: "positionChangeSelf"}];
}
if (s === "このメンバーはセンターエリア以外にポジションチェンジする") {
return [{ type: "positionChangeSelf", excludeCenter: true}];
}
if ((m = s.match(/^このメンバーを『([^』]+)』か『([^』]+)』のメンバーがいるエリアにポジションチェンジする$/))) {
return [{ type: "positionChangeSelf", areaRefs: [m[1]?? "", m[2]?? ""]}];
}
if (s === "自分のステージにいるメンバーをフォーメーションチェンジしてもよい" ||
s === "フォーメーションチェンジしてもよい") {
return [{ type: "formationChange", optional: true}];
}
if (s === "自分のステージにいるメンバーをフォーメーションチェンジする") {
return [{ type: "formationChange"}];
}

// --- enter from hand / waiting --------------------------------------------
if ((m = s.match(/^(?:自分の)?手札から(.+?)を(\d+)枚ステージに登場させ(る|てもよい)$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return [{ type: "enterFromHand", filter, count: Number(m[2]), optional: m[3] === "てもよい" }];
}
return null;
}
// Enter the card just recovered from the waiting room (国木田花丸 bp7-007).
if (s === "そのカードを自分のステージのメンバーのいないエリアに登場させてもよい") {
return [{ type: "enterFromHand", count: 1, area: "empty", optional: true, recoveredOnly: true }];
}
// Both players enter from their own waiting room (矢澤にこ pb1-018).
if ((m = s.match(/^自分と相手はそれぞれ、自身の控え室から(.+?)を(\d+)枚、メンバーのいないエリアに(ウェイト状態で)?登場させる$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
const waited = Boolean(m[3]);
return [
{ type: "enterFromWaiting", filter, count: Number(m[2]), area: "empty", waited, side: "self" },
{ type: "enterFromWaiting", filter, count: Number(m[2]), area: "empty", waited, side: "opp" },
];
}
return null;
}
// Up to N members whose total cost is capped (津島善子 bp2-006).
// Expanded into sequential single enters; the engine tracks the running
// cost total so later picks stay within the cap, and each may be declined.
if ((m = s.match(/^自分の控え室から、コストの合計が(\d+)以下になるようにメンバーカードを(\d+)枚までステージに登場させる$/))) {
const total = Number(m[1]);
const count = Number(m[2]);
return Array.from({ length: count }, () => ({
type: "enterFromWaiting" as const,
filter: { kind: "メンバー" as const },
count: 1,
area: "any" as const,
upTo: true,
costTotalMax: total,
}));
}
// Re-enter the exact card this ability just put into the waiting room
// (鬼塚冬毬 pb1-011 cost / 桂城 泉 bp8-008 effect), into its old area.
if ((m = s.match(/^(?:そうし(?:た場合|たとき)、)?自分の控え室から、これにより(?:ステージから)?控え室に置いたメンバーカードを(\d+)枚、そのメンバーがいたエリアに登場させる$/))) {
return [{ type: "enterFromWaiting", count: Number(m[1]), area: "removedArea", sameCardAsRemoved: true }];
}
// Enter a member costing (removed member's cost + N) into its old area
// (津島善子 bp3-006 / 松浦果南 bp6-003).
if ((m = s.match(/^(?:そうし(?:た場合|たとき)、)?自分の控え室から、そのメンバーのコストに(\d+)を足した数に等しいコストの『([^』]+)』のメンバーカードを(\d+)枚、そのメンバーがいたエリアに登場させる$/))) {
return [{
type: "enterFromWaiting",
filter: { kind: "メンバー", ref: m[2] },
count: Number(m[3]),
area: "removedArea",
costEqualsRemovedPlus: Number(m[1]),
}];
}
// 控え室にある…N枚を自分のステージのメンバーのいないエリアに登場させる
// (平安名すみれ bp4-004).
if ((m = s.match(/^自分の控え室にある(.+?)(\d+)枚を自分のステージのメンバーのいないエリアに(ウェイト状態で)?登場させる$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return [{ type: "enterFromWaiting", filter, count: Number(m[2]), area: "empty", waited: Boolean(m[3]) }];
}
return null;
}
if ((m = s.match(/^自分の控え室から(.+?)を(\d+)枚、(このメンバーがいたエリア|そのメンバーがいたエリア|メンバーのいないエリア|自分のステージのメンバーのいないエリア)に(ウェイト状態で)?登場させる$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
const area = m[3] === "このメンバーがいたエリア"
? "sourceArea" as const
: m[3] === "そのメンバーがいたエリア"
? "removedArea" as const
: "empty" as const;
return [{ type: "enterFromWaiting", filter, count: Number(m[2]), area, waited: Boolean(m[4]) }];
}
return null;
}
if ((m = s.match(/^自分の控え室から(.+?)を(\d+)枚、?ステージに(ウェイト状態で)?登場させる$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return [{ type: "enterFromWaiting", filter, count: Number(m[2]), area: "any", waited: Boolean(m[3]) }];
}
return null;
}
if (s === "このカードを控え室からステージに登場させる") {
return [{ type: "enterSelfFromWaiting"}];
}

// --- trigger a 登場 ability ------------------------------------------------
if ((m = s.match(/^自分のステージにいる『([^』]+)』のメンバー1人が持つ\u3010登場\u3011能力1つを発動させてもよい$/))) {
return [{ type: "triggerEnter", ref: m[1], optional: true}];
}
if ((m = s.match(/^自分のステージにいる『([^』]+)』のメンバー1人が持つ\u3010登場\u3011能力1つを発動させる$/))) {
return [{ type: "triggerEnter", ref: m[1]}];
}
// P-018 (Kinako): borrow the 【登場】 ability of the card just
// discarded as cost; pay the borrowed ability's cost if it has one.
if (s === "これにより控え室に置いたメンバーカードの【登場】能力1つを発動させる") {
return [{ type: "borrowDiscardedEnter", freeCost: false }];
}

// --- required-heart delta ---------------------------------------------------
if ((m = s.match(/^(?:このカードの必要ハート|(?:このカードを)?成功させるための必要ハート)を((?:\[heart0[0-6]?\]|\[heart0\])+)減らす$/))) {
const hearts = heartTokens(m[1] ?? "").map((n) => -n);
return [{ type: "requiredHeartDelta", hearts, side: "self"}];
}
if ((m = s.match(/^(?:このカードの必要ハート|(?:このカードを)?成功させるための必要ハート)を((?:\[heart0[0-6]?\]|\[heart0\])+)増やす$/))) {
const hearts = heartTokens(m[1] ?? "");
return [{ type: "requiredHeartDelta", hearts, side: "self"}];
}
// Staged continuation omitting the subject (087: さらに[heart0][heart0]減らす
// after このカードの必要ハートを…減らす): the same required-heart reduction.
if ((m = s.match(/^((?:\[heart0[0-6]?\]|\[heart0\])+)減らす$/))) {
const hearts = heartTokens(m[1] ?? "").slice(0, 7).map((n) => -n);
return [{ type: "requiredHeartDelta", hearts, side: "self" }];
}

// --- reveal until ------------------------------------------------------------
if (s === "ライブカードが公開されるまで、自分のデッキの一番上のカードを公開し続ける") {
// Combined with the following sentence in parseEffectText; standalone is manual.
return null;
}

// --- surplus hearts -------------------------------------------------------
if (s === "ライブ終了時まで、相手は余剰ハートをすべて失う") {
return [{ type: "loseSurplus", side: "opp" }];
}
if (s === "自分は余剰ハートをすべて失う") {
return [{ type: "loseSurplus", side: "self" }];
}
if ((m = s.match(/^それらをすべて失い、このカードのスコアを\+(\d+)する$/))) {
return [
{ type: "loseSurplus", side: "self" },
{ type: "score", amount: Number(m[1]), target: "card" },
];
}
if ((m = s.match(/^自分が持つ余剰ハートの(\[heart0[0-6]?\]|\[heart0\])(\d+)つにつき、このカードのスコアを\+1する$/))) {
return [{
type: "scorePerSurplus",
color: HEART_TOKEN_INDEX[m[1] ?? ""] ?? 0,
per: Number(m[2]),
cap: 99,
}];
}
if ((m = s.match(/^このカードのスコアは(\d+)になる$/))) {
return [{ type: "scoreSet", value: Number(m[1]) }];
}
// --- cheer count / cannot live / live-set limit ----------------------------
if ((m = s.match(/^ライブ終了時まで、エールによって公開される自分のカードの枚数が(\d+)枚増える$/))) {
return [{ type: "cheerCountDelta", amount: Number(m[1]) }];
}
if ((m = s.match(/^ライブ終了時まで、エールによって公開される自分のカードの枚数が(\d+)枚減る$/))) {
return [{ type: "cheerCountDelta", amount: -Number(m[1]) }];
}
if (s === "ライブ終了時まで、自分はライブできない") {
return [{ type: "cannotLive" }];
}
if ((m = s.match(/^次のライブカードセットフェイズで自分がライブカード置き場に置けるカード枚数の上限が(\d+)枚減る$/))) {
return [{ type: "liveSetLimitDelta", amount: -Number(m[1]) }];
}
// --- required-heart set / delta variants -----------------------------------
if ((m = s.match(/^(?:このカードを成功させるための必要ハート|このカードの必要ハート|必要ハート)は((?:\[heart0[0-6]?\]|\[heart0\])+)になる$/))) {
return [{ type: "requiredHeartSet", hearts: heartTokens(m[1] ?? "").slice(0, 7) }];
}
if ((m = s.match(/^(?:このカードを成功させるための必要ハート|このカードの必要ハート|必要ハート)は、((?:\[heart0[0-6]?\]|\[heart0\])+)か、((?:\[heart0[0-6]?\]|\[heart0\])+)か、((?:\[heart0[0-6]?\]|\[heart0\])+)のうち、選んだ1つにしてもよい$/))) {
const options = [m[1] ?? "", m[2] ?? "", m[3] ?? ""].map((tokens) => ({
label: `必要ハートを${heartsLabel(heartTokens(tokens).slice(0, 7))}にする`,
steps: [{ type: "requiredHeartSet", hearts: heartTokens(tokens).slice(0, 7) } as EffectStep],
supported: true,
}));
return [{ type: "optional", label: s, steps: [{ type: "choice", options }] }];
}
if ((m = s.match(/^(?:このカードを成功させるための必要ハート|このカードの必要ハート|必要ハート)は((?:\[heart0[0-6]?\]|\[heart0\])+)少なくなる$/)) ||
(m = s.match(/^(?:このカードの必要ハート|必要ハート)は((?:\[heart0[0-6]?\]|\[heart0\])+)減る$/))) {
return [{
type: "requiredHeartDelta",
hearts: heartTokens(m[1] ?? "").slice(0, 7).map((n) => -n),
side: "self",
}];
}
if ((m = s.match(/^自分の成功ライブカード置き場にあるカード(\d+)枚につき、このカードを成功させるための必要ハートは((?:\[heart0[0-6]?\]|\[heart0\])+)少なくなる$/))) {
return [{
type: "requiredHeartDelta",
hearts: heartTokens(m[2] ?? "").slice(0, 7).map((n) => -n),
side: "self",
countFormula: { kind: "perSuccess", divisor: Number(m[1]) },
}];
}
if ((m = s.match(/^(?:このカードを成功させるための必要ハート|このカードの必要ハート|必要ハート)を((?:\[heart0[0-6]?\]|\[heart0\])+)減らす$/))) {
return [{
type: "requiredHeartDelta",
hearts: heartTokens(m[1] ?? "").slice(0, 7).map((n) => -n),
side: "self",
}];
}
// Opponent's next live start: required hearts increase (delayed).
if ((m = s.match(/^相手のライブ開始時、相手のライブカード置き場にあるライブカード(\d+)枚は、成功させるための必要ハートが(\[heart0[0-6]?\]|\[heart0\])多くなる$/))) {
const hearts = [0, 0, 0, 0, 0, 0, 0];
hearts[HEART_TOKEN_INDEX[m[2] ?? ""] ?? 0] = 1;
return [{ type: "delayedRequiredDelta", hearts, side: "opp" }];
}
// --- member to hand / self live to hand ------------------------------------
if ((m = s.match(/^自分のステージにいる『([^』]+)』のメンバー(\d+)人を手札に戻してもよい$/))) {
return [{
type: "optional",
label: s,
steps: [{ type: "memberToHand", filter: { kind: "メンバー", ref: m[1] }, count: Number(m[2]) }],
}];
}
if (s === "このカードをライブカード置き場から手札に戻す" || s === "このカードを手札に戻す") {
return [{ type: "selfLiveToHand" }];
}
// P-013 (133): このカードを手札に戻し、手札をN枚控え室に置く. The discard
// is chosen after the return, so the returned card itself may be chosen.
if ((m = s.match(/^このカードを手札に戻し、手札を(\d+)枚控え室に置く$/))) {
return [
{ type: "selfLiveToHand" },
{ type: "discard", count: Number(m[1]) },
];
}
if ((m = s.match(/^自分の手札から、これにより手札に戻したメンバーと同じコストを持つ『([^』]+)』のメンバーカード(\d+)枚を、自分のステージのメンバーのいないエリアに登場させる$/))) {
return [{ type: "enterFromHandSameCostAsReturned", ref: m[1] ?? "" }];
}
if (/^これにより登場したメンバーの【登場】能力は発動しない$/.test(s)) return [];
if ((m = s.match(/^自分のライブカード置き場にあるカード(\d+)枚のスコアを\+(\d+)し、必要ハートを((?:\[heart0[0-6]?\]|\[heart0\])+)増やす$/))) {
return [{
type: "liveCardScoreRequiredDelta",
score: Number(m[2]),
hearts: heartTokens(m[3] ?? "").slice(0, 7),
}];
}
// --- energy under member / put under self ----------------------------------
if ((m = s.match(/^自分のエネルギーデッキから、エネルギーカード(\d+)枚を自分のステージにいる『([^』]+)』のメンバーの下に置く$/))) {
return [{ type: "energyUnderMember", count: Number(m[1]), from: "energyDeck", ref: m[2] }];
}
if ((m = s.match(/^自分のエネルギー置き場にあるエネルギー(\d+)枚をそのメンバーの下に置く$/))) {
return [{ type: "energyUnderEntered", count: Number(m[1]), from: "energyArea" }];
}
if ((m = s.match(/^自分の控え室から(.+?)を(\d+)枚このメンバーの下に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "putUnderSelf", from: "waiting", filter, count: Number(m[2]) }];
return null;
}
if ((m = s.match(/^自分の控え室にある『([^』]+)』のメンバーカード(\d+)枚をこのメンバーの下に置く$/))) {
return [{ type: "putUnderSelf", from: "waiting", filter: { kind: "メンバー", ref: m[1] }, count: Number(m[2]) }];
}
// --- cannot-wait grant / position change other member ----------------------
if ((m = s.match(/^ライブ終了時まで、自分のステージにいる元々持つ\[ブレード\]の数が(\d+)つ以下の『([^』]+)』のメンバーは、相手の効果によってはウェイトしない$/))) {
return [{
type: "cannotWaitGrant",
filter: { kind: "メンバー", ref: m[2], bladeMax: Number(m[1]) },
}];
}
if ((m = s.match(/^自分のステージにいる『([^』]+)』のメンバー(\d+)人をポジションチェンジさせる$/))) {
return [
{ type: "selectMember", filter: { kind: "メンバー", ref: m[1] } },
{ type: "positionChangeSelected" },
];
}
// P-003: position-change a chosen member (051 own / 055 opponent to front).
if ((m = s.match(/^自分のステージにいるメンバー(\d+)人をポジションチェンジさせてもよい$/))) {
return [{
type: "optional",
label: s,
steps: [
{ type: "selectMember", filter: { kind: "メンバー" } },
{ type: "positionChangeSelected" },
],
}];
}
if ((m = s.match(/^自分のステージにいるメンバー(\d+)人をポジションチェンジさせる$/))) {
return [
{ type: "selectMember", filter: { kind: "メンバー" } },
{ type: "positionChangeSelected" },
];
}
if ((m = s.match(/^相手のステージにいるメンバー(\d+)人をこのメンバーの正面のエリアにポジションチェンジさせる$/))) {
return [
{ type: "selectMember", filter: { kind: "メンバー" }, side: "opp" },
{ type: "positionChangeSelected", side: "opp", destination: "frontOfSelf" },
];
}
if (s === "自分と対戦相手は、センターエリアのメンバーを左サイドエリアに、左サイドエリアのメンバーを右サイドエリアに、右サイドエリアのメンバーをセンターエリアに、それぞれ移動させる") {
return [{ type: "rotateStageBoth" }];
}
// --- gain variants ----------------------------------------------------------
if ((m = s.match(/^ライブ終了時まで、そのバトンタッチで登場したメンバーは((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[1] ?? "", "batonEntered");
}
if ((m = s.match(/^ライブ終了時まで、このターンにバトンタッチして登場した『([^』]+)』のメンバー(\d+)人は((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
const hearts = heartTokens(m[3] ?? "");
const blades = bladeTokenCount(m[3] ?? "");
const steps: EffectStep[] = [];
const filter: CardFilter = { kind: "メンバー", ref: m[1] };
if (hearts.some((n) => n > 0)) steps.push({ type: "gainHeart", hearts, target: "batonEntered", filter });
if (blades > 0) steps.push({ type: "gainBlade", count: blades, target: "batonEntered", filter });
return steps;
}
if ((m = s.match(/^ライブ終了時まで、自分のステージにいるこのメンバー以外の『([^』]+)』のメンバー(\d+)人は、?((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
const hearts = heartTokens(m[3] ?? "");
const blades = bladeTokenCount(m[3] ?? "");
const steps: EffectStep[] = [];
const filter: CardFilter = { kind: "メンバー", ref: m[1], excludeSelf: true };
if (hearts.some((n) => n > 0)) steps.push({ type: "gainHeart", hearts, target: "ownMember", filter });
if (blades > 0) steps.push({ type: "gainBlade", count: blades, target: "ownMember", filter });
return steps;
}
if ((m = s.match(/^自分のステージにいるこのメンバー以外の『([^』]+)』のメンバー(\d+)人は、ライブ終了時まで、((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
const hearts = heartTokens(m[3] ?? "");
const blades = bladeTokenCount(m[3] ?? "");
const steps: EffectStep[] = [];
const filter: CardFilter = { kind: "メンバー", ref: m[1], excludeSelf: true };
if (hearts.some((n) => n > 0)) steps.push({ type: "gainHeart", hearts, target: "ownMember", filter });
if (blades > 0) steps.push({ type: "gainBlade", count: blades, target: "ownMember", filter });
return steps;
}
if ((m = s.match(/^ライブ終了時まで、自分のセンターエリアにいるメンバーは、?((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[1] ?? "", "centerRef");
}
if ((m = s.match(/^自分のセンターエリアにいるメンバーは、ライブ終了時まで、((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return gainSteps(m[1] ?? "", "centerRef");
}
// Favorite heart color, two hearts / conditional favorite.
if (s === "ライブ終了時まで、好きなハートの色のハートを2つ得る") {
return [{ type: "gainHeartChoice", colors: [1, 2, 3, 4, 5, 6], count: 2, target: defaultGainTarget(ctx) }];
}
// Member cost delta until live end.
if ((m = s.match(/^ライブ終了時まで、自分のステージにいるメンバー(\d+)人のコストを\+(\d+)する$/))) {
return [
{ type: "selectMember", filter: { kind: "メンバー" } },
{ type: "memberCostDelta", amount: Number(m[2]), target: "selected" },
];
}
if ((m = s.match(/^ライブ終了時まで、このメンバーのコストは、選んだメンバーが元々持つコストより(\d+)低い値に等しくなる$/))) {
return [{ type: "setCostFromSelected", minus: Number(m[1]) }];
}
// --- wait / activate variants ------------------------------------------------
if ((m = s.match(/^相手は、自身のステージにいるアクティブ状態のメンバー(\d+)人をウェイトにする$/))) {
return [{
type: "waitMembers",
side: "opp",
count: Number(m[1]),
filter: { kind: "メンバー", activeOnly: true },
chooser: "opp",
}];
}
if ((m = s.match(/^ウェイト状態のメンバー(\d+)人をアクティブにし、ライブ終了時まで、そのメンバーは((?:\[heart0[0-6]?\]|\[heart0\]|\[ALLハート\]|\[ブレード\])+)を得る$/))) {
return [
{ type: "activateMembers", side: "both", count: Number(m[1]), filter: { kind: "メンバー", waitedOnly: true } },
...gainSteps(m[2] ?? "", "lastSelected"),
];
}
// --- recover variants ---------------------------------------------------------
if ((m = s.match(/^自分の控え室にある(.+?)を(\d+)枚まで好きな順番でデッキの(上|下)に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return [{
type: "recover",
filter,
count: Number(m[2]),
upTo: true,
from: "waiting",
to: m[3] === "上" ? "deckTop" : "deckBottom",
ordered: true,
}];
}
return null;
}
if ((m = s.match(/^自分の控え室にある(.+?)(\d+)枚をデッキの(上|下)に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return [{
type: "recover",
filter,
count: Number(m[2]),
from: "waiting",
to: m[3] === "上" ? "deckTop" : "deckBottom",
ordered: true,
}];
}
return null;
}
// Waiting-count difference mill + recover from milled.
if ((m = s.match(/^自分のデッキの上からカードをその差に等しい枚数控え室に置く$/))) {
return [{ type: "mill", count: { kind: "waitingDiffBelow", base: 8 } }];
}
if ((m = s.match(/^(?:その差に等しい枚数分)?自分のデッキの上からカードを控え室に置く$/))) {
return [{ type: "mill", count: { kind: "waitingDiffBelow", base: 8 } }];
}
if ((m = s.match(/^これにより控え室に置いたカードの中から、(.+?)(\d+)枚をデッキの一番上に置いてもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
return [{
type: "optional",
label: s,
steps: [{ type: "recover", filter, count: Number(m[2]), from: "milled", to: "deckTop" }],
}];
}
return null;
}
// Reveal top / wait by revealed cost / revealed hand to bottom.
if (s === "自分のデッキの一番上のカードを1枚公開する") {
return [{ type: "revealTop" }];
}
if ((m = s.match(/^相手のステージにいる、これにより公開したカードのコスト以下で、かつ元々持つ\[ブレード\]の数が(\d+)つ以下のメンバーをすべてウェイトにする$/))) {
return [{ type: "waitOppByRevealedCost", bladeMax: Number(m[1]) }];
}
if (s === "これにより公開したカードを自分のデッキの一番下に置く") {
return [{ type: "revealedHandToDeckBottom" }];
}
// Opponent optional discard or grant / reveal random hand.
if (s === "相手は手札からライブカードを1枚控え室に置いてもよい") {
return [{ type: "oppDiscardOrGrantScore", amount: 1 }];
}
if ((m = s.match(/^自分の手札を、相手は見ないで(\d+)枚選び公開する$/))) {
return [{ type: "revealRandomHand" }];
}
if ((m = s.match(/^相手の手札を、自分は見ないで(\d+)枚選び公開する$/))) {
return [{ type: "revealOppHandRandom", count: Number(m[1]) }];
}
// Enter from hand into source area + energy under entered.
if ((m = s.match(/^自分の手札から(.+?)を(\d+)枚、このメンバーがいたエリアに登場させる$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return [{ type: "enterFromHand", filter, count: Number(m[2]), area: "sourceArea" }];
return null;
}
// Additional cheer variants.
if ((m = s.match(/^追加で(\d+)枚エールを行う$/)) ||
(m = s.match(/^追加で(\d+)回エールを行う$/))) {
return [{ type: "cheerExtra", count: Number(m[1]) }];
}
if ((m = s.match(/^(\d+)枚追加でエールを行う$/))) {
return [{ type: "cheerExtra", count: Number(m[1]) }];
}
// Score variants without ライブの prefix.
if ((m = s.match(/^スコアを\+(\d+)する$/))) {
return [{ type: "score", amount: Number(m[1]), target: "card" }];
}
if ((m = s.match(/^合計スコアを\+(\d+)する$/))) {
return [{ type: "score", amount: Number(m[1]), target: "total" }];
}
if ((m = s.match(/^合計スコアを-(\d+)する$/))) {
return [{ type: "score", amount: -Number(m[1]), target: "total" }];
}

if (s.includes("、")) {
const parts = s.split("、");
for (let splitAt = 1; splitAt < parts.length; splitAt += 1) {
const leftRaw = parts.slice(0, splitAt).join("、");
const rightRaw = parts.slice(splitAt).join("、");
const left = leftRaw.replace(/引き$/, "引く").replace(/アクティブにし$/, "アクティブにする").replace(/ウェイトにし$/, "ウェイトにする").replace(/置き$/, "置く").replace(/加え$/, "加える").replace(/し$/, "する");
if (left === leftRaw && !/(引く|する|置く|加える)$/.test(leftRaw)) continue;
const leftSteps = parseSentence(left, ctx);
if (!leftSteps) continue;
const rightSteps = parseSentence(rightRaw, ctx);
if (rightSteps) return [...leftSteps, ...rightSteps];
}
}
// --- optional single sentence: 〜してもよい ----------------------------------
if (s.endsWith("してもよい") || s.endsWith("置いてもよい") || s.endsWith("加えてもよい") || s.endsWith("引いてもよい")) {
const inner = parseSentence(s.replace(/してもよい$/, "する").replace(/置いてもよい$/, "置く").replace(/加えてもよい$/, "加える").replace(/引いてもよい$/, "引く"), ctx);
if (inner && inner.length > 0) {
return [{ type: "optional", label: s, steps: inner}];
}
}

return null;
}

/** Filter phrase for stage-member targeting (コスト4以下 / 『X』の / アクティブ状態の …). */
function parseMemberFilter(raw: string): CardFilter | null {
let phrase = raw.trim().replace(/、$/, "");
const filter: CardFilter = { kind: "メンバー"};
if (phrase.includes("このメンバーより少ない数の[ブレード]を持つ")) {
filter.bladeLessThanSelf = true;
phrase = phrase.replace("このメンバーより少ない数の[ブレード]を持つ", "").trim();
}
// P-008: このメンバー以外の / ほかの exclude the source member; a state
// prefix may follow or precede it. No state prefix means members
// already in the target state are still selectable (user ruling).
for (let guard = 0; guard < 3; guard += 1) {
if (phrase.startsWith("このメンバー以外の")) {
filter.excludeSelf = true;
phrase = phrase.replace("このメンバー以外の", "").trim();
} else if (phrase.startsWith("ほかの") || phrase.startsWith("他の")) {
filter.excludeSelf = true;
phrase = phrase.replace(/^(ほかの|他の)/, "").trim();
} else if (phrase.startsWith("アクティブ状態の")) {
filter.activeOnly = true;
phrase = phrase.replace("アクティブ状態の", "").trim();
} else if (phrase.startsWith("ウェイト状態の")) {
filter.waitedOnly = true;
phrase = phrase.replace("ウェイト状態の", "").trim();
} else break;
}
if (!phrase || phrase === "メンバー") return filter;
const parsed = parseFilterPhrase(phrase.endsWith("メンバー")? `${phrase}カード`: phrase);
if (!parsed) return null;
return {...parsed,...filter, kind: "メンバー"};
}

/** Whether a condition reads the cheer-revealed set (P-002). */
function conditionReferencesCheer(condition: AbilityCondition): boolean {
if (condition.type === "all" || condition.type === "any") {
return condition.conditions.some(conditionReferencesCheer);
}
return condition.type.startsWith("cheer");
}

interface EffectParseResult {
steps: EffectStep[];
manualReasons: string[];
}

/**
* Parse an effect body (after cost colon) into steps. Sentences whose shape
* is unknown become explicit manual steps so resolution can hand over to the
* player at exactly that point instead of guessing.
*/
function parseEffectText(rawText: string, ctx: ParseContext): EffectParseResult {
const text = stripReminders(normalize(rawText)).trim();
const manualReasons: string[] = [];
if (!text) return { steps: [], manualReasons};

// Choice: [condition、]以下から1つを選ぶ。・…・…
// A following 「〜場合、代わりに1つ以上を選ぶ。」 changes the pick count:
// when its condition holds, 1 or more distinct options may be chosen
// (the same option cannot be chosen twice, official Q&A Q191).
// Repeat choice: 自分の成功ライブカード置き場にある『REF』のカード1枚に
// つき、以下から1つを選ぶ。同じ選択肢を2回以上選んでもよい。・…・…
const repeatChoiceMatch = text.match(
/^自分の成功ライブカード置き場にある『([^』]+)』のカード(\d+)枚につき、以下から1つを選ぶ。同じ選択肢を2回以上選んでもよい。([\s\S]+)$/,
);
const choiceMatch = repeatChoiceMatch
? null
: text.match(/^(?:(.+?)場合、)?以下から1つを選ぶ。(?:(.+?場合、代わりに\d+つ以上を選ぶ)。)?([\s\S]+)$/);
const choiceOptionsText = repeatChoiceMatch
? repeatChoiceMatch[3] ?? ""
: choiceMatch?.[3] ?? "";
if (repeatChoiceMatch || choiceMatch) {
const optionsText = choiceOptionsText
.trim().split(/。\s*・|\n・|^・/)
.map((o) => o.trim())
.filter(Boolean);
if (optionsText.length >= 2) {
const options = optionsText.map((optionText) => {
const parsed = parseEffectText(optionText, ctx);
const supported = parsed.manualReasons.length === 0;
return {
label: abilityTextLabel(optionText.replace(/。$/, "")),
steps: supported
? parsed.steps
: [{ type: "manual", reason: `選択肢「${abilityTextLabel(optionText)}」は自動処理対象外です`} as EffectStep],
supported,
};
});
let choiceStep: EffectStep = { type: "choice", options};
if (repeatChoiceMatch) {
choiceStep = {
type: "choice",
options,
repeat: { kind: "perSuccess", ref: repeatChoiceMatch[1], divisor: Number(repeatChoiceMatch[2]) },
allowDuplicate: true,
};
return { steps: [choiceStep], manualReasons };
}
if (choiceMatch && choiceMatch[2]) {
const multiText = (choiceMatch[2] ?? "").replace(/場合、代わりに\d+つ以上を選ぶ$/, "");
const multiCondition = parseConditionPhrase(multiText);
if (!multiCondition) {
const reason = `条件「${multiText}」を自動判定できません`;
return { steps: [{ type: "manual", reason }], manualReasons: [reason] };
}
choiceStep = {
type: "choice",
options,
multi: { condition: multiCondition, conditionText: multiText },
};
}
const choiceConditionText = choiceMatch?.[1];
if (choiceConditionText) {
const condition = parseConditionPhrase(choiceConditionText);
if (condition) {
return {
steps: [{ type: "conditional", condition, conditionText: choiceConditionText, steps: [choiceStep]}],
manualReasons,
};
}
manualReasons.push(`条件「${choiceConditionText}」を自動判定できません`);
return {
steps: [{ type: "manual", reason: manualReasons[0]?? "条件を自動判定できません"}],
manualReasons,
};
}
return { steps: [choiceStep], manualReasons};
}
}

const sentences = splitSentences(text);
const steps: EffectStep[] = [];
for (let i = 0; i < sentences.length; i += 1) {
const sentence = sentences[i]?? "";
const next = sentences[i + 1]?? "";

// P-012 (125): 「その後、自分と相手はそれぞれカードをN枚引く」 after a
// conditional both-players keep/shuffle belongs inside that condition —
// when the baton condition fails, neither player draws either. The
// draws also run ability user first.
const bothDrawMatch = sentence.match(
/^その後、自分と相手はそれぞれカードを(\d+)枚引く$/,
);
if (bothDrawMatch && steps.length > 0) {
const prev = steps[steps.length - 1];
if (
prev?.type === "conditional" &&
prev.steps.some((step) => step.type === "keepHandShuffleBottom")
) {
prev.steps.push(
{ type: "draw", count: Number(bothDrawMatch[1]) },
{ type: "draw", count: Number(bothDrawMatch[1]), side: "opp" },
);
continue;
}
}

// P-003 (057): a conditional reveal governs the choose/grant/discard
// sentences that follow it, so an unmet condition means none of them run
// and the ability does not activate at all.
const revealGrantMatch = sentence.match(
/^(.+?)場合、自分のデッキの上からカードを(\d+)枚公開する$/,
);
if (
revealGrantMatch &&
/^自分はそれらの中から「[^」]+」のカードを1枚選ぶ$/.test(next) &&
/^ライブ終了時まで、自分のステージにいる「[^」]+」1人は、これにより選んだカードが持つ色のハートを1つずつ得る$/.test(sentences[i + 2] ?? "") &&
(sentences[i + 3] ?? "") === "公開したカードをすべて控え室に置く"
) {
const condition = parseConditionPhrase(revealGrantMatch[1] ?? "");
const chooseSteps = parseSentence(next, ctx);
const grantSteps = parseSentence(sentences[i + 2] ?? "", ctx);
if (condition && chooseSteps && grantSteps) {
steps.push({
type: "conditional",
condition,
conditionText: revealGrantMatch[1],
steps: [
{ type: "revealDeckCards", count: Number(revealGrantMatch[2]) },
...chooseSteps,
// 対象不在 (no card to choose) skips the grant entirely.
{
type: "conditional",
condition: { type: "previousActionDone" },
steps: grantSteps,
},
{ type: "discardRevealedDeckCards" },
],
});
i += 3;
continue;
}
}
// P-003 (063): それらのメンバーの名前がそれぞれ異なる refers to the
// shared-unit group of the preceding sentence.
const sameUnitNamesMatch = sentence.match(
/^それらのメンバーの名前がそれぞれ異なる場合、(.+)$/,
);
if (sameUnitNamesMatch && steps.length > 0) {
const prev = steps[steps.length - 1];
if (
prev?.type === "conditional" &&
prev.condition.type === "stageSameValue" &&
prev.condition.by === "unit"
) {
const innerParsed = parseEffectText(
(sameUnitNamesMatch[1] ?? "").replace(/^さらに、?/, ""),
ctx,
);
if (innerParsed.manualReasons.length === 0 && innerParsed.steps.length > 0) {
steps.push({
type: "conditional",
condition: { ...prev.condition, distinctNames: true },
conditionText: "それらのメンバーの名前がそれぞれ異なる",
steps: innerParsed.steps,
});
continue;
}
}
}
// P-003 (061): N枚以上多い場合、代わりに… continues the energy-difference
// judgement after そうしたとき; the higher difference replaces the +1.
const energyDiffMoreMatch = sentence.match(
/^(\d+)枚以上多い場合、代わりに(.+)$/,
);
if (energyDiffMoreMatch && steps.length > 0) {
const prev = steps[steps.length - 1];
const prevInner =
prev?.type === "conditional" &&
prev.condition.type === "previousActionDone"
? prev.steps[0]
: undefined;
if (
prev?.type === "conditional" &&
prevInner?.type === "conditional" &&
prevInner.condition.type === "energyDiff"
) {
const innerParsed = parseEffectText(energyDiffMoreMatch[2] ?? "", ctx);
if (innerParsed.manualReasons.length === 0 && innerParsed.steps.length > 0) {
// Keep both difference branches inside the one そうしたとき wrapper:
// the exact-difference branch failing must not cancel the alternative.
prev.steps.push({
type: "conditional",
condition: {
type: "energyDiff",
more: prevInner.condition.more,
min: Number(energyDiffMoreMatch[1]),
},
conditionText: `${energyDiffMoreMatch[1]}枚以上多い`,
steps: innerParsed.steps,
});
continue;
}
}
}


// Select-then-shuffle: the select sentence already encoded the shuffled
// deck-bottom placement, so the shuffle sentence adds nothing.
if (
sentence === "それらをシャッフルし、デッキの一番下に置く" &&
steps[steps.length - 1]?.type === "recover"
) {
continue;
}
// Area swap (若菜四季): choose another own area, move there, occupant swaps back.
if (
/^(?:その後、)?(?:登場したエリア|このメンバーがいるエリア)とは別の自分のエリア1つを選ぶ$/.test(sentence) &&
next === "このメンバーをそのエリアに移動する" &&
(sentences[i + 2] ?? "") === "選んだエリアにメンバーがいる場合、そのメンバーは、このメンバーがいたエリアに移動させる"
) {
steps.push({ type: "positionChangeSelf" });
i += 2;
continue;
}
// Reveal-until choice （高坂穂乃果）: declare live or cost>=N member, then reveal.
const revealChoiceDecl = sentence.match(
/^ライブカードかコスト(\d+)以上のメンバーカードのどちらか1つを選ぶ$/,
);
if (
revealChoiceDecl &&
next === "選んだカードが公開されるまで、自分のデッキの一番上からカードを1枚ずつ公開する" &&
(sentences[i + 2] ?? "") === "そのカードを手札に加え、これにより公開されたほかのすべてのカードを控え室に置く"
) {
steps.push({
type: "choice",
options: [
{
label: "ライブカード",
steps: [{ type: "revealUntil", filter: { kind: "ライブ" } }],
supported: true,
},
{
label: `コスト${revealChoiceDecl[1]}以上のメンバーカード`,
steps: [
{
type: "revealUntil",
filter: { kind: "メンバー", costMin: Number(revealChoiceDecl[1]) },
},
],
supported: true,
},
],
});
i += 2;
continue;
}
// Reveal top branch （朝香果林）: match -> hand + position change; else waiting.
const revealBranchDecl = sentence === "自分のデッキの一番上のカードを公開する"
? next.match(/^公開したカードがコスト(\d+)以下のメンバーカードの場合、公開したカードを手札に加え、このメンバーはポジションチェンジする$/)
: null;
if (
revealBranchDecl &&
(sentences[i + 2] ?? "") === "それ以外の場合、公開したカードを控え室に置く"
) {
const filter: CardFilter = { kind: "メンバー", costMax: Number(revealBranchDecl[1]) };
steps.push(
{ type: "revealDeckCards", count: 1 },
{
type: "conditional",
condition: { type: "lastSet", source: "lastCards", mode: "all", filter },
conditionText: `公開したカードがコスト${revealBranchDecl[1]}以下のメンバーカード`,
steps: [
{ type: "revealedChosenToHand", filter },
{ type: "positionChangeSelf" },
],
},
{ type: "discardRevealedDeckCards" },
);
i += 2;
continue;
}
// P-016 reveal branch （徒町小鈴）: declare a number, reveal the deck
// top. Cost >= declared takes the card to hand; cost <= declared
// gains the tokens. Both branches require a member card, and an
// exact match runs both (user ruling), so the two conditionals are
// independent and read the recorded reveal set. A card no branch
// took returns to the deck top.
const declareNumberBlade = sentence === "数1つを選ぶ" && next === "自分のデッキの一番上のカードを公開する"
? (sentences[i + 3] ?? "").match(/^選んだ数以下の場合、ライブ終了時まで、((?:\[ブレード\])+)を得る$/)
: null;
if (
declareNumberBlade &&
(sentences[i + 2] ?? "") === "公開したカードがメンバーカードで、かつコストが選んだ数以上の場合、公開したカードを手札に加える"
) {
steps.push(
{ type: "declareNumber" },
{ type: "revealDeckCards", count: 1 },
{
type: "conditional",
condition: { type: "revealedMemberCostVsDeclared", relation: "gte" },
conditionText: "公開したカードがメンバーカードで、かつコストが選んだ数以上",
steps: [{ type: "revealedToHand" }],
},
{
type: "conditional",
condition: { type: "revealedMemberCostVsDeclared", relation: "lte" },
conditionText: "選んだ数以下",
steps: gainSteps(declareNumberBlade[1] ?? "", defaultGainTarget(ctx)),
},
{ type: "revealedToDeckTop" },
);
i += 3;
continue;
}
// P-019 （愛♡スクリ～ム！）: ask the opponent 「何が好き？」 and branch
// on the answer. The opponent answers (user ruling): the three
// flavors share one effect, so the choice has the three effect
// groups as its options. Both-players processing runs the ability
// user first, then the opponent (P-012 convention).
if (
sentence === "相手に何が好き？と聞く" &&
next === "回答がチョコミントかストロベリーフレイバーかクッキー＆クリームの場合、自分と相手は手札を1枚控え室に置く" &&
(sentences[i + 2] ?? "") === "回答があなたの場合、自分と相手はカードを1枚引く" &&
(sentences[i + 3] ?? "") === "回答がそれ以外の場合、ライブ終了時まで、自分と相手のステージにいるメンバーは[ブレード]を得る"
) {
steps.push({
type: "choice",
chooser: "opp",
oppQuestion: "aiScream",
options: [
{
label: "チョコミント／ストロベリーフレイバー／クッキー＆クリーム",
steps: [
{ type: "discard", count: 1 },
{ type: "discard", count: 1, side: "opp" },
],
supported: true,
},
{
label: "あなた",
steps: [
{ type: "draw", count: 1 },
{ type: "draw", count: 1, side: "opp" },
],
supported: true,
},
{
label: "それ以外",
steps: [{ type: "gainBlade", count: 1, target: "allMembersBoth" }],
supported: true,
},
],
});
i += 3;
continue;
}
// P-019 （エマ・ヴェルデ）: when the opponent's previous-turn live did
// not succeed, she may ask 「エマパンチ打つ？」. The answer is treated
// as 「お願いします」 (user ruling): asking runs the blade grant to
// every opponent stage member automatically; not asking (or any
// other answer) does nothing.
if (
sentence === "直前のターンに相手がライブをし、それが成功していない場合、相手にエマパンチ打つ？と聞いてもよい" &&
next === "回答がお願いしますの場合、自分は相手にエマパンチする" &&
(sentences[i + 2] ?? "") === "ライブ終了時まで、相手のステージにいるすべてのメンバーは、[ブレード]を得る" &&
(sentences[i + 3] ?? "") === "回答がそれ以外の場合、何もしない"
) {
steps.push({
type: "conditional",
condition: { type: "prevTurnOppLiveFailed" },
conditionText: "直前のターンに相手がライブをし、それが成功していない",
steps: [{
type: "optional",
label: "相手に「エマパンチ打つ？」と聞く（回答は「お願いします」）",
steps: [{ type: "gainBlade", count: 1, target: "allOppMembers" }],
}],
});
i += 3;
continue;
}
// P-019 （鬼塚冬毬）: choose 2 differently-named live cards from the
// own waiting room; the opponent picks one of them and that card goes
// to hand. Fewer than 2 differently-named candidates fizzles the
// whole ability (selectWaitingForOppChoice records nothing then).
if (
sentence === "自分の控え室にある、カード名の異なるライブカードを2枚選ぶ" &&
next === "そうした場合、相手はそれらのカードのうち1枚を選ぶ" &&
(sentences[i + 2] ?? "") === "これにより相手に選ばれたカードを自分の手札に加える"
) {
steps.push(
{ type: "selectWaitingForOppChoice", filter: { kind: "ライブ", distinctNames: true }, count: 2 },
{ type: "oppChosenToHand" },
);
i += 2;
continue;
}
// P-020 (にこぷり♡女子道）: choose an own 「矢澤にこ」, then judge
// hearts / blade / cost independently against every other member on
// both stages; each metric the chosen member strictly exceeds scores
// +1 (ties fail that metric; no other member at all satisfies every
// metric — user ruling).
if (
sentence === "自分のステージにいる「矢澤にこ」1人を選ぶ" &&
next === "自分と相手のステージの中で、そのメンバーが、ほかのすべてのメンバーより多くのハートを持つ場合、このカードのスコアを+1する" &&
(sentences[i + 2] ?? "") === "その後、多くの[ブレード]を持つ場合、コストが高い場合についても同じことを行う"
) {
steps.push(
{ type: "selectMember", filter: { name: "矢澤にこ" } },
{
type: "conditional",
condition: { type: "selectedExceedsAllOthers", metric: "hearts" },
conditionText: "そのメンバーが、ほかのすべてのメンバーより多くのハートを持つ",
steps: [{ type: "score", amount: 1, target: "card" }],
},
{
type: "conditional",
condition: { type: "selectedExceedsAllOthers", metric: "blade" },
conditionText: "そのメンバーが、ほかのすべてのメンバーより多くの[ブレード]を持つ",
steps: [{ type: "score", amount: 1, target: "card" }],
},
{
type: "conditional",
condition: { type: "selectedExceedsAllOthers", metric: "cost" },
conditionText: "そのメンバーが、ほかのすべてのメンバーよりコストが高い",
steps: [{ type: "score", amount: 1, target: "card" }],
},
);
i += 2;
continue;
}
// P-020 (ミア・テイラー): choose an opponent member other than
// 「ミア・テイラー」, then judge three independent matches against
// this member — a shared held-heart color (ALL is not a color and
// never matches), equal current cost, equal original blade — each
// granting this member a blade until live end (user ruling).
if (
sentence === "相手のステージにいる「ミア・テイラー」以外のメンバーを1人選ぶ" &&
next === "そのメンバーが持つハートと、このメンバーが持つハートの中に同じ色のハートがある場合、ライブ終了時まで、[ブレード]を得る" &&
(sentences[i + 2] ?? "") === "それぞれのメンバーのコストが同じ場合、元々の[ブレード]の数が同じ場合についても同じことを行う"
) {
steps.push(
{ type: "selectMember", filter: { excludeName: "ミア・テイラー" }, side: "opp" },
{
type: "conditional",
condition: { type: "selectedSharesColorWithSelf" },
conditionText: "そのメンバーが持つハートと、このメンバーが持つハートの中に同じ色のハートがある",
steps: [{ type: "gainBlade", count: 1, target: "self" }],
},
{
type: "conditional",
condition: { type: "selectedEqualsSelf", metric: "cost" },
conditionText: "それぞれのメンバーのコストが同じ",
steps: [{ type: "gainBlade", count: 1, target: "self" }],
},
{
type: "conditional",
condition: { type: "selectedEqualsSelf", metric: "originalBlade" },
conditionText: "それぞれのメンバーの元々の[ブレード]の数が同じ",
steps: [{ type: "gainBlade", count: 1, target: "self" }],
},
);
i += 2;
continue;
}
// P-020 (Dress Code): put the deck top into the waiting room; when
// that card is a member whose held-heart colors are all covered by
// the own stage members' held-heart colors, this live's required
// hearts drop by one colorless per distinct covered color (user
// ruling: colors count by kind, duplicates once).
if (
sentence === "自分のデッキの一番上のカードを控え室に置く" &&
next === "これにより控え室に置いたカードがメンバーカードの場合、そのメンバーカードが持つハートの色が、自分のステージにいるすべてのメンバーが持つハートの色の中にすべて含まれる場合、その含まれるハートの色1つにつき、このカードの必要ハートを[heart0]減らす"
) {
steps.push(
{ type: "mill", count: 1 },
{
type: "conditional",
condition: { type: "milledMemberColorsCovered" },
conditionText: "控え室に置いたメンバーカードが持つハートの色が、自分のステージにいるすべてのメンバーが持つハートの色の中にすべて含まれる",
steps: [
{
type: "requiredHeartDelta",
hearts: [-1, 0, 0, 0, 0, 0, 0],
side: "self",
countFormula: { kind: "milledMemberColorKinds" },
},
],
},
);
i += 1;
continue;
}
// P-021 (小泉花陽 PL!-pb2-017): move up to N cards from under this
// member into the waiting room; for each card actually placed, the
// player chooses one own 『ref』 stage member and activates or waits
// it. Target and branch are chosen fresh every time and the same
// member may be chosen repeatedly (user ruling).
const underRepeatMatch = sentence.match(
/^このメンバーの下にあるカードを(\d+)枚まで控え室に置いてもよい$/,
);
const underRepeatNext = underRepeatMatch
? next.match(
/^これにより控え室に置いたカード1枚につき、自分のステージにいる『([^』]+)』のメンバー1人をアクティブかウェイトにする$/,
)
: null;
if (underRepeatMatch && underRepeatNext) {
const ref = underRepeatNext[1] ?? "";
steps.push(
{ type: "underToWaiting", count: Number(underRepeatMatch[1]), upTo: true },
{
type: "repeatSteps",
count: { kind: "perLastToWaiting" },
steps: [
{
type: "choice",
options: [
{
label: "アクティブにする",
steps: [
{ type: "activateMembers", side: "self", count: 1, filter: { kind: "メンバー", ref } },
],
supported: true,
},
{
label: "ウェイトにする",
steps: [
{ type: "waitMembers", side: "self", count: 1, filter: { kind: "メンバー", ref } },
],
supported: true,
},
],
},
],
},
);
i += 1;
continue;
}
// P-021 (キセキヒカル PL!S-cl1-012): for each 『ref』 live card in
// the success-live zone, choose up to one same-named live card from
// the waiting room and place them on the deck top in chosen order.
const successMatchDeckTop = sentence.match(
/^自分の成功ライブカード置き場にある『([^』]+)』の各ライブカードにつき、自分の控え室から、それぞれそのカードと同じカード名を持つライブカードを1枚まで選び、それらを好きな順番でデッキの上に置く$/,
);
if (successMatchDeckTop) {
steps.push({ type: "successMatchToDeckTop", ref: successMatchDeckTop[1] ?? "" });
continue;
}
// P-021 (僕たちはひとつの光 PL!-pb2-039): score +N per distinct
// 『ref』 member across the combined set of own stage members and
// own member cards revealed by cheer (still in the resolution area).
const stageCheerDistinctScore = sentence.match(
/^自分のステージのメンバーとエールにより公開された自分のメンバーカードの中にある、名前の異なる『([^』]+)』のメンバー1人につき、このカードのスコアを\+(\d+)する$/,
);
if (stageCheerDistinctScore) {
steps.push({
type: "score",
amount: Number(stageCheerDistinctScore[2]),
target: "card",
countFormula: { kind: "perStageCheerDistinct", ref: stageCheerDistinctScore[1] ?? "" },
});
continue;
}
// P-021 (鬼塚夏美 PL!SP-bp5-009): optionally mill the deck top;
// when a card was placed, gain a blade until live end, and when the
// placed card is a live card, wait this member. The whole procedure
// may then be repeated up to 4 more times, choosing continue / stop
// each time (user rulings). The wait check nests inside the
// そうした場合 gate so a declined or empty mill in a later round
// cannot re-read an earlier round's milled card.
if (
sentence === "自分のデッキの一番上のカードを控え室に置いてもよい" &&
next === "そうした場合、ライブ終了時まで、[ブレード]を得る" &&
(sentences[i + 2] ?? "") === "これにより控え室に置いたカードがライブカードの場合、このメンバーをウェイトにする" &&
(sentences[i + 3] ?? "") === "自分はこの手順をさらに4回まで繰り返してもよい"
) {
const procedure: EffectStep[] = [
{
type: "optional",
label: "自分のデッキの一番上のカードを控え室に置く",
steps: [{ type: "mill", count: 1 }],
},
{
type: "conditional",
condition: { type: "previousActionDone" },
steps: [
{ type: "gainBlade", count: 1, target: "self" },
{
type: "conditional",
condition: { type: "discardedKind", kind: "ライブ" },
conditionText: "これにより控え室に置いたカードがライブカードの場合",
steps: [{ type: "waitSelf" }],
},
],
},
];
steps.push(...procedure, { type: "repeatOptional", remaining: 4, steps: procedure });
i += 3;
continue;
}
// Convert selected hearts + threshold score (Solitude Rain).
const convertDecl = sentence.match(
/^ライブ終了時まで、そのメンバーが持つ(\[heart0[0-6]?\])と(\[heart0[0-6]?\])は、すべて(\[heart0[0-6]?\])になる$/,
);
const convertNext = convertDecl
? next.match(/^これにより(\d+)つ以上のハートが(\[heart0[0-6]?\])になった場合、このカードのスコアを\+(\d+)する$/)
: null;
if (convertDecl && convertNext) {
steps.push({
type: "convertHeartsSelected",
fromColors: [
HEART_TOKEN_INDEX[convertDecl[1] ?? ""] ?? 0,
HEART_TOKEN_INDEX[convertDecl[2] ?? ""] ?? 0,
],
toColor: HEART_TOKEN_INDEX[convertDecl[3] ?? ""] ?? 0,
threshold: Number(convertNext[1]),
scoreAmount: Number(convertNext[3]),
});
i += 1;
continue;
}
// Mari: optional bottom mill, then named card to hand.
const mariMatch = sentence.match(/^それが(「[^」]+」か「[^」]+」)の場合、それを手札に加える$/);
if (mariMatch && steps.length > 0) {
const filter: CardFilter = {
names: [...(mariMatch[1] ?? "").matchAll(/「([^」]+)」/g)].map((x) => x[1] ?? ""),
};
if (filter) {
steps.push({
type: "conditional",
condition: { type: "milledAny", filter },
conditionText: `それが${mariMatch[1]}`,
steps: [{ type: "recover", filter, count: 1, from: "milled", to: "hand" }],
});
continue;
}
}
// Umi: all revealed are one unit -> take a live, rest waiting either way.
const umiMatch = sentence.match(
/^それらがすべて『([^』]+)』のカードの場合、公開したカードの中から『([^』]+)』のライブカードを1枚手札に加え、残りを控え室に置く$/,
);
if (umiMatch && steps.length > 0) {
steps.push(
{
type: "conditional",
condition: {
type: "lastSet",
source: "lastCards",
mode: "all",
filter: { ref: umiMatch[1] },
},
conditionText: `それらがすべて『${umiMatch[1]}』のカード`,
steps: [
{ type: "revealedChosenToHand", filter: { kind: "ライブ", ref: umiMatch[2] } },
],
},
{ type: "discardRevealedDeckCards" },
);
continue;
}
// Peek/search spanning sentences:
// 自分のデッキの上からカードをN枚見る。その中から…。残りを控え室に置く。
const peekDecl =
sentence.match(/^(?:その後、)?自分のデッキの上からカードを(\d+)枚見る$/)??
sentence.match(/^自分のステージにいるほかの『([^』]+)』のメンバー1人につき、自分のデッキの上からカードを(\d+)枚見る$/);
const peekScoreDecl = sentence.match(
/^自分のデッキの上から、自分のライブの合計スコアに(\d+)を足した数に等しい枚数見る$/,
);
const peekHandDecl = sentence.match(
/^自分のデッキの上から、(\d+)から自分の手札の枚数を引いた数に等しい枚数のカードを見る$/,
);
const peekStagePlusDecl = sentence.match(
/^自分のデッキの上から、自分のステージにいるメンバーの数に(\d+)を足した数に等しい枚数見る$/,
);
const peekPerStageRefDecl = sentence.match(
/^自分のステージにいる『([^』]+)』のメンバー1人につき、自分のデッキの上からカードを(\d+)枚見る$/,
);
const peekBottomDecl = sentence.match(/^自分のデッキの下からカードを(\d+)枚見る$/);
const peekTopOneDecl = sentence.match(/^(?:自分の)?デッキの一番上のカードを見る$/);
const peekSelectedHeartDecl = sentence.match(
/^そのメンバーが持つハートの中で、最も数が多い色1つの数と等しい枚数だけ、自分のデッキの上からカードを見る$/,
);
const condPeekDecl = sentence.match(
/^(.+?)場合、(?:自分のデッキの上からカードを|デッキの上のカードを)(\d+)枚見る$/,
);
const peekCondition = condPeekDecl ? parseConditionPhrase(condPeekDecl[1] ?? "") : null;
if (peekDecl || peekScoreDecl || peekHandDecl || peekStagePlusDecl || peekPerStageRefDecl || peekBottomDecl || peekTopOneDecl || peekSelectedHeartDecl || (condPeekDecl && peekCondition)) {
let count: number | CountFormula;
let peekFromBottom = false;
if (peekScoreDecl) {
count = { kind: "scorePlus", plus: Number(peekScoreDecl[1])};
} else if (peekHandDecl) {
count = { kind: "handSizeMinus", base: Number(peekHandDecl[1]) };
} else if (peekStagePlusDecl) {
count = { kind: "stageCountPlus", plus: Number(peekStagePlusDecl[1]) };
} else if (peekPerStageRefDecl) {
count = { kind: "perStageRef", ref: peekPerStageRefDecl[1], divisor: 1 / Number(peekPerStageRefDecl[2]) };
} else if (peekBottomDecl) {
count = Number(peekBottomDecl[1] ?? 0);
peekFromBottom = true;
} else if (peekTopOneDecl) {
count = 1;
} else if (peekSelectedHeartDecl) {
count = { kind: "selectedMemberMaxHeartColor" };
} else if (condPeekDecl && peekCondition) {
count = Number(condPeekDecl[2] ?? 0);
} else if (peekDecl && peekDecl.length === 3) {
count = { kind: "perOtherRef", ref: peekDecl[1], divisor: 1};
// per-other count multiplier is encoded via a wrapper below.
count = {
kind: "perOtherRef",
ref: peekDecl[1],
divisor: 1,
} as CountFormula;
// Store the per-member amount in divisor's reciprocal is confusing;
// use a dedicated encoding: divisor = 1/amount is not integer-safe,
// so encode amount in `plus`-like field via scorePlus is wrong.
// Instead the executor treats perOtherRef with divisor<1 specially.
(count as { divisor?: number}).divisor = 1 / Number(peekDecl[2]);
} else {
count = Number(peekDecl?.[1]?? 0);
}
const pickSentence = next;
let pickMatch: RegExpMatchArray | null;
let consumed = 1;
if ((pickMatch = pickSentence.match(/^その中からカードを(\d+)枚手札に加え、残りを控え室に置く$/))) {
steps.push({ type: "peek", count, action: "search", pickCount: Number(pickMatch[1]), optionalPick: false });
consumed = 2;
} else if ((pickMatch = pickSentence.match(/^その中から(\d+)枚を手札に加え、残りを控え室に置く$/))) {
steps.push({
type: "peek",
count,
action: "search",
pickCount: Number(pickMatch[1]),
optionalPick: false,
});
consumed = 2;
} else if ((pickMatch = pickSentence.match(/^その中から(.+?)を(\d+)枚まで公開して手札に加えてもよい$/))) {
const filter = parseFilterPhrase(pickMatch[1] ?? "");
if (filter) {
steps.push({ type: "peek", count, action: "search", filter, pickCount: Number(pickMatch[2]), optionalPick: true });
consumed = 2;
if ((sentences[i + 2] ?? "") === "残りを控え室に置く") consumed = 3;
}
} else if ((pickMatch = pickSentence.match(/^その中から(.+?)を(\d+)枚公開して手札に加えてもよい$/))) {
const filter = parseFilterPhrase(pickMatch[1]?? "");
if (filter) {
steps.push({
type: "peek",
count,
action: "search",
filter,
pickCount: Number(pickMatch[2]),
optionalPick: true,
});
consumed = 2;
if ((sentences[i + 2]?? "") === "残りを控え室に置く") consumed = 3;
}
} else if ((pickMatch = pickSentence.match(/^その中から(.+?)を(\d+)枚手札に加える$/))) {
const filter = parseFilterPhrase(pickMatch[1]?? "");
if (filter) {
steps.push({
type: "peek",
count,
action: "search",
filter,
pickCount: Number(pickMatch[2]),
optionalPick: false,
});
consumed = 2;
if ((sentences[i + 2]?? "") === "残りを控え室に置く") consumed = 3;
}
} else if (pickSentence === "その中から好きな枚数を好きな順番でデッキの上に置き、残りを控え室に置く") {
steps.push({ type: "peek", count, action: "reorderTop", pickCount: 0, optionalPick: true});
consumed = 2;
} else if ((pickMatch = pickSentence.match(/^その中から(\d+)枚を手札に加える$/))) {
steps.push({
type: "peek",
count,
action: "search",
pickCount: Number(pickMatch[1]),
optionalPick: false,
});
consumed = 2;
if ((sentences[i + 2]?? "") === "残りを控え室に置く") consumed = 3;
}
else if ((pickMatch = pickSentence.match(/^その中から(\d+)枚を手札に加える$/))) {
steps.push({ type: "peek", count, action: "search", pickCount: Number(pickMatch[1]), optionalPick: false });
consumed = 2;
if ((sentences[i + 2] ?? "") === "残りを控え室に置く") consumed = 3;
} else if ((pickMatch = pickSentence.match(/^その中からカードを(\d+)枚手札に加える$/))) {
steps.push({ type: "peek", count, action: "search", pickCount: Number(pickMatch[1]), optionalPick: false });
consumed = 2;
if ((sentences[i + 2] ?? "") === "残りを控え室に置く") consumed = 3;
} else if ((pickMatch = pickSentence.match(/^その中から(\d+)枚まで手札に加える$/))) {
steps.push({ type: "peek", count, action: "search", pickCount: Number(pickMatch[1]), optionalPick: true });
consumed = 2;
if ((sentences[i + 2] ?? "") === "残りを控え室に置く") consumed = 3;
} else if ((pickMatch = pickSentence.match(/^その中から(.+?)を(\d+)枚まで手札に加える$/))) {
const filter = parseFilterPhrase(pickMatch[1] ?? "");
if (filter) {
steps.push({ type: "peek", count, action: "search", filter, pickCount: Number(pickMatch[2]), optionalPick: true });
consumed = 2;
if ((sentences[i + 2] ?? "") === "残りを控え室に置く") consumed = 3;
}
} else if (pickSentence === "その中から好きな枚数を好きな順番でデッキの上に置く") {
steps.push({ type: "peek", count, action: "reorderTop", pickCount: 0, optionalPick: true });
consumed = 2;
if ((sentences[i + 2] ?? "") === "残りを控え室に置く") consumed = 3;
}
else if (pickSentence === "その中から1枚を手札に加え、1枚をデッキの上に置き、1枚を控え室に置く") {
steps.push({ type: "peek", count, action: "handTopWaiting", pickCount: 1, optionalPick: false, fromBottom: peekFromBottom });
consumed = 2;
} else if (pickSentence === "それらを好きな順番でデッキの上に置く" || pickSentence === "その後、それらを好きな順番でデッキの上に置く") {
steps.push({ type: "peek", count, action: "reorderAllTop", pickCount: 0, optionalPick: false, fromBottom: peekFromBottom });
consumed = 2;
} else if (pickSentence === "その中から好きな枚数を好きな順番でデッキの上に置き、残りを好きな順番でデッキの下に置く") {
steps.push({ type: "peek", count, action: "reorderTopBottom", pickCount: 0, optionalPick: true, fromBottom: peekFromBottom });
consumed = 2;
} else if (pickSentence === "その中から好きな枚数を好きな順番でデッキの下に置き、残りを控え室に置く") {
steps.push({ type: "peek", count, action: "reorderTop", pickCount: 0, optionalPick: true, fromBottom: true });
consumed = 2;
} else if ((pickMatch = pickSentence.match(/^その中から1枚を?手札に加え、残りをデッキの上に戻す$/))) {
steps.push({ type: "peek", count, action: "searchRestTop", pickCount: 1, optionalPick: false, fromBottom: peekFromBottom });
consumed = 2;
} else if (pickSentence === "その中から1枚をデッキの一番上に置き、残りを控え室に置く") {
steps.push({ type: "peek", count, action: "topOne", pickCount: 1, optionalPick: false, fromBottom: peekFromBottom });
consumed = 2;
} else if (pickSentence === "その中から1枚までをデッキの上に置き、残りを控え室に置く") {
steps.push({ type: "peek", count, action: "topUpTo", pickCount: 1, optionalPick: true, fromBottom: peekFromBottom });
consumed = 2;
} else if (pickSentence === "その中からメンバーカードを1枚公開し、このメンバーの下に置いてもよい") {
steps.push({ type: "peek", count, action: "searchUnderSelf", filter: { kind: "メンバー" }, pickCount: 1, optionalPick: true, fromBottom: peekFromBottom });
consumed = 2;
if ((sentences[i + 2] ?? "") === "残りを控え室に置く") consumed = 3;
} else if ((pickMatch = pickSentence.match(/^その中から(.+?)を1枚まで公開する$/)) &&
(sentences[i + 2] ?? "") === "そのカードを自分のステージのメンバーのいないエリアに登場させるか、手札に加える") {
const filter = parseFilterPhrase(pickMatch[1] ?? "");
if (filter) {
steps.push({ type: "peek", count, action: "searchEnterOrHand", filter, pickCount: 1, optionalPick: true, fromBottom: peekFromBottom });
consumed = 3;
if ((sentences[i + 3] ?? "") === "残りを控え室に置く") consumed = 4;
}
} else if ((pickMatch = pickSentence.match(/^その中から各グループ名につき1枚ずつ公開し、(\d+)枚まで手札に加えてもよい$/))) {
steps.push({ type: "peek", count, action: "search", filter: { distinctGroups: true }, pickCount: Number(pickMatch[1]), optionalPick: true, fromBottom: peekFromBottom });
consumed = 2;
if ((sentences[i + 2] ?? "") === "残りを控え室に置く") consumed = 3;
} else if (peekTopOneDecl && pickSentence === "それをデッキの一番下に置いてもよい") {
steps.push({ type: "peekTopOptionalBottom" });
consumed = 2;
} else if (pickSentence === "そのカードを控え室に置いてもよい") {
steps.push({ type: "peekTopOptionalWaiting" });
consumed = 2;
}
if (consumed > 1) {
if (peekCondition && condPeekDecl) {
const inner = steps.pop();
if (inner) {
steps.push({
type: "conditional",
condition: peekCondition,
conditionText: condPeekDecl[1],
steps: [inner],
});
}
}
i += consumed - 1;
continue;
}
// Peek without a known follow-up: manual.
const reason = `「${abilityTextLabel(sentence)}」の続きを自動処理できません`;
manualReasons.push(reason);
steps.push({ type: "manual", reason});
continue;
}

// Heart-color choice spanning sentences.
const heartChoiceDecl = sentence.match(
/^((?:\[heart0[0-6]?\]|\[heart0\])(?:か(?:\[heart0[0-6]?\]|\[heart0\]))+)のうち、?1つを選ぶ$/,
);
if (heartChoiceDecl) {
const colors = [...(heartChoiceDecl[1]?? "").matchAll(/\[heart0[0-6]?\]|\[heart0\]/g)].map(
(tok) => HEART_TOKEN_INDEX[tok[0]]?? 0,
);
let handled = false;
let mm: RegExpMatchArray | null;
if (next === "ライブ終了時まで、選んだハートを1つ得る") {
steps.push({
type: "gainHeartChoice",
colors,
count: 1,
target: defaultGainTarget(ctx),
});
handled = true;
} else if (next === "ライブ終了時まで、このメンバーが元々持つハートは選んだハートになる") {
steps.push({
type: "gainHeartChoice",
colors,
count: 1,
target: "self",
setHearts: true,
});
handled = true;
} else if ((mm = next.match(/^ライブ終了時まで、自分の成功ライブカード置き場にあるカード(\d+)枚につき、選んだハートを1つ得る$/))) {
steps.push({
type: "gainHeartChoice",
colors,
count: 1,
target: defaultGainTarget(ctx),
countFormula: { kind: "perSuccess", divisor: Number(mm[1])},
});
handled = true;
}
else if ((mm = next.match(/^ライブ終了時まで、自分のステージにいるこのメンバー以外の『([^』]+)』のメンバー1人は、選んだハートを(\d+)つ得る$/))) {
steps.push({
type: "gainHeartChoice",
colors,
count: Number(mm[2]),
target: "ownMember",
ref: mm[1],
filter: { kind: "メンバー", ref: mm[1], excludeSelf: true },
});
handled = true;
} else if (next === "ライブ終了時まで、自分のステージにいる、このターン中にエリアを移動しているすべてのメンバーは、選んだハートを1つ得る") {
steps.push({ type: "gainHeartChoice", colors, count: 1, target: "movedMembers" });
handled = true;
} else if ((mm = next.match(/^ライブ終了時まで、自分のステージにいるこのターンに登場したメンバーのうち、『([^』]+)』以外のすべてのメンバーは選んだハートを1つ得る$/))) {
steps.push({
type: "gainHeartChoice",
colors,
count: 1,
target: "enteredMembers",
excludeRef: mm[1],
});
handled = true;
} else if ((mm = next.match(/^ライブ終了時まで、自分のステージにいるエネルギーカードが下にある『([^』]+)』のメンバー1人につき、選んだハートを1つ得る$/))) {
steps.push({
type: "gainHeartChoice",
colors,
count: 1,
target: defaultGainTarget(ctx),
countFormula: {
kind: "perStageMembers",
spec: { side: "self", ref: mm[1], underEnergy: true },
},
});
handled = true;
}
if (handled) {
i += 1;
continue;
}
}
const favoriteHeartCount = (sentence === "好きなハートの色を1つ指定する" || sentence === "その後、好きなハートの色を1つ指定する")
? next.match(/^ライブ終了時まで、そのハートを(\d+)つ得る$/)
: null;
if (favoriteHeartCount) {
steps.push({
type: "gainHeartChoice",
colors: [1, 2, 3, 4, 5, 6],
count: Number(favoriteHeartCount[1]),
target: defaultGainTarget(ctx),
});
i += 1;
continue;
}
const favoriteNoColor = (sentence === "好きなハートの色を1つ指定する" || sentence === "その後、好きなハートの色を1つ指定する")
? next.match(/^自分のステージに『([^』]+)』のメンバーが(\d+)人以上おり、かつ、それらのメンバーが持つハートの中にその色のハートがない場合、ライブ終了時まで、そのハートを1つ得る$/)
: null;
if (favoriteNoColor) {
steps.push({
type: "gainHeartChoiceConditionalNoColor",
ref: favoriteNoColor[1] ?? "",
min: Number(favoriteNoColor[2]),
});
i += 1;
continue;
}
const favoriteHeartOther = (sentence === "好きなハートの色を1つ指定する" || sentence === "その後、好きなハートの色を1つ指定する")
? next.match(/^ライブ終了時まで、自分のステージにいるこのメンバー以外の『([^』]+)』のメンバー1人は、そのハートを1つ得る$/)
: null;
if (favoriteHeartOther) {
steps.push({
type: "gainHeartChoice",
colors: [1, 2, 3, 4, 5, 6],
count: 1,
target: "ownMember",
ref: favoriteHeartOther[1],
filter: { kind: "メンバー", ref: favoriteHeartOther[1], excludeSelf: true },
});
i += 1;
continue;
}
// Mill + conditional heart choice (pb2-020 shape):
// 自分のデッキの上からカードを4枚控え室に置く。それらがすべて同じユニット名を
// 持つカードの場合、[heart02]か[heart04]か[heart05]のうち、1つを選ぶ。
// ライブ終了時まで、選んだハートを1つ得る。
// The conditional sentence is handled by parseSentence only when the
// inner part parses; here the inner part is a heart-choice declaration,
// so intercept it.
const condHeartChoice = sentence.match(
/^(.+?)場合、((?:\[heart0[0-6]?\]|\[heart0\])(?:か(?:\[heart0[0-6]?\]|\[heart0\]))+)のうち、?1つを選ぶ$/,
);
const condHeartChoiceMember = condHeartChoice
? next.match(/^ライブ終了時まで、自分のステージにいる『([^』]+)』のメンバー1人は、選んだハートを1つ得る$/)
: null;
if (condHeartChoice && (next === "ライブ終了時まで、選んだハートを1つ得る" || condHeartChoiceMember)) {
const condition = parseConditionPhrase(condHeartChoice[1]?? "");
const colors = [...(condHeartChoice[2]?? "").matchAll(/\[heart0[0-6]?\]|\[heart0\]/g)].map(
(tok) => HEART_TOKEN_INDEX[tok[0]]?? 0,
);
if (condition) {
steps.push({
type: "conditional",
condition,
conditionText: condHeartChoice[1],
steps: [{
type: "gainHeartChoice",
colors,
count: 1,
// P-006 (101): the chosen heart goes to one own 『ref』 member;
// with no such member there is no grant at all.
...(condHeartChoiceMember
? {
target: "ownMember" as const,
ref: condHeartChoiceMember[1],
filter: { kind: "メンバー" as const, ref: condHeartChoiceMember[1] },
}
: { target: defaultGainTarget(ctx) }),
}],
});
i += 1;
continue;
}
}

const condFavoriteHeart = sentence.match(/^(.+?)場合、好きなハートの色を1つ指定する$/);
if (condFavoriteHeart && next === "ライブ終了時まで、そのハートを1つ得る") {
const condition = parseConditionPhrase(condFavoriteHeart[1] ?? "");
if (condition) {
steps.push({ type: "conditional", condition, steps: [{ type: "gainHeartChoice", colors: [1, 2, 3, 4, 5, 6], count: 1, target: defaultGainTarget(ctx) }] });
i += 1;
continue;
}
}
// Member-select declaration: the chosen member is stored in the
// resolution context; following sentences refer to そのメンバー.
const memberSelect =
sentence.match(/^自分のステージにいる『([^』]+)』のメンバー1人を選ぶ$/) ??
sentence.match(/^自分のステージにいるコスト(\d+)以上の『([^』]+)』のメンバー1人を選ぶ$/) ??
sentence.match(/^自分のステージにいるメンバー1人を選ぶ$/);
if (memberSelect) {
const filter: CardFilter = { kind: "メンバー" };
if (memberSelect.length === 3) {
filter.costMin = Number(memberSelect[1]);
filter.ref = memberSelect[2];
} else if (memberSelect[1]) {
filter.ref = memberSelect[1];
}
steps.push({ type: "selectMember", filter });
continue;
}
const enterSelfAndOther = sentence.match(
/^このメンバーと自分のステージにいるほかの『([^』]+)』のメンバー1人を選ぶ$/,
);
if (enterSelfAndOther && next === "それらが持つ【登場】能力それぞれ1つを発動させる") {
steps.push({ type: "triggerEnterSelfAndOther", ref: enterSelfAndOther[1] ?? "" });
i += 1;
continue;
}

// Reveal-until combined sentences.
if (sentence === "ライブカードが公開されるまで、自分のデッキの一番上のカードを公開し続ける" &&
next === "そのライブカードを手札に加え、これにより公開されたほかのすべてのカードを控え室に置く") {
steps.push({ type: "revealUntil", filter: { kind: "ライブ"}});
i += 1;
continue;
}

// Optional action + そうした場合、… (autoLeave discard-recover shape).
// P-006 (115): the optional action itself may carry a condition prefix
// (成功ライブ置き場にカードがある場合、手札を1枚控え室に置いてもよい);
// the whole optional step then runs only when the condition holds, and
// the follow-up only when the card was actually placed.
// P-014 (174): choose a waiting live card, optionally pay energy
// equal to its score, and only then recover that card.
const scoreEnergyMatch = sentence.match(
/^自分の控え室にある(.+?)を1枚選び、そのカードのスコアに等しい数の\[E\]を支払ってもよい$/,
);
if (
scoreEnergyMatch &&
/^そうした場合、その(?:ライブ)?カードを手札に加える$/.test(next)
) {
const filter = parseFilterPhrase(scoreEnergyMatch[1] ?? "");
if (filter) {
steps.push({ type: "recoverByScoreEnergy", filter });
i += 1;
continue;
}
}
if (/もよい$/.test(sentence) && /^そうした場合、/.test(next)) {
const condOptional = sentence.match(/^(.+?)場合、(.+もよい)$/);
const optionalCondition = condOptional
? parseConditionPhrase(condOptional[1] ?? "")
: null;
const optionalText = optionalCondition ? (condOptional?.[2] ?? sentence) : sentence;
// P-009: an optional waiting-room→deck placement is an effect, not a
// cost (161 moves the opponent's cards, which cost payment cannot
// read). そうした場合 then reads whether cards were actually placed:
// declining, or accepting when the specified count cannot be placed,
// does not satisfy it.
const deckPlacement = parseWaitingToDeckSentence(optionalText);
const effectParsed = parseEffectText(next.replace(/^そうした場合、/, ""), ctx);
if (
deckPlacement &&
deckPlacement[0]?.type === "optional" &&
effectParsed.manualReasons.length === 0
) {
const placementSteps: EffectStep[] = [
...deckPlacement,
{
type: "conditional",
condition: { type: "previousActionDone" },
steps: effectParsed.steps,
},
];
steps.push(
optionalCondition
? {
type: "conditional",
condition: optionalCondition,
conditionText: condOptional?.[1],
steps: placementSteps,
}
: placementSteps[0] as EffectStep,
);
if (!optionalCondition) steps.push(placementSteps[1] as EffectStep);
i += 1;
continue;
}
const optionalEffect = parseSentence(optionalText, ctx);
if (
!optionalCondition &&
!parseCostText(optionalText).supported &&
optionalEffect &&
optionalEffect.length > 0 &&
optionalEffect.every((step) => step.type === "optional") &&
effectParsed.manualReasons.length === 0
) {
steps.push(...optionalEffect, {
type: "conditional",
condition: { type: "previousActionDone" },
steps: effectParsed.steps,
});
i += 1;
continue;
}
const costParsed = parseCostText(optionalText);
if (costParsed.supported && effectParsed.manualReasons.length === 0) {
// P-014 (175): an exact discard in this shape must discard the full
// specified number for そうした場合 to hold; a partial discard is
// not performed at all.
for (const costStep of costParsed.steps) {
if (costStep.type === "discard" && !costStep.upTo) costStep.exact = true;
}
const optionalStep: EffectStep = {
type: "optional",
label: abilityTextLabel(sentence),
// そうした場合: the follow-up only runs when the optional action
// actually happened (e.g. a card was really discarded), not merely
// when it was accepted but could not be performed.
steps: [
...costParsed.steps,
{
type: "conditional",
condition: { type: "previousActionDone" },
steps: effectParsed.steps,
},
],
};
steps.push(
optionalCondition
? {
type: "conditional",
condition: optionalCondition,
conditionText: condOptional?.[1],
steps: [optionalStep],
}
: optionalStep,
);
i += 1;
continue;
}
}

// Cap clamp sentence: applies to the previous formula step.
const clampMatch = sentence.match(/^この能力では.*?(\d+)(?:つ|枚)?までしか/);
if (clampMatch) {
const cap = Number(clampMatch[1]);
const applyCap = (list: EffectStep[]): boolean => {
for (let k = list.length - 1; k >= 0; k -= 1) {
const step = list[k];
if (!step) continue;
if (step.type === "conditional" || step.type === "optional") {
if (applyCap(step.steps)) return true;
} else if (step.type === "scorePerSurplus") {
step.cap = cap;
return true;
} else if (
(step.type === "score" || step.type === "gainHeart" || step.type === "gainBlade" ||
step.type === "requiredHeartDelta" || step.type === "cheerExtra") &&
"countFormula" in step && step.countFormula
) {
step.cap = cap;
return true;
} else if (step.type === "cheerExtra" && typeof step.count === "object") {
step.cap = cap;
return true;
}
}
return false;
};
const countCap = /までしか数えない/.test(sentence);
const applyFormulaCap = (list: EffectStep[]): boolean => {
let applied = false;
for (const step of list) {
if (step.type === "conditional" || step.type === "optional") {
applied = applyFormulaCap(step.steps) || applied;
} else if ("countFormula" in step && step.countFormula && step.countFormula.kind === "perUnderMember") {
step.countFormula = { ...step.countFormula, cap };
applied = true;
}
}
return applied;
};
if (!(countCap ? applyFormulaCap(steps) : applyCap(steps))) {
const reason = `上限文「${abilityTextLabel(sentence)}」の対象を特定できません`;
manualReasons.push(reason);
steps.push({ type: "manual", reason });
}
continue;
}

// Bare threshold continuing the previous condition:
// 「成功ライブ…スコアの合計が6以上の場合、…。スコアの合計が9以上の場合、
// さらに…」 / 「…コストが合計20以上の場合、…。30以上の場合、さらに…」
// The omitted subject is the same total as the previous sentence.
const bareScoreMatch = sentence.match(/^スコアの合計が(\d+)以上の場合、(.+)$/);
const bareTotalMatch = sentence.match(/^(\d+)以上の場合、(.+)$/);
if ((bareScoreMatch || bareTotalMatch) && steps.length > 0) {
const prev = steps[steps.length - 1];
let condition: AbilityCondition | null = null;
if (bareScoreMatch && prev?.type === "conditional" && prev.condition.type === "successScore") {
condition = { type: "successScore", min: Number(bareScoreMatch[1]) };
} else if (bareTotalMatch && prev?.type === "conditional" && prev.condition.type === "stageRefCostTotal") {
condition = { ...prev.condition, min: Number(bareTotalMatch[1]) };
}
if (condition) {
const innerParsed = parseEffectText(
(bareScoreMatch?.[2] ?? bareTotalMatch?.[2] ?? "").replace(/^さらに、?/, ""),
ctx,
);
if (innerParsed.manualReasons.length === 0 && innerParsed.steps.length > 0) {
steps.push({
type: "conditional",
condition,
conditionText: bareScoreMatch
? `スコアの合計が${bareScoreMatch[1]}以上ある`
: `${bareTotalMatch?.[1]}以上ある`,
steps: innerParsed.steps,
});
continue;
}
}
}
// Bare kind count / icon continuing the previous condition's set:
// 「…ブレードハートの中に…のうち、3種類以上ある場合、…。6種類以上ある
// 場合、さらに…」 and 「成功ライブカード置き場にある『μ's』のカードの
// 中に、[スコア]を持つカードがある場合、…。[ALLブレード]を持つカードが
// ある場合、…」 — the omitted subject is the same set as before.
const bareKindsMatch = sentence.match(/^(\d+)種類以上ある場合、(.+)$/);
const bareIconMatch = sentence.match(/^\[(スコア|ドロー|ALLブレード)\]を持つカードがある場合、(.+)$/);
if ((bareKindsMatch || bareIconMatch) && steps.length > 0) {
const prev = steps[steps.length - 1];
if (prev?.type === "conditional") {
let condition: AbilityCondition | null = null;
if (bareKindsMatch && prev.condition.type === "cheerBladeHeartKinds") {
condition = { ...prev.condition, min: Number(bareKindsMatch[1]) };
} else if (bareIconMatch && prev.condition.type === "successIconRef") {
condition = {
...prev.condition,
icon: bareIconMatch[1] === "スコア" ? "score" : bareIconMatch[1] === "ドロー" ? "draw" : "allBlade",
min: 1,
max: undefined,
};
}
if (condition) {
const innerParsed = parseEffectText(
(bareKindsMatch?.[2] ?? bareIconMatch?.[2] ?? "").replace(/^さらに、?/, ""),
ctx,
);
if (innerParsed.manualReasons.length === 0 && innerParsed.steps.length > 0) {
steps.push({
type: "conditional",
condition,
conditionText: bareKindsMatch
? `${bareKindsMatch[1]}種類以上ある`
: `[${bareIconMatch?.[1]}]を持つカードがある`,
steps: innerParsed.steps,
});
continue;
}
}
}
}
// Bare filter count continuing the previous cheer-set condition:
// 「エールにより公開された自分のカードの中に、『Aqours』のライブカードが
// ある場合、カードを1枚引く。ブレードハートを持たない『Aqours』の
// メンバーカードが2枚以上ある場合、…」 (047) — the second sentence omits
// the subject and still counts the same cheer-revealed set.
const bareCheerMatch = sentence.match(/^(.+?)が(\d+)枚(以上)?ある場合、(.+)$/);
if (bareCheerMatch && steps.length > 0) {
const prev = steps[steps.length - 1];
const filter = parseFilterPhrase(bareCheerMatch[1] ?? "");
if (
prev?.type === "conditional" &&
conditionReferencesCheer(prev.condition) &&
filter &&
(filter.kind || filter.ref || filter.bladeHeart || filter.bladeHeartColor || filter.icon)
) {
const innerParsed = parseEffectText(bareCheerMatch[4] ?? "", ctx);
if (innerParsed.manualReasons.length === 0 && innerParsed.steps.length > 0) {
// 代わりに: the higher threshold replaces the previous effect instead
// of stacking on it, so cap the previous condition below it.
if (/^代わりに/.test(bareCheerMatch[4] ?? "")) {
const cap = Number(bareCheerMatch[2]) - 1;
if (prev.condition.type === "cheerCards" || prev.condition.type === "cheerRefCount") {
prev.condition.max = cap;
}
}
steps.push({
type: "conditional",
condition: {
type: "cheerCards",
side: "self",
filter,
...(bareCheerMatch[3]
? { min: Number(bareCheerMatch[2]) }
: { exact: Number(bareCheerMatch[2]) }),
},
conditionText: `${bareCheerMatch[1]}が${bareCheerMatch[2]}枚${bareCheerMatch[3] ?? ""}ある`,
steps: innerParsed.steps,
});
continue;
}
}
}
// 「それらが両方ある場合、代わりにスコアを+Nする」 (107): both score
// values present (as separate cards) replaces the either-value effect
// instead of stacking on it, so the previous condition narrows to
// exactly one of the values.
const bothScoresMatch = sentence.match(
/^それらが両方ある場合、代わりに(?:このカードの)?スコアを\+(\d+)する$/,
);
if (bothScoresMatch && steps.length > 0) {
const prev = steps[steps.length - 1];
if (
prev?.type === "conditional" &&
prev.condition.type === "successScoreValues" &&
prev.condition.mode === "any"
) {
const values = prev.condition.values;
prev.condition = { type: "successScoreValues", values, mode: "exactlyOne" };
steps.push({
type: "conditional",
condition: { type: "successScoreValues", values, mode: "both" },
conditionText: "それらが両方ある",
steps: [{ type: "score", amount: Number(bothScoresMatch[1]), target: "card" }],
});
continue;
}
}
// 「さらに、…も…場合、代わりに…」 (090): the stronger condition
// replaces the previous effect instead of stacking on it. Energy-only
// activation gives the first effect; energy and member activation give
// the replacement alone (never both).
const replaceMatch = sentence.match(/^さらに、(.+?)場合、代わりに(.+)$/);
if (replaceMatch && steps.length > 0) {
const prev = steps[steps.length - 1];
const memberCondition = parseConditionPhrase(replaceMatch[1] ?? "");
if (
prev?.type === "conditional" &&
prev.condition.type === "turnHistory" &&
prev.condition.event === "activatedByRef" &&
prev.condition.target === "energy" &&
memberCondition?.type === "turnHistory" &&
memberCondition.event === "activatedByRef" &&
memberCondition.target === "member" &&
memberCondition.ref === prev.condition.ref
) {
const innerParsed = parseEffectText(replaceMatch[2] ?? "", ctx);
if (innerParsed.manualReasons.length === 0 && innerParsed.steps.length > 0) {
const energyCondition = prev.condition;
prev.condition = {
type: "all",
conditions: [energyCondition, { ...memberCondition, negate: true }],
};
steps.push({
type: "conditional",
condition: { type: "all", conditions: [energyCondition, memberCondition] },
conditionText: `${replaceMatch[1]}場合、代わりに`,
steps: innerParsed.steps,
});
continue;
}
}
}
// Bare people count continuing the previous stage-member condition:
// 「…メンバーが1人以上いる場合、カードを1枚引く。2人以上いる場合、
// さらに…」 (075/087) — the second sentence re-tests the same member set
// with the higher threshold and stacks on the first effect.
const barePeopleMatch = sentence.match(/^(\d+)人以上いる場合、(.+)$/);
if (barePeopleMatch && steps.length > 0) {
const prev = steps[steps.length - 1];
if (
prev?.type === "conditional" &&
(prev.condition.type === "stageHeartAboveOriginal" ||
(prev.condition.type === "turnHistory" &&
prev.condition.event === "activatedMembersByRef"))
) {
const innerParsed = parseEffectText(
(barePeopleMatch[2] ?? "").replace(/^さらに、?/, ""),
ctx,
);
if (innerParsed.manualReasons.length === 0 && innerParsed.steps.length > 0) {
steps.push({
type: "conditional",
condition: { ...prev.condition, min: Number(barePeopleMatch[1]) },
conditionText: `${barePeopleMatch[1]}人以上いる`,
steps: innerParsed.steps,
});
continue;
}
}
}
// Bare count continuing the previous count condition:
// 「…が1枚以上ある場合、…。2枚ある場合、さらに…」 (027) /
// 「…が4枚以上ある場合、…。6枚以上ある場合、代わりに…」. The second
// sentence re-tests the same set/filter with the higher threshold; with
// 代わりに it replaces the previous effect, so the previous condition is
// capped below the new threshold instead of stacking.
const bareCountMatch = sentence.match(/^(\d+)枚(以上)?ある場合、(.+)$/);
if (bareCountMatch && steps.length > 0) {
const prev = steps[steps.length - 1];
const prevCondition =
prev?.type === "conditional" ? prev.condition : null;
const inheritable =
prevCondition !== null &&
(prevCondition.type === "lastSet" ||
prevCondition.type === "cheerCards" ||
prevCondition.type === "cheerRefCount" ||
prevCondition.type === "cheerCount" ||
prevCondition.type === "successIconRef" ||
prevCondition.type === "waitingRefCount" ||
prevCondition.type === "successCount");
if (prev?.type === "conditional" && prevCondition && inheritable) {
const threshold = Number(bareCountMatch[1]);
const innerText = bareCountMatch[3] ?? "";
const innerParsed = parseEffectText(
innerText.replace(/^さらに、?/, ""),
ctx,
);
if (innerParsed.manualReasons.length === 0 && innerParsed.steps.length > 0) {
if (/^代わりに/.test(innerText) && "max" in prevCondition) {
(prevCondition as { max?: number }).max = threshold - 1;
}
const condition: AbilityCondition =
prevCondition.type === "lastSet"
? { ...prevCondition, mode: "count", min: threshold, max: undefined, exact: undefined }
: { ...prevCondition, min: threshold, max: undefined };
steps.push({
type: "conditional",
condition,
conditionText: `${bareCountMatch[1]}枚${bareCountMatch[2] ?? ""}ある場合`,
steps: innerParsed.steps,
});
continue;
}
}
}
// そうした場合、…: conditional on the previous action having happened.
const souMatch = sentence.match(/^そうし(?:た場合|たとき)、(.+)$/);
if (souMatch && steps.length > 0) {
const innerText = souMatch[1] ?? "";
if (innerText === "好きなハートの色を1つ指定する") {
const gainMatch = next.match(/^ライブ終了時まで、そのハートを(\d+)つ得る$/);
if (gainMatch) {
steps.push({
type: "conditional",
condition: { type: "previousActionDone" },
steps: [{
type: "gainHeartChoice",
colors: [1, 2, 3, 4, 5, 6],
count: Number(gainMatch[1]),
target: defaultGainTarget(ctx),
}],
});
i += 1;
continue;
}
}
const innerParsed = parseEffectText(innerText, ctx);
if (innerParsed.manualReasons.length === 0 && innerParsed.steps.length > 0) {
steps.push({
type: "conditional",
condition: { type: "previousActionDone" },
steps: innerParsed.steps,
});
continue;
}
}
const parsed = parseSentence(sentence, ctx);
if (parsed) {
// Attach skip-next-active to the preceding wait/energy step.
if ((sentence === "そのメンバーは次のターンのアクティブフェイズにアクティブしない" || sentence === "それは次のターンのアクティブフェイズにアクティブにならない")) {
const prev = steps[steps.length - 1];
if (prev && prev.type === "waitMembers") prev.skipNextActive = true;
else {
const reason = "「次のターンにアクティブしない」対象を特定できません";
manualReasons.push(reason);
steps.push({ type: "manual", reason});
}
continue;
}
if (
sentence === "そのエネルギーカードは、次のターンのアクティブフェイズにアクティブしない" ||
sentence === "それらのエネルギーカードは、次のターンのアクティブフェイズにアクティブしない"
) {
const prev = steps[steps.length - 1];
if (prev && prev.type === "energyPlace") prev.skipNextActive = true;
else {
const reason = "「次のターンにアクティブしない」対象を特定できません";
manualReasons.push(reason);
steps.push({ type: "manual", reason});
}
continue;
}
steps.push(...parsed);
const collectManual = (list: EffectStep[]) => {
for (const step of list) {
if (step.type === "manual") manualReasons.push(step.reason);
else if (step.type === "conditional" || step.type === "optional") collectManual(step.steps);
else if (step.type === "choice") {
for (const option of step.options) collectManual(option.steps);
}
}
};
collectManual(parsed);
} else {
if ((sentence === "そのメンバーは次のターンのアクティブフェイズにアクティブしない" || sentence === "それは次のターンのアクティブフェイズにアクティブにならない") ||
sentence === "そのエネルギーカードは、次のターンのアクティブフェイズにアクティブしない" ||
sentence === "それらのエネルギーカードは、次のターンのアクティブフェイズにアクティブしない") {
const prev = steps[steps.length - 1];
if (prev && (prev.type === "waitMembers" || prev.type === "energyPlace")) {
prev.skipNextActive = true;
continue;
}
}
const reason = `「${abilityTextLabel(sentence)}」は自動処理対象外です`;
manualReasons.push(reason);
steps.push({ type: "manual", reason});
}
}
return { steps, manualReasons};
}

interface CostParseResult {
steps: EffectStep[];
optional: boolean;
supported: boolean;
reason?: string;
}

/** Parse a cost prefix (text before ：) into cost steps. */
function parseCostText(raw: string): CostParseResult {
let text = stripReminders(normalize(raw)).trim();
text = text.replace(/\[ターン\d+回\]/g, "").trim();
const optional = /してもよい|支払ってもよい|置いてもよい|公開してもよい/.test(text);
const steps: EffectStep[] = [];
let rest = text;

const consume = (re: RegExp, make: (m: RegExpMatchArray) => EffectStep | null): boolean => {
const m = rest.match(re);
if (!m) return false;
const step = make(m);
if (!step) return false;
steps.push({...step, isCost: true});
rest = rest.replace(re, "").replace(/^[、,]/, "").trim();
return true;
};

// [E]をNつまで支払ってもよい / [E]を好きな数支払ってもよい: variable
// payment (P-015); the paid count is stored for 支払った[E]につき
// formulas. This must be tried before the fixed [E][E] payment below,
// which would otherwise consume the leading [E] and leave をNつまで…
// unparsed. Zero payment is allowed, so the proportional effect is zero.
const variableEnergy = rest.match(/^\[E\]を(\d+)つまで支払ってもよい/) ??
rest.match(/^\[E\]を好きな数支払ってもよい/);
if (variableEnergy) {
steps.push({
type: "payEnergyVariable",
max: variableEnergy[1] ? Number(variableEnergy[1]) : undefined,
isCost: true,
});
rest = rest.slice(variableEnergy[0].length).replace(/^[、,]/, "").trim();
}
// Energy payment [E][E]（支払ってもよい）.
const energyMatch = rest.match(/^((?:\[E\])+)(?:支払ってもよい)?/);
if (energyMatch) {
const count = (energyMatch[1]?? "").split("[E]").length - 1;
steps.push({ type: "payEnergy", count, isCost: true});
rest = rest.slice((energyMatch[0]?? "").length).replace(/^[、,]/, "").trim();
}

// Split remaining compound costs by 、/し、 boundaries, but keep filter
// phrases intact by trying whole-rest patterns first.
const tryPart = (part: string): EffectStep | null => {
let m: RegExpMatchArray | null;
if (part === "このメンバーをステージから控え室に置く") return { type: "selfToWaiting"};
if (part === "このメンバーをウェイトにする" || part === "このメンバーをウェイトにし" ||
part === "このメンバーをウェイトにしてもよい") {
return { type: "waitSelf"};
}
if (part === "このカードを手札から控え室に置く") return { type: "selfHandToWaiting"};
if ((m = part.match(/^手札にあるメンバーカードを好きな枚数公開する$/))) {
return { type: "revealHandVariable", filter: { kind: "メンバー" } };
}
if ((m = part.match(/^手札のコストが([0-9か]+)のメンバーカードを1枚公開する$/))) {
return { type: "revealHand", filter: { kind: "メンバー", costExactList: (m[1] ?? "").split("か").map(Number) }, count: 1 };
}
if (part === "デッキの一番下のカードを控え室に置いてもよい") {
return { type: "mill", count: 1, from: "bottom" };
}
if ((m = part.match(/^控え室にある(.+?)を(\d+)枚まで好きな順番でデッキの下に置く$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return { type: "recover", filter, count: Number(m[2]), upTo: true, from: "waiting", to: "deckBottom", ordered: true };
}
if ((m = part.match(/^控え室から名前の異なる『([^』]+)』のメンバーカード(\d+)枚を好きな順番でデッキの下に置いてもよい$/))) {
return { type: "recover", filter: { kind: "メンバー", ref: m[1], distinctNames: true }, count: Number(m[2]), from: "waiting", to: "deckBottom", ordered: true };
}
if ((m = part.match(/^控え室にある(.+?)を1枚デッキの一番下に置いてもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return { type: "recover", filter, count: 1, from: "waiting", to: "deckBottom" };
}
if ((m = part.match(/^手札にある(.+?)を(\d+)枚控え室に置いてもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return { type: "discard", count: Number(m[2]), filter };
}
if (part === "このカードを控え室からデッキの一番下に置く") {
return { type: "selfWaitingToDeckBottom"};
}
if ((m = part.match(/^(?:自分の)?エネルギー置き場にあるエネルギー(\d+)枚をこのメンバーの下に置く$/))) {
return { type: "energyUnderSelf", count: Number(m[1]), from: "energyArea" };
}
if (part === "このカードを手札から公開する") return { type: "revealHand", count: 0};
if (part === "手札をすべて公開する") return { type: "revealHand"};
if ((m = part.match(/^手札を(\d+)枚控え室に置く$/)) ||
(m = part.match(/^手札を(\d+)枚控え室に置いてもよい$/))) {
return { type: "discard", count: Number(m[1])};
}
if ((m = part.match(/^手札を(\d+)枚まで控え室に置いてもよい$/))) {
return { type: "discard", count: Number(m[1]), upTo: true};
}
if ((m = part.match(/^手札の同じユニット名を持つカード(\d+)枚を控え室に置いてもよい$/))) {
return { type: "discard", count: Number(m[1]), filter: { sameUnit: true}};
}
if ((m = part.match(/^手札の同じグループ名を持つカード(\d+)枚を控え室に置いてもよい$/))) {
return { type: "discard", count: Number(m[1]), filter: { sameGroup: true}};
}
if ((m = part.match(/^手札の(.+?)を(\d+)枚控え室に置いてもよい$/)) ||
(m = part.match(/^手札の(.+?)を(\d+)枚控え室に置く$/))) {
const filter = parseFilterPhrase(m[1]?? "");
if (filter) return { type: "discard", count: Number(m[2]), filter};
return null;
}
if ((m = part.match(/^手札の(.+?)を(\d+)枚公開してもよい$/)) ||
(m = part.match(/^手札の(.+?)を(\d+)枚公開する$/))) {
const filter = parseFilterPhrase(m[1]?? "");
if (filter) return { type: "revealHand", filter, count: Number(m[2])};
return null;
}
if ((m = part.match(/^名前の異なる『([^』]+)』のメンバー(\d+)人をウェイトにしてもよい$/))) {
return {
type: "waitMembers",
side: "self",
count: Number(m[2]),
filter: { kind: "メンバー", ref: m[1], distinctNames: true, activeOnly: true},
};
}
if ((m = part.match(/^『([^』]+)』のメンバー(\d+)人をウェイトにしてもよい$/))) {
return {
type: "waitMembers",
side: "self",
count: Number(m[2]),
filter: { kind: "メンバー", ref: m[1], activeOnly: true},
};
}
if ((m = part.match(/^メンバーを(\d+)人までウェイトにしてもよい$/)) ||
(m = part.match(/^メンバー(\d+)人をウェイトにしてもよい$/))) {
return {
type: "waitMembers",
side: "self",
count: Number(m[1]),
upTo: part.includes("まで"),
filter: { kind: "メンバー", activeOnly: true},
};
}
if ((m = part.match(/^このメンバー以外の『([^』]+)』のメンバー(\d+)人をウェイトにする$/))) {
return {
type: "waitMembers",
side: "self",
count: Number(m[2]),
excludeSelf: true,
filter: { kind: "メンバー", ref: m[1], activeOnly: true},
};
}
if ((m = part.match(/^控え室にある(.+?)(\d+)枚を好きな順番でデッキの(?:一番)?(上|下)に置いてもよい$/)) ||
(m = part.match(/^控え室にある(.+?)(\d+)枚を好きな順番でデッキの(?:一番)?(上|下)に置く$/))) {
const filter = parseFilterPhrase(m[1]?? "");
if (filter) {
return {
type: "recover",
filter,
count: Number(m[2]),
from: "waiting",
to: m[3] === "上"? "deckTop": "deckBottom",
ordered: true,
};
}
return null;
}
if ((m = part.match(/^エネルギー置き場にあるエネルギー(\d+)枚をエネルギーデッキに置いてもよい$/)) ||
(m = part.match(/^エネルギー(\d+)枚をエネルギーデッキに置く$/))) {
return { type: "energyReturn", count: Number(m[1])};
}
if ((m = part.match(/^手札の(.+?)を(\d+)枚公開し、デッキの一番下に置いてもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return { type: "handToDeckBottom", count: Number(m[2]), filter };
return null;
}
if ((m = part.match(/^手札の((?:「[^」]+」と?)+)を、好きな(?:組み合わせで合計|枚数)(\d+)?枚?、?控え室に置いてもよい$/))) {
const names = [...(m[1] ?? "").matchAll(/「([^」]+)」/g)].map((n) => n[1] ?? "");
return { type: "discard", count: m[2] ? Number(m[2]) : 99, upTo: true, filter: { names } };
}
if ((m = part.match(/^自分の控え室にある((?:「[^」]+」と?)+)を、合計(\d+)枚をシャッフルしてデッキの一番下に置く$/))) {
const names = [...(m[1] ?? "").matchAll(/「([^」]+)」/g)].map((n) => n[1] ?? "");
return { type: "recover", filter: { names }, count: Number(m[2]), from: "waiting", to: "deckBottom", shuffle: true };
}
if ((m = part.match(/^デッキの上からカードを(\d+)枚控え室に置く$/))) {
return { type: "mill", count: Number(m[1]), from: "top"};
}
if (part === "手札をすべて控え室に置いてもよい" || part === "手札をすべて控え室に置く") {
return { type: "discardAllHand" };
}
if ((m = part.match(/^手札の(.+?)を(\d+)枚まで控え室に置いてもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return { type: "discard", count: Number(m[2]), upTo: true, filter };
return null;
}
if ((m = part.match(/^手札を(\d+)枚デッキの一番下に置いてもよい$/)) ||
(m = part.match(/^手札を(\d+)枚デッキの一番下に置く$/))) {
return { type: "handToDeckBottom", count: Number(m[1]) };
}
if ((m = part.match(/^手札の(.+?)を(\d+)枚デッキの一番下に置いてもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return { type: "handToDeckBottom", count: Number(m[2]), filter };
return null;
}
if ((m = part.match(/^手札の(.+?)(\d+)枚を公開する$/)) ||
(m = part.match(/^手札の(.+?)(\d+)枚を公開してもよい$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) return { type: "revealHand", filter, count: Number(m[2]) };
return null;
}
if ((m = part.match(/^メンバー(\d+)人をウェイトに(?:する|し|してもよい)$/))) {
return {
type: "waitMembers",
side: "self",
count: Number(m[1]),
filter: { kind: "メンバー", activeOnly: true },
};
}
if ((m = part.match(/^『([^』]+)』のメンバーを(\d+)人までウェイトにしてもよい$/))) {
return {
type: "waitMembers",
side: "self",
count: Number(m[2]),
upTo: true,
filter: { kind: "メンバー", ref: m[1], activeOnly: true },
};
}
if ((m = part.match(/^『([^』]+)』のメンバー(\d+)人をウェイトにする$/))) {
return {
type: "waitMembers",
side: "self",
count: Number(m[2]),
filter: { kind: "メンバー", ref: m[1], activeOnly: true },
};
}
if ((m = part.match(/^「([^」]+)」以外の『([^』]+)』のメンバー(\d+)人をステージから控え室に置いてもよい$/))) {
return {
type: "memberToWaiting",
count: Number(m[3]),
filter: { kind: "メンバー", ref: m[2], excludeName: m[1] },
};
}
if ((m = part.match(/^『([^』]+)』のメンバー(\d+)人をステージから控え室に置いてもよい$/))) {
return {
type: "memberToWaiting",
count: Number(m[2]),
filter: { kind: "メンバー", ref: m[1] },
};
}
if ((m = part.match(/^エネルギー置き場にあるエネルギー(\d+)枚をエネルギーデッキに置く$/))) {
return { type: "energyReturn", count: Number(m[1]) };
}
return null;
};

if (rest) {
// Alternative cost: Aか、B（どちらか一方を必ず支払う）。
const altMatch = rest.match(/^(.+?)か、(.+)$/);
if (altMatch && steps.length === 0) {
const left = tryPart(altMatch[1] ?? "");
const right = tryPart(altMatch[2] ?? "");
if (left && right) {
steps.push({
type: "choice",
isCost: true,
options: [
{ label: abilityTextLabel(altMatch[1] ?? ""), steps: [{ ...left, isCost: true }], supported: true },
{ label: abilityTextLabel(altMatch[2] ?? ""), steps: [{ ...right, isCost: true }], supported: true },
],
});
rest = "";
}
}
// [E][E]支払うか手札をN枚控え室に置いてもよい: energy was consumed above,
// leaving 支払うか… in rest.
const energyAlt = rest.match(/^支払うか(.+)$/);
if (energyAlt && steps.length === 1 && steps[0]?.type === "payEnergy") {
const right = tryPart(energyAlt[1] ?? "");
const energyStep = steps[0];
if (right && energyStep) {
steps[0] = {
type: "choice",
isCost: true,
options: [
{ label: `⚡エネルギーを${energyStep.count}枚支払う`, steps: [energyStep], supported: true },
{ label: abilityTextLabel(energyAlt[1] ?? ""), steps: [{ ...right, isCost: true }], supported: true },
],
};
rest = "";
}
}
// Whole-rest first (filters may contain 、).
const whole = rest ? tryPart(rest) : null;
if (whole) {
steps.push({...whole, isCost: true});
rest = "";
} else {
const parts = rest.split(/、|し、/).map((p) => p.trim()).filter(Boolean);
// Re-join a leading このメンバーをウェイトにし fragment.
const normalizedParts: string[] = [];
for (const part of parts) {
if (part === "このメンバーをウェイトに") normalizedParts.push("このメンバーをウェイトにする");
else normalizedParts.push(part);
}
for (const part of normalizedParts) {
const step = tryPart(part)?? tryPart(`${part}する`)?? tryPart(part.replace(/し$/, "する"));
if (!step) {
return {
steps: [],
optional,
supported: false,
reason: `コスト「${abilityTextLabel(part)}」は自動処理対象外です`,
};
}
steps.push({...step, isCost: true});
}
rest = "";
}
}
void consume;
return { steps, optional, supported: true};
}

const TRIGGER_BY_BRACKET: Record<string, AbilityTrigger> = {
"登場": "enter",
"ライブ開始時": "liveStart",
"ライブ成功時": "liveSuccess",
"起動": "activated",
"自動": "autoOther",
"常時": "constant",
};

/** Attach the いつ / 条件 / コスト / 命令 classification to a parsed ability. */
function finalizeAbility(ability: ParsedAbility): ParsedAbility {
const when = ability.triggers.map((t) => TRIGGER_LABELS[t]);
if (ability.triggerText) when.push(ability.triggerText);
if (when.length === 0) when.push(ability.supported ? "注記（基本ルールで処理）" : "種別不明");
const condition: string[] = [];
if (ability.position) {
condition.push(
ability.position === "center" ? "センターエリアにいる場合"
: ability.position === "left" ? "左サイドエリアにいる場合"
: ability.position === "right" ? "右サイドエリアにいる場合"
: "サイドエリアにいる場合",
);
}
if (ability.oncePerTurn) condition.push(`ターン${ability.oncePerTurn}回まで`);
if (ability.activationZone === "hand") condition.push("このカードが手札にある場合のみ起動できる");
if (ability.activationZone === "waiting") condition.push("このカードが控え室にある場合のみ起動できる");
if (ability.activationConditionText) condition.push(ability.activationConditionText);
if (ability.costConditionText) condition.push(ability.costConditionText);
const walk = (steps: EffectStep[]) => {
for (const step of steps) {
if (step.type === "conditional") {
if (step.conditionText && !condition.includes(step.conditionText)) {
condition.push(step.conditionText);
}
walk(step.steps);
} else if (step.type === "optional") {
walk(step.steps);
} else if (step.type === "choice") {
for (const option of step.options) walk(option.steps);
}
}
};
walk(ability.steps);
const conditionSupported = !(
ability.manualReason &&
/条件.*自動判定できません|コスト軽減条件|誘発条件は/.test(ability.manualReason)
);
if (!conditionSupported && ability.manualReason && condition.length === 0) {
condition.push(ability.manualReason);
}
const commands = ability.constantEffects
? ability.constantEffects.map(constantEffectLabel)
: ability.steps.map(effectStepLabel);
if (commands.length === 0 && ability.effectText) {
commands.push(abilityTextLabel(ability.effectText.replace(/。$/, "")));
}
return {
...ability,
classification: {
when,
condition,
conditionSupported,
cost: ability.costText ? abilityTextLabel(ability.costText) : null,
costOptional: ability.optionalCost,
commands,
status: ability.supported ? "auto" : ability.partial ? "partial" : "manual",
},
};
}

const TOKENS = "(?:\\[heart0[0-6]?\\]|\\[heart0\\]|\\[ALLハート\\]|\\[ブレード\\])+";

function constantGain(
tokensText: string,
opts: {
condition?: AbilityCondition;
countFormula?: CountFormula;
target?: Extract<ConstantEffect, { kind: "gain" }>["target"];
ref?: string;
zone?: "stage" | "success";
sign?: 1 | -1;
},
): ConstantEffect {
const sign = opts.sign ?? 1;
return {
kind: "gain",
hearts: heartTokens(tokensText).map((n) => n * sign),
blade: bladeTokenCount(tokensText) * sign,
condition: opts.condition,
countFormula: opts.countFormula,
target: opts.target ?? "self",
ref: opts.ref,
zone: opts.zone ?? "stage",
};
}

/**
 * Parse a 【常時】 body into structured constant effects. Every sentence
 * must parse; anything unknown returns null so the ability stays manual
 * assist instead of being half-applied.
 */
function parseConstantAbility(rawBody: string, card: AbilityCardLike): ConstantEffect[] | null {
const body = stripReminders(normalize(rawBody)).trim();
if (!body) return null;
const sentences = splitSentences(body);
const effects: ConstantEffect[] = [];
let lastCondition: AbilityCondition | undefined;
for (const rawSentence of sentences) {
const s = rawSentence.replace(/\s*(?=\[)/g, "").replace(/(?<=\])\s+/g, "").trim();
let m: RegExpMatchArray | null;
if (s === "この効果は重複しない") {
const prev = effects[effects.length - 1];
if (prev && (prev.kind === "score" || prev.kind === "requiredHeart" || prev.kind === "playCostReduction")) {
prev.nonStacking = true;
continue;
}
return null;
}
// --- special flags ---------------------------------------------------
if (/^すべての領域にあるこのカードは(.+)として扱う$/.test(s)) {
const refs = [...s.matchAll(/『([^』]+)』/g)].map((r) => r[1] ?? "");
if (refs.length === 0) return null;
effects.push({ kind: "treatAs", refs });
continue;
}
if (s === "このカードのプレイに際し、2人のメンバーとバトンタッチしてもよい") {
effects.push({ kind: "doubleBaton" });
continue;
}
if (s === "このメンバーはバトンタッチで控え室に置けない") {
effects.push({ kind: "cannotBaton" });
continue;
}
if ((m = s.match(/^このメンバーは『([^』]+)』以外のメンバーカードとのバトンタッチで控え室に置けない$/))) {
effects.push({ kind: "cannotBaton", ref: m[1] });
continue;
}
if (s === "自分のステージにほかのメンバーがいない場合、自分はライブできない") {
effects.push({ kind: "cannotLiveAlone" });
continue;
}
if (s === "このカードは成功ライブカード置き場に置くことができない") {
effects.push({ kind: "cannotSuccess" });
continue;
}
if ((m = s.match(/^このカードを成功ライブカード置き場に置く場合、代わりに自分の控え室にある『([^』]+)』のライブカードを1枚置いてもよい$/))) {
effects.push({ kind: "altSuccessFromWaiting", ref: m[1] ?? "" });
continue;
}
if (s === "このメンバーは自分のアクティブフェイズにアクティブにしない") {
effects.push({ kind: "noActivePhaseSelf" });
continue;
}
if (s === "相手のステージにいるメンバーはアクティブフェイズにアクティブにならない") {
effects.push({ kind: "oppNoActivePhase" });
continue;
}
if (s === "自分のエールは、デッキの上から行う代わりにデッキの下から行う") {
effects.push({ kind: "cheerFromBottom" });
continue;
}
if (s === "自分のステージにいるメンバーが持つ【ライブ開始時】能力は発動しない") {
effects.push({ kind: "negateLiveStart" });
continue;
}
if ((m = s.match(/^自分のステージに『([^』]+)』のメンバーがいないかぎり、このカードをプレイできない$/))) {
effects.push({ kind: "cannotPlayUnlessRef", ref: m[1] ?? "" });
continue;
}
if ((m = s.match(/^自分のステージにアクティブ状態の「([^」]+)」がいるかぎり、自分と相手のステージにいるコスト(\d+)以下のメンバーの【起動】能力は起動できない$/))) {
effects.push({ kind: "activatedLock", costMax: Number(m[2]), condition: { type: "stageActiveName", name: m[1] ?? "" } });
continue;
}
if ((m = s.match(/^自分のステージに「([^」]+)」がいるかぎり、このメンバーは、相手のカードの効果によってはウェイトしない$/))) {
effects.push({ kind: "cannotWaitByOpp", condition: { type: "stageNames", names: [m[1] ?? ""], mode: "any" } });
continue;
}
if (s === "自分のステージにいる『μ's』のメンバーは、「【常時】ウェイト状態のこのメンバーが『μ's』のメンバーとバトンタッチするときに減る値は、このメンバーのコストに1足した値に等しくなる。」を得る") {
effects.push({ kind: "batonReductionBonus", ref: "μ's" });
continue;
}
if ((m = s.match(/^このメンバーの正面のエリアには、元々持つハートの数が(\d+)つ以下のメンバーは、ウェイト状態で登場する$/))) {
effects.push({ kind: "frontWaitedEnter", heartTotalMax: Number(m[1]) });
continue;
}
if ((m = s.match(/^このカードが自分の成功ライブカード置き場にあるかぎり、自分の『([^』]+)』のカードの効果によって、自分の成功ライブカード置き場にあるカードの枚数を数えるとき、このカードは2枚として扱う$/))) {
effects.push({ kind: "successCountDouble", ref: m[1] ?? "" });
continue;
}
if ((m = s.match(/^自分のカードの効果によって成功ライブカード置き場にあるライブカードのスコアの合計を参照するとき、自分の成功ライブカード置き場にカードがあるかぎり、その合計の値を\+(\d+)する$/))) {
effects.push({ kind: "successScoreRefBonus", amount: Number(m[1]), condition: { type: "successCount", min: 1 } });
continue;
}
// --- under-member ability grants --------------------------------------
if ((m = s.match(/^このメンバーは、このメンバーの下に置かれている(.+?)が持つ((?:【[^】]+】能力と?)+)をすべて得る$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
const timings: Array<"activated" | "liveStart" | "liveSuccess"> = [];
if ((m[2] ?? "").includes("【起動】")) timings.push("activated");
if ((m[2] ?? "").includes("【ライブ開始時】")) timings.push("liveStart");
if ((m[2] ?? "").includes("【ライブ成功時】")) timings.push("liveSuccess");
if (!filter || timings.length === 0) return null;
effects.push({ kind: "underGrant", timings, filter });
continue;
}
// --- optional play-time cost ------------------------------------------
if (s === "このカードをプレイする際、自分の控え室にあるすべてのメンバーカードをシャッフルし、デッキの下に置いてもよい") {
effects.push({ kind: "optionalPlayCost", mode: "shuffleWaitingMembers", amount: 2 });
continue;
}
// P-022 （南 ことり): wait N differently-named 『ref』 members on your
// own stage when playing this card; the reduction follows in the next
// sentence. Already-waited members cannot be chosen (user ruling);
// a member leaving by this play's baton touch may be chosen (Q320).
if ((m = s.match(/^このカードをプレイする際、自分のステージにいる名前の異なる『([^』]+)』のメンバーを(\d+)人ウェイトにしてもよい$/))) {
effects.push({
kind: "optionalPlayCost",
mode: "waitDistinctRef",
ref: m[1] ?? "",
count: Number(m[2]),
});
continue;
}
if ((m = s.match(/^そうしたとき、このカードのコストは(\d+)減る$/))) {
const prev = effects[effects.length - 1];
if (prev?.kind === "optionalPlayCost") {
if (prev.amount === undefined) prev.amount = Number(m[1]);
continue;
}
return null;
}
if ((m = s.match(/^このカードのプレイに際し、自分の手札から((?:「[^」]+」と)+「[^」]+」)のメンバーカードをそれぞれ1枚ずつ控え室に置いてもよい$/))) {
const names = [...(m[1] ?? "").matchAll(/「([^」]+)」/g)].map((r) => r[1] ?? "");
effects.push({ kind: "optionalPlayCost", mode: "discardNamed", names, costSet: 10 });
continue;
}
if (s === "そうしたとき、このカードのコストは10になる") {
const prev = effects[effects.length - 1];
if (prev?.kind === "optionalPlayCost") continue;
return null;
}
// --- granted abilities under a condition -------------------------------
if ((m = s.match(/^(.+?)場合、「【常時】ライブの合計スコアを\+(\d+)する。」を得る$/))) {
const condition = parseConditionPhrase(m[1] ?? "");
if (!condition) return null;
lastCondition = condition;
effects.push({ kind: "score", amount: Number(m[2]), condition, zone: "stage" });
continue;
}
if ((m = s.match(/^(.+?)場合、「【ライブ成功時】([\s\S]+)」を得る$/))) {
const condition = parseConditionPhrase(m[1] ?? "");
if (!condition) return null;
const parsed = parseEffectText(m[2] ?? "", { sourceKind: card.kind });
if (parsed.manualReasons.length > 0) return null;
lastCondition = condition;
effects.push({
kind: "grantLiveSuccess",
steps: parsed.steps,
label: abilityTextLabel(m[2] ?? ""),
condition,
});
continue;
}
// --- per-X gains --------------------------------------------------------
const perPatterns: Array<[RegExp, (mm: RegExpMatchArray) => CountFormula | null]> = [
[/^自分のステージにいるほかの『([^』]+)』のメンバー1人につき、/, (mm) => ({ kind: "perOtherRef", ref: mm[1] })],
[/^自分のステージにいるこのメンバー以外の『([^』]+)』のメンバー1人につき、/, (mm) => ({ kind: "perOtherRef", ref: mm[1] })],
[/^相手のステージにいるウェイト状態のメンバー1人につき、/, () => ({ kind: "perOppWaited" })],
[/^自分の成功ライブカード置き場にあるカード1枚につき、/, () => ({ kind: "perSuccess" })],
[/^自分の成功ライブカード置き場にある『([^』]+)』のカード1枚につき、/, (mm) => ({ kind: "perSuccess", ref: mm[1] })],
[/^自分の成功ライブカード置き場にある\[スコア\]を持つ『([^』]+)』のカード1枚につき、/, (mm) => ({ kind: "perSuccessIconRef", ref: mm[1] ?? "", icon: "score" })],
[/^このメンバーの下にあるエネルギーカード1枚につき、/, () => ({ kind: "perUnderEnergy" })],
[/^このメンバーの下に置かれている『([^』]+)』のメンバーカード1枚につき、/, (mm) => ({ kind: "perUnderMember", ref: mm[1] })],
[/^このメンバーの下に置かれているメンバーカード1枚につき、/, () => ({ kind: "perUnderMember" })],
[/^このメンバーの下にある『([^』]+)』のメンバーカード1枚につき、/, (mm) => ({ kind: "perUnderMember", ref: mm[1] })],
[/^このメンバーの下にあるメンバーカード1枚につき、/, () => ({ kind: "perUnderMember" })],
[/^自分のステージにいるコスト(\d+)以上の『([^』]+)』以外のメンバー1人につき、/, (mm) => ({ kind: "perStageFilter", filter: { kind: "メンバー", costMin: Number(mm[1]), excludeRef: mm[2] } })],
[/^このメンバーのコスト(\d+)につき、/, (mm) => ({ kind: "perOwnCost", divisor: Number(mm[1]) })],
[/^自分の成功ライブカード置き場にあるカードのスコアの合計(\d+)につき、/, (mm) => ({ kind: "perSuccessScore", divisor: Number(mm[1]) })],
];
let perHandled = false;
for (const [pattern, make] of perPatterns) {
const pm = s.match(pattern);
if (!pm) continue;
const formula = make(pm);
const rest = s.slice(pm[0].length);
let gm: RegExpMatchArray | null;
if (formula && (gm = rest.match(new RegExp(`^(${TOKENS})を得る$`)))) {
effects.push(constantGain(gm[1] ?? "", { countFormula: formula }));
perHandled = true;
} else if (formula && (gm = rest.match(/^ステージにいるこのメンバーのコストを\+(\d+)する$/))) {
effects.push({ kind: "stageCost", amount: Number(gm[1]), countFormula: formula });
perHandled = true;
} else if (formula && (gm = rest.match(/^このメンバーのコストを\+(\d+)する$/))) {
effects.push({ kind: "stageCost", amount: Number(gm[1]), countFormula: formula });
perHandled = true;
} else if (formula && (gm = rest.match(new RegExp(`^このメンバーのコストを\\+(\\d+)し、(${TOKENS})を得る$`)))) {
effects.push({ kind: "stageCost", amount: Number(gm[1]), countFormula: formula });
effects.push(constantGain(gm[2] ?? "", { countFormula: formula }));
perHandled = true;
}
break;
}
if (perHandled) continue;
if ((m = s.match(/^このメンバーの下に置かれているコストの異なるメンバーカード1枚につき、このメンバーのコストを\+(\d+)し、(.+)を得る$/))) {
const formula: CountFormula = { kind: "perUnderDistinctCost" };
effects.push({ kind: "stageCost", amount: Number(m[1]), countFormula: formula });
effects.push(constantGain(m[2] ?? "", { countFormula: formula }));
continue;
}
// Difference gains.
if ((m = s.match(/^相手の成功ライブカード置き場にあるカードの枚数が自分より多いかぎり、その差に等しい数の\[ブレード\]を得る$/))) {
effects.push(constantGain("[ブレード]", { countFormula: { kind: "successDiff" } }));
continue;
}
if ((m = s.match(/^自分のエネルギーが(\d+)枚より多いかぎり、その差に等しい数の(.+)を得る$/))) {
effects.push(constantGain(m[2] ?? "", { countFormula: { kind: "energyDiffAbove", base: Number(m[1]) } }));
continue;
}
if ((m = s.match(/^自分の手札が(\d+)枚より少ないかぎり、その差に等しい数の\[ブレード\]を得る$/))) {
effects.push(constantGain("[ブレード]", { countFormula: { kind: "handDiffBelow", base: Number(m[1]) } }));
continue;
}
// 桜内梨子: blade equal to waited side-area ref members' blade total.
if ((m = s.match(/^(.+?)かぎり、自分のステージの右サイドエリアと左サイドエリアにいるウェイト状態の『([^』]+)』のメンバーが持つ\[ブレード\]の合計に等しい数の\[ブレード\]を得る$/))) {
const condition = parseConditionPhrase(m[1] ?? "");
if (!condition) return null;
lastCondition = condition;
effects.push(constantGain("[ブレード]", { condition, countFormula: { kind: "sideWaitedBladeSumRef", ref: m[2] ?? "" } }));
continue;
}
// --- hand / play cost ---------------------------------------------------
if ((m = s.match(/^手札にあるこのメンバーカードのコストは、このカード以外の自分の手札1枚につき、(\d+)少なくなる$/))) {
effects.push({ kind: "handCost", amount: -Number(m[1]), countFormula: { kind: "perHandOther" } });
continue;
}
if ((m = s.match(/^手札にあるこのメンバーカードのコストは、自分のステージにいる『([^』]+)』のメンバー1人につき、(\d+)少なくなる$/))) {
effects.push({ kind: "handCost", amount: -Number(m[2]), countFormula: { kind: "perStageRef", ref: m[1] } });
continue;
}
if ((m = s.match(/^手札にあるこのメンバーカードのコストは、自分のエネルギーデッキのカード1枚につき、(\d+)増える$/))) {
effects.push({ kind: "handCost", amount: Number(m[1]), countFormula: { kind: "perEnergyDeck" } });
continue;
}
if ((m = s.match(/^(.+?)を自分の手札から登場させるためのコストは(\d+)減る$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (filter) {
effects.push({ kind: "playCostReduction", amount: Number(m[2]), filter, zone: "stage" });
continue;
}
// Fall through: a zone-prefixed sentence (成功ライブ置き場にあるかぎり…)
// is handled by its specific pattern below.
}
// --- required hearts ----------------------------------------------------
if ((m = s.match(/^相手のライブカード置き場にあるすべてのライブカードは、成功させるための必要ハートが(.+)多くなる$/))) {
effects.push({ kind: "requiredHeart", hearts: heartTokens(m[1] ?? ""), side: "opp", zone: "stage" });
continue;
}
if ((m = s.match(/^このカードが自分の成功ライブカード置き場にあるかぎり、自分の(.+?)の必要ハートを(.+)減らす$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (!filter) return null;
effects.push({
kind: "requiredHeart",
hearts: heartTokens(m[2] ?? "").map((n) => -n),
side: "self",
filter,
zone: "success",
});
continue;
}
if ((m = s.match(/^このカードが自分の成功ライブカード置き場にあるかぎり、元々のコストが(\d+)以上の『([^』]+)』のメンバーカードを自分の手札から登場させるためのコストは(\d+)減る$/))) {
effects.push({
kind: "playCostReduction",
amount: Number(m[3]),
filter: { kind: "メンバー", ref: m[2], costMin: Number(m[1]) },
zone: "success",
});
continue;
}
// --- zone gains ---------------------------------------------------------
if ((m = s.match(/^このカードが自分の成功ライブカード置き場にあるかぎり、自分のセンターエリアにいる『([^』]+)』のメンバーは(.+)を得る$/))) {
effects.push(constantGain(m[2] ?? "", { target: "centerRef", ref: m[1], zone: "success" }));
continue;
}
if ((m = s.match(/^自分のステージにいる、メンバーカードが下に置かれている『([^』]+)』のメンバーは、(.+)を得る$/))) {
effects.push(constantGain(m[2] ?? "", { target: "membersWithUnderRef", ref: m[1] }));
continue;
}
if ((m = s.match(/^このメンバーの正面のエリアにいるコスト(\d+)以下のメンバーは、\[ブレード\]を(\d+)つ失う$/))) {
const gain = constantGain("[ブレード]".repeat(Number(m[2])), { target: "frontOpp", sign: -1 });
if (gain.kind === "gain") gain.costMax = Number(m[1]);
effects.push(gain);
continue;
}
if ((m = s.match(/^このカードが『([^』]+)』のメンバーの下に置かれているかぎり、そのメンバーは(.+)を得る$/))) {
effects.push(constantGain(m[2] ?? "", { target: "holderOfUnderRef", ref: m[1] }));
continue;
}
if ((m = s.match(/^自分のステージにいるすべての『([^』]+)』のメンバーと相手のステージにいるすべてのメンバーは(.+)を得る$/))) {
effects.push(constantGain(m[2] ?? "", { target: "allMembersBoth", ref: m[1] }));
continue;
}
// Whole-sentence shapes whose condition prefix itself contains かぎり/場合
// must be tried before the generic condition split below, which would
// otherwise fail to parse 「このカードが…にあり、かつ…」 and drop the
// constant to manual (Angelic Angel's success-zone score, P-006 107).
if ((m = s.match(/^このカードが自分のライブカード置き場か成功ライブカード置き場にあり、かつ(.+?)場合、ライブの合計スコアを\+(\d+)する$/))) {
const cond = parseConditionPhrase(m[1] ?? "");
if (!cond) return null;
effects.push({ kind: "score", amount: Number(m[2]), condition: cond, zone: "liveZoneOrSuccess" });
continue;
}
if ((m = s.match(/^このカードが自分の成功ライブカード置き場にあり、かつ(.+?)かぎり、自分の成功ライブカード置き場にあるこのカードのスコアを\+(\d+)する$/))) {
const cond = parseConditionPhrase(m[1] ?? "");
if (!cond) return null;
effects.push({ kind: "successScoreSelf", amount: Number(m[2]), condition: cond });
continue;
}
// --- conditional / unconditional main shapes ----------------------------
const condSplit = s.match(/^(.+?)(?:かぎり|場合)、(.+)$/);
let condition: AbilityCondition | undefined;
let rest = s;
if (condSplit) {
const parsedCondition = parseConditionPhrase(condSplit[1] ?? "");
if (!parsedCondition) return null;
condition = parsedCondition;
lastCondition = condition;
rest = condSplit[2] ?? "";
}
// Continuation: 8枚以上あるかぎり、さらに… (energy threshold rises).
if ((m = s.match(/^(\d+)枚以上あるかぎり、さらに(.+)を得る$/)) && lastCondition?.type === "energyCount") {
effects.push(constantGain(m[2] ?? "", { condition: { type: "energyCount", min: Number(m[1]) } }));
continue;
}
if ((m = rest.match(new RegExp(`^(?:さらに)?(${TOKENS})を得る$`)))) {
effects.push(constantGain(m[1] ?? "", { condition }));
continue;
}
if ((m = rest.match(new RegExp(`^(${TOKENS})を失う$`)))) {
effects.push(constantGain(m[1] ?? "", { condition, sign: -1 }));
continue;
}
if ((m = rest.match(/^このメンバーが元々持つ\[ブレード\]の数は(\d+)つになる$/))) {
effects.push({
kind: "gain",
hearts: [0, 0, 0, 0, 0, 0, 0, 0],
blade: 0,
bladeSet: Number(m[1]),
condition,
target: "self",
zone: "stage",
});
continue;
}
if ((m = rest.match(/^(?:自分の)?ライブの合計スコアを\+(\d+)する$/))) {
effects.push({ kind: "score", amount: Number(m[1]), condition, zone: "stage" });
continue;
}
if ((m = rest.match(/^ステージにいるこのメンバーのコストを\+(\d+)する$/))) {
effects.push({ kind: "stageCost", amount: Number(m[1]), condition });
continue;
}
if ((m = rest.match(/^手札にあるこのメンバーカードのコストは(\d+)減る$/))) {
effects.push({ kind: "handCost", amount: -Number(m[1]), condition });
continue;
}
if ((m = rest.match(/^自分のライブカード置き場にあるすべての(.+?)の必要ハートを(.+)減らす$/))) {
const filter = parseFilterPhrase(m[1] ?? "");
if (!filter) return null;
effects.push({
kind: "requiredHeart",
hearts: heartTokens(m[2] ?? "").map((n) => -n),
side: "self",
filter,
condition,
zone: "stage",
});
continue;
}
return null;
}
return effects.length > 0 ? effects : null;
}

export function constantEffectLabel(effect: ConstantEffect): string {
switch (effect.kind) {
case "gain": {
const parts: string[] = [];
effect.hearts.forEach((n, i) => {
if (n !== 0) parts.push(`${i === 7 ? "🌈ALL" : HEART_COLOR_NAMES[i] ?? ""}ハート${n > 0 ? "+" : ""}${n}`);
});
if (effect.bladeSet !== undefined) parts.push(`元々のブレード${effect.bladeSet}つ`);
else if (effect.blade !== 0) parts.push(`ブレード${effect.blade > 0 ? "+" : ""}${effect.blade}`);
return `常時: ${parts.join("・") || "ハート/ブレード"}`;
}
case "score": return `常時: ライブの合計スコア+${effect.amount}`;
case "successScoreSelf": return `常時: 成功ライブのこのカードのスコア+${effect.amount}`;
case "stageCost": return `常時: このメンバーのコスト${effect.amount >= 0 ? "+" : ""}${effect.amount}`;
case "handCost": return `常時: 手札のこのカードのコスト${effect.amount >= 0 ? "+" : ""}${effect.amount}`;
case "playCostReduction": return `常時: ${filterLabel(effect.filter)}の登場コスト-${effect.amount}`;
case "requiredHeart": return `常時: ${effect.side === "opp" ? "相手" : "自分"}のライブの必要ハートを変更`;
case "treatAs": return `常時: ${effect.refs.map((r) => `『${r}』`).join("・")}として扱う`;
case "doubleBaton": return "常時: 2人のメンバーとバトンタッチできる";
case "cannotBaton": return "常時: バトンタッチで控え室に置けない";
case "cannotLiveAlone": return "常時: ほかのメンバーがいない場合ライブできない";
case "cannotSuccess": return "常時: 成功ライブカード置き場に置けない";
case "altSuccessFromWaiting": return `常時: 代わりに控え室の『${effect.ref}』のライブを成功置き場に置ける`;
case "noActivePhaseSelf": return "常時: アクティブフェイズにアクティブにならない";
case "oppNoActivePhase": return "常時: 相手のメンバーはアクティブフェイズにアクティブにならない";
case "cheerFromBottom": return "常時: エールはデッキの下から行う";
case "negateLiveStart": return "常時: 自分のメンバーの【ライブ開始時】能力は発動しない";
case "cannotPlayUnlessRef": return `常時: 『${effect.ref}』のメンバーがいないとプレイできない`;
case "activatedLock": return `常時: コスト${effect.costMax}以下のメンバーの【起動】能力は起動できない`;
case "cannotWaitByOpp": return "常時: 相手の効果ではウェイトしない";
case "grantLiveSuccess": return "常時: 【ライブ成功時】能力を得る";
case "batonReductionBonus": return `常時: 『${effect.ref}』のメンバーとのバトンタッチ軽減+1`;
case "frontWaitedEnter": return "常時: 正面の低ハートメンバーはウェイト状態で登場する";
case "successCountDouble": return "常時: 成功ライブの枚数を数えるとき2枚として扱う";
case "successScoreRefBonus": return `常時: 成功ライブのスコア合計参照+${effect.amount}`;
case "underGrant": return "常時: 下のカードの能力を得る";
case "optionalPlayCost": return "常時: プレイ時の任意コストでコスト軽減";
}
}

/**
 * Recognize the trigger phrase of an 【自動】 ability. Returns the
 * structured event plus the remaining effect text, or null when the
 * trigger shape is unknown (the ability then stays manual assist).
 */
function parseAutoEvent(rawBody: string): { spec: AutoEventSpec; triggerText: string; rest: string } | null {
const body = stripReminders(normalize(rawBody)).replace(/\s+/g, " ").trim();
const patterns: Array<[RegExp, (m: RegExpMatchArray) => AutoEventSpec | null]> = [
[/^自分がエールしたとき、/, () => ({ kind: "cheer" })],
[/^エールにより自分のカードを1枚以上公開したとき、/, () => ({ kind: "cheer" })],
[/^エールにより公開された自分のカードの中にライブカードが(\d+)枚以上あるとき、/, (m) => ({
kind: "cheer",
condition: { type: "cheerRefCount", side: "self", kind: "ライブ", min: Number(m[1]) },
})],
[/^エールにより公開された自分のカードの中にライブカードがないとき、/, () => ({
kind: "cheer",
condition: { type: "cheerNoKind", kind: "ライブ" },
})],
[/^エールにより公開された自分のカードの中にブレードハートを持つカードがないとき、/, () => ({
kind: "cheer",
condition: { type: "cheerNoBladeHeart" },
})],
[/^このメンバーが登場か、エリアを移動(?:するたび|したとき)、/, () => ({ kind: "enterOrMoveSelf" })],
[/^このメンバーが登場するか、自分のエネルギーがエネルギー置き場からエネルギーデッキに置かれたとき、/, () => ({ kind: "energyReturnedOrEnterSelf" })],
[/^自分のライブが成功するか、このメンバーがエリアを移動したとき、/, () => ({ kind: "liveSuccessOrMoveSelf" })],
[/^自分のメインフェイズの間、このメンバーがエリアを移動したとき、/, () => ({ kind: "moveSelf", mainPhaseOnly: true })],
[/^ウェイト状態のこのメンバーがエリアを移動したとき、/, () => ({ kind: "moveSelf", waitedOnly: true })],
[/^このメンバーがエリアを移動(?:したとき|するたび)、/, () => ({ kind: "moveSelf" })],
[/^自分のステージのセンターエリアにいるメンバーがエリアを移動したとき、/, () => ({ kind: "centerMemberMoved" })],
[/^自分のステージにいる『([^』]+)』のメンバーがセンターエリアに移動したとき、/, (m) => ({ kind: "refMovedToCenter", ref: m[1] ?? "" })],
[/^自分のステージに、このメンバーか、ほかのメンバーがバトンタッチして登場したとき、/, () => ({ kind: "memberEntered", batonOnly: true })],
[/^このターン、自分のステージにメンバーが(\d+)回登場したとき、/, (m) => ({ kind: "enteredCount", count: Number(m[1]) })],
[/^自分のステージにほかの『([^』]+)』のメンバーが登場するたび、/, (m) => ({ kind: "memberEntered", ref: m[1], excludeSelf: true })],
[/^自分のステージに『([^』]+)』のメンバーが登場(?:したとき|するたび)、/, (m) => ({ kind: "memberEntered", ref: m[1] })],
[/^自分のステージにこのメンバー以外のコスト(\d+)のメンバーが登場したとき、/, (m) => ({ kind: "memberEntered", costExact: Number(m[1]), excludeSelf: true })],
[/^自分のステージにコスト(\d+)のメンバーが登場したとき、/, (m) => ({ kind: "memberEntered", costExact: Number(m[1]) })],
[/^自分のカードの効果によって、このメンバーがエリアを移動するか自分のエネルギー置き場にエネルギーが置かれたとき、/, () => ({ kind: "moveOrEnergyPlaced" })],
[/^自分のカードの効果によって、自分のエネルギー置き場にエネルギーが置かれたとき、/, () => ({ kind: "energyPlacedByEffect", ownEffectOnly: true })],
[/^カードの効果によって自分のエネルギー置き場にエネルギーカードが置かれるたび、/, () => ({ kind: "energyPlacedByEffect" })],
[/^自分のデッキがリフレッシュしたとき、/, () => ({ kind: "refresh" })],
[/^このカードが成功ライブカード置き場に置かれたとき、/, () => ({ kind: "successPlacedSelf" })],
[/^自分の控え室にあるカードがデッキに置かれたとき、/, () => ({ kind: "waitingToDeck" })],
[/^自分の手札からカードが1枚以上控え室に置かれるたび、/, () => ({ kind: "handDiscarded" })],
[/^自分か相手のステージにいるメンバーがウェイト状態になるたび、/, () => ({ kind: "memberWaited", scope: "any" })],
[/^自分のカードの効果によって、相手のステージにいるアクティブ状態のコスト(\d+)以下のメンバーがウェイト状態になったとき、/, (m) => ({
kind: "memberWaited",
scope: "oppByOwnEffect",
filter: { kind: "メンバー", costMax: Number(m[1]), activeOnly: true },
})],
[/^自分の『([^』]+)』のカードの効果によって、相手のステージにいるメンバーがウェイト状態になったとき、/, (m) => ({ kind: "memberWaited", scope: "oppByRefEffect", ref: m[1] })],
[/^相手のステージにいるメンバーが自分のカードの効果によってウェイト状態になるたび、/, () => ({ kind: "memberWaited", scope: "oppByOwnEffect" })],
[/^自分のメインフェイズの間、このメンバーがアクティブ状態からウェイト状態になったとき、/, () => ({ kind: "memberWaited", scope: "selfMainPhase" })],
[/^ライブフェイズの間、自分のステージにいる『([^』]+)』のメンバー1人がウェイト状態になったとき、/, (m) => ({ kind: "memberWaited", scope: "refLivePhase", ref: m[1] })],
[/^自分のステージにいる『([^』]+)』のメンバー1人がウェイト状態になったとき、/, (m) => ({ kind: "memberWaited", scope: "ref", ref: m[1] })],
[/^このメンバーが、自分のカードの能力のコストを支払うためか、自分のカードの効果によってウェイト状態になったとき、/, () => ({ kind: "memberWaited", scope: "selfByOwn" })],
[/^自分のメインフェイズの間、自分のカードが1枚以上いずれかの領域から控え室に置かれるたび、/, () => ({ kind: "cardToWaitingMainPhase" })],
[/^自分のエネルギー置き場にあるエネルギーがメンバーの下に置かれたとき、/, () => ({ kind: "energyUnderMember" })],
[/^『([^』]+)』のライブカードが自分のライブカード置き場から控え室に置かれ(?:たとき|るたび)、/, (m) => ({ kind: "liveZoneLiveToWaiting", ref: m[1] })],
[/^このカードがデッキから控え室に置かれたとき、/, () => ({ kind: "deckToWaitingSelf" })],
[/^自分のメインフェイズにこのカードが控え室から手札に加えられたとき、/, () => ({ kind: "recoveredToHandMainPhaseSelf" })],
[/^このカードが表向きでライブカード置き場に置かれたとき、/, () => ({ kind: "placedLiveZoneSelf" })],
[/^このカードが控え室からライブカード置き場に置かれたとき、/, () => ({ kind: "placedLiveZoneSelf" })],
[/^自分のステージにいるメンバーの【ライブ開始時】能力が解決するたび、/, () => ({ kind: "abilityResolved", timing: "liveStart" })],
[/^自分のステージにいるメンバーの【ライブ成功時】能力が解決するたび、/, () => ({ kind: "abilityResolved", timing: "liveSuccess" })],
[/^自分のステージのセンターエリアにいる『([^』]+)』のメンバーの【ライブ開始時】能力が解決したとき、/, (m) => ({ kind: "abilityResolved", timing: "liveStart", centerRef: m[1] })],
[/^自分のステージのセンターエリアにいる『([^』]+)』のメンバーの【ライブ成功時】能力が解決したとき、/, (m) => ({ kind: "abilityResolved", timing: "liveSuccess", centerRef: m[1] })],
[/^エールによって公開された自分のカードが、自分のカードの効果によっていずれかの領域に移動したとき、/, () => ({ kind: "cheerCardMoved" })],
[/^自分のステージにほかの『([^』]+)』のメンバーがいないとき、/, (m) => ({ kind: "noOtherRef", ref: m[1] ?? "" })],
[/^このメンバーがコスト ?(\d+) ?以上の『([^』]+)』のメンバーとバトンタッチして控え室に置かれた ?とき、/, (m) => ({ kind: "batonLeave", costMin: Number(m[1]), ref: m[2] ?? "" })],
[/^自分の【ライブ成功時】能力によって、カードが自分のデッキから自分の控え室に置かれるたび、/, () => ({ kind: "millByLiveSuccess" })],
];
for (const [pattern, make] of patterns) {
const m = body.match(pattern);
if (!m) continue;
const spec = make(m);
if (!spec) return null;
return {
spec,
triggerText: m[0].replace(/、$/, ""),
rest: body.slice(m[0].length).trim(),
};
}
return null;
}

/** Split card text into ability segments and structure each one. */
export function parseCardAbilities(card: AbilityCardLike): ParsedAbility[] {
const text = normalize(card.text ?? "").trim();
// "-" / empty is a vanilla card: no ability to classify or resolve.
if (!text || text === "-") return [];
// A second ability can start mid-line after 。 (not inside 「…」 grants).
const segmented = text.replace(
/。(【(?:登場|ライブ開始時|ライブ成功時|起動|自動|常時)】)/g,
"。\n$1",
);
const lines = segmented.split("\n").map((l) => l.trim()).filter(Boolean);
const segments: Array<{ brackets: string[]; body: string; raw: string}> = [];
for (const line of lines) {
const m = line.match(/^((?:\u3010[^\u3011]+\u3011\/?)+)(.*)$/);
if (m) {
const brackets = [...(m[1]?? "").matchAll(/\u3010([^\u3011]+)\u3011/g)].map((b) => b[1]?? "");
segments.push({ brackets, body: (m[2]?? "").trim(), raw: line});
} else if (segments.length > 0) {
const last = segments[segments.length - 1];
if (last) {
last.body = `${last.body}\n${line}`;
last.raw = `${last.raw}\n${line}`;
}
} else {
segments.push({ brackets: [], body: line, raw: line});
}
}

return segments.map((segment, index) => finalizeAbility((() => {
const triggers: AbilityTrigger[] = [];
let position: ParsedAbility["position"];
let oncePerTurn: number | undefined;
for (const bracket of segment.brackets) {
const trigger = TRIGGER_BY_BRACKET[bracket];
if (trigger &&!triggers.includes(trigger)) triggers.push(trigger);
if (bracket === "センター") position = "center";
if (bracket === "左サイド") position = position === "right"? "side": "left";
if (bracket === "右サイド") position = position === "left"? "side": "right";
const turnMatch = bracket.match(/^ターン(\d+)回$/);
if (turnMatch) oncePerTurn = Number(turnMatch[1]);
}
let body = segment.body;
// Bracket prefixes in the body: [センター][ターン1回]自分がエールしたとき、…
for (;;) {
const prefix = body.match(/^\[(センター|左サイド|右サイド|ターン(\d+)回)\]/);
if (!prefix) break;
if (prefix[1] === "センター") position = "center";
else if (prefix[1] === "左サイド") position = position === "right" ? "side" : "left";
else if (prefix[1] === "右サイド") position = position === "left" ? "side" : "right";
else if (prefix[2]) oncePerTurn = Number(prefix[2]);
body = body.slice(prefix[0].length).trim();
}
// Position restriction stated in reminder text.
if (/センターエリアに登場している場合のみ起動できる/.test(body)) position = "center";

const base: ParsedAbility = {
index,
triggers,
raw: segment.raw,
body,
supported: false,
partial: false,
oncePerTurn,
position,
activationZone: "stage",
optionalCost: false,
costText: null,
effectText: body,
costSteps: [],
steps: [],
classification: {
when: [],
condition: [],
conditionSupported: true,
cost: null,
costOptional: false,
commands: [],
status: "manual",
},
};

// Reminder-only text (score icon / ALL blade explanations) is already
// handled by the base engine.
if (triggers.length === 0) {
if (/^\(.*\)$/.test(body) || /^（.*）$/.test(body)) {
return {...base, supported: true};
}
return {...base, manualReason: "能力の種別を判定できません"};
}
if (triggers.includes("constant")) {
// Constant abilities are structured into effects the engine re-evaluates
// whenever hearts/blades/score/costs are computed. A body we cannot
// structure completely stays manual assist.
const constantEffects = parseConstantAbility(body, card);
if (constantEffects) {
return {
...base,
effectText: body,
constantEffects,
supported: true,
};
}
const parsedConstant = parseEffectText(body, { sourceKind: card.kind });
return {
...base,
effectText: body,
steps: parsedConstant.steps,
manualReason: "常時能力は自動処理対象外です。効果処理で調整してください",
};
}

// Activation-zone / activation-condition restrictions at the end.
let activationZone: ParsedAbility["activationZone"] = "stage";
let activationCondition: AbilityCondition | undefined;
let activationConditionText: string | undefined;
let activationManual: string | undefined;
body = body.replace(/この能力は、このカードが手札にある場合のみ起動できる。?/, () => {
activationZone = "hand";
return "";
});
body = body.replace(/この能力は、このカードが控え室にある場合のみ起動できる。?/, () => {
activationZone = "waiting";
return "";
});
body = body.replace(/この能力は、(.+?)場合のみ起動できる。?/, (_all, cond: string) => {
activationConditionText = `${cond}場合のみ起動できる`;
const parsed = parseConditionPhrase(cond);
if (parsed) activationCondition = parsed;
else activationManual = `起動条件「${cond}」を自動判定できません`;
return "";
});
let costReductionPerSuccess = false;
let costReductionPerStageGroup = false;
body = body.replace(/この能力を起動するためのコストは、自分の成功ライブカード置き場にあるカード1枚につき、控え室に置く手札の数が1枚減る。?/, () => {
costReductionPerSuccess = true;
return "";
});
body = body.replace(/この能力を起動するためのコストは自分のステージにいるメンバーの中のグループ名1種類につき、\[E\]減る。?/, () => {
costReductionPerStageGroup = true;
return "";
});
if (/この能力を起動するためのコストは/.test(body)) {
activationManual = "コスト軽減条件は自動処理対象外です";
}
body = body.trim();

// Only the stage-leave trigger is auto-detected; other 【自動】 abilities
// are classified （いつ=誘発文 / 条件 / コスト / 命令） and stay manual.
let effectBody = body;
let triggerText: string | undefined;
let autoEvent: AutoEventSpec | undefined;
if (triggers.includes("autoOther")) {
const leaveMatch = body.match(/^このメンバーがステージから控え室に置かれたとき、([\s\S]+)$/);
const enterFromWaitingMatch = body.match(/^自分の控え室からメンバーが登場したとき、([\s\S]+)$/);
if (leaveMatch) {
triggers.splice(triggers.indexOf("autoOther"), 1, "autoLeave");
triggerText = "このメンバーがステージから控え室に置かれたとき";
effectBody = leaveMatch[1] ?? "";
} else if (enterFromWaitingMatch) {
triggers.splice(triggers.indexOf("autoOther"), 1, "autoEnterFromWaiting");
triggerText = "自分の控え室からメンバーが登場したとき";
effectBody = enterFromWaitingMatch[1] ?? "";
} else if (parseAutoEvent(body)) {
const parsedEvent = parseAutoEvent(body);
if (parsedEvent) {
triggers.splice(triggers.indexOf("autoOther"), 1, "autoEvent");
autoEvent = parsedEvent.spec;
triggerText = parsedEvent.triggerText;
effectBody = parsedEvent.rest;
}
} else {
const eventMatch = body.match(/^(.+?(?:とき|たび))、([\s\S]+)$/);
const eventText = eventMatch?.[1] ?? body;
let restText = eventMatch?.[2] ?? "";
let autoCostText: string | null = null;
let autoCostSteps: EffectStep[] = [];
let autoOptionalCost = false;
const autoColon = restText.indexOf("：");
if (autoColon > 0) {
autoCostText = restText.slice(0, autoColon);
const parsedCost = parseCostText(autoCostText);
if (parsedCost.supported) {
autoCostSteps = parsedCost.steps;
autoOptionalCost = parsedCost.optional;
}
restText = restText.slice(autoColon + 1).trim();
}
const parsedAuto = restText
? parseEffectText(restText, { sourceKind: card.kind })
: { steps: [] as EffectStep[], manualReasons: [] as string[] };
return {
...base,
activationZone,
activationCondition,
activationConditionText,
triggerText: eventText,
costText: autoCostText,
effectText: restText || body,
optionalCost: autoOptionalCost,
costSteps: autoCostSteps,
steps: parsedAuto.steps,
manualReason: "この自動能力の誘発条件は自動検出対象外です。効果処理で処理してください",
};
}
}

// Cost split: the text before the first ： is always the cost. It is
// parsed into payment commands that run before the effect commands; a
// cost shape we cannot pay automatically makes the whole ability manual
// instead of silently skipping the payment.
let costSteps: EffectStep[] = [];
let optionalCost = false;
let costCondition: AbilityCondition | undefined;
let costConditionText: string | undefined;
let costText: string | null = null;
const colonIndex = effectBody.indexOf("：");
if (colonIndex > 0) {
const prefix = effectBody.slice(0, colonIndex);
costText = prefix;
let costPrefix = prefix;
const mainPhaseCost = prefix.match(/^自分のメインフェイズの場合、(.+)$/);
if (mainPhaseCost) {
costCondition = { type: "mainPhase" };
costConditionText = "自分のメインフェイズの場合";
costPrefix = mainPhaseCost[1] ?? "";
}
const cost = parseCostText(costPrefix);
if (!cost.supported) {
const restEffect = effectBody.slice(colonIndex + 1).trim();
const parsedRest = parseEffectText(restEffect, { sourceKind: card.kind });
return {
...base,
activationZone,
activationCondition,
activationConditionText,
triggerText,
costText,
effectText: restEffect,
optionalCost: cost.optional,
costCondition,
costConditionText,
steps: parsedRest.steps,
costReductionPerSuccess,
costReductionPerStageGroup,
manualReason: cost.reason ?? "コストを自動処理できません",
};
}
costSteps = cost.steps;
optionalCost = cost.optional;
effectBody = effectBody.slice(colonIndex + 1).trim();
}

const parsed = parseEffectText(effectBody, { sourceKind: card.kind});
// P-014 (173): a same-count recovery caps the preceding up-to discard
// at the number currently recoverable, so the player can never put
// more cards than can then be recovered (0 placed recovers 0).
const findSameCountRecover = (steps: EffectStep[]): CardFilter | undefined => {
for (const step of steps) {
if (step.type === "recover" && step.countSameAsDiscarded) return step.filter;
if (step.type === "conditional" || step.type === "optional") {
const found = findSameCountRecover(step.steps);
if (found) return found;
}
if (step.type === "choice") {
for (const option of step.options) {
const found = findSameCountRecover(option.steps);
if (found) return found;
}
}
}
return undefined;
};
const sameCountFilter = findSameCountRecover(parsed.steps);
if (sameCountFilter) {
for (const costStep of costSteps) {
if (costStep.type === "discard" && costStep.upTo) {
costStep.capByWaitingFilter = sameCountFilter;
}
}
}
const scanSteps = (steps: EffectStep[]): { manual: boolean; auto: boolean } => {
let manual = false;
let auto = false;
for (const step of steps) {
if (step.type === "manual") manual = true;
else if (step.type === "choice") {
for (const option of step.options) {
if (!option.supported) manual = true;
const inner = scanSteps(option.steps);
manual = manual || inner.manual;
auto = auto || inner.auto;
}
} else if (step.type === "conditional" || step.type === "optional") {
const inner = scanSteps(step.steps);
manual = manual || inner.manual;
auto = auto || inner.auto;
} else {
auto = true;
}
}
return { manual, auto };
};
const scanned = scanSteps(parsed.steps);
const hasManualStep = scanned.manual;
const hasChoiceManual = false;
const hasAutoStep = scanned.auto;
const supported =
!activationManual &&!hasManualStep &&!hasChoiceManual && parsed.manualReasons.length === 0;
const partial =!supported &&!activationManual && hasAutoStep;
return {
...base,
activationZone,
activationCondition,
activationConditionText,
triggerText,
autoEvent,
optionalCost,
costCondition,
costConditionText,
costText,
effectText: effectBody,
costSteps,
steps: parsed.steps,
costReductionPerSuccess,
costReductionPerStageGroup,
supported,
partial,
manualReason: supported
? undefined
: activationManual?? parsed.manualReasons[0]?? "自動処理対象外の能力です",
};
})()));
}

export type CardSupportStatus = "full" | "partial" | "manual";

export function cardAutoSupport(card: AbilityCardLike): {
status: CardSupportStatus;
abilities: ParsedAbility[];
} {
const abilities = parseCardAbilities(card);
if (abilities.length === 0) return { status: "full", abilities};
if (abilities.every((a) => a.supported)) return { status: "full", abilities};
if (abilities.some((a) => a.supported || a.partial)) {
return { status: "partial", abilities};
}
return { status: "manual", abilities};
}

export interface DeckAutoSupport {
total: number;
full: number;
partial: number;
manual: number;
rate: number;
unsupported: Array<{ name: string; count: number; status: CardSupportStatus}>;
}

/** Auto-processing coverage over member+live copies in a deck. */
export function deckAutoSupport(
entries: Array<{ card: AbilityCardLike; count: number}>,
): DeckAutoSupport {
let total = 0;
let full = 0;
let partial = 0;
let manual = 0;
const unsupportedMap = new Map<string, { name: string; count: number; status: CardSupportStatus}>();
for (const entry of entries) {
if (entry.card.kind === "エネルギー") continue;
const { status} = cardAutoSupport(entry.card);
total += entry.count;
if (status === "full") full += entry.count;
else if (status === "partial") partial += entry.count;
else manual += entry.count;
if (status!== "full") {
const key = `${entry.card.baseNumber}:${status}`;
const existing = unsupportedMap.get(key);
if (existing) existing.count += entry.count;
else unsupportedMap.set(key, { name: entry.card.name, count: entry.count, status});
}
}
return {
total,
full,
partial,
manual,
rate: total > 0? full / total: 0,
unsupported: [...unsupportedMap.values()].sort((a, b) => b.count - a.count),
};
}

export interface AbilityAuditIssue {
cardNumber: string;
name: string;
abilityIndex: number;
issue: string;
}

const scanManualSteps = (steps: EffectStep[]): EffectStep[] => {
const found: EffectStep[] = [];
for (const step of steps) {
if (step.type === "manual") found.push(step);
else if (step.type === "conditional" || step.type === "optional") found.push(...scanManualSteps(step.steps));
else if (step.type === "repeatSteps" || step.type === "repeatOptional") found.push(...scanManualSteps(step.steps));
else if (step.type === "choice") {
for (const option of step.options) found.push(...scanManualSteps(option.steps));
}
}
return found;
};

/**
 * Mechanical reconciliation between card text and structured data:
 * - every ability segment is classified （いつ/条件/コスト/命令）;
 * - a pre-colon cost is never dropped (costText keeps the raw text and
 *   cost steps exist, or the ability is manual with the cost named);
 * - a supported ability contains no manual step, and a manual/partial
 *   ability names the sentence it could not structure;
 * - choice options and granted abilities keep their original labels.
 * Returns the list of issues; an empty list means the card reconciles.
 */
export function auditAbilityClassification(card: AbilityCardLike): AbilityAuditIssue[] {
const issues: AbilityAuditIssue[] = [];
const abilities = parseCardAbilities(card);
const push = (abilityIndex: number, issue: string) =>
issues.push({ cardNumber: card.baseNumber, name: card.name, abilityIndex, issue });
for (const ability of abilities) {
const c = ability.classification;
if (c.when.length === 0) push(ability.index, "分類「いつ」が欠落しています");
if (c.commands.length === 0) push(ability.index, "分類「命令」が欠落しています");
const expectedStatus = ability.supported ? "auto" : ability.partial ? "partial" : "manual";
if (c.status !== expectedStatus) push(ability.index, "分類ステータスが自動/一部/手動と一致しません");
// Cost reconciliation: a colon outside granted-ability quotes and
// reminder parentheses means the text before it is a cost.
const bodyNoQuotes = ability.body.replace(/「[^」]*」/g, "").replace(/（[^）]*）/g, "");
const colon = bodyNoQuotes.indexOf("：");
const isConstant = ability.triggers.includes("constant");
if (colon > 0 && !isConstant) {
if (!ability.costText) {
push(ability.index, "コロン前のコストが取りこぼされています");
} else if (ability.supported && ability.costSteps.length === 0) {
push(ability.index, "コストの支払い命令が欠落しています");
}
}
if (ability.costText && c.cost === null) {
push(ability.index, "分類「コスト」が欠落しています");
}
const manualSteps = scanManualSteps(ability.steps);
if (ability.supported && manualSteps.length > 0) {
push(ability.index, "自動処理対象なのに手動ステップを含んでいます");
}
if (!ability.supported && !ability.manualReason) {
push(ability.index, "手動/一部なのに理由が記録されていません");
}
for (const step of manualSteps) {
if (step.type === "manual" && !step.reason) {
push(ability.index, "手動ステップに原文が保持されていません");
}
}
const walkChoices = (steps: EffectStep[]) => {
for (const step of steps) {
if (step.type === "choice") {
for (const option of step.options) {
if (!option.label) push(ability.index, "選択肢の原文ラベルが欠落しています");
walkChoices(option.steps);
}
} else if (step.type === "conditional" || step.type === "optional") {
walkChoices(step.steps);
} else if (step.type === "repeatSteps" || step.type === "repeatOptional") {
walkChoices(step.steps);
} else if (step.type === "grantLiveSuccess" && !step.label) {
push(ability.index, "付与能力の原文ラベルが欠落しています");
}
}
};
walkChoices(ability.steps);
if (isConstant && ability.supported && (!ability.constantEffects || ability.constantEffects.length === 0)) {
push(ability.index, "常時能力の構造化データが欠落しています");
}
if (ability.triggers.includes("autoEvent") && !ability.autoEvent) {
push(ability.index, "自動能力の誘発イベントが欠落しています");
}
}
return issues;
}

/** Reconcile a whole catalog; returns counts plus every issue found. */
export function auditCardCatalog(cards: AbilityCardLike[]): {
cards: number;
abilities: number;
auto: number;
partial: number;
manual: number;
issues: AbilityAuditIssue[];
} {
let abilities = 0;
let auto = 0;
let partial = 0;
let manual = 0;
const issues: AbilityAuditIssue[] = [];
for (const card of cards) {
for (const ability of parseCardAbilities(card)) {
abilities += 1;
if (ability.supported) auto += 1;
else if (ability.partial) partial += 1;
else manual += 1;
}
issues.push(...auditAbilityClassification(card));
}
return { cards: cards.length, abilities, auto, partial, manual, issues };
}
