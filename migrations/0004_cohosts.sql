-- 방을 만든 사람 말고도 참가자를 호스트로 지정할 수 있게 한다. 워커가 첫 요청 때 자동으로 추가하므로 직접 돌릴 필요는 없다.
ALTER TABLE participants ADD COLUMN is_host INTEGER NOT NULL DEFAULT 0;
