import { useState } from "react";
import type { RoomSummary } from "../../shared/types";
import { ProfileBar } from "../components/ProfileBar";
import { createRoom, roomHue, STATUS_LABEL, useRooms } from "../rooms";
import { Link, navigate } from "../router";
import { useProfile } from "../api";
import { fillThumb } from "../thumb";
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
          <div className="room-list top-gap" aria-busy="true" aria-label="방 목록을 불러오는 중">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skel skel-item" />
            ))}
          </div>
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
  const profile = useProfile();
  const open = rooms?.filter((r) => r.status !== "finished") ?? [];
  const done = rooms?.filter((r) => r.status === "finished") ?? [];
  return (
    <main className="page home">
      <header className="home-head">
        <h1 className="home-greet">{profile ? `${profile.nickname}님, ${greeting()}` : greeting()}</h1>
        <p className="muted">각자 좋아하는 노래를 내고, 다 같이 1:1로 골라 최애곡을 뽑아요.</p>
      </header>

      {rooms === null ? (
        <section className="home-section" aria-busy="true" aria-label="방 목록을 불러오는 중">
          <div className="skel skel-line" style={{ width: 120, height: 22 }} />
          <div className="card-grid">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="room-card">
                <div className="skel room-card-cover" />
                <div className="skel skel-line" style={{ width: "80%" }} />
                <div className="skel skel-line short" />
              </div>
            ))}
          </div>
        </section>
      ) : rooms.length === 0 ? (
        <EmptyHome />
      ) : (
        <>
          <section className="home-section">
            <h2 className="section-title">진행 중</h2>
            <div className="card-grid">
              {open.map((r) => (
                <RoomCard key={r.code} room={r} />
              ))}
              <NewRoomCard first={open.length === 0} />
            </div>
          </section>
          {done.length > 0 && (
            <section className="home-section">
              <h2 className="section-title">끝난 방</h2>
              <div className="card-grid">
                {done.map((r) => (
                  <RoomCard key={r.code} room={r} />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </main>
  );
}

function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return "늦은 밤이에요";
  if (h < 12) return "좋은 아침이에요";
  if (h < 18) return "좋은 오후예요";
  return "좋은 저녁이에요";
}

function RoomCard({ room: r }: { room: RoomSummary }) {
  return (
    <Link href={`/r/${r.code}`} className={`room-card${r.status === "finished" ? " done" : ""}`}>
      {r.cover ? (
        <img className="room-card-cover" src={fillThumb(r.cover)} alt="" loading="lazy" />
      ) : (
        <div className="room-card-cover blank" style={{ "--hue": roomHue(r.code) } as React.CSSProperties}>
          <img src="/logo.png" alt="" />
        </div>
      )}
      <div className="room-card-title" title={r.title}>
        {r.title}
      </div>
      <div className="room-card-sub">
        <span className={`status-${r.status}`}>{STATUS_LABEL[r.status]}</span> · 곡 {r.entryCount}개
      </div>
      <div className="room-card-sub">{r.isHost ? "내 방" : r.joined ? `참가 중 · ${r.hostName ?? ""} 님의 방` : r.hostName ? `${r.hostName} 님의 방` : "\u00a0"}</div>
    </Link>
  );
}

/** 방 카드 줄 끝의 '새 방 만들기' 칸. 누르면 왼쪽 사이드바의 방 이름 칸으로 간다. */
function NewRoomCard({ first }: { first: boolean }) {
  return (
    <button type="button" className="room-card new-card" onClick={() => document.getElementById("side-new-room")?.focus()}>
      <div className="room-card-cover new-cover" aria-hidden>
        <span className="plus" />
      </div>
      <div className="room-card-title">새 방 만들기</div>
      <div className="room-card-sub">{first ? "지금 진행 중인 방이 없어요" : "다른 주제로 하나 더"}</div>
    </button>
  );
}

/** 방이 하나도 없을 때: 큰 빈 표 대신 한 줄 설명과 바로 만드는 칸 */
function EmptyHome() {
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
    <section className="home-empty">
      <img className="home-empty-mark" src="/logo.png" alt="" />
      <h2>아직 열린 방이 없어요</h2>
      <p className="muted">주제를 정해 첫 방을 만들고, 주소를 친구들에게 보내 보세요.</p>
      <form className="home-empty-form" onSubmit={create}>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="방 이름 (예: 겨울에 듣는 노래)" maxLength={60} aria-label="새 방 이름" />
        <button className="primary" disabled={busy}>
          새 방 만들기
        </button>
      </form>
      {error && <p className="error">{error}</p>}
    </section>
  );
}
