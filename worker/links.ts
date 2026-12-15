// 붙여넣은 텍스트에서 유튜브 영상 하나 / 스포티파이 곡 하나를 찾아낸다.

export type ParsedLink =
  | { kind: "youtube"; id: string; start: number }
  | { kind: "spotify"; id: string }
  | { kind: "spotify-short"; url: string }
  | { kind: "error"; message: string };

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/;

export const MSG = {
  empty: "링크를 붙여넣어 주세요.",
  notUrl: "링크를 찾지 못했어요. 유튜브 영상이나 스포티파이 곡 링크를 넣어 주세요.",
  playlist: "재생목록 말고 곡 하나의 링크를 넣어 주세요.",
  album: "앨범 말고 곡 하나의 링크를 넣어 주세요.",
  artist: "아티스트 페이지 말고 곡 하나의 링크를 넣어 주세요.",
  podcast: "팟캐스트는 받지 않아요. 곡 링크를 넣어 주세요.",
  otherPlatform: "지금은 유튜브와 스포티파이 링크만 받아요. 같은 곡을 유튜브나 스포티파이에서 찾아 넣어 주세요.",
  badYoutube: "유튜브 영상 링크를 알아보지 못했어요. 영상 하나의 링크인지 확인해 주세요.",
  badSpotify: "스포티파이 곡 링크를 알아보지 못했어요. 곡 하나의 링크인지 확인해 주세요.",
} as const;

/** "90", "1m30s", "1h2m3s", "90s" 를 초로 바꾼다 */
export function parseTime(value: string | null | undefined): number {
  if (!value) return 0;
  const v = value.trim();
  if (/^\d+$/.test(v)) return Number(v);
  const m = v.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!m || (!m[1] && !m[2] && !m[3])) return 0;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

function extractUrl(input: string): string | null {
  const text = input.trim();
  const spotifyUri = text.match(/spotify:(track|album|playlist|episode|show|artist):([A-Za-z0-9]+)/);
  if (spotifyUri) return `https://open.spotify.com/${spotifyUri[1]}/${spotifyUri[2]}`;
  const m = text.match(/https?:\/\/[^\s<>"']+/i);
  if (m) return m[0];
  // 앞에 https:// 없이 붙여넣은 경우
  const bare = text.match(/(?:^|\s)((?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be|open\.spotify\.com|spotify\.link)\/[^\s<>"']+)/i);
  if (bare) return `https://${bare[1]}`;
  return null;
}

export function parseLink(input: string): ParsedLink {
  if (!input || !input.trim()) return { kind: "error", message: MSG.empty };
  const raw = extractUrl(input);
  if (!raw) return { kind: "error", message: MSG.notUrl };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { kind: "error", message: MSG.notUrl };
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");

  // ---------- 유튜브 ----------
  if (host === "youtu.be") {
    const id = url.pathname.split("/")[1] ?? "";
    if (!YT_ID.test(id)) return { kind: "error", message: MSG.badYoutube };
    return { kind: "youtube", id, start: parseTime(url.searchParams.get("t") ?? url.searchParams.get("start")) };
  }
  if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com" || host === "youtube-nocookie.com") {
    const parts = url.pathname.split("/").filter(Boolean);
    let id: string | null = null;
    if (parts[0] === "watch") id = url.searchParams.get("v");
    else if (["shorts", "embed", "live", "v"].includes(parts[0] ?? "")) id = parts[1] ?? null;
    else if (parts[0] === "playlist") return { kind: "error", message: MSG.playlist };
    // 유튜브 뮤직의 앨범·재생목록·아티스트 페이지
    else if (parts[0] === "browse") {
      const target = parts[1] ?? "";
      if (target.startsWith("MPREb")) return { kind: "error", message: MSG.album };
      if (target.startsWith("VL")) return { kind: "error", message: MSG.playlist };
      if (target.startsWith("UC")) return { kind: "error", message: MSG.artist };
      return { kind: "error", message: MSG.badYoutube };
    } else if (parts[0] === "channel" || parts[0] === "c" || parts[0] === "user" || (parts[0] ?? "").startsWith("@"))
      return { kind: "error", message: MSG.artist };
    // watch?v=...&list=... 처럼 재생목록 안의 영상 링크는 그 영상 하나로 받는다.
    if (!id) {
      if (url.searchParams.get("list")) return { kind: "error", message: MSG.playlist };
      return { kind: "error", message: MSG.badYoutube };
    }
    if (!YT_ID.test(id)) return { kind: "error", message: MSG.badYoutube };
    const t = url.searchParams.get("t") ?? url.searchParams.get("start") ?? (url.hash.match(/t=([0-9hms]+)/)?.[1] ?? null);
    return { kind: "youtube", id, start: parseTime(t) };
  }

  // ---------- 스포티파이 ----------
  if (host === "spotify.link" || host === "spotify.app.link") {
    return { kind: "spotify-short", url: url.toString() };
  }
  if (host === "open.spotify.com" || host === "play.spotify.com") {
    const parts = url.pathname.split("/").filter(Boolean);
    // /intl-ko/track/ID, /embed/track/ID 같은 앞부분을 건너뛴다
    while (parts.length && (parts[0].startsWith("intl-") || parts[0] === "embed")) parts.shift();
    const [type, id] = parts;
    if (type === "track") {
      if (!id || !SPOTIFY_ID.test(id)) return { kind: "error", message: MSG.badSpotify };
      return { kind: "spotify", id };
    }
    if (type === "album") return { kind: "error", message: MSG.album };
    if (type === "playlist") return { kind: "error", message: MSG.playlist };
    if (type === "episode" || type === "show") return { kind: "error", message: MSG.podcast };
    if (type === "artist") return { kind: "error", message: MSG.artist };
    return { kind: "error", message: MSG.badSpotify };
  }

  return { kind: "error", message: MSG.otherPlatform };
}

/** 비슷한 제목 비교용: 괄호 안 내용, 기호, 공백을 지우고 소문자로 */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]|【.*?】|「.*?」/g, " ")
    .replace(/official|music video|m\/v|mv|lyrics?|audio|video|가사|뮤직비디오|공식/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

export function isSimilarTitle(a: string, b: string): boolean {
  const x = normalizeTitle(a);
  const y = normalizeTitle(b);
  if (x.length < 2 || y.length < 2) return false;
  return x === y || (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x)));
}

/** 90분 → "1시간 30분" */
export function fmtLength(seconds: number): string {
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m}분`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}시간 ${m % 60}분` : `${h}시간`;
}
