// 링크의 제목·아티스트·썸네일·길이를 가져온다.
// 유튜브: YOUTUBE_API_KEY가 있으면 Data API(길이·퍼가기 허용까지), 없으면 oEmbed.
// 스포티파이: oEmbed + 곡 페이지의 메타 태그(아티스트). Web API는 쓰지 않는다.

export interface SongMeta {
  title: string;
  artist: string | null;
  thumbnail: string | null;
  durationSeconds: number | null;
}

export class LinkError extends Error {}

const UA = "Mozilla/5.0 (compatible; music-tournament/0.1)";

/** 네트워크 오류를 사용자에게 보여 줄 수 있는 오류로 바꾼다 */
async function safeFetch(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    console.warn("fetch failed", url.split("?")[0], err);
    throw new LinkError("곡 정보를 가져오지 못했어요. 잠시 뒤 다시 해 주세요.");
  }
}

/** ISO 8601 길이(PT1H2M3S)를 초로 */
export function parseIsoDuration(value: string): number | null {
  const m = value.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return null;
  return Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0);
}

const PLAY_REGION = "KR";
/** 이보다 긴 영상은 곡이 아니라 방송·모음 영상으로 보고 받지 않는다 */
export const MAX_VIDEO_SECONDS = 6 * 3600;

export async function youtubeMeta(id: string, apiKey?: string): Promise<SongMeta> {
  if (apiKey) {
    const url = new URL("https://www.googleapis.com/youtube/v3/videos");
    url.searchParams.set("part", "snippet,contentDetails,status,liveStreamingDetails");
    url.searchParams.set("id", id);
    url.searchParams.set("key", apiKey);
    const res = await safeFetch(url.toString());
    if (res.ok) {
      const data = (await res.json()) as {
        items?: {
          snippet: { title: string; channelTitle: string; liveBroadcastContent?: string; thumbnails?: Record<string, { url: string }> };
          contentDetails: { duration: string; regionRestriction?: { allowed?: string[]; blocked?: string[] } };
          status: { embeddable: boolean; privacyStatus: string; uploadStatus?: string };
          liveStreamingDetails?: { actualStartTime?: string; actualEndTime?: string; scheduledStartTime?: string };
        }[];
      };
      const item = data.items?.[0];
      if (!item) throw new LinkError("영상을 찾지 못했어요. 비공개이거나 삭제된 영상인지 링크를 다시 확인해 주세요.");
      if (item.status.privacyStatus === "private") {
        throw new LinkError("비공개 영상이라 틀 수 없어요. 링크를 다시 확인해 주세요.");
      }
      if (!item.status.embeddable) {
        throw new LinkError("이 영상은 다른 사이트에서 재생할 수 없게 막혀 있어요. 공식 오디오나 다른 업로드 링크를 넣어 주세요.");
      }
      // 라이브 방송은 길이가 없고 계속 이어져서 받지 않는다
      // 24시간 방송처럼 liveBroadcastContent가 비어 있어도, 방송 정보가 있는데 끝난 시각이 없으면 아직 방송 중이거나 예정인 것
      const live = item.snippet.liveBroadcastContent;
      const ls = item.liveStreamingDetails;
      const duration = parseIsoDuration(item.contentDetails.duration);
      if (live === "live" || live === "upcoming" || (ls && !ls.actualEndTime) || (duration !== null && duration > MAX_VIDEO_SECONDS)) {
        throw new LinkError(
          duration !== null && duration > MAX_VIDEO_SECONDS && !ls
            ? "6시간이 넘는 영상은 받지 않아요. 곡 하나가 담긴 영상 링크를 넣어 주세요."
            : "라이브 방송은 받지 않아요. 곡 하나가 담긴 영상 링크를 넣어 주세요.",
        );
      }
      // 모임이 한국에서 열리니 한국에서 막힌 영상은 미리 거른다.
      const rr = item.contentDetails.regionRestriction;
      if (rr && ((rr.blocked ?? []).includes(PLAY_REGION) || (rr.allowed && !rr.allowed.includes(PLAY_REGION)))) {
        throw new LinkError("한국에서는 재생이 막힌 영상이에요. 다른 업로드 링크를 넣어 주세요.");
      }
      const thumbs = item.snippet.thumbnails ?? {};
      return {
        title: item.snippet.title,
        artist: item.snippet.channelTitle,
        thumbnail: (thumbs.high ?? thumbs.medium ?? thumbs.default)?.url ?? `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
        durationSeconds: parseIsoDuration(item.contentDetails.duration),
      };
    }
    // 키가 잘못됐거나 한도를 넘었으면 oEmbed로 넘어간다.
    console.warn("YouTube Data API failed", res.status);
  }

  const oembed = new URL("https://www.youtube.com/oembed");
  oembed.searchParams.set("url", `https://www.youtube.com/watch?v=${id}`);
  oembed.searchParams.set("format", "json");
  const res = await safeFetch(oembed.toString(), { headers: { "User-Agent": UA } });
  if (res.status === 401 || res.status === 403) {
    throw new LinkError("이 영상은 다른 사이트에서 재생할 수 없거나 비공개예요. 공식 오디오나 다른 업로드 링크를 넣어 주세요.");
  }
  if (res.status === 404 || res.status === 400) {
    throw new LinkError("영상을 찾지 못했어요. 비공개이거나 삭제된 영상인지 링크를 다시 확인해 주세요.");
  }
  if (!res.ok) throw new LinkError("유튜브 정보를 가져오지 못했어요. 잠시 뒤 다시 해 주세요.");
  const data = (await res.json()) as { title: string; author_name?: string; thumbnail_url?: string };
  return {
    title: data.title,
    artist: data.author_name ?? null,
    thumbnail: data.thumbnail_url ?? `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    durationSeconds: null,
  };
}

const SPOTIFY_HOSTS = new Set(["spotify.link", "spotify.app.link", "open.spotify.com"]);

/** spotify.link 짧은 링크를 따라가 트랙 ID를 찾는다. 스포티파이 주소로만 따라간다. */
export async function resolveSpotifyShortLink(shortUrl: string): Promise<string> {
  let current = shortUrl;
  for (let hop = 0; hop < 5; hop++) {
    const host = new URL(current).hostname.toLowerCase();
    if (!SPOTIFY_HOSTS.has(host)) break;
    const found = current.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist|episode|show|artist)\/([A-Za-z0-9]{22})/);
    if (found) {
      if (found[1] !== "track") throw new LinkError("곡 하나의 링크를 넣어 주세요.");
      return found[2];
    }
    const res = await safeFetch(current, { redirect: "manual", headers: { "User-Agent": UA } });
    const location = res.headers.get("location");
    if (location) {
      current = new URL(location, current).toString();
      continue;
    }
    // 리다이렉트 대신 HTML 페이지를 주면 그 안에서 곡 주소를 찾는다.
    const body = await res.text();
    const inBody = body.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([A-Za-z0-9]{22})/);
    if (inBody) return inBody[1];
    break;
  }
  throw new LinkError("스포티파이 짧은 링크를 풀지 못했어요. 앱에서 '링크 복사'로 받은 open.spotify.com 링크를 넣어 주세요.");
}

function decodeHtml(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function metaContent(html: string, key: string): string | null {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*content=["']([^"']*)["']`, "i");
  const m = html.match(re);
  return m ? decodeHtml(m[1]) : null;
}

export async function spotifyMeta(id: string): Promise<SongMeta> {
  const trackUrl = `https://open.spotify.com/track/${id}`;
  const res = await safeFetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(trackUrl)}`, {
    headers: { "User-Agent": UA },
  });
  if (res.status === 404 || res.status === 400) {
    throw new LinkError("스포티파이에서 곡을 찾지 못했어요. 링크를 다시 확인해 주세요.");
  }
  if (!res.ok) throw new LinkError("스포티파이 정보를 가져오지 못했어요. 잠시 뒤 다시 해 주세요.");
  const data = (await res.json()) as { title: string; thumbnail_url?: string };

  // oEmbed에는 아티스트가 없어서 곡 페이지의 메타 태그에서 가져온다(실패해도 괜찮다).
  let artist: string | null = null;
  let durationSeconds: number | null = null;
  try {
    const page = await fetch(trackUrl, { headers: { "User-Agent": UA, "Accept-Language": "ko,en;q=0.8" } });
    if (page.ok) {
      const html = (await page.text()).slice(0, 200_000);
      artist = metaContent(html, "music:musician_description");
      if (!artist) {
        // og:description 예: "아티스트 · 앨범 · Song · 2020"
        const desc = metaContent(html, "og:description");
        if (desc && desc.includes("·")) artist = desc.split("·")[0].trim() || null;
      }
      const dur = metaContent(html, "music:duration");
      if (dur && /^\d+$/.test(dur)) durationSeconds = Number(dur);
    }
  } catch (err) {
    console.warn("spotify page fetch failed", err);
  }

  return { title: data.title, artist, thumbnail: data.thumbnail_url ?? null, durationSeconds };
}
