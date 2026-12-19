// Verification baseline: `bun run test`
//
// This file fixes the classification snapshot and the saved-deck coverage.
// Engine behavior scenarios live in scenarios.test.ts. Neither file is
// imported by the client, so the fixtures stay out of the production bundle.

import { describe, expect, test } from "bun:test";
import { auditCardCatalog, cardAutoSupport } from "../client/src/abilityParser";
import {
  buildClassificationSnapshot,
  diffClassificationSnapshots,
  formatClassificationDiff,
  type CatalogFixture,
  type ClassificationSnapshot,
  type DeckFixture,
} from "./classification";
import catalogJson from "./fixtures/catalog.json";
import deckJson from "./fixtures/deck-15th-mizugen.json";
import snapshotJson from "./fixtures/classification-snapshot.json";

const catalog = catalogJson as unknown as CatalogFixture;
const deck = deckJson as unknown as DeckFixture;
const storedSnapshot = snapshotJson as unknown as ClassificationSnapshot;

describe("classification snapshot", () => {
  test("representative catalog counts and audit are fixed", () => {
    const audit = auditCardCatalog(catalog.cards);
    expect({
      cards: audit.cards,
      abilities: audit.abilities,
      auto: audit.auto,
      partial: audit.partial,
      manual: audit.manual,
      issues: audit.issues.length,
    }).toEqual({
      cards: 1355,
      abilities: 1369,
      auto: 1369,
      partial: 0,
      manual: 0,
      issues: 0,
    });
    expect(audit.issues).toEqual([]);
  });

  test("every ability matches the stored status/step/condition summary", () => {
    const current = buildClassificationSnapshot(catalog);
    const diff = diffClassificationSnapshots(storedSnapshot, current);
    const formatted = formatClassificationDiff(diff);
    if (formatted) {
      throw new Error(
        `classification snapshot changed:\n${formatted}\n` +
          "If this change is intentional, run: bun run test:update-snapshot",
      );
    }
    expect(current).toEqual(storedSnapshot);
  });

  test("snapshot keys are unique and status totals agree with entries", () => {
    const keys = storedSnapshot.entries.map(
      (entry) => `${entry.card}#${entry.ability}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
    expect(storedSnapshot.entries).toHaveLength(1369);
    expect(
      storedSnapshot.entries.filter((entry) => entry.status === "auto"),
    ).toHaveLength(1369);
    expect(
      storedSnapshot.entries.filter((entry) => entry.status === "partial"),
    ).toHaveLength(0);
    expect(
      storedSnapshot.entries.filter((entry) => entry.status === "manual"),
    ).toHaveLength(0);
  });
});

describe("saved deck coverage", () => {
  test("15th 水限 has no unprocessed cards (渡辺 曜 PL!S-bp7-005 automated)", () => {
    expect(deck.name).toBe("15th 水限");
    const totals = { member: 0, live: 0, energy: 0 };
    for (const entry of deck.entries) {
      if (entry.card.kind === "メンバー") totals.member += entry.count;
      else if (entry.card.kind === "ライブ") totals.live += entry.count;
      else if (entry.card.kind === "エネルギー") totals.energy += entry.count;
    }
    expect(totals).toEqual({ member: 48, live: 12, energy: 12 });

    const unprocessed = deck.entries
      .filter((entry) => entry.card.kind !== "エネルギー")
      .map((entry) => ({
        baseNumber: entry.card.baseNumber,
        cardNumber: entry.card.cardNumber,
        name: entry.card.name,
        count: entry.count,
        status: cardAutoSupport(entry.card).status,
      }))
      .filter((entry) => entry.status !== "full");
    expect(unprocessed).toEqual([]);
  });
});
