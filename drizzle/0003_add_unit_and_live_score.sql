ALTER TABLE cards ADD COLUMN unit_name TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE cards ADD COLUMN live_score INTEGER;
--> statement-breakpoint
ALTER TABLE cards ADD COLUMN detail_synced INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE cards
SET unit_name = COALESCE(json_extract(detail, '$.unitName'), ''),
    detail_synced = 1
WHERE detail IS NOT NULL;
--> statement-breakpoint
UPDATE cards
SET live_score = CAST(json_extract(detail, '$.bladeHeart') AS INTEGER)
WHERE detail IS NOT NULL
  AND kind = 'ライブ'
  AND json_extract(detail, '$.bladeHeart') GLOB '[0-9]*';
--> statement-breakpoint
UPDATE cards SET unit_name = 'みらくらぱーく！' WHERE unit_name = 'みらくらぱーく!';
--> statement-breakpoint
UPDATE cards SET group_name = 'いきづらい部！' WHERE card_number LIKE 'IKZL-%';
--> statement-breakpoint
UPDATE cards SET group_name = '幻日のヨハネ' WHERE card_number LIKE 'PYHN-%';
--> statement-breakpoint
UPDATE cards SET group_name = 'スクールアイドルミュージカル' WHERE card_number LIKE 'PL!SIM-%';
--> statement-breakpoint
UPDATE cards SET group_name = 'シリーズ共通' WHERE card_number LIKE 'LL!-%';
