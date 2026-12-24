// 화면과 워커가 같이 쓰는 API 응답 타입
import type { ThemeView } from "./theme";

export type Platform = "youtube" | "spotify";
/** 곡 모으기 → 곡 공개 → 토너먼트 → 결과 */
export type RoomStatus = "collecting" | "revealed" | "playing" | "finished";

/** 토너먼트: 두 곡씩 붙여 한 곡을 뽑는다. 주제 음감회: 주제마다 한 곡씩 듣고 점수를 매긴다. */
export type RoomMode = "tournament" | "theme";

export interface RoomInfo {
  code: string;
  title: string;
  mode: RoomMode;
  perPerson: number;
  maxSize: number;
  clipSeconds: number;
  showSubmitters: boolean;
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
  /** 호스트가 '누가 냈는지 공개'를 켰을 때만 채워진다 */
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

export interface MatchView {
  id: number;
  round: number;
  idx: number;
  a: string | null;
  b: string | null;
  winner: string | null;
  isBye: boolean;
}

export interface BracketData {
  bracketSize: number;
  roundLabels: string[];
  matches: MatchView[];
  /** 지금 진행할 대결 (없으면 끝) */
  currentMatchId: number | null;
  /** 라운드별 진행 상황: 정해진 판 수 / 전체 판 수 (부전승 제외) */
  progress: { label: string; done: number; total: number }[];
  champion: string | null;
  /** 가장 최근에 정해진 대결의 승자 곡 id (되돌리면 그 전 것) */
  lastWinner: string | null;
  /** 끝난 뒤: 곡마다 어디까지 갔는지 (우승, 준우승, 8강 …) */
  reached: Record<string, string> | null;
}

export interface Participant {
  /** 호스트에게만 */
  id: string | null;
  nickname: string;
  /** 방을 만든 사람에게만 */
  realName: string | null;
  count: number;
  role: "creator" | "host" | null;
}

/** 방의 호스트 한 명. 방에 참가하지 않은 회원일 수도 있다. */
export interface RoomHost {
  /** 호스트에게만 */
  id: string | null;
  nickname: string;
  creator: boolean;
  joined: boolean;
}

/** 호스트로 추가할 수 있는 회원 (호스트만 불러온다) */
export interface Member {
  id: string;
  nickname: string;
  /** 이 방에 참가한 회원의 것만, 방을 만든 사람에게만 */
  realName: string | null;
  joined: boolean;
  isHost: boolean;
  /** 닉네임이 같은 회원이 있을 때만: 구별할 가입일과 참가한 방 수 */
  same: { since: number; rooms: number } | null;
}

/** 방 화면 하나가 쓰는 전체 상태. 누구나 같은 주소로 불러오고, 토큰에 따라 me / isHost가 채워진다. */
export interface RoomState {
  room: RoomInfo;
  /** 진행할 수 있는지: 만든 사람, 진행자 링크를 연 기기, 호스트로 추가된 회원 */
  isHost: boolean;
  /** 만든 사람이거나 진행자 링크를 연 기기인지 */
  isOwner: boolean;
  /** 방을 지울 수 있는지: 방을 만든 회원 본인만 */
  canDelete: boolean;
  me: { nickname: string; entries: Song[] } | null;
  participants: Participant[];
  hosts: RoomHost[];
  /** 공개된 뒤에만 채워진다 */
  songs: Song[] | null;
  bracket: BracketData | null;
  /** 주제 음감회 방에만 */
  theme: ThemeView | null;
  /** 호스트가 '곡 다시 받기'를 할 수 있는지 */
  canReopen: boolean;
  /** 끝난 방의 플레이리스트. 호스트가 만들기를 누른 것만 있다 */
  playlists: PlaylistView[];
  /** 호스트에게만: 서비스마다 지금 플레이리스트를 만들 수 있는지 */
  playlistOptions: Record<PlaylistProvider, PlaylistAvailability> | null;
}

export type PlaylistProvider = "spotify" | "youtube";
/** ready: 만들 수 있음, notConnected: 관리자 화면에서 계정 연결 전, notConfigured: Cloudflare 비밀값 없음 */
export type PlaylistAvailability = "ready" | "notConnected" | "notConfigured";

export interface PlaylistView {
  provider: PlaylistProvider;
  status: "working" | "done" | "failed";
  url: string | null;
  /** 넣을 곡 수 / 넣은 곡 수 */
  total: number;
  added: number;
  /** 못 찾았거나 넣지 못한 곡 */
  skipped: { title: string; reason: string }[];
  /** 호스트에게만 */
  error: string | null;
  /** 만든 뒤 결과가 바뀌었다(결승 다시 고르기 등) */
  stale: boolean;
  /** 스포티파이: 공개 플레이리스트인지 */
  isPublic: boolean;
}

/** 관리자 화면: 플레이리스트를 만들 계정 연결 상태 */
export interface AdminConnection {
  provider: PlaylistProvider;
  /** Cloudflare 비밀값(클라이언트 ID·시크릿)이 들어가 있는지 */
  configured: boolean;
  connected: boolean;
  account: string | null;
  connectedAt: number | null;
  /** 개발자 콘솔에 넣을 리디렉션 주소 */
  redirectUri: string;
  /** 넣어야 하는 비밀값 이름 */
  secretNames: string[];
}

/** 처음에 한 번 넣는 내 정보 */
export interface Profile {
  token: string;
  realName: string;
  nickname: string;
}

/** 방 목록 한 줄 */
export interface RoomSummary {
  code: string;
  title: string;
  /** 예전에 저장해 둔 목록에는 없다. 없으면 토너먼트 */
  mode?: RoomMode;
  status: RoomStatus;
  hostName: string | null;
  participantCount: number;
  entryCount: number;
  joined: boolean;
  isHost: boolean;
  /** 내가 만들진 않았지만 호스트로 추가된 방 */
  cohost: boolean;
  createdAt: number;
  /** 곡이 공개된 방의 첫 곡 썸네일(모으는 중엔 비밀이라 없음) */
  cover: string | null;
}

/** 관리자 화면의 방 한 줄 */
export interface AdminRoom {
  code: string;
  title: string;
  mode?: RoomMode;
  status: RoomStatus;
  createdAt: number;
  hidden: boolean;
  hostNickname: string | null;
  hostRealName: string | null;
  participantCount: number;
  entryCount: number;
}

/** 관리자 화면에서 펼친 방 하나: 참가자와 곡 */
export interface AdminRoomDetail {
  code: string;
  status: RoomStatus;
  /** 토너먼트 시작 전이라 곡·참가자를 뺄 수 있는지 */
  canEdit: boolean;
  participants: { id: string; nickname: string; realName: string | null; entryCount: number }[];
  entries: { id: string; title: string; artist: string | null; platform: "youtube" | "spotify"; submitter: string }[];
}
