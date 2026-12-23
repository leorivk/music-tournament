import type { Song } from "../shared/types";

// 유튜브 제목과 채널 이름을 화면에 보여 줄 때만 다듬는다. 저장된 값과 플레이리스트 검색은 원래 제목을 그대로 쓴다.
// 확실할 때만 바꾼다: 괄호 안이 온통 군더더기일 때만 빼고, "가수 - 제목"은 가수가 채널 이름과 맞을 때만 나눈다.

const NOISE = new Set(
  "official officially music video audio mv m/v 4k 8k 2k hd uhd fhd hq 1080p 720p 60fps lyric lyrics visualizer visualiser remaster remastered upgrade clip 가사 자막 뮤직비디오 뮤비 공식 고음질 고화질".split(" "),
);
// 이것만 있으면 진짜 제목일 수 있어서 혼자서는 군더더기로 보지 않는다
const WEAK = new Set(["music", "remaster", "remastered", "upgrade", "clip"]);

function isNoise(text: string): boolean {
  const words = text.toLowerCase().split(/[\s,|:&+·-]+/).filter(Boolean);
  return words.length > 0 && words.every((w) => NOISE.has(w)) && words.some((w) => !WEAK.has(w));
}

// 뒤돌아보기(?<=) 문법은 예전 아이폰에서 앱 전체를 멈추게 하니 쓰지 않는다
const TAIL = /(?:\s*[|:–—-]\s*|\s+)(?:official\s+(?:music\s+|lyrics?\s+)?(?:video|audio|mv|m\/v)|official\s+visuali[sz]er|m\/v|mv)\s*$/i;

export function cleanTitle(raw: string): string {
  let t = raw.replace(/\(([^()]*)\)|\[([^[\]]*)\]|【([^【】]*)】/g, (whole, a, b, c) => (isNoise(a ?? b ?? c ?? "") ? " " : whole));
  t = t.replace(TAIL, "");
  t = t.replace(/\s{2,}/g, " ").replace(/^[\s|·–—-]+|[\s|·–—-]+$/g, "");
  return t || raw;
}

const bare = (s: string) => s.toLowerCase().replace(/^the\s+/, "").replace(/[^\p{L}\p{N}]/gu, "");

/** 비교용 이름들: "IU(아이유)" → iu, 아이유, iu아이유 */
function nameKeys(s: string): string[] {
  const outside = s.replace(/[([【][^)\]】]*[)\]】]/g, " ");
  const inside = [...s.matchAll(/[([【]([^)\]】]*)[)\]】]/g)].map((m) => m[1]);
  return [s, outside, ...inside].map(bare).filter(Boolean);
}

function channelKeys(channel: string): string[] {
  const c = channel.replace(/\s+-\s+Topic$/i, "").replace(/VEVO$/, "").replace(/official|공식|채널|\bchannel\b/gi, " ");
  return nameKeys(c);
}

function sameName(name: string, channel: string): boolean {
  const ch = channelKeys(channel);
  return nameKeys(name).some((k) => ch.includes(k));
}

const cleanChannel = (c: string) => c.replace(/\s+-\s+Topic$/i, "").replace(/(\S)VEVO$/, "$1").trim() || c;

export function songText(raw: { title: string; artist: string | null }): { title: string; artist: string | null } {
  const title = cleanTitle(raw.title);
  if (!raw.artist) return { title, artist: null };
  const artist = cleanChannel(raw.artist);
  const m = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (m) {
    const [, left, right] = m;
    if (sameName(left, raw.artist)) return { title: right, artist: left };
    if (sameName(right, raw.artist)) return { title: left, artist: right };
  }
  return { title, artist };
}

/** 서버에서 받은 곡을 화면용으로 바꾼다. 스포티파이 제목은 이미 깔끔해서 그대로 둔다. */
export function tidySong<T extends Pick<Song, "platform" | "title" | "artist">>(s: T): T {
  return s.platform === "youtube" ? { ...s, ...songText(s) } : s;
}
