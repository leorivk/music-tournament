-- 워커가 첫 요청 때 같은 스키마를 자동으로 만들기 때문에(worker/schema.ts),
-- 이 마이그레이션은 직접 DB를 관리하고 싶을 때만 쓰면 됩니다.
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  host_token TEXT NOT NULL,
  per_person INTEGER NOT NULL DEFAULT 2,
  max_size INTEGER NOT NULL DEFAULT 16,
  clip_seconds INTEGER NOT NULL DEFAULT 30,
  status TEXT NOT NULL DEFAULT 'collecting', -- collecting → revealed → playing → finished
  seed INTEGER,
  bracket_size INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS participants (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  nickname TEXT NOT NULL,
  token TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (room_id, nickname)
);

CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  platform TEXT NOT NULL, -- youtube | spotify
  external_id TEXT NOT NULL,
  title TEXT NOT NULL,
  artist TEXT,
  thumbnail TEXT,
  start_seconds INTEGER NOT NULL DEFAULT 0,
  duration_seconds INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (room_id, platform, external_id)
);

CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  round INTEGER NOT NULL,
  idx INTEGER NOT NULL,
  entry_a TEXT,
  entry_b TEXT,
  winner TEXT,
  is_bye INTEGER NOT NULL DEFAULT 0,
  decided_seq INTEGER,
  decided_at INTEGER,
  UNIQUE (room_id, round, idx)
);

CREATE INDEX IF NOT EXISTS idx_entries_room ON entries(room_id);
CREATE INDEX IF NOT EXISTS idx_participants_room ON participants(room_id);
CREATE INDEX IF NOT EXISTS idx_matches_room ON matches(room_id);
