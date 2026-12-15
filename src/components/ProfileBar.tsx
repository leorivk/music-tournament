import { useEffect, useRef, useState } from "react";
import type { Profile } from "../../shared/types";
import { api, setProfile, useProfile } from "../api";

// 오른쪽 위 내 정보. 눌러서 본명·닉네임을 고칠 수 있다.
// 창은 한 번에 하나만: Esc나 바깥을 누르면 닫히고, 새 방 창이 열려도 닫힌다.
export function ProfileBar() {
  const profile = useProfile();
  const [open, setOpen] = useState(false);
  const [realName, setRealName] = useState("");
  const [nickname, setNickname] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    first.current?.focus();
    const close = (returnFocus: boolean) => {
      setOpen(false);
      if (returnFocus) button.current?.focus();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(true);
      }
    };
    const onDown = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) close(false);
    };
    const onNewRoom = () => close(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("mt:new-room", onNewRoom);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("mt:new-room", onNewRoom);
    };
  }, [open]);

  if (!profile) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await api<Profile & { keptIn?: string[] }>("/users/me", { body: { realName, nickname }, method: "PATCH" });
      const { keptIn, ...next } = res;
      setProfile(next);
      if (keptIn?.length) {
        // 같은 닉네임이 이미 있는 방에서는 예전 닉네임이 그대로 남는다
        setNotice(`${keptIn.map((t) => `'${t}'`).join(", ")} 방에는 같은 닉네임이 있어서 그 방에서는 예전 닉네임 그대로예요.`);
      } else {
        setOpen(false);
        button.current?.focus();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="profile" ref={wrap}>
      <button
        ref={button}
        className="ghost small"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          setRealName(profile.realName);
          setNickname(profile.nickname);
          setError("");
          setNotice("");
          setOpen((v) => !v);
        }}
      >
        {profile.nickname} <span className="muted">({profile.realName})</span>
      </button>
      {open && (
        <form className="profile-pop card stack" onSubmit={save} role="dialog" aria-label="내 정보 고치기">
          <label>
            본명
            <input ref={first} value={realName} onChange={(e) => setRealName(e.target.value)} maxLength={20} />
          </label>
          <label>
            닉네임
            <input value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={20} />
          </label>
          {error && <p className="error">{error}</p>}
          {notice && <p className="warn small">{notice}</p>}
          <p className="hint">본명은 내가 들어간 방을 만든 사람에게만 보여요.</p>
          <div className="row">
            <button
              type="button"
              className="grow"
              onClick={() => {
                setOpen(false);
                button.current?.focus();
              }}
            >
              닫기
            </button>
            <button className="primary grow" disabled={busy || !realName.trim() || !nickname.trim()}>
              저장
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
