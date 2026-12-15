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

// 지난번에 받은 방 목록을 이 기기에 두고, 화면을 열면 그걸 먼저 그린 뒤 새로 받는다.
const CACHE_KEY = "mt:rooms";
// 맛보기(?preview=0,1,3…): 실제 DB를 건드리지 않고 방 개수별 화면을 확인할 때만 쓴다.
const PREVIEW = new URLSearchParams(location.search).get("preview");

function readCache(): RoomSummary[] | null {
  try {
    const v = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null");
    return Array.isArray(v) ? (v as RoomSummary[]) : null;
  } catch {
    return null;
  }
}

function previewRooms(n: number): RoomSummary[] {
  const names = ["2026년에 가장 많이 들은 곡", "겨울에 듣는 노래", "드라이브 플리", "노동요 월드컵", "새벽 감성", "여름 끝 노래"];
  const statuses: RoomSummary["status"][] = ["collecting", "revealed", "playing", "finished", "finished", "collecting"];
  return Array.from({ length: n }, (_, i) => ({
    code: ["K3PX7Q", "B8ZT2M", "R5WN4C", "H2QV9D", "T7JL3F", "M4XK8P"][i % 6] + (i >= 6 ? i : ""),
    title: names[i % names.length],
    status: statuses[i % statuses.length],
    hostName: i % 2 ? "친구" : "나",
    participantCount: 3 + i,
    entryCount: statuses[i % statuses.length] === "collecting" ? i : 8,
    joined: i % 3 === 0,
    isHost: i === 0,
    createdAt: Date.now() - i * 3600_000,
    cover: null,
  }));
}

let rooms: RoomSummary[] | null = PREVIEW !== null ? previewRooms(Number(PREVIEW) || 0) : readCache();
const listeners = new Set<(r: RoomSummary[] | null) => void>();
let timer: number | undefined;

type Preloaded = { rooms?: Promise<RoomSummary[] | null>; state?: { code: string; p: Promise<unknown> } };
/** index.html이 자바스크립트를 받는 동안 미리 보내 둔 요청 */
export function takePreloaded<K extends keyof Preloaded>(key: K): Preloaded[K] {
  const pre = (window as unknown as { __mtPre?: Preloaded }).__mtPre;
  if (!pre) return undefined;
  const v = pre[key];
  delete pre[key];
  return v;
}

export async function refreshRooms() {
  if (PREVIEW !== null) return;
  try {
    const pre = takePreloaded("rooms");
    rooms = (pre && (await pre)) || (await api<RoomSummary[]>("/rooms"));
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(rooms));
    } catch {
      /* 저장 공간이 없으면 그냥 넘어간다 */
    }
    listeners.forEach((f) => f(rooms));
  } catch {
    /* 다음에 다시 */
  }
}

/** 방 목록에 이 방이 있으면 미리 그릴 때 쓴다 */
export function cachedRoom(code: string): RoomSummary | undefined {
  return rooms?.find((r) => r.code === code);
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
