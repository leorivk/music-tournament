import { fillThumb } from "../thumb";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { RoomState, Song } from "../../shared/types";
import type { Act, Flash } from "../pages/Room";
import { SongPlayer, type PlayerHandle, type PlayerInfo } from "../players";
import { Bracket } from "./Bracket";
import { useWide } from "../useWide";
import { Link } from "../router";
import { Go } from "./Go";
import { StartBar } from "./StartBar";
import { Sheet } from "./Sheet";
import { originalLink } from "./SongCard";
import "./stage.css";
import { fmtTime } from "../api";
import { ignoreShortcut } from "../keys";
import { useJustMoved } from "./justMoved";

// 호스트 진행 화면: 두 곡을 틀고, 다 같이 정한 곡을 누른다.
// 재생 단추와 남은 시간은 곡 카드에만 둔다.

type Side = "a" | "b";
type Progress = { elapsed: number; total: number };
const other = (s: Side): Side => (s === "a" ? "b" : "a");

/** "8강 진출전 1/2". 한 판뿐인 결승은 "결승" */
export const roundName = (r: { label: string; done: number; total: number }) => (r.total > 1 ? `${r.label} ${r.done + 1}/${r.total}` : r.label);

export function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => {});
}

export function Stage({ state, act, busy, flash, settingsButton }: { state: RoomState; act: Act; busy: boolean; flash: Flash; settingsButton: ReactNode }) {
  const b = state.bracket!;
  const songs = useMemo(() => Object.fromEntries((state.songs ?? []).map((s) => [s.id, s])), [state.songs]);
  const match = b.matches.find((m) => m.id === b.currentMatchId) ?? null;
  const pair: Record<Side, Song | null> = { a: match?.a ? songs[match.a] : null, b: match?.b ? songs[match.b] : null };
  const round = match ? b.progress[match.round] : null;
  const clip = state.room.clipSeconds;

  // 스페이스바가 멈추고 이어 트는 쪽
  const [active, setActive] = useState<Side>("a");
  const [playing, setPlaying] = useState<Record<Side, boolean>>({ a: false, b: false });
  const [progress, setProgress] = useState<Record<Side, Progress | null>>({ a: null, b: null });
  const [ended, setEnded] = useState<Record<Side, boolean>>({ a: false, b: false });
  // 한 번이라도 튼 곡. 둘 다 틀어 봤으면 고를 차례다
  const [heard, setHeard] = useState<Record<Side, boolean>>({ a: false, b: false });
  // 듣기를 누른 곡. 누르고 나면 표지를 걷어서, 소리가 안 나오는 폰에서는 영상을 직접 누를 수 있다
  const [asked, setAsked] = useState<Record<Side, boolean>>({ a: false, b: false });
  const [starting, setStarting] = useState<Side | null>(null);
  const [playerError, setPlayerError] = useState<Record<Side, PlayerInfo | null>>({ a: null, b: null });
  const [picked, setPicked] = useState<Side | null>(null);
  const [showBracket, setShowBracket] = useState(false);
  // 끄는 동안의 시작 지점, 그리고 놓고 나서 저장될 때까지의 시작 지점
  const [moving, setMoving] = useState<Record<Side, number | null>>({ a: null, b: null });
  const [chosen, setChosen] = useState<Record<Side, number | null>>({ a: null, b: null });
  // 이 브라우저에서 미리듣기만 나오는 곡
  const [preview, setPreview] = useState<Record<Side, boolean>>({ a: false, b: false });
  const [length, setLength] = useState<Record<Side, number>>({ a: 0, b: 0 });
  const wide = useWide();
  const a = useRef<PlayerHandle>(null);
  const bRef = useRef<PlayerHandle>(null);
  const refs = useMemo(() => ({ a, b: bRef }), []);

  useEffect(() => {
    setPlaying({ a: false, b: false });
    setProgress({ a: null, b: null });
    setEnded({ a: false, b: false });
    setHeard({ a: false, b: false });
    setAsked({ a: false, b: false });
    setPlayerError({ a: null, b: null });
    setPicked(null);
    setStarting(null);
    setMoving({ a: null, b: null });
    setChosen({ a: null, b: null });
    setPreview({ a: false, b: false });
    setLength({ a: 0, b: 0 });
    setActive("a");
  }, [match?.id]);

  const playSide = useCallback(
    (side: Side, fromStart: boolean) => {
      refs[other(side)].current?.pause();
      if (fromStart) refs[side].current?.playFromStart();
      else refs[side].current?.toggle();
      setActive(side);
      setAsked((v) => ({ ...v, [side]: true }));
      setStarting(side);
    },
    [refs],
  );
  /** 창을 놓은 곳부터 바로 튼다. 저장은 뒤에서 하고, 저장하지 못해도 이 화면에서는 놓은 곳부터 나온다 */
  async function startFrom(side: Side, song: Song, at: number) {
    refs[other(side)].current?.pause();
    refs[side].current?.playFromStart(at);
    setChosen((v) => ({ ...v, [side]: at }));
    setProgress((p) => ({ ...p, [side]: null }));
    setEnded((e) => ({ ...e, [side]: false }));
    setActive(side);
    setAsked((v) => ({ ...v, [side]: true }));
    setStarting(side);
    if (await act(`/entries/${song.id}`, { startSeconds: at }, "PATCH")) setChosen((v) => (v[side] === at ? { ...v, [side]: null } : v));
  }
  // 누른 뒤 소리가 나기까지. 끝내 안 나오면 다시 누를 수 있게 듣기로 돌아온다
  useEffect(() => {
    if (!starting) return;
    const timer = window.setTimeout(() => setStarting(null), 5000);
    return () => window.clearTimeout(timer);
  }, [starting]);

  // 다음 경기로 막 넘어왔을 때 한 번 더 눌린 화살표가 안 들은 경기를 정하지 않게
  const moved = useJustMoved(String(match?.id ?? ""));

  const decided = b.matches.filter((m) => !m.isBye && m.winner).length;
  const undo = useCallback(async () => {
    if (decided) await act("/undo", { decided });
  }, [act, decided]);

  const pick = useCallback(
    async (side: Side) => {
      if (!match || busy) return;
      refs.a.current?.pause();
      refs.b.current?.pause();
      setPicked(side);
      const title = pair[side]?.title;
      const next = await act(`/matches/${match.id}`, { side });
      if (!next) return setPicked(null);
      // 진행 중에는 위에 되돌리기가 늘 있다. 우승 화면에는 없으니 잘못 골랐을 때 돌아갈 길을 알림에 둔다
      if (next.room.status !== "finished") return;
      const count = next.bracket!.matches.filter((m) => !m.isBye && m.winner).length;
      flash(`'${title}' 우승으로 골랐어요`, () => act("/undo", { decided: count }));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [match?.id, busy, act, flash, refs, pair.a?.id, pair.b?.id],
  );

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (ignoreShortcut(e)) return;
      const k = e.key.toLowerCase();
      if (k === " ") {
        e.preventDefault();
        playSide(active, false);
      } else if (k === "1" || k === "2") {
        // 버튼에 적힌 그대로: 처음에는 듣기, 나오는 중에는 멈추기
        const side = k === "1" ? "a" : "b";
        if (!playerError[side]) playSide(side, ended[side]);
      }
      else if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (!moved) pick("a");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (!moved) pick("b");
      } else if (k === "z") undo();
      else if (k === "f") toggleFullscreen();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, playSide, pick, undo, moved, playerError, ended]);

  function onInfo(side: Side, song: Song, info: PlayerInfo) {
    setPlaying((p) => (p[side] === info.playing ? p : { ...p, [side]: info.playing }));
    if (info.playing || info.error) setStarting((s) => (s === side ? null : s));
    if (info.playing) {
      setActive(side);
      setEnded((e) => (e[side] ? { ...e, [side]: false } : e));
      setHeard((h) => (h[side] ? h : { ...h, [side]: true }));
      refs[other(side)].current?.pause();
    }
    if (info.elapsedSeconds !== undefined) {
      const start = info.preview ? 0 : song.startSeconds;
      const whole = Math.max(0, (info.durationSeconds ?? song.durationSeconds ?? 0) - start);
      const total = clip > 0 && whole > 0 ? Math.min(clip, whole) : clip || whole;
      const elapsed = total > 0 ? Math.min(info.elapsedSeconds, total) : info.elapsedSeconds;
      setProgress((p) => ({ ...p, [side]: { elapsed, total } }));
    }
    if (info.preview) setPreview((p) => (p[side] ? p : { ...p, [side]: true }));
    else if (info.durationSeconds) setLength((l) => (l[side] ? l : { ...l, [side]: info.durationSeconds! }));
    if (info.ended) setEnded((e) => ({ ...e, [side]: true }));
    if (info.error) setPlayerError((e) => ({ ...e, [side]: info }));
    else if (info.playing) setPlayerError((e) => (e[side] ? { ...e, [side]: null } : e));
  }

  // 지금 할 일 하나만 도드라지게: 첫 곡 듣기 → 다음 곡 듣기 → 둘 중 하나 고르기
  const bothHeard = heard.a && heard.b;
  const listenNext: Side | null = playing.a || playing.b ? null : !heard.a ? "a" : !heard.b ? "b" : null;
  const onArt = (side: Side, song: Song) => song.platform === "youtube" && !asked[side] && !heard[side] && !playerError[side];
  const last = !!round && match?.round === b.progress.length - 1;

  return (
    <section className="stage">
      <header className="stage-top">
        <Link href="/" className="back">
          방 목록
        </Link>
        <div className="row">
          {decided > 0 && (
            <Go className="ghost small" onClick={undo} disabled={busy}>
              되돌리기
            </Go>
          )}
          <button className="ghost small" onClick={() => setShowBracket(true)} aria-haspopup="dialog">
            대진표
          </button>
          {wide && document.fullscreenEnabled && (
            <button className="ghost small" onClick={toggleFullscreen}>
              전체 화면
            </button>
          )}
          {settingsButton}
        </div>
      </header>
      <h1 id="room-title" tabIndex={-1} className="round-label">
        {round && roundName(round)}
      </h1>

      {pair.a && pair.b && match ? (
        <div className="versus" key={match.id}>
          {(["a", "b"] as Side[]).map((side) => {
            const saved = pair[side]!;
            const song = chosen[side] === null ? saved : { ...saved, startSeconds: chosen[side]! };
            const from = moving[side] ?? song.startSeconds;
            const duration = song.durationSeconds || length[side];
            const heardSoFar = progress[side];
            const cls = ["contender", playing[side] ? "playing" : "", picked === side ? "picked" : picked ? "dim" : ""].filter(Boolean).join(" ");
            const card = (
              <div key={side} className={cls}>
                <div className={`player-frame ${song.platform}`}>
                  {song.platform === "spotify" && song.thumbnail && <img className="sp-art" src={fillThumb(song.thumbnail)} alt="" />}
                  <div className="player-slot">
                    <SongPlayer
                      key={song.id}
                      ref={refs[side]}
                      song={song}
                      bare
                      clipSeconds={clip}
                      height={song.platform === "spotify" ? 80 : undefined}
                      onInfo={(info) => onInfo(side, song, info)}
                    />
                  </div>
                  {/* 못 트는 곡은 까만 칸 대신 표지만 */}
                  {playerError[side] && song.platform === "youtube" && song.thumbnail && <img className="dead-art" src={fillThumb(song.thumbnail)} alt="" />}
                  {/* 틀기 전에는 표지를 보여 준다. 표지를 눌러도 나온다 */}
                  {onArt(side, song) && (
                    <button className={`art-play${listenNext === side ? " next" : ""}`} onClick={() => playSide(side, true)} aria-label={`${song.title} 듣기`} style={song.thumbnail ? { backgroundImage: `url("${fillThumb(song.thumbnail)}")` } : undefined}>
                      <span className="play-mark">
                        듣기
                        {wide && <kbd>{side === "a" ? 1 : 2}</kbd>}
                      </span>
                    </button>
                  )}
                </div>
                <div className="contender-head">
                  <div className="title-line">
                    <h2 className="contender-title" title={song.title}>
                      {song.title}
                    </h2>
                    <span className={`start-at${moving[side] !== null ? " moving" : ""}`}>{from ? `${fmtTime(from)}부터` : "처음부터"}</span>
                  </div>
                  {(song.artist || song.submitter) && (
                    <p className="contender-artist">
                      {song.submitter && <strong>{song.submitter} 님이 낸 곡</strong>}
                      {song.submitter && song.artist && " · "}
                      {song.artist}
                    </p>
                  )}
                </div>
                {/* 곡 길이를 모르면 틀어 봐야 알 수 있다. 그전에는 들은 시간만 */}
                {duration ? (
                  <StartBar
                    title={song.title}
                    start={song.startSeconds}
                    clip={clip}
                    duration={duration}
                    heard={heardSoFar?.total ? heardSoFar.elapsed / heardSoFar.total : 0}
                    playing={playing[side]}
                    disabled={!!picked}
                    onMove={(at) => setMoving((v) => ({ ...v, [side]: at }))}
                    onPick={(at) => void startFrom(side, song, at)}
                  />
                ) : (
                  <ClipProgress progress={heardSoFar ?? { elapsed: 0, total: clip }} playing={playing[side]} />
                )}
                {preview[side] && <p className="muted small preview-note">지금은 30초 미리듣기만 나와요. 이 브라우저에서 스포티파이에 로그인하면 전체가 나와요</p>}
                {playerError[side] && (
                  <p className="error small" role="alert">
                    {playerError[side].error}
                  </p>
                )}
                <div className="contender-actions">
                  {/* 여기서 못 트는 곡은 듣기 버튼 자리에 들을 수 있는 길을 둔다. 표지에 듣기가 떠 있는 동안에는 아래에 또 두지 않는다 */}
                  {playerError[side]?.reloadable ? (
                    <button className={listenNext === side ? "primary" : ""} onClick={() => (setPlayerError((e) => ({ ...e, [side]: null })), refs[side].current?.reload())}>
                      다시 불러오기
                    </button>
                  ) : playerError[side] ? (
                    <a className={`button${listenNext === side ? " primary" : ""}`} href={originalLink(song)} target="_blank" rel="noreferrer" onClick={() => (refs[other(side)].current?.pause(), setHeard((h) => ({ ...h, [side]: true })))}>
                      {song.platform === "youtube" ? "유튜브에서 듣기" : "스포티파이에서 듣기"}
                    </a>
                  ) : !onArt(side, song) && (
                    <button className={listenNext === side && starting !== side ? "primary" : ""} onClick={() => playSide(side, ended[side])} aria-label={`${song.title} ${playing[side] ? "멈추기" : "듣기"}`}>
                      {playing[side] ? "멈추기" : starting === side && !heard[side] ? "불러오는 중" : ended[side] ? "다시 듣기" : heard[side] ? "이어 듣기" : "듣기"}
                      {wide && <kbd>{side === "a" ? 1 : 2}</kbd>}
                    </button>
                  )}
                  <Go className={bothHeard ? "primary" : ""} disabled={busy} onClick={() => pick(side)} aria-label={`${song.title} ${last ? "우승으로 고르기" : "고르기"}`}>
                    {picked === side ? "골랐어요" : last ? "우승으로 고르기" : "이 곡 고르기"}
                    {wide && <kbd>{side === "a" ? "←" : "→"}</kbd>}
                  </Go>
                </div>
              </div>
            );
            return side === "a" ? [card, <div key="vs" className="vs" aria-hidden>VS</div>] : card;
          })}
        </div>
      ) : (
        <p className="muted center">다음 대결을 준비하고 있어요</p>
      )}

      {showBracket && (
        <Sheet title="대진표" wide onClose={() => setShowBracket(false)}>
          <Bracket data={b} songs={songs} />
        </Sheet>
      )}
    </section>
  );
}

/** 얼마나 들었는지: 0:12 / 0:30 */
function ClipProgress({ progress, playing }: { progress: Progress; playing: boolean }) {
  const { elapsed, total } = progress;
  const pct = total > 0 ? Math.min(100, (elapsed / total) * 100) : 0;
  return (
    <div className={`clip-progress${playing ? " on" : ""}`}>
      <div className="clip-track" role="progressbar" aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(elapsed)} aria-label="들은 시간">
        <div className="clip-fill" style={{ width: `${pct}%` }} />
      </div>
      <span className="clip-time">
        {fmtTime(elapsed)}
        {total > 0 && ` / ${fmtTime(total)}`}
      </span>
    </div>
  );
}
