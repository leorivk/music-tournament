// 대진 생성 (기획서 6장 방법 1 + 8장 대진 생성 로직)
// - 곡 수가 2의 거듭제곱이 아니면 부전승으로 맞춘다.
// - 부전승은 제출자가 겹치지 않게 고른다.
// - 첫 판에서 같은 제출자끼리 붙지 않게 자리를 바꾼다.
// - 곡이 최대 강수보다 많으면 무작위로 추리되, 사람마다 최소 1곡은 남긴다(방법 2).

export interface BracketEntry {
  id: string;
  owner: string;
}

export interface FirstRoundSlot {
  a: string;
  b: string | null; // null이면 부전승
}

export interface GeneratedBracket {
  size: number; // 2의 거듭제곱 (예: 16)
  firstRound: FirstRoundSlot[]; // 길이 size/2
  dropped: string[]; // 강수를 넘어 빠진 곡
}

/** 시드로 재현 가능한 난수 (mulberry32) */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: T[], rand: () => number): T[] {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

/** 강수 제한을 넘는 곡을 무작위로 뺀다. 사람마다 최소 1곡은 남긴다(사람 수가 강수보다 많으면 불가능하니 그냥 무작위). */
export function reduceEntries(entries: BracketEntry[], limit: number, rand: () => number): { kept: BracketEntry[]; dropped: BracketEntry[] } {
  if (entries.length <= limit) return { kept: entries.slice(), dropped: [] };
  const shuffled = shuffle(entries, rand);
  const kept: BracketEntry[] = [];
  const keptIds = new Set<string>();
  const owners = new Set<string>();
  // 1) 사람마다 한 곡씩 먼저 남긴다
  for (const e of shuffled) {
    if (kept.length >= limit) break;
    if (!owners.has(e.owner)) {
      owners.add(e.owner);
      kept.push(e);
      keptIds.add(e.id);
    }
  }
  // 2) 남은 자리를 무작위로 채운다
  for (const e of shuffled) {
    if (kept.length >= limit) break;
    if (!keptIds.has(e.id)) {
      kept.push(e);
      keptIds.add(e.id);
    }
  }
  return { kept, dropped: shuffled.filter((e) => !keptIds.has(e.id)) };
}

/** 첫 판 짝을 같은 제출자끼리 안 붙게 고친다 (가능한 만큼) */
export function fixSameOwnerPairs(pairs: [BracketEntry, BracketEntry][]): void {
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (let i = 0; i < pairs.length; i++) {
      const [x, y] = pairs[i];
      if (x.owner !== y.owner) continue;
      for (let j = 0; j < pairs.length; j++) {
        if (j === i) continue;
        const [p, q] = pairs[j];
        // y와 p를 바꿔 본다
        if (x.owner !== p.owner && y.owner !== q.owner) {
          pairs[i] = [x, p];
          pairs[j] = [y, q];
          changed = true;
          break;
        }
        // y와 q를 바꿔 본다
        if (x.owner !== q.owner && p.owner !== y.owner) {
          pairs[i] = [x, q];
          pairs[j] = [p, y];
          changed = true;
          break;
        }
      }
    }
    if (!changed) break;
  }
}

export function generateBracket(entries: BracketEntry[], maxSize: number, seed: number): GeneratedBracket {
  if (entries.length < 2) throw new Error("곡이 2곡 이상 있어야 대진을 만들 수 있어요.");
  const rand = rng(seed);
  const { kept, dropped } = reduceEntries(entries, maxSize, rand);
  const n = kept.length;
  const size = nextPow2(n);
  const byeCount = size - n;

  const shuffled = shuffle(kept, rand);

  // 부전승: 제출자가 겹치지 않게 먼저 고르고, 모자라면 아무 곡이나
  const byes: BracketEntry[] = [];
  const byeOwners = new Set<string>();
  for (const e of shuffled) {
    if (byes.length >= byeCount) break;
    if (!byeOwners.has(e.owner)) {
      byes.push(e);
      byeOwners.add(e.owner);
    }
  }
  for (const e of shuffled) {
    if (byes.length >= byeCount) break;
    if (!byes.includes(e)) byes.push(e);
  }
  const playing = shuffled.filter((e) => !byes.includes(e));
  const pairs: [BracketEntry, BracketEntry][] = [];
  for (let i = 0; i < playing.length; i += 2) pairs.push([playing[i], playing[i + 1]]);
  fixSameOwnerPairs(pairs);

  // 부전승 자리를 대진표에 고르게 흩어 놓는다
  const slots = size / 2;
  const firstRound: FirstRoundSlot[] = [];
  let byeIdx = 0;
  let pairIdx = 0;
  for (let k = 0; k < slots; k++) {
    const byesSoFar = Math.floor(((k + 1) * byeCount) / slots);
    if (byeIdx < byesSoFar && byeIdx < byes.length) {
      firstRound.push({ a: byes[byeIdx++].id, b: null });
    } else {
      const [x, y] = pairs[pairIdx++];
      firstRound.push({ a: x.id, b: y.id });
    }
  }
  return { size, firstRound, dropped: dropped.map((e) => e.id) };
}

/** 라운드 이름: 결승, 준결승, 8강 ... 부전승이 있는 첫 라운드는 "8강 진출전" */
export function roundLabels(size: number, hasByes: boolean): string[] {
  const labels: string[] = [];
  for (let s = size, r = 0; s >= 2; s /= 2, r++) {
    let label = s === 2 ? "결승" : s === 4 ? "준결승" : `${s}강`;
    if (r === 0 && hasByes) label = s / 2 === 2 ? "결승 진출전" : s / 2 === 4 ? "준결승 진출전" : `${s / 2}강 진출전`;
    labels.push(label);
  }
  return labels;
}
