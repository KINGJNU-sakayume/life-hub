-- 스티커북 (docs/P3_STICKERBOOK.md): stickers the iPhone app asked Claude to describe, with a reduced picture. A row leaves when the
-- app has saved the description, deletes the sticker or stops sending it. Pictures are base64 text, as the app sends and
-- Claude receives them, so no request converts them.
CREATE TABLE IF NOT EXISTS sticker_waiting (
  owner_id TEXT NOT NULL,
  sticker_id TEXT NOT NULL CHECK (length(sticker_id) BETWEEN 8 AND 64),
  -- One round of asking. Clearing a description in the app starts another, so a card from before it cannot fill the sticker.
  request TEXT NOT NULL CHECK (length(request) BETWEEN 1 AND 64),
  -- The app's mark of what it sent, to see what changed.
  stamp TEXT NOT NULL CHECK (length(stamp) BETWEEN 1 AND 64),
  kind TEXT NOT NULL CHECK (kind IN ('photo','song')),
  name TEXT NOT NULL,
  words TEXT NOT NULL,
  taken_on TEXT,
  place TEXT NOT NULL,
  title TEXT,
  artist TEXT,
  made_at INTEGER NOT NULL,
  -- The card whose approval took this sticker.
  approved_by TEXT,
  picture_size INTEGER NOT NULL,
  -- Last, so reading the other columns never walks through the pictures.
  picture TEXT CHECK (picture IS NULL OR length(picture) <= 54616),
  thumb TEXT CHECK (thumb IS NULL OR length(thumb) <= 6828),
  PRIMARY KEY (owner_id, sticker_id)
);
CREATE INDEX IF NOT EXISTS sticker_waiting_card ON sticker_waiting(owner_id, approved_by);
-- When the app last looked, for the 90-day cleanup.
CREATE TABLE IF NOT EXISTS sticker_app (owner_id TEXT PRIMARY KEY NOT NULL, seen_at TEXT NOT NULL);
