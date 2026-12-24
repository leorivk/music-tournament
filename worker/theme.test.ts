import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import type { RoomState, RoomSummary } from "../shared/types";
import { PROMPTS } from "../shared/theme";
import worker, { type Env } from "./index";

// 주제 선곡: 여러 명이 실제 주소를 불러 한 판을 끝까지 한다. 이 컴퓨터 안의 임시 D1으로 돌리고, 유튜브는 흉내만 낸다.
let proxy: Awaited<ReturnType<typeof getPlatformProxy<Env>>>;
let env: Env;
type Headers = Record<string, string>;

async function call(method: string, path: string, headers: Headers = {}, body?: unknown) {
  const req = new Request(`http://local/api${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
  const res = await worker.fetch!(req as Parameters<NonNullable<typeof worker.fetch>>[0], env, ctx);
  return { status: res.status, data: (await res.json()) as any };
}
const ok = async (...args: Parameters<typeof call>): Promise<any> => {
  const r = await call(...args);
  expect(r.status, JSON.stringify(r.data)).toBeLessThan(300);
  return r.data;
};
const fail = async (status: number, ...args: Parameters<typeof call>) => expect((await call(...args)).status).toBe(status);

const user = async (nickname: string): Promise<Headers> => ({ "x-user-token": (await ok("POST", "/users", {}, { realName: `${nickname}본명`, nickname })).token });

/** 서버가 곡 정보를 가져오는 사이에 일어나는 일 */
let during: (() => Promise<unknown>) | null = null;
let video = 0;
const link = () => `https://youtu.be/${String(++video).padStart(11, "v")}`;

let host: Headers, jin: Headers, min: Headers, su: Headers;
let code: string;
const state = (h: Headers = {}) => ok("GET", `/rooms/${code}/state`, h) as Promise<RoomState>;
const step = async (to: string, h = host) => ok("POST", `/rooms/${code}/step`, h, { step: to, at: (await state(h)).theme!.at });
const submit = (h: Headers, url = link()) => ok("POST", `/rooms/${code}/entries`, h, { url }) as Promise<RoomState>;
/** 지금 트는 곡에 점수를 매긴다. 자기 곡이면 거절되는 것까지 확인한다 */
async function rate(h: Headers, score: number) {
  const s = (await state(h)).theme!;
  const song = s.songs[s.pos];
  const res = await call("POST", `/rooms/${code}/rate`, h, { entryId: song.id, score });
  expect(res.status).toBe(song.mine ? 403 : 200);
  return song.mine;
}

beforeAll(async () => {
  proxy = await getPlatformProxy<Env>({ persist: false });
  env = proxy.env;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    await during?.();
    const u = new URL(String(input instanceof Request ? input.url : input));
    const id = (u.searchParams.get("url") ?? "").match(/v=([^&]+)/)?.[1] ?? "x";
    return new Response(JSON.stringify({ title: `노래 ${id.replace(/^v+/, "")}번`, author_name: "가수", thumbnail_url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` }), { headers: { "content-type": "application/json" } });
  });
}, 60_000);
afterAll(() => {
  vi.unstubAllGlobals();
  return proxy?.dispose();
});

beforeEach(async () => {
  [host, jin, min, su] = [await user("호스트"), await user("진"), await user("민"), await user("수")];
  code = (await ok("POST", "/rooms", host, { title: "겨울 선곡", mode: "theme" })).code;
  await ok("PATCH", `/rooms/${code}`, host, { prompts: ["첫 주제", "둘째 주제"] });
  await ok("POST", `/rooms/${code}/join`, jin, {});
  await ok("POST", `/rooms/${code}/join`, min, {});
});

test("처음부터 끝까지 한 판", async () => {
  await ok("POST", `/rooms/${code}/start`, host, {});
  const all = [host, jin, min];
  for (const [i, h] of all.entries()) {
    const s = await submit(h);
    expect(s.theme!.submitted).toBe(i + 1);
    expect(s.me!.entries).toHaveLength(1);
  }
  await step("next");
  const heard: string[] = [];
  for (let i = 0; i < 3; i++) {
    const s = (await state()).theme!;
    expect([s.phase, s.pos, s.total, s.songs.length]).toEqual(["listen", i, 3, i + 1]);
    heard.push(s.songs[i].id);
    const mine = [];
    for (const h of all) mine.push(await rate(h, h === host ? 5 : 2));
    expect(mine.filter(Boolean)).toHaveLength(1);
    const after = (await state()).theme!;
    expect([after.songs[i].rated, after.songs[i].raters]).toEqual([2, 2]);
    await step("next");
  }
  expect(new Set(heard).size).toBe(3); // 한 곡도 두 번 나오지 않는다
  let t = (await state(jin)).theme!;
  expect(t.phase).toBe("result");
  // 호스트는 자기 곡에 못 매겨서, 호스트 곡만 평균이 낮다(2점). 나머지 둘은 (5+2)/2로 공동 1위
  expect(t.results[0].songs.map((s) => [s.average, s.winner])).toEqual([[3.5, true], [3.5, true], [2, false]]);
  expect(t.results[0].songs[2].submitter).toBe("호스트");

  await step("next");
  t = (await state(jin)).theme!;
  expect([t.round, t.phase, t.prompt, t.submitted]).toEqual([1, "pick", "둘째 주제", 0]);
  await submit(jin);
  await submit(min);
  await step("next");
  for (let i = 0; i < 2; i++) {
    const s = (await state(jin)).theme!;
    // 호스트가 진의 곡에만 5점, 민의 곡에는 1점
    await ok("POST", `/rooms/${code}/rate`, host, { entryId: s.songs[i].id, score: s.songs[i].mine ? 5 : 1 });
    await step("next");
  }
  await step("next");
  const end = await state(jin);
  expect(end.room.status).toBe("finished");
  expect(end.theme!.standings.map((s) => [s.nickname, s.wins, s.points, s.rank, s.me])).toEqual([["진", 2, 8.5, 1, true], ["민", 1, 4.5, 2, false], ["호스트", 0, 2, 3, false]]);
  expect(end.theme!.results).toHaveLength(2);
  await fail(409, "POST", `/rooms/${code}/join`, su, {});
  const list = (await ok("GET", "/rooms", host)) as RoomSummary[];
  const row = list.find((r) => r.code === code)!;
  expect([row.mode, row.entryCount, !!row.cover]).toEqual(["theme", 5, true]);
});

test("내 곡, 아직 안 튼 곡, 끝난 라운드, 이상한 점수는 매길 수 없고, 다시 매기면 바뀐다", async () => {
  await ok("POST", `/rooms/${code}/start`, host, {});
  for (const h of [host, jin, min]) await submit(h);
  const ids = (await env.DB.prepare("SELECT id FROM entries WHERE room_id = (SELECT id FROM rooms WHERE code = ?)").bind(code).all<{ id: string }>()).results.map((r) => r.id);
  for (const id of ids) for (const h of [host, jin, min]) expect((await call("POST", `/rooms/${code}/rate`, h, { entryId: id, score: 3 })).status).toBeGreaterThanOrEqual(403);
  await step("next");
  const s = (await state()).theme!;
  const later = ids.filter((id) => id !== s.songs[0].id);
  for (const id of later) for (const h of [host, jin, min]) expect([403, 409]).toContain((await call("POST", `/rooms/${code}/rate`, h, { entryId: id, score: 3 })).status);
  const rater = (await state(jin)).theme!.songs[0].mine ? min : jin;
  for (const score of [0, 6, 2.5, "3", null]) await fail(400, "POST", `/rooms/${code}/rate`, rater, { entryId: s.songs[0].id, score });
  await fail(401, "POST", `/rooms/${code}/rate`, su, { entryId: s.songs[0].id, score: 3 });
  await rate(rater, 1);
  await rate(rater, 4);
  const after = (await state(rater)).theme!.songs[0];
  expect([after.myScore, after.rated]).toEqual([4, 1]);
  await step("next");
  // 앞 곡도 결과가 나오기 전까지는 고칠 수 있다
  await ok("POST", `/rooms/${code}/rate`, rater, { entryId: s.songs[0].id, score: 2 });
  await step("next");
  await step("next");
  await fail(409, "POST", `/rooms/${code}/rate`, rater, { entryId: s.songs[0].id, score: 5 });
});

test("듣는 동안 낸 사람, 점수, 다음 곡, 다음 주제가 새지 않는다", async () => {
  await ok("POST", `/rooms/${code}/start`, host, {});
  const own = (await submit(jin)).me!.entries[0];
  await submit(min);
  for (const h of [{}, host, min] as Headers[]) expect(JSON.stringify(await state(h))).not.toContain(own.externalId);
  expect((await ok("GET", "/rooms", host) as RoomSummary[]).find((r) => r.code === code)!.cover).toBeNull();
  await step("next");
  const s = await state(host);
  expect(s.songs).toBeNull();
  expect(s.theme!.songs).toHaveLength(1);
  expect(s.theme!.songs[0].submitter).toBeUndefined();
  await ok("POST", `/rooms/${code}/rate`, host, { entryId: s.theme!.songs[0].id, score: 5 });
  const g = await state({});
  expect(g.theme!.songs[0].myScore).toBeNull();
  expect(JSON.stringify(g)).not.toContain("둘째 주제");
  expect(g.theme!.results).toEqual([]);
  expect(g.theme!.standings.every((x) => x.points === 0)).toBe(true);
});

test("곡을 안 낸 사람도 점수를 매기고, 한 라운드에 두 곡은 못 낸다", async () => {
  await fail(409, "POST", `/rooms/${code}/entries`, jin, { url: link() }); // 시작 전
  await ok("POST", `/rooms/${code}/start`, host, {});
  await submit(jin);
  await fail(409, "POST", `/rooms/${code}/entries`, jin, { url: link() });
  await fail(400, "POST", `/rooms/${code}/step`, host, { step: "next", at: "0:pick:0" }); // 한 곡뿐
  await submit(min);
  await step("next");
  await fail(409, "POST", `/rooms/${code}/entries`, host, { url: link() }); // 듣는 중
  await rate(host, 5);
  expect((await state()).theme!.songs[0].rated).toBe(1);
});

test("같은 순간에 두 번 내도 한 곡만 들어간다", async () => {
  await ok("POST", `/rooms/${code}/start`, host, {});
  const res = await Promise.all([1, 2, 3].map(() => call("POST", `/rooms/${code}/entries`, jin, { url: link() })));
  expect(res.filter((r) => r.status === 201)).toHaveLength(1);
});

test("앞 라운드에 나온 곡은 다시 낼 수 없다", async () => {
  await ok("POST", `/rooms/${code}/start`, host, {});
  const url = link();
  await submit(jin, url);
  await submit(min);
  for (let i = 0; i < 4; i++) await step("next");
  expect((await state()).theme!.round).toBe(1);
  await fail(409, "POST", `/rooms/${code}/entries`, host, { url });
});

test("도중에 온 사람: 지금 곡부터 점수를 매기고 다음 라운드에 낸다", async () => {
  await ok("POST", `/rooms/${code}/start`, host, {});
  await submit(jin);
  await submit(min);
  await step("next");
  await ok("POST", `/rooms/${code}/join`, su, {});
  expect((await state()).theme!.songs[0].raters).toBe(3);
  await rate(su, 4);
  await step("next");
  await step("next");
  await step("next");
  await submit(su);
  expect((await state(su)).theme!.submitted).toBe(1);
});

test("시작한 뒤에 온 사람도 들어온 사람, 기다리는 수, 점수 매길 수, 순위에 모두 들어간다", async () => {
  await ok("POST", `/rooms/${code}/start`, host, {});
  for (const h of [host, jin, min]) await submit(h);
  // 모두 낸 뒤에 한 명이 온다: 한 명을 더 기다린다
  await ok("POST", `/rooms/${code}/join`, su, {});
  let s = await state();
  expect(s.participants.map((p) => [p.nickname, p.count])).toEqual([["호스트", 1], ["진", 1], ["민", 1], ["수", 0]]);
  expect([s.room.participantCount, s.participants.length - s.theme!.submitted]).toEqual([4, 1]);
  expect(s.theme!.standings.map((x) => x.nickname)).toContain("수");
  await step("next");
  for (let i = 0; i < 3; i++) {
    expect((await state()).theme!.songs[i].raters).toBe(3);
    await rate(su, 4);
    await step("next");
  }
  // 다음 라운드에서는 곡도 내고 순위에 점수가 쌓인다
  await step("next");
  await submit(su);
  await submit(jin);
  await step("next");
  for (let i = 0; i < 2; i++) {
    await rate(host, 5);
    await step("next");
  }
  s = await state(su);
  expect(s.theme!.standings.find((x) => x.nickname === "수")).toMatchObject({ me: true, wins: 1, points: 5 });
});

test("큰 화면: 켜졌는지, 곡이 얼마나 남았는지, 안 나오는지를 폰에 알려 준다", async () => {
  const screen = async () => (await state(jin)).theme!.screen;
  const tell = (body: unknown) => ok("POST", `/rooms/${code}/screen`, {}, body);
  expect(await screen()).toEqual({ on: false, song: null });
  await tell({ on: true, at: "0:pick:0", song: null });
  expect(await screen()).toEqual({ on: true, song: null });

  await ok("POST", `/rooms/${code}/start`, host, {});
  for (const h of [host, jin, min]) await submit(h);
  await step("next");
  const playing = { playing: true, left: 50, ended: false, problem: false };
  await tell({ on: true, at: "0:listen:0", song: playing });
  let s = await screen();
  expect(s.song).toMatchObject({ playing: true, ended: false, problem: false });
  expect(s.song!.left).toBeGreaterThan(45);
  expect(s.song!.left).toBeLessThanOrEqual(50);
  // 멈춰 있으면 남은 시간도 그대로다
  await tell({ on: true, at: "0:listen:0", song: { ...playing, playing: false, left: 12 } });
  expect((await screen()).song!.left).toBe(12);
  await tell({ on: true, at: "0:listen:0", song: { ...playing, playing: false, problem: true, left: "많이" } });
  expect((await screen()).song).toEqual({ playing: false, left: null, ended: false, problem: true });
  // 다음 곡으로 넘어가면 앞 곡의 소식은 쓰지 않는다
  await step("next");
  expect(await screen()).toEqual({ on: true, song: null });

  // 한동안 소식이 없거나, 닫았다고 알려 오면 꺼진 것이다
  await env.DB.prepare("UPDATE rooms SET screen_at = screen_at - 41000 WHERE code = ?").bind(code).run();
  expect((await screen()).on).toBe(false);
  await tell({ on: true, at: "0:listen:1", song: playing });
  expect((await screen()).on).toBe(true);
  await tell({ on: false });
  expect((await screen()).on).toBe(false);

  // 토너먼트 방에는 없다
  const other = (await ok("POST", "/rooms", host, { title: "토너먼트", mode: "tournament" })).code;
  await fail(409, "POST", `/rooms/${other}/screen`, {}, { on: true });
});

test("호스트가 뒤로 갔다 와도 순서와 점수가 그대로다", async () => {
  await ok("POST", `/rooms/${code}/start`, host, {});
  await fail(409, "POST", `/rooms/${code}/step`, host, { step: "back", at: "0:pick:0" });
  await submit(jin);
  await submit(min);
  await step("next");
  await rate(host, 5);
  await step("next");
  await rate(host, 1);
  const order = (await state(host)).theme!.songs.map((s) => [s.id, s.myScore]);
  await step("next");
  for (let i = 0; i < 3; i++) await step("back");
  expect((await state()).theme!.phase).toBe("pick");
  await step("next");
  await step("next");
  expect((await state(host)).theme!.songs.map((s) => [s.id, s.myScore])).toEqual(order);
  // 곡 고르기로 돌아와 곡을 빼면 받은 점수도 같이 사라진다
  await step("back");
  await step("back");
  const jinSong = (await state(jin)).me!.entries[0].id;
  await ok("DELETE", `/rooms/${code}/entries/${jinSong}`, jin);
  expect((await env.DB.prepare("SELECT COUNT(*) AS c FROM theme_ratings WHERE entry_id = ?").bind(jinSong).first<{ c: number }>())!.c).toBe(0);
  await submit(jin);
  await step("next");
  // 끝난 뒤 되돌리기
  for (let i = 0; i < 2; i++) await step("next");
  await step("finish");
  expect((await state()).room.status).toBe("finished");
  await step("back");
  expect([(await state()).room.status, (await state()).theme!.phase]).toEqual(["playing", "result"]);
});

test("두 호스트가 동시에 넘겨도 한 칸만 넘어가고, 손님은 못 넘긴다", async () => {
  await ok("POST", `/rooms/${code}/start`, host, {});
  await submit(jin);
  await submit(min);
  const at = (await state()).theme!.at;
  const res = await Promise.all([1, 2, 3].map(() => call("POST", `/rooms/${code}/step`, host, { step: "next", at })));
  expect(res.map((r) => r.status).sort()).toEqual([200, 409, 409]);
  expect((await state()).theme!.pos).toBe(0);
  await fail(403, "POST", `/rooms/${code}/step`, jin, { step: "next", at: "0:listen:0" });
  await fail(403, "POST", `/rooms/${code}/start`, jin, {});
});

test("일찍 마치면 결과가 나온 라운드까지만 센다", async () => {
  await ok("POST", `/rooms/${code}/start`, host, {});
  await fail(409, "POST", `/rooms/${code}/step`, host, { step: "finish", at: "0:pick:0" });
  await submit(jin);
  await submit(min);
  for (let i = 0; i < 4; i++) await step("next");
  const dropped = (await submit(jin)).me!.entries[0];
  await step("finish");
  const s = await state();
  expect([s.room.status, s.theme!.rounds, s.theme!.results.length]).toEqual(["finished", 1, 1]);
  expect(JSON.stringify(s)).not.toContain(dropped.externalId);
  expect(s.theme!.results[0].songs.every((x) => x.average === null && !x.winner)).toBe(true); // 아무도 안 매김
});

test("낸 곡 바꾸기: 새 곡이 들어갈 때까지 원래 곡이 남고, 그사이 듣기가 시작되면 원래 곡으로 듣는다", async () => {
  await ok("POST", `/rooms/${code}/start`, host, {});
  await submit(host);
  await submit(min);
  const first = (await submit(jin)).me!.entries[0];
  const swap = (h: Headers, replace: string, url = link()) => call("POST", `/rooms/${code}/entries`, h, { url, replace });

  // 미리 보기, 없는 링크, 이미 있는 곡으로는 아무것도 안 바뀐다
  await ok("POST", `/rooms/${code}/preview`, jin, { url: link(), replace: first.id });
  expect((await swap(jin, first.id, "아이유 좋은 날")).status).toBe(400);
  const hostSong = (await state(host)).me!.entries[0];
  expect((await swap(jin, first.id, `https://youtu.be/${hostSong.externalId}`)).status).toBe(409);
  expect((await swap(jin, hostSong.id)).status).toBe(409); // 남의 곡
  expect((await state(jin)).me!.entries).toEqual([first]);

  // 바꾸기. 낸 사람 수는 그대로고, 두 번 눌러도 한 곡이다
  const second = (await swap(jin, first.id)).data.me.entries[0];
  expect(second.externalId).not.toBe(first.externalId);
  expect((await swap(jin, first.id)).status).toBe(409);
  const both = await Promise.all([swap(jin, second.id), swap(jin, second.id)]);
  expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await state()).theme!.submitted).toBe(3);

  // 새 곡의 정보를 가져오는 바로 그 사이에 호스트가 듣기를 시작한다
  const kept = (await state(jin)).me!.entries[0];
  const at = (await state(host)).theme!.at;
  during = async () => {
    during = null;
    await ok("POST", `/rooms/${code}/step`, host, { step: "next", at });
  };
  const late = await swap(jin, kept.id);
  expect(late.status).toBe(409);
  expect(late.data.error).toContain("원래 낸 곡으로");
  expect((await state(jin)).theme!.phase).toBe("listen");
  expect((await swap(jin, kept.id)).data.error).toContain("원래 낸 곡으로"); // 시작한 뒤에 눌러도 같다
  const heard = await env.DB.prepare("SELECT external_id FROM entries WHERE round = 0 AND room_id = (SELECT id FROM rooms WHERE code = ?)").bind(code).all<{ external_id: string }>();
  expect(heard.results.map((r) => r.external_id)).toContain(kept.externalId);
  expect(heard.results).toHaveLength(3);

  // 듣다가 되돌아와 바꾸면 원래 곡이 받은 점수는 사라진다
  await env.DB.prepare("INSERT INTO theme_ratings (room_id, entry_id, participant_id, score, created_at) SELECT id, ?, 'x', 5, 0 FROM rooms WHERE code = ?").bind(kept.id, code).run();
  await step("back");
  expect((await swap(jin, kept.id)).status).toBe(200);
  expect((await env.DB.prepare("SELECT COUNT(*) AS c FROM theme_ratings WHERE entry_id = ?").bind(kept.id).first<{ c: number }>())!.c).toBe(0);
});

test("주제: 지난 라운드와 곡이 모인 라운드는 못 바꾸고, 앞으로 나올 것은 바꾼다", async () => {
  await fail(400, "PATCH", `/rooms/${code}`, host, { prompts: [] });
  await fail(403, "PATCH", `/rooms/${code}`, jin, { prompts: ["몰래"] });
  await ok("POST", `/rooms/${code}/start`, host, {});
  await ok("PATCH", `/rooms/${code}`, host, { prompts: ["바꾼 주제", "둘째 주제"] });
  await submit(jin);
  await fail(409, "PATCH", `/rooms/${code}`, host, { prompts: ["또 바꿈", "둘째 주제"] });
  const s = (await ok("PATCH", `/rooms/${code}`, host, { prompts: ["바꾼 주제", "새 둘째", "셋째"] })) as RoomState;
  expect([s.theme!.rounds, s.theme!.prompt, s.theme!.prompts]).toEqual([3, "바꾼 주제", ["바꾼 주제", "새 둘째", "셋째"]]);
  expect((await state(jin)).theme!.prompts).toBeNull();
});

test("주제: 비워 둔 칸은 그 차례에 정해지고, 적은 것과 나중에 적은 것은 그대로 나온다", async () => {
  const r = (await ok("POST", "/rooms", host, { title: "빈칸", mode: "theme" })).code;
  const get = async () => ((await ok("GET", `/rooms/${r}/state`, host)) as RoomState).theme!;
  const go = async (s: string) => ok("POST", `/rooms/${r}/step`, host, { step: s, at: (await get()).at });
  expect((await get()).prompts).toEqual(["", "", ""]);
  await ok("POST", `/rooms/${r}/join`, jin, {});
  await ok("PATCH", `/rooms/${r}`, host, { prompts: ["", "내가 적은 주제", "", ""] });
  await ok("POST", `/rooms/${r}/start`, host, {});
  const first = (await get()).prompt!;
  expect(PROMPTS).toContain(first);
  expect((await get()).prompts).toEqual([first, "내가 적은 주제", "", ""]);
  // 지금 보이는 주제는 비워도 그대로 남는다
  expect(((await ok("PATCH", `/rooms/${r}`, host, { prompts: ["", "내가 적은 주제", "", ""] })) as RoomState).theme!.prompt).toBe(first);
  const round = async () => {
    for (const h of [host, jin]) await ok("POST", `/rooms/${r}/entries`, h, { url: link() });
    for (let i = 0; i < 4; i++) await go("next");
  };
  await round();
  expect((await get()).prompt).toBe("내가 적은 주제");
  await ok("PATCH", `/rooms/${r}`, host, { prompts: [first, "내가 적은 주제", "", "늦게 적은 주제"] });
  await round();
  const third = (await get()).prompt!;
  expect(PROMPTS).toContain(third);
  expect(third).not.toBe(first);
  // 뒤로 갔다 와도 같은 주제
  await go("back");
  await go("next");
  expect((await get()).prompts).toEqual([first, "내가 적은 주제", third, "늦게 적은 주제"]);
});

test("혼자서는 시작할 수 없다", async () => {
  const solo = (await ok("POST", "/rooms", su, { title: "혼자", mode: "theme" })).code;
  await fail(400, "POST", `/rooms/${solo}/start`, su, {});
});

test("토너먼트 방은 그대로이고, 두 모드의 버튼이 섞이지 않는다", async () => {
  const t = (await ok("POST", "/rooms", host, { title: "토너먼트" })).code;
  const s = (await ok("GET", `/rooms/${t}/state`, host)) as RoomState;
  expect([s.room.mode, s.room.perPerson, s.room.clipSeconds, s.theme]).toEqual(["tournament", 2, 30, null]);
  await ok("POST", `/rooms/${t}/join`, jin, {});
  for (const h of [host, jin]) for (let i = 0; i < 2; i++) await ok("POST", `/rooms/${t}/entries`, h, { url: link() });
  await fail(409, "POST", `/rooms/${t}/step`, host, { step: "next", at: "0:pick:0" });
  await fail(409, "PATCH", `/rooms/${t}`, host, { prompts: ["주제"] });
  await fail(409, "POST", `/rooms/${t}/entries`, host, { url: link(), replace: "아무거나" });
  await ok("POST", `/rooms/${t}/reveal`, host, {});
  let st = (await ok("POST", `/rooms/${t}/start`, host, {})) as RoomState;
  while (st.room.status === "playing") st = await ok("POST", `/rooms/${t}/matches/${st.bracket!.currentMatchId}`, host, { side: "a" });
  expect(st.bracket!.champion).toBeTruthy();
  await ok("POST", `/rooms/${code}/start`, host, {});
  for (const a of ["reveal", "reopen", "undo", "matches/1"]) await fail(409, "POST", `/rooms/${code}/${a}`, host, { side: "a" });
});

test("방을 지우면 점수까지 지워진다", async () => {
  await ok("POST", `/rooms/${code}/start`, host, {});
  await submit(jin);
  await submit(min);
  await step("next");
  await rate(host, 5);
  const id = (await env.DB.prepare("SELECT id FROM rooms WHERE code = ?").bind(code).first<{ id: string }>())!.id;
  const count = async () => (await env.DB.prepare("SELECT COUNT(*) AS c FROM theme_ratings WHERE room_id = ?").bind(id).first<{ c: number }>())!.c;
  expect(await count()).toBe(1);
  await ok("DELETE", `/rooms/${code}`, host, { confirmTitle: "겨울 선곡" });
  expect(await count()).toBe(0);
});
