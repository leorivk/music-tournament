// 워커가 처음 DB를 쓸 때 테이블을 자동으로 만든다.
// 그래서 배포할 때 마이그레이션 명령을 따로 돌리지 않아도 된다(migrations/0001_init.sql과 같은 내용).

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, title TEXT NOT NULL, host_token TEXT NOT NULL,
    per_person INTEGER NOT NULL DEFAULT 2, max_size INTEGER NOT NULL DEFAULT 16, clip_seconds INTEGER NOT NULL DEFAULT 30,
    status TEXT NOT NULL DEFAULT 'collecting', seed INTEGER, bracket_size INTEGER, created_at INTEGER NOT NULL,
    show_submitters INTEGER NOT NULL DEFAULT 0, host_user_id TEXT)`,
  `CREATE TABLE IF NOT EXISTS participants (
    id TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE, nickname TEXT NOT NULL,
    token TEXT NOT NULL, created_at INTEGER NOT NULL, user_id TEXT, UNIQUE (room_id, nickname))`,
  `CREATE TABLE IF NOT EXISTS entries (
    id TEXT PRIMARY KEY, room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE, platform TEXT NOT NULL,
    external_id TEXT NOT NULL, title TEXT NOT NULL, artist TEXT, thumbnail TEXT, start_seconds INTEGER NOT NULL DEFAULT 0,
    duration_seconds INTEGER, created_at INTEGER NOT NULL, UNIQUE (room_id, platform, external_id))`,
  `CREATE TABLE IF NOT EXISTS matches (
    id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    round INTEGER NOT NULL, idx INTEGER NOT NULL, entry_a TEXT, entry_b TEXT, winner TEXT,
    is_bye INTEGER NOT NULL DEFAULT 0, decided_seq INTEGER, decided_at INTEGER, UNIQUE (room_id, round, idx))`,
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, real_name TEXT NOT NULL, nickname TEXT NOT NULL, created_at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_entries_room ON entries(room_id)`,
  `CREATE INDEX IF NOT EXISTS idx_participants_room ON participants(room_id)`,
  `CREATE INDEX IF NOT EXISTS idx_matches_room ON matches(room_id)`,
];

// 예전 버전으로 만든 DB에 없는 열들. 이미 있으면 오류가 나니 무시한다.
const ALTERS = [
  "ALTER TABLE rooms ADD COLUMN show_submitters INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE rooms ADD COLUMN host_user_id TEXT",
  "ALTER TABLE participants ADD COLUMN user_id TEXT",
  "CREATE INDEX IF NOT EXISTS idx_participants_user ON participants(room_id, user_id)",
  "CREATE INDEX IF NOT EXISTS idx_rooms_created ON rooms(created_at)",
  // 관리자 화면에서 방 목록에서만 숨긴 방
  "ALTER TABLE rooms ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0",
  // 관리자 비밀번호를 연달아 틀린 기록(잠깐 잠그기용)
  "CREATE TABLE IF NOT EXISTS admin_failures (ip TEXT PRIMARY KEY, count INTEGER NOT NULL, first_at INTEGER NOT NULL)",
  // 플레이리스트를 만들 스포티파이·유튜브 계정(관리자가 한 번 연결). 토큰은 화면에 보내지 않는다.
  `CREATE TABLE IF NOT EXISTS oauth_accounts (provider TEXT PRIMARY KEY, refresh_token TEXT NOT NULL, access_token TEXT,
    access_expires INTEGER, account_name TEXT, connected_at INTEGER NOT NULL)`,
  "CREATE TABLE IF NOT EXISTS oauth_states (state TEXT PRIMARY KEY, provider TEXT NOT NULL, redirect_uri TEXT NOT NULL, created_at INTEGER NOT NULL)",
  // 방마다, 서비스마다 플레이리스트 만들기 작업
  `CREATE TABLE IF NOT EXISTS room_playlists (room_id TEXT NOT NULL, provider TEXT NOT NULL, status TEXT NOT NULL, result_key TEXT NOT NULL,
    public INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL, description TEXT NOT NULL, items TEXT NOT NULL, playlist_id TEXT, replace_id TEXT,
    url TEXT, error TEXT, lease_until INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY (room_id, provider))`,
  // 방을 만든 사람 말고도 호스트로 지정된 참가자
  "ALTER TABLE participants ADD COLUMN is_host INTEGER NOT NULL DEFAULT 0",
  // 회원 중에서 고른 호스트. 방에 참가하지 않은 사람도 될 수 있다. (위 is_host로 지정된 사람도 그대로 호스트다)
  "CREATE TABLE IF NOT EXISTS room_hosts (room_id TEXT NOT NULL, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (room_id, user_id))",
  // 주제 선곡 방: 주제 목록(JSON), 지금 라운드·단계·몇 번째 곡인지. 예전 방은 모두 토너먼트로 남는다.
  "ALTER TABLE rooms ADD COLUMN mode TEXT NOT NULL DEFAULT 'tournament'",
  "ALTER TABLE rooms ADD COLUMN theme_prompts TEXT",
  "ALTER TABLE rooms ADD COLUMN theme_round INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE rooms ADD COLUMN theme_phase TEXT NOT NULL DEFAULT 'pick'",
  "ALTER TABLE rooms ADD COLUMN theme_pos INTEGER NOT NULL DEFAULT 0",
  // 몇 번째 라운드에 낸 곡인지, 트는 순서를 정하는 무작위 수
  "ALTER TABLE entries ADD COLUMN round INTEGER",
  "ALTER TABLE entries ADD COLUMN play_order INTEGER",
  `CREATE TABLE IF NOT EXISTS theme_ratings (room_id TEXT NOT NULL, entry_id TEXT NOT NULL, participant_id TEXT NOT NULL,
    score INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (entry_id, participant_id))`,
  "CREATE INDEX IF NOT EXISTS idx_theme_ratings_room ON theme_ratings(room_id)",
  // 큰 화면이 마지막으로 소식을 보낸 때와 그 내용(JSON)
  "ALTER TABLE rooms ADD COLUMN screen_at INTEGER",
  "ALTER TABLE rooms ADD COLUMN screen_state TEXT",
];

// 표를 고칠 때마다 올린다. DB에 적힌 번호가 같으면 위 문장들을 다시 돌리지 않는다
// (워커가 새로 뜰 때마다 DB를 스무 번 가까이 오가던 것을 한 번으로 줄인다).
export const SCHEMA_VERSION = 5;

let ready: Promise<void> | null = null;

async function migrate(db: D1Database): Promise<void> {
  try {
    const row = await db.prepare("SELECT v FROM schema_version WHERE id = 1").first<{ v: number }>();
    if (row && row.v >= SCHEMA_VERSION) return;
  } catch {
    /* 아직 번호 표가 없음 */
  }
  await db.batch(STATEMENTS.map((s) => db.prepare(s)));
  for (const alter of ALTERS) {
    try {
      await db.prepare(alter).run();
    } catch (err) {
      // 이미 있는 열이면 넘어간다. 다른 오류면 번호를 올리지 않고 멈춰서 다음 요청 때 다시 한다.
      if (!/duplicate column|already exists/i.test(String(err))) throw err;
    }
  }
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS schema_version (id INTEGER PRIMARY KEY, v INTEGER NOT NULL)"),
    db.prepare("INSERT INTO schema_version (id, v) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET v = excluded.v").bind(SCHEMA_VERSION),
  ]);
}

export function ensureSchema(db: D1Database): Promise<void> {
  if (!ready) {
    ready = migrate(db).catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}
