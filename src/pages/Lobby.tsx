import { useState } from "react";
import type { RoomSummary } from "../../shared/types";
import { ProfileBar } from "../components/ProfileBar";
import { createRoom, roomHue, STATUS_LABEL, useRooms } from "../rooms";
import { Link, navigate } from "../router";
import { useWide } from "../useWide";

// 방 목록: 새 방 만들기, 눌러서 들어가기.
// PC에서는 새 방 만들기가 왼쪽 사이드바에 있어서, 여기엔 큰 머리와 방 표만 둔다.
export default function Lobby() {
  const rooms = useRooms();
  const wide = useWide();
  return wide ? <LobbyWide rooms={rooms} /> : <LobbyNarrow rooms={rooms} />;
}

function LobbyNarrow({ rooms }: { rooms: RoomSummary[] | null }) {
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await createRoom(title);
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
                <span className={`status status-${r.status}`}>{STATUS_LABEL[r.status]}</span>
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

function LobbyWide({ rooms }: { rooms: RoomSummary[] | null }) {
  const open = rooms?.filter((r) => r.status !== "finished").length ?? 0;
  return (
    <main className="page">
      <header className="band" style={{ "--hue": 140 } as React.CSSProperties}>
        <img className="band-cover logo-cover" src="/logo.png" alt="" />
        <div className="band-text">
          <div className="band-eyebrow">음악 이상형 월드컵</div>
          <h1 className="band-title">음모론</h1>
          <p className="band-meta">
            각자 좋아하는 노래를 내고, 다 같이 1:1로 골라 최애곡을 뽑아요.
            {rooms && ` · 방 ${rooms.length}개 · 진행 중 ${open}개`}
          </p>
        </div>
      </header>

      <section className="band-body">
        <h2 className="section-title">방 목록</h2>
        {rooms === null ? (
          <p className="muted small">불러오는 중…</p>
        ) : rooms.length === 0 ? (
          <p className="muted">아직 방이 없어요. 왼쪽에서 새 방을 만들어 보세요.</p>
        ) : (
          <div className="room-table" role="table">
            <div className="room-table-head" role="row">
              <span role="columnheader">#</span>
              <span role="columnheader">방 이름</span>
              <span role="columnheader">만든 사람</span>
              <span role="columnheader">단계</span>
              <span role="columnheader" className="num">
                사람
              </span>
              <span role="columnheader" className="num">
                곡
              </span>
            </div>
            {rooms.map((r, i) => (
              <Link key={r.code} href={`/r/${r.code}`} className={`room-row${r.status === "finished" ? " done" : ""}`} role="row">
                <span className="track-no" role="cell">
                  {i + 1}
                </span>
                <span className="room-row-title" role="cell">
                  <span className="room-swatch" style={{ "--hue": roomHue(r.code) } as React.CSSProperties} aria-hidden />
                  <span className="track-title">{r.title}</span>
                  {r.isHost ? <span className="pill">내 방</span> : r.joined ? <span className="pill">참가 중</span> : null}
                </span>
                <span className="muted" role="cell">
                  {r.hostName ?? "정보 없음"}
                </span>
                <span className={`status status-${r.status}`} role="cell">
                  {STATUS_LABEL[r.status]}
                </span>
                <span className="num muted" role="cell">
                  {r.participantCount}
                </span>
                <span className="num muted" role="cell">
                  {r.entryCount}
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
