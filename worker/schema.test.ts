import { afterAll, beforeAll, expect, test } from "vitest";
import { getPlatformProxy } from "wrangler";
import type { RoomState } from "../shared/types";
import worker, { type Env } from "./index";

// 주제 음감회가 생기기 전(3번)의 DB에 있던 방이 새 코드에서도 그대로 열리는지
let proxy: Awaited<ReturnType<typeof getPlatformProxy<Env>>>;
beforeAll(async () => {
  proxy = await getPlatformProxy<Env>({ persist: false });
}, 60_000);
afterAll(() => proxy?.dispose());

test("예전 DB의 끝난 방은 토너먼트로 남고 결과가 그대로다", async () => {
  const db = proxy.env.DB;
  const run = (sql: string) => db.prepare(sql).run();
  await run("CREATE TABLE rooms (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, title TEXT NOT NULL, host_token TEXT NOT NULL, per_person INTEGER NOT NULL DEFAULT 2, max_size INTEGER NOT NULL DEFAULT 16, clip_seconds INTEGER NOT NULL DEFAULT 30, status TEXT NOT NULL DEFAULT 'collecting', seed INTEGER, bracket_size INTEGER, created_at INTEGER NOT NULL, show_submitters INTEGER NOT NULL DEFAULT 0, host_user_id TEXT, hidden INTEGER NOT NULL DEFAULT 0)");
  await run("CREATE TABLE participants (id TEXT PRIMARY KEY, room_id TEXT NOT NULL, nickname TEXT NOT NULL, token TEXT NOT NULL, created_at INTEGER NOT NULL, user_id TEXT, is_host INTEGER NOT NULL DEFAULT 0, UNIQUE (room_id, nickname))");
  await run("CREATE TABLE entries (id TEXT PRIMARY KEY, room_id TEXT NOT NULL, participant_id TEXT NOT NULL, platform TEXT NOT NULL, external_id TEXT NOT NULL, title TEXT NOT NULL, artist TEXT, thumbnail TEXT, start_seconds INTEGER NOT NULL DEFAULT 0, duration_seconds INTEGER, created_at INTEGER NOT NULL, UNIQUE (room_id, platform, external_id))");
  await run("CREATE TABLE matches (id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL, round INTEGER NOT NULL, idx INTEGER NOT NULL, entry_a TEXT, entry_b TEXT, winner TEXT, is_bye INTEGER NOT NULL DEFAULT 0, decided_seq INTEGER, decided_at INTEGER, UNIQUE (room_id, round, idx))");
  await run("CREATE TABLE schema_version (id INTEGER PRIMARY KEY, v INTEGER NOT NULL)");
  await run("INSERT INTO schema_version VALUES (1, 3)");
  await run(`INSERT INTO rooms (id, code, title, host_token, status, bracket_size, created_at) VALUES ('r', 'OLDONE', '예전 방', 'k', 'finished', 2, ${Date.now()})`);
  await run("INSERT INTO participants (id, room_id, nickname, token, created_at) VALUES ('p', 'r', '예전 사람', 't', 1)");
  await run("INSERT INTO entries (id, room_id, participant_id, platform, external_id, title, thumbnail, created_at) VALUES ('a', 'r', 'p', 'youtube', 'x', '가', 'cover-a', 1), ('b', 'r', 'p', 'youtube', 'y', '나', 'cover-b', 2)");
  await run("INSERT INTO matches (room_id, round, idx, entry_a, entry_b, winner, decided_seq, decided_at) VALUES ('r', 0, 0, 'a', 'b', 'b', 1, 1)");

  const get = async (path: string) => {
    const res = await worker.fetch!(new Request(`http://local/api${path}`) as Parameters<NonNullable<typeof worker.fetch>>[0], proxy.env, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext);
    expect(res.status).toBe(200);
    return res.json() as Promise<any>;
  };
  const s = (await get("/rooms/OLDONE/state")) as RoomState;
  expect([s.room.mode, s.room.status, s.bracket!.champion, s.songs!.length, s.theme]).toEqual(["tournament", "finished", "b", 2, null]);
  expect((await get("/rooms"))[0]).toMatchObject({ code: "OLDONE", mode: "tournament", cover: "cover-b" });
  expect((await db.prepare("SELECT v FROM schema_version").first<{ v: number }>())!.v).toBe(4);
});
