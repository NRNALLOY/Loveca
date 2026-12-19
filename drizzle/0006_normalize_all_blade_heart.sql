-- A few special live printings stored the ALL blade heart under a bracketed
-- token from the official list API. Normalize them to ALL1, matching their
-- other printings; syncCards applies the same normalization on future syncs.
UPDATE cards SET blade_heart = 'ALL1' WHERE blade_heart = '[全ブレード]';
