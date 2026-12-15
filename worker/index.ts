import type {
  BracketView,
  HostView,
  LinkPreview,
  MatchView,
  ResultView,
  RoomInfo,
  RoomStatus,
  Song,
} from "../shared/types";
import { generateBracket, roundLabels } from "./bracket";
import { isSimilarTitle, parseLink } from "./links";
import { LinkError, resolveSpotifyShortLink, spotifyMeta, youtubeMeta } from "./meta";
import { ensureSchema } from "./schema";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** 선택: YouTube Data API v3 키 (wrangler secret) */
  YOUTUBE_API_KEY?: string;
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
  try {
    return (await request.json()) as Partial<T>;
  } catch {
    return {};
  }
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
  created_at: number;
}
interface ParticipantRow {
  id: string;
  room_id: string;
  nickname: string;
  token: string;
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
  if (!room) throw new HttpError(404, "방을 찾지 못했어요. 초대 링크나 코드를 다시 확인해 주세요.");
  return room;
}

async function roomInfo(env: Env, room: RoomRow): Promise<RoomInfo> {
  const counts = await env.DB.prepare(
    "SELECT (SELECT COUNT(*) FROM participants WHERE room_id = ?1) AS p, (SELECT COUNT(*) FROM entries WHERE room_id = ?1) AS e",
  )
    .bind(room.id)
    .first<{ p: number; e: number }>();
  return {
    code: room.code,
    title: room.title,
    perPerson: room.per_person,
    maxSize: room.max_size,
    clipSeconds: room.clip_seconds,
    status: room.status,
    participantCount: counts?.p ?? 0,
    entryCount: counts?.e ?? 0,
  };
}

function requireHost(request: Request, room: RoomRow): void {
  const token = request.headers.get("x-host-token");
  if (!token || token !== room.host_token) throw new HttpError(403, "호스트만 할 수 있어요. 방을 만든 기기에서 열어 주세요.");
}

async function requireParticipant(env: Env, request: Request, room: RoomRow): Promise<ParticipantRow> {
  const token = request.headers.get("x-participant-token");
  if (!token) throw new HttpError(401, "먼저 닉네임을 넣고 입장해 주세요.");
  const p = await env.DB.prepare("SELECT * FROM participants WHERE room_id = ? AND token = ?")
    .bind(room.id, token)
    .first<ParticipantRow>();
  if (!p) throw new HttpError(401, "먼저 닉네임을 넣고 입장해 주세요.");
  return p;
}

function requireCollecting(room: RoomRow): void {
  if (room.status !== "collecting") throw new HttpError(409, "곡 제출이 마감됐어요.");
}

// ---------------------------------------------------------------- 방

async function createRoom(env: Env, request: Request): Promise<Response> {
  const body = await readBody<{ title: string; perPerson: number; maxSize: number; clipSeconds: number }>(request);
  const title = String(body.title ?? "").trim().slice(0, 60) || "음악 이상형 월드컵";
  const perPerson = clampInt(body.perPerson, 1, 5, 2);
  const maxSize = [8, 16, 32].includes(Number(body.maxSize)) ? Number(body.maxSize) : 16;
  const clipSeconds = [0, 15, 30, 45, 60].includes(Number(body.clipSeconds)) ? Number(body.clipSeconds) : 30;
  const hostToken = randomToken();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomCode();
    try {
      await env.DB.prepare(
        "INSERT INTO rooms (id, code, title, host_token, per_person, max_size, clip_seconds, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'collecting', ?)",
      )
        .bind(crypto.randomUUID(), code, title, hostToken, perPerson, maxSize, clipSeconds, now())
        .run();
      return json({ code, hostToken }, 201);
    } catch (err) {
      if (!String(err).includes("UNIQUE")) throw err;
    }
  }
  throw new HttpError(500, "방 코드를 만들지 못했어요. 다시 해 주세요.");
}

async function updateRoom(env: Env, request: Request, room: RoomRow): Promise<Response> {
  requireHost(request, room);
  const body = await readBody<{ title: string; perPerson: number; clipSeconds: number }>(request);
  const title = body.title !== undefined ? String(body.title).trim().slice(0, 60) || room.title : room.title;
  const perPerson = body.perPerson !== undefined ? clampInt(body.perPerson, 1, 5, room.per_person) : room.per_person;
  const clipSeconds =
    body.clipSeconds !== undefined && [0, 15, 30, 45, 60].includes(Number(body.clipSeconds))
      ? Number(body.clipSeconds)
      : room.clip_seconds;
  await env.DB.prepare("UPDATE rooms SET title = ?, per_person = ?, clip_seconds = ? WHERE id = ?")
    .bind(title, perPerson, clipSeconds, room.id)
    .run();
  return json(await roomInfo(env, { ...room, title, per_person: perPerson, clip_seconds: clipSeconds }));
}

// ---------------------------------------------------------------- 참가자

async function join(env: Env, request: Request, room: RoomRow): Promise<Response> {
  const body = await readBody<{ nickname: string; token: string }>(request);
  const nickname = String(body.nickname ?? "").trim().replace(/\s+/g, " ").slice(0, 20);
  if (!nickname) throw new HttpError(400, "닉네임을 넣어 주세요.");
  const token = body.token ? String(body.token) : null;

  const sameName = await env.DB.prepare("SELECT * FROM participants WHERE room_id = ? AND nickname = ?")
    .bind(room.id, nickname)
    .first<ParticipantRow>();
  if (sameName) {
    if (token && sameName.token === token) return json({ nickname, token });
    throw new HttpError(409, "이미 누가 쓰고 있는 닉네임이에요. 다른 닉네임을 넣어 주세요.");
  }
  if (token) {
    // 같은 기기에서 닉네임만 바꾸는 경우
    const mine = await env.DB.prepare("SELECT * FROM participants WHERE room_id = ? AND token = ?")
      .bind(room.id, token)
      .first<ParticipantRow>();
    if (mine) {
      await env.DB.prepare("UPDATE participants SET nickname = ? WHERE id = ?").bind(nickname, mine.id).run();
      return json({ nickname, token });
    }
  }
  const newToken = randomToken();
  await env.DB.prepare("INSERT INTO participants (id, room_id, nickname, token, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), room.id, nickname, newToken, now())
    .run();
  return json({ nickname, token: newToken }, 201);
}

async function me(env: Env, request: Request, room: RoomRow): Promise<Response> {
  const p = await requireParticipant(env, request, room);
  const { results } = await env.DB.prepare("SELECT * FROM entries WHERE participant_id = ? ORDER BY created_at")
    .bind(p.id)
    .all<EntryRow>();
  return json({ nickname: p.nickname, entries: results.map((e) => toSong(e)) });
}

// ---------------------------------------------------------------- 곡 제출

const LONG_VIDEO_SECONDS = 15 * 60;

async function buildPreview(env: Env, room: RoomRow, p: ParticipantRow, input: string, startOverride?: number): Promise<LinkPreview> {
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

  const existing = await env.DB.prepare("SELECT * FROM entries WHERE room_id = ?").bind(room.id).all<EntryRow>();
  const dup = existing.results.find((e) => e.platform === platform && e.external_id === externalId);
  if (dup) {
    // 누가 냈는지는 숨긴다
    throw new HttpError(409, dup.participant_id === p.id ? "이미 낸 곡이에요." : "이미 이 방에 있는 곡이에요. 다른 곡을 골라 주세요.");
  }

  const meta = platform === "youtube" ? await youtubeMeta(externalId, env.YOUTUBE_API_KEY) : await spotifyMeta(externalId);

  if (startOverride !== undefined) start = startOverride;
  if (platform === "spotify") start = 0; // 스포티파이 임베드는 곡 중간부터 틀 수 없다
  if (meta.durationSeconds && start >= meta.durationSeconds) start = 0;

  const warnings: string[] = [];
  const similar = existing.results.find((e) => isSimilarTitle(e.title, meta.title));
  if (similar) warnings.push("제목이 비슷한 곡이 이미 있어요. 같은 곡이 아닌지 확인해 주세요.");

  const needsConfirm =
    platform === "youtube" && meta.durationSeconds && meta.durationSeconds > LONG_VIDEO_SECONDS
      ? `${Math.round(meta.durationSeconds / 60)}분짜리 영상이에요. 이 영상이 맞나요?`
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

async function countMine(env: Env, p: ParticipantRow): Promise<number> {
  const row = await env.DB.prepare("SELECT COUNT(*) AS c FROM entries WHERE participant_id = ?").bind(p.id).first<{ c: number }>();
  return row?.c ?? 0;
}

async function preview(env: Env, request: Request, room: RoomRow): Promise<Response> {
  requireCollecting(room);
  const p = await requireParticipant(env, request, room);
  if ((await countMine(env, p)) >= room.per_person) throw new HttpError(409, `한 사람당 ${room.per_person}곡까지 낼 수 있어요.`);
  const body = await readBody<{ url: string }>(request);
  return json(await buildPreview(env, room, p, String(body.url ?? "")));
}

async function addEntry(env: Env, request: Request, room: RoomRow): Promise<Response> {
  requireCollecting(room);
  const p = await requireParticipant(env, request, room);
  if ((await countMine(env, p)) >= room.per_person) throw new HttpError(409, `한 사람당 ${room.per_person}곡까지 낼 수 있어요.`);
  const body = await readBody<{ url: string; startSeconds: number; confirmed: boolean }>(request);
  const start = body.startSeconds !== undefined ? clampInt(body.startSeconds, 0, 24 * 3600, 0) : undefined;
  const pv = await buildPreview(env, room, p, String(body.url ?? ""), start);
  if (pv.needsConfirm && !body.confirmed) throw new HttpError(409, pv.needsConfirm, { needsConfirm: true, preview: pv });
  const id = crypto.randomUUID();
  try {
    await env.DB.prepare(
      "INSERT INTO entries (id, room_id, participant_id, platform, external_id, title, artist, thumbnail, start_seconds, duration_seconds, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(id, room.id, p.id, pv.platform, pv.externalId, pv.title, pv.artist, pv.thumbnail, pv.startSeconds, pv.durationSeconds, now())
      .run();
  } catch (err) {
    if (String(err).includes("UNIQUE")) throw new HttpError(409, "이미 이 방에 있는 곡이에요. 다른 곡을 골라 주세요.");
    throw err;
  }
  const row = await env.DB.prepare("SELECT * FROM entries WHERE id = ?").bind(id).first<EntryRow>();
  return json(toSong(row!), 201);
}

async function getOwnEntry(env: Env, request: Request, room: RoomRow, entryId: string): Promise<EntryRow> {
  requireCollecting(room);
  const p = await requireParticipant(env, request, room);
  const e = await env.DB.prepare("SELECT * FROM entries WHERE id = ? AND room_id = ?").bind(entryId, room.id).first<EntryRow>();
  if (!e || e.participant_id !== p.id) throw new HttpError(404, "내가 낸 곡만 고칠 수 있어요.");
  return e;
}

async function updateEntry(env: Env, request: Request, room: RoomRow, entryId: string): Promise<Response> {
  const e = await getOwnEntry(env, request, room, entryId);
  const body = await readBody<{ startSeconds: number }>(request);
  let start = e.platform === "youtube" ? clampInt(body.startSeconds, 0, 24 * 3600, e.start_seconds) : 0;
  if (e.duration_seconds && start >= e.duration_seconds) start = 0;
  await env.DB.prepare("UPDATE entries SET start_seconds = ? WHERE id = ?").bind(start, e.id).run();
  return json(toSong({ ...e, start_seconds: start }));
}

async function deleteEntry(env: Env, request: Request, room: RoomRow, entryId: string): Promise<Response> {
  const e = await getOwnEntry(env, request, room, entryId);
  await env.DB.prepare("DELETE FROM entries WHERE id = ?").bind(e.id).run();
  return json({ ok: true });
}

// ---------------------------------------------------------------- 호스트

async function hostView(env: Env, request: Request, room: RoomRow): Promise<Response> {
  requireHost(request, room);
  const { results } = await env.DB.prepare(
    "SELECT p.nickname AS nickname, COUNT(e.id) AS count FROM participants p LEFT JOIN entries e ON e.participant_id = p.id WHERE p.room_id = ? GROUP BY p.id ORDER BY p.created_at",
  )
    .bind(room.id)
    .all<{ nickname: string; count: number }>();
  const decided = await env.DB.prepare("SELECT COUNT(*) AS c FROM matches WHERE room_id = ? AND is_bye = 0 AND winner IS NOT NULL")
    .bind(room.id)
    .first<{ c: number }>();
  const view: HostView = {
    room: await roomInfo(env, room),
    participants: results,
    canReopen: room.status === "playing" && (decided?.c ?? 0) === 0,
  };
  return json(view);
}

async function closeRoom(env: Env, request: Request, room: RoomRow): Promise<Response> {
  requireHost(request, room);
  requireCollecting(room);
  const body = await readBody<{ size: number }>(request);
  const limit = [8, 16, 32].includes(Number(body.size)) ? Number(body.size) : room.max_size;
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
        env.DB.prepare(
          "INSERT INTO matches (room_id, round, idx, entry_a, entry_b, winner, is_bye) VALUES (?, ?, ?, ?, ?, ?, ?)",
        ).bind(room.id, r, i, m.a, m.b, m.winner, m.bye ? 1 : 0),
      ),
    ),
  );
  stmts.push(
    env.DB.prepare("UPDATE rooms SET status = 'playing', seed = ?, bracket_size = ?, max_size = ? WHERE id = ? AND status = 'collecting'").bind(
      seed,
      bracket.size,
      limit,
      room.id,
    ),
  );
  await env.DB.batch(stmts);
  return json({ ok: true, size: bracket.size, dropped: bracket.dropped.length });
}

async function reopenRoom(env: Env, request: Request, room: RoomRow): Promise<Response> {
  requireHost(request, room);
  if (room.status !== "playing") throw new HttpError(409, "진행 중인 방만 다시 열 수 있어요.");
  const decided = await env.DB.prepare("SELECT COUNT(*) AS c FROM matches WHERE room_id = ? AND is_bye = 0 AND winner IS NOT NULL")
    .bind(room.id)
    .first<{ c: number }>();
  if ((decided?.c ?? 0) > 0) throw new HttpError(409, "이미 대결을 시작해서 다시 열 수 없어요.");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM matches WHERE room_id = ?").bind(room.id),
    env.DB.prepare("UPDATE rooms SET status = 'collecting', seed = NULL, bracket_size = NULL WHERE id = ?").bind(room.id),
  ]);
  return json({ ok: true });
}

async function loadBracket(env: Env, room: RoomRow, withSubmitters: boolean): Promise<BracketView & { entriesRaw: EntryRow[]; matchRows: MatchRow[]; names: Map<string, string> }> {
  if (room.status === "collecting" || !room.bracket_size) throw new HttpError(409, "아직 대진표가 없어요. 제출을 마감해 주세요.");
  const [entriesRes, matchesRes, peopleRes] = await env.DB.batch([
    env.DB.prepare("SELECT * FROM entries WHERE room_id = ?").bind(room.id),
    env.DB.prepare("SELECT * FROM matches WHERE room_id = ? ORDER BY round, idx").bind(room.id),
    env.DB.prepare("SELECT id, nickname FROM participants WHERE room_id = ?").bind(room.id),
  ]);
  const entries = entriesRes.results as unknown as EntryRow[];
  const matchRows = matchesRes.results as unknown as MatchRow[];
  const names = new Map((peopleRes.results as unknown as { id: string; nickname: string }[]).map((p) => [p.id, p.nickname]));

  const songs: Record<string, Song> = {};
  for (const e of entries) songs[e.id] = toSong(e, withSubmitters ? (names.get(e.participant_id) ?? "") : undefined);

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
  const finalMatch = matchRows[matchRows.length - 1];
  return {
    room: await roomInfo(env, room),
    bracketSize: room.bracket_size,
    roundLabels: labels,
    songs,
    matches,
    currentMatchId: current?.id ?? null,
    progress,
    champion: finalMatch?.winner ?? null,
    entriesRaw: entries,
    matchRows,
    names,
  };
}

function publicBracket<T extends { entriesRaw?: unknown; matchRows?: unknown; names?: unknown }>(b: T) {
  const { entriesRaw: _e, matchRows: _m, names: _n, ...rest } = b;
  return rest;
}

async function bracketView(env: Env, request: Request, room: RoomRow): Promise<Response> {
  requireHost(request, room);
  return json(publicBracket(await loadBracket(env, room, false)));
}

async function decide(env: Env, request: Request, room: RoomRow, matchId: number): Promise<Response> {
  requireHost(request, room);
  if (room.status !== "playing") throw new HttpError(409, "진행 중이 아니에요.");
  const body = await readBody<{ side: "a" | "b" }>(request);
  if (body.side !== "a" && body.side !== "b") throw new HttpError(400, "왼쪽(a)이나 오른쪽(b)을 골라 주세요.");
  const m = await env.DB.prepare("SELECT * FROM matches WHERE id = ? AND room_id = ?").bind(matchId, room.id).first<MatchRow>();
  if (!m) throw new HttpError(404, "대결을 찾지 못했어요.");
  if (m.winner) throw new HttpError(409, "이미 정해진 대결이에요. 화면을 새로고침해 주세요.");
  if (!m.entry_a || !m.entry_b) throw new HttpError(409, "아직 두 곡이 다 정해지지 않은 대결이에요.");
  const winner = body.side === "a" ? m.entry_a : m.entry_b;

  const seqRow = await env.DB.prepare("SELECT COALESCE(MAX(decided_seq), 0) AS s FROM matches WHERE room_id = ?").bind(room.id).first<{ s: number }>();
  const seq = (seqRow?.s ?? 0) + 1;
  const stmts = [
    env.DB.prepare("UPDATE matches SET winner = ?, decided_seq = ?, decided_at = ? WHERE id = ? AND winner IS NULL").bind(winner, seq, now(), m.id),
  ];
  const lastRound = Math.log2(room.bracket_size ?? 2) - 1;
  if (m.round < lastRound) {
    const col = m.idx % 2 === 0 ? "entry_a" : "entry_b";
    stmts.push(
      // 같은 순간에 두 번 눌려 첫 UPDATE가 무시된 경우엔 다음 칸도 건드리지 않는다.
      env.DB.prepare(
        `UPDATE matches SET ${col} = ? WHERE room_id = ? AND round = ? AND idx = ? AND EXISTS (SELECT 1 FROM matches WHERE id = ? AND decided_seq = ?)`,
      ).bind(winner, room.id, m.round + 1, Math.floor(m.idx / 2), m.id, seq),
    );
  } else {
    stmts.push(
      env.DB.prepare("UPDATE rooms SET status = 'finished' WHERE id = ? AND EXISTS (SELECT 1 FROM matches WHERE id = ? AND decided_seq = ?)").bind(
        room.id,
        m.id,
        seq,
      ),
    );
  }
  const [first] = await env.DB.batch(stmts);
  if (!first.meta.changes) throw new HttpError(409, "이미 정해진 대결이에요. 화면을 새로고침해 주세요.");
  return json(publicBracket(await loadBracket(env, { ...room, status: m.round < lastRound ? "playing" : "finished" }, false)));
}

async function undo(env: Env, request: Request, room: RoomRow): Promise<Response> {
  requireHost(request, room);
  if (room.status === "collecting") throw new HttpError(409, "되돌릴 대결이 없어요.");
  const m = await env.DB.prepare(
    "SELECT * FROM matches WHERE room_id = ? AND is_bye = 0 AND winner IS NOT NULL ORDER BY decided_seq DESC LIMIT 1",
  )
    .bind(room.id)
    .first<MatchRow>();
  if (!m) throw new HttpError(409, "되돌릴 대결이 없어요.");
  const stmts = [env.DB.prepare("UPDATE matches SET winner = NULL, decided_seq = NULL, decided_at = NULL WHERE id = ?").bind(m.id)];
  const lastRound = Math.log2(room.bracket_size ?? 2) - 1;
  if (m.round < lastRound) {
    const col = m.idx % 2 === 0 ? "entry_a" : "entry_b";
    stmts.push(
      env.DB.prepare(`UPDATE matches SET ${col} = NULL WHERE room_id = ? AND round = ? AND idx = ? AND winner IS NULL`).bind(
        room.id,
        m.round + 1,
        Math.floor(m.idx / 2),
      ),
    );
  }
  stmts.push(env.DB.prepare("UPDATE rooms SET status = 'playing' WHERE id = ?").bind(room.id));
  await env.DB.batch(stmts);
  return json(publicBracket(await loadBracket(env, { ...room, status: "playing" }, false)));
}

// ---------------------------------------------------------------- 결과 (끝난 뒤 누구나)

async function result(env: Env, room: RoomRow): Promise<Response> {
  if (room.status !== "finished") throw new HttpError(409, "아직 월드컵이 끝나지 않았어요.");
  const b = await loadBracket(env, room, true);
  const lastRound = b.roundLabels.length - 1;
  const reached = (entryId: string): string => {
    if (b.champion === entryId) return "우승";
    let best = -1;
    for (const m of b.matchRows) {
      if (m.is_bye) continue;
      if (m.entry_a === entryId || m.entry_b === entryId) best = Math.max(best, m.round);
    }
    if (best === -1) return "추첨에서 빠짐";
    if (best === lastRound) return "준우승";
    return b.roundLabels[best];
  };
  const byPerson = new Map<string, { nickname: string; songs: { id: string; reached: string }[] }>();
  for (const e of b.entriesRaw) {
    const nickname = b.names.get(e.participant_id) ?? "";
    if (!byPerson.has(e.participant_id)) byPerson.set(e.participant_id, { nickname, songs: [] });
    byPerson.get(e.participant_id)!.songs.push({ id: e.id, reached: reached(e.id) });
  }
  const view: ResultView = { ...publicBracket(b), submitters: [...byPerson.values()] };
  return json(view);
}

// ---------------------------------------------------------------- 라우팅

async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  await ensureSchema(env.DB);
  const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const method = request.method;

  if (parts[0] !== "rooms") throw new HttpError(404, "없는 주소예요.");
  if (parts.length === 1 && method === "POST") return createRoom(env, request);

  const code = parts[1];
  if (!code) throw new HttpError(404, "없는 주소예요.");
  const room = await getRoom(env, code);
  const action = parts[2];

  if (!action && method === "GET") return json(await roomInfo(env, room));
  if (!action && method === "PATCH") return updateRoom(env, request, room);
  if (action === "join" && method === "POST") return join(env, request, room);
  if (action === "me" && method === "GET") return me(env, request, room);
  if (action === "preview" && method === "POST") return preview(env, request, room);
  if (action === "entries" && parts.length === 3 && method === "POST") return addEntry(env, request, room);
  if (action === "entries" && parts[3] && method === "PATCH") return updateEntry(env, request, room, parts[3]);
  if (action === "entries" && parts[3] && method === "DELETE") return deleteEntry(env, request, room, parts[3]);
  if (action === "host" && method === "GET") return hostView(env, request, room);
  if (action === "close" && method === "POST") return closeRoom(env, request, room);
  if (action === "reopen" && method === "POST") return reopenRoom(env, request, room);
  if (action === "bracket" && method === "GET") return bracketView(env, request, room);
  if (action === "matches" && parts[3] && method === "POST") return decide(env, request, room, Number(parts[3]));
  if (action === "undo" && method === "POST") return undo(env, request, room);
  if (action === "result" && method === "GET") return result(env, room);
  throw new HttpError(404, "없는 주소예요.");
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      return await handleApi(request, env, url);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message, ...err.extra }, err.status);
      if (err instanceof LinkError) return json({ error: err.message }, 400);
      console.error(err);
      return json({ error: "서버에서 문제가 생겼어요. 잠시 뒤 다시 해 주세요." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
