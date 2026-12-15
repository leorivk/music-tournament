import { useState } from "react";
import type { Profile } from "../../shared/types";
import { api, setProfile } from "../api";

// 처음 한 번: 본명과 닉네임
export default function Welcome() {
  const [realName, setRealName] = useState("");
  const [nickname, setNickname] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      setProfile(await api<Profile>("/users", { body: { realName, nickname } }));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="page">
      <header className="hero">
        <img className="hero-logo" src="/logo.png" alt="" width="140" height="140" />
        <h1 className="wordmark">음모론</h1>
        <p className="muted">각자 좋아하는 노래를 내고, 다 같이 1:1로 골라 최애곡을 뽑아요.</p>
      </header>
      <form className="card stack" onSubmit={submit}>
        <h2>누구인지 알려 주세요</h2>
        <label>
          본명
          <input value={realName} onChange={(e) => setRealName(e.target.value)} placeholder="홍길동" maxLength={20} autoFocus />
        </label>
        <label>
          닉네임
          <input value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="방에서 보일 이름" maxLength={20} />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="primary big" disabled={busy || !realName.trim() || !nickname.trim()}>
          {busy ? "잠깐만요…" : "시작하기"}
        </button>
        <p className="hint">본명은 내가 들어간 방을 만든 사람에게만 보이고, 다른 사람에겐 닉네임만 보여요. 이 기기에 저장돼서 다음부터는 바로 방 목록이 나와요.</p>
      </form>
      <footer className="site-footer">
        <a href="/privacy">개인정보처리방침</a>
      </footer>
    </main>
  );
}
