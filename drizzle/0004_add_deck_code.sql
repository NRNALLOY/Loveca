ALTER TABLE decks ADD COLUMN deck_code TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE decks ADD COLUMN deck_code_issued_at INTEGER;
