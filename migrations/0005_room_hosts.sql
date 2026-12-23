-- 방에 참가하지 않은 회원도 호스트로 추가할 수 있게 한다. 워커가 첫 요청 때 자동으로 만들므로 직접 돌릴 필요는 없다.
CREATE TABLE IF NOT EXISTS room_hosts (
  room_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (room_id, user_id)
);
