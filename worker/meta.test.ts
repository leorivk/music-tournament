import { afterEach, describe, expect, it, vi } from "vitest";
import { youtubeMeta } from "./meta";

function apiItem(extra: Record<string, unknown>, duration = "PT3M30S", live = "none") {
  return {
    items: [
      {
        snippet: { title: "t", channelTitle: "c", liveBroadcastContent: live },
        contentDetails: { duration },
        status: { embeddable: true, privacyStatus: "public" },
        ...extra,
      },
    ],
  };
}

function mockApi(body: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })));
}

afterEach(() => vi.unstubAllGlobals());

describe("youtubeMeta 라이브·아주 긴 영상", () => {
  it("24시간 방송(방송 정보는 있는데 끝난 시각 없음)은 거절한다", async () => {
    mockApi(apiItem({ liveStreamingDetails: { actualStartTime: "2022-07-12T00:00:00Z" } }, "P1407DT10H", "none"));
    await expect(youtubeMeta("jfKfPfyJRdk", "key")).rejects.toThrow("라이브 방송");
  });
  it("예정된 방송은 거절한다", async () => {
    mockApi(apiItem({ liveStreamingDetails: { scheduledStartTime: "2027-01-01T00:00:00Z" } }, "P0D", "upcoming"));
    await expect(youtubeMeta("aaaaaaaaaaa", "key")).rejects.toThrow("라이브 방송");
  });
  it("끝난 방송 다시보기는 받는다", async () => {
    mockApi(apiItem({ liveStreamingDetails: { actualStartTime: "2024-01-01T00:00:00Z", actualEndTime: "2024-01-01T01:00:00Z" } }, "PT1H"));
    await expect(youtubeMeta("aaaaaaaaaaa", "key")).resolves.toMatchObject({ durationSeconds: 3600 });
  });
  it("6시간 넘는 일반 영상은 거절한다", async () => {
    mockApi(apiItem({}, "PT10H"));
    await expect(youtubeMeta("aaaaaaaaaaa", "key")).rejects.toThrow("6시간");
  });
  it("보통 곡은 받는다", async () => {
    mockApi(apiItem({}));
    await expect(youtubeMeta("aaaaaaaaaaa", "key")).resolves.toMatchObject({ durationSeconds: 210 });
  });
});
