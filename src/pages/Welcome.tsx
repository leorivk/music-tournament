import { useCallback, useEffect, useRef, useState } from "react";
import type { Profile, RoomState } from "../../shared/types";
import { api, ApiError, setProfile } from "../api";
import { CannotOpen, SlowNote } from "../components/States";
import { reported, useRetry } from "../net";
import { takePreloaded } from "../rooms";
import { writeStateCache } from "./Room";
import "./welcome.css";

/** 참가 링크로 온 방. none은 링크 없이 온 것이거나 지워진 방, lost는 연결이 안 돼 아직 모르는 것 */
type Invite = "loading" | "none" | "lost" | RoomState;

function useInvite(code?: string): Invite {
  const [invite, setInvite] = useState<Invite>(code ? "loading" : "none");
  const load = useCallback(async () => {
    if (!code) return;
    try {
      const pre = takePreloaded("state");
      const early = pre && pre.code === code ? ((await pre.p) as RoomState | null) : null;
      const s = early ?? (await api<RoomState>(`/rooms/${code}/state`));
      setInvite(s);
      reported(true);
    } catch (err) {
      const missing = err instanceof ApiError && err.status === 404;
      setInvite((v) => (missing ? "none" : typeof v === "string" ? "lost" : v));
    }
  }, [code]);
  useEffect(() => void load(), [load]);
  useRetry(load);
  useEffect(() => {
    if (invite !== "lost") return;
    const timer = window.setInterval(load, 3000);
    return () => window.clearInterval(timer);
  }, [invite, load]);
  return invite;
}

/** 지금 이 방에 들어가면 바로 참가할 수 있는지. 토너먼트는 곡을 모으는 동안만, 주제 선곡은 끝나기 전까지 */
const joinable = (s: RoomState) => (s.theme ? s.room.status !== "finished" : s.room.status === "collecting");

const sameName = (a: string, b: string) => !!a && a.trim().toLowerCase() === b.trim().toLowerCase();

// 처음 한 번: 본명과 닉네임. 참가 링크로 왔으면 이름을 적고 바로 그 방에 들어간다
export default function Welcome({ code }: { code?: string }) {
  const [realName, setRealName] = useState("");
  const [nickname, setNickname] = useState("");
  const [busy, setBusy] = useState(false);
  // 칸 바로 아래에 무엇이 빠졌는지 적는다
  const [tried, setTried] = useState(false);
  const [error, setError] = useState("");
  // 이 방에서 이미 쓰는 닉네임이라 못 들어간 이름
  const [taken, setTaken] = useState("");
  // 내 정보는 만들었는데 방에는 못 들어간 상태. 이름을 고치면 새로 만들지 않고 이것을 고친다
  const made = useRef<Profile | null>(null);
  const realRef = useRef<HTMLInputElement>(null);
  const nickRef = useRef<HTMLInputElement>(null);
  const found = useInvite(code);
  const invite = typeof found === "string" ? null : found;
  const host = invite?.hosts.find((h) => h.creator)?.nickname;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!realName.trim()) return realRef.current?.focus();
    if (!nickname.trim()) return nickRef.current?.focus();
    if (sameName(taken, nickname)) return nickRef.current?.focus();
    setBusy(true);
    setError("");
    try {
      const me: Profile = made.current
        ? { ...made.current, ...(await api<Partial<Profile>>("/users/me", { body: { realName, nickname }, method: "PATCH", user: made.current.token })) }
        : await api<Profile>("/users", { body: { realName, nickname } });
      made.current = me;
      if (invite && code && joinable(invite)) {
        try {
          writeStateCache(code, await api<RoomState>(`/rooms/${code}/join`, { body: {}, user: me.token }));
        } catch (err) {
          if (err instanceof ApiError && err.status === 409 && err.message.includes("닉네임이 이미")) {
            setTaken(nickname);
            setBusy(false);
            nickRef.current?.focus();
            return;
          }
          // 그사이 시작한 방처럼 다른 까닭이면 방 화면에서 보여 준다
        }
      }
      setProfile(me);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  if (found === "lost")
    return (
      <main className="page narrow">
        <CannotOpen what="초대받은 방을 못 열었어요" />
      </main>
    );
  const noReal = tried && !realName.trim();
  const noNick = tried && !nickname.trim() ? "닉네임을 적어 주세요" : taken && sameName(taken, nickname) ? "이 방에 같은 닉네임이 있어요. 다르게 적어 주세요" : "";
  return (
    <main className="page welcome" aria-busy={found === "loading"}>
      <header className="hero">
        <img className="hero-logo" src="/logo.png" alt="" width="112" height="112" />
        {found === "loading" ? (
          <>
            <div className="skel skel-title small" />
            <SlowNote />
          </>
        ) : invite ? (
          <>
            <h1 className="invite-title">{invite.room.title}</h1>
            <p>{host ? `${host} 님이 초대했어요` : "초대받은 방이에요"}</p>
          </>
        ) : (
          <>
            <h1 className="wordmark">음모론</h1>
            <p>좋아하는 노래를 내고, 다 같이 들으며 오늘의 한 곡을 뽑아요</p>
          </>
        )}
      </header>
      {/* 방 이름을 불러오는 잠깐 동안 다른 글이 보였다가 바뀌지 않게 */}
      {found !== "loading" && (
        <form className="stack" onSubmit={submit} noValidate>
          <h2>누구인지 알려 주세요</h2>
          <label>
            본명
            <input ref={realRef} value={realName} onChange={(e) => setRealName(e.target.value)} placeholder="홍길동" maxLength={20} autoFocus autoComplete="name" aria-invalid={noReal} aria-describedby="real-help" />
            <span id="real-help" className={noReal ? "error" : "field-help"}>
              {noReal ? "본명을 적어 주세요" : "방을 만든 사람에게만 보여요"}
            </span>
          </label>
          <label>
            닉네임
            <input ref={nickRef} value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="방에서 보일 이름" maxLength={20} autoComplete="nickname" aria-invalid={!!noNick} aria-describedby="nick-help" />
            {noNick && (
              <span id="nick-help" className="error">
                {noNick}
              </span>
            )}
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="primary big" disabled={busy}>
            {busy ? "들어가는 중…" : !invite ? "시작하기" : joinable(invite) ? "이 방에 참가하기" : "이 방 구경하기"}
          </button>
        </form>
      )}
      <footer className="site-footer">
        <a href="/privacy">개인정보처리방침</a>
      </footer>
    </main>
  );
}
