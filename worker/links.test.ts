import { describe, expect, it } from "vitest";
import { fmtLength, isSimilarTitle, MSG, parseLink, parseTime } from "./links";
import { parseIsoDuration } from "./meta";

describe("parseLink - youtube", () => {
  const id = "dQw4w9WgXcQ";
  it.each([
    [`https://www.youtube.com/watch?v=${id}`, 0],
    [`https://m.youtube.com/watch?v=${id}&feature=share`, 0],
    [`https://music.youtube.com/watch?v=${id}&si=abc`, 0],
    [`https://youtu.be/${id}?si=xyz&t=90`, 90],
    [`https://youtube.com/shorts/${id}`, 0],
    [`https://www.youtube.com/embed/${id}?start=45`, 45],
    [`https://www.youtube.com/watch?v=${id}&t=1m30s`, 90],
    [`https://www.youtube.com/watch?v=${id}&list=PL123`, 0],
    [`이 노래 들어봐 https://youtu.be/${id} 진짜 좋음`, 0],
    [`youtu.be/${id}`, 0],
  ])("%s", (input, start) => {
    expect(parseLink(input)).toEqual({ kind: "youtube", id, start });
  });

  it("재생목록은 거부", () => {
    expect(parseLink("https://www.youtube.com/playlist?list=PL123").kind).toBe("error");
  });
  it("채널은 거부", () => {
    expect(parseLink("https://www.youtube.com/@someone").kind).toBe("error");
  });
});

describe("parseLink - spotify", () => {
  const id = "4cOdK2wGLETKBW3PvgPWqT";
  it.each([
    `https://open.spotify.com/track/${id}`,
    `https://open.spotify.com/track/${id}?si=abcdef`,
    `https://open.spotify.com/intl-ko/track/${id}?si=abcdef`,
    `spotify:track:${id}`,
  ])("%s", (input) => {
    expect(parseLink(input)).toEqual({ kind: "spotify", id });
  });
  it("짧은 링크", () => {
    expect(parseLink("https://spotify.link/AbCdEf").kind).toBe("spotify-short");
  });
  it.each([
    "https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy",
    "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M",
    "https://open.spotify.com/episode/512ojhOuo1ktJprKbVcKyQ",
    "https://music.apple.com/kr/album/x/123",
    "https://www.melon.com/song/detail.htm?songId=1",
    "그냥 글자",
  ])("거부: %s", (input) => {
    expect(parseLink(input).kind).toBe("error");
  });
});

describe("helpers", () => {
  it("parseTime", () => {
    expect(parseTime("90")).toBe(90);
    expect(parseTime("1h2m3s")).toBe(3723);
    expect(parseTime("abc")).toBe(0);
  });
  it("parseIsoDuration", () => {
    expect(parseIsoDuration("PT3M33S")).toBe(213);
    expect(parseIsoDuration("PT1H")).toBe(3600);
  });
  it("isSimilarTitle", () => {
    expect(isSimilarTitle("NewJeans (뉴진스) 'Ditto' Official MV", "Ditto")).toBe(true);
    expect(isSimilarTitle("Hype Boy (Official MV)", "Hype Boy")).toBe(true);
    expect(isSimilarTitle("좋은 날 [MV]", "좋은 날")).toBe(true);
    expect(isSimilarTitle("Hype Boy", "Super Shy")).toBe(false);
  });
});

describe("유튜브 뮤직 앨범·재생목록·아티스트", () => {
  it("곡 하나를 넣어 달라고 안내한다", () => {
    expect(parseLink("https://music.youtube.com/browse/MPREb_abcdefghijk")).toEqual({ kind: "error", message: MSG.album });
    expect(parseLink("https://music.youtube.com/browse/VLPLabcdef")).toEqual({ kind: "error", message: MSG.playlist });
    expect(parseLink("https://music.youtube.com/channel/UCabcdef")).toEqual({ kind: "error", message: MSG.artist });
    expect(parseLink("https://www.youtube.com/@someone")).toEqual({ kind: "error", message: MSG.artist });
  });
});

describe("fmtLength", () => {
  it("한 시간이 넘으면 시간으로 보여 준다", () => {
    expect(fmtLength(20 * 60)).toBe("20분");
    expect(fmtLength(90 * 60)).toBe("1시간 30분");
    expect(fmtLength(2 * 3600)).toBe("2시간");
  });
});
