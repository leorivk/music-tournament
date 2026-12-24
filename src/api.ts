// 서버 API 호출과 기기에 저장하는 토큰
import { useEffect, useState } from "react";
import type { Profile } from "../shared/types";

/** 이만큼 기다려도 답이 없으면 그만 기다린다. 끝없이 도는 화면이 없게 한다 */
const WAIT_MS = 15_000;

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public data: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const hostKey = (code: string) => `mt:host:${code}`;
const partKey = (code: string) => `mt:part:${code}`;

export const tokens = {
  host: (code: string) => localStorage.getItem(hostKey(code)),
  setHost: (code: string, token: string) => localStorage.setItem(hostKey(code), token),
  clearHost: (code: string) => localStorage.removeItem(hostKey(code)),
  part: (code: string) => localStorage.getItem(partKey(code)),
  setPart: (code: string, token: string) => localStorage.setItem(partKey(code), token),
  clearPart: (code: string) => localStorage.removeItem(partKey(code)),
};

// 내 정보(본명·닉네임)는 이 기기에 저장해 두고 모든 요청에 붙인다.
const PROFILE_KEY = "mt:user";
const PROFILE_EVENT = "mt:profile";

export function getProfile(): Profile | null {
  try {
    const v = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? "null") as Profile | null;
    return v && v.token ? v : null;
  } catch {
    return null;
  }
}

export function setProfile(p: Profile | null) {
  if (p) localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
  else localStorage.removeItem(PROFILE_KEY);
  window.dispatchEvent(new Event(PROFILE_EVENT));
}

export function useProfile(): Profile | null {
  const [p, setP] = useState(getProfile);
  useEffect(() => {
    const on = () => setP(getProfile());
    window.addEventListener(PROFILE_EVENT, on);
    window.addEventListener("storage", on);
    return () => {
      window.removeEventListener(PROFILE_EVENT, on);
      window.removeEventListener("storage", on);
    };
  }, []);
  return p;
}

interface Options {
  method?: string;
  body?: unknown;
  /** 호스트 토큰을 붙일 방 코드 */
  host?: string;
  /** 참가자 토큰을 붙일 방 코드 */
  part?: string;
  /** 이 방의 호스트·참가자 토큰을 있는 대로 다 붙인다 */
  room?: string;
  /** 방금 만든 내 정보로 보낸다(아직 이 기기에 저장하기 전) */
  user?: string;
  /** 관리자 비밀번호 */
  admin?: string;
}

export async function api<T>(path: string, opts: Options = {}): Promise<T> {
  const headers: Record<string, string> = {};
  const profile = getProfile();
  const user = opts.user ?? profile?.token;
  if (user) headers["x-user-token"] = user;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.host) headers["x-host-token"] = tokens.host(opts.host) ?? "";
  if (opts.part) headers["x-participant-token"] = tokens.part(opts.part) ?? "";
  if (opts.admin !== undefined) headers["x-admin-password"] = opts.admin;
  if (opts.room) {
    const h = tokens.host(opts.room);
    const p = tokens.part(opts.room);
    if (h) headers["x-host-token"] = h;
    if (p) headers["x-participant-token"] = p;
  }
  let res: Response;
  let data: Record<string, unknown>;
  const stop = new AbortController();
  const timer = window.setTimeout(() => stop.abort(), WAIT_MS);
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: stop.signal,
    });
    data = (await res.json().catch((err) => {
      if (stop.signal.aborted) throw err;
      return {};
    })) as Record<string, unknown>;
  } catch {
    throw new ApiError(0, stop.signal.aborted ? "답이 늦어지고 있어요. 조금 뒤에 다시 눌러 주세요." : "인터넷이 끊겼어요. 연결을 확인하고 다시 눌러 주세요.");
  } finally {
    window.clearTimeout(timer);
  }
  if (res.status === 401 && profile && String(data.error ?? "").includes("본명")) setProfile(null); // 서버에 없는 정보면 다시 받는다
  if (!res.ok) throw new ApiError(res.status, String(data.error ?? "문제가 생겼어요. 조금 뒤에 다시 눌러 주세요."), data);
  return data as T;
}

export function hostLink(code: string): string {
  return `${location.origin}/h/${code}#k=${tokens.host(code) ?? ""}`;
}

export function inviteLink(code: string): string {
  return `${location.origin}/r/${code}`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    window.prompt("복사해서 쓰세요", text);
    return false;
  }
}

/** 폰처럼 메신저로 바로 보내는 창이 있는 기기인지. PC의 공유 창은 낯설어서 쓰지 않는다 */
export const SHARES = typeof navigator !== "undefined" && !!navigator.share && matchMedia("(pointer: coarse)").matches;

/** 링크를 보낸다. 보내는 창이 없거나 안 열리면 복사한다 */
export async function sendLink(title: string, url: string): Promise<"sent" | "copied" | "no"> {
  if (SHARES) {
    try {
      await navigator.share({ title, url });
      return "sent";
    } catch (err) {
      if ((err as Error).name === "AbortError") return "no";
    }
  }
  return (await copyText(url)) ? "copied" : "no";
}

export function fmtTime(sec: number | null | undefined): string {
  if (sec == null) return "";
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/** "1:30", "90", "1:02:03", "1분 30초" → 초 */
export function parseTimeInput(value: string): number | null {
  const v = value.trim();
  if (!v) return 0;
  // '1분 30초'라고 적은 것도 읽는다
  const said = /^(?:(\d+)\s*분)?\s*(?:(\d+)\s*초)?$/.exec(v);
  if (said) return Number(said[1] ?? 0) * 60 + Number(said[2] ?? 0);
  // '130'처럼 쌍점을 빼고 적은 것은 1:30으로 읽는다. 두 자리까지는 초
  if (/^\d{3,4}$/.test(v) && Number(v.slice(-2)) < 60) return Number(v.slice(0, -2)) * 60 + Number(v.slice(-2));
  if (/^\d+$/.test(v)) return Number(v);
  const parts = v.split(":");
  if (parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
  // 분·초 자리는 0~59만 (1:75 같은 값은 잘못 적은 것으로 본다)
  if (parts.slice(1).some((p) => p.length > 2 || Number(p) > 59)) return null;
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
}
