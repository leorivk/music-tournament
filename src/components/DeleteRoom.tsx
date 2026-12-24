import { useEffect, useRef, useState } from "react";
import { sameTitle } from "../../shared/title";
import type { RoomState } from "../../shared/types";
import { deleteRoom } from "../rooms";

/** 설정 맨 아래의 방 삭제. 방을 만든 사람에게만 보이고, 방 이름을 다시 적어야 지워진다. */
export function DeleteRoom({ state }: { state: RoomState }) {
  const { room } = state;
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  function close() {
    setOpen(false);
    setTyped("");
    setError("");
    window.setTimeout(() => openButton.current?.focus(), 0);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !sameTitle(typed, room.title)) return;
    setBusy(true);
    setError("");
    try {
      await deleteRoom(room.code, room.title, typed);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <section className="delete-room">
      {open ? (
        <form className="danger-zone" onSubmit={submit}>
          <h3>이 방 지우기</h3>
          {room.status === "playing" && <p className="error">지금 진행 중이에요. 지우면 같이 보던 사람들의 화면에서도 바로 사라져요.</p>}
          <p className="small">
            {room.entryCount > 0 ? `곡 ${room.entryCount}개와 결과까지 모두 지워지고` : "방이 지워지고"} 되살릴 수 없어요.
            {state.playlists.some((p) => p.url) && " 이미 만든 플레이리스트는 스포티파이와 유튜브에 그대로 남아요."}
          </p>
          <label className="small">
            <span>
              지우려면 방 이름을 그대로 적어 주세요: <strong>{room.title}</strong>
            </span>
            <input ref={input} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" aria-invalid={!!error} />
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="row wrap">
            <button type="button" disabled={busy} onClick={close}>
              그대로 두기
            </button>
            <button className="danger" disabled={busy || !sameTitle(typed, room.title)}>
              {busy ? "지우는 중…" : "이 방 지우기"}
            </button>
          </div>
        </form>
      ) : (
        <button ref={openButton} className="ghost danger" onClick={() => setOpen(true)}>
          이 방 지우기
        </button>
      )}
    </section>
  );
}
