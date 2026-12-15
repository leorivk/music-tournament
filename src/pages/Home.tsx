import { useState } from "react";
import { api, tokens } from "../api";
import { navigate } from "../router";

export default function Home() {
  const [title, setTitle] = useState("");
  const [nickname, setNickname] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!nickname.trim()) return setError("내 닉네임을 넣어 주세요.");
    setBusy(true);
    setError("");
    try {
      const res = await api<{ code: string; hostToken: string; participantToken: string | null }>("/rooms", {
        body: { title, nickname },
      });
      tokens.setHost(res.code, res.hostToken);
      if (res.participantToken) tokens.setPart(res.code, res.participantToken);
      navigate(`/r/${res.code}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function enter(e: React.FormEvent) {
    e.preventDefault();
    const c = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (c) navigate(`/r/${c}`);
  }

  return (
    <main className="page narrow">
      <header className="hero">
        <div className="logo">🏆</div>
        <h1>곡드컵</h1>
        <p className="muted">방을 만들고 링크를 보내면, 다들 곡을 내고, 다 같이 1:1로 골라 최애곡을 뽑아요.</p>
      </header>

      <form className="card stack" onSubmit={create}>
        <h2>방 만들기</h2>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="방 이름 (예: 겨울에 듣는 노래)" maxLength={60} />
        <input value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="내 닉네임" maxLength={20} />
        {error && <p className="error">{error}</p>}
        <button className="primary big" disabled={busy}>
          {busy ? "만드는 중…" : "방 만들기"}
        </button>
      </form>

      <form className="card row" onSubmit={enter}>
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="초대 코드" maxLength={8} className="code-input grow" />
        <button>입장</button>
      </form>
    </main>
  );
}
