-- 호스트가 '누가 냈는지 공개'를 켜고 끌 수 있게 한다. 워커가 첫 요청 때 자동으로 추가하므로 직접 돌릴 필요는 없다.
ALTER TABLE rooms ADD COLUMN show_submitters INTEGER NOT NULL DEFAULT 0;
