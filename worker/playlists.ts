// 토너먼트 결과를 스포티파이·유튜브(유튜브 뮤직) 플레이리스트로 만든다.
// - 계정은 관리자 화면에서 한 번 연결한다(OAuth). 갱신 토큰은 D1에만 두고 화면에는 절대 보내지 않는다.
// - 호스트가 결과 화면에서 '플레이리스트 만들기'를 눌러야 만든다.
// - Cloudflare 무료 요금제는 요청 하나에서 바깥으로 50번까지만 부를 수 있어서,
//   한 번에 조금씩 진행하고 남은 일은 결과 화면이 상태를 새로 불러올 때 이어서 한다.

import type { AdminConnection, PlaylistAvailability, PlaylistProvider, PlaylistView } from "../shared/types";

export const PROVIDERS: PlaylistProvider[] = ["spotify", "youtube"];

export interface PlaylistEnv {
  DB: D1Database;
  SPOTIFY_CLIENT_ID?: string;
  SPOTIFY_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
}

export class PlaylistError extends Error {}

const now = () => Date.now();

// ---------------------------------------------------------------- 설정

const SECRET_NAMES: Record<PlaylistProvider, [string, string]> = {
  spotify: ["SPOTIFY_CLIENT_ID", "SPOTIFY_CLIENT_SECRET"],
  youtube: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
};

const LABEL: Record<PlaylistProvider, string> = { spotify: "스포티파이", youtube: "유튜브" };

function clientOf(env: PlaylistEnv, provider: PlaylistProvider): { id: string; secret: string } | null {
  const id = provider === "spotify" ? env.SPOTIFY_CLIENT_ID : env.GOOGLE_CLIENT_ID;
  const secret = provider === "spotify" ? env.SPOTIFY_CLIENT_SECRET : env.GOOGLE_CLIENT_SECRET;
  return id && secret ? { id: id.trim(), secret: secret.trim() } : null;
}

export function isProvider(value: unknown): value is PlaylistProvider {
  return value === "spotify" || value === "youtube";
}

export function redirectUriFor(origin: string, provider: PlaylistProvider): string {
  return `${origin}/api/oauth/${provider}/callback`;
}

const SPOTIFY_SCOPES = "playlist-modify-private playlist-modify-public";
const YOUTUBE_SCOPE = "https://www.googleapis.com/auth/youtube";

// ---------------------------------------------------------------- 계정 연결 (관리자)

interface AccountRow {
  provider: PlaylistProvider;
  refresh_token: string;
  access_token: string | null;
  access_expires: number | null;
  account_name: string | null;
  connected_at: number;
}

export async function availability(env: PlaylistEnv): Promise<Record<PlaylistProvider, PlaylistAvailability>> {
  const { results } = await env.DB.prepare("SELECT provider FROM oauth_accounts").all<{ provider: string }>();
  return availabilityFrom(env, results.map((r) => r.provider));
}

/** 이미 읽어 온 연결 목록으로 계산한다(방 상태를 한 번에 읽을 때) */
export function availabilityFrom(env: PlaylistEnv, providers: string[]): Record<PlaylistProvider, PlaylistAvailability> {
  const connected = new Set(providers);
  const out = {} as Record<PlaylistProvider, PlaylistAvailability>;
  for (const p of PROVIDERS) out[p] = !clientOf(env, p) ? "notConfigured" : connected.has(p) ? "ready" : "notConnected";
  return out;
}

export async function listConnections(env: PlaylistEnv, origin: string): Promise<AdminConnection[]> {
  const { results } = await env.DB.prepare("SELECT provider, account_name, connected_at FROM oauth_accounts").all<{
    provider: string;
    account_name: string | null;
    connected_at: number;
  }>();
  return PROVIDERS.map((p) => {
    const row = results.find((r) => r.provider === p);
    return {
      provider: p,
      configured: !!clientOf(env, p),
      connected: !!row,
      account: row?.account_name ?? null,
      connectedAt: row?.connected_at ?? null,
      redirectUri: redirectUriFor(origin, p),
      secretNames: SECRET_NAMES[p],
    };
  });
}

const STATE_TTL_MS = 10 * 60 * 1000;

/** 계정 연결을 시작한다: 한 번만 쓰는 state를 저장하고 로그인 주소를 돌려준다 */
export async function startConnect(env: PlaylistEnv, provider: PlaylistProvider, origin: string, state: string): Promise<string> {
  const client = clientOf(env, provider);
  if (!client) {
    throw new PlaylistError(`Cloudflare에 ${SECRET_NAMES[provider].join(", ")} 비밀값을 먼저 넣어 주세요.`);
  }
  const redirectUri = redirectUriFor(origin, provider);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM oauth_states WHERE created_at < ?").bind(now() - STATE_TTL_MS),
    env.DB.prepare("INSERT INTO oauth_states (state, provider, redirect_uri, created_at) VALUES (?, ?, ?, ?)").bind(state, provider, redirectUri, now()),
  ]);
  if (provider === "spotify") {
    const u = new URL("https://accounts.spotify.com/authorize");
    u.searchParams.set("response_type", "code");
    u.searchParams.set("client_id", client.id);
    u.searchParams.set("scope", SPOTIFY_SCOPES);
    u.searchParams.set("redirect_uri", redirectUri);
    u.searchParams.set("state", state);
    u.searchParams.set("show_dialog", "true");
    return u.toString();
  }
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", client.id);
  u.searchParams.set("scope", YOUTUBE_SCOPE);
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("state", state);
  // 갱신 토큰을 받으려면 offline + 매번 동의 화면
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent select_account");
  return u.toString();
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

async function tokenRequest(env: PlaylistEnv, provider: PlaylistProvider, params: Record<string, string>): Promise<TokenResponse> {
  const client = clientOf(env, provider);
  if (!client) throw new PlaylistError(`${LABEL[provider]} 비밀값이 Cloudflare에 없어요.`);
  const body = new URLSearchParams(params);
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  let url: string;
  if (provider === "spotify") {
    url = "https://accounts.spotify.com/api/token";
    headers.authorization = `Basic ${btoa(`${client.id}:${client.secret}`)}`;
  } else {
    url = "https://oauth2.googleapis.com/token";
    body.set("client_id", client.id);
    body.set("client_secret", client.secret);
  }
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers, body });
  } catch {
    throw new PlaylistError(`${LABEL[provider]}에 연결하지 못했어요. 잠시 뒤 다시 해 주세요.`);
  }
  const data = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || !data.access_token) {
    if (data.error === "invalid_grant") throw new PlaylistError(`${LABEL[provider]} 연결이 끊겼어요. 관리자 화면에서 다시 연결해 주세요.`);
    if (data.error === "invalid_client") throw new PlaylistError(`${LABEL[provider]} 클라이언트 ID나 시크릿이 맞지 않아요. Cloudflare 비밀값을 확인해 주세요.`);
    throw new PlaylistError(`${LABEL[provider]} 로그인을 마치지 못했어요. 다시 연결해 주세요.`);
  }
  return data;
}

/** 로그인 후 돌아온 주소를 처리한다. 성공하면 연결한 계정 이름을 돌려준다. */
export async function finishConnect(env: PlaylistEnv, provider: PlaylistProvider, code: string, state: string): Promise<string> {
  const row = await env.DB.prepare("SELECT provider, redirect_uri, created_at FROM oauth_states WHERE state = ?")
    .bind(state)
    .first<{ provider: string; redirect_uri: string; created_at: number }>();
  // 한 번 쓴 state는 바로 지운다
  await env.DB.prepare("DELETE FROM oauth_states WHERE state = ?").bind(state).run();
  if (!row || row.provider !== provider || now() - row.created_at > STATE_TTL_MS) {
    throw new PlaylistError("연결 요청이 만료됐어요. 관리자 화면에서 다시 연결해 주세요.");
  }
  const token = await tokenRequest(env, provider, { grant_type: "authorization_code", code, redirect_uri: row.redirect_uri });
  if (!token.refresh_token) throw new PlaylistError(`${LABEL[provider]}에서 갱신 토큰을 받지 못했어요. 다시 연결해 주세요.`);
  if (provider === "youtube" && token.scope && !token.scope.split(" ").includes(YOUTUBE_SCOPE)) {
    throw new PlaylistError("유튜브 계정 관리 권한을 허용해야 재생목록을 만들 수 있어요. 다시 연결하면서 체크해 주세요.");
  }
  const account = await fetchAccountName(provider, token.access_token!);
  await env.DB.prepare(
    `INSERT INTO oauth_accounts (provider, refresh_token, access_token, access_expires, account_name, connected_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT(provider) DO UPDATE SET refresh_token = ?2, access_token = ?3, access_expires = ?4, account_name = ?5, connected_at = ?6`,
  )
    .bind(provider, token.refresh_token, token.access_token, now() + (token.expires_in ?? 3600) * 1000, account, now())
    .run();
  return account;
}

async function fetchAccountName(provider: PlaylistProvider, accessToken: string): Promise<string> {
  const headers = { authorization: `Bearer ${accessToken}` };
  if (provider === "spotify") {
    const res = await fetch("https://api.spotify.com/v1/me", { headers });
    if (res.status === 403) {
      throw new PlaylistError(
        "스포티파이가 이 계정을 막았어요. 개발자 대시보드 User Management에 이 계정 이메일을 넣었는지, 프리미엄 계정인지 확인해 주세요.",
      );
    }
    if (!res.ok) throw new PlaylistError("스포티파이 계정 정보를 읽지 못했어요. 다시 연결해 주세요.");
    const me = (await res.json()) as { id: string; display_name?: string | null };
    return me.display_name || me.id;
  }
  const res = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers });
  if (!res.ok) throw new PlaylistError("유튜브 계정 정보를 읽지 못했어요. 다시 연결해 주세요.");
  const data = (await res.json()) as { items?: { snippet: { title: string } }[] };
  const channel = data.items?.[0];
  if (!channel) throw new PlaylistError("이 구글 계정에는 유튜브 채널이 없어요. 유튜브에서 채널을 먼저 만든 뒤 다시 연결해 주세요.");
  return channel.snippet.title;
}

export async function disconnect(env: PlaylistEnv, provider: PlaylistProvider): Promise<void> {
  const row = await env.DB.prepare("SELECT refresh_token FROM oauth_accounts WHERE provider = ?").bind(provider).first<{ refresh_token: string }>();
  await env.DB.prepare("DELETE FROM oauth_accounts WHERE provider = ?").bind(provider).run();
  // 구글은 토큰을 직접 취소할 수 있다(스포티파이는 계정 설정의 앱 관리에서 지운다)
  if (row && provider === "youtube") {
    try {
      await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: row.refresh_token }),
      });
    } catch {
      /* 지우기는 이미 끝났다 */
    }
  }
}

// ---------------------------------------------------------------- 순위

export interface RankEntry {
  id: string;
  platform: "youtube" | "spotify";
  external_id: string;
  title: string;
  artist: string | null;
}
export interface RankMatch {
  round: number;
  idx: number;
  entry_a: string | null;
  entry_b: string | null;
  winner: string | null;
  is_bye: number;
}

/** 결과 화면과 같은 순서: 우승, 준우승, 4강, 8강 … (같은 라운드는 곡을 낸 순서). 추첨에서 빠진 곡은 넣지 않는다. */
export function rankFinished<T extends RankEntry>(entries: T[], matches: RankMatch[]): T[] {
  const sorted = [...matches].sort((x, y) => x.round - y.round || x.idx - y.idx);
  const champion = sorted[sorted.length - 1]?.winner ?? null;
  const best = new Map<string, number>();
  for (const m of sorted) {
    if (m.is_bye) continue;
    for (const id of [m.entry_a, m.entry_b]) if (id) best.set(id, Math.max(best.get(id) ?? -1, m.round));
  }
  const score = (e: T) => (e.id === champion ? Number.MAX_SAFE_INTEGER : (best.get(e.id) ?? -1));
  return entries.filter((e) => score(e) >= 0).sort((x, y) => score(y) - score(x));
}

// ---------------------------------------------------------------- 다른 곳에서 낸 곡 찾기

/** 비교용: 소문자, 글자·숫자만 */
export function squash(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

const NOISE = [
  "official music video",
  "official video",
  "official audio",
  "official mv",
  "music video",
  "lyric video",
  "lyrics video",
  "performance video",
  "special video",
  "visualizer",
  "lyrics",
  "lyric",
  "official",
  "audio",
  "m/v",
  "mv",
  "hd",
  "4k",
  "뮤직비디오",
  "가사",
  "공식",
];
const NOISE_RE = new RegExp(`(^|[\\s(\\[])(${NOISE.map((w) => w.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("|")})(?=$|[\\s)\\]])`, "gi");

/** 영상 제목에서 [MV], (Official Video) 같은 군더더기를 뺀다 */
export function cleanVideoTitle(title: string): string {
  let t = decodeEntities(title).normalize("NFKC");
  t = t.replace(/[[【「『][^\]】」』]*[\]】」』]/g, " ");
  // 괄호 안이 군더더기뿐이면 괄호째 뺀다
  t = t.replace(/\(([^)]*)\)/g, (all, inner: string) => (inner.replace(NOISE_RE, " ").trim() ? all : " "));
  t = t.replace(NOISE_RE, " ");
  return t.replace(/[|_]/g, " ").replace(/\s+/g, " ").trim();
}

/** 곡 이름에서 (feat. …), - Remastered 같은 꼬리를 뺀다 */
export function coreTitle(name: string): string {
  return name
    .normalize("NFKC")
    .replace(/\s*[([][^)\]]*[)\]]/g, "")
    .replace(/\s+-\s+.*$/, "")
    .trim();
}

function channelName(channel: string | null): string {
  return (channel ?? "").replace(/\s*-\s*topic$/i, "").replace(/vevo$/i, "").replace(/\s*official$/i, "").trim();
}

function splitArtists(artist: string | null): string[] {
  return (artist ?? "")
    .split(/,|·|&|\bfeat\.?|\bx\b/i)
    .map((a) => a.trim())
    .filter(Boolean);
}

/** 짧은 이름은 우연히 겹치기 쉬워서 두 글자 이상만 본다 */
function contains(hay: string, needle: string): boolean {
  return needle.length >= 2 && hay.includes(needle);
}

const VERSION_WORDS = ["cover", "커버", "karaoke", "노래방", "reaction", "리액션", "1hour", "1시간", "loop", "instrumental", "inst", "nightcore", "spedup", "slowed", "live", "라이브", "remix", "fancam", "직캠", "piano", "피아노"];

export function youtubeQueryFor(entry: { title: string; artist: string | null }): string {
  const artist = splitArtists(entry.artist)[0] ?? "";
  return `${artist} ${coreTitle(entry.title)}`.trim();
}

export function spotifyQueryFor(entry: { title: string; artist: string | null }): string {
  const cleaned = cleanVideoTitle(entry.title).replace(/\s+-\s+/g, " ");
  const channel = channelName(entry.artist);
  // 'Topic' 채널(음원 자동 업로드)은 제목에 가수 이름이 없어서 채널 이름을 붙인다
  return /-\s*topic$/i.test(entry.artist ?? "") && channel ? `${channel} ${cleaned}` : cleaned;
}

export interface SpotifyCandidate {
  uri: string;
  name: string;
  artists: { name: string }[];
}

/** 유튜브에서 낸 곡과 같은 스포티파이 곡을 고른다. 제목과 가수가 둘 다 맞아야 한다. */
export function pickSpotifyTrack(entry: { title: string; artist: string | null }, candidates: SpotifyCandidate[]): SpotifyCandidate | null {
  const hay = squash(cleanVideoTitle(entry.title));
  const channel = squash(channelName(entry.artist));
  for (const c of candidates) {
    const name = squash(coreTitle(c.name));
    if (!name || !(hay.includes(name) && (name.length >= 2 || hay === name))) continue;
    const artistOk = c.artists.some((a) => {
      const n = squash(a.name);
      return contains(hay, n) || contains(channel, n) || contains(n, channel);
    });
    if (artistOk) return c;
  }
  return null;
}

export interface YoutubeCandidate {
  videoId: string;
  title: string;
  channelTitle: string;
}

/** 스포티파이에서 낸 곡과 같은 유튜브 영상을 고른다. 커버·라이브 같은 다른 버전은 곡 제목에 없으면 건너뛴다. */
export function pickYoutubeVideo(entry: { title: string; artist: string | null }, candidates: YoutubeCandidate[]): YoutubeCandidate | null {
  const name = squash(coreTitle(entry.title));
  const fullName = squash(entry.title);
  const artists = splitArtists(entry.artist).map(squash);
  if (!name) return null;
  for (const c of candidates) {
    const title = squash(decodeEntities(c.title));
    const hay = `${title}|${squash(c.channelTitle)}`;
    if (!(title.includes(name) && (name.length >= 2 || title === name))) continue;
    if (!artists.some((a) => contains(hay, a))) continue;
    if (VERSION_WORDS.some((w) => title.includes(w) && !fullName.includes(w))) continue;
    return c;
  }
  return null;
}

// ---------------------------------------------------------------- 만들기 작업

export type ItemState = "todo" | "matched" | "added" | "skip";
export interface JobItem {
  entryId: string;
  title: string;
  artist: string | null;
  platform: "youtube" | "spotify";
  externalId: string;
  target: string | null;
  state: ItemState;
  reason?: string;
}

export interface JobRow {
  room_id: string;
  provider: PlaylistProvider;
  status: "pending" | "done" | "failed";
  result_key: string;
  public: number;
  name: string;
  description: string;
  items: string;
  playlist_id: string | null;
  replace_id: string | null;
  url: string | null;
  error: string | null;
}

export const REASON = {
  notFound: "같은 곡을 찾지 못했어요",
  searchError: "찾는 중에 오류가 났어요",
  unavailable: "넣을 수 없는 곡이에요(삭제·비공개·지역 제한)",
};

export function makeItems(entries: RankEntry[]): JobItem[] {
  return entries.map((e) => ({
    entryId: e.id,
    title: e.title,
    artist: e.artist,
    platform: e.platform,
    externalId: e.external_id,
    target: null,
    state: "todo",
  }));
}

/** 한 번에 바깥으로 부르는 횟수. 무료 요금제 한도(50)보다 넉넉히 낮게. */
export const CALLS_PER_STEP = 30;

export interface StepContext {
  /** 남은 호출 수 */
  budget: { left: number };
  /** 액세스 토큰 (필요할 때 새로 받는다) */
  token: () => Promise<string>;
  /** 플레이리스트를 만들자마자 저장한다(중간에 끊겨도 같은 것을 또 만들지 않게) */
  onCreated?: (row: JobRow) => Promise<void>;
}

class OutOfBudget extends Error {}

async function call(ctx: StepContext, provider: PlaylistProvider, url: string, init: RequestInit = {}): Promise<Response> {
  if (ctx.budget.left <= 0) throw new OutOfBudget();
  const token = await ctx.token();
  if (ctx.budget.left <= 0) throw new OutOfBudget();
  ctx.budget.left--;
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${token}`);
  if (init.body) headers.set("content-type", "application/json");
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers });
  } catch {
    throw new PlaylistError(`${LABEL[provider]}에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.`);
  }
  if (res.status === 401) throw new PlaylistError(`${LABEL[provider]} 로그인이 풀렸어요. 다시 시도해 주세요.`);
  if (res.status === 429) throw new PlaylistError(`${LABEL[provider]}에서 요청이 너무 많다고 해요. 잠시 뒤 다시 시도해 주세요.`);
  if (provider === "youtube" && res.status === 403) {
    const text = await res.clone().text();
    if (text.includes("quotaExceeded") || text.includes("dailyLimitExceeded")) {
      throw new PlaylistError("오늘 쓸 수 있는 유튜브 사용량을 다 썼어요. 내일(한국 시간 오후 5시 이후) 다시 시도해 주세요.");
    }
    if (text.includes("youtubeSignupRequired")) throw new PlaylistError("연결한 구글 계정에 유튜브 채널이 없어요. 채널을 만든 뒤 다시 연결해 주세요.");
  }
  return res;
}

const couldNotMake = (provider: PlaylistProvider) => `${LABEL[provider]}에 플레이리스트를 만들지 못했어요. 잠시 뒤 다시 만들기를 눌러 주세요.`;

async function failFrom(provider: PlaylistProvider, res: Response, what: string): Promise<never> {
  const text = await res.text().catch(() => "");
  console.warn("playlist api error", provider, what, res.status, text.slice(0, 300));
  if (provider === "spotify" && res.status === 403) throw new PlaylistError(spotifyForbidden(what, text));
  // 어느 단계에서 왜 멈췄는지는 위의 기록에 남는다. 사람에게는 무슨 일인지와 할 일만 말한다
  throw new PlaylistError(couldNotMake(provider));
}

/** 스포티파이의 403은 이유가 여럿이라, 함께 온 설명을 보고 실제 이유를 말한다. what은 "곡 찾기"처럼 "기"로 끝난다. */
function spotifyForbidden(what: string, body: string): string {
  let reason = "";
  try {
    const message = (JSON.parse(body) as { error?: { message?: unknown } | null } | null)?.error?.message;
    if (typeof message === "string") reason = message.trim();
  } catch {
    reason = body.trim(); // 등록 안 된 계정이면 JSON이 아니라 글로 온다
  }
  if (/scope/i.test(reason)) {
    return `스포티파이 ${what}에 필요한 권한이 없어요. 관리자 화면에서 스포티파이를 다시 연결해 보고, 그래도 같으면 앱을 고쳐야 해요.`;
  }
  if (/not be registered|not registered/i.test(reason)) {
    return "연결한 스포티파이 계정이 개발자 대시보드 User Management에 없어요. 그 계정의 이메일을 추가해 주세요.";
  }
  if (/premium/i.test(reason)) return "스포티파이 개발자 앱을 만든 계정이 프리미엄이어야 해요. 구독 상태를 확인해 주세요.";
  return `스포티파이가 ${what}를 거절했어요(403${reason ? `: ${reason.slice(0, 120)}` : ""}).`;
}

/** 곡 하나를 찾다가 난 오류는 그 곡만 건너뛰지만, 이만큼 쌓이면 서비스 문제로 보고 멈춘다(다시 시도하면 이어서 찾는다) */
const MAX_SEARCH_ERRORS = 3;

async function searchFailed(provider: PlaylistProvider, item: JobItem, res: Response): Promise<void> {
  // 권한·계정 문제는 다른 곡도 똑같이 막힌다
  if (res.status === 403) await failFrom(provider, res, "곡 찾기");
  console.warn("playlist search error", provider, res.status, (await res.text().catch(() => "")).slice(0, 300));
  item.state = "skip";
  item.reason = REASON.searchError;
}

async function matchItem(ctx: StepContext, provider: PlaylistProvider, item: JobItem): Promise<void> {
  if (item.platform === provider) {
    item.target = provider === "spotify" ? `spotify:track:${item.externalId}` : item.externalId;
    item.state = "matched";
    return;
  }
  if (provider === "spotify") {
    const u = new URL("https://api.spotify.com/v1/search");
    u.searchParams.set("q", spotifyQueryFor(item));
    u.searchParams.set("type", "track");
    u.searchParams.set("limit", "10");
    // market은 넣지 않는다. from_token은 계정의 나라를 읽는 권한이 필요한데 개인용(Personal) 앱은 받을 수 없어서 403이 난다.
    const res = await call(ctx, provider, u.toString());
    if (!res.ok) return searchFailed(provider, item, res);
    const data = (await res.json()) as { tracks?: { items?: SpotifyCandidate[] } };
    const hit = pickSpotifyTrack(item, data.tracks?.items ?? []);
    item.target = hit?.uri ?? null;
  } else {
    const u = new URL("https://www.googleapis.com/youtube/v3/search");
    u.searchParams.set("part", "snippet");
    u.searchParams.set("type", "video");
    u.searchParams.set("maxResults", "8");
    u.searchParams.set("videoCategoryId", "10");
    u.searchParams.set("regionCode", "KR");
    u.searchParams.set("q", youtubeQueryFor(item));
    const res = await call(ctx, provider, u.toString());
    if (!res.ok) return searchFailed(provider, item, res);
    const data = (await res.json()) as { items?: { id: { videoId?: string }; snippet: { title: string; channelTitle: string } }[] };
    const candidates = (data.items ?? [])
      .filter((i) => i.id.videoId)
      .map((i) => ({ videoId: i.id.videoId!, title: i.snippet.title, channelTitle: i.snippet.channelTitle }));
    item.target = pickYoutubeVideo(item, candidates)?.videoId ?? null;
  }
  item.state = item.target ? "matched" : "skip";
  if (!item.target) item.reason = REASON.notFound;
}

async function createPlaylist(ctx: StepContext, row: JobRow): Promise<void> {
  if (row.provider === "spotify") {
    const res = await call(ctx, "spotify", "https://api.spotify.com/v1/me/playlists", {
      method: "POST",
      body: JSON.stringify({ name: row.name, description: row.description, public: row.public === 1 }),
    });
    if (!res.ok) await failFrom("spotify", res, "플레이리스트 만들기");
    const data = (await res.json()) as { id: string; external_urls?: { spotify?: string } };
    row.playlist_id = data.id;
    row.url = data.external_urls?.spotify ?? `https://open.spotify.com/playlist/${data.id}`;
    await ctx.onCreated?.(row);
    return;
  }
  const res = await call(ctx, "youtube", "https://www.googleapis.com/youtube/v3/playlists?part=snippet,status", {
    method: "POST",
    body: JSON.stringify({
      snippet: { title: row.name, description: row.description },
      // 링크가 있는 사람만 볼 수 있게
      status: { privacyStatus: "unlisted" },
    }),
  });
  if (!res.ok) await failFrom("youtube", res, "재생목록 만들기");
  const data = (await res.json()) as { id: string };
  row.playlist_id = data.id;
  row.url = `https://music.youtube.com/playlist?list=${data.id}`;
  await ctx.onCreated?.(row);
}

/** 결과가 바뀌어 다시 만들 때: 스포티파이는 같은 플레이리스트의 곡을 바꾸고, 유튜브는 예전 것을 지운다 */
async function replaceOld(ctx: StepContext, row: JobRow, items: JobItem[]): Promise<void> {
  const oldId = row.replace_id!;
  if (row.provider === "spotify") {
    const uris = items.filter((i) => i.state === "matched").map((i) => i.target!);
    const res = await call(ctx, "spotify", `https://api.spotify.com/v1/playlists/${encodeURIComponent(oldId)}/items`, {
      method: "PUT",
      body: JSON.stringify({ uris }),
    });
    row.replace_id = null;
    if (res.status === 404) return; // 이미 지워졌으면 새로 만든다
    if (!res.ok) await failFrom("spotify", res, "플레이리스트 곡 바꾸기");
    row.playlist_id = oldId;
    row.url = `https://open.spotify.com/playlist/${oldId}`;
    for (const i of items) if (i.state === "matched") i.state = "added";
    return;
  }
  const res = await call(ctx, "youtube", `https://www.googleapis.com/youtube/v3/playlists?id=${encodeURIComponent(oldId)}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) await failFrom("youtube", res, "예전 재생목록 지우기");
  row.replace_id = null;
}

async function addItems(ctx: StepContext, row: JobRow, items: JobItem[]): Promise<void> {
  const pending = items.filter((i) => i.state === "matched");
  if (!pending.length) return;
  if (row.provider === "spotify") {
    const res = await call(ctx, "spotify", `https://api.spotify.com/v1/playlists/${encodeURIComponent(row.playlist_id!)}/items`, {
      method: "POST",
      body: JSON.stringify({ uris: pending.map((i) => i.target) }),
    });
    if (res.status === 404) {
      // 그사이 플레이리스트를 지웠으면 새로 만든다
      row.playlist_id = null;
      row.url = null;
      return;
    }
    if (!res.ok) await failFrom("spotify", res, "곡 넣기");
    for (const i of pending) i.state = "added";
    return;
  }
  // 유튜브는 한 곡씩, 순서대로
  for (const item of pending) {
    const res = await call(ctx, "youtube", "https://www.googleapis.com/youtube/v3/playlistItems?part=snippet", {
      method: "POST",
      body: JSON.stringify({ snippet: { playlistId: row.playlist_id, resourceId: { kind: "youtube#video", videoId: item.target } } }),
    });
    if (res.ok) {
      item.state = "added";
      continue;
    }
    const text = await res.clone().text();
    if (res.status === 404 && text.includes("playlistNotFound")) {
      row.playlist_id = null;
      row.url = null;
      for (const i of items) if (i.state === "added") i.state = "matched";
      return;
    }
    if (res.status === 404 || (res.status === 403 && /videoNotFound|forbidden|notEditable|videoNotAvailable/.test(text))) {
      item.state = "skip";
      item.reason = REASON.unavailable;
      continue;
    }
    await failFrom("youtube", res, "곡 넣기");
  }
}

/**
 * 작업 하나를 할 수 있는 만큼 진행한다. row와 items를 바로 고친다.
 * 끝나면 true, 호출 한도에 걸려 다음에 이어 해야 하면 false.
 */
export async function processJob(ctx: StepContext, row: JobRow, items: JobItem[]): Promise<boolean> {
  try {
    for (const item of items) {
      if (item.state !== "todo") continue;
      await matchItem(ctx, row.provider, item);
      const failed = items.filter((i) => i.state === "skip" && i.reason === REASON.searchError);
      if (failed.length >= MAX_SEARCH_ERRORS) {
        for (const i of failed) {
          i.state = "todo";
          delete i.reason;
        }
        throw new PlaylistError(`${LABEL[row.provider]} 검색이 계속 실패해요. 잠시 뒤 다시 시도해 주세요.`);
      }
    }
    if (row.replace_id) await replaceOld(ctx, row, items);
    // 넣을 곡이 하나도 없으면 빈 플레이리스트를 만들지 않는다
    if (!items.some((i) => i.state === "matched" || i.state === "added")) {
      throw new PlaylistError("넣을 수 있는 곡을 하나도 찾지 못했어요.");
    }
    for (let guard = 0; guard < 3; guard++) {
      if (!row.playlist_id) await createPlaylist(ctx, row);
      await addItems(ctx, row, items);
      if (row.playlist_id) return true;
    }
    throw new PlaylistError(couldNotMake(row.provider));
  } catch (err) {
    if (err instanceof OutOfBudget) return false;
    throw err;
  }
}

// ---------------------------------------------------------------- D1과 이어 붙이기

async function accessToken(env: PlaylistEnv, provider: PlaylistProvider, budget: { left: number }): Promise<string> {
  const acc = await env.DB.prepare("SELECT * FROM oauth_accounts WHERE provider = ?").bind(provider).first<AccountRow>();
  if (!acc) throw new PlaylistError(`${LABEL[provider]} 계정이 연결돼 있지 않아요. 관리자 화면에서 연결해 주세요.`);
  if (acc.access_token && (acc.access_expires ?? 0) > now() + 60_000) return acc.access_token;
  if (budget.left <= 0) throw new OutOfBudget();
  budget.left--;
  const t = await tokenRequest(env, provider, { grant_type: "refresh_token", refresh_token: acc.refresh_token });
  await env.DB.prepare("UPDATE oauth_accounts SET access_token = ?, access_expires = ?, refresh_token = COALESCE(?, refresh_token) WHERE provider = ?")
    .bind(t.access_token, now() + (t.expires_in ?? 3600) * 1000, t.refresh_token ?? null, provider)
    .run();
  return t.access_token!;
}

const LEASE_MS = 60_000;

/** 결과 화면이 상태를 불러올 때마다 불린다. 기다리는 작업이 있으면 조금 진행한다. */
export async function runPlaylistStep(env: PlaylistEnv, roomId: string): Promise<void> {
  const room = await env.DB.prepare("SELECT status FROM rooms WHERE id = ?").bind(roomId).first<{ status: string }>();
  if (room?.status !== "finished") return;
  const budget = { left: CALLS_PER_STEP };
  for (const provider of PROVIDERS) {
    if (budget.left <= 0) return;
    const t = now();
    const claim = await env.DB.prepare(
      "UPDATE room_playlists SET lease_until = ? WHERE room_id = ? AND provider = ? AND status = 'pending' AND lease_until < ?",
    )
      .bind(t + LEASE_MS, roomId, provider, t)
      .run();
    if (!claim.meta.changes) continue;
    const row = await env.DB.prepare("SELECT * FROM room_playlists WHERE room_id = ? AND provider = ?").bind(roomId, provider).first<JobRow>();
    if (!row) continue;
    const loadedKey = row.result_key;
    const items = JSON.parse(row.items) as JobItem[];
    let token: string | null = null;
    const ctx: StepContext = {
      budget,
      token: async () => (token ??= await accessToken(env, provider, budget)),
      onCreated: async (r) => {
        await env.DB.prepare("UPDATE room_playlists SET playlist_id = ?, url = ?, replace_id = ? WHERE room_id = ? AND provider = ? AND result_key = ?")
          .bind(r.playlist_id, r.url, r.replace_id, roomId, provider, loadedKey)
          .run();
      },
    };
    try {
      const done = await processJob(ctx, row, items);
      if (done) {
        row.status = "done";
        row.error = null;
      }
    } catch (err) {
      if (err instanceof OutOfBudget) {
        /* 다음에 이어서 */
      } else {
        row.status = "failed";
        row.error = err instanceof PlaylistError ? err.message : "플레이리스트를 만들다가 문제가 생겼어요. 다시 시도해 주세요.";
        if (!(err instanceof PlaylistError)) console.error(err);
      }
    }
    // 그사이 호스트가 결과를 바꿔 다시 만들기를 눌렀다면 덮어쓰지 않는다
    await env.DB.prepare(
      `UPDATE room_playlists SET status = ?, items = ?, playlist_id = ?, replace_id = ?, url = ?, error = ?, lease_until = 0, updated_at = ?
       WHERE room_id = ? AND provider = ? AND result_key = ?`,
    )
      .bind(row.status, JSON.stringify(items), row.playlist_id, row.replace_id, row.url, row.error, now(), roomId, provider, loadedKey)
      .run();
  }
}

/** 결과 화면에 보여 줄 모양으로 */
export function toView(row: JobRow & { lease_until?: number }, currentKey: string, isHost: boolean): PlaylistView {
  const items = JSON.parse(row.items) as JobItem[];
  return {
    provider: row.provider,
    status: row.status === "pending" ? "working" : row.status,
    url: row.status === "done" ? row.url : null,
    total: items.filter((i) => i.state !== "skip").length,
    added: items.filter((i) => i.state === "added").length,
    skipped: items.filter((i) => i.state === "skip").map((i) => ({ title: i.title, reason: i.reason ?? REASON.notFound })),
    error: isHost ? row.error : null,
    stale: row.result_key !== currentKey,
    isPublic: row.public === 1,
  };
}

// ---------------------------------------------------------------- 플레이리스트 이름과 설명

/**
 * 설명에 넣을 우승곡 제출자 이름. 본명 대신 닉네임으로 바꾸려면 "nickname"으로만 고치면 된다.
 * (플레이리스트는 기본이 비공개·일부 공개라 본명을 쓴다.)
 */
export const WINNER_SUBMITTER_NAME: "realName" | "nickname" = "realName";

function plain(value: string): string {
  return value.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
}

/** "방 이름 [2026년 11월]" — 끝난 날(한국 시간) 기준. 방 이름에 이미 연월이 있으면 그대로 쓴다. */
export function playlistTitle(roomTitle: string, finishedAt: number): string {
  if (/\d{2,4}\s*년\s*\d{1,2}\s*월/.test(roomTitle)) return plain(roomTitle);
  const d = new Date(finishedAt + 9 * 3600 * 1000);
  return `${plain(roomTitle)} [${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월]`;
}

/** "Winner : 가수 - 곡 (이름님)" */
export function winnerDescription(
  winner: { platform: "youtube" | "spotify"; title: string; artist: string | null },
  submitter: { realName: string | null; nickname: string },
): string {
  let song: string;
  if (winner.platform === "spotify") {
    song = winner.artist ? `${winner.artist} - ${winner.title}` : winner.title;
  } else {
    // 유튜브 제목은 보통 "가수 - 곡" 이라 그대로 쓰고, 아니면 채널 이름을 앞에 붙인다
    const t = cleanVideoTitle(winner.title) || winner.title;
    const artist = channelName(winner.artist);
    song = / - /.test(t) || !artist || squash(t).includes(squash(artist)) ? t : `${artist} - ${t}`;
  }
  const name = (WINNER_SUBMITTER_NAME === "realName" ? submitter.realName : null) || submitter.nickname;
  return Array.from(plain(`Winner : ${song} (${name}님)`)).slice(0, 300).join("");
}
