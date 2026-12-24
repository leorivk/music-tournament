import { useEffect, useState } from "react";
import type { RoomSummary } from "../../shared/types";
import { Dock } from "../components/Dock";
import { LineFigure } from "../components/LineFigure";
import { openNewRoom } from "../components/NewRoomDialog";
import { ProfileBar } from "../components/ProfileBar";
import { CannotOpen, SlowNote } from "../components/States";
import { clearHomeNotice, homeNotice, roomsFailed, statusLabel, useRooms } from "../rooms";
import { Link } from "../router";
import { fillThumb } from "../thumb";
import { useWide } from "../useWide";
import "./home.css";

// 방 목록. 대부분은 이미 있는 방에 들어가러 오니 방이 먼저 보이고, 새 방은 버튼을 누르면 뜨는 창에서 만든다.
// 폰은 줄로, PC는 카드로 놓는 것만 다르다.
export default function Lobby() {
  const rooms = useRooms();
  const wide = useWide();
  const mine = (r: RoomSummary) => Number(r.isHost || r.cohost || r.joined);
  // 내가 들어간 방이 먼저, 그 안에서는 새 방이 먼저
  const open = rooms?.filter((r) => r.status !== "finished").sort((a, b) => mine(b) - mine(a)) ?? [];
  const done = rooms?.filter((r) => r.status === "finished") ?? [];
  const empty = rooms?.length === 0;
  return (
    <main className="page home">
      <h1 className="sr-only">방 목록</h1>
      {!wide && (
        <header className="home-head">
          <span className="brand">
            <img className="brand-logo" src="/logo.png" alt="" width="32" height="32" />
            음모론
          </span>
          <ProfileBar />
        </header>
      )}

      {roomsFailed() ? (
        <CannotOpen what="방 목록을 못 불러왔어요" />
      ) : rooms === null ? (
        <Loading wide={wide} />
      ) : empty ? (
        <EmptyHome wide={wide} />
      ) : (
        <>
          <section className="home-section">
            <h2 className="section-title">진행 중</h2>
            {wide ? (
              <div className="card-grid">
                {open.map((r) => (
                  <RoomCard key={r.code} room={r} />
                ))}
                <NewRoomCard />
              </div>
            ) : open.length ? (
              <RoomRows rooms={open} />
            ) : (
              <p className="muted">지금은 없어요. 새 방을 만들어 친구를 불러 보세요.</p>
            )}
          </section>
          {done.length > 0 && (
            <section className="home-section">
              <h2 className="section-title">끝난 방</h2>
              {wide ? (
                <div className="card-grid">
                  {done.map((r) => (
                    <RoomCard key={r.code} room={r} />
                  ))}
                </div>
              ) : (
                <RoomRows rooms={done} />
              )}
            </section>
          )}
        </>
      )}

      {!wide && (
        <>
          <footer className="site-footer">
            <a href="/privacy">개인정보처리방침</a>
          </footer>
          {!roomsFailed() && (
            <Dock>
              <button type="button" className="main primary" onClick={openNewRoom}>
                새 방 만들기
              </button>
            </Dock>
          )}
        </>
      )}
      <HomeNotice />
    </main>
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
      {text && <div className="toast" popover="manual" ref={(el) => void el?.showPopover?.()}>{text}</div>}
    </div>
  );
}

/** 방 이름 아래 한 줄: 지금 무엇을 하는 중인지와 누구의 방인지만 */
function roomLine(r: RoomSummary): string {
  const whose = r.isHost ? "내 방" : r.hostName ? `${r.hostName} 님의 방` : "";
  const part = r.cohost ? "나도 호스트" : !r.isHost && r.joined && r.status !== "finished" ? "참가 중" : "";
  return [r.status === "finished" ? `곡 ${r.entryCount}개` : statusLabel(r), whose, part].filter(Boolean).join(" · ");
}

function Cover({ room: r, className }: { room: RoomSummary; className: string }) {
  return r.cover ? (
    <img className={className} src={fillThumb(r.cover)} alt="" loading="lazy" />
  ) : (
    <span className={`${className} blank`}>
      <img src="/logo.png" alt="" />
    </span>
  );
}

/** 링크라서 길게 눌러 새 탭으로도 열 수 있다 */
function RoomRows({ rooms }: { rooms: RoomSummary[] }) {
  return (
    <div className="room-rows">
      {rooms.map((r) => (
        <Link key={r.code} href={`/r/${r.code}`} className="room-line">
          <Cover room={r} className="room-line-cover" />
          <span className="grow">
            <span className="room-line-title">{r.title}</span>
            <span className="room-line-sub">{roomLine(r)}</span>
          </span>
        </Link>
      ))}
    </div>
  );
}

function RoomCard({ room: r }: { room: RoomSummary }) {
  return (
    <Link href={`/r/${r.code}`} className="room-card">
      <Cover room={r} className="room-card-cover" />
      <div className="room-card-title" title={r.title}>
        {r.title}
      </div>
      <div className="room-card-sub">{roomLine(r)}</div>
    </Link>
  );
}

/** 방 카드 줄 끝의 '새 방 만들기' 칸 */
function NewRoomCard() {
  return (
    <button type="button" className="room-card new-card" onClick={openNewRoom}>
      <span className="room-card-cover new-cover" aria-hidden>
        <span className="plus" />
      </span>
      <span className="room-card-title">새 방 만들기</span>
    </button>
  );
}

function Loading({ wide }: { wide: boolean }) {
  return (
    <section className="home-section" aria-busy="true" aria-label="방 목록을 불러오는 중">
      <div className="skel skel-line" style={{ width: 96, height: 22, marginBottom: 16 }} />
      {wide ? (
        <div className="card-grid">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="room-card">
              <div className="skel room-card-cover" />
              <div className="skel skel-line" style={{ width: "80%" }} />
              <div className="skel skel-line short" />
            </div>
          ))}
        </div>
      ) : (
        [0, 1, 2].map((i) => (
          <div key={i} className="room-line">
            <div className="skel room-line-cover" />
            <div className="grow">
              <div className="skel skel-line" style={{ width: `${70 - i * 12}%` }} />
              <div className="skel skel-line short" />
            </div>
          </div>
        ))
      )}
      <SlowNote />
    </section>
  );
}

/** 방이 하나도 없을 때: 무엇을 하는 곳인지 한 문장과 새 방 버튼 */
function EmptyHome({ wide }: { wide: boolean }) {
  return (
    <section className="home-empty">
      <LineFigure name="riffle" className="home-empty-figure" fallback={<img className="home-empty-mark" src="/logo.png" alt="" />} />
      <h2>아직 열린 방이 없어요</h2>
      <p className="muted">방을 만들고 친구를 부르면 같이 노래를 들을 수 있어요</p>
      {wide && (
        <button type="button" className="primary big home-empty-button" onClick={openNewRoom}>
          새 방 만들기
        </button>
      )}
    </section>
  );
}
