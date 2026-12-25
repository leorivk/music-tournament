import { describe, expect, test } from "vitest";
import type { MatchView } from "../shared/types";
import { generateBracket } from "../worker/bracket";
import { feeders, layout } from "./bracketLayout";

function make(n: number): MatchView[] {
  const g = generateBracket(Array.from({ length: n }, (_, i) => ({ id: `s${i}`, owner: `p${i % 5}` })), 32, n);
  const out: MatchView[] = g.firstRound.map((s, idx) => ({ id: idx, round: 0, idx, a: s.a, b: s.b, winner: s.b ? null : s.a, isBye: !s.b }));
  for (let r = 1, c = g.size / 4; c >= 1; r++, c /= 2) for (let idx = 0; idx < c; idx++) out.push({ id: r * 100 + idx, round: r, idx, a: null, b: null, winner: null, isBye: false });
  return out;
}

describe("대진표 자리", () => {
  test.each([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 16, 17, 21, 25, 31, 32])("%i곡: 겹치지 않고, 다음 판이 가운데에 온다", (n) => {
    const all = make(n);
    const { placed, lines, height } = layout(all);
    expect(placed).toHaveLength(n - 1);
    expect(lines).toHaveLength(n - 2);
    const top = new Map(placed.map((p) => [p.m.id, p.top]));
    for (const r of new Set(placed.map((p) => p.m.round))) {
      const tops = placed.filter((p) => p.m.round === r).map((p) => p.top);
      for (let i = 1; i < tops.length; i++) expect(tops[i] - tops[i - 1]).toBeGreaterThanOrEqual(2.4);
    }
    for (const { m, top: t } of placed) {
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t + 2).toBeLessThanOrEqual(height + 1e-9);
      const f = feeders(all, m);
      if (f.length === 2) expect((top.get(f[0].id)! + top.get(f[1].id)!) / 2).toBeCloseTo(t);
      if (f.length === 1) expect(top.get(f[0].id)!).toBeCloseTo(t + (f[0].idx % 2 ? 0.5 : -0.5));
    }
  });
});
