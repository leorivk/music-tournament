import { useCallback, useEffect, useRef, useState } from "react";
import type { LinkPreview, RoomInfo, Song } from "../../shared/types";
import { api, ApiError, fmtTime, parseTimeInput, tokens } from "../api";
import { SongCard } from "../components/SongCard";
import { Link } from "../router";

// 참가자 화면: 닉네임으로 입장 → 링크 붙여넣기 → 미리보기 확인 → 제출

export default function Join({ code }: { code: string }) {
  const [room, setRoom] = useState<RoomInfo | null>(null);
  const [loadError, setLoadError] = useState("");
  const [nickname, setNickname] = useState<string | null>(null);
  const [mine, setMine] = useState<Song[]>([]);

  const loadRoom = useCallback(async () => {
    try {
      setRoom(await api<RoomInfo>(`/rooms/${code}`));
    } catch (err) {
      setLoadError((err as Error).message);
    }
  }, [code]);

  const loadMe = useCallback(async () => {
    if (!tokens.part(code)) return;
    try {
      const res = await api<{ nickname: string; entries: Song[] }>(`/rooms/${code}/me`, { part: code });
      setNickname(res.nickname);
      setMine(res.entries);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) tokens.clearPart(code);
    }
  }, [code]);

  useEffect(() => {
    loadRoom();
    loadMe();
    const t = setInterval(loadRoom, 15000);
    return () => clearInterval(t);
  }, [loadRoom, loadMe]);

  if (loadError) {
    return (
      <main className="page narrow">
        <h1>앗</h1>
        <p className="error">{loadError}</p>
        <Link href="/">처음으로</Link>
      </main>
    );
  }
  if (!room) return <main className="page narrow muted">불러오는 중…</main>;

  return (
    <main className="page narrow">
      <header className="room-head">
        <div className="muted small">곡드컵 · 코드 {room.code}</div>
        <h1>{room.title}</h1>
        <p className="muted">
          지금 {room.participantCount}명이 {room.entryCount}곡을 냈어요. 다른 사람이 낸 곡은 끝날 때까지 안 보여요.
        </p>
      </header>

      {!nickname ? (
        <NicknameForm
          code={code}
          onJoined={(n) => {
            setNickname(n);
            loadMe();
            loadRoom();
          }}
        />
      ) : (
        <>
          <section className="card">
            <div className="row between">
              <h2>
                {nickname} 님의 곡 ({mine.length}/{room.perPerson})
              </h2>
              <ChangeNickname code={code} current={nickname} onChanged={setNickname} disabled={room.status !== "collecting"} />
            </div>
            {mine.length === 0 && <p className="muted">아직 낸 곡이 없어요.</p>}
            {mine.map((s) => (
              <MyEntry key={s.id} code={code} song={s} editable={room.status === "collecting"} onChanged={loadMe} />
            ))}
          </section>

          {room.status === "collecting" ? (
            mine.length < room.perPerson ? (
              <AddSong
                code={code}
                onAdded={() => {
                  loadMe();
                  loadRoom();
                }}
              />
            ) : (
              <p className="card done-note">다 냈어요! 모일 때까지 기다려 주세요. 마감 전에는 곡을 바꿀 수 있어요.</p>
            )
          ) : room.status === "playing" ? (
            <p className="card done-note">제출이 마감됐어요. 모인 자리에서 같이 골라요!</p>
          ) : (
            <p className="card done-note">
              월드컵이 끝났어요. <Link href={`/r/${code}/result`}>결과 보기</Link>
            </p>
          )}
        </>
      )}
      {room.status === "finished" && !nickname && (
        <p className="card done-note">
          월드컵이 끝났어요. <Link href={`/r/${code}/result`}>결과 보기</Link>
        </p>
      )}
    </main>
  );
}

function NicknameForm({ code, onJoined }: { code: string; onJoined: (nickname: string) => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await api<{ nickname: string; token: string }>(`/rooms/${code}/join`, {
        body: { nickname: name, token: tokens.part(code) },
      });
      tokens.setPart(code, res.token);
      onJoined(res.nickname);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="card" onSubmit={submit}>
      <h2>닉네임을 넣고 들어가요</h2>
      <p className="muted small">회원가입은 없어요. 같은 기기로 다시 오면 이어서 할 수 있어요.</p>
      <div className="row">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="닉네임" maxLength={20} autoFocus />
        <button className="primary" disabled={busy || !name.trim()}>
          입장
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function ChangeNickname({ code, current, onChanged, disabled }: { code: string; current: string; onChanged: (n: string) => void; disabled: boolean }) {
  if (disabled) return null;
  return (
    <button
      className="link"
      onClick={async () => {
        const next = window.prompt("새 닉네임", current)?.trim();
        if (!next || next === current) return;
        try {
          const res = await api<{ nickname: string }>(`/rooms/${code}/join`, { body: { nickname: next, token: tokens.part(code) } });
          onChanged(res.nickname);
        } catch (err) {
          alert((err as Error).message);
        }
      }}
    >
      닉네임 바꾸기
    </button>
  );
}

function MyEntry({ code, song, editable, onChanged }: { code: string; song: Song; editable: boolean; onChanged: () => void }) {
  const [start, setStart] = useState(fmtTime(song.startSeconds));
  const [msg, setMsg] = useState("");
  const dirty = parseTimeInput(start) !== song.startSeconds;

  async function saveStart() {
    const sec = parseTimeInput(start);
    if (sec === null) return setMsg("시간은 1:30처럼 넣어 주세요.");
    try {
      await api(`/rooms/${code}/entries/${song.id}`, { method: "PATCH", body: { startSeconds: sec }, part: code });
      setMsg("저장했어요.");
      onChanged();
    } catch (err) {
      setMsg((err as Error).message);
    }
  }
  async function remove() {
    if (!confirm(`'${song.title}'을(를) 뺄까요?`)) return;
    try {
      await api(`/rooms/${code}/entries/${song.id}`, { method: "DELETE", part: code });
      onChanged();
    } catch (err) {
      alert((err as Error).message);
    }
  }

  return (
    <SongCard song={song}>
      {editable && (
        <div className="entry-actions">
          {song.platform === "youtube" && (
            <label className="inline">
              시작
              <input className="time-input" value={start} onChange={(e) => setStart(e.target.value)} />
              {dirty && (
                <button type="button" onClick={saveStart}>
                  저장
                </button>
              )}
            </label>
          )}
          <button type="button" className="link danger" onClick={remove}>
            빼기
          </button>
          {msg && <span className="muted small">{msg}</span>}
        </div>
      )}
    </SongCard>
  );
}

function AddSong({ code, onAdded }: { code: string; onAdded: () => void }) {
  const [url, setUrl] = useState("");
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [start, setStart] = useState("0:00");
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const reqId = useRef(0);

  useEffect(() => {
    setPreview(null);
    setError("");
    setConfirmed(false);
    if (!url.trim()) return;
    const id = ++reqId.current;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const pv = await api<LinkPreview>(`/rooms/${code}/preview`, { body: { url }, part: code });
        if (id !== reqId.current) return;
        setPreview(pv);
        setStart(fmtTime(pv.startSeconds));
      } catch (err) {
        if (id === reqId.current) setError((err as Error).message);
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    }, 400);
    return () => clearTimeout(t);
  }, [url, code]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!preview) return;
    const sec = parseTimeInput(start);
    if (sec === null) return setError("시작 시간은 1:30처럼 넣어 주세요.");
    setSaving(true);
    setError("");
    try {
      await api(`/rooms/${code}/entries`, { body: { url, startSeconds: sec, confirmed }, part: code });
      setUrl("");
      setPreview(null);
      onAdded();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2>곡 내기</h2>
      <p className="muted small">유튜브 영상이나 스포티파이 곡 링크 하나를 붙여넣어 주세요. 앱의 '공유 → 링크 복사'로 받은 링크면 돼요.</p>
      <input
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="https://youtu.be/… 또는 https://open.spotify.com/track/…"
        inputMode="url"
        autoComplete="off"
      />
      {loading && <p className="muted small">곡 정보를 가져오는 중…</p>}
      {error && <p className="error">{error}</p>}
      {preview && (
        <div className="preview">
          <SongCard
            song={{
              id: "preview",
              platform: preview.platform,
              externalId: preview.externalId,
              title: preview.title,
              artist: preview.artist,
              thumbnail: preview.thumbnail,
              startSeconds: 0,
              durationSeconds: preview.durationSeconds,
            }}
          >
            {preview.durationSeconds ? <div className="muted small">길이 {fmtTime(preview.durationSeconds)}</div> : null}
          </SongCard>
          {preview.platform === "youtube" ? (
            <label className="inline">
              하이라이트 시작
              <input className="time-input" value={start} onChange={(e) => setStart(e.target.value)} />
              <span className="muted small">예: 1:05 (모일 때 여기서부터 틀어요)</span>
            </label>
          ) : (
            <p className="muted small">스포티파이 곡은 처음부터 재생돼요.</p>
          )}
          {preview.warnings.map((w) => (
            <p className="warn" key={w}>
              {w}
            </p>
          ))}
          {preview.needsConfirm && (
            <label className="inline warn">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              {preview.needsConfirm} 맞으면 체크해 주세요.
            </label>
          )}
          <button className="primary" disabled={saving || (!!preview.needsConfirm && !confirmed)}>
            {saving ? "내는 중…" : "이 곡 내기"}
          </button>
        </div>
      )}
    </form>
  );
}
