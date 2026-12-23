// 화면 확인용 가짜 자료. claude/preview-unslop 가지에만 있고 main에는 올리지 않는다.
// /r/MOCK22?mock=collecting|full|revealed|playing|watch|finished|finishedsp|guest , /?mock=home|empty|welcome
import { roundLabels } from "../worker/bracket";
import type { MatchView, RoomState, RoomSummary, Song } from "../shared/types";

const mode = new URLSearchParams(location.search).get("mock") ?? "home";
const yt = (id: string, v: string, title: string, artist: string, d: number, start = 0): Song => ({ id, platform: "youtube", externalId: v, title, artist, thumbnail: `https://i.ytimg.com/vi/${v}/hqdefault.jpg`, startSeconds: start, durationSeconds: d });
const sp = (id: string, v: string, title: string, artist: string, d: number, thumbnail: string | null): Song => ({ id, platform: "spotify", externalId: v, title, artist, thumbnail, startSeconds: 0, durationSeconds: d });
const S: Song[] = [
  yt("s1", "dQw4w9WgXcQ", "Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)", "Rick Astley", 214, 43),
  sp("s2", "7qiZfU4dY1lWllzX7mPBI3", "Shape of You", "Ed Sheeran", 233, "https://i.scdn.co/image/ab67616d0000b273ba5db46f4b838ef6027e6f96"),
  yt("s3", "kJQP7kiw5Fk", "Luis Fonsi - Despacito ft. Daddy Yankee", "LuisFonsiVEVO", 282),
  yt("s4", "9bZkp7q19f0", "PSY - GANGNAM STYLE(강남스타일) M/V", "officialpsy", 253),
  yt("s5", "60ItHLz5WEA", "Alan Walker - Faded", "Alan Walker", 213),
  yt("s6", "fJ9rUzIMcZQ", "Queen – Bohemian Rhapsody (Official Video Remastered)", "Queen Official", 360),
  yt("s7", "d9IxdwEFk1c", "[MV] IU(아이유) _ Palette(팔레트) (Feat. G-DRAGON)", "1theK (원더케이)", 217),
  sp("s8", "003vvx7Niy0yvhvHt4a68B", "Mr. Brightside", "The Killers", 222, null),
];
const names = ["진행자", "민트초코", "새벽라디오", "LP수집가"];
let status = ({ revealed: "revealed", playing: "playing", watch: "playing", finished: "finished", finishedsp: "finished" }[mode] ?? "collecting") as RoomState["room"]["status"];
let show = false;
let songs = S.slice();
let mine: Song[] = mode === "full" ? [S[0], S[1]] : [S[0]];
let matches: (MatchView & { seq?: number })[] = [];
let seq = 0;
const isHost = mode !== "watch" && mode !== "guest";
function begin() {
  matches = [];
  let id = 1;
  for (let r = 0, n = 4; n >= 1; r++, n /= 2) for (let i = 0; i < n; i++) matches.push({ id: id++, round: r, idx: i, a: r ? null : songs[i * 2].id, b: r ? null : songs[i * 2 + 1].id, winner: null, isBye: false });
}
function decide(m: (typeof matches)[0], side: "a" | "b") {
  m.winner = m[side];
  m.seq = ++seq;
  const next = matches.find((x) => x.round === m.round + 1 && x.idx === Math.floor(m.idx / 2));
  if (next) next[m.idx % 2 ? "b" : "a"] = m.winner;
  else status = "finished";
}
const cur = () => matches.find((m) => !m.winner && m.a && m.b);
if (status === "playing" || status === "finished") begin();
if (mode === "watch") decide(cur()!, "a");
if (status === "finished") {
  const win = mode === "finishedsp" ? "s2" : "s5";
  for (let m = cur(); m; m = cur()) decide(m, m.b === win ? "b" : "a");
}
function state(): RoomState {
  const labels = roundLabels(8, false);
  const rv = status !== "collecting";
  const reached: Record<string, string> = {};
  for (const s of songs) {
    const best = Math.max(...matches.filter((m) => m.a === s.id || m.b === s.id).map((m) => m.round));
    reached[s.id] = matches[matches.length - 1]?.winner === s.id ? "우승" : best === 2 ? "준우승" : labels[best];
  }
  return {
    room: { code: "MOCK22", title: "퇴근길에 듣는 노래", perPerson: 2, maxSize: 16, clipSeconds: 30, showSubmitters: show, status, participantCount: 4, entryCount: rv ? songs.length : 6 },
    isHost, isOwner: isHost, canDelete: isHost,
    me: mode === "guest" ? null : { nickname: names[isHost ? 0 : 1], entries: mine },
    participants: names.map((n, i) => ({ id: isHost ? `p${i}` : null, nickname: n, realName: isHost ? `회원${i + 1}` : null, count: [mine.length, 2, 1, 0][i], role: i ? null : "creator" })),
    songs: rv ? songs.map((s, i) => (show ? { ...s, submitter: names[i % 4] } : s)) : null,
    bracket: matches.length ? { bracketSize: 8, roundLabels: labels, matches, currentMatchId: cur()?.id ?? null, progress: labels.map((label, r) => { const x = matches.filter((m) => m.round === r); return { label, done: x.filter((m) => m.winner).length, total: x.length }; }), champion: matches[matches.length - 1].winner, lastWinner: [...matches].filter((m) => m.seq).sort((x, y) => y.seq! - x.seq!)[0]?.winner ?? null, reached: status === "finished" ? reached : null } : null,
    canReopen: status === "revealed", playlists: lists, playlistOptions: isHost ? { spotify: "ready", youtube: "ready" } : null,
    ...({ hosts: [{ id: null, nickname: names[0], creator: true, joined: true }] } as object),
  } as RoomState;
}
let lists: RoomState["playlists"] = [];
const room = (code: string, title: string, st: RoomSummary["status"], cover: string | null, host: string, isH = false): RoomSummary => ({ code, title, status: st, hostName: host, participantCount: 4, entryCount: 8, joined: isH, isHost: isH, cohost: false, createdAt: 1, cover });
const rooms = (): RoomSummary[] => mode === "empty" ? [] : [
  room("MOCK22", "퇴근길에 듣는 노래", status, status === "collecting" ? null : S[4].thumbnail, "진행자", true),
  room("AAAA22", "겨울에 듣는 노래", "collecting", null, "민트초코"), room("BBBB33", "2026년에 가장 많이 들은 곡", "collecting", null, "새벽라디오"),
  room("CCCC44", "드라이브", "revealed", S[1].thumbnail, "LP수집가"), room("DDDD55", "여름 끝", "finished", S[0].thumbnail, "민트초코"), room("EEEE66", "새벽 감성", "finished", null, "새벽라디오")];

localStorage.clear();
sessionStorage.clear();
if (mode !== "welcome") localStorage.setItem("mt:user", JSON.stringify({ token: "mock", realName: "본명표시", nickname: "진행자" }));
if (isHost) localStorage.setItem("mt:host:MOCK22", "mock");
window.fetch = async (input, o) => {
  const url = String(input), m = o?.method ?? (o?.body ? "POST" : "GET");
  const body = o?.body ? JSON.parse(String(o.body)) : {};
  let d: unknown = null;
  if (/\/rooms$/.test(url)) d = rooms();
  else if (/\/preview$/.test(url)) d = { ...S[2], needsConfirm: null, warnings: ["비슷한 제목의 곡이 이미 있어요."] };
  else {
    if (/\/reveal$/.test(url)) status = "revealed";
    else if (/\/reopen$/.test(url)) status = "collecting";
    else if (/\/start$/.test(url)) { status = "playing"; songs = S.slice(); begin(); }
    else if (/\/matches\/(\d+)$/.test(url)) decide(matches.find((x) => x.id === Number(url.split("/").pop()))!, body.side);
    else if (/\/undo$/.test(url)) { const l = matches.filter((x) => x.seq).sort((x, y) => y.seq! - x.seq!)[0]; if (l) { l.winner = null; l.seq = 0; const nx = matches.find((x) => x.round === l.round + 1 && x.idx === Math.floor(l.idx / 2)); if (nx) nx[l.idx % 2 ? "b" : "a"] = null; status = "playing"; } }
    else if (/\/playlists$/.test(url)) lists = [...lists, ...body.providers.map((p: "spotify" | "youtube") => ({ provider: p, status: "done", url: "https://example.com", total: 8, added: 7, skipped: [{ title: "Mr. Brightside", reason: "못 찾음" }], error: null, stale: false, isPublic: !!body.spotifyPublic }))];
    else if (/\/entries\//.test(url) && m === "DELETE") { const id = url.split("/").pop(); songs = songs.filter((s) => s.id !== id); mine = mine.filter((s) => s.id !== id); }
    else if (/\/entries$/.test(url)) mine = [...mine, S[2]];
    else if (m === "PATCH" && "showSubmitters" in body) show = body.showSubmitters;
    d = state();
  }
  return new Response(JSON.stringify(d), { status: 200, headers: { "content-type": "application/json" } });
};
