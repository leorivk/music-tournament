import { fillThumb } from "../thumb";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { THEME_NAME } from "../../shared/theme";
import type { LinkPreview, Member, PlaylistProvider, PlaylistView, RoomState, RoomStatus, Song } from "../../shared/types";
import { api, ApiError, copyText, fmtTime, getProfile, hostLink, inviteLink, parseTimeInput, tokens } from "../api";
import { ignoreShortcut } from "../keys";
import { Bracket } from "../components/Bracket";
import { DeleteRoom } from "../components/DeleteRoom";
import { LineFigure } from "../components/LineFigure";
import { CannotOpen, Notice, SlowNote } from "../components/States";
import { reported, useRetry } from "../net";
import { ProfileBar } from "../components/ProfileBar";
import { SongCard } from "../components/SongCard";
import { Stage, toggleFullscreen } from "../components/Stage";
import { TrackTable } from "../components/TrackTable";
import { cachedRoom, clearJustCreated, isDeleted, justCreated, refreshRooms, statusLabel, takePreloaded, useRooms } from "../rooms";
import { tidySong } from "../songText";
import { useWide } from "../useWide";
import { checkYouTubePlayable, SongPlayer } from "../players";
import { Link } from "../router";
import { ThemeRoom } from "./Theme";

// 방 화면 하나로 끝까지 간다: 곡 모으기 → 곡 공개 → 토너먼트 → 결과.
// 모두 같은 주소를 보고, 호스트에게만 진행 버튼이 보인다.

type StepItem = { status: RoomStatus; label: string };
const TOURNAMENT_STEPS: StepItem[] = [
  { status: "collecting", label: "곡 모으기" },
  { status: "revealed", label: "곡 공개" },
  { status: "playing", label: "토너먼트" },
  { status: "finished", label: "결과" },
];
const THEME_STEPS: StepItem[] = [
  { status: "collecting", label: "모이기" },
  { status: "playing", label: THEME_NAME },
  { status: "finished", label: "결과" },
];
const stepsOf = (state: RoomState) => (state.theme ? THEME_STEPS : TOURNAMENT_STEPS);
/** "한 사람당 2곡". 주제 선곡은 주제 수 */
const quota = (state: RoomState) => (state.theme ? `주제 ${state.theme.rounds}개` : `한 사람당 ${state.room.perPerson}곡`);

/** 서버 상태를 바꾸는 요청. 성공하면 바뀐 방 상태를, 실패하면 null을 돌려준다. */
export type Act = (path: string, body?: unknown, method?: string) => Promise<RoomState | null>;

// 이 탭에서 한 번 본 방은 다시 들어올 때 지난 화면을 먼저 그리고 새로 받는다.
// 같은 탭에서 다른 사람으로 바꾸면 예전 사람의 화면(본명 포함)이 보이지 않게 내 정보마다 따로 둔다.
const stateKey = (code: string) => `mt:state:${code}:${(getProfile()?.token ?? "").slice(0, 12)}`;
/** 곡 제목과 가수를 화면에 보여 줄 모양으로 다듬는다. 곡이 보이는 모든 화면이 이 값을 쓴다. */
export const tidyState = (s: RoomState): RoomState => ({
  ...s,
  songs: s.songs?.map(tidySong) ?? null,
  me: s.me && { ...s.me, entries: s.me.entries.map(tidySong) },
  theme: s.theme && {
    ...s.theme,
    songs: s.theme.songs.map(tidySong),
    results: s.theme.results.map((r) => ({ ...r, songs: r.songs.map(tidySong) })),
  },
});
function readStateCache(code: string): RoomState | null {
  try {
    return JSON.parse(sessionStorage.getItem(stateKey(code)) ?? "null") as RoomState | null;
  } catch {
    return null;
  }
}
export function writeStateCache(code: string, s: RoomState) {
  if (isDeleted(code)) return;
  try {
    sessionStorage.setItem(stateKey(code), JSON.stringify(s));
  } catch {
    /* 저장 공간이 없으면 넘어간다 */
  }
}

export default function Room({ code }: { code: string }) {
  const [state, setStateRaw] = useState<RoomState | null>(() => readStateCache(code));
  const setState = useCallback(
    (raw: RoomState) => {
      const next = tidyState(raw);
      setStateRaw(next);
      writeStateCache(code, next);
    },
    [code],
  );
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState(false);
  const version = useRef(0);
  // 서버에서 받아 온 횟수. 처음 두 번(이 탭에 저장해 둔 화면과 새로 받은 화면)은 알림을 띄우지 않는다.
  const fetched = useRef(0);
  const [failed, setFailed] = useState(false);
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
      fetched.current++;
      if (v === version.current) setState(next);
      setLoadError("");
      setFailed(false);
      reported(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return setLoadError(err.message);
      setFailed(true);
      reported(false);
    }
  }, [code, setState]);

  useRetry(load);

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
        // 왼쪽 방 목록도 바로 같은 값으로 바꾼다
        refreshRooms();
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

  // 색종이는 결승을 고르는 순간을 보고 있던 사람에게만. 끝난 방을 다시 열 때는 떨어지지 않는다
  const [celebrate, setCelebrate] = useState(false);
  const prevStatus = useRef<RoomStatus | undefined>(undefined);
  useEffect(() => {
    if (!status || prevStatus.current === status) return;
    setCelebrate(prevStatus.current === "playing" && status === "finished");
    prevStatus.current = status;
  }, [status]);

  // 관전하는 사람에게도 방금 고른 곡을 알린다 (호스트는 진행 화면에서 따로 알림).
  // 되돌리기로 줄어든 경우엔 알리지 않는다.
  const lastWinner = state?.bracket?.lastWinner ?? null;
  const decided = state?.bracket?.matches.filter((m) => m.winner).length ?? 0;
  const seen = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!state || state.isHost) return;
    const prev = seen.current;
    seen.current = decided;
    // 새로 고침해서 처음 받은 화면이면 자리를 비운 사이 고른 것까지 다시 알리지 않는다
    if (prev === undefined || fetched.current < 2 || decided <= prev || !lastWinner) return;
    const title = state.songs?.find((x) => x.id === lastWinner)?.title;
    if (title) flash(`'${title}' ${state.room.status === "finished" ? "우승!" : "진출!"}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decided, lastWinner]);

  // 호스트가 PC에서 진행할 땐 왼쪽 방 목록을 접고 무대처럼 크게 보여 준다
  const stageMode = wideScreen && status === "playing" && !!state?.isHost && !state.theme && !loadError;
  useEffect(() => {
    document.body.classList.toggle("stage-mode", stageMode);
    return () => document.body.classList.remove("stage-mode");
  }, [stageMode]);

  // 방금 만든 방이면 방 이름으로 포커스를 옮긴다(화면 읽기 프로그램이 새 방에 왔다고 읽게)
  const loaded = !!state;
  useEffect(() => {
    if (!loaded || justCreated !== code) return;
    clearJustCreated();
    window.setTimeout(() => document.getElementById("room-title")?.focus(), 60);
  }, [loaded, code]);

  if (loadError)
    return (
      <main className="page narrow">
        <Notice
          title="방을 찾지 못했어요"
          action={
            <Link className="button primary" href="/">
              방 목록 보기
            </Link>
          }
        >
          지워진 방이거나 주소가 조금 달라요. 받은 링크를 다시 눌러 보세요.
        </Notice>
      </main>
    );
  if (!state && failed)
    return (
      <main className="page narrow">
        <CannotOpen what="방을 열지 못했어요" />
      </main>
    );
  if (!state) return <RoomSkeleton code={code} wide={wideScreen} />;

  const { room, isHost, me } = state;
  const steps = stepsOf(state);
  const stepIndex = steps.findIndex((s) => s.status === room.status);
  // 호스트가 진행 중일 땐 TV에 띄우기 좋게 곡에만 집중하는 화면으로
  const focus = room.status === "playing" && isHost && !state.theme;
  const wide = focus || (room.status === "finished" && !state.theme);
  const ended = room.status === "finished" && !!state.bracket?.champion;

  const toastSlot = (
    <div className="toast-slot" role="status" aria-live="polite">
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
  // 주제 선곡 중에는 머리를 접고 지금 할 일(곡 고르기, 점수 매기기)만 남긴다
  if (state.theme && room.status === "playing") {
    return (
      <main className="page narrow theme-page">
        <header className="theme-head">
          <Link href="/" className="back">
            방 목록
          </Link>
          <h1 id="room-title" tabIndex={-1}>
            {room.title}
          </h1>
        </header>
        <ThemeRoom state={state} act={act} busy={busy} flash={flash} code={code} apply={apply} />
        {toastSlot}
      </main>
    );
  }

  return (
    <main className={`page${wide ? " wide" : " narrow"}${focus ? " focus" : ""}`}>
      {focus ? (
        <header className="focus-bar">
          <Link href="/" className="back">
            방 목록
          </Link>
          <span className="focus-title">
            {room.title}
            <span className="focus-step"> · {stepIndex + 1}/4단계 토너먼트</span>
          </span>
          <div className="row">
            <button className="ghost small" onClick={toggleFullscreen}>
              전체 화면
            </button>
            <button className="ghost small" onClick={() => setMenuOpen((v) => !v)} aria-expanded={menuOpen}>
              {menuOpen ? "메뉴 닫기" : "메뉴"}
            </button>
          </div>
        </header>
      ) : ended ? (
        <WinnerHero state={state} act={act} busy={busy} flash={flash} wide={wideScreen} celebrate={celebrate} settingsOpen={menuOpen} onSettings={() => setMenuOpen((v) => !v)} />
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
          <h1 id="room-title" tabIndex={-1}>
            {room.title}
          </h1>
          <p className="room-meta muted small">
            {state.isOwner ? "내 방" : cachedRoom(code)?.hostName ? `${cachedRoom(code)!.hostName} 님의 방` : null}
            {(state.isOwner || cachedRoom(code)?.hostName) && " · "}
            {room.participantCount}명 ·{state.theme && room.status === "collecting" ? "" : ` 곡 ${room.entryCount}개 ·`} {quota(state)}
          </p>
          <ol className={`steps${state.theme ? " three" : ""}`} aria-label={`${steps.length}단계 중 ${stepIndex + 1}단계`}>
            {steps.map((s, i) => (
              <li key={s.status} className={i < stepIndex ? "done" : i === stepIndex ? "now" : ""} aria-current={i === stepIndex ? "step" : undefined}>
                {s.label}
              </li>
            ))}
          </ol>
        </header>
      )}

      {/* 끝난 방의 설정은 우승 화면의 '설정' 버튼으로 연다 */}
      {isHost && ended && menuOpen && (
        <section className="card settings-card">
          <Settings state={state} act={act} busy={busy} flash={flash} />
        </section>
      )}
      {state.theme && <ThemeRoom state={state} act={act} busy={busy} flash={flash} code={code} apply={apply} celebrate={celebrate} />}

      {isHost && !state.theme && !ended && (!focus || menuOpen) && <HostBar state={state} act={act} busy={busy} flash={flash} />}

      {room.status === "collecting" && !state.theme && (
        <div className="collect-cols">
          {me ? <MySongs state={state} act={act} code={code} flash={flash} onAdded={apply} /> : <JoinCard act={act} busy={busy} />}
          <People state={state} flash={flash} />
        </div>
      )}

      {room.status === "revealed" && <SongList state={state} act={act} busy={busy} flash={flash} />}

      {room.status === "playing" && state.bracket && (isHost ? <Stage state={state} act={act} busy={busy} flash={flash} /> : <Watch state={state} />)}

      {room.status === "finished" && !state.theme && <Result state={state} act={act} busy={busy} flash={flash} />}

      {toastSlot}
    </main>
  );
}

// ---------------------------------------------------------------- PC 화면의 방 머리

/** 머리 배경: 표지를 크게 흐려서 깐다. 색은 언제나 그 방의 곡에서 나온다. 표지가 없으면 무채색 그대로. */
function BandArt({ src }: { src?: string }) {
  return src ? <div className="band-art" style={{ backgroundImage: `url("${src}")` }} aria-hidden /> : null;
}

/** 스포티파이 플레이리스트 머리처럼: 표지에서 온 배경, 표지, 큰 방 이름, 단계 */
function RoomBand({ state, stepIndex }: { state: RoomState; stepIndex: number }) {
  const { room } = state;
  const rooms = useRooms();
  const summary = rooms?.find((r) => r.code === room.code);
  // 곡 모으는 중에는 누구에게나 로고만 보여 준다(공개 전에 낸 곡이 드러나지 않게).
  // 끝난 방은 우승곡을 표지로 쓴다.
  const champion = room.status === "finished" && state.bracket?.champion ? state.songs?.find((x) => x.id === state.bracket!.champion) : null;
  const steps = stepsOf(state);
  const source = state.theme ? state.theme.results.flatMap((r) => r.songs.filter((s) => s.winner)) : room.status === "collecting" ? [] : champion ? [champion] : (state.songs ?? []);
  const covers = source.map((s) => s.thumbnail).filter((t): t is string => !!t).slice(0, 4).map(fillThumb);
  return (
    <header className="band">
      <BandArt src={covers[0]} />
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
        <div className="band-eyebrow">{state.theme && room.status !== "playing" ? `${THEME_NAME} · ${statusLabel(room)}` : statusLabel(room)}</div>
        <h1 id="room-title" tabIndex={-1} className={`band-title${room.title.length > 12 ? " long" : ""}`} title={room.title}>
          {room.title}
        </h1>
        <p className="band-meta">
          {summary?.isHost ? <strong>내 방</strong> : summary?.hostName ? <strong>{summary.hostName} 님의 방</strong> : null}
          {(summary?.isHost || summary?.hostName) && " · "}
          {room.participantCount}명 ·{state.theme && room.status === "collecting" ? "" : ` 곡 ${room.entryCount}개 ·`} {quota(state)}
        </p>
        <ol className={`steps band-steps${state.theme ? " three" : ""}`} aria-label={`${steps.length}단계 중 ${stepIndex + 1}단계`}>
          {steps.map((st, i) => (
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
  const invite = async () => (await copyText(inviteLink(room.code))) && flash("참가 링크를 복사했어요. 친구들에게 보내 주세요");
  if (room.status === "collecting") {
    note = enough ? `${room.entryCount}곡 모였어요. 다 모이면 공개해 주세요.` : "곡이 2곡 이상 모이면 공개할 수 있어요.";
    // 곡이 모이기 전에는 친구를 부르는 게 먼저라 참가 링크를 큰 버튼으로, 모인 뒤에는 공개를 큰 버튼으로
    main = (
      <>
        <button className={enough ? "" : "primary"} onClick={invite}>
          참가 링크 복사
        </button>
        <button className={enough ? "primary" : ""} disabled={busy || !enough} onClick={() => act("/reveal")}>
          곡 공개하기
        </button>
      </>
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
        <div className="row wrap host-actions">
          {/* 토너먼트 중에는 실수로 대진이 사라지지 않게 '곡 더 받기'를 두지 않는다 */}
          {state.canReopen && room.status === "revealed" && (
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

export function Settings({ state, act, busy, flash }: { state: RoomState; act: Act; busy: boolean; flash: (m: string) => void }) {
  const { room } = state;
  const collecting = room.status === "collecting";
  const theme = !!state.theme;
  const locked = theme || room.status === "playing" || room.status === "finished";
  const patch = (body: Record<string, unknown>) => act("", body, "PATCH");
  return (
    <div className="settings">
      {/* 주제 선곡은 라운드 결과에서 늘 낸 사람을 공개한다 */}
      {!theme && <label className="switch">
        <input type="checkbox" checked={room.showSubmitters} disabled={busy} onChange={(e) => patch({ showSubmitters: e.target.checked })} />
        <span>누가 낸 곡인지 같이 보여 주기</span>
      </label>}
      {/* 끝난 방에서는 바꿔도 달라지는 게 없는 값이라 숨긴다 */}
      {room.status !== "finished" && <div className="settings-grid">
        {collecting && !theme && (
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
            {(theme ? [30, 45, 60, 90, 120] : [15, 30, 45, 60]).map((n) => (
              <option key={n} value={n}>
                {n}초
              </option>
            ))}
            <option value={0}>끝까지</option>
          </select>
        </label>
        {!locked && (
        <label>
          토너먼트 크기(최대)
          <select value={room.maxSize} disabled={busy} onChange={(e) => patch({ maxSize: Number(e.target.value) })}>
            {[8, 16, 32].map((n) => (
              <option key={n} value={n}>
                {n}강
              </option>
            ))}
          </select>
        </label>
        )}
      </div>}
      {!locked && <p className="hint">곡이 최대보다 많으면 한 사람당 최소 한 곡은 남기고 무작위로 줄여요.</p>}
      <Hosts state={state} act={act} busy={busy} flash={flash} />
      {/* 링크에 넣을 열쇠는 방을 만든 기기나 진행자 링크를 연 기기에만 있다 */}
      {tokens.host(room.code) && <p className="hint">
        <button className="link" onClick={async () => (await copyText(hostLink(room.code))) && flash("호스트 링크를 복사했어요")}>
          다른 기기에서 진행하려면 호스트 링크 복사
        </button>{" "}
        이 링크는 호스트 전용이에요. 단톡방에는 방 주소(참가 링크)를 보내 주세요.
      </p>}
      {state.canDelete && <DeleteRoom state={state} />}
    </div>
  );
}

/** 지금 호스트를 보여 주고, 회원 중에서 여러 명을 한 번에 추가하거나 한 명씩 뺀다. 방을 만든 사람은 항상 호스트다. */
function Hosts({ state, act, busy, flash }: { state: RoomState; act: Act; busy: boolean; flash: (m: string) => void }) {
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const hosts = state.hosts ?? [];
  const close = () => {
    setAdding(false);
    window.setTimeout(() => addButton.current?.focus(), 0);
  };
  const add = async (picked: Member[]) => {
    if (!(await act("/hosts", { userIds: picked.map((m) => m.id) }))) return;
    flash(`${picked[0].nickname} 님${picked.length > 1 ? ` 외 ${picked.length - 1}명` : ""}을 호스트로 추가했어요`);
    close();
  };
  return (
    <section className="hosts" aria-labelledby="hosts-title">
      <h3 id="hosts-title">호스트 {hosts.length}명</h3>
      <ul className="host-list">
        {hosts.map((h, i) => (
          <li key={h.id ?? i}>
            <span className="host-name">{h.nickname}</span>
            {h.creator ? (
              <span className="muted small">방 만든 사람</span>
            ) : h.id ? (
              <button
                className="ghost small"
                disabled={busy}
                onClick={async () => (await act(`/hosts/${h.id}`, undefined, "DELETE")) && flash(`${h.nickname} 님을 호스트에서 뺐어요`)}
                aria-label={`${h.nickname} 호스트 해제`}
              >
                해제
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {adding ? (
        <MemberPicker code={state.room.code} busy={busy} onAdd={add} onClose={close} />
      ) : (
        <button ref={addButton} className="outline host-add" onClick={() => setAdding(true)}>
          호스트 추가
        </button>
      )}
    </section>
  );
}

function MemberPicker({ code, busy, onAdd, onClose }: { code: string; busy: boolean; onAdd: (m: Member[]) => void; onClose: () => void }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [error, setError] = useState("");
  const [tries, setTries] = useState(0);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 누른 버튼이 사라지므로 포커스를 이 칸으로 옮긴다
    box.current?.focus();
  }, []);
  useEffect(() => {
    let gone = false;
    setError("");
    api<Member[]>(`/rooms/${code}/members`, { room: code })
      .then((m) => !gone && setMembers(m))
      .catch(() => !gone && setError("회원 목록을 불러오지 못했어요."));
    return () => {
      gone = true;
    };
  }, [code, tries]);

  const candidates = useMemo(() => (members ?? []).filter((m) => !m.isHost), [members]);
  const q = query.trim().toLowerCase();
  const shown = q ? candidates.filter((m) => `${m.nickname} ${m.realName ?? ""}`.toLowerCase().includes(q)) : candidates;
  const chosen = candidates.filter((m) => picked.includes(m.id));

  return (
    <div className="member-picker" ref={box} tabIndex={-1} role="group" aria-label="호스트로 추가할 회원">
      <p className="hint">고른 사람이 이 방을 열면 진행 버튼이 보여요. 방에 참가하지 않았어도 돼요.</p>
      {error && (
        <p className="error">
          {error}{" "}
          <button className="link" onClick={() => setTries((n) => n + 1)}>
            다시 불러오기
          </button>
        </p>
      )}
      {!members && !error && <p className="muted small">회원을 불러오는 중…</p>}
      {members && candidates.length === 0 && <p className="muted small">추가할 회원이 없어요. 모두 이미 호스트예요.</p>}
      {candidates.length > 8 && (
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="닉네임으로 찾기" aria-label="회원 찾기" autoComplete="off" />
      )}
      {candidates.length > 0 && (
        <ul className="member-list">
          {shown.map((m) => (
            <li key={m.id}>
              <label className="member">
                <input
                  type="checkbox"
                  checked={picked.includes(m.id)}
                  onChange={(e) => setPicked((cur) => (e.target.checked ? [...cur, m.id] : cur.filter((x) => x !== m.id)))}
                />
                <span className="member-name">
                  {m.nickname} {m.realName && <span className="muted">{m.realName}</span>}
                </span>
                <span className="member-note">
                  {[
                    m.joined ? "이 방 참가" : "",
                    m.same ? `${new Date(m.same.since).toLocaleDateString("ko-KR", { month: "long", day: "numeric" })} 가입, 방 ${m.same.rooms}개` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </label>
            </li>
          ))}
          {shown.length === 0 && <li className="muted small member-none">찾는 회원이 없어요.</li>}
        </ul>
      )}
      <div className="row wrap">
        <button className="primary" disabled={busy || chosen.length === 0} onClick={() => onAdd(chosen)}>
          {chosen.length ? `${chosen.length}명 호스트로 추가` : "추가할 사람을 골라 주세요"}
        </button>
        <button className="ghost" onClick={onClose}>
          취소
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 입장, 내 곡

export function JoinCard({ act, busy, note = "참가하면 곡을 낼 수 있어요." }: { act: Act; busy: boolean; note?: string }) {
  return (
    <section className="card stack center">
      <h2>이 방에 참가할까요?</h2>
      <p className="muted small">{note}</p>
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
          <button className="ghost" onClick={() => act(`/entries/${s.id}`, undefined, "DELETE")} aria-label={`${s.title} 빼기`}>
            빼기
          </button>
        </SongCard>
      ))}
      {left > 0 ? (
        <AddSong code={code} onAdded={onAdded} flash={flash} />
      ) : (
        <div className="wait-block">
          <LineFigure
            name="turntable"
            className="wait-figure"
            fallback={<p className="muted small">다 냈어요. 호스트가 공개하기 전까지는 바꿀 수 있어요.</p>}
          >
            <div className="wait-note">
              <h3>다 냈어요</h3>
              <p className="muted small">호스트가 공개하기 전까지는 바꿀 수 있어요.</p>
            </div>
          </LineFigure>
        </div>
      )}
    </section>
  );
}

/** replace를 주면 새로 내는 대신 그 곡을 바꾼다. 새 곡을 낼 때까지 원래 곡은 그대로 있다 */
/** 유튜브에서 찾아보는 버튼. 돌아와서 바로 붙여 넣게 onGo에서 칸을 비운다 */
function FindOnYouTube({ words, onGo }: { words: string; onGo: () => void }) {
  return (
    <a className="button primary find" href={`https://www.youtube.com/results?search_query=${encodeURIComponent(words)}`} target="_blank" rel="noreferrer" onClick={() => window.setTimeout(onGo, 0)}>
      유튜브에서 ‘{words}’ 찾기
    </a>
  );
}

/** theme: 주제 선곡에서는 제목만 적은 사람을 유튜브로 보내 주고, '큰 화면'이라고 부른다 */
export function AddSong({ code, onAdded, flash, replace, theme }: { code: string; onAdded: (s: RoomState) => void; flash: (m: string) => void; replace?: string; theme?: boolean }) {
  const [url, setUrl] = useState("");
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [error, setError] = useState("");
  // 링크가 아니라 제목을 적었을 때, 그 제목
  const [words, setWords] = useState("");
  const [loading, setLoading] = useState(false);
  // 유튜브 영상이 이 브라우저에서 실제로 재생되는지 미리 틀어 본 결과
  const [playCheck, setPlayCheck] = useState<"idle" | "checking" | "ok" | "blocked">("idle");
  const [busy, setBusy] = useState(false);
  const [startText, setStartText] = useState("");
  const [showStart, setShowStart] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  // 재생 확인이 막혔다고 해도 이 기기·네트워크만의 문제일 수 있어서, 알고 내는 길을 열어 둔다
  const [override, setOverride] = useState(false);
  const timeRef = useRef<HTMLInputElement>(null);

  // 링크를 붙여 넣으면 잠깐 뒤 자동으로 곡 정보를 불러온다
  useEffect(() => {
    setPreview(null);
    setError("");
    setWords("");
    setConfirmed(false);
    setOverride(false);
    setPlayCheck("idle");
    const v = url.trim();
    if (!v) return;
    let cancelled = false;
    const t = window.setTimeout(async () => {
      if (theme && !/https?:|spotify:|\.(com|be|link)\b/i.test(v)) return setWords(v);
      setLoading(true);
      try {
        const p = await api<LinkPreview>(`/rooms/${code}/preview`, { body: { url: v, replace }, part: code });
        if (cancelled) return;
        setPreview(p);
        setStartText(p.startSeconds ? fmtTime(p.startSeconds) : "");
        if (p.platform === "youtube") {
          setPlayCheck("checking");
          const problem = await checkYouTubePlayable(p.externalId);
          if (cancelled) return;
          if (problem) {
            setPlayCheck("blocked");
            setError(theme ? "이 영상은 큰 화면에서 안 나올 수 있어요. 같은 곡의 다른 영상 링크를 넣어 주세요." : `${problem} 진행 화면에서 안 나올 수 있으니 다른 업로드 링크를 넣어 주세요.`);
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
  }, [url, code, replace, theme]);

  // 시작 시간: 비워 두면 처음부터. 분:초(1:30)나 초(90)만 받고, 곡 길이보다 길면 안 된다.
  const startSeconds = showStart ? parseTimeInput(startText) : (preview?.startSeconds ?? 0);
  const duration = preview?.durationSeconds ?? null;
  const startError =
    !showStart || !preview
      ? ""
      : startSeconds === null
        ? "분:초로 적어 주세요. 예: 1:30"
        : duration && startSeconds >= duration
          ? `곡 길이(${fmtTime(duration)})보다 앞이어야 해요.`
          : "";

  async function add() {
    if (!preview || startError) return;
    const start = startSeconds ?? 0;
    setBusy(true);
    try {
      const next = await api<RoomState>(`/rooms/${code}/entries`, {
        body: { url: url.trim(), startSeconds: preview.platform === "youtube" ? start : 0, confirmed, replace },
        part: code,
        room: code,
      });
      setUrl("");
      setShowStart(false);
      flash(replace ? "곡을 바꿨어요" : "곡을 냈어요");
      if (next && typeof next === "object" && "room" in next) onAdded(next);
    } catch (err) {
      setError((err as Error).message);
      // 듣기가 시작되면 이 칸이 곧 사라지므로, 원래 곡이 남았다는 말은 알림으로도 보여 준다
      if (replace) flash((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const song: Song | null = preview
    ? { id: "preview", ...tidySong(preview), startSeconds: showStart && !startError ? (startSeconds ?? 0) : preview.startSeconds }
    : null;
  const blocked = playCheck === "blocked" && !override;

  return (
    <div className="add-song stack">
      <input
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder={theme ? "여기에 링크 붙여 넣기" : "유튜브나 스포티파이 링크를 붙여 넣어 주세요"}
        inputMode="url"
        autoComplete="off"
        aria-invalid={!!error}
        aria-describedby={error ? "add-song-error" : undefined}
      />
      {error && (
        <p className="error under-input" id="add-song-error">
          {error}
        </p>
      )}
      {words && (
        <>
          <p className="under-input">제목으로는 못 내요. 유튜브에서 곡을 찾아 링크를 복사해 와 주세요.</p>
          <FindOnYouTube words={words} onGo={() => setUrl("")} />
        </>
      )}
      {playCheck === "blocked" && theme && preview && !override && <FindOnYouTube words={[preview.artist, preview.title].filter(Boolean).join(" ")} onGo={() => setUrl("")} />}
      {playCheck === "blocked" && (
        <label className="switch small override">
          <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} />
          <span>{theme ? "그래도 이 링크로 낼게요" : "다른 기기에서는 잘 나와요. 그래도 이 링크로 낼게요"}</span>
        </label>
      )}
      {loading && <p className="muted small">{playCheck === "checking" ? "이 영상이 재생되는지 확인하는 중…" : "곡 정보를 불러오는 중…"}</p>}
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
              <div className="start-field">
                <label className="row small" htmlFor="start-time">
                  여기서부터 틀기
                </label>
                <input
                  id="start-time"
                  ref={timeRef}
                  className={`time-input${startError ? " invalid" : ""}`}
                  value={startText}
                  onChange={(e) => setStartText(e.target.value)}
                  placeholder="예: 1:30"
                  inputMode="numeric"
                  aria-invalid={!!startError}
                  aria-describedby="start-time-help"
                />
                <p id="start-time-help" className={startError ? "error small" : "hint"}>
                  {startError || "분:초로 적어 주세요 (예: 1:30). 비워 두면 처음부터 틀어요."}
                </p>
              </div>
            ) : (
              <button
                className="link small left"
                onClick={() => {
                  setShowStart(true);
                  window.setTimeout(() => timeRef.current?.focus(), 0);
                }}
              >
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
            disabled={busy || blocked || !!startError || playCheck === "checking" || (!!preview.needsConfirm && !confirmed)}
            onClick={add}
          >
            {playCheck === "checking" ? "재생 확인 중…" : replace ? "이 곡으로 바꾸기" : "이 곡 내기"}
          </button>
        </div>
      )}
    </div>
  );
}

function People({ state, flash }: { state: RoomState; flash: (m: string) => void }) {
  const alone = state.participants.length <= 1;
  return (
    <section className="card">
      <div className="row between">
        <h2>들어온 사람 {state.participants.length}명</h2>
        <span className="muted small">곡 {state.room.entryCount}개</span>
      </div>
      <ul className="people">
        {state.participants.map((p) => (
          <li key={p.nickname} className={p.count >= state.room.perPerson ? "full" : ""}>
            {p.nickname}
            {p.realName && <span className="real">{p.realName}</span>}
            {p.role && <span className="host-tag">호스트</span>}
            <span className="count" title="낸 곡 수">
              {p.count}/{state.room.perPerson}곡
            </span>
          </li>
        ))}
      </ul>
      {(state.hosts ?? []).some((h) => !h.joined) && (
        <p className="hint">호스트: {(state.hosts ?? []).map((h) => h.nickname).join(", ")}</p>
      )}
      {alone && <p className="invite-hint">친구에게 방 주소를 보내면 같이 곡을 모을 수 있어요.</p>}
      {/* 호스트는 위 호스트 칸에 참가 링크 버튼이 있다 */}
      {!state.isHost && (
        <button className="invite-button" onClick={async () => (await copyText(inviteLink(state.room.code))) && flash("참가 링크를 복사했어요")}>
          참가 링크 복사
        </button>
      )}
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
    state.isHost ? (
      confirm === s.id ? (
        <div className="row confirm-remove">
          <button className="ghost small" onClick={() => setConfirm(null)} aria-label={`${s.title} 빼기 취소`}>
            취소
          </button>
          <button className="danger small" disabled={busy} onClick={() => remove(s)} aria-label={`${s.title} 정말 빼기`}>
            정말 빼기
          </button>
        </div>
      ) : (
        <button className="ghost small" onClick={() => setConfirm(s.id)} aria-label={`${s.title} 빼기`}>
          빼기
        </button>
      )
    ) : undefined;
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
                  <button className="ghost small" onClick={() => setConfirm(null)} aria-label={`${s.title} 빼기 취소`}>
                    취소
                  </button>
                  <button className="danger small" disabled={busy} onClick={() => remove(s)} aria-label={`${s.title} 정말 빼기`}>
                    정말 빼기
                  </button>
                </div>
              ) : (
                <button className="ghost" onClick={() => setConfirm(s.id)} aria-label={`${s.title} 빼기`}>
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

/** 결과 순위: 같은 단계에서 진 곡은 같은 순위(공동 3위 등)로 묶는다 */
function rankSongs(state: RoomState) {
  const b = state.bracket;
  const order = ["우승", "준우승", ...[...(b?.roundLabels ?? [])].reverse().slice(1), "추첨에서 빠짐"];
  const at = (s: Song) => {
    const i = order.indexOf(b?.reached?.[s.id] ?? "");
    return i === -1 ? order.length : i;
  };
  const sorted = [...(state.songs ?? [])].sort((x, y) => at(x) - at(y));
  return sorted.map((song) => {
    const reached = b?.reached?.[song.id] ?? "";
    const rank = 1 + sorted.filter((x) => at(x) < at(song)).length;
    const ties = sorted.filter((x) => at(x) === at(song)).length;
    const out = reached === "추첨에서 빠짐" || !reached;
    const label = out ? reached || "-" : rank === 1 ? "우승" : rank === 2 ? "준우승" : ties > 1 ? `공동 ${rank}위` : `${rank}위`;
    return { song, rank: out ? null : rank, label, reached };
  });
}

/** 우승 순간에 잠깐 떨어지는 색종이(움직임 줄이기 설정이면 안 보임) */
export function Confetti() {
  const pieces = useMemo(
    () =>
      Array.from({ length: 36 }, (_, i) => ({
        left: (i * 37) % 100,
        delay: (i % 9) * 0.12,
        dur: 1.8 + ((i * 13) % 10) / 10,
        hue: [140, 45, 200, 330, 20, 270][i % 6],
        rot: (i * 47) % 360,
      })),
    [],
  );
  return (
    <div className="confetti" aria-hidden>
      {pieces.map((p, i) => (
        <span
          key={i}
          style={
            {
              left: `${p.left}%`,
              animationDelay: `${p.delay}s`,
              animationDuration: `${p.dur}s`,
              background: `hsl(${p.hue} 85% 60%)`,
              "--rot": `${p.rot}deg`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- 끝난 방의 머리 = 우승 화면

/** 끝난 방은 방 머리를 우승곡으로 채운다: 큰 표지와 큰 곡 이름, 그 위에 작게 "방 이름 · 우승". */
function WinnerHero({ state, act, busy, flash, wide, celebrate, settingsOpen, onSettings }: { state: RoomState; act: Act; busy: boolean; flash: (m: string) => void; wide: boolean; celebrate: boolean; settingsOpen: boolean; onSettings: () => void }) {
  const { room } = state;
  const songs = useSongMap(state);
  const rooms = useRooms();
  const summary = rooms?.find((r) => r.code === room.code);
  const champion = state.bracket?.champion ? songs[state.bracket.champion] : null;

  const revealSubmitters = useCallback(async () => {
    if (await act("", { showSubmitters: true }, "PATCH")) flash("누가 낸 곡인지 공개했어요");
  }, [act, flash]);

  if (!champion) return null;
  const canReveal = state.isHost && !room.showSubmitters;
  const owner = state.isOwner || summary?.isHost ? "내 방" : summary?.hostName ? `${summary.hostName} 님의 방` : cachedRoom(room.code)?.hostName ? `${cachedRoom(room.code)!.hostName} 님의 방` : null;

  return (
    <header className={`winner-hero${wide ? " band" : " narrow"}`} key={champion.id}>
      <BandArt src={champion.thumbnail ? fillThumb(champion.thumbnail) : undefined} />
      {celebrate && <Confetti />}
      {!wide && (
        <div className="row between winner-top">
          <Link href="/" className="back">
            방 목록
          </Link>
          <ProfileBar />
        </div>
      )}
      <div className="winner-main">
        {/* 표지 자리에 우승곡 재생 창: 같은 그림이 두 번 나오지 않게 */}
        <div
          className={`champion-player winner-player ${champion.platform}`}
          style={champion.thumbnail ? ({ "--art": `url("${fillThumb(champion.thumbnail)}")` } as React.CSSProperties) : undefined}
        >
          <SongPlayer song={champion} clipSeconds={0} height={champion.platform === "spotify" ? 352 : undefined} />
        </div>
        <div className="band-text">
          <div className="winner-eyebrow">
            <span className="winner-room" title={room.title}>
              {room.title}
            </span>
            <span className="champion-badge">우승</span>
          </div>
          <h1 id="room-title" tabIndex={-1} className={`band-title winner-title${champion.title.length > 28 ? " long" : ""}`} title={champion.title}>
            {champion.title}
          </h1>
          {champion.artist && <p className="champion-artist">{champion.artist}</p>}
          {champion.submitter ? (
            <p className="champion-submitter" key={champion.submitter}>
              <span className="muted">낸 사람</span> <strong>{champion.submitter}</strong>
            </p>
          ) : (
            !state.isHost && <p className="winner-note">누가 낸 곡인지는 호스트가 공개하면 보여요.</p>
          )}
          {state.isHost && (
            <div className="row wrap champion-actions">
              {canReveal && (
                <button className="primary" disabled={busy} onClick={revealSubmitters}>
                  누가 냈는지 공개하기
                </button>
              )}
              <button onClick={onSettings} aria-expanded={settingsOpen}>
                {settingsOpen ? "설정 닫기" : "설정"}
              </button>
            </div>
          )}
          <p className="band-meta winner-meta">
            {owner && <strong>{owner}</strong>}
            {owner && " · "}
            {room.participantCount}명 · 곡 {room.entryCount}개 · 한 사람당 {room.perPerson}곡
          </p>
        </div>
      </div>
    </header>
  );
}

function Result({ state, act, busy }: { state: RoomState; act: Act; busy: boolean; flash: (m: string) => void }) {
  const songs = useSongMap(state);
  const wide = useWide();
  const b = state.bracket;
  const ranked = useMemo(() => rankSongs(state), [state]);

  return (
    <>
      <Playlists state={state} act={act} busy={busy} />
      {wide ? (
        <>
          <section className="band-body">
            <h2 className="section-title">전체 순위</h2>
            <TrackTable rows={ranked.map((r) => ({ song: r.song, no: r.label, top: r.rank === 1 }))} noLabel="순위" />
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
              {ranked.map((r) => (
                <SongCard key={r.song.id} song={r.song} tag={r.label} top={r.rank === 1} />
              ))}
            </div>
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

export function Playlists({ state, act, busy }: { state: RoomState; act: Act; busy: boolean }) {
  const { isHost, playlistOptions: options } = state;
  const lists = state.playlists ?? [];
  const byProvider = (p: PlaylistProvider) => lists.find((l) => l.provider === p);
  // 이미 만들었거나 만드는 중이면 고를 수 없다(같은 걸 두 번 만들지 않게)
  const choosable = (["spotify", "youtube"] as PlaylistProvider[]).filter((p) => {
    const l = byProvider(p);
    return options?.[p] === "ready" && (!l || l.stale);
  });
  const [spotifyPublic, setSpotifyPublic] = useState(false);

  if (!isHost && !lists.length) return null;
  const nothingConnected = isHost && options && !Object.values(options).some((v) => v === "ready");
  // 주제 선곡에서는 지금 할 수 없는 일을 결과 화면에서 권하지 않는다
  if (state.theme && !lists.length && !choosable.length) return null;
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
      {lists.some((l) => l.status === "working") && (
        <LineFigure name="slow" className="making-figure" fallback={null}>
          <div className="making-note">
            <h4>플레이리스트를 만드는 중</h4>
            <p className="muted small">결과를 1위부터 순서대로 담고 있어요.</p>
          </div>
        </LineFigure>
      )}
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
              <button key={p} disabled={busy} onClick={() => make([p])}>
                {PL_LABEL[p]}에 만들기
              </button>
            ))}
          </div>
          {choosable.includes("spotify") && (
            <label className="check small">
              <input type="checkbox" checked={spotifyPublic} onChange={(e) => setSpotifyPublic(e.target.checked)} />
              스포티파이는 공개로 만들기 (공개해야 다른 사람도 링크로 열 수 있어요)
            </label>
          )}
        </div>
      )}
      {isHost && !state.theme && options && choosable.length === 0 && lists.length < 2 && (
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
        <header className="band">
          <div className="band-cover skel" />
          <div className="band-text">
            {known ? <div className="band-eyebrow">{statusLabel(known)}</div> : <div className="skel skel-line" style={{ width: 90 }} />}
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
          <SlowNote />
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
      <SlowNote />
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
