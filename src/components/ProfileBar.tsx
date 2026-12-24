import { useState } from "react";
import type { Profile } from "../../shared/types";
import { api, setProfile, useProfile } from "../api";
import { Sheet } from "./Sheet";

// 오른쪽 위 내 닉네임. 누르면 본명과 닉네임을 고친다.
// 화면을 TV에 띄우기도 하니 본명은 눌러서 연 창에만 보여 준다.
export function ProfileBar() {
  const profile = useProfile();
  const [open, setOpen] = useState(false);
  if (!profile) return null;
  return (
    <>
      <button className="ghost small me-button" aria-haspopup="dialog" onClick={() => setOpen(true)} aria-label={`내 정보 고치기: ${profile.nickname}`}>
        {profile.nickname}
      </button>
      {open && (
        <Sheet title="내 이름" onClose={() => setOpen(false)}>
          <ProfileForm profile={profile} onDone={() => setOpen(false)} />
        </Sheet>
      )}
    </>
  );
}

function ProfileForm({ profile, onDone }: { profile: Profile; onDone: () => void }) {
  const [realName, setRealName] = useState(profile.realName);
  const [nickname, setNickname] = useState(profile.nickname);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const empty = !realName.trim() ? "본명을 적어 주세요" : !nickname.trim() ? "닉네임을 적어 주세요" : "";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (empty) return setError(empty);
    setBusy(true);
    setError("");
    try {
      const { keptIn, ...next } = await api<Profile & { keptIn?: string[] }>("/users/me", { body: { realName, nickname }, method: "PATCH" });
      setProfile(next);
      if (!keptIn?.length) return onDone();
      // 같은 닉네임이 이미 있는 방에서는 예전 닉네임이 그대로 남는다
      setNotice(`${keptIn.map((t) => `'${t}'`).join(", ")} 방에는 같은 닉네임이 있어서 그 방에서는 예전 닉네임 그대로예요.`);
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  return (
    <form className="stack" onSubmit={save}>
      <label>
        본명
        <input value={realName} onChange={(e) => setRealName(e.target.value)} maxLength={20} autoComplete="off" />
        <span className="field-help">내가 들어간 방을 만든 사람에게만 보여요</span>
      </label>
      <label>
        닉네임
        <input value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={20} autoComplete="off" />
        <span className="field-help">모두에게 이렇게 보여요</span>
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && <p className="warn small">{notice}</p>}
      <button className="primary sheet-main" disabled={busy}>
        {busy ? "바꾸는 중…" : "이 이름으로 바꾸기"}
      </button>
    </form>
  );
}
