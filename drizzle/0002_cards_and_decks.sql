DROP TABLE entries;
--> statement-breakpoint
DROP TABLE entry_details;
--> statement-breakpoint
CREATE TABLE cards (
  id INTEGER PRIMARY KEY,
  card_number TEXT NOT NULL,
  base_number TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  rare TEXT NOT NULL DEFAULT '',
  expansion TEXT NOT NULL DEFAULT '',
  expansion_name TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '',
  cost_text TEXT NOT NULL DEFAULT '',
  cost INTEGER,
  blade INTEGER,
  blade_heart TEXT NOT NULL DEFAULT '',
  hearts TEXT NOT NULL DEFAULT '[0,0,0,0,0,0,0]',
  heart_text TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '',
  picture TEXT NOT NULL DEFAULT '',
  group_name TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  refs TEXT NOT NULL DEFAULT '[]',
  points INTEGER NOT NULL DEFAULT 0,
  detail TEXT
);
--> statement-breakpoint
CREATE INDEX cards_base_number_idx ON cards (base_number);
--> statement-breakpoint
CREATE INDEX cards_kind_idx ON cards (kind);
--> statement-breakpoint
CREATE TABLE decks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  group_name TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE deck_cards (
  deck_id INTEGER NOT NULL,
  card_id INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (deck_id, card_id)
);
