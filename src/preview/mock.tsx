// 미리보기 브랜치 전용. main에 합치지 않는다.
// 서버와 DB 없이, 이 브라우저 안에서만 가짜 사람 다섯 명과 주제 선곡을 한다. /api 요청은 하나도 밖으로 나가지 않는다.
import { T } from "./who";
import type { Profile, RoomState, Song } from "../../shared/types";
import { cleanPrompts, fillPrompt, START_ROUNDS, stepKey, type ThemePhase } from "../../shared/theme";
import { parseLink } from "../../worker/links";
import { themeView, type RatingRow, type ThemeRoom } from "../../worker/theme";

const CODE = T || "DEMO";
/** 이름을 붙인 사람(?t=)은 가입부터 직접 한다 */
const me = (): string => (JSON.parse(localStorage.getItem("mt:user") ?? "null") as Profile | null)?.nickname ?? "은호";
const LATE = T.startsWith("LATE");
const EMPTY = JSON.stringify(Array(START_ROUNDS).fill(""));
const KEY = "mt:preview2";
// 주소에 ?many=13을 붙이면 사람이 많을 때의 첫 라운드 마지막 곡에서 시작한다 (배치 확인용)
const many = Number(new URLSearchParams(location.search).get("many"));
if (many) {
  localStorage.setItem("mt:many", String(many));
  localStorage.removeItem("mt:preview2");
}
const BOTS = ["지우", "민서", "도윤", "하린", "서준", "예은", "시우", "수아", "건우", "채원", "현우", "다은", "준서", "유진"].slice(0, Number(localStorage.getItem("mt:many")) || 5);
const SONGS: [string, string, string][] = [
  ["BzYnNdJhZQw", "밤편지", "아이유"],
  ["hLQl3WQQoQ0", "Someone Like You", "Adele"],
  ["yKNxeF4KMsY", "Yellow", "Coldplay"],
  ["09R8_2nJtjg", "Sugar", "Maroon 5"],
  ["fJ9rUzIMcZQ", "Bohemian Rhapsody", "Queen"],
  ["450p7goxZqg", "All of Me", "John Legend"],
  ["RB-RcX5DS5A", "The Scientist", "Coldplay"],
  ["lp-EO5I60KA", "Thinking Out Loud", "Ed Sheeran"],
  ["OPf0YbXqDm0", "Uptown Funk", "Mark Ronson"],
  ["dvgZkm1xWPE", "Viva la Vida", "Coldplay"],
  ["hT_nvWreIhg", "Counting Stars", "OneRepublic"],
  ["YQHsXMglC9A", "Hello", "Adele"],
  ["JGwWNGJdvx8", "Shape of You", "Ed Sheeran"],
  ["RgKAFK5djSk", "See You Again", "Wiz Khalifa"],
  ["gdZLi9oWNZg", "Dynamite", "BTS"],
];

type Entry = { id: string; participant_id: string; round: number; play_order: number | null; song: Song };
interface Db {
  title: string;
  clip: number;
  room: ThemeRoom;
  entries: Entry[];
  ratings: RatingRow[];
  joined: number;
  lateAt?: number;
  since: number;
  /** 아직 참가하지 않은 사람으로 보고 있다 */
  out?: boolean;
  /** 아직 만든 방이 없다 */
  none?: boolean;
}

// 주소에 ?as=guest(참가자), ?as=new(처음 온 사람), ?as=host를 붙이면 그 사람으로 본다. 창마다 따로 기억한다
type Role = "host" | "guest" | "new";
const asked = new URLSearchParams(location.search).get("as") as Role | null;
if (asked && !T) window.name = `as:${asked}`;
// 이름이 있으면 처음 한 번만 정한다. 참가한 뒤에 새로 고쳐도 다시 처음 온 사람이 되지 않는다
if (asked && T && !localStorage.getItem("mt:role")) localStorage.setItem("mt:role", asked);
const role = (): Role => T ? ((localStorage.getItem("mt:role") as Role) ?? "host") : (location.pathname.startsWith("/tv") ? "host" : ((window.name.match(/^as:(\w+)/)?.[1] as Role) ?? "host"));

if (new URLSearchParams(location.search).get("play") === "off") localStorage.removeItem("mt:play");
else if (new URLSearchParams(location.search).get("play")) localStorage.setItem("mt:play", new URLSearchParams(location.search).get("play")!);
/** ?play=quick 이면 한 곡에 20초, 참가자로 볼 때 진행도 빠르게 */
const quick = () => localStorage.getItem("mt:play") === "quick";

const fresh = (): Db => {
  const db = blank();
  if (T && role() === "host") return { ...db, none: true };
  if (LATE) {
    // 이미 첫 라운드의 두 번째 곡을 듣는 중인 방
    db.joined = BOTS.length;
    db.entries = BOTS.map((b, i) => ({ id: SONGS[i][0], participant_id: b, round: 0, play_order: i, song: song(...SONGS[i]) }));
    db.ratings = BOTS.slice(1).map((b, i) => ({ entry_id: SONGS[0][0], participant_id: b, score: 3 + (i % 3) }));
    Object.assign(db.room, { status: "playing", theme_phase: "listen", theme_pos: 1 });
    return db;
  }
  if (T) db.joined = 2; // 호스트(지우)와 먼저 온 한 명
  if (BOTS.length === 5) return db;
  db.joined = BOTS.length;
  db.entries = SONGS.slice(0, BOTS.length + 1).map(([id, title, artist], i) => ({ id, participant_id: BOTS[i] ?? "me", round: 0, play_order: i, song: song(id, title, artist) }));
  db.ratings = db.entries.flatMap((e, j) => BOTS.filter((b) => b !== e.participant_id).map((b, i) => ({ entry_id: e.id, participant_id: b, score: 1 + ((j * 5 + i * 3 + ((i * j) % 4)) % 5) })));
  Object.assign(db.room, { status: "playing", theme_phase: "listen", theme_pos: db.entries.length - 1 });
  return db;
};
const blank = (): Db => ({
  title: "12월 모임",
  clip: 60,
  room: { id: CODE, status: "collecting", theme_prompts: JSON.stringify(["첫눈 오는 밤, 혼자 걷는 길에 트는 곡", "열일곱 살의 나를 한 번에 불러오는 곡", "나를 소개하는 단 한 곡"]), theme_round: 0, theme_phase: "pick", theme_pos: 0, screen_at: null, screen_state: null },
  entries: [],
  ratings: [],
  joined: 0,
  since: Date.now(),
});
const read = (): Db => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "") as Db;
  } catch {
    return fresh();
  }
};
const people = (db: Db) => [...(db.out ? [] : [{ id: "me", nickname: me() }]), ...BOTS.slice(0, db.joined).map((b) => ({ id: b, nickname: b }))];
const song = (id: string, title: string, artist: string | null): Song => ({ id, platform: "youtube", externalId: id, title, artist, thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, startSeconds: 0, durationSeconds: null });
const inRound = (db: Db) => db.entries.filter((e) => e.round === db.room.theme_round).sort((a, b) => (a.play_order ?? 0) - (b.play_order ?? 0));

/** 시간이 지난 만큼 가짜 사람들이 들어오고, 곡을 내고, 점수를 매긴다 */
function tick(db: Db) {
  const gone = Date.now() - db.since;
  const { room } = db;
  // 참가자로 혼자 볼 때는 가짜 호스트(지우)가 알아서 넘긴다
  if (role() !== "host") {
    const all = people(db).length;
    const e = inRound(db)[room.theme_pos];
    const ready =
      room.status === "collecting"
        ? gone > 14000 && !db.out
        : room.status === "playing" &&
          (room.theme_phase === "pick" ? gone > 9000 && inRound(db).length >= (quick() && gone > 40000 ? 2 : all) : room.theme_phase === "listen" ? gone > (quick() ? 6000 : 20000) && !!e && ((quick() && gone > 12000) || db.ratings.filter((r) => r.entry_id === e.id).length >= all - 1) : gone > (quick() ? 12000 : 20000));
    if (T && db.out) db.since = Math.max(db.since, Date.now() - 8000); // 들어오기 전에 진행이 지나가 버리지 않게
    else if (ready && room.status === "collecting") {
      room.status = "playing";
      db.since = Date.now();
      return;
    }
    if (ready && !(T && db.out)) return void step(db, "next", stepKey(room.theme_round, room.theme_phase, room.theme_pos));
  }
  if (room.status === "collecting") db.joined = Math.max(db.joined, Math.min(BOTS.length, T && role() === "host" ? Math.floor((gone - 9000) / 5000) : Math.floor(gone / 1500)));
  if (room.status !== "playing") return;
  // 시작한 뒤에도 남은 사람이 하나씩 더 들어온다
  if (room.theme_phase === "pick" && db.joined < BOTS.length && gone > 6000 * (db.lateAt ?? 1)) {
    db.joined++;
    db.lateAt = (db.lateAt ?? 1) + 1;
  }
  const here = BOTS.slice(0, db.joined);
  if (room.theme_phase === "pick")
    here.forEach((b, i) => {
      if (gone < 3000 + i * 2500 || inRound(db).some((e) => e.participant_id === b)) return;
      const from = room.theme_round * BOTS.length + i;
      const free = SONGS.map((_, k) => SONGS[(from + k) % SONGS.length]).find((s) => !db.entries.some((e) => e.id === s[0]));
      if (!free) return;
      const [id, title, artist] = free;
      db.entries.push({ id, participant_id: b, round: room.theme_round, play_order: null, song: song(id, title, artist) });
    });
  if (room.theme_phase === "listen") {
    const e = inRound(db)[room.theme_pos];
    here.forEach((b, i) => {
      if (!e || gone < (quick() ? 1000 + i * 700 : 5000 + i * 2600) || e.participant_id === b || db.ratings.some((r) => r.entry_id === e.id && r.participant_id === b)) return;
      db.ratings.push({ entry_id: e.id, participant_id: b, score: 2 + ((e.id.charCodeAt(1) * 7 + e.id.charCodeAt(3) + i * 3) % 4) });
    });
  }
}

// 주소에 ?play=1을 붙이면 유튜브가 막힌 브라우저에서도 곡이 나오는 것처럼 시간이 간다 (화면 확인용)
function pretend(db: Db) {
  const { room } = db;
  if (!localStorage.getItem("mt:play") || !room.screen_at || room.theme_phase !== "listen") return;
  const left = Math.max(0, (quick() ? 20 : db.clip || 60) - (Date.now() - db.since) / 1000);
  room.screen_at = Date.now();
  room.screen_state = JSON.stringify({ at: stepKey(room.theme_round, room.theme_phase, room.theme_pos), song: { playing: left > 0, left, ended: left === 0, problem: false } });
}

function state(db: Db): RoomState {
  const { room } = db;
  pretend(db);
  const now = room.status === "playing" ? inRound(db) : [];
  const all = people(db);
  return {
    room: { code: CODE, title: db.title, mode: "theme", perPerson: 1, maxSize: 16, clipSeconds: db.clip, showSubmitters: false, status: room.status as RoomState["room"]["status"], participantCount: all.length, entryCount: db.entries.length },
    isHost: role() === "host",
    isOwner: role() === "host",
    canDelete: false,
    me: db.out ? null : { nickname: me(), entries: now.filter((e) => e.participant_id === "me").map((e) => e.song) },
    participants: all.map((p) => ({ id: p.id, nickname: p.nickname, realName: null, count: now.filter((e) => e.participant_id === p.id).length, role: (role() === "host" ? p.id === "me" : p.id === "지우") ? "creator" : null })),
    hosts: [{ id: "u-me", nickname: role() === "host" ? me() : "지우", creator: true, joined: true }],
    songs: null,
    bracket: null,
    theme: themeView(room, db.entries, all, db.ratings, db.out ? null : "me", role() === "host", (e) => e.song),
    canReopen: false,
    playlists: [],
    playlistOptions: { spotify: "notConnected", youtube: "notConnected" },
  };
}

function step(db: Db, to: string, at: string): string | null {
  const r = db.room;
  if (at !== stepKey(r.theme_round, r.theme_phase, r.theme_pos)) return "그사이 넘어갔어요.";
  const open = (round: number) => {
    const filled = fillPrompt(JSON.parse(r.theme_prompts ?? "[]") as string[], round);
    if (filled) r.theme_prompts = JSON.stringify(filled);
    go(round, "pick");
  };
  const go = (round: number, phase: ThemePhase, pos = 0, status = "playing") => Object.assign(r, { theme_round: round, theme_phase: phase, theme_pos: pos, status });
  const n = inRound(db).length;
  const rounds = (JSON.parse(r.theme_prompts ?? "[]") as string[]).length;
  if (to === "finish") go(r.theme_round, r.theme_phase, 0, "finished");
  else if (to === "back") {
    if (r.status === "finished") go(r.theme_round, r.theme_phase);
    else if (r.theme_phase === "result") go(r.theme_round, "listen", n - 1);
    else if (r.theme_phase === "listen") r.theme_pos > 0 ? go(r.theme_round, "listen", r.theme_pos - 1) : go(r.theme_round, "pick");
    else if (r.theme_round > 0) go(r.theme_round - 1, "result");
  } else if (r.theme_phase === "pick") {
    if (n < 2) return "두 곡 이상 모여야 듣기 시작할 수 있어요.";
    for (const e of inRound(db)) e.play_order ??= Math.floor(Math.random() * 1e9);
    go(r.theme_round, "listen");
  } else if (r.theme_phase === "listen") r.theme_pos + 1 < n ? go(r.theme_round, "listen", r.theme_pos + 1) : go(r.theme_round, "result");
  else r.theme_round + 1 < rounds ? open(r.theme_round + 1) : go(r.theme_round, "result", 0, "finished");
  db.since = Date.now();
  return null;
}

function handle(method: string, path: string, body: any): [number, unknown] {
  const db = read();
  if (role() === "new") db.out = true;
  else if (role() === "guest" || !location.pathname.startsWith("/tv")) db.out = false;
  tick(db);
  const done = (status = 200, data?: unknown): [number, unknown] => {
    localStorage.setItem(KEY, JSON.stringify(db));
    return [status, data ?? state(db)];
  };
  const no = (message: string): [number, unknown] => [409, { error: message }];
  if (path.startsWith("/users")) {
    const old = JSON.parse(localStorage.getItem("mt:user") ?? "null") as Profile | null;
    const user = { token: "preview", realName: String(body.realName ?? "").trim() || old?.realName, nickname: String(body.nickname ?? "").trim() || old?.nickname };
    return [200, user];
  }
  if (path === "/rooms" && method === "GET")
    return done(200, db.none ? [] : [{ code: CODE, title: db.title, mode: "theme", status: db.room.status, hostName: role() === "host" ? me() : "지우", participantCount: people(db).length, entryCount: db.entries.length, joined: !db.out, isHost: role() === "host", cohost: false, createdAt: 0, cover: null }]);
  if (path === "/rooms") {
    if (body.mode !== "theme") return no("미리보기에서는 '주제 선곡'만 해 볼 수 있어요.");
    Object.assign(db, blank(), { out: false, none: false, clip: 90, title: String(body.title || "12월 모임") });
    db.room.theme_prompts = EMPTY;
    return done(201, { code: CODE, hostToken: "preview" });
  }
  const [, , code, action, id] = path.split("/");
  if (T && db.none) return [404, { error: "방을 찾을 수 없어요." }];
  if (code !== CODE) return [404, { error: "미리보기에는 DEMO 방만 있어요." }];
  if (action === "state") return done();
  if (action === "join") {
    db.out = false;
    if (T) {
      localStorage.setItem("mt:role", "guest");
      if (db.room.status === "collecting") db.since = Date.now();
    } else window.name = "as:guest";
    return done();
  }
  if (action === "start") {
    if (people(db).length < 2) return no("두 명 이상 들어와야 시작할 수 있어요.");
    db.room.status = "playing";
    db.room.theme_prompts = JSON.stringify(fillPrompt(JSON.parse(db.room.theme_prompts!), 0) ?? JSON.parse(db.room.theme_prompts!));
    db.since = Date.now();
    return done();
  }
  if (action === "step") {
    const err = step(db, body.step, body.at);
    return err ? no(err) : done();
  }
  if (action === "screen") {
    db.room.screen_at = body.on ? Date.now() : null;
    db.room.screen_state = JSON.stringify({ at: body.at, song: body.song ?? null });
    return done(200, { ok: true });
  }
  if (action === "rate") {
    db.ratings = db.ratings.filter((r) => !(r.entry_id === body.entryId && r.participant_id === "me"));
    db.ratings.push({ entry_id: body.entryId, participant_id: "me", score: body.score });
    return done();
  }
  if (action === "preview" || (action === "entries" && method === "POST")) {
    const link = parseLink(String(body.url ?? ""));
    if (link.kind === "error") return [400, { error: link.message }];
    if (link.kind !== "youtube") return no("미리보기에서는 유튜브 링크만 넣을 수 있어요.");
    if (db.entries.some((e) => e.id === link.id && e.id !== body.replace)) return no("이미 이 방에 있는 곡이에요. 다른 곡을 골라 주세요.");
    const known = SONGS.find((s) => s[0] === link.id);
    const s = song(link.id, known?.[1] ?? "내가 붙여 넣은 곡", known?.[2] ?? null);
    s.startSeconds = Number(body.startSeconds ?? link.start) || 0;
    if (action === "preview") return [200, { ...s, needsConfirm: null, warnings: [] }];
    if (body.replace) db.entries = db.entries.filter((e) => e.id !== body.replace);
    db.entries.push({ id: link.id, participant_id: "me", round: db.room.theme_round, play_order: null, song: s });
    return done(201);
  }
  if (action === "entries") {
    db.entries = db.entries.filter((e) => e.id !== id);
    return done();
  }
  if (!action && method === "PATCH") {
    if (body.clipSeconds !== undefined) db.clip = Number(body.clipSeconds);
    if (body.title) db.title = String(body.title);
    if (body.prompts) {
      const old = JSON.parse(db.room.theme_prompts ?? "[]") as string[];
      db.room.theme_prompts = JSON.stringify(cleanPrompts(body.prompts).map((p, i) => (db.room.status === "playing" && i === db.room.theme_round && !p ? old[i] : p)));
    }
    return done();
  }
  return no("미리보기에서는 안 되는 버튼이에요.");
}

const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.origin);
  if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return realFetch(input, init);
  const [status, data] = handle(init?.method ?? "GET", url.pathname.slice(4), init?.body ? JSON.parse(String(init.body)) : {});
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
};
if (!T) localStorage.setItem("mt:user", JSON.stringify({ token: "preview", realName: "미리보기", nickname: "은호" }));
if (!T) localStorage.setItem(`mt:host:${CODE}`, "preview");

export function PreviewBar() {
  if (T) return null; // 처음 쓰는 사람으로 해 볼 때는 실제 화면만 보인다
  const link = { color: "#000", textDecoration: "underline", padding: "4px 0" };
  return (
    <div style={{ position: "fixed", left: 8, bottom: location.pathname.startsWith("/tv") ? 8 : "auto", top: location.pathname.startsWith("/tv") ? "auto" : 4, zIndex: 50, display: "flex", gap: 10, whiteSpace: "nowrap", alignItems: "center", background: "#ffa42b", color: "#000", borderRadius: 999, padding: "0 12px", fontSize: 12, fontWeight: 700, opacity: 0.9 }}>
      미리보기
      <a style={link} href={`/r/${CODE}?as=host`}>호스트</a>
      <a style={link} href={`/r/${CODE}?as=guest`}>참가자</a>
      <a style={link} href={`/r/${CODE}?as=new`}>처음 온 사람</a>
      <a style={link} href={`/tv/${CODE}`}>큰 화면</a>
      {self === top && <a style={link} href="/both.html">나란히</a>}
      <a
        style={link}
        href={location.pathname}
        onClick={() => {
          localStorage.setItem(KEY, JSON.stringify(fresh()));
          sessionStorage.clear();
        }}
      >
        처음부터
      </a>
    </div>
  );
}
