// Shared classification-snapshot logic for the verification baseline.
//
// Run the whole baseline with:
//   bun run test
//
// Intentionally refresh only the classification snapshot from the stored
// catalog fixture with:
//   bun run test:update-snapshot
//
// After an intentional catalog sync, refresh the fixture itself (read-only
// against app.db; no official sync and no deck/catalog writes) with:
//   bun run test:update-snapshot -- --from-db
//
// The snapshot is deliberately outside client/src so neither the fixture nor
// the snapshot is included in the production bundle.

import { createHash } from "node:crypto";
import {
  auditCardCatalog,
  parseCardAbilities,
  type AbilityCardLike,
  type EffectStep,
  type ParsedAbility,
} from "../client/src/abilityParser";

export interface CatalogFixture {
  version: 1;
  representativeRule: string;
  cards: AbilityCardLike[];
}

export interface DeckFixtureEntry {
  count: number;
  card: AbilityCardLike;
}

export interface DeckFixture {
  version: 1;
  name: string;
  entries: DeckFixtureEntry[];
}

export interface ClassificationSnapshotEntry {
  card: string;
  ability: number;
  status: "auto" | "partial" | "manual";
  triggers: string[];
  stepTypes: string[];
  conditionTypes: string[];
  hash: string;
}

export interface ClassificationSnapshot {
  version: 1;
  representativeRule: string;
  cards: number;
  abilities: number;
  auto: number;
  partial: number;
  manual: number;
  auditIssues: number;
  entries: ClassificationSnapshotEntry[];
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      const item = (value as Record<string, unknown>)[key];
      if (item !== undefined) out[key] = canonical(item);
    }
    return out;
  }
  return value;
}

function stableHash(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex")
    .slice(0, 16);
}

function collectStepTypes(steps: EffectStep[], out: string[] = []): string[] {
  for (const step of steps) {
    out.push(step.type);
    if (step.type === "conditional" || step.type === "optional") {
      collectStepTypes(step.steps, out);
    } else if (step.type === "repeatSteps" || step.type === "repeatOptional") {
      collectStepTypes(step.steps, out);
    } else if (step.type === "choice") {
      for (const option of step.options) collectStepTypes(option.steps, out);
    } else if (step.type === "grantLiveSuccess") {
      collectStepTypes(step.steps, out);
    }
  }
  return out;
}

function collectConditionTypes(
  value: unknown,
  out: string[] = [],
): string[] {
  if (Array.isArray(value)) {
    for (const item of value) collectConditionTypes(item, out);
    return out;
  }
  if (!value || typeof value !== "object") return out;
  const record = value as Record<string, unknown>;
  // AbilityCondition objects are the only structured objects in an ability
  // whose `type` is one of the condition names and which carry condition
  // payload keys. The explicit keys below avoid counting effect steps,
  // count formulas, filters, and auto-event specs as conditions.
  if (
    typeof record.type === "string" &&
    (record.type === "energyAllActive" ||
      record.type === "stageUnderEnergyExists" ||
      record.type === "selectedLiveNameInSuccess" ||
      record.type === "prevTurnOppLiveFailed" ||
      record.type === "selectedExceedsAllOthers" ||
      record.type === "selectedSharesColorWithSelf" ||
      record.type === "selectedEqualsSelf" ||
      record.type === "milledMemberColorsCovered" ||
      "conditions" in record ||
      "condition" in record ||
      "ref" in record ||
      "min" in record ||
      "max" in record ||
      "exact" in record ||
      "filter" in record ||
      "source" in record ||
      "mode" in record ||
      "event" in record ||
      "relation" in record ||
      "side" in record ||
      "kind" in record ||
      "name" in record ||
      "names" in record ||
      "refs" in record ||
      "values" in record ||
      "color" in record ||
      "colors" in record ||
      "costMin" in record ||
      "costMax" in record ||
      "total" in record ||
      "trigger" in record ||
      "state" in record ||
      "by" in record ||
      "action" in record ||
      "areas" in record ||
      "area" in record)
  ) {
    // Effect steps also have some of these keys; they are excluded by the
    // caller only passing condition-bearing fields, not whole steps.
    out.push(record.type);
  }
  for (const item of Object.values(record)) {
    collectConditionTypes(item, out);
  }
  return out;
}

function conditionTypesOf(ability: ParsedAbility): string[] {
  const conditionBearing: unknown[] = [
    ability.activationCondition,
    ability.costCondition,
    ability.autoEvent?.kind === "cheer" ? ability.autoEvent.condition : undefined,
  ];
  const walkSteps = (steps: EffectStep[]) => {
    for (const step of steps) {
      if (step.type === "conditional") {
        conditionBearing.push(step.condition);
        walkSteps(step.steps);
      } else if (step.type === "optional") {
        walkSteps(step.steps);
      } else if (step.type === "choice") {
        if (step.multi) conditionBearing.push(step.multi.condition);
        for (const option of step.options) walkSteps(option.steps);
      } else if (step.type === "grantLiveSuccess") {
        walkSteps(step.steps);
      }
    }
  };
  walkSteps(ability.steps);
  walkSteps(ability.costSteps);
  for (const effect of ability.constantEffects ?? []) {
    if ("condition" in effect) conditionBearing.push(effect.condition);
  }
  return collectConditionTypes(conditionBearing);
}

function abilitySnapshot(
  card: AbilityCardLike,
  ability: ParsedAbility,
): ClassificationSnapshotEntry {
  const status = ability.supported
    ? "auto"
    : ability.partial
      ? "partial"
      : "manual";
  return {
    card: card.baseNumber,
    ability: ability.index,
    status,
    triggers: [...ability.triggers],
    stepTypes: [
      ...collectStepTypes(ability.costSteps).map((type) => `cost:${type}`),
      ...collectStepTypes(ability.steps),
    ],
    conditionTypes: conditionTypesOf(ability),
    hash: stableHash({
      triggers: ability.triggers,
      triggerText: ability.triggerText,
      autoEvent: ability.autoEvent,
      constantEffects: ability.constantEffects,
      oncePerTurn: ability.oncePerTurn,
      position: ability.position,
      activationZone: ability.activationZone,
      activationCondition: ability.activationCondition,
      optionalCost: ability.optionalCost,
      costCondition: ability.costCondition,
      costText: ability.costText,
      costReductionPerSuccess: ability.costReductionPerSuccess,
      costReductionPerStageGroup: ability.costReductionPerStageGroup,
      effectText: ability.effectText,
      costSteps: ability.costSteps,
      steps: ability.steps,
      classification: ability.classification,
      manualReason: ability.manualReason,
    }),
  };
}

export function buildClassificationSnapshot(
  fixture: CatalogFixture,
): ClassificationSnapshot {
  const audit = auditCardCatalog(fixture.cards);
  const entries = fixture.cards
    .flatMap((card) =>
      parseCardAbilities(card).map((ability) => abilitySnapshot(card, ability)),
    )
    .sort(
      (a, b) =>
        a.card.localeCompare(b.card) || a.ability - b.ability,
    );
  return {
    version: 1,
    representativeRule: fixture.representativeRule,
    cards: audit.cards,
    abilities: audit.abilities,
    auto: audit.auto,
    partial: audit.partial,
    manual: audit.manual,
    auditIssues: audit.issues.length,
    entries,
  };
}

export interface ClassificationDiff {
  added: string[];
  removed: string[];
  changed: Array<{
    key: string;
    before: ClassificationSnapshotEntry;
    after: ClassificationSnapshotEntry;
  }>;
}

export function diffClassificationSnapshots(
  before: ClassificationSnapshot,
  after: ClassificationSnapshot,
): ClassificationDiff {
  const keyOf = (entry: ClassificationSnapshotEntry) =>
    `${entry.card}#${entry.ability}`;
  const beforeByKey = new Map(before.entries.map((entry) => [keyOf(entry), entry]));
  const afterByKey = new Map(after.entries.map((entry) => [keyOf(entry), entry]));
  const added = [...afterByKey.keys()].filter((key) => !beforeByKey.has(key));
  const removed = [...beforeByKey.keys()].filter((key) => !afterByKey.has(key));
  const changed: ClassificationDiff["changed"] = [];
  for (const [key, afterEntry] of afterByKey) {
    const beforeEntry = beforeByKey.get(key);
    if (
      beforeEntry &&
      JSON.stringify(canonical(beforeEntry)) !==
        JSON.stringify(canonical(afterEntry))
    ) {
      changed.push({ key, before: beforeEntry, after: afterEntry });
    }
  }
  return {
    added: added.sort(),
    removed: removed.sort(),
    changed: changed.sort((a, b) => a.key.localeCompare(b.key)),
  };
}

export function formatClassificationDiff(diff: ClassificationDiff): string {
  const lines: string[] = [];
  for (const key of diff.added) lines.push(`+ ${key}`);
  for (const key of diff.removed) lines.push(`- ${key}`);
  for (const { key, before, after } of diff.changed) {
    lines.push(
      `~ ${key}: ${before.status}/${before.hash} -> ${after.status}/${after.hash}` +
        ` steps [${before.stepTypes.join(",")}] -> [${after.stepTypes.join(",")}]` +
        ` conditions [${before.conditionTypes.join(",")}] -> [${after.conditionTypes.join(",")}]`,
    );
  }
  return lines.join("\n");
}
