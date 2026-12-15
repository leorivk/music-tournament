import { useEffect, useState } from "react";
import type { RoomStatus, RoomSummary } from "../shared/types";
import { api, tokens } from "./api";
import { navigate } from "./router";

// 방 목록은 방 목록 화면과 PC 사이드바가 같이 쓴다. 한 번만 불러와서 나눠 쓴다.

export const STATUS_LABEL: Record<RoomStatus, string> = {
  collecting: "곡 모으는 중",
  revealed: "곡 공개",
  playing: "토너먼트 중",
  finished: "끝남",
};

let rooms: RoomSummary[] | null = null;
const listeners = new Set<(r: RoomSummary[] | null) => void>();
let timer: number | undefined;

export async function refreshRooms() {
  try {
    rooms = await api<RoomSummary[]>("/rooms");
    listeners.forEach((f) => f(rooms));
  } catch {
    /* 다음에 다시 */
  }
}

export function useRooms(): RoomSummary[] | null {
  const [value, setValue] = useState(rooms);
  useEffect(() => {
    listeners.add(setValue);
    if (listeners.size === 1) {
      refreshRooms();
      timer = window.setInterval(() => !document.hidden && refreshRooms(), 5000);
    }
    return () => {
      listeners.delete(setValue);
      if (!listeners.size) window.clearInterval(timer);
    };
  }, []);
  return value;
}

/** 새 방을 만들고 그 방으로 간다 */
export async function createRoom(title: string) {
  const res = await api<{ code: string; hostToken: string }>("/rooms", { body: { title } });
  tokens.setHost(res.code, res.hostToken);
  refreshRooms();
  navigate(`/r/${res.code}`);
}

/** 방마다 고정된 헤더 색 (스포티파이처럼 방마다 다른 그라데이션) */
export function roomHue(code: string): number {
  let h = 0;
  for (const c of code) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
