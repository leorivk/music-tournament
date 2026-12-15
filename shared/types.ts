// 화면과 워커가 같이 쓰는 API 응답 타입

export type Platform = "youtube" | "spotify";
export type RoomStatus = "collecting" | "playing" | "finished";

export interface RoomInfo {
  code: string;
  title: string;
  perPerson: number;
  maxSize: number;
  clipSeconds: number;
  status: RoomStatus;
  participantCount: number;
  entryCount: number;
}

export interface Song {
  id: string;
  platform: Platform;
  externalId: string;
  title: string;
  artist: string | null;
  thumbnail: string | null;
  startSeconds: number;
  durationSeconds: number | null;
  /** 결과 화면에서만 채워진다 */
  submitter?: string;
}

export interface LinkPreview {
  platform: Platform;
  externalId: string;
  title: string;
  artist: string | null;
  thumbnail: string | null;
  startSeconds: number;
  durationSeconds: number | null;
  /** 15분 넘는 영상처럼 한 번 더 확인이 필요한 경우 */
  needsConfirm: string | null;
  /** 비슷한 제목 경고 등, 막지는 않는 안내 */
  warnings: string[];
}

export interface HostView {
  room: RoomInfo;
  participants: { nickname: string; count: number }[];
  canReopen: boolean;
}

export interface MatchView {
  id: number;
  round: number;
  idx: number;
  a: string | null;
  b: string | null;
  winner: string | null;
  isBye: boolean;
}

export interface BracketView {
  room: RoomInfo;
  bracketSize: number;
  roundLabels: string[];
  songs: Record<string, Song>;
  matches: MatchView[];
  /** 지금 진행할 대결 (없으면 끝) */
  currentMatchId: number | null;
  /** 라운드별 진행 상황: 정해진 판 수 / 전체 판 수 (부전승 제외) */
  progress: { label: string; done: number; total: number }[];
  champion: string | null;
}

export interface ResultView extends BracketView {
  submitters: { nickname: string; songs: { id: string; reached: string }[] }[];
}
