-- 본명·닉네임으로 한 번 등록하고, 방 목록에서 만들기·들어가기
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  real_name TEXT NOT NULL,
  nickname TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
ALTER TABLE rooms ADD COLUMN host_user_id TEXT;
ALTER TABLE participants ADD COLUMN user_id TEXT;
CREATE INDEX IF NOT EXISTS idx_participants_user ON participants(room_id, user_id);
CREATE INDEX IF NOT EXISTS idx_rooms_created ON rooms(created_at);
