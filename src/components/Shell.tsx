import { useRef, type ReactNode } from "react";
import type { RoomSummary } from "../../shared/types";
import { fillThumb } from "../thumb";
import { roomsFailed, statusLabel, useRooms } from "../rooms";
import { Link, usePath } from "../router";
import { useWide } from "../useWide";
import { NewRoomDialog, openNewRoom } from "./NewRoomDialog";
import { ProfileBar } from "./ProfileBar";

// PC 화면: 스포티파이 데스크톱 앱처럼 왼쪽엔 방 목록, 오른쪽엔 고른 방. '+ 새 방'은 새 방 창을 연다.
// 휴대폰에서는 화면을 감싸지 않고 새 방 창만 같이 둔다.
export function Shell({ children }: { children: ReactNode }) {
  const wide = useWide();
  if (!wide)
    return (
      <>
        {children}
        <NewRoomDialog />
      </>
    );
  return (
    <div className="shell">
      <Sidebar />
      <div className="shell-main">
        <div className="topbar">
          <ProfileBar />
        </div>
        {children}
      </div>
      <NewRoomDialog />
    </div>
  );
}

/** 보고 있는 동안 줄이 자리를 바꾸지 않게: 처음 본 순서를 지키고, 새 방만 맨 위에 붙인다 */
function useStableOrder(rooms: RoomSummary[] | null): RoomSummary[] | null {
  const order = useRef<string[]>([]);
  if (!rooms) return rooms;
  const known = new Set(order.current);
  const fresh = rooms.filter((r) => !known.has(r.code)).map((r) => r.code);
  order.current = [...fresh, ...order.current.filter((c) => rooms.some((r) => r.code === c))];
  const byCode = new Map(rooms.map((r) => [r.code, r]));
  return order.current.map((c) => byCode.get(c)!);
}

function Sidebar() {
  // 방 목록 화면과 같은 순서: 진행 중인 방이 먼저, 그 안에서 내가 들어간 방이 먼저
  const at = (r: RoomSummary) => (r.status === "finished" ? 2 : 0) + (r.isHost || r.cohost || r.joined ? 0 : 1);
  const rooms = useStableOrder(useRooms())?.slice().sort((a, b) => at(a) - at(b)) ?? null;
  const path = usePath();
  const current = path.match(/^\/r\/([A-Za-z0-9]+)/)?.[1]?.toUpperCase();

  return (
    <aside className="sidebar">
      <div className="side-panel">
        <div className="side-top">
          <Link href="/" className={`side-brand${path === "/" ? " active" : ""}`}>
            <img src="/logo.png" alt="" width="36" height="36" />
            음모론
          </Link>
          <button type="button" className="side-new" onClick={openNewRoom} title="새 방 만들기">
            <span className="side-new-plus" aria-hidden />새 방
          </button>
        </div>
      </div>
      <div className="side-panel side-rooms">
        <div className="side-head">방 목록</div>
        {roomsFailed() ? (
          <p className="side-empty">아직 못 불러왔어요.</p>
        ) : rooms === null ? (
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
                {r.cover ? (
                  <img className="side-cover" src={fillThumb(r.cover)} alt="" loading="lazy" />
                ) : (
                  <span className="side-cover blank">
                    <img src="/logo.png" alt="" />
                  </span>
                )}
                <span className="side-room-text">
                  <span className="side-room-title">{r.title}</span>
                  <span className="side-room-sub">
                    <span className={`status-${r.status}`}>{statusLabel(r)}</span>
                    {" · "}
                    {r.isHost ? "내 방" : r.hostName ? `${r.hostName} 님` : "방"} · 곡 {r.entryCount}개
                  </span>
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
