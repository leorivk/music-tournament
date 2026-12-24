import { expect, test } from "vitest";
import { cleanPrompts, drawPrompt, fillPrompt, MAX_ROUNDS, PROMPT_MAX, PROMPTS, rankPlayers, rankRound } from "./theme";

const songs = (...ids: string[]) => ids.map((id) => ({ id }));
const scores = (o: Record<string, number[]>) => new Map(Object.entries(o));

test("평균이 높은 곡이 이긴다", () => {
  const r = rankRound(songs("a", "b", "c"), scores({ a: [3, 3], b: [5, 4], c: [1, 5] }));
  expect(r.map((x) => [x.id, x.rank, x.winner])).toEqual([["b", 1, true], ["a", 2, false], ["c", 2, false]]);
});

test("모두 다 매기면 합계 순서와 같다", () => {
  const all = { a: [5, 2, 4], b: [4, 4, 4], c: [1, 2, 3] };
  const sums = Object.entries(all).sort((x, y) => y[1].reduce((p, q) => p + q) - x[1].reduce((p, q) => p + q)).map(([id]) => id);
  expect(rankRound(songs("a", "b", "c"), scores(all)).map((x) => x.id)).toEqual(sums);
});

test("안 매긴 사람이 있어도 그 곡이 손해 보지 않는다", () => {
  // b는 두 명만 매겨 합계는 낮지만 평균이 높다
  const r = rankRound(songs("a", "b"), scores({ a: [3, 3, 4], b: [5, 4] }));
  expect(r[0].id).toBe("b");
});

test("평균이 같으면 사람 수가 달라도 공동 1위로 둘 다 이긴다", () => {
  const r = rankRound(songs("a", "b", "c"), scores({ a: [4, 3, 3], b: [3, 3, 4, 4, 3, 3], c: [3] }));
  expect(r.filter((x) => x.winner).map((x) => x.id)).toEqual(["a", "b"]);
  expect(r[2].rank).toBe(3);
});

test("아무도 안 매긴 곡은 순위도 승리도 없다", () => {
  const r = rankRound(songs("a", "b"), scores({ b: [1] }));
  expect(r.map((x) => [x.id, x.rank, x.winner, x.average])).toEqual([["b", 1, true, 1], ["a", null, false, null]]);
  expect(rankRound(songs("a", "b"), scores({})).some((x) => x.winner)).toBe(false);
});

test("전체 순위: 이긴 라운드, 그다음 평균 합, 그래도 같으면 공동", () => {
  const people = ["지", "민", "수", "늦게 온 사람"].map((id) => ({ id }));
  const r = rankPlayers(people, [
    { ownerId: "지", average: 4, winner: true },
    { ownerId: "민", average: 3, winner: false },
    { ownerId: "민", average: 4.5, winner: true },
    { ownerId: "수", average: 4.5, winner: true },
    { ownerId: "수", average: 3, winner: false },
  ]);
  expect(r.map((x) => [x.id, x.wins, x.points, x.rank])).toEqual([["민", 1, 7.5, 1], ["수", 1, 7.5, 1], ["지", 1, 4, 3], ["늦게 온 사람", 0, 0, 4]]);
});

test("주제: 겹치지 않게 뽑고, 다 쓰면 null", () => {
  expect(new Set(PROMPTS).size).toBe(PROMPTS.length);
  expect(PROMPTS.every((p) => Array.from(p).length <= PROMPT_MAX)).toBe(true);
  expect(drawPrompt(PROMPTS)).toBeNull();
  let list = Array<string>(MAX_ROUNDS).fill("");
  for (let i = 0; i < MAX_ROUNDS; i++) list = fillPrompt(list, i)!;
  expect(new Set(list).size).toBe(MAX_ROUNDS);
  expect(fillPrompt(["내 주제", ""], 0)).toBeNull(); // 적은 주제는 건드리지 않는다
  expect(fillPrompt(["내 주제"], 1)).toBeNull();
});

test("주제 다듬기", () => {
  expect(cleanPrompts(["  첫   곡 ", "", null, "👨‍👩‍👧".repeat(1)])).toEqual(["첫 곡", "", "", "👨‍👩‍👧"]); // 빈칸도 한 라운드다
  expect(Array.from(cleanPrompts(["가".repeat(200)])[0]).length).toBe(PROMPT_MAX);
  expect(cleanPrompts(Array(30).fill("곡")).length).toBe(MAX_ROUNDS);
  expect(cleanPrompts("아님")).toEqual([]);
});
