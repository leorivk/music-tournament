// 워커가 처음 DB를 쓸 때 테이블을 자동으로 만든다.
// 그래서 배포할 때 마이그레이션 명령을 따로 돌리지 않아도 된다(migrations/0001_init.sql과 같은 내용).

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, title TEXT NOT NULL, host_token TEXT NOT NULL,
    per_person INTEGER NOT NULL DEFAULT 2, max_size INTEGER NOT NULL DEFAULT 16, clip_seconds INTEGER NOT NULL DEFAULT 30,
    status TEXT NOT NULL DEFAULT 'collecting', seed INTEGER, bracket_size INTEGER, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS participants (
    id TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE, nickname TEXT NOT NULL,
    token TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE (room_id, nickname))`,
  `CREATE TABLE IF NOT EXISTS entries (
    id TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE, platform TEXT NOT NULL,
    external_id TEXT NOT NULL, title TEXT NOT NULL, artist TEXT, thumbnail TEXT, start_seconds INTEGER NOT NULL DEFAULT 0,
    duration_seconds INTEGER, created_at INTEGER NOT NULL, UNIQUE (room_id, platform, external_id))`,
  `CREATE TABLE IF NOT EXISTS matches (
    id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    round INTEGER NOT NULL, idx INTEGER NOT NULL, entry_a TEXT, entry_b TEXT, winner TEXT,
    is_bye INTEGER NOT NULL DEFAULT 0, decided_seq INTEGER, decided_at INTEGER, UNIQUE (room_id, round, idx))`,
  `CREATE INDEX IF NOT EXISTS idx_entries_room ON entries(room_id)`,
  `CREATE INDEX IF NOT EXISTS idx_participants_room ON participants(room_id)`,
  `CREATE INDEX IF NOT EXISTS idx_matches_room ON matches(room_id)`,
];

let ready: Promise<void> | null = null;

export function ensureSchema(db: D1Database): Promise<void> {
  if (!ready) {
    ready = db
      .batch(STATEMENTS.map((s) => db.prepare(s)))
      .then(() => undefined)
      .catch((err) => {
        ready = null;
        throw err;
      });
  }
  return ready;
}
