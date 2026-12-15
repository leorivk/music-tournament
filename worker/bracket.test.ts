import { describe, expect, it } from "vitest";
import { generateBracket, nextPow2, roundLabels, reduceEntries, rng } from "./bracket";

function makeEntries(owners: number[]): { id: string; owner: string }[] {
  // owners[i] = 그 사람이 낸 곡 수
  const out: { id: string; owner: string }[] = [];
  owners.forEach((count, p) => {
    for (let k = 0; k < count; k++) out.push({ id: `p${p}s${k}`, owner: `p${p}` });
  });
  return out;
}

describe("generateBracket", () => {
  it("13곡이면 16강 기준 3곡 부전승, 5판", () => {
    const entries = makeEntries([2, 2, 2, 2, 2, 2, 1]);
    const b = generateBracket(entries, 16, 42);
    expect(b.size).toBe(16);
    expect(b.firstRound).toHaveLength(8);
    expect(b.firstRound.filter((s) => s.b === null)).toHaveLength(3);
    const all = b.firstRound.flatMap((s) => [s.a, s.b]).filter(Boolean);
    expect(new Set(all).size).toBe(13);
  });

  it("같은 제출자 곡끼리 첫 판에서 안 붙는다", () => {
    for (let seed = 1; seed < 200; seed++) {
      const entries = makeEntries([2, 2, 2, 2, 2, 2, 2, 2]);
      const owner = new Map(entries.map((e) => [e.id, e.owner]));
      const b = generateBracket(entries, 16, seed);
      for (const s of b.firstRound) {
        if (s.b) expect(owner.get(s.a)).not.toBe(owner.get(s.b));
      }
    }
  });

  it("부전승은 제출자가 겹치지 않는다", () => {
    for (let seed = 1; seed < 100; seed++) {
      const entries = makeEntries([2, 2, 2, 2, 2, 1]); // 11곡 → 5곡 부전승
      const owner = new Map(entries.map((e) => [e.id, e.owner]));
      const b = generateBracket(entries, 16, seed);
      const byeOwners = b.firstRound.filter((s) => s.b === null).map((s) => owner.get(s.a));
      expect(new Set(byeOwners).size).toBe(byeOwners.length);
    }
  });

  it("최대 강수를 넘으면 줄이고, 사람마다 최소 1곡은 남긴다", () => {
    const entries = makeEntries(Array(20).fill(2)); // 40곡
    const b = generateBracket(entries, 32, 7);
    expect(b.size).toBe(32);
    expect(b.dropped).toHaveLength(8);
    const kept = b.firstRound.flatMap((s) => [s.a, s.b]).filter(Boolean) as string[];
    const owners = new Set(kept.map((id) => id.split("s")[0]));
    expect(owners.size).toBe(20);
  });

  it("같은 시드면 같은 대진", () => {
    const entries = makeEntries([2, 2, 2, 2, 1]);
    expect(generateBracket(entries, 16, 5)).toEqual(generateBracket(entries, 16, 5));
  });

  it("2곡이면 결승 한 판", () => {
    const b = generateBracket(makeEntries([1, 1]), 16, 1);
    expect(b.size).toBe(2);
    expect(b.firstRound).toEqual([{ a: expect.any(String), b: expect.any(String) }]);
  });

  it("3곡이면 부전승 1, 결승 진출전 1판", () => {
    const b = generateBracket(makeEntries([1, 1, 1]), 16, 1);
    expect(b.size).toBe(4);
    expect(b.firstRound.filter((s) => s.b === null)).toHaveLength(1);
  });
});

describe("helpers", () => {
  it("nextPow2", () => {
    expect([1, 2, 3, 5, 16, 17].map(nextPow2)).toEqual([1, 2, 4, 8, 16, 32]);
  });
  it("roundLabels", () => {
    expect(roundLabels(16, false)).toEqual(["16강", "8강", "준결승", "결승"]);
    expect(roundLabels(16, true)).toEqual(["8강 진출전", "8강", "준결승", "결승"]);
  });
  it("reduceEntries는 한도 이하이면 그대로", () => {
    const e = makeEntries([2, 2]);
    expect(reduceEntries(e, 16, rng(1)).kept).toHaveLength(4);
  });
});
