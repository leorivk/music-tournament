// 방 주소를 QR 코드로 그린다. 큰 화면에 띄워 두면 폰 카메라로 찍어 바로 들어온다.
// 짧은 주소만 다루므로 바이트 방식, 오류 복원 M, 버전 1~6(글자 106개까지)만 만든다.

/** 버전마다: 블록 하나의 데이터 수, 블록 하나의 오류 복원 수, 블록 수, 정렬 무늬 자리 */
const VERSIONS = [
  { data: 16, ecc: 10, blocks: 1, align: 0 },
  { data: 28, ecc: 16, blocks: 1, align: 18 },
  { data: 44, ecc: 26, blocks: 1, align: 22 },
  { data: 32, ecc: 18, blocks: 2, align: 26 },
  { data: 43, ecc: 24, blocks: 2, align: 30 },
  { data: 27, ecc: 16, blocks: 4, align: 34 },
];

const mul = (x: number, y: number) => {
  let z = 0;
  for (let i = 7; i >= 0; i--) z = ((z << 1) ^ ((z >>> 7) * 0x11d) ^ (((y >>> i) & 1) * x)) & 0xff;
  return z;
};

/** 리드 솔로몬 오류 복원 값 */
function remainder(data: number[], degree: number): number[] {
  const divisor = Array<number>(degree).fill(0);
  divisor[degree - 1] = 1;
  for (let i = 0, root = 1; i < degree; i++, root = mul(root, 2))
    for (let j = 0; j < degree; j++) divisor[j] = mul(divisor[j], root) ^ (divisor[j + 1] ?? 0);
  const rem = Array<number>(degree).fill(0);
  for (const b of data) {
    const factor = b ^ rem.shift()!;
    rem.push(0);
    divisor.forEach((d, i) => (rem[i] ^= mul(d, factor)));
  }
  return rem;
}

const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** 같은 색이 길게 이어지거나 뭉친 정도. 작을수록 잘 읽힌다 */
function penalty(m: boolean[][]): number {
  const n = m.length;
  let score = 0;
  for (let a = 0; a < n; a++)
    for (const at of [(b: number) => m[a][b], (b: number) => m[b][a]])
      for (let b = 1, run = 1; b <= n; b++) {
        if (b < n && at(b) === at(b - 1)) run++;
        else {
          if (run >= 5) score += run - 2;
          run = 1;
        }
      }
  for (let r = 1; r < n; r++) for (let c = 1; c < n; c++) if (m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) score += 3;
  return score;
}

/** 칸이 검으면 true인 표. 글이 너무 길면 null */
export function qrMatrix(text: string): boolean[][] | null {
  const bytes = [...new TextEncoder().encode(text)];
  const at = VERSIONS.findIndex((v) => bytes.length + 2 <= v.data * v.blocks);
  if (at < 0) return null;
  const v = VERSIONS[at];
  const size = 21 + at * 4;

  // 방식 0100, 길이 8비트, 글, 끝 0000, 빈자리는 236과 17로 채운다
  const bits = [0, 1, 0, 0, ...[bytes.length, ...bytes].flatMap((b) => Array.from({ length: 8 }, (_, i) => (b >> (7 - i)) & 1)), 0, 0, 0, 0];
  const words: number[] = [];
  for (let i = 0; i < bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 236; words.length < v.data * v.blocks; pad ^= 236 ^ 17) words.push(pad);
  const blocks = Array.from({ length: v.blocks }, (_, i) => words.slice(i * v.data, (i + 1) * v.data));
  const eccs = blocks.map((b) => remainder(b, v.ecc));
  const stream = [blocks, eccs].flatMap((g) => g[0].flatMap((_, i) => g.map((b) => b[i])));

  const m = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const fixed = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const set = (r: number, c: number, on: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    m[r][c] = on;
    fixed[r][c] = true;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [r, c] of [[3, 3], [3, size - 4], [size - 4, 3]])
    for (let dr = -4; dr <= 4; dr++)
      for (let dc = -4; dc <= 4; dc++) {
        const d = Math.max(Math.abs(dr), Math.abs(dc));
        set(r + dr, c + dc, d !== 2 && d !== 4);
      }
  if (v.align) for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(v.align + dr, v.align + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);

  const format = (mask: number) => {
    // 오류 복원 M은 00
    let rem = mask;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const f = ((mask << 10) | rem) ^ 0x5412;
    const bit = (i: number) => ((f >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(i, 8, bit(i));
    set(7, 8, bit(6));
    set(8, 8, bit(7));
    set(8, 7, bit(8));
    for (let i = 9; i < 15; i++) set(8, 14 - i, bit(i));
    for (let i = 0; i < 8; i++) set(8, size - 1 - i, bit(i));
    for (let i = 8; i < 15; i++) set(size - 15 + i, 8, bit(i));
    set(size - 8, 8, true);
  };
  format(0);

  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let k = 0; k < size; k++)
      for (const c of [right, right - 1]) {
        const r = ((right + 1) & 2) === 0 ? size - 1 - k : k;
        if (fixed[r][c]) continue;
        m[r][c] = (((stream[i >> 3] ?? 0) >> (7 - (i & 7))) & 1) === 1;
        i++;
      }
  }

  const flip = (mask: number) => {
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (!fixed[r][c] && MASKS[mask](r, c)) m[r][c] = !m[r][c];
  };
  const scores = MASKS.map((_, k) => {
    flip(k);
    format(k);
    const s = penalty(m);
    flip(k);
    return s;
  });
  const best = scores.indexOf(Math.min(...scores));
  flip(best);
  format(best);
  return m;
}
