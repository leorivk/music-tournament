import type { AdminRoom, AdminRoomDetail, BracketData, LinkPreview, MatchView, Member, PlaylistView, Profile, RoomHost, RoomInfo, RoomMode, RoomState, RoomStatus, RoomSummary, Song } from "../shared/types";
import { generateBracket, roundLabels } from "./bracket";
import { fmtLength, isSimilarTitle, parseLink } from "./links";
import { LinkError, resolveSpotifyShortLink, spotifyMeta, youtubeMeta } from "./meta";
import {
  availability,
  availabilityFrom,
  disconnect,
  finishConnect,
  isProvider,
  listConnections,
  makeItems,
  PlaylistError,
  rankFinished,
  runPlaylistStep,
  startConnect,
  toView,
  type JobRow,
  type PlaylistEnv,
  playlistTitle,
  winnerDescription,
} from "./playlists";
import { ensureSchema } from "./schema";
import { rankTheme, rateSong, savePrompts, startTheme, saveScreen, stepTheme, ThemeError, themeView, type RatingRow } from "./theme";
import { THEME_NAME, START_ROUNDS, cleanPrompts, type ThemePhase } from "../shared/theme";
import { sameTitle } from "../shared/title";

export interface Env extends PlaylistEnv {
  DB: D1Database;
  ASSETS: Fetcher;
  /** 선택: YouTube Data API v3 키 (wrangler secret) */
  YOUTUBE_API_KEY?: string;
  /** 관리자 화면 비밀번호 (Cloudflare 대시보드의 Secret). 없으면 관리자 기능은 모두 막힌다. */
  ADMIN_PASSWORD?: string;
}

// ---------------------------------------------------------------- 공통

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function readBody<T>(request: Request): Promise<Partial<T>> {
  const text = await request.text();
  if (!text.trim()) return {};
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HttpError(400, "요청 형식이 잘못됐어요. 페이지를 새로 고친 뒤 다시 해 주세요.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new HttpError(400, "요청 형식이 잘못됐어요. 페이지를 새로 고친 뒤 다시 해 주세요.");
  }
  return data as Partial<T>;
}

/** 이모지 같은 글자가 반으로 잘리지 않게 글자 단위로 자른다 */
function cutChars(value: string, max: number): string {
  return Array.from(value).slice(0, max).join("");
}

function randomToken(bytes = 24): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return btoa(String.fromCharCode(...buf)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 헷갈리는 0/O, 1/I 제외
function randomCode(length = 6): string {
  const buf = new Uint8Array(length);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

const now = () => Date.now();

// ---------------------------------------------------------------- DB 행

interface RoomRow {
  id: string;
  code: string;
  title: string;
  host_token: string;
  per_person: number;
  max_size: number;
  clip_seconds: number;
  status: RoomStatus;
  seed: number | null;
  bracket_size: number | null;
  show_submitters: number;
  host_user_id: string | null;
  created_at: number;
  mode: RoomMode;
  theme_prompts: string | null;
  theme_round: number;
  theme_phase: ThemePhase;
  theme_pos: number;
  screen_at: number | null;
  screen_state: string | null;
}
interface ParticipantRow {
  id: string;
  room_id: string;
  nickname: string;
  token: string;
  user_id: string | null;
  is_host: number;
}
interface UserRow {
  id: string;
  token: string;
  real_name: string;
  nickname: string;
}
interface EntryRow {
  id: string;
  room_id: string;
  participant_id: string;
  platform: "youtube" | "spotify";
  external_id: string;
  title: string;
  artist: string | null;
  thumbnail: string | null;
  start_seconds: number;
  duration_seconds: number | null;
  /** 주제 선곡: 몇 번째 라운드에 낸 곡인지, 트는 순서 */
  round: number | null;
  play_order: number | null;
}
interface MatchRow {
  id: number;
  room_id: string;
  round: number;
  idx: number;
  entry_a: string | null;
  entry_b: string | null;
  winner: string | null;
  is_bye: number;
  decided_seq: number | null;
  decided_at: number | null;
}

function toSong(e: EntryRow, submitter?: string): Song {
  const song: Song = {
    id: e.id,
    platform: e.platform,
    externalId: e.external_id,
    title: e.title,
    artist: e.artist,
    thumbnail: e.thumbnail,
    startSeconds: e.start_seconds,
    durationSeconds: e.duration_seconds,
  };
  if (submitter !== undefined) song.submitter = submitter;
  return song;
}

async function getRoom(env: Env, code: string): Promise<RoomRow> {
  const room = await env.DB.prepare("SELECT * FROM rooms WHERE code = ?").bind(code.toUpperCase()).first<RoomRow>();
  if (!room) throw new HttpError(404, "방을 찾지 못했어요. 방 목록에서 다시 골라 주세요.");
  return room;
}

// 기기에 저장된 내 정보(본명·닉네임). 없으면 null.
async function getUser(env: Env, request: Request): Promise<UserRow | null> {
  const token = request.headers.get("x-user-token");
  if (!token) return null;
  return env.DB.prepare("SELECT * FROM users WHERE token = ?").bind(token).first<UserRow>();
}

async function requireUser(env: Env, request: Request): Promise<UserRow> {
  const user = await getUser(env, request);
  if (!user) throw new HttpError(401, "먼저 본명과 닉네임을 넣어 주세요.");
  return user;
}

/** 방을 만든 사람이거나 진행자 링크를 연 기기인지 */
function isOwnerOf(request: Request, room: RoomRow, user: UserRow | null): boolean {
  if (user && room.host_user_id && user.id === room.host_user_id) return true;
  const token = request.headers.get("x-host-token");
  return !!token && token === room.host_token;
}

/**
 * 방을 지울 수 있는지. 되살릴 수 없으니 진행자 링크나 추가된 호스트로는 안 되고, 방을 만든 회원 본인만 된다.
 * 만든 회원이 적혀 있지 않은 예전 방만 진행자 토큰(만든 기기)으로 지운다.
 */
function canDeleteRoom(request: Request, room: RoomRow, user: UserRow | null): boolean {
  return room.host_user_id ? user?.id === room.host_user_id : isOwnerOf(request, room, user);
}

/** 진행 권한: 만든 사람, 진행자 링크를 연 기기, 호스트로 추가된 회원(방에 참가하지 않아도 된다) */
async function isHostRequest(env: Env, request: Request, room: RoomRow): Promise<boolean> {
  const user = await getUser(env, request);
  if (isOwnerOf(request, room, user)) return true;
  if (user && (await env.DB.prepare("SELECT 1 AS x FROM room_hosts WHERE room_id = ? AND user_id = ?").bind(room.id, user.id).first())) return true;
  return (await findParticipant(env, request, room, user))?.is_host === 1;
}

async function requireHost(env: Env, request: Request, room: RoomRow): Promise<void> {
  if (!(await isHostRequest(env, request, room))) throw new HttpError(403, "이 방의 호스트만 할 수 있어요.");
}

async function findParticipant(env: Env, request: Request, room: RoomRow, user: UserRow | null): Promise<ParticipantRow | null> {
  if (user) {
    const p = await env.DB.prepare("SELECT * FROM participants WHERE room_id = ? AND user_id = ?").bind(room.id, user.id).first<ParticipantRow>();
    if (p) return p;
  }
  const token = request.headers.get("x-participant-token");
  if (!token) return null;
  return env.DB.prepare("SELECT * FROM participants WHERE room_id = ? AND token = ?").bind(room.id, token).first<ParticipantRow>();
}

async function requireParticipant(env: Env, request: Request, room: RoomRow): Promise<ParticipantRow> {
  const p = await findParticipant(env, request, room, await getUser(env, request));
  if (!p) throw new HttpError(401, "먼저 이 방에 참가해 주세요.");
  return p;
}

const isTheme = (room: RoomRow) => room.mode === "theme";

/** 지금 곡을 낼 수 있는지. 주제 선곡은 라운드마다 곡을 고르는 동안에만 낸다 */
function requireCollecting(room: RoomRow, closed = "곡 제출이 마감됐어요."): void {
  const open = isTheme(room) ? room.status === "playing" && room.theme_phase === "pick" : room.status === "collecting";
  if (!open) throw new HttpError(409, isTheme(room) && room.status === "collecting" ? "호스트가 시작하면 곡을 낼 수 있어요." : closed);
}

/** 같은 조건을 SQL 안에서 한 번 더 본다. ?가 하나 있고 방 id를 묶는다 */
const openSql = (room: RoomRow) =>
  isTheme(room)
    ? `EXISTS (SELECT 1 FROM rooms WHERE id = ? AND status = 'playing' AND theme_phase = 'pick' AND theme_round = ${Number(room.theme_round)})`
    : "EXISTS (SELECT 1 FROM rooms WHERE id = ? AND status = 'collecting')";

/** 한 사람이 낼 수 있는 곡 수. 주제 선곡은 라운드마다 한 곡 */
const limitOf = (room: RoomRow) => (isTheme(room) ? 1 : room.per_person);
const limitMessage = (room: RoomRow) => (isTheme(room) ? "이번 주제에는 이미 한 곡을 냈어요." : `한 사람당 ${room.per_person}곡까지 낼 수 있어요.`);
const roundSql = (room: RoomRow) => (isTheme(room) ? ` AND round = ${Number(room.theme_round)}` : "");

function requireMode(room: RoomRow, mode: RoomMode): void {
  if ((room.mode ?? "tournament") !== mode) throw new HttpError(409, mode === "theme" ? `${THEME_NAME} 방에서만 할 수 있어요.` : "토너먼트 방에서만 할 수 있어요.");
}

function cleanName(value: unknown): string {
  return cutChars(String(value ?? "").trim().replace(/\s+/g, " "), 20).trim();
}

// ---------------------------------------------------------------- 내 정보

function toProfile(u: UserRow): Profile {
  return { token: u.token, realName: u.real_name, nickname: u.nickname };
}

async function createUser(env: Env, request: Request): Promise<Response> {
  const body = await readBody<{ realName: string; nickname: string }>(request);
  const realName = cleanName(body.realName);
  const nickname = cleanName(body.nickname);
  if (!realName || !nickname) throw new HttpError(400, "본명과 닉네임을 둘 다 넣어 주세요.");
  const user: UserRow = { id: crypto.randomUUID(), token: randomToken(), real_name: realName, nickname };
  await env.DB.prepare("INSERT INTO users (id, token, real_name, nickname, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(user.id, user.token, realName, nickname, now())
    .run();
  return json(toProfile(user), 201);
}

async function updateUser(env: Env, request: Request): Promise<Response> {
  const user = await requireUser(env, request);
  const body = await readBody<{ realName: string; nickname: string }>(request);
  const realName = cleanName(body.realName) || user.real_name;
  const nickname = cleanName(body.nickname) || user.nickname;
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET real_name = ?, nickname = ? WHERE id = ?").bind(realName, nickname, user.id),
    // 들어가 있는 방의 닉네임도 같이 바꾼다(그 방에 같은 닉네임이 있으면 그 방만 그대로 둔다)
    env.DB.prepare("UPDATE OR IGNORE participants SET nickname = ? WHERE user_id = ?").bind(nickname, user.id),
  ]);
  // 같은 닉네임이 이미 있어 이름이 그대로 남은 방을 알려 준다
  const kept = await env.DB.prepare(
    "SELECT r.title FROM participants p JOIN rooms r ON r.id = p.room_id WHERE p.user_id = ? AND p.nickname != ? AND r.status != 'finished'",
  )
    .bind(user.id, nickname)
    .all<{ title: string }>();
  const keptIn = (kept.results ?? []).map((r) => r.title);
  return json({ ...toProfile({ ...user, real_name: realName, nickname }), keptIn });
}

async function me(env: Env, request: Request): Promise<Response> {
  return json(toProfile(await requireUser(env, request)));
}

// ---------------------------------------------------------------- 방 목록, 방 만들기

const SIZES = [8, 16, 32];
const CLIPS = [0, 15, 30, 45, 60, 90, 120];
const LIST_DAYS = 14;

async function listRooms(env: Env, request: Request): Promise<Response> {
  const since = now() - LIST_DAYS * 24 * 3600 * 1000;
  // 내 정보도 같은 질의 안에서 찾아 DB를 한 번만 오간다.
  // 표지(첫 곡 썸네일, 끝난 방은 우승곡, 주제 선곡은 끝난 라운드에서 점수가 가장 높은 곡)는 곡이 공개된 뒤에만 보낸다. 모으는 중엔 누가 뭘 냈는지 비밀이라서.
  const { results } = await env.DB.prepare(
    `WITH me AS (SELECT id FROM users WHERE token = ?1)
     SELECT r.code, r.title, r.mode, r.status, r.created_at,
       (SELECT nickname FROM users WHERE id = r.host_user_id) AS host_name,
       (SELECT COUNT(*) FROM participants WHERE room_id = r.id) AS people,
       (SELECT COUNT(*) FROM entries WHERE room_id = r.id) AS songs,
       EXISTS (SELECT 1 FROM participants WHERE room_id = r.id AND user_id = (SELECT id FROM me)) AS joined,
       (r.host_user_id IS NOT NULL AND r.host_user_id = (SELECT id FROM me)) AS is_host,
       (EXISTS (SELECT 1 FROM room_hosts WHERE room_id = r.id AND user_id = (SELECT id FROM me))
         OR EXISTS (SELECT 1 FROM participants WHERE room_id = r.id AND is_host = 1 AND user_id = (SELECT id FROM me))) AS cohost,
       CASE WHEN r.mode = 'theme' THEN
         (SELECT e.thumbnail FROM entries e JOIN theme_ratings t ON t.entry_id = e.id
          WHERE e.room_id = r.id AND e.thumbnail IS NOT NULL AND (e.round < r.theme_round OR (e.round = r.theme_round AND r.theme_phase = 'result'))
          GROUP BY e.id ORDER BY AVG(t.score) DESC, e.created_at LIMIT 1)
       WHEN r.status = 'finished' THEN COALESCE(
         (SELECT e.thumbnail FROM matches m JOIN entries e ON e.id = m.winner WHERE m.room_id = r.id ORDER BY m.round DESC, m.idx DESC LIMIT 1),
         (SELECT thumbnail FROM entries WHERE room_id = r.id AND thumbnail IS NOT NULL ORDER BY created_at LIMIT 1))
       WHEN r.status != 'collecting' THEN
         (SELECT thumbnail FROM entries WHERE room_id = r.id AND thumbnail IS NOT NULL ORDER BY created_at LIMIT 1) END AS cover
     FROM rooms r WHERE r.created_at > ?2 AND r.hidden = 0
     ORDER BY CASE WHEN r.status = 'finished' THEN 1 ELSE 0 END, r.created_at DESC LIMIT 50`,
  )
    .bind(request.headers.get("x-user-token") ?? "", since)
    .all<{ code: string; title: string; mode: RoomMode; status: RoomStatus; created_at: number; host_name: string | null; people: number; songs: number; joined: number; is_host: number; cohost: number; cover: string | null }>();
  const rooms: RoomSummary[] = results.map((r) => ({
    code: r.code,
    title: r.title,
    mode: r.mode,
    status: r.status,
    hostName: r.host_name,
    participantCount: r.people,
    entryCount: r.songs,
    joined: !!r.joined,
    isHost: !!r.is_host,
    cohost: !r.is_host && !!r.cohost,
    createdAt: r.created_at,
    cover: r.cover,
  }));
  return json(rooms);
}

async function insertParticipant(env: Env, roomId: string, user: UserRow): Promise<ParticipantRow> {
  const p: ParticipantRow = { id: crypto.randomUUID(), room_id: roomId, nickname: user.nickname, token: randomToken(), user_id: user.id, is_host: 0 };
  try {
    await env.DB.prepare("INSERT INTO participants (id, room_id, nickname, token, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(p.id, roomId, p.nickname, p.token, user.id, now())
      .run();
  } catch (err) {
    if (String(err).includes("UNIQUE")) throw new HttpError(409, `이 방에 '${user.nickname}' 닉네임이 이미 있어요. 위에서 닉네임을 바꾼 뒤 참가해 주세요.`);
    throw err;
  }
  return p;
}

async function createRoom(env: Env, request: Request): Promise<Response> {
  const user = await requireUser(env, request);
  const body = await readBody<{ title: string; mode: RoomMode }>(request);
  const theme = body.mode === "theme";
  const title = cutChars(String(body.title ?? "").trim(), 60).trim() || `${user.nickname}의 음모론`;
  const hostToken = randomToken();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomCode();
    const id = crypto.randomUUID();
    try {
      await env.DB.prepare(
        "INSERT INTO rooms (id, code, title, host_token, host_user_id, per_person, max_size, clip_seconds, status, show_submitters, created_at, mode, theme_prompts) VALUES (?, ?, ?, ?, ?, 2, 16, ?, 'collecting', 0, ?, ?, ?)",
      )
        .bind(id, code, title, hostToken, user.id, theme ? 90 : 30, now(), theme ? "theme" : "tournament", theme ? JSON.stringify(Array(START_ROUNDS).fill("")) : null)
        .run();
    } catch (err) {
      if (String(err).includes("UNIQUE")) continue;
      throw err;
    }
    // 방을 만든 사람도 바로 참가자로 들어간다
    await insertParticipant(env, id, user);
    return json({ code, hostToken }, 201);
  }
  throw new HttpError(500, "방을 만들지 못했어요. 다시 해 주세요.");
}

async function updateRoom(env: Env, request: Request, room: RoomRow): Promise<Response> {
  await requireHost(env, request, room);
  const body = await readBody<{ title: string; perPerson: number; clipSeconds: number; maxSize: number; showSubmitters: boolean; prompts: string[] }>(request);
  const next = { ...room };
  if (body.prompts !== undefined) {
    requireMode(room, "theme");
    next.theme_prompts = await savePrompts(env.DB, room, cleanPrompts(body.prompts));
  }
  if (body.title !== undefined) next.title = cutChars(String(body.title).trim(), 60).trim() || room.title;
  if (body.perPerson !== undefined) next.per_person = clampInt(body.perPerson, 1, 5, room.per_person);
  if (body.clipSeconds !== undefined && CLIPS.includes(Number(body.clipSeconds))) next.clip_seconds = Number(body.clipSeconds);
  if (body.maxSize !== undefined && SIZES.includes(Number(body.maxSize)) && room.status !== "playing" && room.status !== "finished")
    next.max_size = Number(body.maxSize);
  if (body.showSubmitters !== undefined) next.show_submitters = body.showSubmitters ? 1 : 0;
  await env.DB.prepare("UPDATE rooms SET title = ?, per_person = ?, clip_seconds = ?, max_size = ?, show_submitters = ? WHERE id = ?")
    .bind(next.title, next.per_person, next.clip_seconds, next.max_size, next.show_submitters, room.id)
    .run();
  return json(await buildState(env, request, next));
}

// ---------------------------------------------------------------- 참가

async function join(env: Env, request: Request, room: RoomRow): Promise<Response> {
  const user = await requireUser(env, request);
  const existing = await findParticipant(env, request, room, user);
  if (existing) {
    if (!existing.user_id) await env.DB.prepare("UPDATE participants SET user_id = ? WHERE id = ?").bind(user.id, existing.id).run();
  } else {
    // 주제 선곡은 도중에 와도 다음 곡부터 점수를 매기고 다음 라운드에 곡을 낼 수 있다
    if (isTheme(room) && room.status === "finished") throw new HttpError(409, "이미 끝난 방이에요. 구경은 할 수 있어요.");
    if (!isTheme(room) && room.status !== "collecting") throw new HttpError(409, "곡을 다 모은 방이라 지금은 참가할 수 없어요. 구경은 할 수 있어요.");
    await insertParticipant(env, room.id, user);
  }
  return json(await buildState(env, request, room));
}

// ---------------------------------------------------------------- 곡 제출

const LONG_VIDEO_SECONDS = 15 * 60;

async function buildPreview(env: Env, room: RoomRow, p: ParticipantRow, input: string, startOverride?: number, replacing?: string): Promise<LinkPreview> {
  const parsed = parseLink(input);
  if (parsed.kind === "error") throw new HttpError(400, parsed.message);

  let platform: "youtube" | "spotify";
  let externalId: string;
  let start = 0;
  if (parsed.kind === "youtube") {
    platform = "youtube";
    externalId = parsed.id;
    start = parsed.start;
  } else if (parsed.kind === "spotify") {
    platform = "spotify";
    externalId = parsed.id;
  } else {
    platform = "spotify";
    externalId = await resolveSpotifyShortLink(parsed.url);
  }

  const { results } = await env.DB.prepare("SELECT * FROM entries WHERE room_id = ?").bind(room.id).all<EntryRow>();
  const existing = results.filter((e) => e.id !== replacing);
  const dup = existing.find((e) => e.platform === platform && e.external_id === externalId);
  if (dup) {
    // 누가 냈는지는 숨긴다
    throw new HttpError(409, dup.participant_id === p.id ? "이미 낸 곡이에요." : "이미 이 방에 있는 곡이에요. 다른 곡을 골라 주세요.");
  }

  const meta = platform === "youtube" ? await youtubeMeta(externalId, env.YOUTUBE_API_KEY) : await spotifyMeta(externalId);

  if (startOverride !== undefined) start = startOverride;
  if (platform === "spotify") start = 0; // 스포티파이 임베드는 곡 중간부터 틀 수 없다
  if (meta.durationSeconds && start >= meta.durationSeconds) start = 0;

  const warnings: string[] = [];
  const similar = existing.find((e) => isSimilarTitle(e.title, meta.title));
  if (similar) warnings.push("제목이 비슷한 곡이 이미 있어요. 같은 곡이 아닌지 확인해 주세요.");

  const needsConfirm =
    platform === "youtube" && meta.durationSeconds && meta.durationSeconds > LONG_VIDEO_SECONDS
      ? `${fmtLength(meta.durationSeconds)}짜리 영상이에요. 이 영상이 맞나요?`
      : null;

  return {
    platform,
    externalId,
    title: meta.title,
    artist: meta.artist,
    thumbnail: meta.thumbnail,
    startSeconds: start,
    durationSeconds: meta.durationSeconds,
    needsConfirm,
    warnings,
  };
}

async function countMine(env: Env, room: RoomRow, p: ParticipantRow): Promise<number> {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS c FROM entries WHERE participant_id = ?${roundSql(room)}`).bind(p.id).first<{ c: number }>();
  return row?.c ?? 0;
}

const KEPT = "그사이 듣기가 시작돼서 바꾸지 못했어요. 원래 낸 곡으로 들어요.";

/** 낸 곡을 바꾸는 중이면 그 곡의 id. 주제 선곡에서 이번 라운드에 내가 낸 곡만 바꿀 수 있다 */
async function replacingId(env: Env, room: RoomRow, p: ParticipantRow, id: unknown): Promise<string | undefined> {
  if (id === undefined) return undefined;
  requireMode(room, "theme");
  const e = await env.DB.prepare(`SELECT id FROM entries WHERE id = ? AND participant_id = ?${roundSql(room)}`).bind(String(id), p.id).first<{ id: string }>();
  if (!e) throw new HttpError(409, "낸 곡이 이미 바뀌었어요. 화면을 다시 확인해 주세요.");
  return e.id;
}

async function preview(env: Env, request: Request, room: RoomRow): Promise<Response> {
  const body = await readBody<{ url: string; replace?: string }>(request);
  requireCollecting(room, body.replace ? KEPT : undefined);
  const p = await requireParticipant(env, request, room);
  const replacing = await replacingId(env, room, p, body.replace);
  if (!replacing && (await countMine(env, room, p)) >= limitOf(room)) throw new HttpError(409, limitMessage(room));
  return json(await buildPreview(env, room, p, String(body.url ?? ""), undefined, replacing));
}

async function addEntry(env: Env, request: Request, room: RoomRow): Promise<Response> {
  const body = await readBody<{ url: string; startSeconds: number; confirmed: boolean; replace?: string }>(request);
  requireCollecting(room, body.replace ? KEPT : undefined);
  const p = await requireParticipant(env, request, room);
  const replacing = await replacingId(env, room, p, body.replace);
  if (!replacing && (await countMine(env, room, p)) >= limitOf(room)) throw new HttpError(409, limitMessage(room));
  const start = body.startSeconds !== undefined ? clampInt(body.startSeconds, 0, 24 * 3600, 0) : undefined;
  const pv = await buildPreview(env, room, p, String(body.url ?? ""), start, replacing);
  if (pv.needsConfirm && !body.confirmed) throw new HttpError(409, pv.needsConfirm, { needsConfirm: true, preview: pv });
  const id = crypto.randomUUID();
  try {
    if (replacing) {
      // 한 문장으로 바꿔서, 새 곡이 들어가는 순간까지 원래 곡이 남아 있다. 그사이 듣기가 시작됐으면 아무것도 바뀌지 않는다.
      // 듣다가 되돌아온 라운드라면 원래 곡이 받은 점수는 지운다
      const [res] = await env.DB.batch([
        env.DB.prepare(
          `UPDATE entries SET id = ?, platform = ?, external_id = ?, title = ?, artist = ?, thumbnail = ?, start_seconds = ?, duration_seconds = ?, created_at = ?
           WHERE id = ? AND ${openSql(room)}`,
        ).bind(id, pv.platform, pv.externalId, pv.title, pv.artist, pv.thumbnail, pv.startSeconds, pv.durationSeconds, now(), replacing, room.id),
        env.DB.prepare("DELETE FROM theme_ratings WHERE entry_id = ?1 AND NOT EXISTS (SELECT 1 FROM entries WHERE id = ?1)").bind(replacing),
      ]);
      if (!res.meta.changes) {
        const open = await env.DB.prepare(`SELECT 1 AS x WHERE ${openSql(room)}`).bind(room.id).first();
        throw new HttpError(409, open ? "낸 곡이 이미 바뀌었어요. 화면을 다시 확인해 주세요." : KEPT);
      }
      return json(await buildState(env, request, room));
    }
    // 곡 수 제한과 마감 여부를 넣는 문장 안에서 같이 확인한다 (동시에 여러 곡을 내도 넘지 않게)
    const res = await env.DB.prepare(
      `INSERT INTO entries (id, room_id, participant_id, platform, external_id, title, artist, thumbnail, start_seconds, duration_seconds, created_at, round)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM entries WHERE participant_id = ?${roundSql(room)}) < ?
         AND ${openSql(room)}`,
    )
      .bind(id, room.id, p.id, pv.platform, pv.externalId, pv.title, pv.artist, pv.thumbnail, pv.startSeconds, pv.durationSeconds, now(), isTheme(room) ? room.theme_round : null, p.id, limitOf(room), room.id)
      .run();
    if (!res.meta.changes) {
      if (!(await env.DB.prepare(`SELECT 1 AS x WHERE ${openSql(room)}`).bind(room.id).first())) throw new HttpError(409, "곡 제출이 마감됐어요.");
      throw new HttpError(409, limitMessage(room));
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (String(err).includes("UNIQUE")) throw new HttpError(409, "이미 이 방에 있는 곡이에요. 다른 곡을 골라 주세요.");
    throw err;
  }
  return json(await buildState(env, request, room), 201);
}

async function getOwnEntry(env: Env, request: Request, room: RoomRow, entryId: string): Promise<EntryRow> {
  requireCollecting(room);
  const p = await requireParticipant(env, request, room);
  const e = await env.DB.prepare("SELECT * FROM entries WHERE id = ? AND room_id = ?").bind(entryId, room.id).first<EntryRow>();
  if (!e || e.participant_id !== p.id || (isTheme(room) && e.round !== room.theme_round)) throw new HttpError(404, "내가 낸 곡만 고칠 수 있어요.");
  return e;
}

/** 토너먼트가 진행 중이면 호스트가 어느 곡이든 시작 위치를 바꿀 수 있다. 곡과 대진표, 고른 결과는 그대로다 */
async function entryToTune(env: Env, request: Request, room: RoomRow, entryId: string): Promise<EntryRow> {
  if (isTheme(room) || room.status !== "playing") return getOwnEntry(env, request, room, entryId);
  await requireHost(env, request, room);
  const e = await env.DB.prepare("SELECT * FROM entries WHERE id = ? AND room_id = ?").bind(entryId, room.id).first<EntryRow>();
  if (!e) throw new HttpError(404, "곡을 찾지 못했어요. 화면을 새로 불러와 주세요.");
  return e;
}

async function updateEntry(env: Env, request: Request, room: RoomRow, entryId: string): Promise<Response> {
  const e = await entryToTune(env, request, room, entryId);
  const body = await readBody<{ startSeconds: number }>(request);
  let start = e.platform === "youtube" ? clampInt(body.startSeconds, 0, 24 * 3600, e.start_seconds) : 0;
  if (e.duration_seconds && start >= e.duration_seconds) start = 0;
  await env.DB.prepare("UPDATE entries SET start_seconds = ? WHERE id = ?").bind(start, e.id).run();
  return json(await buildState(env, request, room));
}

async function deleteEntry(env: Env, request: Request, room: RoomRow, entryId: string): Promise<Response> {
  // 호스트는 토너먼트 시작 전(곡 모으기·곡 공개)까지 누구 곡이든 뺄 수 있다
  // (주제 선곡은 아무도 남의 곡을 뺄 수 없다. 안 나오는 곡은 넘기면 된다)
  if (!isTheme(room) && (await isHostRequest(env, request, room))) {
    if (room.status !== "collecting" && room.status !== "revealed") {
      throw new HttpError(409, "토너먼트가 시작돼서 곡을 뺄 수 없어요. 대진표가 깨져요.");
    }
    const res = await env.DB.prepare(
      "DELETE FROM entries WHERE id = ? AND room_id = ? AND EXISTS (SELECT 1 FROM rooms WHERE id = ? AND status IN ('collecting','revealed'))",
    )
      .bind(entryId, room.id, room.id)
      .run();
    if (!res.meta.changes) {
      const fresh = await env.DB.prepare("SELECT status FROM rooms WHERE id = ?").bind(room.id).first<{ status: RoomStatus }>();
      if (fresh && fresh.status !== "collecting" && fresh.status !== "revealed") throw new HttpError(409, "토너먼트가 시작돼서 곡을 뺄 수 없어요. 대진표가 깨져요.");
      throw new HttpError(404, "곡을 찾지 못했어요. 이미 빠졌을 수 있어요.");
    }
    return json(await buildState(env, request, room));
  }
  const e = await getOwnEntry(env, request, room, entryId);
  // 내 곡 빼기도 곡 모으는 중일 때만(그사이 마감됐으면 그대로 둔다)
  const [res] = await env.DB.batch([
    env.DB.prepare(`DELETE FROM entries WHERE id = ? AND ${openSql(room)}`).bind(e.id, room.id),
    // 듣다가 곡 고르기로 되돌아온 라운드에는 이미 받은 점수가 있을 수 있다
    env.DB.prepare("DELETE FROM theme_ratings WHERE entry_id = ?1 AND NOT EXISTS (SELECT 1 FROM entries WHERE id = ?1)").bind(e.id),
  ]);
  if (!res.meta.changes) throw new HttpError(409, "곡 제출이 마감됐어요.");
  return json(await buildState(env, request, room));
}

// ---------------------------------------------------------------- 상태 (방 화면 하나가 이것만 불러온다)

type PersonRow = { id: string; nickname: string; token: string; user_id: string | null; is_host: number; real_name: string | null };

/** 방 화면에 필요한 것을 DB 한 번 왕복(batch)으로 다 읽는다. room이 없으면 코드로 방도 같이 읽는다. */
async function loadStateRows(env: Env, request: Request, key: { id: string } | { code: string }) {
  const R = "id" in key ? "?1" : "(SELECT id FROM rooms WHERE code = ?1)";
  const k = "id" in key ? key.id : key.code.toUpperCase();
  const stmts = [
    env.DB.prepare("SELECT * FROM users WHERE token = ?").bind(request.headers.get("x-user-token") ?? ""),
    env.DB.prepare(
      `SELECT p.id, p.nickname, p.token, p.user_id, p.is_host, u.real_name FROM participants p LEFT JOIN users u ON u.id = p.user_id WHERE p.room_id = ${R} ORDER BY p.created_at`,
    ).bind(k),
    env.DB.prepare(`SELECT * FROM entries WHERE room_id = ${R} ORDER BY created_at`).bind(k),
    env.DB.prepare(`SELECT * FROM matches WHERE room_id = ${R} ORDER BY round, idx`).bind(k),
    env.DB.prepare(`SELECT * FROM room_playlists WHERE room_id = ${R} ORDER BY provider DESC`).bind(k),
    env.DB.prepare("SELECT provider FROM oauth_accounts"),
  ];
  // 방을 만든 사람과 추가된 호스트
  stmts.push(
    env.DB.prepare(
      `SELECT u.id, u.nickname, 1 AS creator, 0 AS t FROM rooms r JOIN users u ON u.id = r.host_user_id WHERE r.id = ${R}
       UNION ALL SELECT u.id, u.nickname, 0, h.created_at FROM room_hosts h JOIN users u ON u.id = h.user_id WHERE h.room_id = ${R}
       ORDER BY creator DESC, t`,
    ).bind(k),
  );
  stmts.push(env.DB.prepare(`SELECT entry_id, participant_id, score FROM theme_ratings WHERE room_id = ${R}`).bind(k));
  if ("code" in key) stmts.push(env.DB.prepare("SELECT * FROM rooms WHERE code = ?").bind(k));
  const res = await env.DB.batch(stmts);
  return {
    user: ((res[0].results[0] as unknown as UserRow | undefined) ?? null) as UserRow | null,
    people: res[1].results as unknown as PersonRow[],
    entries: res[2].results as unknown as EntryRow[],
    matchRows: res[3].results as unknown as MatchRow[],
    playlistRows: res[4].results as unknown as JobRow[],
    providers: (res[5].results as unknown as { provider: string }[]).map((r) => r.provider),
    hostRows: res[6].results as unknown as { id: string; nickname: string; creator: number }[],
    ratings: res[7].results as unknown as RatingRow[],
    room: "code" in key ? ((res[8].results[0] as unknown as RoomRow | undefined) ?? null) : null,
  };
}

type StateRows = Awaited<ReturnType<typeof loadStateRows>>;

async function buildState(env: Env, request: Request, room: RoomRow, preloaded?: StateRows): Promise<RoomState> {
  const rows = preloaded ?? (await loadStateRows(env, request, { id: room.id }));
  const { user, people, entries, matchRows } = rows;
  const partToken = request.headers.get("x-participant-token");
  const names = new Map(people.map((p) => [p.id, p.nickname]));
  const me = (user && people.find((p) => p.user_id === user.id)) || (partToken ? people.find((p) => p.token === partToken) : undefined);
  const isOwner = isOwnerOf(request, room, user);
  const isHost = isOwner || me?.is_host === 1 || (!!user && rows.hostRows.some((h) => h.id === user.id));

  // 호스트 명단: 만든 사람, 회원 중에서 추가된 사람, 참가자로 지정된 사람
  const hosts: RoomHost[] = [];
  const hostUsers = new Set<string>();
  for (const h of rows.hostRows) {
    if (hostUsers.has(h.id)) continue;
    hostUsers.add(h.id);
    const p = people.find((x) => x.user_id === h.id);
    hosts.push({ id: isHost ? `u-${h.id}` : null, nickname: p?.nickname ?? h.nickname, creator: h.creator === 1, joined: !!p });
  }
  for (const p of people) {
    if (p.is_host !== 1 || (p.user_id && hostUsers.has(p.user_id))) continue;
    hosts.push({ id: isHost ? (p.user_id ? `u-${p.user_id}` : `p-${p.id}`) : null, nickname: p.nickname, creator: false, joined: true });
  }

  // 주제 선곡에서는 이번 라운드에 낸 곡만 센다. 무슨 곡인지는 보내지 않는다
  const theme = isTheme(room);
  const mineNow = (e: EntryRow) => !theme || e.round === room.theme_round;
  const counts = new Map<string, number>();
  for (const e of entries.filter(mineNow)) counts.set(e.participant_id, (counts.get(e.participant_id) ?? 0) + 1);

  const info: RoomInfo = {
    code: room.code,
    title: room.title,
    mode: theme ? "theme" : "tournament",
    perPerson: limitOf(room),
    maxSize: room.max_size,
    clipSeconds: room.clip_seconds,
    showSubmitters: room.show_submitters === 1,
    status: room.status,
    participantCount: people.length,
    entryCount: entries.length,
  };

  const revealed = !theme && room.status !== "collecting";
  const withNames = revealed && room.show_submitters === 1;
  const songs = revealed ? entries.map((e) => toSong(e, withNames ? (names.get(e.participant_id) ?? "") : undefined)) : null;

  let bracket: BracketData | null = null;
  if ((room.status === "playing" || room.status === "finished") && room.bracket_size && matchRows.length) {
    const hasByes = matchRows.some((m) => m.is_bye === 1);
    const labels = roundLabels(room.bracket_size, hasByes);
    const matches: MatchView[] = matchRows.map((m) => ({
      id: m.id,
      round: m.round,
      idx: m.idx,
      a: m.entry_a,
      b: m.entry_b,
      winner: m.winner,
      isBye: m.is_bye === 1,
    }));
    const current = matchRows.find((m) => !m.winner && m.entry_a && m.entry_b) ?? null;
    const progress = labels.map((label, r) => {
      const inRound = matchRows.filter((m) => m.round === r && m.is_bye === 0);
      return { label, done: inRound.filter((m) => m.winner).length, total: inRound.length };
    });
    const champion = matchRows[matchRows.length - 1]?.winner ?? null;
    let reached: Record<string, string> | null = null;
    if (room.status === "finished") {
      reached = {};
      const lastRound = labels.length - 1;
      for (const e of entries) {
        if (e.id === champion) {
          reached[e.id] = "우승";
          continue;
        }
        let best = -1;
        for (const m of matchRows) {
          if (!m.is_bye && (m.entry_a === e.id || m.entry_b === e.id)) best = Math.max(best, m.round);
        }
        reached[e.id] = best === -1 ? "추첨에서 빠짐" : best === lastRound ? "준우승" : labels[best];
      }
    }
    const last = matchRows.filter((m) => !m.is_bye && m.winner && m.decided_seq).sort((x, y) => (y.decided_seq ?? 0) - (x.decided_seq ?? 0))[0];
    bracket = {
      bracketSize: room.bracket_size,
      roundLabels: labels,
      matches,
      currentMatchId: current?.id ?? null,
      progress,
      champion,
      lastWinner: last?.winner ?? null,
      reached,
    };
  }

  const decided = matchRows.some((m) => !m.is_bye && m.winner);

  // 끝난 방의 플레이리스트. 다른 사람에게는 다 만든 것만, 스포티파이는 공개로 만든 것만 보인다(비공개는 링크로 열 수 없다).
  let playlists: PlaylistView[] = [];
  let playlistOptions: RoomState["playlistOptions"] = null;
  if (room.status === "finished") {
    const currentKey = (theme ? rankTheme(room, entries, rows.ratings) : rankFinished(entries, matchRows)).map((e) => e.id).join(",");
    playlists = rows.playlistRows
      .map((r) => toView(r, currentKey, isHost))
      .filter((v) => isHost || (v.status === "done" && !v.stale && (v.provider !== "spotify" || v.isPublic)));
    if (isHost) playlistOptions = availabilityFrom(env, rows.providers);
  }

  return {
    room: info,
    isHost,
    isOwner,
    canDelete: canDeleteRoom(request, room, user),
    me: me
      ? { nickname: me.nickname, entries: entries.filter((e) => e.participant_id === me.id && mineNow(e)).map((e) => toSong(e)) }
      : null,
    // 본명은 방을 만든 사람에게만 보낸다(들어올 때 그렇게 안내했다). 지정된 호스트에게는 보내지 않는다.
    // 시작한 뒤에는 화면을 다 같이 보므로 만든 사람에게도 보내지 않는다.
    participants: people.map((p) => {
      const creator = !!p.user_id && p.user_id === room.host_user_id;
      return {
        id: isHost ? p.id : null,
        nickname: p.nickname,
        realName: isOwner && room.status === "collecting" ? p.real_name : null,
        count: counts.get(p.id) ?? 0,
        role: creator ? ("creator" as const) : p.is_host === 1 || (p.user_id && hostUsers.has(p.user_id)) ? ("host" as const) : null,
      };
    }),
    hosts,
    songs,
    bracket,
    theme: theme ? themeView(room, entries, people, rows.ratings, me?.id ?? null, isHost, (e) => toSong(e)) : null,
    canReopen: !theme && isHost && (room.status === "revealed" || (room.status === "playing" && !decided)),
    playlists,
    playlistOptions,
  };
}

/** 방 화면이 3초마다 부르는 요청. 방·내 정보·사람·곡·대진·플레이리스트를 DB 한 번 왕복으로 읽는다. */
async function stateByCode(env: Env, request: Request, code: string, ctx: ExecutionContext): Promise<Response> {
  const rows = await loadStateRows(env, request, { code });
  const room = rows.room;
  if (!room) throw new HttpError(404, "방을 찾지 못했어요. 방 목록에서 다시 골라 주세요.");
  if (room.status === "finished") {
    // 만드는 중인 플레이리스트가 있으면 화면이 새로 불러올 때마다 조금씩 이어서 만든다
    const t = now();
    if ((rows.playlistRows as (JobRow & { lease_until?: number })[]).some((r) => r.status === "pending" && (r.lease_until ?? 0) < t)) {
      ctx.waitUntil(runPlaylistStep(env, room.id).catch((err) => console.error("playlist step", err)));
    }
  }
  return json(await buildState(env, request, room, rows));
}

// ---------------------------------------------------------------- 호스트: 플레이리스트 만들기

async function makePlaylists(env: Env, request: Request, room: RoomRow, ctx: ExecutionContext): Promise<Response> {
  await requireHost(env, request, room);
  if (room.status !== "finished") throw new HttpError(409, "끝난 뒤에 만들 수 있어요.");
  const body = await readBody<{ providers: unknown[]; spotifyPublic: boolean }>(request);
  const providers = [...new Set((Array.isArray(body.providers) ? body.providers : []).filter(isProvider))];
  if (!providers.length) throw new HttpError(400, "스포티파이나 유튜브 뮤직 중 하나 이상 골라 주세요.");
  const avail = await availability(env);
  for (const p of providers) {
    const label = p === "spotify" ? "스포티파이" : "유튜브";
    if (avail[p] === "notConfigured") throw new HttpError(400, `${label} 연결 설정이 아직 없어요. 관리자에게 설정을 부탁해 주세요.`);
    if (avail[p] === "notConnected") throw new HttpError(400, `${label} 계정이 아직 연결되지 않았어요. 관리자 화면에서 먼저 연결해 주세요.`);
  }
  const [entriesRes, matchesRes, ratingsRes] = await env.DB.batch([
    env.DB.prepare("SELECT * FROM entries WHERE room_id = ? ORDER BY created_at").bind(room.id),
    env.DB.prepare("SELECT * FROM matches WHERE room_id = ? ORDER BY round, idx").bind(room.id),
    env.DB.prepare("SELECT entry_id, participant_id, score FROM theme_ratings WHERE room_id = ?").bind(room.id),
  ]);
  const ranked = isTheme(room)
    ? rankTheme(room, entriesRes.results as unknown as EntryRow[], ratingsRes.results as unknown as RatingRow[])
    : rankFinished(entriesRes.results as unknown as EntryRow[], matchesRes.results as unknown as MatchRow[]);
  if (!ranked.length) throw new HttpError(409, "결과가 없어서 만들 수 없어요.");
  const key = ranked.map((e) => e.id).join(",");
  const items = JSON.stringify(makeItems(ranked));
  const matches = matchesRes.results as unknown as MatchRow[];
  const finishedAt = Math.max(0, ...matches.map((m) => m.decided_at ?? 0)) || now();
  const submitter = await env.DB.prepare(
    "SELECT p.nickname, u.real_name FROM participants p LEFT JOIN users u ON u.id = p.user_id WHERE p.id = ?",
  )
    .bind(ranked[0].participant_id)
    .first<{ nickname: string; real_name: string | null }>();
  const name = cutChars(playlistTitle(room.title, finishedAt), 100);
  const description = winnerDescription(ranked[0], { realName: submitter?.real_name ?? null, nickname: submitter?.nickname ?? "익명" });
  // 같은 결과로 이미 만들었거나 만드는 중이면 그대로 둔다(두 번 눌러도 하나만).
  // 실패했던 것은 이어서 다시 한다. 결과가 바뀌었으면 예전 플레이리스트를 새 순서로 바꾼다.
  const same = "result_key = excluded.result_key";
  await env.DB.batch(
    providers.map((p) =>
      env.DB.prepare(
        `INSERT INTO room_playlists (room_id, provider, status, result_key, public, name, description, items, lease_until, updated_at)
         VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, 0, ?)
         ON CONFLICT(room_id, provider) DO UPDATE SET
           status = CASE WHEN ${same} AND status != 'failed' THEN status ELSE 'pending' END,
           error = CASE WHEN ${same} AND status != 'failed' THEN error ELSE NULL END,
           replace_id = CASE WHEN ${same} THEN replace_id ELSE COALESCE(playlist_id, replace_id) END,
           playlist_id = CASE WHEN ${same} THEN playlist_id ELSE NULL END,
           url = CASE WHEN ${same} THEN url ELSE NULL END,
           items = CASE WHEN ${same} THEN items ELSE excluded.items END,
           name = CASE WHEN ${same} AND playlist_id IS NOT NULL THEN name ELSE excluded.name END,
           description = CASE WHEN ${same} AND playlist_id IS NOT NULL THEN description ELSE excluded.description END,
           public = CASE WHEN ${same} THEN public ELSE excluded.public END,
           lease_until = CASE WHEN ${same} THEN lease_until ELSE 0 END,
           updated_at = excluded.updated_at,
           result_key = excluded.result_key`,
      ).bind(room.id, p, key, p === "spotify" && body.spotifyPublic === true ? 1 : 0, name, description, items, now()),
    ),
  );
  ctx.waitUntil(runPlaylistStep(env, room.id).catch((err) => console.error("playlist step", err)));
  return json(await buildState(env, request, room));
}

// ---------------------------------------------------------------- 호스트: 다른 회원을 호스트로

/**
 * 호스트로 추가할 수 있는 회원 전체. 닉네임만 보낸다.
 * 본명은 가입 화면에서 안내한 대로 "내가 들어간 방을 만든 사람"에게만: 이 방에 참가한 회원의 것만 만든 사람에게, 시작하기 전까지만 보낸다.
 * 가입한 날과 방 수는 닉네임이 겹쳐 구별이 필요한 회원만 보낸다.
 */
async function listMembers(env: Env, request: Request, room: RoomRow): Promise<Response> {
  const user = await getUser(env, request);
  await requireHost(env, request, room);
  const owner = isOwnerOf(request, room, user);
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.nickname, u.real_name, u.created_at,
       (SELECT COUNT(*) FROM participants WHERE user_id = u.id) AS rooms,
       p.id IS NOT NULL AS joined,
       (u.id = ?2 OR COALESCE(p.is_host, 0) = 1 OR EXISTS (SELECT 1 FROM room_hosts WHERE room_id = ?1 AND user_id = u.id)) AS is_host
     FROM users u LEFT JOIN participants p ON p.room_id = ?1 AND p.user_id = u.id
     GROUP BY u.id ORDER BY joined DESC, u.nickname, u.created_at DESC`,
  )
    .bind(room.id, room.host_user_id ?? "")
    .all<{ id: string; nickname: string; real_name: string; created_at: number; rooms: number; joined: number; is_host: number }>();
  const same = new Map<string, number>();
  for (const r of results) same.set(r.nickname, (same.get(r.nickname) ?? 0) + 1);
  const members: Member[] = results.map((r) => ({
    id: r.id,
    nickname: r.nickname,
    realName: owner && r.joined && room.status === "collecting" ? r.real_name : null,
    joined: !!r.joined,
    isHost: !!r.is_host,
    same: same.get(r.nickname)! > 1 ? { since: r.created_at, rooms: r.rooms } : null,
  }));
  return json(members);
}

/** 고른 회원을 한 번에 호스트로 추가한다. 추가만 하므로 다른 호스트가 같이 저장해도 서로 지우지 않는다. 한 명이라도 없으면 아무도 넣지 않는다. */
async function addHosts(env: Env, request: Request, room: RoomRow): Promise<Response> {
  await requireHost(env, request, room);
  const body = await readBody<{ userIds: unknown[] }>(request);
  const ids = Array.isArray(body.userIds) ? [...new Set(body.userIds)] : [];
  if (!ids.length || ids.length > 200 || ids.some((x) => typeof x !== "string")) throw new HttpError(400, "호스트로 추가할 사람을 골라 주세요.");
  const list = JSON.stringify(ids);
  const found = "(SELECT COUNT(*) FROM users WHERE id IN (SELECT value FROM json_each(?1)))";
  const [count] = await env.DB.batch([
    env.DB.prepare(`SELECT ${found} AS c`).bind(list),
    env.DB.prepare(
      `INSERT OR IGNORE INTO room_hosts (room_id, user_id, created_at)
       SELECT ?2, u.id, ?3 FROM users u WHERE u.id IN (SELECT value FROM json_each(?1)) AND ${found} = ?4 AND u.id != ?5`,
    ).bind(list, room.id, now(), ids.length, room.host_user_id ?? ""),
  ]);
  if ((count.results[0] as { c: number }).c !== ids.length) throw new HttpError(404, "찾을 수 없는 회원이 있어서 아무도 추가하지 않았어요. 목록을 다시 열어 주세요.");
  return json(await buildState(env, request, room));
}

/** 호스트 한 명을 뺀다. id는 "u-회원" 또는 회원 정보가 없는 예전 참가자면 "p-참가자" */
async function removeHost(env: Env, request: Request, room: RoomRow, hostId: string): Promise<Response> {
  await requireHost(env, request, room);
  const kind = hostId.slice(0, 2);
  const id = hostId.slice(2);
  if (kind !== "u-" && kind !== "p-") throw new HttpError(404, "호스트를 찾지 못했어요.");
  if (kind === "u-" && id === room.host_user_id) throw new HttpError(409, "방을 만든 사람은 항상 호스트예요.");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM room_hosts WHERE room_id = ? AND user_id = ?").bind(room.id, kind === "u-" ? id : ""),
    env.DB.prepare(`UPDATE participants SET is_host = 0 WHERE room_id = ? AND ${kind === "u-" ? "user_id" : "id"} = ?`).bind(room.id, id),
  ]);
  return json(await buildState(env, request, room));
}

/** 새로 고치지 않은 예전 화면이 부르는 주소: 참가자 한 명 지정·해제 */
async function setCohost(env: Env, request: Request, room: RoomRow, participantId: string): Promise<Response> {
  await requireHost(env, request, room);
  const body = await readBody<{ isHost: boolean }>(request);
  if (typeof body.isHost !== "boolean") throw new HttpError(400, "호스트로 지정할지 해제할지 알려 주세요.");
  const p = await env.DB.prepare("SELECT * FROM participants WHERE id = ? AND room_id = ?").bind(participantId, room.id).first<ParticipantRow>();
  if (!p) throw new HttpError(404, "참가자를 찾지 못했어요. 이미 나갔을 수 있어요.");
  if (p.user_id && p.user_id === room.host_user_id) throw new HttpError(409, "방을 만든 사람은 항상 호스트예요.");
  if (!body.isHost) return removeHost(env, request, room, p.user_id ? `u-${p.user_id}` : `p-${p.id}`);
  await env.DB.prepare("UPDATE participants SET is_host = 1 WHERE id = ? AND room_id = ?").bind(p.id, room.id).run();
  return json(await buildState(env, request, room));
}

// ---------------------------------------------------------------- 방 삭제

/** 방과 그 방에 딸린 것을 모두 지운다. 관리자 화면과 방을 만든 사람이 같이 쓴다. */
async function deleteRoomRows(env: Env, roomId: string): Promise<void> {
  await env.DB.batch([
    ...["room_playlists", "theme_ratings", "matches", "entries", "participants", "room_hosts"].map((table) => env.DB.prepare(`DELETE FROM ${table} WHERE room_id = ?`).bind(roomId)),
    env.DB.prepare("DELETE FROM rooms WHERE id = ?").bind(roomId),
  ]);
}

async function deleteOwnRoom(env: Env, request: Request, room: RoomRow): Promise<Response> {
  if (!canDeleteRoom(request, room, await getUser(env, request))) throw new HttpError(403, "방을 만든 사람만 지울 수 있어요.");
  // 실수로 지우지 않게 방 이름을 한 번 더 받는다
  const body = await readBody<{ confirmTitle: string }>(request);
  if (typeof body.confirmTitle !== "string" || !sameTitle(body.confirmTitle, room.title)) throw new HttpError(400, "방 이름을 똑같이 적어야 지울 수 있어요.");
  await deleteRoomRows(env, room.id);
  return json({ ok: true });
}

// ---------------------------------------------------------------- 호스트: 공개, 시작, 다시 받기

async function reveal(env: Env, request: Request, room: RoomRow): Promise<Response> {
  await requireHost(env, request, room);
  requireMode(room, "tournament");
  if (room.status !== "collecting") throw new HttpError(409, "이미 공개했어요.");
  const c = await env.DB.prepare("SELECT COUNT(*) AS c FROM entries WHERE room_id = ?").bind(room.id).first<{ c: number }>();
  if ((c?.c ?? 0) < 2) throw new HttpError(400, "곡이 2곡 이상 모여야 공개할 수 있어요.");
  await env.DB.prepare("UPDATE rooms SET status = 'revealed' WHERE id = ? AND status = 'collecting'").bind(room.id).run();
  return json(await buildState(env, request, { ...room, status: "revealed" }));
}

async function start(env: Env, request: Request, room: RoomRow): Promise<Response> {
  await requireHost(env, request, room);
  if (isTheme(room)) {
    await startTheme(env.DB, room);
    return json(await buildState(env, request, await getRoom(env, room.code)));
  }
  if (room.status !== "collecting" && room.status !== "revealed") throw new HttpError(409, "이미 토너먼트를 시작했어요.");
  const body = await readBody<{ size: number }>(request);
  const limit = SIZES.includes(Number(body.size)) ? Number(body.size) : room.max_size;
  const { results: entries } = await env.DB.prepare("SELECT id, participant_id FROM entries WHERE room_id = ?")
    .bind(room.id)
    .all<{ id: string; participant_id: string }>();
  if (entries.length < 2) throw new HttpError(400, "곡이 2곡 이상 모여야 시작할 수 있어요.");

  const seedBuf = new Uint32Array(1);
  crypto.getRandomValues(seedBuf);
  const seed = seedBuf[0];
  const bracket = generateBracket(
    entries.map((e) => ({ id: e.id, owner: e.participant_id })),
    limit,
    seed,
  );

  // 모든 라운드의 대결 칸을 미리 만든다. 부전승은 바로 다음 라운드로 올린다.
  const rounds = Math.log2(bracket.size);
  const grid: { a: string | null; b: string | null; winner: string | null; bye: boolean }[][] = [];
  for (let r = 0; r < rounds; r++) {
    const count = bracket.size / 2 ** (r + 1);
    grid.push(Array.from({ length: count }, () => ({ a: null, b: null, winner: null, bye: false })));
  }
  bracket.firstRound.forEach((slot, i) => {
    grid[0][i] = { a: slot.a, b: slot.b, winner: slot.b === null ? slot.a : null, bye: slot.b === null };
    if (slot.b === null && rounds > 1) {
      const next = grid[1][Math.floor(i / 2)];
      if (i % 2 === 0) next.a = slot.a;
      else next.b = slot.a;
    }
  });

  const stmts: D1PreparedStatement[] = [env.DB.prepare("DELETE FROM matches WHERE room_id = ?").bind(room.id)];
  grid.forEach((row, r) =>
    row.forEach((m, i) =>
      stmts.push(
        env.DB.prepare("INSERT INTO matches (room_id, round, idx, entry_a, entry_b, winner, is_bye) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(
          room.id,
          r,
          i,
          m.a,
          m.b,
          m.winner,
          m.bye ? 1 : 0,
        ),
      ),
    ),
  );
  stmts.push(
    env.DB.prepare("UPDATE rooms SET status = 'playing', seed = ?, bracket_size = ?, max_size = ? WHERE id = ?").bind(seed, bracket.size, limit, room.id),
  );
  await env.DB.batch(stmts);
  return json(await buildState(env, request, { ...room, status: "playing", seed, bracket_size: bracket.size, max_size: limit }));
}

async function reopen(env: Env, request: Request, room: RoomRow): Promise<Response> {
  await requireHost(env, request, room);
  requireMode(room, "tournament");
  if (room.status === "playing") {
    const decided = await env.DB.prepare("SELECT COUNT(*) AS c FROM matches WHERE room_id = ? AND is_bye = 0 AND winner IS NOT NULL")
      .bind(room.id)
      .first<{ c: number }>();
    if ((decided?.c ?? 0) > 0) throw new HttpError(409, "이미 대결을 시작해서 다시 받을 수 없어요.");
  } else if (room.status !== "revealed") {
    throw new HttpError(409, "지금은 곡을 다시 받을 수 없어요.");
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM matches WHERE room_id = ?").bind(room.id),
    env.DB.prepare("UPDATE rooms SET status = 'collecting', seed = NULL, bracket_size = NULL WHERE id = ?").bind(room.id),
  ]);
  return json(await buildState(env, request, { ...room, status: "collecting", seed: null, bracket_size: null }));
}

// ---------------------------------------------------------------- 호스트: 승자 선택, 되돌리기

async function decide(env: Env, request: Request, room: RoomRow, matchId: number): Promise<Response> {
  await requireHost(env, request, room);
  requireMode(room, "tournament");
  if (room.status !== "playing") throw new HttpError(409, "진행 중이 아니에요.");
  const body = await readBody<{ side: "a" | "b" }>(request);
  if (body.side !== "a" && body.side !== "b") throw new HttpError(400, "왼쪽(a)이나 오른쪽(b)을 골라 주세요.");
  const m = await env.DB.prepare("SELECT * FROM matches WHERE id = ? AND room_id = ?").bind(matchId, room.id).first<MatchRow>();
  if (!m) throw new HttpError(404, "대결을 찾지 못했어요.");
  if (m.winner) throw new HttpError(409, "이미 정해진 대결이에요.");
  if (!m.entry_a || !m.entry_b) throw new HttpError(409, "아직 두 곡이 다 정해지지 않은 대결이에요.");
  const winner = body.side === "a" ? m.entry_a : m.entry_b;

  // 순번은 UPDATE 안에서 정하고, 두 곡이 그대로일 때만 고른다(되돌리기와 겹친 경우 대비).
  // 뒤따르는 문장은 이 요청의 승자가 실제로 기록됐을 때만 반영된다(호스트 화면 두 대에서 동시에 누른 경우 대비).
  const stmts = [
    env.DB.prepare(
      `UPDATE matches SET winner = ?, decided_at = ?,
         decided_seq = (SELECT COALESCE(MAX(decided_seq), 0) + 1 FROM matches WHERE room_id = ?)
       WHERE id = ? AND winner IS NULL AND entry_a = ? AND entry_b = ?`,
    ).bind(winner, now(), room.id, m.id, m.entry_a, m.entry_b),
  ];
  const mine = "EXISTS (SELECT 1 FROM matches WHERE id = ? AND winner = ? AND decided_at IS NOT NULL)";
  const lastRound = Math.log2(room.bracket_size ?? 2) - 1;
  const isFinal = m.round >= lastRound;
  if (!isFinal) {
    const col = m.idx % 2 === 0 ? "entry_a" : "entry_b";
    // 같은 순간에 두 번 눌려 첫 UPDATE가 무시된 경우엔 다음 칸도 건드리지 않는다.
    stmts.push(
      env.DB.prepare(
        `UPDATE matches SET ${col} = ? WHERE room_id = ? AND round = ? AND idx = ? AND winner IS NULL AND ${mine}`,
      ).bind(winner, room.id, m.round + 1, Math.floor(m.idx / 2), m.id, winner),
    );
  } else {
    stmts.push(
      env.DB.prepare(`UPDATE rooms SET status = 'finished' WHERE id = ? AND ${mine}`).bind(room.id, m.id, winner),
    );
  }
  const [first] = await env.DB.batch(stmts);
  if (!first.meta.changes) {
    const after = await env.DB.prepare("SELECT winner FROM matches WHERE id = ?").bind(m.id).first<{ winner: string | null }>();
    throw new HttpError(409, after?.winner ? "이미 정해진 대결이에요." : "그사이 진행이 바뀌었어요. 화면을 다시 확인해 주세요.");
  }
  return json(await buildState(env, request, { ...room, status: isFinal ? "finished" : "playing" }));
}

async function undo(env: Env, request: Request, room: RoomRow): Promise<Response> {
  await requireHost(env, request, room);
  requireMode(room, "tournament");
  if (room.status !== "playing" && room.status !== "finished") throw new HttpError(409, "되돌릴 대결이 없어요.");
  const m = await env.DB.prepare(
    "SELECT * FROM matches WHERE room_id = ? AND is_bye = 0 AND winner IS NOT NULL ORDER BY decided_seq DESC LIMIT 1",
  )
    .bind(room.id)
    .first<MatchRow>();
  if (!m) throw new HttpError(409, "되돌릴 대결이 없어요.");
  // 호스트 둘이 거의 같이 되돌리면 두 판이 돌아가지 않게, 누른 사람이 보던 판 수와 다르면 멈춘다
  const { decided } = await readBody<{ decided: number }>(request);
  if (decided !== undefined) {
    const c = await env.DB.prepare("SELECT COUNT(*) AS c FROM matches WHERE room_id = ? AND is_bye = 0 AND winner IS NOT NULL").bind(room.id).first<{ c: number }>();
    if (c?.c !== decided) throw new HttpError(409, "그사이 다른 호스트가 진행했어요. 화면을 다시 확인해 주세요.");
  }
  // 그사이 다른 화면에서 다음 대결을 골랐거나 이미 되돌렸다면 아무것도 바꾸지 않는다
  const stillLatest = "NOT EXISTS (SELECT 1 FROM matches WHERE room_id = ? AND decided_seq > ?)";
  const stmts = [
    env.DB.prepare(
      `UPDATE matches SET winner = NULL, decided_seq = NULL, decided_at = NULL WHERE id = ? AND decided_seq = ? AND ${stillLatest}`,
    ).bind(m.id, m.decided_seq, room.id, m.decided_seq),
  ];
  const lastRound = Math.log2(room.bracket_size ?? 2) - 1;
  const undone = "EXISTS (SELECT 1 FROM matches WHERE id = ? AND winner IS NULL)";
  if (m.round < lastRound) {
    const col = m.idx % 2 === 0 ? "entry_a" : "entry_b";
    stmts.push(
      env.DB.prepare(`UPDATE matches SET ${col} = NULL WHERE room_id = ? AND round = ? AND idx = ? AND winner IS NULL AND ${undone}`).bind(
        room.id,
        m.round + 1,
        Math.floor(m.idx / 2),
        m.id,
      ),
    );
  }
  stmts.push(env.DB.prepare(`UPDATE rooms SET status = 'playing' WHERE id = ? AND ${undone} AND ${stillLatest}`).bind(room.id, m.id, room.id, m.decided_seq));
  const [first] = await env.DB.batch(stmts);
  if (!first.meta.changes) throw new HttpError(409, "그사이 진행이 바뀌었어요. 화면을 다시 확인해 주세요.");
  return json(await buildState(env, request, { ...room, status: "playing" }));
}

// ---------------------------------------------------------------- 주제 선곡

async function themeStep(env: Env, request: Request, room: RoomRow): Promise<Response> {
  await requireHost(env, request, room);
  requireMode(room, "theme");
  const body = await readBody<{ step: string; at: string }>(request);
  await stepTheme(env.DB, room, body.step, body.at);
  return json(await buildState(env, request, await getRoom(env, room.code)));
}

/** 큰 화면(/tv/코드)이 켜져 있다는 소식. 큰 화면은 로그인하지 않는다 */
async function themeScreen(env: Env, request: Request, room: RoomRow): Promise<Response> {
  requireMode(room, "theme");
  await saveScreen(env.DB, room, await readBody(request));
  return json({ ok: true });
}

async function themeRate(env: Env, request: Request, room: RoomRow): Promise<Response> {
  requireMode(room, "theme");
  const p = await requireParticipant(env, request, room);
  const body = await readBody<{ entryId: string; score: number }>(request);
  await rateSong(env.DB, room, p.id, body.entryId, body.score);
  return json(await buildState(env, request, room));
}

// ---------------------------------------------------------------- 관리자
// 비밀번호 하나(ADMIN_PASSWORD Secret)로 막는다. 모든 관리자 요청마다 서버에서 확인한다.

const ADMIN_MAX_FAILS = 10;
const ADMIN_LOCK_MS = 10 * 60 * 1000;

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** 길이와 내용이 드러나지 않게 해시끼리 끝까지 비교한다 */
async function samePassword(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(given), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function requireAdmin(env: Env, request: Request): Promise<void> {
  const expected = env.ADMIN_PASSWORD;
  if (!expected) throw new HttpError(503, "관리자 비밀번호가 아직 설정되지 않았어요. Cloudflare에서 ADMIN_PASSWORD를 넣어 주세요.");
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  const t = now();
  const rec = await env.DB.prepare("SELECT count, first_at FROM admin_failures WHERE ip = ?").bind(ip).first<{ count: number; first_at: number }>();
  const fresh = rec && t - rec.first_at < ADMIN_LOCK_MS;
  if (fresh && rec.count >= ADMIN_MAX_FAILS) throw new HttpError(429, "비밀번호를 여러 번 틀려서 10분 동안 잠겼어요.");
  const given = request.headers.get("x-admin-password") ?? "";
  if (!given || !(await samePassword(given, expected))) {
    await env.DB.prepare(
      "INSERT INTO admin_failures (ip, count, first_at) VALUES (?1, 1, ?2) ON CONFLICT(ip) DO UPDATE SET count = CASE WHEN ?2 - first_at < ?3 THEN count + 1 ELSE 1 END, first_at = CASE WHEN ?2 - first_at < ?3 THEN first_at ELSE ?2 END",
    )
      .bind(ip, t, ADMIN_LOCK_MS)
      .run();
    throw new HttpError(401, "관리자 비밀번호가 맞지 않아요.");
  }
  if (rec) await env.DB.prepare("DELETE FROM admin_failures WHERE ip = ?").bind(ip).run();
}

async function adminListRooms(env: Env): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT r.code, r.title, r.mode, r.status, r.created_at, r.hidden,
       u.nickname AS host_nickname, u.real_name AS host_real_name,
       (SELECT COUNT(*) FROM participants WHERE room_id = r.id) AS people,
       (SELECT COUNT(*) FROM entries WHERE room_id = r.id) AS songs
     FROM rooms r LEFT JOIN users u ON u.id = r.host_user_id
     ORDER BY r.created_at DESC LIMIT 500`,
  ).all<{ code: string; title: string; mode: RoomMode; status: RoomStatus; created_at: number; hidden: number; host_nickname: string | null; host_real_name: string | null; people: number; songs: number }>();
  const rooms: AdminRoom[] = results.map((r) => ({
    code: r.code,
    title: r.title,
    mode: r.mode,
    status: r.status,
    createdAt: r.created_at,
    hidden: !!r.hidden,
    hostNickname: r.host_nickname,
    hostRealName: r.host_real_name,
    participantCount: r.people,
    entryCount: r.songs,
  }));
  return json(rooms);
}

async function adminRoomDetail(env: Env, room: RoomRow): Promise<Response> {
  const [people, songs] = await Promise.all([
    env.DB.prepare(
      `SELECT p.id, p.nickname, u.real_name, (SELECT COUNT(*) FROM entries WHERE participant_id = p.id) AS songs
       FROM participants p LEFT JOIN users u ON u.id = p.user_id WHERE p.room_id = ? ORDER BY p.created_at`,
    )
      .bind(room.id)
      .all<{ id: string; nickname: string; real_name: string | null; songs: number }>(),
    env.DB.prepare(
      `SELECT e.id, e.title, e.artist, e.platform, p.nickname FROM entries e JOIN participants p ON p.id = e.participant_id
       WHERE e.room_id = ? ORDER BY e.created_at`,
    )
      .bind(room.id)
      .all<{ id: string; title: string; artist: string | null; platform: "youtube" | "spotify"; nickname: string }>(),
  ]);
  const detail: AdminRoomDetail = {
    code: room.code,
    status: room.status,
    canEdit: room.status === "collecting" || room.status === "revealed",
    participants: people.results.map((p) => ({ id: p.id, nickname: p.nickname, realName: p.real_name, entryCount: p.songs })),
    entries: songs.results.map((e) => ({ id: e.id, title: e.title, artist: e.artist, platform: e.platform, submitter: e.nickname })),
  };
  return json(detail);
}

function requireEditable(room: RoomRow): void {
  if (room.status !== "collecting" && room.status !== "revealed") {
    throw new HttpError(409, "이미 시작한 방에서는 곡이나 참가자를 뺄 수 없어요.");
  }
}

async function handleAdmin(request: Request, env: Env, parts: string[], method: string): Promise<Response> {
  await requireAdmin(env, request);
  if (parts[0] === "check" && method === "POST") return json({ ok: true });
  if (parts[0] === "connections") {
    const origin = new URL(request.url).origin;
    if (parts.length === 1 && method === "GET") return json(await listConnections(env, origin));
    const provider = parts[1];
    if (!isProvider(provider)) throw new HttpError(404, "없는 주소예요.");
    if (parts.length === 2 && method === "POST") return json({ url: await startConnect(env, provider, origin, randomToken()) });
    if (parts.length === 2 && method === "DELETE") {
      await disconnect(env, provider);
      return json(await listConnections(env, origin));
    }
    throw new HttpError(404, "없는 주소예요.");
  }
  if (parts[0] !== "rooms") throw new HttpError(404, "없는 주소예요.");
  if (parts.length === 1 && method === "GET") return adminListRooms(env);
  const room = await getRoom(env, parts[1] ?? "");
  const action = parts[2];

  if (!action && method === "GET") return adminRoomDetail(env, room);
  if (!action && method === "PATCH") {
    const body = await readBody<{ hidden: boolean }>(request);
    if (typeof body.hidden !== "boolean") throw new HttpError(400, "숨길지 말지를 알려 주세요.");
    await env.DB.prepare("UPDATE rooms SET hidden = ? WHERE id = ?").bind(body.hidden ? 1 : 0, room.id).run();
    return json({ ok: true });
  }
  if (!action && method === "DELETE") {
    // 실수로 다른 방을 지우지 않게 방 코드를 한 번 더 받는다
    const body = await readBody<{ confirmCode: string }>(request);
    if (String(body.confirmCode ?? "").toUpperCase() !== room.code) throw new HttpError(400, "지울 방의 코드를 정확히 넣어 주세요.");
    await deleteRoomRows(env, room.id);
    return json({ ok: true });
  }
  if (action === "host-link" && method === "POST") {
    // 새 호스트 토큰을 만들면 예전 호스트 링크는 더 이상 통하지 않는다
    const hostToken = randomToken();
    await env.DB.prepare("UPDATE rooms SET host_token = ? WHERE id = ?").bind(hostToken, room.id).run();
    return json({ code: room.code, hostToken });
  }
  if (action === "entries" && parts[3] && method === "DELETE") {
    requireEditable(room);
    const res = await env.DB.prepare("DELETE FROM entries WHERE id = ? AND room_id = ? AND EXISTS (SELECT 1 FROM rooms WHERE id = ? AND status IN ('collecting','revealed'))")
      .bind(parts[3], room.id, room.id)
      .run();
    if (!res.meta.changes) throw new HttpError(404, "곡을 찾지 못했어요. 이미 빠졌을 수 있어요.");
    return adminRoomDetail(env, room);
  }
  if (action === "participants" && parts[3] && method === "DELETE") {
    requireEditable(room);
    const guard = "EXISTS (SELECT 1 FROM rooms WHERE id = ? AND status IN ('collecting','revealed'))";
    const [, , res] = await env.DB.batch([
      // 관리자가 뺀 사람은 호스트에서도 빠진다
      env.DB.prepare(`DELETE FROM room_hosts WHERE room_id = ? AND user_id = (SELECT user_id FROM participants WHERE id = ? AND room_id = ?) AND ${guard}`).bind(room.id, parts[3], room.id, room.id),
      env.DB.prepare(`DELETE FROM entries WHERE participant_id = ? AND room_id = ? AND ${guard}`).bind(parts[3], room.id, room.id),
      env.DB.prepare(`DELETE FROM participants WHERE id = ? AND room_id = ? AND ${guard}`).bind(parts[3], room.id, room.id),
    ]);
    if (!res.meta.changes) throw new HttpError(404, "참가자를 찾지 못했어요. 이미 빠졌을 수 있어요.");
    return adminRoomDetail(env, room);
  }
  throw new HttpError(404, "없는 주소예요.");
}

// ---------------------------------------------------------------- 라우팅

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** 계정 연결이 실패했을 때 보여 줄 작은 페이지 (문구는 우리가 정한 것만 쓴다) */
function oauthErrorPage(message: string): Response {
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>계정 연결 · 음모론</title><style>body{margin:0;background:#121212;color:#fff;font:16px/1.6 system-ui,-apple-system,"Apple SD Gothic Neo",sans-serif;display:grid;place-items:center;min-height:100vh}
main{max-width:440px;padding:24px;background:#181818;border-radius:12px;margin:16px}h1{font-size:20px;margin:0 0 8px}p{color:#b3b3b3;margin:0 0 20px}
a{display:inline-block;background:#1ed760;color:#000;font-weight:700;padding:10px 20px;border-radius:999px;text-decoration:none}</style></head>
<body><main><h1>계정을 연결하지 못했어요</h1><p>${escapeHtml(message)}</p><a href="/admin">관리자 화면으로 돌아가기</a></main></body></html>`;
  return new Response(html, { status: 400, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

async function oauthCallback(env: Env, url: URL, provider: string): Promise<Response> {
  if (!isProvider(provider)) return oauthErrorPage("없는 주소예요.");
  const code = url.searchParams.get("code");
  const stateParam = url.searchParams.get("state");
  if (url.searchParams.get("error") || !code || !stateParam) {
    if (stateParam) await env.DB.prepare("DELETE FROM oauth_states WHERE state = ?").bind(stateParam).run();
    return oauthErrorPage("로그인 화면에서 허용하지 않았거나 취소했어요. 관리자 화면에서 다시 연결해 주세요.");
  }
  try {
    await finishConnect(env, provider, code, stateParam);
  } catch (err) {
    if (err instanceof PlaylistError) return oauthErrorPage(err.message);
    console.error(err);
    return oauthErrorPage("연결하다가 문제가 생겼어요. 잠시 뒤 다시 해 주세요.");
  }
  return new Response(null, { status: 302, headers: { location: `/admin?connected=${provider}`, "cache-control": "no-store" } });
}

async function handleApi(request: Request, env: Env, url: URL, ctx: ExecutionContext): Promise<Response> {
  await ensureSchema(env.DB);
  const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const method = request.method;

  if (parts[0] === "admin") return handleAdmin(request, env, parts.slice(1), method);
  if (parts[0] === "oauth" && parts[2] === "callback" && method === "GET") return oauthCallback(env, url, parts[1] ?? "");

  if (parts[0] === "users") {
    if (parts.length === 1 && method === "POST") return createUser(env, request);
    if (parts[1] === "me" && method === "GET") return me(env, request);
    if (parts[1] === "me" && method === "PATCH") return updateUser(env, request);
    throw new HttpError(404, "없는 주소예요.");
  }
  if (parts[0] !== "rooms") throw new HttpError(404, "없는 주소예요.");
  if (parts.length === 1 && method === "GET") return listRooms(env, request);
  if (parts.length === 1 && method === "POST") return createRoom(env, request);

  const code = parts[1];
  if (!code) throw new HttpError(404, "없는 주소예요.");
  const action = parts[2];
  if ((!action || action === "state") && method === "GET") return stateByCode(env, request, code, ctx);
  const room = await getRoom(env, code);

  if (action === "playlists" && method === "POST") return makePlaylists(env, request, room, ctx);
  if (!action && method === "PATCH") return updateRoom(env, request, room);
  if (!action && method === "DELETE") return deleteOwnRoom(env, request, room);
  if (action === "join" && method === "POST") return join(env, request, room);
  if (action === "preview" && method === "POST") return preview(env, request, room);
  if (action === "entries" && parts.length === 3 && method === "POST") return addEntry(env, request, room);
  if (action === "entries" && parts[3] && method === "PATCH") return updateEntry(env, request, room, parts[3]);
  if (action === "entries" && parts[3] && method === "DELETE") return deleteEntry(env, request, room, parts[3]);
  if (action === "members" && method === "GET") return listMembers(env, request, room);
  if (action === "hosts" && parts.length === 3 && method === "POST") return addHosts(env, request, room);
  if (action === "hosts" && parts[3] && method === "DELETE") return removeHost(env, request, room, parts[3]);
  if (action === "participants" && parts[3] && method === "PATCH") return setCohost(env, request, room, parts[3]);
  if (action === "reveal" && method === "POST") return reveal(env, request, room);
  if ((action === "start" || action === "close") && method === "POST") return start(env, request, room);
  if (action === "reopen" && method === "POST") return reopen(env, request, room);
  if (action === "matches" && parts[3] && method === "POST") return decide(env, request, room, Number(parts[3]));
  if (action === "undo" && method === "POST") return undo(env, request, room);
  if (action === "step" && method === "POST") return themeStep(env, request, room);
  if (action === "rate" && method === "POST") return themeRate(env, request, room);
  if (action === "screen" && method === "POST") return themeScreen(env, request, room);
  throw new HttpError(404, "없는 주소예요.");
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      return await handleApi(request, env, url, ctx);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message, ...err.extra }, err.status);
      if (err instanceof ThemeError) return json({ error: err.message }, err.status);
      if (err instanceof LinkError) return json({ error: err.message }, 400);
      if (err instanceof PlaylistError) return json({ error: err.message }, 400);
      console.error(err);
      return json({ error: "서버에서 문제가 생겼어요. 잠시 뒤 다시 해 주세요." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
