import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { getPlatformProxy } from "wrangler";
import type { RoomState, RoomSummary } from "../shared/types";
import { sameTitle } from "../shared/title";
import worker, { type Env } from "./index";

// 방 삭제: 만든 사람만, 방 이름을 똑같이 적었을 때만, 그 방 것만 지워지는지. 이 컴퓨터 안의 임시 D1으로 돌린다.
const PASSWORD = "test-only";
let proxy: Awaited<ReturnType<typeof getPlatformProxy<Env>>>;
let env: Env;

type Headers = Record<string, string>;
async function call(method: string, path: string, headers: Headers = {}, body?: unknown) {
  const req = new Request(`http://local/api${path}`, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
  const res = await worker.fetch!(req as Parameters<NonNullable<typeof worker.fetch>>[0], env, ctx);
  return { status: res.status, data: (await res.json()) as any };
}
const ok = async (...args: Parameters<typeof call>) => {
  const r = await call(...args);
  expect(r.status, JSON.stringify(r.data)).toBeLessThan(300);
  return r.data;
};

const user = async (nickname: string): Promise<Headers> => ({ "x-user-token": (await ok("POST", "/users", {}, { realName: nickname, nickname })).token });

const TABLES = ["participants", "entries", "matches", "room_hosts", "room_playlists"];
/** 방 하나에 딸린 줄 수 */
async function rows(code: string, id?: string) {
  const roomId = id ?? (await env.DB.prepare("SELECT id FROM rooms WHERE code = ?").bind(code).first<{ id: string }>())!.id;
  const counts: Record<string, number> = {};
  for (const t of TABLES) counts[t] = (await env.DB.prepare(`SELECT COUNT(*) AS c FROM ${t} WHERE room_id = ?`).bind(roomId).first<{ c: number }>())!.c;
  return { roomId, counts };
}

/** 참가자 둘, 추가된 호스트 하나, 곡 넷, 대진표, 플레이리스트 줄까지 있는 진행 중인 방 */
async function playingRoom(owner: Headers, guest: Headers, cohostId: string, title: string) {
  const { code, hostToken } = await ok("POST", "/rooms", owner, { title });
  await call("POST", `/rooms/${code}/join`, owner, {});
  await ok("POST", `/rooms/${code}/join`, guest, {});
  await ok("POST", `/rooms/${code}/hosts`, owner, { userIds: [cohostId] });
  const { roomId } = await rows(code);
  const { results } = await env.DB.prepare("SELECT id FROM participants WHERE room_id = ?").bind(roomId).all<{ id: string }>();
  await env.DB.batch([
    ...[0, 1, 2, 3].map((i) =>
      env.DB.prepare("INSERT INTO entries (id, room_id, participant_id, platform, external_id, title, created_at) VALUES (?, ?, ?, 'youtube', ?, ?, ?)").bind(`${code}-${i}`, roomId, results[i % 2].id, `v${i}`, `곡 ${i}`, i),
    ),
    env.DB.prepare("INSERT INTO room_playlists (room_id, provider, status, result_key, name, description, items, updated_at) VALUES (?, 'youtube', 'done', 'k', 'n', 'd', '[]', 0)").bind(roomId),
  ]);
  await ok("POST", `/rooms/${code}/start`, owner, {});
  return { code: code as string, hostToken: hostToken as string, roomId };
}

let owner: Headers, guest: Headers, cohost: Headers, stranger: Headers, cohostId: string;
let room: Awaited<ReturnType<typeof playingRoom>>;
let other: Awaited<ReturnType<typeof playingRoom>>;
const TITLE = "겨울에 듣는  노래 ❄️";

beforeAll(async () => {
  proxy = await getPlatformProxy<Env>({ persist: false });
  env = { ...proxy.env, ADMIN_PASSWORD: PASSWORD };
}, 60_000);
afterAll(() => proxy?.dispose());

beforeEach(async () => {
  [owner, guest, cohost, stranger] = [await user("만든이"), await user("손님"), await user("공동"), await user("남")];
  cohostId = (await env.DB.prepare("SELECT id FROM users WHERE token = ?").bind(cohost["x-user-token"]).first<{ id: string }>())!.id;
  room = await playingRoom(owner, guest, cohostId, TITLE);
  other = await playingRoom(owner, guest, cohostId, TITLE);
});

const state = (code: string, h: Headers) => ok("GET", `/rooms/${code}/state`, h) as Promise<RoomState>;

test("삭제 버튼은 만든 사람에게만 보인다", async () => {
  expect((await state(room.code, owner)).canDelete).toBe(true);
  const co = await state(room.code, cohost);
  expect([co.isHost, co.canDelete]).toEqual([true, false]);
  const link = await state(room.code, { ...stranger, "x-host-token": room.hostToken });
  expect([link.isOwner, link.canDelete]).toEqual([true, false]);
  expect((await state(room.code, guest)).canDelete).toBe(false);
  expect((await state(room.code, {})).canDelete).toBe(false);
});

test("만든 사람이 아니면 이름을 맞게 적어도 거절한다", async () => {
  const before = await rows(room.code);
  for (const h of [cohost, guest, stranger, {}, { ...stranger, "x-host-token": room.hostToken }, { "x-host-token": room.hostToken }, { "x-user-token": "no-such-token" }] as Headers[]) {
    expect((await call("DELETE", `/rooms/${room.code}`, h, { confirmTitle: TITLE })).status).toBe(403);
  }
  expect(await rows(room.code)).toEqual(before);
});

test("이름이 틀리거나 없으면 거절한다", async () => {
  const before = await rows(room.code);
  for (const body of [{ confirmTitle: "겨울" }, { confirmTitle: "" }, { confirmTitle: room.code }, { confirmTitle: 1 }, {}]) {
    expect((await call("DELETE", `/rooms/${room.code}`, owner, body)).status).toBe(400);
  }
  expect((await call("DELETE", `/rooms/${room.code}`, owner)).status).toBe(400);
  expect(await rows(room.code)).toEqual(before);
});

test("만든 사람은 진행 중에도 지울 수 있고, 같은 이름의 다른 방은 그대로다", async () => {
  const before = await rows(other.code);
  const otherState = await state(other.code, owner);
  expect(Object.values(before.counts).every((c) => c > 0)).toBe(true);
  await ok("DELETE", `/rooms/${room.code}`, owner, { confirmTitle: "겨울에 듣는 노래 ❄️" });

  expect(Object.values((await rows(room.code, room.roomId)).counts)).toEqual([0, 0, 0, 0, 0]);
  for (const h of [owner, guest, cohost]) expect((await call("GET", `/rooms/${room.code}/state`, h)).status).toBe(404);
  expect((await call("DELETE", `/rooms/${room.code}`, owner, { confirmTitle: TITLE })).status).toBe(404);
  const list = (await ok("GET", "/rooms", owner)) as RoomSummary[];
  expect(list.some((r) => r.code === room.code)).toBe(false);
  expect(list.some((r) => r.code === other.code)).toBe(true);

  expect(await rows(other.code)).toEqual(before);
  expect(await state(other.code, owner)).toEqual(otherState);
});

test("만든 회원이 적혀 있지 않은 예전 방은 진행자 토큰으로 지운다", async () => {
  await env.DB.prepare("UPDATE rooms SET host_user_id = NULL WHERE id = ?").bind(room.roomId).run();
  expect((await call("DELETE", `/rooms/${room.code}`, owner, { confirmTitle: TITLE })).status).toBe(403);
  expect((await call("DELETE", `/rooms/${room.code}`, cohost, { confirmTitle: TITLE })).status).toBe(403);
  await ok("DELETE", `/rooms/${room.code}`, { "x-host-token": room.hostToken }, { confirmTitle: TITLE });
});

test("관리자 삭제도 그대로 된다", async () => {
  const before = await rows(other.code);
  const admin = { "x-admin-password": PASSWORD };
  expect((await call("DELETE", `/admin/rooms/${room.code}`, admin, { confirmCode: "XXXXXX" })).status).toBe(400);
  await ok("DELETE", `/admin/rooms/${room.code}`, admin, { confirmCode: room.code });
  expect(Object.values((await rows(room.code, room.roomId)).counts)).toEqual([0, 0, 0, 0, 0]);
  expect(await rows(other.code)).toEqual(before);
});

test("방 이름 비교: 눈에 안 보이는 차이만 봐준다", () => {
  expect(sameTitle("음모론".normalize("NFD"), "음모론")).toBe(true);
  expect(sameTitle(" 겨울  노래 ", "겨울 노래")).toBe(true);
  expect(sameTitle("겨울노래", "겨울 노래")).toBe(false);
  expect(sameTitle("abc", "ABC")).toBe(false);
});
