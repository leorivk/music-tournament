import { useState, type ReactNode } from "react";
import { createRoom, STATUS_LABEL, useRooms } from "../rooms";
import { Link, usePath } from "../router";
import { useWide } from "../useWide";
import { ProfileBar } from "./ProfileBar";

// PC 화면: 스포티파이 데스크톱 앱처럼 왼쪽엔 방 목록과 새 방 만들기, 오른쪽엔 고른 방.
// 휴대폰에서는 아무것도 감싸지 않고 원래 화면 그대로 둔다.
export function Shell({ children }: { children: ReactNode }) {
  const wide = useWide();
  if (!wide) return <>{children}</>;
  return (
    <div className="shell">
      <Sidebar />
      <div className="shell-main">
        <div className="topbar">
          <ProfileBar />
        </div>
        {children}
      </div>
    </div>
  );
}

function Sidebar() {
  const rooms = useRooms();
  const path = usePath();
  const current = path.match(/^\/r\/([A-Za-z0-9]+)/)?.[1]?.toUpperCase();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await createRoom(title);
      setTitle("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="sidebar">
      <div className="side-panel">
        <Link href="/" className={`side-brand${path === "/" ? " active" : ""}`}>
          <img src="/logo.png" alt="" width="36" height="36" />
          음모론
        </Link>
        <form className="side-create" onSubmit={create}>
          <input id="side-new-room" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="새 방 이름" maxLength={60} aria-label="새 방 이름" />
          <button className="primary" disabled={busy}>
            새 방 만들기
          </button>
          {error && <p className="error">{error}</p>}
        </form>
      </div>
      <div className="side-panel side-rooms">
        <div className="side-head">방 목록</div>
        {rooms === null ? (
          <div className="side-list" aria-busy="true" aria-label="방 목록을 불러오는 중">
            {[70, 55, 80, 45].map((w, i) => (
              <div key={i} className="side-room">
                <div className="skel skel-line" style={{ width: `${w}%` }} />
                <div className="skel skel-line short" />
              </div>
            ))}
          </div>
        ) : rooms.length === 0 ? (
          <p className="side-empty">만든 방과 참가한 방이 여기에 모여요.</p>
        ) : (
          <nav className="side-list">
            {rooms.map((r) => (
              <Link
                key={r.code}
                href={`/r/${r.code}`}
                className={`side-room${r.code === current ? " active" : ""}${r.status === "finished" ? " done" : ""}`}
                aria-current={r.code === current ? "page" : undefined}
              >
                <span className="side-room-title">{r.title}</span>
                <span className="side-room-sub">
                  <span className={`status-${r.status}`}>{STATUS_LABEL[r.status]}</span>
                  {" · "}
                  {r.isHost ? "내 방" : r.hostName ? `${r.hostName} 님` : "방"} · 곡 {r.entryCount}개
                </span>
              </Link>
            ))}
          </nav>
        )}
        <a className="side-footer" href="/privacy">
          개인정보처리방침
        </a>
      </div>
    </aside>
  );
}
