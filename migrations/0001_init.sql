CREATE TABLE IF NOT EXISTS polls (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  organizer_tz TEXT NOT NULL,
  slot_minutes INTEGER NOT NULL CHECK (slot_minutes IN (15, 30, 60)),
  allowed_slots_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS responses (
  id TEXT PRIMARY KEY,
  poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  participant_name TEXT NOT NULL,
  available_slots_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(poll_id, participant_name COLLATE NOCASE)
);

CREATE INDEX IF NOT EXISTS idx_responses_poll_id ON responses(poll_id);
