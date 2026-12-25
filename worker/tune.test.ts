import { afterAll, beforeAll, expect, test } from "vitest";
import { getPlatformProxy } from "wrangler";
import type { RoomState } from "../shared/types";
import worker, { type Env } from "./index";

// 토너먼트가 진행 중일 때: 호스트가 곡의 시작 지점과 듣는 시간을 바꿔도 대진과 고른 결과는 그대로고, 본명은 아무에게도 가지 않는다.
let proxy: Awaited<ReturnType<typeof getPlatformProxy<Env>>>;
let env: Env;
type Headers = Record<string, string>;
async function call(method: string, path: string, headers: Headers = {}, body?: unknown) {
  const req = new Request(`http://local/api${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
  const res = await worker.fetch!(req as Parameters<NonNullable<typeof worker.fetch>>[0], env, ctx);
  return { status: res.status, data: (await res.json()) as any };
}
const ok = async (...args: Parameters<typeof call>) => {
  const r = await call(...args);
  expect(r.status, JSON.stringify(r.data)).toBeLessThan(300);
  return r.data;
};
const user = async (nickname: string): Promise<Headers> => ({ "x-user-token": (await ok("POST", "/users", {}, { realName: `${nickname}본명`, nickname })).token });

let owner: Headers, guest: Headers, code: string;
const state = (h: Headers): Promise<RoomState> => ok("GET", `/rooms/${code}/state`, h);
const names = async (h: Headers) => JSON.stringify([(await state(h)).participants, (await call("GET", `/rooms/${code}/members`, h)).data]);

beforeAll(async () => {
  proxy = await getPlatformProxy<Env>({ persist: false });
  env = { ...proxy.env, ADMIN_PASSWORD: "test-only" };
  [owner, guest] = [await user("만든이"), await user("손님")];
  code = (await ok("POST", "/rooms", owner, { title: "진행 중" })).code;
  for (const h of [owner, guest]) await ok("POST", `/rooms/${code}/join`, h, {});
  const { results } = await env.DB.prepare("SELECT p.id, p.room_id FROM participants p JOIN rooms r ON r.id = p.room_id WHERE r.code = ? ORDER BY p.created_at").bind(code).all<{ id: string; room_id: string }>();
  await env.DB.batch(
    [0, 1, 2, 3].map((i) =>
      env.DB.prepare("INSERT INTO entries (id, room_id, participant_id, platform, external_id, title, duration_seconds, created_at) VALUES (?, ?, ?, ?, ?, ?, 200, ?)").bind(`tune-${i}`, results[0].room_id, results[i % 2].id, i === 3 ? "spotify" : "youtube", `v${i}`, `곡 ${i}`, i),
    ),
  );
}, 60_000);
afterAll(() => proxy?.dispose());

test("본명은 시작하기 전까지 만든 사람에게만 간다", async () => {
  expect(await names(owner)).toContain("손님본명");
  expect(await names(guest)).not.toContain("본명");
  await ok("POST", `/rooms/${code}/reveal`, owner, {});
  expect(await names(owner)).not.toContain("본명");
});

test("진행 중에 시작 지점과 듣는 시간을 바꿔도 대진과 고른 결과는 그대로다", async () => {
  // 시작하기 전(곡 공개)에는 전처럼 바꿀 수 없다
  expect((await call("PATCH", `/rooms/${code}/entries/tune-1`, owner, { startSeconds: 70 })).status).toBe(409);
  await ok("POST", `/rooms/${code}/start`, owner, {});
  const first = await state(owner);
  await ok("POST", `/rooms/${code}/matches/${first.bracket!.currentMatchId}`, owner, { side: "b" });
  const before = await state(owner);
  const tuned: RoomState = await ok("PATCH", `/rooms/${code}/entries/tune-1`, owner, { startSeconds: 70 });
  const after: RoomState = await ok("PATCH", `/rooms/${code}`, owner, { clipSeconds: 60 });
  expect(tuned.songs!.find((s) => s.id === "tune-1")!.startSeconds).toBe(70);
  expect(after.room.clipSeconds).toBe(60);
  expect(after.bracket).toEqual(before.bracket);
  expect(after.songs!.map(({ startSeconds: _, ...s }) => s)).toEqual(before.songs!.map(({ startSeconds: _, ...s }) => s));
  // 스포티파이 곡도 똑같다
  expect((await ok("PATCH", `/rooms/${code}/entries/tune-3`, owner, { startSeconds: 70 })).songs.find((s: { id: string }) => s.id === "tune-3").startSeconds).toBe(70);
  // 진행하는 사람만
  expect((await call("PATCH", `/rooms/${code}/entries/tune-1`, guest, { startSeconds: 5 })).status).toBe(403);
  expect(await names(owner)).not.toContain("본명");
});

test("새 토너먼트 방은 낸 사람 닉네임이 켜진 채로 시작한다", async () => {
  const made = async (mode: string) => {
    const r = (await ok("POST", "/rooms", owner, { title: "새 방", mode })).code;
    return ((await ok("GET", `/rooms/${r}/state`, owner)) as RoomState).room.showSubmitters;
  };
  expect(await made("tournament")).toBe(true);
  expect(await made("theme")).toBe(false);
});
