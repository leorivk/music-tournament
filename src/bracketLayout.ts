import type { MatchView } from "../shared/types";

// 대진표 자리 잡기. 높이의 단위는 한 칸(곡 하나)이고, 한 판은 이름 띠 하나와 두 칸이다.
// 선은 띠가 아니라 두 곡의 가운데에서 나가 다음 판의 곡 칸으로 들어간다.
// 다음 판은 그 판으로 올라오는 두 판의 가운데에 오고, 첫 라운드에 한 판만 올라오면 그 판이 들어갈 칸과 나란히 선다.

/** 위아래로 나란한 판 사이 (칸 단위) */
export const GAP = 0.36;
/** 판 위에 붙는 이름 띠의 높이 */
export const HEAD = 0.66;

/** 위아래로 붙어 있는 두 판의 가운데끼리 거리 */
const STEP = HEAD + 2 + GAP;

export interface Placed {
  m: MatchView;
  /** 이름 띠까지 넣은 판 위쪽의 높이 */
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

/** 그 라운드의 몇 번째 대결인지. 진행 화면의 제목과 같은 순서다. 결승처럼 하나뿐이면 없다 */
export function matchNo(all: MatchView[], m: MatchView): string {
  const round = all.filter((x) => x.round === m.round && !x.isBye).sort((x, y) => x.idx - y.idx);
  return round.length > 1 ? `${round.findIndex((x) => x.id === m.id) + 1}/${round.length}` : "";
}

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
      const off = f.length === 2 ? [-STEP / 2, STEP / 2] : f.map((x) => (x.idx % 2 ? 0.5 : -0.5));
      let c = end1 + HEAD + 1;
      if (f.length) c = Math.max(c, end0 + HEAD + 1 - off[0]);
      f.forEach((x, i) => mid.set(x.id, c + off[i]));
      mid.set(m.id, c);
      end1 = c + 1 + GAP;
      if (f.length) end0 = c + off[off.length - 1] + 1 + GAP;
    }
  } else real.filter((m) => m.round === 0).forEach((m, i) => mid.set(m.id, i * STEP + HEAD + 1));
  for (const m of real.filter((x) => x.round > (byes ? 1 : 0))) {
    const f = feeders(all, m).map((x) => mid.get(x.id)!);
    mid.set(m.id, (f[0] + f[f.length - 1]) / 2);
  }
  const lines: Line[] = [];
  for (const m of real)
    for (const x of feeders(all, m)) lines.push({ round: x.round, from: mid.get(x.id)!, to: mid.get(m.id)! + (x.idx % 2 ? 0.5 : -0.5), decided: !!x.winner });
  return { placed: real.map((m) => ({ m, top: mid.get(m.id)! - 1 - HEAD })), lines, height: Math.max(...real.map((m) => mid.get(m.id)! + 1)) };
}
