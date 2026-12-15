import { useCallback, useEffect, useState } from "react";
import type { RoomStatus, RoomSummary } from "../../shared/types";
import { api, tokens } from "../api";
import { ProfileBar } from "../components/ProfileBar";
import { navigate } from "../router";

const STATUS: Record<RoomStatus, string> = {
  collecting: "곡 모으는 중",
  revealed: "곡 공개",
  playing: "토너먼트 중",
  finished: "끝남",
};

// 방 목록: 새 방 만들기, 눌러서 들어가기
export default function Lobby() {
  const [rooms, setRooms] = useState<RoomSummary[] | null>(null);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setRooms(await api<RoomSummary[]>("/rooms"));
    } catch {
      /* 다음에 다시 */
    }
  }, []);

  useEffect(() => {
    load();
    const t = window.setInterval(() => !document.hidden && load(), 5000);
    return () => window.clearInterval(t);
  }, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await api<{ code: string; hostToken: string }>("/rooms", { body: { title } });
      tokens.setHost(res.code, res.hostToken);
      navigate(`/r/${res.code}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="page">
      <header className="room-head">
        <div className="row between">
          <span className="brand">
            <img className="brand-logo" src="/logo.png" alt="" width="32" height="32" />
            음모론
          </span>
          <ProfileBar />
        </div>
      </header>

      <form className="card stack" onSubmit={create}>
        <h2>새 방 만들기</h2>
        <div className="row">
          <input className="grow" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="방 이름 (예: 겨울에 듣는 노래)" maxLength={60} />
          <button className="primary" disabled={busy}>
            만들기
          </button>
        </div>
        {error && <p className="error">{error}</p>}
      </form>

      <section className="card">
        <h2>방 목록</h2>
        {rooms === null ? (
          <p className="muted small top-gap">불러오는 중…</p>
        ) : rooms.length === 0 ? (
          <p className="muted small top-gap">아직 방이 없어요. 위에서 하나 만들어 보세요.</p>
        ) : (
          <div className="room-list">
            {rooms.map((r) => (
              <button key={r.code} className={`room-item${r.status === "finished" ? " done" : ""}`} onClick={() => navigate(`/r/${r.code}`)}>
                <div className="grow left-text">
                  <div className="room-title">
                    {r.title}
                    {r.isHost ? <span className="pill">내 방</span> : r.joined ? <span className="pill">참가 중</span> : null}
                  </div>
                  <div className="muted small">
                    {r.hostName ? `${r.hostName} 님의 방` : "만든 사람 정보 없음"} · {r.participantCount}명 · 곡 {r.entryCount}개
                  </div>
                </div>
                <span className={`status status-${r.status}`}>{STATUS[r.status]}</span>
              </button>
            ))}
          </div>
        )}
      </section>
      <footer className="site-footer">
        <a href="/privacy">개인정보처리방침</a>
      </footer>
    </main>
  );
}
