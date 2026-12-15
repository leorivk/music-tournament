import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LinkPreview, RoomState, RoomStatus, Song } from "../../shared/types";
import { api, ApiError, copyText, fmtTime, hostLink, inviteLink, parseTimeInput, tokens } from "../api";
import { Bracket } from "../components/Bracket";
import { SongCard } from "../components/SongCard";
import { Stage } from "../components/Stage";
import { SongPlayer } from "../players";
import { Link } from "../router";

// 방 화면 하나로 끝까지 간다: 곡 모으기 → 곡 공개 → 토너먼트 → 결과.
// 모두 같은 주소를 보고, 호스트에게만 진행 버튼이 보인다.

const STEPS: { status: RoomStatus; label: string }[] = [
  { status: "collecting", label: "곡 모으기" },
  { status: "revealed", label: "곡 공개" },
  { status: "playing", label: "토너먼트" },
  { status: "finished", label: "결과" },
];

export type Act = (path: string, body?: unknown, method?: string) => Promise<boolean>;

export default function Room({ code }: { code: string }) {
  const [state, setState] = useState<RoomState | null>(null);
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState(false);
  const version = useRef(0);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? "" : t)), 2400);
  }, []);

  const load = useCallback(async () => {
    const v = version.current;
    try {
      const next = await api<RoomState>(`/rooms/${code}/state`, { room: code });
      // 그사이 내가 뭔가 바꿨다면 오래된 응답은 버린다
      if (v === version.current) setState(next);
      setLoadError("");
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setLoadError(err.message);
    }
  }, [code]);

  // 3초마다 새로 불러온다 (탭이 안 보일 땐 쉰다)
  useEffect(() => {
    load();
    const t = window.setInterval(() => {
      if (!document.hidden) load();
    }, 3000);
    const onVisible = () => !document.hidden && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  // 서버 상태를 바꾸는 요청. 응답이 방 전체 상태면 바로 반영한다.
  const act: Act = useCallback(
    async (path, body, method) => {
      version.current++;
      setBusy(true);
      try {
        const res = await api<unknown>(`/rooms/${code}${path}`, { body: body ?? {}, method, room: code });
        if (res && typeof res === "object" && "room" in res) setState(res as RoomState);
        else await load();
        return true;
      } catch (err) {
        flash((err as Error).message);
        await load();
        return false;
      } finally {
        setBusy(false);
      }
    },
    [code, load, flash],
  );

  if (loadError) {
    return (
      <main className="page narrow">
        <h1>방을 찾지 못했어요</h1>
        <p className="muted">{loadError}</p>
        <Link className="button" href="/">
          처음으로
        </Link>
      </main>
    );
  }
  if (!state) return <main className="page narrow muted">불러오는 중…</main>;

  const { room, isHost, me } = state;
  const stepIndex = STEPS.findIndex((s) => s.status === room.status);
  const wide = room.status === "playing" && isHost;

  return (
    <main className={`page${wide ? " wide" : " narrow"}`}>
      <header className="room-head">
        <div className="row between">
          <Link href="/" className="brand">
            🏆 곡드컵
          </Link>
          <button className="ghost small" onClick={async () => (await copyText(inviteLink(code))) && flash("초대 링크를 복사했어요")}>
            코드 {room.code} · 링크 복사
          </button>
        </div>
        <h1>{room.title}</h1>
        <ol className="steps">
          {STEPS.map((s, i) => (
            <li key={s.status} className={i < stepIndex ? "done" : i === stepIndex ? "now" : ""}>
              <span className="dot">{i < stepIndex ? "✓" : i + 1}</span>
              {s.label}
            </li>
          ))}
        </ol>
      </header>

      {isHost && <HostBar state={state} act={act} busy={busy} flash={flash} />}

      {room.status === "collecting" &&
        (me ? <MySongs state={state} act={act} code={code} flash={flash} reload={load} /> : <JoinForm code={code} onJoined={load} />)}

      {room.status === "collecting" && <People state={state} />}

      {room.status === "revealed" && <SongList state={state} />}

      {room.status === "playing" && state.bracket && (isHost ? <Stage state={state} act={act} busy={busy} flash={flash} /> : <Watch state={state} />)}

      {room.status === "finished" && <Result state={state} />}

      {toast && <div className="toast">{toast}</div>}
    </main>
  );
}

// ---------------------------------------------------------------- 호스트 진행 버튼

function HostBar({ state, act, busy, flash }: { state: RoomState; act: Act; busy: boolean; flash: (m: string) => void }) {
  const { room } = state;
  const [open, setOpen] = useState(false);
  const enough = room.entryCount >= 2;

  let main: React.ReactNode = null;
  let note = "";
  if (room.status === "collecting") {
    note = enough ? `${room.entryCount}곡 모였어요. 다 모이면 공개해 주세요.` : "곡이 2곡 이상 모이면 공개할 수 있어요.";
    main = (
      <button className="primary" disabled={busy || !enough} onClick={() => act("/reveal")}>
        곡 공개하기
      </button>
    );
  } else if (room.status === "revealed") {
    note = `${room.entryCount}곡이 공개됐어요. 준비되면 시작해요.`;
    main = (
      <button className="primary" disabled={busy} onClick={() => act("/start")}>
        토너먼트 시작
      </button>
    );
  } else if (room.status === "playing") {
    note = "두 곡을 듣고, 다 같이 고른 곡을 눌러 주세요.";
  } else {
    note = "토너먼트가 끝났어요.";
  }

  return (
    <section className="card host-bar">
      <div className="row between wrap">
        <div>
          <div className="eyebrow">호스트</div>
          <div>{note}</div>
        </div>
        <div className="row">
          {state.canReopen && (
            <button disabled={busy} onClick={() => act("/reopen")}>
              곡 더 받기
            </button>
          )}
          {main}
          <button className="ghost" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            설정 {open ? "▴" : "▾"}
          </button>
        </div>
      </div>
      {open && <Settings state={state} act={act} busy={busy} flash={flash} />}
    </section>
  );
}

function Settings({ state, act, busy, flash }: { state: RoomState; act: Act; busy: boolean; flash: (m: string) => void }) {
  const { room } = state;
  const locked = room.status === "playing" || room.status === "finished";
  const patch = (body: Record<string, unknown>) => act("", body, "PATCH");
  return (
    <div className="settings">
      <label className="switch">
        <input type="checkbox" checked={room.showSubmitters} disabled={busy} onChange={(e) => patch({ showSubmitters: e.target.checked })} />
        <span>누가 낸 곡인지 같이 보여 주기</span>
      </label>
      <div className="row wrap">
        <label>
          한 사람당
          <select value={room.perPerson} disabled={busy} onChange={(e) => patch({ perPerson: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}곡
              </option>
            ))}
          </select>
        </label>
        <label>
          곡당 듣는 시간
          <select value={room.clipSeconds} disabled={busy} onChange={(e) => patch({ clipSeconds: Number(e.target.value) })}>
            {[15, 30, 45, 60].map((n) => (
              <option key={n} value={n}>
                {n}초
              </option>
            ))}
            <option value={0}>끝까지</option>
          </select>
        </label>
        <label>
          최대
          <select value={room.maxSize} disabled={busy || locked} onChange={(e) => patch({ maxSize: Number(e.target.value) })}>
            {[8, 16, 32].map((n) => (
              <option key={n} value={n}>
                {n}강
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="hint">
        곡이 최대보다 많으면 한 사람당 최소 한 곡은 남기고 무작위로 줄여요.{" "}
        <button className="link" onClick={async () => (await copyText(hostLink(room.code))) && flash("호스트 링크를 복사했어요")}>
          다른 기기에서 진행하려면 호스트 링크 복사
        </button>
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- 입장, 내 곡

function JoinForm({ code, onJoined }: { code: string; onJoined: () => void }) {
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
      onJoined();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="card stack" onSubmit={submit}>
      <h2>닉네임을 넣고 들어가요</h2>
      <div className="row">
        <input className="grow" value={name} onChange={(e) => setName(e.target.value)} placeholder="닉네임" maxLength={20} autoFocus />
        <button className="primary" disabled={busy || !name.trim()}>
          입장
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function MySongs({ state, act, code, flash, reload }: { state: RoomState; act: Act; code: string; flash: (m: string) => void; reload: () => void }) {
  const me = state.me!;
  const left = state.room.perPerson - me.entries.length;
  return (
    <section className="card stack">
      <div className="row between">
        <h2>내 곡</h2>
        <span className="muted small">
          {me.nickname} · {me.entries.length}/{state.room.perPerson}
        </span>
      </div>
      {me.entries.map((s) => (
        <SongCard key={s.id} song={s}>
          <button className="ghost small" onClick={() => act(`/entries/${s.id}`, undefined, "DELETE")}>
            빼기
          </button>
        </SongCard>
      ))}
      {left > 0 ? (
        <AddSong code={code} onAdded={reload} flash={flash} />
      ) : (
        <p className="muted small">다 냈어요. 호스트가 공개하기 전까지는 바꿀 수 있어요.</p>
      )}
    </section>
  );
}

function AddSong({ code, onAdded, flash }: { code: string; onAdded: () => void; flash: (m: string) => void }) {
  const [url, setUrl] = useState("");
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [startText, setStartText] = useState("");
  const [showStart, setShowStart] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  // 링크를 붙여 넣으면 잠깐 뒤 자동으로 곡 정보를 불러온다
  useEffect(() => {
    setPreview(null);
    setError("");
    setConfirmed(false);
    const v = url.trim();
    if (!v) return;
    let cancelled = false;
    const t = window.setTimeout(async () => {
      setLoading(true);
      try {
        const p = await api<LinkPreview>(`/rooms/${code}/preview`, { body: { url: v }, part: code });
        if (cancelled) return;
        setPreview(p);
        setStartText(p.startSeconds ? fmtTime(p.startSeconds) : "");
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [url, code]);

  async function add() {
    if (!preview) return;
    const start = parseTimeInput(startText);
    if (start === null) return setError("시작 시간은 1:30처럼 넣어 주세요.");
    setBusy(true);
    try {
      await api<Song>(`/rooms/${code}/entries`, {
        body: { url: url.trim(), startSeconds: preview.platform === "youtube" ? start : 0, confirmed },
        part: code,
      });
      setUrl("");
      setShowStart(false);
      flash("곡을 냈어요");
      onAdded();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const song: Song | null = preview
    ? { id: "preview", ...preview, startSeconds: parseTimeInput(startText) ?? preview.startSeconds }
    : null;

  return (
    <div className="add-song stack">
      <input
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="유튜브나 스포티파이 링크를 붙여 넣어 주세요"
        inputMode="url"
        autoComplete="off"
      />
      {loading && <p className="muted small">곡 정보를 불러오는 중…</p>}
      {error && <p className="error">{error}</p>}
      {song && preview && (
        <div className="preview stack">
          <SongCard song={song} />
          {preview.warnings.map((w) => (
            <p key={w} className="warn small">
              {w}
            </p>
          ))}
          {preview.platform === "youtube" &&
            (showStart ? (
              <label className="row small">
                여기서부터 틀기
                <input className="time-input" value={startText} onChange={(e) => setStartText(e.target.value)} placeholder="1:30" />
              </label>
            ) : (
              <button className="link small left" onClick={() => setShowStart(true)}>
                하이라이트부터 틀고 싶다면 시작 시간 정하기
              </button>
            ))}
          {preview.needsConfirm && (
            <label className="switch small">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              <span>{preview.needsConfirm}</span>
            </label>
          )}
          <button className="primary" disabled={busy || (!!preview.needsConfirm && !confirmed)} onClick={add}>
            이 곡 내기
          </button>
        </div>
      )}
    </div>
  );
}

function People({ state }: { state: RoomState }) {
  return (
    <section className="card">
      <div className="row between">
        <h3>들어온 사람 {state.participants.length}명</h3>
        <span className="muted small">곡 {state.room.entryCount}개</span>
      </div>
      <ul className="people">
        {state.participants.map((p) => (
          <li key={p.nickname} className={p.count >= state.room.perPerson ? "full" : ""}>
            {p.nickname}
            <span className="count">{p.count}</span>
          </li>
        ))}
      </ul>
      <p className="hint">누가 무슨 곡을 냈는지는 호스트가 공개할 때까지 안 보여요.</p>
    </section>
  );
}

// ---------------------------------------------------------------- 공개, 관전, 결과

function SongList({ state }: { state: RoomState }) {
  return (
    <section className="card">
      <h2>모인 곡 {state.songs?.length ?? 0}개</h2>
      <div className="song-list">
        {state.songs?.map((s) => <SongCard key={s.id} song={s} />)}
      </div>
      {!state.isHost && <p className="hint">호스트가 토너먼트를 시작하면 이 화면에서 대진을 같이 볼 수 있어요.</p>}
    </section>
  );
}

function useSongMap(state: RoomState) {
  return useMemo(() => Object.fromEntries((state.songs ?? []).map((s) => [s.id, s])), [state.songs]);
}

function Watch({ state }: { state: RoomState }) {
  const songs = useSongMap(state);
  const b = state.bracket!;
  const match = b.matches.find((m) => m.id === b.currentMatchId);
  const round = match ? b.progress[match.round] : null;
  return (
    <>
      <section className="card">
        <div className="eyebrow center">{round ? `${round.label} · ${round.done + 1}/${round.total}` : ""}</div>
        {match?.a && match.b ? (
          <div className="watch-vs">
            <SongCard song={songs[match.a]} />
            <div className="vs">VS</div>
            <SongCard song={songs[match.b]} />
          </div>
        ) : (
          <p className="muted center">다음 대결을 준비하고 있어요.</p>
        )}
        <p className="hint center">호스트 화면에서 같이 듣고 골라요.</p>
      </section>
      <details className="card">
        <summary>대진표</summary>
        <Bracket data={b} songs={songs} />
      </details>
    </>
  );
}

function Result({ state }: { state: RoomState }) {
  const songs = useSongMap(state);
  const b = state.bracket;
  const champion = b?.champion ? songs[b.champion] : null;
  const order = ["우승", "준우승", ...[...(b?.roundLabels ?? [])].reverse().slice(1), "추첨에서 빠짐"];
  const ranked = [...(state.songs ?? [])].sort(
    (x, y) => order.indexOf(b?.reached?.[x.id] ?? "") - order.indexOf(b?.reached?.[y.id] ?? ""),
  );
  return (
    <>
      {champion && (
        <section className="card champion">
          <div className="trophy">🏆</div>
          <div className="eyebrow">우승</div>
          <h2>{champion.title}</h2>
          {champion.artist && <p className="muted">{champion.artist}</p>}
          {champion.submitter && <p className="submitter big">{champion.submitter} 님의 곡</p>}
          {state.isHost && (
            <div className={`champion-player ${champion.platform}`}>
              <SongPlayer song={champion} clipSeconds={0} height={champion.platform === "spotify" ? 152 : undefined} />
            </div>
          )}
        </section>
      )}
      <section className="card">
        <h3>전체 순위</h3>
        <div className="song-list">
          {ranked.map((s) => (
            <SongCard key={s.id} song={s} tag={b?.reached?.[s.id]} />
          ))}
        </div>
        {!state.room.showSubmitters && state.isHost && <p className="hint">누가 낸 곡인지 보여 주려면 위 설정에서 켜 주세요.</p>}
      </section>
      {b && (
        <details className="card">
          <summary>대진표</summary>
          <Bracket data={b} songs={songs} />
        </details>
      )}
    </>
  );
}
