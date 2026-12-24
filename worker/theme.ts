// 주제 선곡 모드의 진행과 점수. 누구인지·호스트인지 확인은 index.ts가 하고 여기로 넘긴다.
import type { Song } from "../shared/types";
import { fillPrompt, rankPlayers, rankRound, stepKey, type ThemePhase, type ThemeRankedSong, type ScreenSong, type ThemeRoundResult, type ThemeScreen, type ThemeView } from "../shared/theme";

export class ThemeError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface ThemeRoom {
  id: string;
  status: string;
  theme_prompts: string | null;
  theme_round: number;
  theme_phase: ThemePhase;
  theme_pos: number;
  screen_at: number | null;
  screen_state: string | null;
}
export interface ThemeEntry {
  id: string;
  participant_id: string;
  round: number | null;
  play_order: number | null;
}
export interface RatingRow {
  entry_id: string;
  participant_id: string;
  score: number;
}

export function promptsOf(room: ThemeRoom): string[] {
  try {
    const v = JSON.parse(room.theme_prompts ?? "[]");
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

const inOrder = <E extends ThemeEntry>(entries: E[], round: number) =>
  entries.filter((e) => e.round === round).sort((x, y) => (x.play_order ?? 0) - (y.play_order ?? 0) || (x.id < y.id ? -1 : 1));

function scoresOf(ratings: RatingRow[]): Map<string, number[]> {
  const map = new Map<string, number[]>();
  for (const r of ratings) map.set(r.entry_id, [...(map.get(r.entry_id) ?? []), r.score]);
  return map;
}

/** 결과가 나온 라운드 수: 지난 라운드 전부와, 결과 단계라면 지금 라운드까지 */
const doneRounds = (room: ThemeRoom) => (room.status === "collecting" ? 0 : room.theme_round + (room.theme_phase === "result" ? 1 : 0));

/** 플레이리스트에 담을 순서: 평균 점수가 높은 곡부터. 점수가 없는 곡은 들은 순서로 뒤에 붙는다 */
export function rankTheme<E extends ThemeEntry>(room: ThemeRoom, entries: E[], ratings: RatingRow[]): E[] {
  const heard = Array.from({ length: doneRounds(room) }, (_, r) => inOrder(entries, r)).flat();
  const byId = new Map(heard.map((e) => [e.id, e]));
  return rankRound(heard.map((e) => ({ id: e.id })), scoresOf(ratings)).map((r) => byId.get(r.id)!);
}

/**
 * 화면에 보낼 진행 상황. 아직 안 튼 곡, 라운드가 끝나기 전의 낸 사람과 점수, 앞으로 나올 주제(호스트 빼고)는 넣지 않는다.
 */
export function themeView<E extends ThemeEntry>(
  room: ThemeRoom,
  entries: E[],
  people: { id: string; nickname: string }[],
  ratings: RatingRow[],
  meId: string | null,
  isHost: boolean,
  toSong: (e: E) => Song,
): ThemeView {
  const prompts = promptsOf(room);
  const started = room.status !== "collecting";
  const round = room.theme_round;
  const phase = room.theme_phase;
  const names = new Map(people.map((p) => [p.id, p.nickname]));
  const scores = scoresOf(ratings);
  const now = started ? inOrder(entries, round) : [];

  const played = room.status === "playing" && phase === "listen" ? now.slice(0, room.theme_pos + 1) : [];
  const songs = played.map((e) => ({
    ...toSong(e),
    mine: e.participant_id === meId,
    myScore: ratings.find((r) => r.entry_id === e.id && r.participant_id === meId)?.score ?? null,
    rated: scores.get(e.id)?.length ?? 0,
    raters: people.filter((p) => p.id !== e.participant_id).length,
  }));

  const results: ThemeRoundResult[] = [];
  const scored: { ownerId: string; average: number | null; winner: boolean }[] = [];
  for (let r = 0; r < doneRounds(room); r++) {
    const owners = new Map(inOrder(entries, r).map((e) => [e.id, e.participant_id]));
    const ranked: ThemeRankedSong[] = rankRound(inOrder(entries, r).map(toSong), scores).map((s) => ({
      ...s,
      submitter: names.get(owners.get(s.id)!) ?? "",
      mine: owners.get(s.id) === meId,
    }));
    for (const s of ranked) scored.push({ ownerId: owners.get(s.id)!, average: s.average, winner: s.winner });
    results.push({ round: r, prompt: prompts[r] ?? "", songs: ranked });
  }

  return {
    rounds: room.status === "finished" ? results.length : prompts.length,
    round,
    phase,
    prompt: started ? (prompts[round] ?? "") : null,
    prompts: isHost ? prompts : null,
    at: stepKey(round, phase, room.theme_pos),
    submitted: now.length,
    pos: room.theme_pos,
    total: now.length,
    songs,
    results,
    standings: rankPlayers(people, scored).map(({ id, nickname, wins, points, rank }) => ({ nickname, me: id === meId, wins, points, rank })),
    screen: screenOf(room, Date.now()),
  };
}

// ---------------------------------------------------------------- 큰 화면

/** 큰 화면은 15초마다, 그리고 바뀔 때마다 소식을 보낸다. 두 번을 연달아 놓치면 꺼진 것으로 본다 */
const SCREEN_ALIVE_MS = 40_000;

/** 큰 화면이 켜져 있는지, 지금 곡이 얼마나 남았는지. 지난 곡의 소식은 쓰지 않는다 */
export function screenOf(room: ThemeRoom, now: number): ThemeScreen {
  const gone = now - (room.screen_at ?? 0);
  let last: { at?: string; song?: ScreenSong | null } = {};
  try {
    last = JSON.parse(room.screen_state ?? "{}") ?? {};
  } catch {
    /* 읽을 수 없으면 없는 것으로 */
  }
  if (!room.screen_at || gone > SCREEN_ALIVE_MS) return { on: false, song: null };
  const song = last.at === stepKey(room.theme_round, room.theme_phase, room.theme_pos) ? (last.song ?? null) : null;
  if (!song) return { on: true, song: null };
  const left = song.left !== null && song.playing ? Math.max(0, song.left - gone / 1000) : song.left;
  return { on: true, song: { ...song, left } };
}

/** 큰 화면이 보낸 소식을 적어 둔다. 로그인 없이 보내므로 정해진 모양만 받는다 */
export async function saveScreen(db: D1Database, room: ThemeRoom, body: { on?: unknown; at?: unknown; song?: unknown }): Promise<void> {
  const s = body.song && typeof body.song === "object" ? (body.song as Partial<ScreenSong>) : null;
  const left = typeof s?.left === "number" && Number.isFinite(s.left) ? Math.min(24 * 3600, Math.max(0, s.left)) : null;
  const song = s && { playing: s.playing === true, left, ended: s.ended === true, problem: s.problem === true };
  await db
    .prepare("UPDATE rooms SET screen_at = ?, screen_state = ? WHERE id = ?")
    .bind(body.on === true ? Date.now() : null, JSON.stringify({ at: String(body.at ?? "").slice(0, 40), song }), room.id)
    .run();
}

// ---------------------------------------------------------------- 진행 (호스트)

const MOVED = "그사이 다른 호스트가 바꿨어요. 화면을 다시 확인해 주세요.";

/** 이 라운드를 열 때 저장할 주제 목록. 빈칸이면 하나 뽑아 넣는다 */
function opened(room: ThemeRoom, round: number): string | null {
  const filled = fillPrompt(promptsOf(room), round);
  return filled ? JSON.stringify(filled) : room.theme_prompts;
}

export async function startTheme(db: D1Database, room: ThemeRoom): Promise<void> {
  if (room.status !== "collecting") throw new ThemeError(409, "이미 시작했어요.");
  if (!promptsOf(room).length) throw new ThemeError(400, "주제를 하나 이상 정해 주세요.");
  const { c } = (await db.prepare("SELECT COUNT(*) AS c FROM participants WHERE room_id = ?").bind(room.id).first<{ c: number }>())!;
  if (c < 2) throw new ThemeError(400, "두 명 이상 들어와야 시작할 수 있어요.");
  // 첫 주제를 비워 뒀으면 채워서 연다. 그사이 주제가 바뀌었으면 덮어쓰지 않고 다시 누르게 한다
  const res = await db
    .prepare(
      `UPDATE rooms SET status = 'playing', theme_round = 0, theme_phase = 'pick', theme_pos = 0, theme_prompts = ?2
       WHERE id = ?1 AND status = 'collecting' AND theme_prompts = ?3`,
    )
    .bind(room.id, opened(room, 0), room.theme_prompts)
    .run();
  if (!res.meta.changes) throw new ThemeError(409, MOVED);
}

export type Step = "next" | "back" | "finish";
const isStep = (v: unknown): v is Step => v === "next" || v === "back" || v === "finish";

/** 한 칸 앞으로(next), 뒤로(back), 남은 라운드를 접고 마치기(finish) */
export async function stepTheme(db: D1Database, room: ThemeRoom, step: unknown, at: unknown): Promise<void> {
  if (!isStep(step)) throw new ThemeError(400, "어디로 넘길지 알 수 없어요.");
  if (room.status !== "playing" && room.status !== "finished") throw new ThemeError(409, "아직 시작하지 않았어요.");
  const { theme_round: round, theme_phase: phase, theme_pos: pos } = room;
  if (at !== stepKey(round, phase, pos)) throw new ThemeError(409, MOVED);
  const rounds = promptsOf(room).length;
  const count = async (r: number) => (await db.prepare("SELECT COUNT(*) AS c FROM entries WHERE room_id = ? AND round = ?").bind(room.id, r).first<{ c: number }>())!.c;

  let to: { status: string; round: number; phase: ThemePhase; pos: number };
  const go = (r: number, p: ThemePhase, i = 0, status = "playing") => ({ status, round: r, phase: p, pos: i });
  if (step === "finish") {
    if (room.status !== "playing" || !(phase === "result" || (phase === "pick" && round > 0))) throw new ThemeError(409, "라운드 결과가 나온 뒤에 마칠 수 있어요.");
    to = go(round, phase, 0, "finished");
  } else if (step === "back") {
    if (room.status === "finished") to = go(round, phase);
    else if (phase === "result") to = go(round, "listen", Math.max(0, (await count(round)) - 1));
    else if (phase === "listen") to = pos > 0 ? go(round, "listen", pos - 1) : go(round, "pick");
    else if (round > 0) to = go(round - 1, "result");
    else throw new ThemeError(409, "첫 화면이라 더 뒤로 갈 수 없어요.");
  } else {
    if (room.status === "finished") throw new ThemeError(409, "이미 끝났어요.");
    if (phase === "pick") {
      if ((await count(round)) < 2) throw new ThemeError(400, "두 곡 이상 모여야 듣기 시작할 수 있어요.");
      to = go(round, "listen");
    } else if (phase === "listen") to = pos + 1 < (await count(round)) ? go(round, "listen", pos + 1) : go(round, "result");
    else to = round + 1 < rounds ? go(round + 1, "pick") : go(round, "result", 0, "finished");
  }

  // 새 라운드의 주제를 비워 뒀으면 여기서 정해진다. 그때만 주제를 쓰고, 그사이 누가 고쳤으면 멈춘다
  const next = to.phase === "pick" ? opened(room, to.round) : room.theme_prompts;
  const prompts = next === room.theme_prompts ? null : next;
  const [moved] = await db.batch([
    // 읽은 뒤로 아무도 넘기지 않았을 때만. 듣기를 시작할 땐 그사이 곡을 빼서 두 곡이 안 되면 멈춘다
    db
      .prepare(
        `UPDATE rooms SET status = ?1, theme_round = ?2, theme_phase = ?3, theme_pos = ?4, theme_prompts = COALESCE(?10, theme_prompts)
         WHERE id = ?5 AND status = ?6 AND theme_round = ?7 AND theme_phase = ?8 AND theme_pos = ?9
           AND (?10 IS NULL OR theme_prompts = ?11)
           AND (?3 != 'listen' OR (SELECT COUNT(*) FROM entries WHERE room_id = ?5 AND round = ?2) >= 2)`,
      )
      .bind(to.status, to.round, to.phase, to.pos, room.id, room.status, round, phase, pos, prompts, room.theme_prompts),
    // 트는 순서는 섞는다. 이미 순서가 있는 곡은 그대로 둬서, 뒤로 갔다 와도 순서가 바뀌지 않는다
    db
      .prepare(
        `UPDATE entries SET play_order = abs(random() % 1000000000) + 1 WHERE room_id = ?1 AND round = ?2 AND play_order IS NULL
           AND EXISTS (SELECT 1 FROM rooms WHERE id = ?1 AND theme_round = ?2 AND theme_phase = 'listen')`,
      )
      .bind(room.id, to.round),
  ]);
  if (!moved.meta.changes) throw new ThemeError(409, MOVED);
}

/** 주제 고치기. 저장한 목록을 돌려준다. 이미 지난 라운드는 그대로여야 하고, 지금 라운드는 아무도 곡을 안 냈을 때만 바꿀 수 있다 */
export async function savePrompts(db: D1Database, room: ThemeRoom, prompts: string[]): Promise<string> {
  if (room.status === "finished") throw new ThemeError(409, "끝난 방의 주제는 바꿀 수 없어요.");
  if (!prompts.length) throw new ThemeError(400, "주제를 하나 이상 정해 주세요.");
  if (room.status === "playing") {
    const old = promptsOf(room);
    // 지금 모두가 보고 있는 주제는 비울 수 없다
    if (prompts.length > room.theme_round) prompts = prompts.map((p, i) => (i === room.theme_round && !p ? old[i] : p));
    const songs = await db.prepare("SELECT 1 AS x FROM entries WHERE room_id = ? AND round = ? LIMIT 1").bind(room.id, room.theme_round).first();
    const locked = room.theme_round + (songs || room.theme_phase !== "pick" ? 1 : 0);
    if (prompts.length <= room.theme_round || old.slice(0, locked).some((p, i) => prompts[i] !== p)) throw new ThemeError(409, "이미 곡을 낸 라운드의 주제는 바꿀 수 없어요.");
  }
  const json = JSON.stringify(prompts);
  const res = await db
    .prepare("UPDATE rooms SET theme_prompts = ? WHERE id = ? AND status = ? AND theme_round = ?")
    .bind(json, room.id, room.status, room.theme_round)
    .run();
  if (!res.meta.changes) throw new ThemeError(409, MOVED);
  return json;
}

// ---------------------------------------------------------------- 점수 (참가자)

/** 지금 라운드에서 이미 튼 곡에 점수를 매긴다. 다시 매기면 바뀐다. 내 곡, 아직 안 튼 곡, 끝난 라운드는 안 된다 */
export async function rateSong(db: D1Database, room: ThemeRoom, participantId: string, entryId: unknown, score: unknown): Promise<void> {
  if (typeof entryId !== "string" || !Number.isInteger(score) || (score as number) < 1 || (score as number) > 5) throw new ThemeError(400, "1점부터 5점까지 골라 주세요.");
  const e = await db.prepare("SELECT participant_id FROM entries WHERE id = ? AND room_id = ?").bind(entryId, room.id).first<{ participant_id: string }>();
  if (!e) throw new ThemeError(404, "곡을 찾지 못했어요.");
  if (e.participant_id === participantId) throw new ThemeError(403, "내가 낸 곡에는 점수를 매길 수 없어요.");
  const res = await db
    .prepare(
      `INSERT INTO theme_ratings (room_id, entry_id, participant_id, score, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5 FROM rooms r JOIN entries e ON e.room_id = r.id
       WHERE r.id = ?1 AND e.id = ?2 AND e.participant_id != ?3
         AND r.status = 'playing' AND r.theme_phase = 'listen' AND e.round = r.theme_round
         AND (SELECT COUNT(*) FROM entries x WHERE x.room_id = r.id AND x.round = e.round
                AND (x.play_order < e.play_order OR (x.play_order = e.play_order AND x.id < e.id))) <= r.theme_pos
       ON CONFLICT (entry_id, participant_id) DO UPDATE SET score = excluded.score, created_at = excluded.created_at`,
    )
    .bind(room.id, entryId, participantId, score, Date.now())
    .run();
  if (!res.meta.changes) throw new ThemeError(409, "지금은 이 곡에 점수를 매길 수 없어요.");
}
