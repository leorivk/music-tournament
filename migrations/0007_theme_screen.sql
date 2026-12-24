-- 주제 선곡: 큰 화면이 켜져 있는지와 곡이 어디까지 나왔는지. 워커가 첫 요청 때 자동으로 만들므로 직접 돌릴 필요는 없다.
ALTER TABLE rooms ADD COLUMN screen_at INTEGER;
ALTER TABLE rooms ADD COLUMN screen_state TEXT;
