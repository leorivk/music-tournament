// 주제 음감회: 라운드마다 주제 하나에 각자 한 곡씩 내고, 한 곡씩 같이 듣고 1~5점을 매긴다.
// 점수 계산과 주제 목록은 화면과 워커가 같이 쓴다.
import type { Song } from "./types";

/** 화면에 보이는 이 모드의 이름. 이름을 바꿀 땐 여기만 고치면 된다 */
export const THEME_NAME = "주제 음감회";
/** '음감회 시작', '음감회 중'처럼 짧게 부를 때 */
export const THEME_SHORT = "음감회";

/** 한 라운드 안의 단계: 곡 고르기 → 한 곡씩 듣기 → 라운드 결과 */
export type ThemePhase = "pick" | "listen" | "result";

export const MAX_ROUNDS = 10;
export const PROMPT_MAX = 60;
export const SCORES = [1, 2, 3, 4, 5] as const;

/** 듣는 중인 라운드에서 이미 튼 곡. 누가 냈는지는 라운드 결과에서만 알려 준다. */
export interface ThemeSong extends Song {
  /** 내가 낸 곡이라 점수를 매길 수 없다 */
  mine: boolean;
  /** 내가 매긴 점수 */
  myScore: number | null;
  /** 점수를 매긴 사람 수와 매길 수 있는 사람 수 */
  rated: number;
  raters: number;
}

export interface ThemeRankedSong extends Song {
  submitter: string;
  /** 받은 점수 평균. 아무도 안 매겼으면 null */
  average: number | null;
  rated: number;
  rank: number | null;
  winner: boolean;
  mine: boolean;
}

export interface ThemeRoundResult {
  round: number;
  prompt: string;
  songs: ThemeRankedSong[];
}

export interface ThemeStanding {
  nickname: string;
  me: boolean;
  /** 이긴 라운드 수 */
  wins: number;
  /** 라운드마다 받은 평균 점수의 합. 이긴 수가 같을 때 가른다 */
  points: number;
  rank: number;
}

export interface ThemeView {
  rounds: number;
  /** 지금 라운드(0부터) */
  round: number;
  phase: ThemePhase;
  /** 지금 라운드의 주제. 시작 전이면 null */
  prompt: string | null;
  /** 앞으로 나올 것까지 전체 주제. 호스트에게만 */
  prompts: string[] | null;
  /** 진행 요청에 붙이는 지금 위치. 두 사람이 동시에 넘겨도 한 번만 넘어가게 한다 */
  at: string;
  /** 이번 라운드에 곡을 낸 사람 수 */
  submitted: number;
  /** 듣는 중: 지금 트는 곡이 몇 번째인지(0부터), 모두 몇 곡인지 */
  pos: number;
  total: number;
  /** 이번 라운드에서 지금까지 튼 곡 */
  songs: ThemeSong[];
  /** 끝난 라운드들 */
  results: ThemeRoundResult[];
  standings: ThemeStanding[];
}

export const stepKey = (round: number, phase: ThemePhase, pos: number) => `${round}:${phase}:${phase === "listen" ? pos : 0}`;

/** 점수 평균. 평균이 같은지는 소수 오차 없이 곱으로 비교한다 */
type Tally = { sum: number; count: number };
const compare = (x: Tally, y: Tally) => y.sum * x.count - x.sum * y.count;

/**
 * 한 라운드의 순위. 점수가 있는 곡끼리 평균이 높은 순서이고, 평균이 같으면 같은 순위다(1위가 둘이면 둘 다 이긴다).
 * 모두가 다 매기면 합계로 겨루는 것과 결과가 같고, 안 매긴 사람이 있어도 그 때문에 손해 보는 곡이 없다.
 */
export function rankRound<T extends { id: string }>(songs: T[], scores: Map<string, number[]>): (T & { average: number | null; rated: number; rank: number | null; winner: boolean })[] {
  const rows = songs.map((song) => {
    const s = scores.get(song.id) ?? [];
    return { song, sum: s.reduce((a, b) => a + b, 0), count: s.length };
  });
  const rated = rows.filter((r) => r.count > 0).sort(compare);
  const none = rows.filter((r) => r.count === 0);
  return [
    ...rated.map((r) => {
      const rank = 1 + rated.filter((x) => compare(x, r) < 0).length;
      return { ...r.song, average: r.sum / r.count, rated: r.count, rank, winner: rank === 1 };
    }),
    ...none.map((r) => ({ ...r.song, average: null, rated: 0, rank: null, winner: false })),
  ];
}

/** 전체 순위: 이긴 라운드 수, 같으면 평균 점수의 합. 그것도 같으면 공동 순위 */
export function rankPlayers<P extends { id: string }>(people: P[], results: { ownerId: string; average: number | null; winner: boolean }[]): (P & { wins: number; points: number; rank: number })[] {
  const rows = people.map((p) => {
    const mine = results.filter((r) => r.ownerId === p.id);
    return { ...p, wins: mine.filter((r) => r.winner).length, points: Math.round(mine.reduce((a, r) => a + (r.average ?? 0), 0) * 1000) / 1000 };
  });
  const better = (x: (typeof rows)[number], y: (typeof rows)[number]) => y.wins - x.wins || y.points - x.points;
  rows.sort(better);
  return rows.map((r) => ({ ...r, rank: 1 + rows.filter((x) => better(x, r) < 0).length }));
}

/** 직접 만든 주제들. 이름을 누르면 그 묶음에서 뽑는다. */
export const PROMPT_PACKS: { name: string; prompts: string[] }[] = [
  {
    name: "장면",
    prompts: [
      "첫눈 오는 밤, 혼자 걷는 길에 트는 곡",
      "막차 창가 자리에 앉았을 때",
      "새벽 두 시, 불 끄고 듣는 곡",
      "비 오는 일요일 오후의 곡",
      "여름 바다로 가는 차 안의 첫 곡",
      "영화가 끝나고 크레딧이 올라갈 때",
      "낯선 도시에서 처음 맞는 아침",
      "아무도 없는 방에서 춤추게 되는 곡",
      "퇴근길 발걸음이 빨라지는 곡",
      "창문을 활짝 열고 싶어지는 곡",
    ],
  },
  {
    name: "추억",
    prompts: [
      "열일곱 살의 나를 한 번에 불러오는 곡",
      "한 달 내내 이 곡만 들었던 적이 있다",
      "부모님 차에서 배운 곡",
      "이제는 듣기 조금 어려운 곡",
      "처음으로 돈 주고 산 음악",
      "그 사람이 알려 준 곡",
      "가사를 통째로 외웠던 곡",
      "공연장에서 울컥했던 곡",
      "올해의 나를 대신 말해 주는 곡",
      "헤어질 때 틀고 싶은 곡",
    ],
  },
  {
    name: "취향",
    prompts: [
      "나만 알고 싶지만 오늘은 알려 준다",
      "도입 10초에서 이미 끝난 곡",
      "베이스가 주인공인 곡",
      "목소리 하나로 다 하는 곡",
      "못 알아듣는 언어인데 좋은 곡",
      "과소평가됐다고 믿는 곡",
      "내가 태어나기 전에 나온 명곡",
      "앨범 맨 끝에 숨어 있는 명곡",
      "좋은 이어폰으로 들어야 하는 곡",
      "원곡보다 좋아하는 다시 부른 곡",
    ],
  },
  {
    name: "고백",
    prompts: [
      "좋아한다고 말하기 조금 부끄러운 곡",
      "노래방에서 내 차례가 오면 무조건",
      "언젠가 내 결혼식에 꼭 틀고 싶은 곡",
      "좋아하는 사람에게 몰래 보내고 싶은 곡",
      "화났을 때 볼륨을 끝까지 올리는 곡",
      "이 모임 사람들을 닮은 곡",
      "나를 소개하는 단 한 곡",
      "들으면 꼭 따라 부르게 되는 곡",
      "이 곡이 싫다면 우리는 조금 멀어진다",
      "아침 알람으로 썼다가 후회한 곡",
    ],
  },
];

/** 아직 안 쓴 주제를 무작위로 뽑는다. 다 썼으면 null */
export function drawPrompt(used: string[], pack?: string, random: () => number = Math.random): string | null {
  const pool = PROMPT_PACKS.filter((p) => !pack || p.name === pack)
    .flatMap((p) => p.prompts)
    .filter((p) => !used.includes(p));
  return pool.length ? pool[Math.floor(random() * pool.length)] : null;
}

export function drawPrompts(count: number, random?: () => number): string[] {
  const out: string[] = [];
  while (out.length < count) {
    const p = drawPrompt(out, undefined, random);
    if (!p) break;
    out.push(p);
  }
  return out;
}

/** 다듬은 주제 목록: 빈 줄은 빼고, 길이와 개수를 맞춘다 */
export function cleanPrompts(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((p) => Array.from(String(p ?? "").trim().replace(/\s+/g, " ")).slice(0, PROMPT_MAX).join("").trim())
    .filter(Boolean)
    .slice(0, MAX_ROUNDS);
}
