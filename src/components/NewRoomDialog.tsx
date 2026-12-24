import { useEffect, useRef, useState } from "react";
import { useProfile } from "../api";
import type { RoomMode } from "../../shared/types";
import { createRoom } from "../rooms";
import { focusModes, ModePicker } from "./ModePicker";

// 넓은 화면에서 '새 방'을 누르면 가운데에 뜨는 창.
// 사이드바의 '+ 새 방', 홈의 새 방 카드, 방이 없을 때의 버튼, 결과 화면의 버튼이 모두 이 창을 연다.
// 브라우저의 <dialog>를 써서 Esc로 닫기, 창 밖 클릭 막기, 닫은 뒤 원래 버튼으로 포커스 돌려주기를 맡긴다.
const EVENT = "mt:new-room";
let mounted = 0;

/** 창을 연다. 창이 없는 화면(휴대폰)이면 false를 돌려준다. */
export function openNewRoom(): boolean {
  if (!mounted) return false;
  window.dispatchEvent(new Event(EVENT));
  return true;
}

export function NewRoomDialog() {
  const profile = useProfile();
  const ref = useRef<HTMLDialogElement>(null);
  const defaultTitle = profile ? `${profile.nickname}의 음모론` : "";
  const [title, setTitle] = useState(defaultTitle);
  const [mode, setMode] = useState<RoomMode | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // 창 안에서 누르고 바깥에서 뗀 경우(글자를 드래그로 고르다 밖으로 나간 경우)는 닫지 않는다
  const downOnBackdrop = useRef(false);

  useEffect(() => {
    mounted++;
    function open() {
      const d = ref.current;
      if (!d || d.open) return;
      setTitle(defaultTitle);
      setMode(null);
      setMissing(false);
      setError("");
      setBusy(false);
      d.showModal();
    }
    window.addEventListener(EVENT, open);
    return () => {
      mounted--;
      window.removeEventListener(EVENT, open);
    };
  }, [defaultTitle]);

  function close() {
    ref.current?.close();
  }

  async function submit(e: React.FormEvent) {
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
      close();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby="new-room-title"
      // 창 바깥(어두운 배경)에서 눌렀다 뗐을 때만 닫는다
      onMouseDown={(e) => {
        downOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && downOnBackdrop.current) close();
        downOnBackdrop.current = false;
      }}
    >
      <form className="modal-body" onSubmit={submit}>
        <h2 id="new-room-title">새 방 만들기</h2>
        <p className="muted small">만든 뒤 방 주소를 친구들에게 보내면 돼요.</p>
        <ModePicker
          value={mode}
          missing={missing}
          onChange={(m) => {
            setMode(m);
            setMissing(false);
          }}
        />
        <label className="modal-field">
          <span>방 이름</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={defaultTitle || "방 이름"} maxLength={60} aria-invalid={!!error} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="ghost" onClick={close}>
            취소
          </button>
          <button className={mode ? "primary" : ""} disabled={busy}>
            {busy ? "만드는 중…" : "만들기"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
