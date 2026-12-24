import { useEffect, useState } from "react";
import type { Profile, RoomState } from "../../shared/types";
import { api, setProfile } from "../api";
import { takePreloaded } from "../rooms";
import { writeStateCache } from "./Room";

/** 참가 링크로 온 주제 선곡 방. 불러오는 중이면 undefined, 다른 방이거나 못 찾았으면 null */
function useInvite(code?: string): RoomState | null | undefined {
  const [room, setRoom] = useState<RoomState | null | undefined>(code ? undefined : null);
  useEffect(() => {
    if (!code) return;
    let gone = false;
    (async () => {
      const pre = takePreloaded("state");
      const early = pre && pre.code === code ? ((await pre.p) as RoomState | null) : null;
      const s = early ?? (await api<RoomState>(`/rooms/${code}/state`));
      if (!gone) setRoom(s.theme ? s : null);
    })().catch(() => !gone && setRoom(null));
    return () => {
      gone = true;
    };
  }, [code]);
  return room;
}

// 처음 한 번: 본명과 닉네임. 참가 링크로 왔으면 이름을 적고 바로 그 방에 들어간다
export default function Welcome({ code }: { code?: string }) {
  const [realName, setRealName] = useState("");
  const [nickname, setNickname] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const invite = useInvite(code);
  const host = invite?.hosts.find((h) => h.creator)?.nickname;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const me = await api<Profile>("/users", { body: { realName, nickname } });
      if (invite && code) {
        // 못 들어가면(그사이 끝난 방 등) 방 화면에서 까닭을 보여 준다
        await api<RoomState>(`/rooms/${code}/join`, { body: {}, user: me.token })
          .then((s) => writeStateCache(code, s))
          .catch(() => {});
      }
      setProfile(me);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  // 방 이름을 불러오는 잠깐 동안 다른 글이 보였다가 바뀌지 않게
  if (invite === undefined) return <main className="page" aria-busy="true" />;
  return (
    <main className="page">
      <header className="hero">
        <img className="hero-logo" src="/logo.png" alt="" width="140" height="140" />
        {invite ? (
          <>
            <h1 className="invite-title">{invite.room.title}</h1>
            <p className="muted">{host ? `${host} 님이 초대했어요` : "초대받은 방이에요"}</p>
          </>
        ) : (
          <>
            <h1 className="wordmark">음모론</h1>
            <p className="muted">각자 좋아하는 노래를 내고, 다 같이 1:1로 골라 최애곡을 뽑아요.</p>
          </>
        )}
      </header>
      <form className="card stack" onSubmit={submit}>
        <h2>{invite ? "이름을 적으면 바로 들어가요" : "누구인지 알려 주세요"}</h2>
        <label>
          본명
          <input value={realName} onChange={(e) => setRealName(e.target.value)} placeholder="홍길동" maxLength={20} autoFocus required />
        </label>
        <label>
          닉네임
          <input value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="방에서 보일 이름" maxLength={20} required />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="primary big" disabled={busy || (!invite && (!realName.trim() || !nickname.trim()))}>
          {busy ? "잠깐만요…" : invite ? "들어가기" : "시작하기"}
        </button>
        <p className="hint">본명은 내가 들어간 방을 만든 사람에게만 보이고, 다른 사람에겐 닉네임만 보여요. 이 기기에 저장돼서 다음부터는 바로 {invite ? "들어와요" : "방 목록이 나와요"}.</p>
      </form>
      <footer className="site-footer">
        <a href="/privacy">개인정보처리방침</a>
      </footer>
    </main>
  );
}
