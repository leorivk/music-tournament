import { fillThumb } from "../thumb";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { THEME_NAME } from "../../shared/theme";
import type { LinkPreview, Member, PlaylistProvider, PlaylistView, RoomState, RoomStatus, Song } from "../../shared/types";
import { api, ApiError, copyText, fmtTime, getProfile, hostLink, parseTimeInput, tokens } from "../api";
import { Bracket } from "../components/Bracket";
import { DeleteRoom } from "../components/DeleteRoom";
import { LineFigure } from "../components/LineFigure";
import { CannotOpen, Notice, SlowNote } from "../components/States";
import { reported, useRetry, useLost } from "../net";
import { ProfileBar } from "../components/ProfileBar";
import { ClipTime, ListenSettings } from "../components/ListenSettings";
import { FoldLabel } from "../components/FoldLabel";
import { Dock } from "../components/Dock";
import { Go } from "../components/Go";
import { InviteButton } from "../components/Invite";
import { Sheet } from "../components/Sheet";
import { originalLink, SongCard } from "../components/SongCard";
import { roundName, Stage } from "../components/Stage";
import { TrackTable } from "../components/TrackTable";
import { cachedRoom, clearJustCreated, isDeleted, justCreated, refreshRooms, takePreloaded } from "../rooms";
import { tidySong } from "../songText";
import { useWide } from "../useWide";
import { checkYouTubePlayable, SongPlayer } from "../players";
import { Link } from "../router";
import { PlaySettings, ThemeRoom } from "./Theme";
import "./room.css";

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
/** 서버 상태를 바꾸는 요청. 성공하면 바뀐 방 상태를, 실패하면 null을 돌려준다. */
export type Act = (path: string, body?: unknown, method?: string) => Promise<RoomState | null>;
/** 아래에 잠깐 뜨는 알림. 되돌릴 수 있는 일이면 되돌리기 버튼을 같이 띄운다 */
export type Flash = (text: string, undo?: () => unknown) => void;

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
  const [toast, setToast] = useState<{ text: string; undo?: () => unknown } | null>(null);
  const [busy, setBusy] = useState(false);
  const version = useRef(0);
  const [failed, setFailed] = useState(false);
  const [settings, setSettings] = useState(false);
  // 붙여 넣고 아직 안 낸 곡이 있는지. 그대로 공개하면 그 곡이 말없이 사라진다
  const [draft, setDraft] = useState(false);
  const wideScreen = useWide();

  const flash: Flash = useCallback((text, undo) => {
    const next = { text, undo };
    setToast(next);
    window.setTimeout(() => setToast((t) => (t === next ? null : t)), undo ? 6000 : 2400);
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

  const status = state?.room.status;

  // 색종이는 결승을 고르는 순간을 보고 있던 사람에게만. 끝난 방을 다시 열 때는 떨어지지 않는다
  const [celebrate, setCelebrate] = useState(false);
  const prevStatus = useRef<RoomStatus | undefined>(undefined);
  useEffect(() => {
    if (!status || prevStatus.current === status) return;
    setCelebrate(prevStatus.current === "playing" && status === "finished");
    prevStatus.current = status;
  }, [status]);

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
          지워진 방이거나 주소가 조금 달라요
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
  const owner = state.isOwner ? "" : (state.hosts.find((h) => h.creator)?.nickname ?? "");
  const ended = room.status === "finished" && !!state.bracket?.champion;

  // 겹쳐 띄우기(popover)를 모르는 예전 브라우저에서는 열려 있는 창 안에 넣어야 가려지지 않는다
  const inDialog = toast && settings && !("showPopover" in HTMLElement.prototype) ? document.querySelector("dialog[open]") : null;
  const note = toast && (
    // 열려 있는 창보다 위에 떠야 창 안에서 누른 일의 결과가 보인다
    <div className="toast" key={toast.text} popover="manual" ref={(el) => void el?.showPopover?.()}>
      {toast.text}
      {toast.undo && (
        <button
          className="link"
          onClick={() => {
            setToast(null);
            void toast.undo!();
          }}
        >
          되돌리기
        </button>
      )}
    </div>
  );
  const toastSlot = (
    <div className="toast-slot" role="status" aria-live="polite">
      {inDialog ? createPortal(note, inDialog) : note}
    </div>
  );
  const settingsSheet = settings && isHost && (
    <Sheet title="설정" wide onClose={() => setSettings(false)}>
      {state.theme && room.status === "playing" ? (
        <PlaySettings state={state} act={act} busy={busy} flash={flash} code={code} apply={apply} onClose={() => setSettings(false)} />
      ) : (
        <Settings state={state} act={act} busy={busy} flash={flash} />
      )}
    </Sheet>
  );
  const settingsButton = isHost && (
    <button className="ghost small" aria-haspopup="dialog" onClick={() => setSettings(true)}>
      설정
    </button>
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
          {settingsButton}
        </header>
        <ThemeRoom state={state} act={act} busy={busy} flash={flash} code={code} apply={apply} />
        {settingsSheet}
        {toastSlot}
      </main>
    );
  }

  return (
    <main className={`page narrow${focus ? " focus" : ""}`}>
      {focus ? null : ended ? (
        <WinnerHero state={state} act={act} busy={busy} flash={flash} wide={wideScreen} celebrate={celebrate} settingsButton={settingsButton} />
      ) : wideScreen ? (
        <RoomBand state={state} stepIndex={stepIndex} owner={owner} settingsButton={settingsButton} />
      ) : (
        <header className="room-head">
          <div className="row between">
            <Link href="/" className="back">
              방 목록
            </Link>
            <span className="row">
              {!me && <ProfileBar />}
              {settingsButton}
            </span>
          </div>
          {owner && <p className="room-owner">{owner} 님의 방</p>}
          <h1 id="room-title" tabIndex={-1}>
            {room.title}
          </h1>
          <Steps state={state} at={stepIndex} />
        </header>
      )}
      {state.theme && <ThemeRoom state={state} act={act} busy={busy} flash={flash} code={code} apply={apply} celebrate={celebrate} />}

      {isHost && !state.theme && !focus && !ended && <HostDock state={state} act={act} busy={busy} draft={draft} flash={flash} />}

      {room.status === "collecting" && !state.theme && (
        <div className="collect-cols">
          {me ? <MySongs state={state} act={act} code={code} flash={flash} onAdded={apply} onDraft={setDraft} /> : <Join state={state} act={act} steps={TOURNAMENT_HOW(room.perPerson)} />}
          <People state={state} flash={flash} draft={draft} />
        </div>
      )}

      {room.status === "revealed" && <SongList state={state} act={act} busy={busy} flash={flash} />}

      {room.status === "playing" && state.bracket && (isHost ? <Stage state={state} act={act} busy={busy} flash={flash} settingsButton={settingsButton} /> : <Watch state={state} />)}

      {room.status === "finished" && !state.theme && <Result state={state} act={act} busy={busy} flash={flash} />}

      {settingsSheet}
      {toastSlot}
    </main>
  );
}

/** 단계는 막대로, 글은 지금 단계만 크게 */
function Steps({ state, at, className = "" }: { state: RoomState; at: number; className?: string }) {
  const steps = stepsOf(state);
  return (
    <ol className={`steps${state.theme ? " three" : ""} ${className}`} aria-label={`${steps.length}단계 중 ${at + 1}단계`}>
      {steps.map((s, i) => (
        <li key={s.status} className={i < at ? "done" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>
          {s.label}
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------- PC 화면의 방 머리

/** 머리 배경: 표지를 크게 흐려서 깐다. 색은 언제나 그 방의 곡에서 나온다. 표지가 없으면 무채색 그대로. */
export function BandArt({ src }: { src?: string }) {
  return src ? <div className="band-art" style={{ backgroundImage: `url("${src}")` }} aria-hidden /> : null;
}

/** 스포티파이 플레이리스트 머리처럼: 표지에서 온 배경, 표지, 큰 방 이름, 단계 */
function RoomBand({ state, stepIndex, owner, settingsButton }: { state: RoomState; stepIndex: number; owner: string; settingsButton: React.ReactNode }) {
  const { room } = state;
  // 곡 모으는 중에는 누구에게나 로고만 보여 준다(공개 전에 낸 곡이 드러나지 않게).
  // 끝난 방은 우승곡을 표지로 쓴다.
  const champion = room.status === "finished" && state.bracket?.champion ? state.songs?.find((x) => x.id === state.bracket!.champion) : null;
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
        {owner && <div className="band-eyebrow">{owner} 님의 방</div>}
        <h1 id="room-title" tabIndex={-1} className={`band-title${room.title.length > 12 ? " long" : ""}`} title={room.title}>
          {room.title}
        </h1>
        <Steps state={state} at={stepIndex} className="band-steps" />
      </div>
      {settingsButton}
    </header>
  );
}

// ---------------------------------------------------------------- 호스트 진행 버튼

/** 단계마다 호스트가 할 일 하나. 모두 끝내서 눌러도 좋은 때에만 큰 색 버튼이 된다 */
function HostDock({ state, act, busy, draft, flash }: { state: RoomState; act: Act; busy: boolean; draft: boolean; flash: Flash }) {
  const { room, me } = state;
  if (room.status === "revealed")
    return (
      <Dock>
        {state.canReopen && (
          <Go key="reopen" className="ghost" disabled={busy} onClick={async () => {
            const next = await act("/reopen");
            // 모두 정해진 만큼 냈으면 다시 받아도 낼 칸이 없다
            if (next && next.participants.every((p) => p.count >= next.room.perPerson)) flash("모두 다 냈어요. 더 받으려면 설정에서 곡 수를 늘려 주세요");
          }}>
            곡 더 받기
          </Go>
        )}
        <Go key="start" className="main primary" disabled={busy} onClick={() => act("/start")}>
          토너먼트 시작하기
        </Go>
      </Dock>
    );
  if (room.status !== "collecting") return null;
  // 같은 자리의 버튼이 다른 일로 바뀌면 잘못 누르기 쉽다. 이 자리는 처음부터 끝까지 '공개하기'다
  const alone = state.participants.length < 2;
  const few = room.entryCount < 2;
  const waiting = state.participants.filter((p) => p.count < room.perPerson).length;
  const meLeft = !!me && me.entries.length < room.perPerson;
  const ready = !waiting && !alone && !few && !draft;
  const note = draft
    ? "붙여 넣은 곡을 먼저 내 주세요"
    : few
      ? "두 곡이 모이면 공개할 수 있어요"
      : alone
        ? "아직 혼자예요. 친구를 불러 주세요"
        : !waiting
          ? "모두 냈어요. 이제 공개해 주세요"
          : waiting === 1 && meLeft
            ? "내 곡만 내면 다 모여요"
            : `${meLeft ? "나 포함 " : ""}${waiting}명이 아직 내고 있어요`;
  return (
    <Dock note={note} strong={ready || draft}>
      <Go key="reveal" className={`main${ready ? " primary" : ""}`} disabled={busy || few || draft} onClick={() => act("/reveal")}>
        {few ? "곡 공개하기" : `모인 ${room.entryCount}곡 공개하기`}
      </Go>
    </Dock>
  );
}

export function Settings({ state, act, busy, flash }: { state: RoomState; act: Act; busy: boolean; flash: Flash }) {
  const { room } = state;
  const collecting = room.status === "collecting";
  const theme = !!state.theme;
  // 토너먼트가 진행 중이면 지금 겨루는 곡의 시작 위치와 듣는 시간이 먼저다
  const playing = !theme && room.status === "playing";
  const locked = theme || room.status === "playing" || room.status === "finished";
  const patch = (body: Record<string, unknown>) => act("", body, "PATCH");
  return (
    <div className="settings">
      {playing && <ListenSettings state={state} act={act} busy={busy} flash={flash} />}
      {/* 주제 선곡은 라운드 결과에서 늘 낸 사람을 공개한다 */}
      {!theme && <label className="switch">
        <input type="checkbox" checked={room.showSubmitters} disabled={busy} onChange={(e) => patch({ showSubmitters: e.target.checked })} />
        <span>곡마다 낸 사람 닉네임 보이기</span>
      </label>}
      {playing && <p className="hint">한 사람당 곡 수와 토너먼트 크기는 대진표가 정해져서 이제 바꿀 수 없어요</p>}
      {/* 끝난 방에서는 바꿔도 달라지는 게 없는 값이라 숨긴다 */}
      {room.status !== "finished" && !playing && <div className="settings-grid">
        {collecting && !theme && (
        <label>
          한 사람당 곡 수
          <select value={room.perPerson} disabled={busy} onChange={(e) => patch({ perPerson: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}곡
              </option>
            ))}
          </select>
          {state.participants.some((p) => p.count > room.perPerson) && <span className="field-help">이미 낸 곡은 그대로 있어요</span>}
        </label>
        )}
        <ClipTime state={state} act={act} busy={busy} />
        {!locked && (
        <label>
          토너먼트 크기
          <select value={room.maxSize} disabled={busy} onChange={(e) => patch({ maxSize: Number(e.target.value) })}>
            {[8, 16, 32].map((n) => (
              <option key={n} value={n}>
                {n}곡까지
              </option>
            ))}
          </select>
        </label>
        )}
      </div>}
      {!locked && <p className="hint">곡이 더 많으면 한 사람당 한 곡은 남기고 무작위로 줄여요</p>}
      <Hosts state={state} act={act} busy={busy} flash={flash} />
      {/* 링크에 넣을 열쇠는 방을 만든 기기나 진행자 링크를 연 기기에만 있다 */}
      {tokens.host(room.code) && <p className="hint">
        <button className="link" onClick={async () => (await copyText(hostLink(room.code))) && flash("호스트 링크를 복사했어요")}>
          다른 기기에서 진행할 링크 복사하기
        </button>
        <br />이 링크를 가진 사람은 누구나 방을 진행할 수 있어요
      </p>}
      {state.canDelete && <DeleteRoom state={state} />}
    </div>
  );
}

/** 지금 호스트를 보여 주고, 회원 중에서 여러 명을 한 번에 추가하거나 한 명씩 뺀다. 방을 만든 사람은 항상 호스트다. */
function Hosts({ state, act, busy, flash }: { state: RoomState; act: Act; busy: boolean; flash: Flash }) {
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
                aria-label={`${h.nickname} 호스트에서 빼기`}
              >
                호스트에서 빼기
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {adding ? (
        <MemberPicker code={state.room.code} busy={busy} onAdd={add} />
      ) : (
        <button ref={addButton} className="outline host-add" onClick={() => setAdding(true)}>
          호스트 추가하기
        </button>
      )}
    </section>
  );
}

function MemberPicker({ code, busy, onAdd }: { code: string; busy: boolean; onAdd: (m: Member[]) => void }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [error, setError] = useState("");
  const [tries, setTries] = useState(0);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 누른 버튼이 사라지므로 포커스를 이 칸으로 옮기고, 창 아래로 넘치지 않게 끌어올린다
    box.current?.focus({ preventScroll: true });
    box.current?.scrollIntoView({ block: "start" });
  }, []);
  useEffect(() => {
    let gone = false;
    setError("");
    api<Member[]>(`/rooms/${code}/members`, { room: code })
      .then((m) => !gone && setMembers(m))
      .catch(() => !gone && setError("회원 목록을 불러오지 못했어요"));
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
      <p className="hint">고른 사람도 이 방을 진행할 수 있어요</p>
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
          {shown.length === 0 && <li className="muted small member-none">찾는 회원이 없어요</li>}
        </ul>
      )}
      <div className="picker-add">
        <button className="primary" disabled={busy || chosen.length === 0} onClick={() => onAdd(chosen)}>
          {chosen.length ? `${chosen.length}명을 호스트로 추가하기` : "추가할 사람을 골라 주세요"}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 입장, 내 곡

const TOURNAMENT_HOW = (n: number) => [`좋아하는 노래를 ${n === 1 ? "한 곡" : `${n}곡`} 내요`, "두 곡씩 다 같이 듣고 더 좋은 곡을 말해요", "끝까지 남은 한 곡이 우승해요"];

/** 이 방에서 무엇을 하는지 순서대로 */
export function How({ title, steps }: { title: string; steps: string[] }) {
  return (
    <section className="block">
      <h2>{title}</h2>
      <ol className="todo plain">
        {steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
    </section>
  );
}

/** 아직 참가하지 않은 사람에게: 무엇을 하는지 보여 주고 참가 버튼 하나. 호스트는 아래 칸을 진행에 쓰므로 버튼을 글 옆에 둔다 */
export function Join({ state, act, steps, note }: { state: RoomState; act: Act; steps?: string[]; note?: string }) {
  const button = (
    <Go className="main primary big" onClick={() => act("/join")}>
      이 방에 참가하기
    </Go>
  );
  return (
    <div>
      {state.isHost && (
        <section className="block join-inline">
          <p>{note ?? "호스트도 참가하면 같이 할 수 있어요"}</p>
          {button}
        </section>
      )}
      {steps && <How title="이렇게 해요" steps={steps} />}
      {!state.isHost && <Dock note={note}>{button}</Dock>}
    </div>
  );
}

function MySongs({ state, act, code, flash, onAdded, onDraft }: { state: RoomState; act: Act; code: string; flash: Flash; onAdded: (s: RoomState) => void; onDraft: (on: boolean) => void }) {
  const me = state.me!;
  const max = state.room.perPerson;
  const left = max - me.entries.length;
  const onlyMe = state.participants.length > 1 && state.participants.every((p) => p.nickname === me.nickname || p.count >= max);
  // 뺀 곡은 잠깐 동안 그대로 다시 낼 수 있다
  const remove = async (s: Song) => {
    if (await act(`/entries/${s.id}`, undefined, "DELETE"))
      flash(`'${s.title}' 뺐어요`, () => act("/entries", { url: originalLink(s), startSeconds: s.startSeconds, confirmed: true }));
  };
  return (
    <section className="block my-songs">
      {left > 0 ? (
        <>
          <h2>
            {onlyMe && "나만 남았어요. "}
            {me.entries.length ? `${left}곡 더 내 주세요` : `${onlyMe ? "" : "좋아하는 노래를 "}${max === 1 ? "한 곡" : `${max}곡`} 내 주세요`}
          </h2>
          <PasteHelp />
        </>
      ) : (
        <LineFigure name="turntable" className="wait-figure" fallback={null}>
          <div className="wait-note">
            <h2>다 냈어요</h2>
            {/* 호스트가 할 일은 아래 버튼 위에 적혀 있다 */}
            {!state.isHost && <p className="muted">호스트가 공개하면 여기에 모든 곡이 나와요</p>}
          </div>
        </LineFigure>
      )}
      {left > 0 && <AddSong code={code} onAdded={onAdded} onDraft={onDraft} mine={me.entries.map((s) => s.id).join()} flash={flash} />}
      {me.entries.length > 0 && (
        <div className="song-list">
          {me.entries.map((s) => (
            <SongCard key={s.id} song={s}>
              <Go className="ghost" onClick={() => remove(s)} aria-label={`${s.title} 빼기`}>
                빼기
              </Go>
            </SongCard>
          ))}
        </div>
      )}
      {left > 0 && <p className="hint">{state.room.showSubmitters ? "곡을 공개하면 내 닉네임도 같이 나와요" : "곡을 공개할 때 누가 냈는지는 안 나와요"}</p>}
    </section>
  );
}

/** 링크를 어디서 어떻게 가져오는지 */
export function PasteHelp() {
  return (
    <p className="muted paste-help">
      <a className="text-link" href="https://www.youtube.com/" target="_blank" rel="noreferrer">
        유튜브
      </a>
      나{" "}
      <a className="text-link" href="https://open.spotify.com/search" target="_blank" rel="noreferrer">
        스포티파이
      </a>
      에서 공유 링크를 복사해 오세요
    </p>
  );
}

/** 유튜브에서 찾아보는 버튼. 돌아와서 바로 붙여 넣게 onGo에서 칸을 비운다 */
function FindOnYouTube({ words, onGo }: { words: string; onGo: () => void }) {
  return (
    <a className="button primary find" href={`https://www.youtube.com/results?search_query=${encodeURIComponent(words)}`} target="_blank" rel="noreferrer" onClick={() => window.setTimeout(onGo, 0)}>
      유튜브에서 ‘{words}’ 찾기
    </a>
  );
}

/** 폰에서만: 복사해 온 링크를 한 번에 붙여 넣는다 */
const PASTES = typeof navigator !== "undefined" && !!navigator.clipboard?.readText && matchMedia("(pointer: coarse)").matches;

/** onDraft는 붙여 넣고 아직 안 낸 곡이 있는지 알린다. mine은 내가 낸 곡들로, 바뀌면 붙여 넣은 링크를 다시 확인한다. replace를 주면 새로 내는 대신 그 곡을 바꾼다. 새 곡을 낼 때까지 원래 곡은 그대로 있다. theme는 '큰 화면'이라고 부르는 주제 선곡 */
export function AddSong({ code, onAdded, onDraft, mine, flash, replace, theme }: { code: string; onAdded: (s: RoomState) => void; onDraft?: (on: boolean) => void; mine?: string; flash: Flash; replace?: string; theme?: boolean }) {
  const [url, setUrl] = useState("");
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [error, setError] = useState("");
  // 링크가 아니라 제목을 적었을 때, 그 제목
  const [words, setWords] = useState("");
  const [loading, setLoading] = useState(false);
  const [again, setAgain] = useState(0);
  // 유튜브 영상이 이 브라우저에서 실제로 재생되는지 미리 틀어 본 결과
  const [playCheck, setPlayCheck] = useState<"idle" | "checking" | "ok" | "blocked">("idle");
  const [busy, setBusy] = useState(false);
  const [startText, setStartText] = useState("");
  const [showStart, setShowStart] = useState(false);
  // 적는 도중에 틀렸다고 하지 않게, 칸을 벗어난 뒤에만 알려 준다
  const [startLeft, setStartLeft] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  // 재생 확인이 막혔다고 해도 이 기기·네트워크만의 문제일 수 있어서, 알고 내는 길을 열어 둔다
  const [override, setOverride] = useState(false);
  const timeRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);

  // 링크를 붙여 넣으면 잠깐 뒤 자동으로 곡 정보를 불러온다
  useEffect(() => {
    // 끊겼다가 다시 찾아보는 동안에는 알림을 그대로 둔다
    const retrying = cutOff.current && lastUrl.current === url;
    lastUrl.current = url;
    setPreview(null);
    setLoading(false);
    if (!retrying) setError("");
    cutOff.current = false;
    setWords("");
    setConfirmed(false);
    setOverride(false);
    setPlayCheck("idle");
    const v = url.trim();
    if (!v) return;
    let cancelled = false;
    let later = 0;
    const t = window.setTimeout(async () => {
      if (!/https?:|spotify:|\.(com|be|link)\b/i.test(v)) return setWords(v);
      setLoading(!retrying);
      try {
        const p = await api<LinkPreview>(`/rooms/${code}/preview`, { body: { url: v, replace }, part: code });
        if (cancelled) return;
        setPreview(p);
        setError("");
        setStartText(p.startSeconds ? fmtTime(p.startSeconds) : "");
        if (p.platform === "youtube") {
          setPlayCheck("checking");
          const problem = await checkYouTubePlayable(p.externalId);
          if (cancelled) return;
          if (problem) {
            setPlayCheck("blocked");
            setError(`이 영상은 ${theme ? "큰" : "호스트"} 화면에서 안 나올 수 있어요. 같은 곡의 다른 영상을 찾아 주세요.`);
          } else setPlayCheck("ok");
        }
      } catch (err) {
        if (cancelled) return;
        cutOff.current = err instanceof ApiError && err.status === 0;
        if (cutOff.current) later = window.setTimeout(() => setAgain((n) => n + 1), 3000);
        setError(cutOff.current ? "인터넷이 끊겼어요. 연결되면 이어서 찾아볼게요" : (err as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
      window.clearTimeout(later);
    };
  }, [url, code, replace, theme, mine, again]);

  // 끊긴 사이에 붙여 넣은 링크는 연결이 돌아오면 다시 찾아본다
  const cutOff = useRef(false);
  const lastUrl = useRef("");
  const lost = useLost();
  const lookAgain = useCallback(() => {
    if (cutOff.current) setAgain((n) => n + 1);
  }, []);
  useRetry(lookAgain);
  useEffect(() => {
    if (!lost) lookAgain();
  }, [lost, lookAgain]);

  const drafted = !!preview && !error;
  useEffect(() => {
    onDraft?.(drafted);
    return () => onDraft?.(false);
  }, [drafted, onDraft]);

  async function paste() {
    try {
      setUrl((await navigator.clipboard.readText()).trim());
    } catch {
      urlRef.current?.focus();
    }
  }

  // 시작 시간: 비워 두면 처음부터. 분:초(1:30)나 초(90)만 받고, 곡 길이보다 길면 안 된다.
  const startSeconds = showStart ? parseTimeInput(startText) : (preview?.startSeconds ?? 0);
  const duration = preview?.durationSeconds ?? null;
  const startError =
    !showStart || !preview
      ? ""
      : startSeconds === null
        ? "분:초로 적어 주세요. 예: 1:30"
        : duration && startSeconds >= duration
          ? `곡 길이(${fmtTime(duration)})보다 앞이어야 해요`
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
      // 주제 선곡은 화면이 바로 '곡을 냈어요'로 바뀐다
      if (replace || !theme) flash(replace ? "곡을 바꿨어요" : "곡을 냈어요");
      // PC에서는 이어서 다음 링크를 붙여 넣는다. 폰에서는 자판이 불쑥 올라오지 않게 둔다
      if (!matchMedia("(pointer: coarse)").matches) urlRef.current?.focus();
      if (next && typeof next === "object" && "room" in next) onAdded(next);
    } catch (err) {
      setError((err as Error).message);
      // 다시 눌러도 안 되는 곡이면 버튼을 치운다
      if (err instanceof ApiError && err.status === 409 && !err.data.needsConfirm) setPreview(null);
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
  const cannotAdd = busy || blocked || !!startError || playCheck === "checking" || (!!preview?.needsConfirm && !confirmed);
  const enter = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (preview && !cannotAdd) void add();
  };

  return (
    <div className="add-song stack">
      <div className="url-field">
        <input
          ref={urlRef}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={enter}
          placeholder="여기에 링크 붙여 넣기"
          aria-label="곡 링크"
          inputMode="url"
          autoComplete="off"
          aria-invalid={!!error}
          aria-describedby={error ? "add-song-error" : undefined}
        />
        {url ? (
          <button type="button" className="ghost" onClick={() => (setUrl(""), urlRef.current?.focus())}>
            지우기
          </button>
        ) : (
          PASTES && (
            <button type="button" onClick={paste}>
              붙여 넣기
            </button>
          )
        )}
      </div>
      {error && (
        <p className="error under-input" id="add-song-error">
          {error}
        </p>
      )}
      {words && (
        <>
          <p className="under-input">링크가 있어야 낼 수 있어요. 찾아서 링크를 복사해 오세요.</p>
          <FindOnYouTube words={words} onGo={() => setUrl("")} />
        </>
      )}
      {playCheck === "blocked" && preview && !override && <FindOnYouTube words={[preview.artist, preview.title].filter(Boolean).join(" ")} onGo={() => setUrl("")} />}
      {playCheck === "blocked" && (
        <label className="switch small override">
          <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} />
          <span>그래도 이 영상으로 낼게요</span>
        </label>
      )}
      {loading && !preview && (
        <div className="song-card" aria-busy="true" role="status" aria-label="곡을 찾는 중">
          <div className="skel thumb" />
          <div className="song-meta">
            <div className="skel skel-line" />
            <div className="skel skel-line short" />
          </div>
        </div>
      )}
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
                  몇 분 몇 초부터 틀까요?
                </label>
                <input
                  id="start-time"
                  ref={timeRef}
                  className={`time-input${startError && startLeft ? " invalid" : ""}`}
                  value={startText}
                  onChange={(e) => (setStartText(e.target.value), setStartLeft(false))}
                  onBlur={() => setStartLeft(true)}
                  onKeyDown={enter}
                  placeholder="예: 1:30"
                  inputMode="numeric"
                  aria-invalid={!!startError && startLeft}
                  aria-describedby="start-time-help"
                />
                <p id="start-time-help" className={startError && startLeft ? "error small" : "hint"}>
                  {(startLeft && startError) || (startSeconds ? `${fmtTime(startSeconds)}부터 나와요` : "비워 두면 처음부터 나와요")}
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
                시작 위치 정하기
              </button>
            ))}
          {preview.needsConfirm && !blocked && (
            <label className="switch small">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              <span>{preview.needsConfirm}</span>
            </label>
          )}
          <Go className="primary submit" disabled={cannotAdd} onClick={add}>
            {playCheck === "checking" ? "잘 나오는지 보는 중…" : replace ? "이 곡으로 바꾸기" : "이 곡 내기"}
          </Go>
        </div>
      )}
    </div>
  );
}

function People({ state, flash, draft }: { state: RoomState; flash: Flash; draft: boolean }) {
  const max = state.room.perPerson;
  const absent = state.hosts.filter((h) => !h.joined);
  // 혼자일 때는 부르는 것이 먼저다
  const first = state.isHost && state.participants.length < 2 && !draft;
  return (
    <section className="block">
      <h2>{state.participants.length}명이 왔어요</h2>
      <ul className="pickers">
        {state.participants.map((p) => (
          <li key={p.nickname} className={p.count >= max ? "in" : ""}>
            <span className="tick" aria-hidden />
            {p.nickname}
            {p.realName && <span className="real">{p.realName}</span>}
            {p.nickname === state.me?.nickname ? <span className="me-tag">나</span> : p.role && <span className="me-tag">호스트</span>}
            {p.count > 0 && p.count < max && (
              <span className="me-tag" aria-hidden>
                {p.count}/{max}
              </span>
            )}
            <span className="sr-only">{p.count >= max ? " 다 냈어요" : ` ${max}곡 중 ${p.count}곡 냈어요`}</span>
          </li>
        ))}
      </ul>
      {absent.length > 0 && <p className="hint">참가하지 않은 호스트: {absent.map((h) => h.nickname).join(", ")}</p>}
      {(state.isHost || state.me) && <InviteButton className={`invite-button${first ? " primary" : ""}`} code={state.room.code} title={state.room.title} flash={flash} />}
    </section>
  );
}

// ---------------------------------------------------------------- 공개, 관전, 결과

function SongList({ state, act, busy, flash }: { state: RoomState; act: Act; busy: boolean; flash: Flash }) {
  const wide = useWide();
  // 호스트는 시작 전까지 장난 링크나 겹친 곡을 뺄 수 있다. 드문 일이라 '곡 빼기'를 눌렀을 때만 줄마다 버튼이 나오고, 한 번 더 묻는다
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  async function remove(s: Song) {
    if (await act(`/entries/${s.id}`, undefined, "DELETE")) flash(`'${s.title}' 뺐어요`);
    setConfirm(null);
  }
  const action = (s: Song) =>
    !editing ? undefined : confirm === s.id ? (
      <div className="row confirm-remove">
        <button className="ghost small" onClick={() => setConfirm(null)} aria-label={`${s.title} 그대로 두기`}>
          그대로 두기
        </button>
        <Go className="danger small" disabled={busy} onClick={() => remove(s)} aria-label={`${s.title} 정말 빼기`}>
          빼기
        </Go>
      </div>
    ) : (
      <button className="small" onClick={() => setConfirm(s.id)} aria-label={`${s.title} 빼기`}>
        빼기
      </button>
    );
  const songs = state.songs ?? [];
  return (
    <section className="block">
      <div className="row between">
        <h2 className="section-title">모인 곡 {songs.length}개</h2>
        {state.isHost && (
          <button className="ghost small" onClick={() => (setEditing((v) => !v), setConfirm(null))} aria-pressed={editing}>
            {editing ? "빼기 끝내기" : "곡 빼기"}
          </button>
        )}
      </div>
      {!state.isHost && <p className="muted lead-note">호스트가 시작하면 여기에 첫 대결이 나와요</p>}
      {wide ? (
        <TrackTable rows={songs.map((s) => ({ song: s, action: action(s) }))} />
      ) : (
        <div className="song-list">
          {songs.map((s) => (
            <SongCard key={s.id} song={s}>
              {action(s)}
            </SongCard>
          ))}
        </div>
      )}
    </section>
  );
}

function useSongMap(state: RoomState) {
  return useMemo(() => Object.fromEntries((state.songs ?? []).map((s) => [s.id, s])), [state.songs]);
}

/** 겨루는 곡 하나: 표지를 크게, 이름은 표지 위에 */
function DuelSong({ song }: { song: Song }) {
  return (
    <div className="duel-song" key={song.id}>
      {song.thumbnail && <img src={fillThumb(song.thumbnail)} alt="" />}
      <div className="duel-text">
        <h2>{song.title}</h2>
        {song.artist && <p>{song.artist}</p>}
        {song.submitter && <p className="picked-by">{song.submitter} 님이 낸 곡</p>}
      </div>
    </div>
  );
}

function Watch({ state }: { state: RoomState }) {
  const songs = useSongMap(state);
  const b = state.bracket!;
  const match = b.matches.find((m) => m.id === b.currentMatchId);
  const round = match ? b.progress[match.round] : null;
  const last = b.lastWinner ? songs[b.lastWinner] : null;
  return (
    <>
      <section className="block watch">
        <p className="round-label">{round && roundName(round)}</p>
        <p className="muted watch-note">같이 듣고 더 좋은 쪽을 말해 주세요. 노래는 호스트 화면에서 나와요</p>
        {last && (
          <p className="last-winner" key={last.id + round?.done}>
            방금 이긴 곡: <strong>{last.title}</strong>
          </p>
        )}
        {match?.a && match.b ? (
          <div className="duel" key={match.id}>
            <DuelSong song={songs[match.a]} />
            <span className="vs">VS</span>
            <DuelSong song={songs[match.b]} />
          </div>
        ) : (
          <p className="muted">다음 대결을 준비하고 있어요</p>
        )}
      </section>
      <details className="block fold">
        <FoldLabel closed="대진표 보기" open="대진표 접기" />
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
function WinnerHero({ state, act, busy, flash, wide, celebrate, settingsButton }: { state: RoomState; act: Act; busy: boolean; flash: Flash; wide: boolean; celebrate: boolean; settingsButton: React.ReactNode }) {
  const { room } = state;
  const songs = useSongMap(state);
  const champion = state.bracket?.champion ? songs[state.bracket.champion] : null;

  const revealSubmitters = useCallback(async () => {
    if (await act("", { showSubmitters: true }, "PATCH")) flash("누가 냈는지 공개했어요");
  }, [act, flash]);

  if (!champion) return null;
  const canReveal = state.isHost && !room.showSubmitters;

  return (
    <header className={`winner-hero${wide ? " band" : " narrow"}`} key={champion.id}>
      <BandArt src={champion.thumbnail ? fillThumb(champion.thumbnail) : undefined} />
      {celebrate && <Confetti />}
      {!wide && (
        <div className="row between winner-top">
          <Link href="/" className="back">
            방 목록
          </Link>
          {settingsButton}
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
            !state.isHost && <p className="winner-note">누가 냈는지는 호스트가 공개하면 나와요</p>
          )}
          {canReveal && (
            <Go className="primary big reveal-button" disabled={busy} onClick={revealSubmitters}>
              누가 냈는지 공개하기
            </Go>
          )}
        </div>
        {wide && settingsButton}
      </div>
    </header>
  );
}

function Result({ state, act, busy }: { state: RoomState; act: Act; busy: boolean; flash: Flash }) {
  const songs = useSongMap(state);
  const wide = useWide();
  const b = state.bracket;
  const ranked = useMemo(() => rankSongs(state), [state]);
  return (
    <>
      <section className="block">
        <h2 className="section-title">전체 순위</h2>
        {wide ? (
          <TrackTable rows={ranked.map((r) => ({ song: r.song, no: r.label, top: r.rank === 1 }))} noLabel="순위" />
        ) : (
          <div className="song-list">
            {ranked.map((r) => (
              <SongCard key={r.song.id} song={r.song} tag={r.label} top={r.rank === 1} />
            ))}
          </div>
        )}
      </section>
      <Playlists state={state} act={act} busy={busy} />
      {state.isHost && b && (
        <Go className="ghost back-step" disabled={busy} onClick={() => act("/undo", { decided: b.matches.filter((m) => !m.isBye && m.winner).length })}>
          결승 다시 고르기
        </Go>
      )}
      {b && (
        <details className="block fold" open={wide}>
          <FoldLabel closed="대진표 보기" open="대진표 접기" />
          <Bracket data={b} songs={songs} />
        </details>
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
  // 지금 할 수 없는 일은 권하지 않는다. 계정 연결은 관리자 화면의 일이라 호스트에게는 막다른 길이다
  if (!lists.length && !choosable.length) return null;

  const make = (providers: PlaylistProvider[]) => act("/playlists", { providers, spotifyPublic });

  return (
    <section className="block playlists">
      <h2 className="section-title">플레이리스트</h2>
      {lists.some((l) => l.status === "working") && (
        <LineFigure name="slow" className="making-figure" fallback={null}>
          <div className="making-note">
            <h4>플레이리스트를 만드는 중</h4>
            <p className="muted small">1위부터 순서대로 담고 있어요</p>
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
          <div className="row wrap">
            {choosable.map((p) => (
              <Go key={p} disabled={busy} onClick={() => make([p])}>
                {PL_LABEL[p]}에 만들기
              </Go>
            ))}
          </div>
          {choosable.includes("spotify") && (
            <label className="check small">
              <input type="checkbox" checked={spotifyPublic} onChange={(e) => setSpotifyPublic(e.target.checked)} />
              스포티파이는 다른 사람도 열 수 있게 공개로 만들기
            </label>
          )}
        </div>
      )}
    </section>
  );
}

function PlaylistRow({ list: l, isHost, busy, retry }: { list: PlaylistView; isHost: boolean; busy: boolean; retry: () => unknown }) {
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
          <Go className="small" disabled={busy} onClick={retry}>
            다시 만들기
          </Go>
        )}
      </div>
      {l.status === "failed" && isHost && l.error && <p className="error small">{l.error}</p>}
      {l.stale && isHost && l.status !== "working" && (
        <p className="muted small">결과가 바뀌었어요. 다시 만들면 새 순서로 바뀌어요</p>
      )}
      {l.status === "done" && isHost && l.provider === "spotify" && !l.isPublic && (
        <p className="muted small">비공개라 나만 열 수 있어요</p>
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
