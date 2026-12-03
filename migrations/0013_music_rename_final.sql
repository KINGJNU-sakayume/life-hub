-- Finish the potcast → music rename (2026-12-03). From this release the Hub no longer reads `potcast` rows,
-- manifests or reference lists (the aliases in src/destinations.js are gone), so this repeats 0012 for any row
-- written under the old id since then. A no-op when none is left.
-- OR IGNORE: a `potcast` row whose key already exists under `music` is the same proposal stored twice; it stays
-- in the table untouched and the `music` row is the one served.

UPDATE OR IGNORE inbox
SET destination = 'music',
    meaning = CASE WHEN substr(meaning, 1, length('["potcast"')) = '["potcast"'
      THEN '["music"' || substr(meaning, length('["potcast"') + 1) ELSE meaning END,
    envelope_json = CASE WHEN json_valid(envelope_json)
      THEN json_set(envelope_json, '$.destination', 'music') ELSE envelope_json END
WHERE destination = 'potcast';

UPDATE OR IGNORE board_manifests SET app = 'music' WHERE app = 'potcast';
DELETE FROM board_manifests WHERE app = 'potcast'
  AND EXISTS (SELECT 1 FROM board_manifests m WHERE m.owner_id = board_manifests.owner_id AND m.app = 'music');

UPDATE OR IGNORE destination_refs SET destination = 'music' WHERE destination = 'potcast';
