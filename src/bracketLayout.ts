import type { MatchView } from "../shared/types";

// 대진표 자리 잡기. 높이의 단위는 한 칸(곡 하나)이고, 한 판은 두 칸이다.
// 다음 판은 그 판으로 올라오는 두 판의 가운데에 오고, 첫 라운드에 한 판만 올라오면 그 판이 들어갈 칸과 나란히 선다.

/** 위아래로 나란한 판 사이 (칸 단위) */
export const GAP = 0.45;

export interface Placed {
  m: MatchView;
  /** 판 위쪽의 높이 */
  top: number;
}
export interface Line {
  /** 어느 라운드 옆의 선인지 */
  round: number;
  from: number;
  to: number;
  /** 승자가 정해져 곡이 지나간 선 */
  decided: boolean;
}

export const feeders = (all: MatchView[], m: MatchView) => all.filter((x) => !x.isBye && x.round === m.round - 1 && Math.floor(x.idx / 2) === m.idx).sort((x, y) => x.idx - y.idx);

export function layout(all: MatchView[]): { placed: Placed[]; lines: Line[]; height: number } {
  const real = all.filter((m) => !m.isBye).sort((x, y) => x.round - y.round || x.idx - y.idx);
  const byes = all.some((m) => m.isBye);
  const mid = new Map<number, number>();
  const last = Math.max(...real.map((m) => m.round));
  if (byes && last > 0) {
    // 라운드마다 어디까지 찼는지. 첫 라운드는 듬성듬성해서 두 라운드를 같이 채워 나간다
    let [end0, end1] = [0, 0];
    for (const m of real.filter((x) => x.round === 1)) {
      const f = feeders(all, m);
      const off = f.length === 2 ? [-1 - GAP / 2, 1 + GAP / 2] : f.map((x) => (x.idx % 2 ? 0.5 : -0.5));
      let c = end1 + 1;
      if (f.length) c = Math.max(c, end0 + 1 - off[0]);
      f.forEach((x, i) => mid.set(x.id, c + off[i]));
      mid.set(m.id, c);
      end1 = c + 1 + GAP;
      if (f.length) end0 = c + off[off.length - 1] + 1 + GAP;
    }
  } else real.filter((m) => m.round === 0).forEach((m, i) => mid.set(m.id, i * (2 + GAP) + 1));
  for (const m of real.filter((x) => x.round > (byes ? 1 : 0))) {
    const f = feeders(all, m).map((x) => mid.get(x.id)!);
    mid.set(m.id, (f[0] + f[f.length - 1]) / 2);
  }
  const lines: Line[] = [];
  for (const m of real)
    for (const x of feeders(all, m)) lines.push({ round: x.round, from: mid.get(x.id)!, to: mid.get(m.id)! + (x.idx % 2 ? 0.5 : -0.5), decided: !!x.winner });
  return { placed: real.map((m) => ({ m, top: mid.get(m.id)! - 1 })), lines, height: Math.max(...real.map((m) => mid.get(m.id)! + 1)) };
}
