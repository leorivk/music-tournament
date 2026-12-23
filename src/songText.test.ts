import { describe, expect, it } from "vitest";
import { songText, tidySong } from "./songText";

const cases: [string, string | null, string, string | null][] = [
  // 군더더기 빼고 가수와 제목 나누기
  ["Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster)", "Rick Astley", "Never Gonna Give You Up", "Rick Astley"],
  ["Luis Fonsi - Despacito ft. Daddy Yankee", "LuisFonsiVEVO", "Despacito ft. Daddy Yankee", "Luis Fonsi"],
  ["PSY - GANGNAM STYLE(강남스타일) M/V", "officialpsy", "GANGNAM STYLE(강남스타일)", "PSY"],
  ["Queen – Bohemian Rhapsody (Official Video Remastered)", "Queen Official", "Bohemian Rhapsody", "Queen"],
  ["Alan Walker - Faded", "Alan Walker", "Faded", "Alan Walker"],
  ["아이유(IU) - 밤편지", "이지금 [IU Official]", "밤편지", "아이유(IU)"],
  ["Beatles - Help! [Official Music Video]", "The Beatles", "Help!", "Beatles"],
  ["Coldplay - Yellow (Official Video)", "Coldplay", "Yellow", "Coldplay"],
  // 거꾸로 적힌 제목
  ["Yellow - Coldplay", "Coldplay", "Yellow", "Coldplay"],
  // 자동으로 만들어진 채널
  ["Hype Boy", "NewJeans - Topic", "Hype Boy", "NewJeans"],
  // 채널이 가수가 아니면 나누지 않는다
  ["[MV] IU(아이유) _ Palette(팔레트) (Feat. G-DRAGON)", "1theK (원더케이)", "IU(아이유) _ Palette(팔레트) (Feat. G-DRAGON)", "1theK (원더케이)"],
  ["aespa 에스파 'Supernova' MV", "SMTOWN", "aespa 에스파 'Supernova'", "SMTOWN"],
  ["Adele - Hello (cover by Someone)", "Someone", "Adele - Hello (cover by Someone)", "Someone"],
  ["Oasis - Wonderwall", "music lover 99", "Oasis - Wonderwall", "music lover 99"],
  // 뜻이 있는 괄호는 남긴다
  ["Radiohead - Creep (Live)", "Radiohead", "Creep (Live)", "Radiohead"],
  ["Sigur Rós - ( )", "Sigur Rós", "( )", "Sigur Rós"],
  ["TOTO - Africa (Remastered 2020)", "TOTO", "Africa (Remastered 2020)", "TOTO"],
  ["Song Title (Acoustic Video)", "Band", "Song Title (Acoustic Video)", "Band"],
  // 군더더기처럼 생긴 진짜 제목
  ["Video", "India Arie", "Video", "India Arie"],
  ["Madonna - Music", "Madonna", "Music", "Madonna"],
  ["(MV)", "X", "(MV)", "X"],
  ["Official Video", "X", "Official Video", "X"],
  ["Jay-Z - 99 Problems", "JayZVEVO", "99 Problems", "Jay-Z"],
  ["가수 없는 제목", null, "가수 없는 제목", null],
  ["10cm - 폰서트 [가사/Lyrics]", "다른채널", "10cm - 폰서트 [가사/Lyrics]", "다른채널"],
  ["잔나비 - 주저하는 연인들을 위해 [가사]", "잔나비", "주저하는 연인들을 위해", "잔나비"],
  ["DEMV", "x", "DEMV", "x"],
];

describe("화면에 보여 줄 곡 제목", () => {
  it.each(cases)("%s / %s", (title, artist, t, a) => {
    expect(songText({ title, artist })).toEqual({ title: t, artist: a });
  });
  it("두 번 다듬어도 같다", () => {
    for (const [title, artist] of cases) {
      const once = songText({ title, artist });
      expect(songText(once).title).toBe(once.title);
    }
  });
  it("스포티파이 제목은 그대로 둔다", () => {
    const s = { platform: "spotify" as const, title: "Hello - Official Video", artist: "A" };
    expect(tidySong(s)).toBe(s);
  });
});
