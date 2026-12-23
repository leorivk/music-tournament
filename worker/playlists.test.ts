import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanVideoTitle,
  playlistTitle,
  winnerDescription,
  makeItems,
  pickSpotifyTrack,
  pickYoutubeVideo,
  processJob,
  rankFinished,
  spotifyQueryFor,
  youtubeQueryFor,
  type JobItem,
  type JobRow,
  type RankEntry,
  type StepContext,
} from "./playlists";

describe("영상 제목 다듬기", () => {
  it("[MV], (Official Video) 같은 군더더기를 뺀다", () => {
    expect(cleanVideoTitle("[MV] IU(아이유) _ Love wins all")).toBe("IU(아이유) Love wins all");
    expect(cleanVideoTitle("NewJeans (뉴진스) 'Hype Boy' Official MV")).toBe("NewJeans (뉴진스) 'Hype Boy'");
    expect(cleanVideoTitle("Coldplay - Yellow (Official Video)")).toBe("Coldplay - Yellow");
    expect(cleanVideoTitle("BTS &#39;Dynamite&#39; 【4K】")).toBe("BTS 'Dynamite'");
  });

  it("검색어: 토픽 채널은 채널 이름을 붙인다", () => {
    expect(spotifyQueryFor({ title: "Hype Boy", artist: "NewJeans - Topic" })).toBe("NewJeans Hype Boy");
    expect(spotifyQueryFor({ title: "Coldplay - Yellow (Official Video)", artist: "Coldplay" })).toBe("Coldplay Yellow");
    expect(youtubeQueryFor({ title: "Love wins all (feat. X) - Remastered", artist: "IU, X" })).toBe("IU Love wins all");
  });
});

describe("다른 곳에서 낸 곡 찾기", () => {
  const iu = { uri: "spotify:track:iu", name: "Love wins all", artists: [{ name: "IU" }] };
  const cover = { uri: "spotify:track:cover", name: "Love wins all", artists: [{ name: "Someone Else" }] };

  it("유튜브 곡 → 스포티파이: 제목과 가수가 둘 다 맞는 곡을 고른다", () => {
    expect(pickSpotifyTrack({ title: "[MV] IU(아이유) _ Love wins all", artist: "1theK (원더케이)" }, [cover, iu])?.uri).toBe("spotify:track:iu");
  });

  it("토픽 채널은 채널 이름으로 가수를 맞춘다", () => {
    const hit = pickSpotifyTrack({ title: "Hype Boy", artist: "NewJeans - Topic" }, [
      { uri: "spotify:track:hb", name: "Hype Boy", artists: [{ name: "NewJeans" }] },
    ]);
    expect(hit?.uri).toBe("spotify:track:hb");
  });

  it("맞는 곡이 없으면 아무거나 넣지 않는다", () => {
    expect(pickSpotifyTrack({ title: "[MV] IU(아이유) _ Love wins all", artist: "1theK (원더케이)" }, [cover])).toBeNull();
    expect(pickSpotifyTrack({ title: "고양이 브이로그", artist: "냥냥" }, [iu])).toBeNull();
  });

  it("스포티파이 곡 → 유튜브: 커버·라이브는 건너뛰고 원곡 영상을 고른다", () => {
    const entry = { title: "Ditto", artist: "NewJeans" };
    const hit = pickYoutubeVideo(entry, [
      { videoId: "c1", title: "NewJeans - Ditto (Cover by 누구)", channelTitle: "커버채널" },
      { videoId: "l1", title: "NewJeans Ditto LIVE at 어딘가", channelTitle: "방송국" },
      { videoId: "ok", title: "NewJeans (뉴진스) &#39;Ditto&#39; Official MV (side A)", channelTitle: "HYBE LABELS" },
    ]);
    expect(hit?.videoId).toBe("ok");
  });

  it("곡 이름에 live가 들어 있으면 라이브 영상도 괜찮다", () => {
    const hit = pickYoutubeVideo({ title: "Yellow (Live in Buenos Aires)", artist: "Coldplay" }, [
      { videoId: "y", title: "Coldplay - Yellow (Live In Buenos Aires)", channelTitle: "Coldplay" },
    ]);
    expect(hit?.videoId).toBe("y");
  });

  it("가수가 안 맞으면 고르지 않는다", () => {
    expect(pickYoutubeVideo({ title: "Ditto", artist: "NewJeans" }, [{ videoId: "x", title: "Ditto", channelTitle: "다른가수" }])).toBeNull();
  });
});

describe("결과 순서", () => {
  it("우승, 준우승, 4강 순서로, 추첨에서 빠진 곡은 넣지 않는다", () => {
    const e = (id: string): RankEntry => ({ id, platform: "youtube", external_id: id, title: id, artist: null });
    const entries = ["a", "b", "c", "d", "x"].map(e);
    const matches = [
      { round: 0, idx: 0, entry_a: "a", entry_b: "b", winner: "b", is_bye: 0 },
      { round: 0, idx: 1, entry_a: "c", entry_b: "d", winner: "c", is_bye: 0 },
      { round: 1, idx: 0, entry_a: "b", entry_b: "c", winner: "c", is_bye: 0 },
    ];
    expect(rankFinished(entries, matches).map((x) => x.id)).toEqual(["c", "b", "a", "d"]);
  });
});

// ---------------------------------------------------------------- 만들기 작업 (가짜 서버)

type Handler = (url: URL, init: RequestInit) => Response | Promise<Response>;
function stubFetch(handler: Handler) {
  const calls: { method: string; url: URL; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    calls.push({ method: init.method ?? "GET", url, body: init.body ? JSON.parse(String(init.body)) : undefined });
    return handler(url, init);
  });
  return calls;
}
const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });

function job(provider: "spotify" | "youtube", items: JobItem[], extra: Partial<JobRow> = {}): JobRow {
  return {
    room_id: "r",
    provider,
    status: "pending",
    result_key: "k",
    public: 0,
    name: "음모론 · 테스트",
    description: "설명",
    items: JSON.stringify(items),
    playlist_id: null,
    replace_id: null,
    url: null,
    error: null,
    ...extra,
  };
}
function ctxWith(left: number, created: JobRow[] = []): StepContext {
  return { budget: { left }, token: async () => "TOKEN", onCreated: async (r) => void created.push({ ...r }) };
}

const SONGS: RankEntry[] = [
  { id: "1", platform: "spotify", external_id: "sp1", title: "Ditto", artist: "NewJeans" },
  { id: "2", platform: "youtube", external_id: "yt2", title: "[MV] IU(아이유) _ Love wins all", artist: "1theK (원더케이)" },
  { id: "3", platform: "youtube", external_id: "yt3", title: "고양이 브이로그", artist: "냥냥" },
];

afterEach(() => vi.unstubAllGlobals());

describe("스포티파이 플레이리스트 만들기", () => {
  it("찾고, 비공개로 만들고, 순서대로 한 번에 넣는다. 못 찾은 곡은 표시한다", async () => {
    const calls = stubFetch((url) => {
      if (url.pathname === "/v1/search") {
        const q = url.searchParams.get("q") ?? "";
        return ok({ tracks: { items: q.includes("Love wins all") ? [{ uri: "spotify:track:iu", name: "Love wins all", artists: [{ name: "IU" }] }] : [] } });
      }
      if (url.pathname === "/v1/me/playlists") return ok({ id: "PL1", external_urls: { spotify: "https://open.spotify.com/playlist/PL1" } });
      if (url.pathname === "/v1/playlists/PL1/items") return ok({ snapshot_id: "s" });
      return new Response("not found", { status: 404 });
    });
    const items = makeItems(SONGS);
    const row = job("spotify", items);
    const created: JobRow[] = [];
    expect(await processJob(ctxWith(30, created), row, items)).toBe(true);
    expect(row.url).toBe("https://open.spotify.com/playlist/PL1");
    expect(created).toHaveLength(1);
    const create = calls.find((c) => c.url.pathname === "/v1/me/playlists");
    expect(create?.body).toMatchObject({ name: "음모론 · 테스트", public: false });
    const add = calls.find((c) => c.url.pathname === "/v1/playlists/PL1/items");
    expect(add?.body).toEqual({ uris: ["spotify:track:sp1", "spotify:track:iu"] });
    expect(items.map((i) => i.state)).toEqual(["added", "added", "skip"]);
    // 같은 플랫폼 곡은 검색하지 않는다
    expect(calls.filter((c) => c.url.pathname === "/v1/search")).toHaveLength(2);
  });

  it("결과가 바뀌어 다시 만들면 예전 플레이리스트의 곡을 바꾸고 새로 만들지 않는다", async () => {
    const calls = stubFetch((url, init) => {
      if (url.pathname === "/v1/playlists/OLD/items" && init.method === "PUT") return ok({ snapshot_id: "s" });
      return new Response("unexpected", { status: 500 });
    });
    const items = makeItems([SONGS[0]]);
    const row = job("spotify", items, { replace_id: "OLD" });
    expect(await processJob(ctxWith(30), row, items)).toBe(true);
    expect(row.playlist_id).toBe("OLD");
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(["PUT /v1/playlists/OLD/items"]);
  });

  it("검색에 market=from_token을 쓰지 않는다(개인용 앱은 403)", async () => {
    const calls = stubFetch((url) => {
      if (url.pathname === "/v1/search") {
        if (url.searchParams.get("market") === "from_token") {
          return new Response(JSON.stringify({ error: { status: 403, message: "Insufficient client scope" } }), { status: 403 });
        }
        return ok({ tracks: { items: [{ uri: "spotify:track:iu", name: "Love wins all", artists: [{ name: "IU" }] }] } });
      }
      if (url.pathname === "/v1/me/playlists") return ok({ id: "PL1" });
      return ok({ snapshot_id: "s" });
    });
    const items = makeItems([SONGS[0], SONGS[1]]);
    expect(await processJob(ctxWith(30), job("spotify", items), items)).toBe(true);
    expect(items.map((i) => i.state)).toEqual(["added", "added"]);
    expect(calls.find((c) => c.url.pathname === "/v1/search")?.url.searchParams.has("market")).toBe(false);
  });

  it("403이면 스포티파이가 말한 실제 이유를 알려 준다", async () => {
    const reasons: [string, RegExp][] = [
      [JSON.stringify({ error: { status: 403, message: "Insufficient client scope" } }), /권한이 없어요/],
      ["Check settings on https://developer.spotify.com/dashboard, the user may not be registered.", /User Management/],
      [JSON.stringify({ error: { status: 403, message: "Active premium subscription required for the owner of the app." } }), /프리미엄/],
      [JSON.stringify({ error: { status: 403, message: "Something new" } }), /거절했어요\(403: Something new\)/],
      ["{}", /거절했어요\(403\)/],
    ];
    for (const [body, expected] of reasons) {
      stubFetch(() => new Response(body, { status: 403 }));
      const items = makeItems([SONGS[1]]);
      await expect(processJob(ctxWith(30), job("spotify", items), items)).rejects.toThrow(expected);
      // 다시 시도하면 이어서 찾을 수 있게 남겨 둔다
      expect(items[0].state).toBe("todo");
    }
  });

  it("한 곡 찾기가 실패하면 그 곡만 빼고 만든다", async () => {
    stubFetch((url) => {
      if (url.pathname === "/v1/search") {
        if ((url.searchParams.get("q") ?? "").includes("고양이")) return new Response("oops", { status: 502 });
        return ok({ tracks: { items: [{ uri: "spotify:track:iu", name: "Love wins all", artists: [{ name: "IU" }] }] } });
      }
      if (url.pathname === "/v1/me/playlists") return ok({ id: "PL1" });
      return ok({ snapshot_id: "s" });
    });
    const items = makeItems(SONGS);
    expect(await processJob(ctxWith(30), job("spotify", items), items)).toBe(true);
    expect(items.map((i) => i.state)).toEqual(["added", "added", "skip"]);
    expect(items[2].reason).toMatch(/오류/);
  });

  it("찾기가 계속 실패하면 멈추고, 다시 시도하면 처음부터 찾는다", async () => {
    const calls = stubFetch(() => new Response("oops", { status: 503 }));
    const items = makeItems([SONGS[0], ...["a", "b", "c", "d"].map((id) => ({ ...SONGS[1], id }))]);
    await expect(processJob(ctxWith(30), job("spotify", items), items)).rejects.toThrow(/계속 실패/);
    expect(items.map((i) => i.state)).toEqual(["matched", "todo", "todo", "todo", "todo"]);
    expect(calls).toHaveLength(3);
  });

  it("넣을 곡이 하나도 없으면 빈 플레이리스트를 만들지 않는다", async () => {
    const calls = stubFetch(() => ok({ tracks: { items: [] } }));
    const items = makeItems([SONGS[2]]);
    await expect(processJob(ctxWith(30), job("spotify", items), items)).rejects.toThrow(/하나도/);
    expect(calls.some((c) => c.url.pathname === "/v1/me/playlists")).toBe(false);
  });
});

describe("유튜브 재생목록 만들기", () => {
  function youtubeServer() {
    return stubFetch((url) => {
      if (url.pathname === "/youtube/v3/search") {
        return ok({ items: [{ id: { videoId: "ditto" }, snippet: { title: "NewJeans (뉴진스) 'Ditto' Official MV", channelTitle: "HYBE LABELS" } }] });
      }
      if (url.pathname === "/youtube/v3/playlists") return ok({ id: "YPL" });
      if (url.pathname === "/youtube/v3/playlistItems") return ok({ id: "item" });
      return new Response("not found", { status: 404 });
    });
  }

  it("한도가 차면 멈췄다가 이어서 하고, 재생목록은 한 번만 만든다", async () => {
    const calls = youtubeServer();
    const items = makeItems(SONGS);
    const row = job("youtube", items);
    // 검색 1 + 만들기 1 + 넣기 1 = 3번에서 멈춘다
    expect(await processJob(ctxWith(3), row, items)).toBe(false);
    expect(row.playlist_id).toBe("YPL");
    expect(await processJob(ctxWith(30), row, items)).toBe(true);
    expect(calls.filter((c) => c.url.pathname === "/youtube/v3/playlists")).toHaveLength(1);
    const added = calls.filter((c) => c.url.pathname === "/youtube/v3/playlistItems").map((c) => (c.body as { snippet: { resourceId: { videoId: string } } }).snippet.resourceId.videoId);
    expect(added).toEqual(["ditto", "yt2", "yt3"]);
    expect(row.url).toBe("https://music.youtube.com/playlist?list=YPL");
    const create = calls.find((c) => c.url.pathname === "/youtube/v3/playlists");
    expect(create?.body).toMatchObject({ status: { privacyStatus: "unlisted" } });
  });

  it("지워진 영상은 건너뛰고 나머지는 넣는다", async () => {
    stubFetch((url, init) => {
      if (url.pathname === "/youtube/v3/playlists") return ok({ id: "YPL" });
      if (url.pathname === "/youtube/v3/playlistItems") {
        const body = JSON.parse(String(init.body));
        if (body.snippet.resourceId.videoId === "yt3") return new Response(JSON.stringify({ error: { errors: [{ reason: "videoNotFound" }] } }), { status: 404 });
        return ok({ id: "item" });
      }
      return new Response("x", { status: 500 });
    });
    const items = makeItems([SONGS[1], SONGS[2]]);
    expect(await processJob(ctxWith(30), job("youtube", items), items)).toBe(true);
    expect(items.map((i) => i.state)).toEqual(["added", "skip"]);
  });

  it("하루 사용량을 다 쓰면 알아듣게 실패한다", async () => {
    stubFetch(() => new Response(JSON.stringify({ error: { errors: [{ reason: "quotaExceeded" }] } }), { status: 403 }));
    const items = makeItems([SONGS[0]]);
    await expect(processJob(ctxWith(30), job("youtube", items), items)).rejects.toThrow(/사용량/);
  });
});

describe("플레이리스트 이름과 설명", () => {
  it("끝난 달을 한국 시간으로 붙인다", () => {
    // 2026-11-30 15:30 UTC = 12월 1일 00:30 KST
    expect(playlistTitle("음모론 이상형월드컵", Date.UTC(2026, 10, 30, 15, 30))).toBe("음모론 이상형월드컵 [2026년 12월]");
    expect(playlistTitle("음모론 이상형월드컵", Date.UTC(2026, 10, 15))).toBe("음모론 이상형월드컵 [2026년 11월]");
  });
  it("방 이름에 이미 연월이 있으면 또 붙이지 않는다", () => {
    const dec = Date.UTC(2026, 11, 23, 11);
    expect(playlistTitle("음모론 [2026년 12월]", dec)).toBe("음모론 [2026년 12월]");
    expect(playlistTitle("26년 12월 음모론", dec)).toBe("26년 12월 음모론");
    expect(playlistTitle("12월 음모론", dec)).toBe("12월 음모론 [2026년 12월]");
  });
  it("스포티파이 곡은 가수 - 곡, 본명을 쓴다", () => {
    expect(
      winnerDescription({ platform: "spotify", title: "Never Never", artist: "SBTRKT" }, { realName: "김연진", nickname: "yj" }),
    ).toBe("Winner : SBTRKT - Never Never (김연진님)");
  });
  it("유튜브 제목의 군더더기를 빼고, 가수가 없으면 채널 이름을 붙인다", () => {
    expect(
      winnerDescription({ platform: "youtube", title: "SBTRKT - Never Never (Official Video)", artist: "SBTRKT" }, { realName: "김연진", nickname: "yj" }),
    ).toBe("Winner : SBTRKT - Never Never (김연진님)");
    expect(
      winnerDescription({ platform: "youtube", title: "Never Never", artist: "SBTRKT - Topic" }, { realName: null, nickname: "yj" }),
    ).toBe("Winner : SBTRKT - Never Never (yj님)");
  });
});
