import { useEffect, useState } from "react";
import type { RoomMode, RoomSummary } from "../../shared/types";
import { LineFigure } from "../components/LineFigure";
import { focusModes, ModePicker } from "../components/ModePicker";
import { ProfileBar } from "../components/ProfileBar";
import { clearHomeNotice, createRoom, homeNotice, roomsFailed, statusLabel, useRooms } from "../rooms";
import { CannotOpen, SlowNote } from "../components/States";
import { Link } from "../router";
import { useProfile } from "../api";
import { fillThumb } from "../thumb";
import { useWide } from "../useWide";
import { openNewRoom } from "../components/NewRoomDialog";

// 방 목록: 새 방 만들기, 눌러서 들어가기.
// PC에서는 새 방을 가운데 창(NewRoomDialog)에서 만들고, 여기엔 인사와 방 카드를 둔다.
export default function Lobby() {
  const rooms = useRooms();
  const wide = useWide();
  return (
    <>
      {wide ? <LobbyWide rooms={rooms} /> : <LobbyNarrow rooms={rooms} />}
      <HomeNotice />
    </>
  );
}

/** 방을 지우고 돌아왔을 때 잠깐 뜨는 알림 */
function HomeNotice() {
  const [text, setText] = useState("");
  useEffect(() => {
    if (!homeNotice) return;
    // 알림 칸이 먼저 자리 잡은 뒤에 글을 넣어야 화면 읽기 프로그램이 읽는다
    setText(homeNotice);
    const t = window.setTimeout(() => {
      clearHomeNotice();
      setText("");
    }, 3000);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <div className="toast-slot" role="status" aria-live="polite">
      {text && <div className="toast">{text}</div>}
    </div>
  );
}

function LobbyNarrow({ rooms }: { rooms: RoomSummary[] | null }) {
  const profile = useProfile();
  // PC 새 방 창과 같은 기본 이름을 미리 채운다
  const defaultTitle = profile ? `${profile.nickname}의 음모론` : "";
  const [title, setTitle] = useState(defaultTitle);
  const [mode, setMode] = useState<RoomMode | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const open = rooms?.filter((r) => r.status !== "finished") ?? [];
  const done = rooms?.filter((r) => r.status === "finished") ?? [];

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!mode) {
      setMissing(true);
      focusModes(e.currentTarget as HTMLElement);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await createRoom(title, mode);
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
        <ModePicker
          value={mode}
          missing={missing}
          onChange={(m) => {
            setMode(m);
            setMissing(false);
          }}
        />
        <label className="stack-label" htmlFor="new-room-name">
          방 이름
        </label>
        <div className="row">
          <input
            id="new-room-name"
            className="grow"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onFocus={(e) => title === defaultTitle && e.target.select()}
            placeholder="예: 겨울에 듣는 노래"
            maxLength={60}
            aria-invalid={!!error}
          />
        </div>
        {error && <p className="error">{error}</p>}
        <button className={mode ? "primary" : ""} disabled={busy}>
          만들기
        </button>
      </form>

      {roomsFailed() ? (
        <section className="card">
          <CannotOpen what="방 목록을 못 불러왔어요" />
        </section>
      ) : rooms === null ? (
        <section className="card">
          <h2>방 목록</h2>
          <div className="room-list top-gap" aria-busy="true" aria-label="방 목록을 불러오는 중">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skel skel-item" />
            ))}
          </div>
          <SlowNote />
        </section>
      ) : rooms.length === 0 ? (
        <section className="card">
          <h2>방 목록</h2>
          <p className="muted small top-gap">아직 방이 없어요. 위에서 하나 만들어 보세요.</p>
        </section>
      ) : (
        <>
          <section className="card">
            <h2>진행 중</h2>
            {open.length ? <RoomRows rooms={open} /> : <p className="muted small top-gap">지금 진행 중인 방이 없어요.</p>}
          </section>
          {done.length > 0 && (
            <section className="card">
              <h2>끝난 방</h2>
              <RoomRows rooms={done} />
            </section>
          )}
        </>
      )}
      <footer className="site-footer">
        <a href="/privacy">개인정보처리방침</a>
      </footer>
    </main>
  );
}

/** 휴대폰 방 목록 줄. 링크라서 길게 눌러 새 탭으로도 열 수 있다. */
function RoomRows({ rooms }: { rooms: RoomSummary[] }) {
  return (
    <div className="room-list">
      {rooms.map((r) => (
        <Link key={r.code} href={`/r/${r.code}`} className={`room-item${r.status === "finished" ? " done" : ""}`}>
          <div className="grow left-text min0">
            <div className="room-title">
              <span className="room-title-text">{r.title}</span>
              {r.cohost ? <span className="pill">호스트</span> : !r.isHost && r.joined && <span className="pill">참가 중</span>}
            </div>
            <div className="muted small ellipsis">
              {r.isHost ? "내 방" : r.hostName ? `${r.hostName} 님의 방` : "만든 사람 정보 없음"} · {r.participantCount}명 · 곡 {r.entryCount}개
            </div>
          </div>
          <span className={`status status-${r.status}`}>{statusLabel(r)}</span>
        </Link>
      ))}
    </div>
  );
}

function LobbyWide({ rooms }: { rooms: RoomSummary[] | null }) {
  const open = rooms?.filter((r) => r.status !== "finished") ?? [];
  const done = rooms?.filter((r) => r.status === "finished") ?? [];
  return (
    <main className="page home">
      <h1 className="sr-only">방 목록</h1>

      {roomsFailed() ? (
        <CannotOpen what="방 목록을 못 불러왔어요" />
      ) : rooms === null ? (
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
          <SlowNote />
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

function RoomCard({ room: r }: { room: RoomSummary }) {
  return (
    <Link href={`/r/${r.code}`} className={`room-card${r.status === "finished" ? " done" : ""}`}>
      {r.cover ? (
        <img className="room-card-cover" src={fillThumb(r.cover)} alt="" loading="lazy" />
      ) : (
        <div className="room-card-cover blank">
          <img src="/logo.png" alt="" />
        </div>
      )}
      <div className="room-card-title" title={r.title}>
        {r.title}
      </div>
      <div className="room-card-sub">
        <span className={`status-${r.status}`}>{statusLabel(r)}</span> · 곡 {r.entryCount}개
      </div>
      <div className="room-card-sub">{r.isHost ? "내 방" : r.cohost ? `호스트 · ${r.hostName ?? ""} 님의 방` : r.joined ? `참가 중 · ${r.hostName ?? ""} 님의 방` : r.hostName ? `${r.hostName} 님의 방` : "\u00a0"}</div>
    </Link>
  );
}

/** 방 카드 줄 끝의 '새 방 만들기' 칸. 누르면 새 방 창이 뜬다. */
function NewRoomCard({ first }: { first: boolean }) {
  return (
    <button type="button" className="room-card new-card" onClick={openNewRoom}>
      <div className="room-card-cover new-cover" aria-hidden>
        <span className="plus" />
      </div>
      <div className="room-card-title">새 방 만들기</div>
      <div className="room-card-sub">{first ? "지금 진행 중인 방이 없어요" : "다른 주제로 하나 더"}</div>
    </button>
  );
}

/** 방이 하나도 없을 때: 큰 빈 표 대신 한 줄 설명과 새 방 버튼 */
function EmptyHome() {
  return (
    <section className="home-empty">
      <LineFigure name="riffle" className="home-empty-figure" fallback={<img className="home-empty-mark" src="/logo.png" alt="" />} />
      <h2>아직 열린 방이 없어요</h2>
      <p className="muted">주제를 정해 첫 방을 만들고, 주소를 친구들에게 보내 보세요.</p>
      <button type="button" className="primary big home-empty-button" onClick={openNewRoom}>
        새 방 만들기
      </button>
    </section>
  );
}
