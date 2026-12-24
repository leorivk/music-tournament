import { useEffect, useRef, useState } from "react";
import { useProfile } from "../api";
import type { RoomMode } from "../../shared/types";
import { createRoom } from "../rooms";
import { MODE_NAME, focusModes, ModePicker } from "./ModePicker";
import { Sheet } from "./Sheet";

// '새 방 만들기' 창. 폰의 아래 버튼, 사이드바의 '+ 새 방', 홈의 새 방 카드, 방이 없을 때의 버튼이 모두 이 창을 연다.
const EVENT = "mt:new-room";

export const openNewRoom = () => void window.dispatchEvent(new Event(EVENT));

export function NewRoomDialog() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  if (!open) return null;
  return (
    <Sheet title="새 방 만들기" onClose={() => setOpen(false)}>
      <NewRoomForm onDone={() => setOpen(false)} />
    </Sheet>
  );
}

function NewRoomForm({ onDone }: { onDone: () => void }) {
  const profile = useProfile();
  const defaultTitle = profile ? `${profile.nickname}의 음모론` : "";
  const [title, setTitle] = useState(defaultTitle);
  const [mode, setMode] = useState<RoomMode | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const form = useRef<HTMLFormElement>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!mode) {
      setMissing(true);
      return focusModes(form.current!);
    }
    setBusy(true);
    setError("");
    try {
      await createRoom(title, mode);
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form ref={form} className="stack" onSubmit={submit}>
      <ModePicker
        value={mode}
        missing={missing}
        onChange={(m) => {
          setMode(m);
          setMissing(false);
        }}
      />
      <label>
        방 이름
        <input value={title} onChange={(e) => setTitle(e.target.value)} onFocus={(e) => title === defaultTitle && e.target.select()} placeholder={defaultTitle || "예: 겨울에 듣는 노래"} maxLength={60} autoComplete="off" />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className={`sheet-main${mode ? " primary" : ""}`} disabled={busy}>
        {busy ? "만드는 중…" : mode ? `${MODE_NAME[mode]} 방 만들기` : "방 만들기"}
      </button>
    </form>
  );
}
