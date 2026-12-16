CREATE TABLE IF NOT EXISTS confirm_polls (
  id TEXT PRIMARY KEY,
  source_poll_id TEXT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  options_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS confirm_votes (
  id TEXT PRIMARY KEY,
  confirm_poll_id TEXT NOT NULL REFERENCES confirm_polls(id) ON DELETE CASCADE,
  participant_name TEXT NOT NULL,
  votes_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(confirm_poll_id, participant_name COLLATE NOCASE)
);

CREATE INDEX IF NOT EXISTS idx_confirm_votes_poll_id ON confirm_votes(confirm_poll_id);
