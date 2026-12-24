-- 주제 음감회 모드. 워커가 첫 요청 때 자동으로 만들므로 직접 돌릴 필요는 없다.
ALTER TABLE rooms ADD COLUMN mode TEXT NOT NULL DEFAULT 'tournament';
ALTER TABLE rooms ADD COLUMN theme_prompts TEXT;
ALTER TABLE rooms ADD COLUMN theme_round INTEGER NOT NULL DEFAULT 0;
ALTER TABLE rooms ADD COLUMN theme_phase TEXT NOT NULL DEFAULT 'pick';
ALTER TABLE rooms ADD COLUMN theme_pos INTEGER NOT NULL DEFAULT 0;
ALTER TABLE entries ADD COLUMN round INTEGER;
ALTER TABLE entries ADD COLUMN play_order INTEGER;
CREATE TABLE IF NOT EXISTS theme_ratings (
  room_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  participant_id TEXT NOT NULL,
  score INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (entry_id, participant_id)
);
CREATE INDEX IF NOT EXISTS idx_theme_ratings_room ON theme_ratings(room_id);
