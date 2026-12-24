import { expect, test } from "vitest";
import { qrMatrix } from "./qr";

const draw = (t: string) => qrMatrix(t)!.map((r) => r.map((x) => (x ? "#" : ".")).join("")).join("\n");

test("짧은 글의 QR 코드 (다른 프로그램으로 읽어 확인한 그림)", () => {
  expect(draw("hi")).toMatchSnapshot();
});
test("방 주소 길이에 맞는 크기를 고르고, 너무 길면 그리지 않는다", () => {
  expect(qrMatrix("https://music-tournament.example.workers.dev/r/ABC123")!.length).toBe(33);
  expect(qrMatrix("x".repeat(106))!.length).toBe(41);
  expect(qrMatrix("x".repeat(107))).toBeNull();
});
