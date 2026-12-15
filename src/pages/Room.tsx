import { fillThumb } from "../thumb";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LinkPreview, PlaylistProvider, PlaylistView, RoomState, RoomStatus, Song } from "../../shared/types";
import { api, ApiError, copyText, fmtTime, hostLink, parseTimeInput } from "../api";
import { Bracket } from "../components/Bracket";
import { ProfileBar } from "../components/ProfileBar";
import { SongCard } from "../components/SongCard";
import { Stage, toggleFullscreen } from "../components/Stage";
import { TrackTable } from "../components/TrackTable";
import { cachedRoom, roomHue, STATUS_LABEL, takePreloaded, useRooms } from "../rooms";
import { useWide } from "../useWide";
import { openNewRoom } from "../components/NewRoomDialog";
import { checkYouTubePlayable, SongPlayer } from "../players";
import { Link, navigate } from "../router";

// 방 화면 하나로 끝까지 간다: 곡 모으기 → 곡 공개 → 토너먼트 → 결과.
// 모두 같은 주소를 보고, 호스트에게만 진행 버튼이 보인다.

const STEPS: { status: RoomStatus; label: string }[] = [
  { status: "collecting", label: "곡 모으기" },
  { status: "revealed", label: "곡 공개" },
  { status: "playing", label: "토너먼트" },
  { status: "finished", label: "결과" },
];

/** 서버 상태를 바꾸는 요청. 성공하면 바뀐 방 상태를, 실패하면 null을 돌려준다. */
export type Act = (path: string, body?: unknown, method?: string) => Promise<RoomState | null>;

// 이 탭에서 한 번 본 방은 다시 들어올 때 지난 화면을 먼저 그리고 새로 받는다.
const stateKey = (code: string) => `mt:state:${code}`;
function readStateCache(code: string): RoomState | null {
  try {
    return JSON.parse(sessionStorage.getItem(stateKey(code)) ?? "null") as RoomState | null;
  } catch {
    return null;
  }
}
function writeStateCache(code: string, s: RoomState) {
  try {
    sessionStorage.setItem(stateKey(code), JSON.stringify(s));
  } catch {
    /* 저장 공간이 없으면 넘어간다 */
  }
}

export default function Room({ code }: { code: string }) {
  const [state, setStateRaw] = useState<RoomState | null>(() => readStateCache(code));
  const setState = useCallback(
    (next: RoomState) => {
      setStateRaw(next);
      writeStateCache(code, next);
    },
    [code],
  );
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState(false);
  const version = useRef(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const wideScreen = useWide();

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? "" : t)), 2400);
  }, []);

  const load = useCallback(async () => {
    const v = version.current;
    try {
      const pre = takePreloaded("state");
      const early = pre && pre.code === code ? ((await pre.p) as RoomState | null) : null;
      const next = early ?? (await api<RoomState>(`/rooms/${code}/state`, { room: code }));
      // 그사이 내가 뭔가 바꿨다면 오래된 응답은 버린다
      if (v === version.current) setState(next);
      setLoadError("");
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setLoadError(err.message);
    }
  }, [code, setState]);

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

  // 내가 바꾼 결과를 바로 반영하고, 그 전에 떠난 폴링 응답은 버린다
  const apply = useCallback(
    (next: RoomState) => {
      version.current++;
      setState(next);
    },
    [setState],
  );

  // 서버 상태를 바꾸는 요청. 응답이 방 전체 상태면 바로 반영한다.
  const act: Act = useCallback(
    async (path, body, method) => {
      version.current++;
      setBusy(true);
      try {
        const res = await api<unknown>(`/rooms/${code}${path}`, { body: body ?? {}, method, room: code });
        if (res && typeof res === "object" && "room" in res) {
          apply(res as RoomState);
          return res as RoomState;
        }
        const v = ++version.current;
        const next = await api<RoomState>(`/rooms/${code}/state`, { room: code });
        if (v === version.current) setState(next);
        return next;
      } catch (err) {
        flash((err as Error).message);
        await load();
        return null;
      } finally {
        setBusy(false);
      }
    },
    [code, load, flash, apply, setState],
  );

  // 단계가 바뀌면 진행 메뉴를 접는다
  const status = state?.room.status;
  useEffect(() => setMenuOpen(false), [status]);

  // 관전하는 사람에게도 방금 고른 곡을 알린다 (호스트는 진행 화면에서 따로 알림).
  // 되돌리기로 줄어든 경우엔 알리지 않는다.
  const lastWinner = state?.bracket?.lastWinner ?? null;
  const decided = state?.bracket?.matches.filter((m) => m.winner).length ?? 0;
  const seen = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!state || state.isHost) return;
    const prev = seen.current;
    seen.current = decided;
    if (prev === undefined || decided <= prev || !lastWinner) return;
    const title = state.songs?.find((x) => x.id === lastWinner)?.title;
    if (title) flash(`'${title}' ${state.room.status === "finished" ? "우승!" : "진출!"}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decided, lastWinner]);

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
  if (!state) return <RoomSkeleton code={code} wide={wideScreen} />;

  const { room, isHost, me } = state;
  const stepIndex = STEPS.findIndex((s) => s.status === room.status);
  // 호스트가 진행 중일 땐 TV에 띄우기 좋게 곡에만 집중하는 화면으로
  const focus = room.status === "playing" && isHost;
  const wide = focus || room.status === "finished";

  return (
    <main className={`page${wide ? " wide" : " narrow"}${focus ? " focus" : ""}`}>
      {focus ? (
        <header className="focus-bar">
          {!wideScreen && (
            <Link href="/" className="back">
              방 목록
            </Link>
          )}
          <span className="focus-title">{room.title}</span>
          <div className="row">
            <button className="ghost small" onClick={toggleFullscreen}>
              전체 화면
            </button>
            <button className="ghost small" onClick={() => setMenuOpen((v) => !v)} aria-expanded={menuOpen}>
              {menuOpen ? "메뉴 닫기" : "메뉴"}
            </button>
          </div>
        </header>
      ) : wideScreen ? (
        <RoomBand state={state} stepIndex={stepIndex} />
      ) : (
        <header className="room-head">
          <div className="row between">
            <Link href="/" className="back">
              방 목록
            </Link>
            <ProfileBar />
          </div>
          <h1>{room.title}</h1>
          <ol className="steps" aria-label={`${STEPS.length}단계 중 ${stepIndex + 1}단계`}>
            {STEPS.map((s, i) => (
              <li key={s.status} className={i < stepIndex ? "done" : i === stepIndex ? "now" : ""} aria-current={i === stepIndex ? "step" : undefined}>
                {s.label}
              </li>
            ))}
          </ol>
        </header>
      )}

      {isHost && (!focus || menuOpen) && <HostBar state={state} act={act} busy={busy} flash={flash} />}

      {room.status === "collecting" && (
        <div className="collect-cols">
          {me ? <MySongs state={state} act={act} code={code} flash={flash} onAdded={apply} /> : <JoinCard act={act} busy={busy} />}
          <People state={state} />
        </div>
      )}

      {room.status === "revealed" && <SongList state={state} act={act} busy={busy} flash={flash} />}

      {room.status === "playing" && state.bracket && (isHost ? <Stage state={state} act={act} busy={busy} flash={flash} /> : <Watch state={state} />)}

      {room.status === "finished" && <Result state={state} act={act} busy={busy} flash={flash} />}

      {toast && <div className="toast">{toast}</div>}
    </main>
  );
}

// ---------------------------------------------------------------- PC 화면의 방 머리

/** 스포티파이 플레이리스트 머리처럼: 방마다 다른 색 그라데이션, 표지, 큰 방 이름, 단계 */
function RoomBand({ state, stepIndex }: { state: RoomState; stepIndex: number }) {
  const { room } = state;
  const rooms = useRooms();
  const summary = rooms?.find((r) => r.code === room.code);
  const covers = (state.songs ?? state.me?.entries ?? []).map((s) => s.thumbnail).filter((t): t is string => !!t).slice(0, 4).map(fillThumb);
  return (
    <header className="band" style={{ "--hue": roomHue(room.code) } as React.CSSProperties}>
      {covers.length >= 4 ? (
        <div className="band-cover mosaic" aria-hidden>
          {covers.map((c, i) => (
            <img key={i} src={c} alt="" />
          ))}
        </div>
      ) : covers.length > 0 ? (
        <img className="band-cover" src={covers[0]} alt="" />
      ) : (
        <img className="band-cover logo-cover" src="/logo.png" alt="" />
      )}
      <div className="band-text">
        <div className="band-eyebrow">{STATUS_LABEL[room.status]}</div>
        <h1 className={`band-title${room.title.length > 12 ? " long" : ""}`} title={room.title}>
          {room.title}
        </h1>
        <p className="band-meta">
          {summary?.isHost ? <strong>내 방</strong> : summary?.hostName ? <strong>{summary.hostName} 님의 방</strong> : null}
          {(summary?.isHost || summary?.hostName) && " · "}
          {room.participantCount}명 · 곡 {room.entryCount}개 · 한 사람당 {room.perPerson}곡
        </p>
        <ol className="steps band-steps" aria-label={`${STEPS.length}단계 중 ${stepIndex + 1}단계`}>
          {STEPS.map((st, i) => (
            <li key={st.status} className={i < stepIndex ? "done" : i === stepIndex ? "now" : ""} aria-current={i === stepIndex ? "step" : undefined}>
              {st.label}
            </li>
          ))}
        </ol>
      </div>
    </header>
  );
}

// ---------------------------------------------------------------- 호스트 진행 버튼

function HostBar({ state, act, busy, flash }: { state: RoomState; act: Act; busy: boolean; flash: (m: string) => void }) {
  const { room } = state;
  const [open, setOpen] = useState(false);
  // 다음 단계로 넘어가면 설정은 접어 둔다
  useEffect(() => setOpen(false), [room.status]);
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
            {open ? "설정 닫기" : "설정"}
          </button>
        </div>
      </div>
      {open && <Settings state={state} act={act} busy={busy} flash={flash} />}
    </section>
  );
}

function Settings({ state, act, busy, flash }: { state: RoomState; act: Act; busy: boolean; flash: (m: string) => void }) {
  const { room } = state;
  const collecting = room.status === "collecting";
  const locked = room.status === "playing" || room.status === "finished";
  const patch = (body: Record<string, unknown>) => act("", body, "PATCH");
  return (
    <div className="settings">
      <label className="switch">
        <input type="checkbox" checked={room.showSubmitters} disabled={busy} onChange={(e) => patch({ showSubmitters: e.target.checked })} />
        <span>누가 낸 곡인지 같이 보여 주기</span>
      </label>
      <div className="row wrap">
        {collecting && (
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
        )}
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
        {!locked && (
        <label>
          최대
          <select value={room.maxSize} disabled={busy} onChange={(e) => patch({ maxSize: Number(e.target.value) })}>
            {[8, 16, 32].map((n) => (
              <option key={n} value={n}>
                {n}강
              </option>
            ))}
          </select>
        </label>
        )}
      </div>
      <p className="hint">
        {!locked && "곡이 최대보다 많으면 한 사람당 최소 한 곡은 남기고 무작위로 줄여요. "}
        <button className="link" onClick={async () => (await copyText(hostLink(room.code))) && flash("호스트 링크를 복사했어요")}>
          다른 기기에서 진행하려면 호스트 링크 복사
        </button>
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- 입장, 내 곡

function JoinCard({ act, busy }: { act: Act; busy: boolean }) {
  return (
    <section className="card stack center">
      <h2>이 방에 참가할까요?</h2>
      <p className="muted small">참가하면 곡을 낼 수 있어요.</p>
      <button className="primary big" disabled={busy} onClick={() => act("/join")}>
        참가하기
      </button>
    </section>
  );
}

function MySongs({ state, act, code, flash, onAdded }: { state: RoomState; act: Act; code: string; flash: (m: string) => void; onAdded: (s: RoomState) => void }) {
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
          <button className="ghost" onClick={() => act(`/entries/${s.id}`, undefined, "DELETE")}>
            빼기
          </button>
        </SongCard>
      ))}
      {left > 0 ? (
        <AddSong code={code} onAdded={onAdded} flash={flash} />
      ) : (
        <p className="muted small">다 냈어요. 호스트가 공개하기 전까지는 바꿀 수 있어요.</p>
      )}
    </section>
  );
}

function AddSong({ code, onAdded, flash }: { code: string; onAdded: (s: RoomState) => void; flash: (m: string) => void }) {
  const [url, setUrl] = useState("");
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // 유튜브 영상이 이 브라우저에서 실제로 재생되는지 미리 틀어 본 결과
  const [playCheck, setPlayCheck] = useState<"idle" | "checking" | "ok" | "blocked">("idle");
  const [busy, setBusy] = useState(false);
  const [startText, setStartText] = useState("");
  const [showStart, setShowStart] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  // 링크를 붙여 넣으면 잠깐 뒤 자동으로 곡 정보를 불러온다
  useEffect(() => {
    setPreview(null);
    setError("");
    setConfirmed(false);
    setPlayCheck("idle");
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
        if (p.platform === "youtube") {
          setPlayCheck("checking");
          const problem = await checkYouTubePlayable(p.externalId);
          if (cancelled) return;
          if (problem) {
            setPlayCheck("blocked");
            setError(`${problem} 진행 화면에서 안 나오니 다른 업로드 링크를 넣어 주세요.`);
          } else setPlayCheck("ok");
        }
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
      const next = await api<RoomState>(`/rooms/${code}/entries`, {
        body: { url: url.trim(), startSeconds: preview.platform === "youtube" ? start : 0, confirmed },
        part: code,
        room: code,
      });
      setUrl("");
      setShowStart(false);
      flash("곡을 냈어요");
      if (next && typeof next === "object" && "room" in next) onAdded(next);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const song: Song | null = preview
    ? { id: "preview", ...preview, startSeconds: parseTimeInput(startText) ?? preview.startSeconds }
    : null;
  const blocked = playCheck === "blocked";

  return (
    <div className="add-song stack">
      <input
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="유튜브나 스포티파이 링크를 붙여 넣어 주세요"
        inputMode="url"
        autoComplete="off"
      />
      {loading && <p className="muted small">{playCheck === "checking" ? "이 영상이 재생되는지 확인하는 중…" : "곡 정보를 불러오는 중…"}</p>}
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
            !blocked &&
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
          {preview.needsConfirm && !blocked && (
            <label className="switch small">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              <span>{preview.needsConfirm}</span>
            </label>
          )}
          <button
            className="primary"
            disabled={busy || blocked || playCheck === "checking" || (!!preview.needsConfirm && !confirmed)}
            onClick={add}
          >
            {playCheck === "checking" ? "재생 확인 중…" : "이 곡 내기"}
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
            {p.realName && <span className="real">{p.realName}</span>}
            <span className="count">{p.count}</span>
          </li>
        ))}
      </ul>
      <p className="hint">누가 무슨 곡을 냈는지는 호스트가 공개할 때까지 안 보여요.</p>
    </section>
  );
}

// ---------------------------------------------------------------- 공개, 관전, 결과

function SongList({ state, act, busy, flash }: { state: RoomState; act: Act; busy: boolean; flash: (m: string) => void }) {
  // 호스트는 시작 전까지 장난 링크나 겹친 곡을 뺄 수 있다. 실수하지 않게 한 번 더 묻는다.
  const [confirm, setConfirm] = useState<string | null>(null);
  async function remove(s: Song) {
    if (await act(`/entries/${s.id}`, undefined, "DELETE")) flash(`'${s.title}'을 뺐어요`);
    setConfirm(null);
  }
  const wide = useWide();
  const removeButton = (s: Song) =>
    state.isHost &&
    (confirm === s.id ? (
      <div className="row confirm-remove">
        <button className="ghost small" onClick={() => setConfirm(null)}>
          취소
        </button>
        <button className="danger small" disabled={busy} onClick={() => remove(s)}>
          정말 빼기
        </button>
      </div>
    ) : (
      <button className="ghost small" onClick={() => setConfirm(s.id)}>
        빼기
      </button>
    ));
  if (wide)
    return (
      <section className="band-body">
        <h2 className="section-title">모인 곡 {state.songs?.length ?? 0}개</h2>
        <TrackTable rows={(state.songs ?? []).map((s) => ({ song: s, action: removeButton(s) }))} />
        {state.isHost && <p className="hint">겹친 곡이나 장난 링크는 토너먼트를 시작하기 전까지 뺄 수 있어요.</p>}
        {!state.isHost && <p className="hint">호스트가 토너먼트를 시작하면 이 화면에서 대진을 같이 볼 수 있어요.</p>}
      </section>
    );
  return (
    <section className="card">
      <h2>모인 곡 {state.songs?.length ?? 0}개</h2>
      <div className="song-list">
        {state.songs?.map((s) => (
          <SongCard key={s.id} song={s}>
            {state.isHost &&
              (confirm === s.id ? (
                <div className="row confirm-remove">
                  <button className="ghost small" onClick={() => setConfirm(null)}>
                    취소
                  </button>
                  <button className="danger small" disabled={busy} onClick={() => remove(s)}>
                    정말 빼기
                  </button>
                </div>
              ) : (
                <button className="ghost" onClick={() => setConfirm(s.id)}>
                  빼기
                </button>
              ))}
          </SongCard>
        ))}
      </div>
      {state.isHost && <p className="hint">겹친 곡이나 장난 링크는 토너먼트를 시작하기 전까지 뺄 수 있어요.</p>}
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
  const last = b.lastWinner ? songs[b.lastWinner] : null;
  return (
    <>
      <section className="card watch">
        <div className="watch-round">{round ? `${round.label} · ${round.done + 1}/${round.total}` : ""}</div>
        {last && (
          <p className="last-winner">
            방금 <strong>{last.title}</strong> 진출!
          </p>
        )}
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

function Result({ state, act, busy, flash }: { state: RoomState; act: Act; busy: boolean; flash: (m: string) => void }) {
  const songs = useSongMap(state);
  const wide = useWide();
  const b = state.bracket;
  const champion = b?.champion ? songs[b.champion] : null;
  const order = ["우승", "준우승", ...[...(b?.roundLabels ?? [])].reverse().slice(1), "추첨에서 빠짐"];
  const ranked = [...(state.songs ?? [])].sort(
    (x, y) => order.indexOf(b?.reached?.[x.id] ?? "") - order.indexOf(b?.reached?.[y.id] ?? ""),
  );

  const redoFinal = useCallback(async () => {
    if (await act("/undo")) flash("결승을 다시 골라요");
  }, [act, flash]);

  // 호스트는 Z 키로도 결승을 되돌릴 수 있다
  useEffect(() => {
    if (!state.isHost) return;
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.toLowerCase() === "z") redoFinal();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.isHost, redoFinal]);

  return (
    <>
      {champion && (
        <section className="card champion">
          <div className={`champion-body${state.isHost ? " with-player" : ""}`}>
            <div className="champion-info">
              <div className="champion-eyebrow">우승</div>
              <h2>{champion.title}</h2>
              {champion.artist && <p className="champion-artist">{champion.artist}</p>}
              {champion.submitter && <p className="submitter big">{champion.submitter} 님의 곡</p>}
              <div className="row wrap champion-actions">
                {state.isHost && (
                  <button disabled={busy} onClick={redoFinal}>
                    결승 다시 고르기
                  </button>
                )}
                <button className="primary" onClick={() => openNewRoom() || navigate("/")}>
                  새 방 만들기
                </button>
              </div>
              {state.isHost && (
                <p className="keys left-text">
                  <kbd>Z</kbd> 결승 다시 고르기
                </p>
              )}
            </div>
            {state.isHost && (
              <div className={`champion-player ${champion.platform}`}>
                <SongPlayer song={champion} clipSeconds={0} height={champion.platform === "spotify" ? 152 : undefined} />
              </div>
            )}
          </div>
        </section>
      )}
      <Playlists state={state} act={act} busy={busy} />
      {wide ? (
        <>
          <section className="band-body">
            <h2 className="section-title">전체 순위</h2>
            <TrackTable rows={ranked.map((s) => ({ song: s, tag: b?.reached?.[s.id] }))} tagLabel="결과" />
            {!state.room.showSubmitters && state.isHost && <p className="hint">누가 낸 곡인지 보여 주려면 위 설정에서 켜 주세요.</p>}
          </section>
          {b && (
            <section className="band-body">
              <h2 className="section-title">대진표</h2>
              <Bracket data={b} songs={songs} />
            </section>
          )}
        </>
      ) : (
      <div className="result-grid">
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
          <section className="card">
            <h3>대진표</h3>
            <Bracket data={b} songs={songs} />
          </section>
        )}
      </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- 결과 플레이리스트

const PL_LABEL: Record<PlaylistProvider, string> = { spotify: "스포티파이", youtube: "유튜브 뮤직" };

function Playlists({ state, act, busy }: { state: RoomState; act: Act; busy: boolean }) {
  const { isHost, playlistOptions: options } = state;
  const lists = state.playlists ?? [];
  const byProvider = (p: PlaylistProvider) => lists.find((l) => l.provider === p);
  // 이미 만들었거나 만드는 중이면 고를 수 없다(같은 걸 두 번 만들지 않게)
  const choosable = (["spotify", "youtube"] as PlaylistProvider[]).filter((p) => {
    const l = byProvider(p);
    return options?.[p] === "ready" && (!l || l.stale);
  });
  const [picked, setPicked] = useState<PlaylistProvider[]>([]);
  const [spotifyPublic, setSpotifyPublic] = useState(false);
  useEffect(() => setPicked((cur) => cur.filter((p) => choosable.includes(p))), [choosable.join()]);

  if (!isHost && !lists.length) return null;
  const nothingConnected = isHost && options && !Object.values(options).some((v) => v === "ready");
  if (nothingConnected && !lists.length) {
    return (
      <section className="card playlists">
        <h3>플레이리스트</h3>
        <p className="muted small">관리자 화면에서 스포티파이나 유튜브 계정을 연결하면, 이 결과를 1위부터 순서대로 플레이리스트로 만들 수 있어요.</p>
      </section>
    );
  }

  const make = (providers: PlaylistProvider[]) => act("/playlists", { providers, spotifyPublic });

  return (
    <section className="card playlists">
      <h3>플레이리스트</h3>
      {lists.length > 0 && (
        <div className="playlist-rows">
          {lists.map((l) => (
            <PlaylistRow key={l.provider} list={l} isHost={isHost} busy={busy} retry={() => make([l.provider])} />
          ))}
        </div>
      )}
      {isHost && choosable.length > 0 && (
        <div className="playlist-make">
          <p className="muted small">결과를 1위부터 순서대로 담아요. 다른 곳에서 낸 곡은 제목으로 찾아 넣어요.</p>
          <div className="row wrap">
            {choosable.map((p) => (
              <label key={p} className="check">
                <input
                  type="checkbox"
                  checked={picked.includes(p)}
                  onChange={(e) => setPicked((cur) => (e.target.checked ? [...cur, p] : cur.filter((x) => x !== p)))}
                />
                {PL_LABEL[p]}
              </label>
            ))}
          </div>
          {picked.includes("spotify") && (
            <label className="check small">
              <input type="checkbox" checked={spotifyPublic} onChange={(e) => setSpotifyPublic(e.target.checked)} />
              스포티파이 플레이리스트를 공개로 만들기 (공개해야 다른 사람도 링크로 열 수 있어요)
            </label>
          )}
          <button className="primary" disabled={busy || picked.length === 0} onClick={() => make(picked)}>
            플레이리스트 만들기
          </button>
        </div>
      )}
      {isHost && options && choosable.length === 0 && lists.length < 2 && (
        <p className="muted small">
          {(["spotify", "youtube"] as PlaylistProvider[])
            .filter((p) => options[p] !== "ready" && !byProvider(p))
            .map((p) => `${PL_LABEL[p]}는 관리자 화면에서 계정을 연결하면 만들 수 있어요.`)
            .join(" ")}
        </p>
      )}
    </section>
  );
}

function PlaylistRow({ list: l, isHost, busy, retry }: { list: PlaylistView; isHost: boolean; busy: boolean; retry: () => void }) {
  const label = PL_LABEL[l.provider];
  return (
    <div className={`playlist-row ${l.provider}`}>
      <div className="row between wrap">
        <strong>{label}</strong>
        {l.status === "working" && (
          <span className="muted small">
            만드는 중… {l.added}/{l.total}
          </span>
        )}
        {l.status === "done" && l.url && !l.stale && (
          <a className="button primary small" href={l.url} target="_blank" rel="noreferrer">
            {label}에서 열기
          </a>
        )}
        {l.status === "failed" && isHost && (
          <button className="small" disabled={busy} onClick={retry}>
            다시 시도
          </button>
        )}
      </div>
      {l.status === "failed" && isHost && l.error && <p className="error small">{l.error}</p>}
      {l.stale && isHost && l.status !== "working" && (
        <p className="muted small">결과가 바뀌었어요. 아래에서 다시 골라 만들면 새 순서로 바꿔요.</p>
      )}
      {l.status === "done" && isHost && l.provider === "spotify" && !l.isPublic && (
        <p className="muted small">비공개라 다른 사람은 이 링크로 열 수 없어요.</p>
      )}
      {l.skipped.length > 0 && (
        <details className="small">
          <summary>못 넣은 곡 {l.skipped.length}개</summary>
          <ul>
            {l.skipped.map((x, i) => (
              <li key={i}>
                {x.title} <span className="muted">· {x.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** 방을 처음 불러오는 동안: 글자 대신 화면 모양을 먼저 보여 준다. 방 목록에 있던 방이면 이름과 색도 먼저 그린다. */
function RoomSkeleton({ code, wide }: { code: string; wide: boolean }) {
  const known = cachedRoom(code);
  if (wide) {
    return (
      <main className="page" aria-busy="true" aria-label="방을 불러오는 중">
        <header className="band" style={{ "--hue": roomHue(code) } as React.CSSProperties}>
          <div className="band-cover skel" />
          <div className="band-text">
            {known ? <div className="band-eyebrow">{STATUS_LABEL[known.status]}</div> : <div className="skel skel-line" style={{ width: 90 }} />}
            {known ? (
              <h1 className={`band-title${known.title.length > 12 ? " long" : ""}`}>{known.title}</h1>
            ) : (
              <div className="skel skel-title" />
            )}
            <div className="skel skel-line" style={{ width: 260 }} />
          </div>
        </header>
        <div className="band-body">
          <div className="skel skel-block" />
          <SkeletonRows count={4} />
        </div>
      </main>
    );
  }
  return (
    <main className="page narrow" aria-busy="true" aria-label="방을 불러오는 중">
      <div className="skel skel-line" style={{ width: 80, marginTop: 8 }} />
      {known ? <h1 className="top-gap">{known.title}</h1> : <div className="skel skel-title small top-gap" />}
      <div className="skel skel-line" style={{ width: "100%", height: 6, marginTop: 14 }} />
      <div className="skel skel-block" />
      <div className="skel skel-block tall" />
    </main>
  );
}

export function SkeletonRows({ count }: { count: number }) {
  return (
    <div className="skel-rows" aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skel-row">
          <div className="skel skel-thumb" />
          <div className="grow">
            <div className="skel skel-line" style={{ width: `${55 - i * 7}%` }} />
            <div className="skel skel-line short" />
          </div>
        </div>
      ))}
    </div>
  );
}
