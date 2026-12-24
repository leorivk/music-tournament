import { useEffect, useState } from "react";
import { THEME_NAME } from "../shared/theme";
import type { RoomMode, RoomStatus, RoomSummary } from "../shared/types";
import { api, tokens } from "./api";
import { reported, useRetry } from "./net";
import { navigate } from "./router";

// 방 목록은 방 목록 화면과 PC 사이드바가 같이 쓴다. 한 번만 불러와서 나눠 쓴다.

const STATUS_LABEL: Record<RoomMode, Record<RoomStatus, string>> = {
  tournament: { collecting: "곡 모으는 중", revealed: "곡 공개", playing: "토너먼트 중", finished: "끝남" },
  theme: { collecting: "모이는 중", revealed: "모이는 중", playing: `${THEME_NAME} 중`, finished: "끝남" },
};
export const statusLabel = (r: { mode?: RoomMode; status: RoomStatus }) => STATUS_LABEL[r.mode ?? "tournament"][r.status];

// 지난번에 받은 방 목록을 이 기기에 두고, 화면을 열면 그걸 먼저 그린 뒤 새로 받는다.
const CACHE_KEY = "mt:rooms";

function readCache(): RoomSummary[] | null {
  try {
    const v = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null");
    return Array.isArray(v) ? (v as RoomSummary[]) : null;
  } catch {
    return null;
  }
}

let rooms: RoomSummary[] | null = readCache();
// 이 탭에서 지운 방. 지우기 전에 떠난 요청이 늦게 돌아와도 목록에 다시 나타나지 않게 한다.
const deleted = new Set<string>();
const listeners = new Set<(r: RoomSummary[] | null) => void>();
let timer: number | undefined;
let failed = false;
/** 방 목록을 한 번도 못 받았고, 방금 부른 것도 안 됐다 */
export const roomsFailed = () => failed && rooms === null;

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
  try {
    const pre = takePreloaded("rooms");
    publish((pre && (await pre)) || (await api<RoomSummary[]>("/rooms")));
    reported(true);
  } catch {
    // 다음에 다시 부른다. 한 번도 못 받았으면 화면이 까닭과 다시 부르는 버튼을 보여 준다
    failed = true;
    listeners.forEach((f) => f(rooms));
    reported(false);
  }
}

function publish(next: RoomSummary[]) {
  failed = false;
  rooms = next.filter((r) => !deleted.has(r.code));
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(rooms));
  } catch {
    /* 저장 공간이 없으면 그냥 넘어간다 */
  }
  listeners.forEach((f) => f(rooms));
}

/** 방 목록에 이 방이 있으면 미리 그릴 때 쓴다 */
export function cachedRoom(code: string): RoomSummary | undefined {
  return rooms?.find((r) => r.code === code);
}

export function useRooms(): RoomSummary[] | null {
  const [value, setValue] = useState(rooms);
  const [, redraw] = useState(0);
  useRetry(refreshRooms);
  useEffect(() => {
    const on = (r: RoomSummary[] | null) => {
      setValue(r);
      redraw((n) => n + 1);
    };
    listeners.add(on);
    if (listeners.size === 1) {
      refreshRooms();
      timer = window.setInterval(() => !document.hidden && refreshRooms(), 5000);
    }
    return () => {
      listeners.delete(on);
      if (!listeners.size) window.clearInterval(timer);
    };
  }, []);
  return value;
}

/** 방금 만든 방. 그 방 화면이 뜨면 방 이름으로 포커스를 옮긴다. */
export let justCreated: string | null = null;
export function clearJustCreated() {
  justCreated = null;
}

/** 새 방을 만들고 그 방으로 간다 */
export async function createRoom(title: string, mode: RoomMode) {
  const res = await api<{ code: string; hostToken: string }>("/rooms", { body: { title, mode } });
  tokens.setHost(res.code, res.hostToken);
  justCreated = res.code;
  refreshRooms();
  navigate(`/r/${res.code}`);
}

export const isDeleted = (code: string) => deleted.has(code);

/** 방을 지운 뒤 방 목록 화면에 한 번 띄울 알림 */
export let homeNotice = "";
export function clearHomeNotice() {
  homeNotice = "";
}

/** 내가 만든 방을 지우고 방 목록으로 간다. 이 기기에 남은 그 방의 흔적도 지운다. */
export async function deleteRoom(code: string, title: string, confirmTitle: string) {
  await api(`/rooms/${code}`, { method: "DELETE", body: { confirmTitle }, room: code });
  deleted.add(code);
  tokens.clearHost(code);
  tokens.clearPart(code);
  for (const key of Object.keys(sessionStorage)) if (key.startsWith(`mt:state:${code}:`)) sessionStorage.removeItem(key);
  publish(rooms ?? []);
  homeNotice = `'${title}' 방을 지웠어요`;
  navigate("/", true);
}
