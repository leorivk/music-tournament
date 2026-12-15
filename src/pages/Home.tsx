import { useState } from "react";
import { api, tokens } from "../api";
import { navigate } from "../router";

export default function Home() {
  const [title, setTitle] = useState("");
  const [perPerson, setPerPerson] = useState(2);
  const [maxSize, setMaxSize] = useState(16);
  const [clipSeconds, setClipSeconds] = useState(30);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await api<{ code: string; hostToken: string }>("/rooms", {
        body: { title, perPerson, maxSize, clipSeconds },
      });
      tokens.setHost(res.code, res.hostToken);
      navigate(`/h/${res.code}`);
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
        <div className="hero-emoji">🏆</div>
        <h1>곡드컵</h1>
        <p className="muted">각자 좋아하는 노래 링크를 모아서, 모인 자리에서 1:1 토너먼트로 우리 모임의 최애곡을 뽑아요.</p>
      </header>

      <form className="card" onSubmit={create}>
        <h2>새 월드컵 만들기</h2>
        <label>
          제목
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 겨울에 듣는 노래" maxLength={60} />
        </label>
        <div className="row">
          <label>
            1인당 곡 수
            <select value={perPerson} onChange={(e) => setPerPerson(Number(e.target.value))}>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}곡
                </option>
              ))}
            </select>
          </label>
          <label>
            최대 강수
            <select value={maxSize} onChange={(e) => setMaxSize(Number(e.target.value))}>
              <option value={8}>8강</option>
              <option value={16}>16강 (약 20~25분)</option>
              <option value={32}>32강 (약 45~50분)</option>
            </select>
          </label>
          <label>
            곡당 듣는 시간
            <select value={clipSeconds} onChange={(e) => setClipSeconds(Number(e.target.value))}>
              <option value={15}>15초</option>
              <option value={30}>30초</option>
              <option value={45}>45초</option>
              <option value={60}>60초</option>
              <option value={0}>끝까지</option>
            </select>
          </label>
        </div>
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy ? "만드는 중…" : "만들기"}
        </button>
        <p className="hint">만든 기기가 호스트가 돼요. 진행은 이 기기(노트북·TV에 연결)에서 하는 게 편해요.</p>
      </form>

      <form className="card" onSubmit={enter}>
        <h2>초대 코드로 들어가기</h2>
        <div className="row">
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABC123" maxLength={8} className="code-input" />
          <button>들어가기</button>
        </div>
      </form>
    </main>
  );
}
