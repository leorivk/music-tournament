import { fillThumb } from "../thumb";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RoomState, Song } from "../../shared/types";
import type { Act } from "../pages/Room";
import { SongPlayer, type PlayerHandle, type PlayerInfo } from "../players";
import { Bracket } from "./Bracket";
import { useWide } from "../useWide";
import { PlatformBadge } from "./SongCard";
import { fmtTime } from "../api";
import { ignoreShortcut } from "../keys";

// 호스트 진행 화면: 두 곡을 틀고, 다 같이 정한 곡을 누른다.
// 재생 단추는 카드에만 두고, PC 아래 막대는 지금 나오는 곡과 남은 시간만 보여 준다.

type Side = "a" | "b";
type Progress = { elapsed: number; total: number };
const other = (s: Side): Side => (s === "a" ? "b" : "a");

export function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => {});
}

export function Stage({ state, act, busy, flash }: { state: RoomState; act: Act; busy: boolean; flash: (m: string) => void }) {
  const b = state.bracket!;
  const songs = useMemo(() => Object.fromEntries((state.songs ?? []).map((s) => [s.id, s])), [state.songs]);
  const match = b.matches.find((m) => m.id === b.currentMatchId) ?? null;
  const pair: Record<Side, Song | null> = { a: match?.a ? songs[match.a] : null, b: match?.b ? songs[match.b] : null };
  const round = match ? b.progress[match.round] : null;
  const clip = state.room.clipSeconds;

  const [active, setActive] = useState<Side>("a");
  const [playing, setPlaying] = useState<Record<Side, boolean>>({ a: false, b: false });
  const [progress, setProgress] = useState<Record<Side, Progress | null>>({ a: null, b: null });
  const [ended, setEnded] = useState<Record<Side, boolean>>({ a: false, b: false });
  const [heard, setHeard] = useState<Record<Side, boolean>>({ a: false, b: false });
  const [playerError, setPlayerError] = useState<Record<Side, string>>({ a: "", b: "" });
  const [picked, setPicked] = useState<Side | null>(null);
  const [showBracket, setShowBracket] = useState(false);
  const bracketRef = useRef<HTMLDivElement>(null);
  const wide = useWide();
  const a = useRef<PlayerHandle>(null);
  const bRef = useRef<PlayerHandle>(null);
  const refs = useMemo(() => ({ a, b: bRef }), []);
  // PC는 두 곡이 좌우, 휴대폰은 위아래로 놓인다
  const sideName = (s: Side) => (wide ? (s === "a" ? "왼쪽" : "오른쪽") : s === "a" ? "위" : "아래");

  useEffect(() => {
    setPlaying({ a: false, b: false });
    setProgress({ a: null, b: null });
    setEnded({ a: false, b: false });
    setHeard({ a: false, b: false });
    setPlayerError({ a: "", b: "" });
    setPicked(null);
    setActive("a");
  }, [match?.id]);

  // 대진표를 펼치면 그 자리로 내려가 보여 준다
  useEffect(() => {
    if (showBracket) bracketRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [showBracket]);

  const playSide = useCallback(
    (side: Side, fromStart: boolean) => {
      refs[other(side)].current?.pause();
      if (fromStart) refs[side].current?.playFromStart();
      else refs[side].current?.toggle();
      setActive(side);
    },
    [refs],
  );

  const pick = useCallback(
    async (side: Side) => {
      if (!match || busy) return;
      refs.a.current?.pause();
      refs.b.current?.pause();
      setPicked(side);
      const title = pair[side]?.title;
      const next = await act(`/matches/${match.id}`, { side });
      if (next) flash(`'${title}' ${next.room.status === "finished" ? "우승!" : "진출!"}`);
      else setPicked(null);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [match?.id, busy, act, flash, refs, pair.a?.id, pair.b?.id],
  );

  const undo = useCallback(async () => {
    const decided = b.matches.filter((m) => !m.isBye && m.winner).length;
    if (await act("/undo", { decided })) flash("직전 선택을 되돌렸어요");
  }, [act, flash, b.matches]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (ignoreShortcut(e)) return;
      const k = e.key.toLowerCase();
      if (k === " ") {
        e.preventDefault();
        playSide(active, false);
      } else if (k === "1") playSide("a", true);
      else if (k === "2") playSide("b", true);
      else if (e.key === "ArrowLeft") {
        e.preventDefault();
        pick("a");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        pick("b");
      } else if (k === "z") undo();
      else if (k === "f") toggleFullscreen();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, playSide, pick, undo]);

  function onInfo(side: Side, song: Song, info: PlayerInfo) {
    setPlaying((p) => (p[side] === info.playing ? p : { ...p, [side]: info.playing }));
    if (info.playing) {
      setActive(side);
      setEnded((e) => (e[side] ? { ...e, [side]: false } : e));
      refs[other(side)].current?.pause();
    }
    if (info.elapsedSeconds !== undefined) {
      const start = song.platform === "youtube" ? song.startSeconds : 0;
      const whole = info.durationSeconds ?? song.durationSeconds ?? 0;
      const total = clip > 0 ? clip : Math.max(0, whole - start);
      const elapsed = total > 0 ? Math.min(info.elapsedSeconds, total) : info.elapsedSeconds;
      setProgress((p) => ({ ...p, [side]: { elapsed, total } }));
    }
    if (info.ended) {
      setEnded((e) => ({ ...e, [side]: true }));
      setHeard((h) => ({ ...h, [side]: true }));
    }
    if (info.error) setPlayerError((e) => ({ ...e, [side]: info.error! }));
  }

  const bothHeard = heard.a && heard.b;

  return (
    <section className={`stage${wide ? "" : " stage-narrow"}`}>
      <div className="row between">
        <div className="round-label">{round ? `${round.label} · ${round.done + 1}/${round.total}` : ""}</div>
        {wide && (
          <p className="keys stage-keys">
            <kbd>1</kbd> <kbd>2</kbd> 처음부터 듣기 · <kbd>Space</kbd> 멈춤 · <kbd>←</kbd> <kbd>→</kbd> 고르기 · <kbd>Z</kbd> 되돌리기 · <kbd>F</kbd> 전체 화면
          </p>
        )}
        {!wide && (
          <div className="row">
            <button className="ghost" onClick={undo} disabled={busy}>
              되돌리기
            </button>
            <button className="ghost" onClick={() => setShowBracket((v) => !v)} aria-pressed={showBracket}>
              대진표
            </button>
          </div>
        )}
      </div>

      {pair.a && pair.b && match ? (
        <div className="versus">
          {(["a", "b"] as Side[]).map((side) => {
            const song = pair[side]!;
            const cls = [
              "contender",
              active === side ? "active" : "",
              playing[side] ? "playing" : "",
              picked === side ? "picked" : picked ? "dim" : "",
            ]
              .filter(Boolean)
              .join(" ");
            const card = (
              <div key={side} className={cls}>
                <div className="contender-head">
                  <div className="contender-eyebrow">
                    {picked === side ? (
                      <span className="now-tag picked-tag">골랐어요</span>
                    ) : playing[side] ? (
                      <span className="now-tag">듣는 중</span>
                    ) : (
                      <span>{sideName(side)} 곡</span>
                    )}
                  </div>
                  <div className="contender-title" title={song.title}>
                    {song.title}
                  </div>
                  <div className="song-sub">
                    <PlatformBadge platform={song.platform} />
                    {song.artist && <span>{song.artist}</span>}
                  </div>
                </div>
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
                  {ended[side] && song.platform === "youtube" && (
                    <div className="ended-cover">
                      <p>{clip ? `${clip}초 다 들었어요` : "끝까지 들었어요"}</p>
                      <div className="row">
                        <button onClick={() => playSide(side, true)}>다시 듣기</button>
                        {!heard[other(side)] && (
                          <button className="primary" onClick={() => playSide(other(side), true)}>
                            {sideName(other(side))} 곡 듣기
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
                <ClipProgress progress={progress[side]} playing={playing[side]} />
                {playerError[side] && <p className="error small">{playerError[side]} 그냥 다른 쪽을 고르거나 넘어가 주세요.</p>}
                <div className="row contender-actions">
                  <button className="big grow" onClick={() => playSide(side, false)} aria-pressed={playing[side]}>
                    {playing[side] ? "멈춤" : `${sideName(side)} 듣기`}
                  </button>
                  {wide && (
                    <button className={`primary big grow${bothHeard ? " nudge" : ""}`} disabled={busy} onClick={() => pick(side)}>
                      이 곡!
                    </button>
                  )}
                </div>
              </div>
            );
            return side === "a" ? (
              [card, <div key="vs" className="vs" aria-hidden>VS</div>]
            ) : (
              card
            );
          })}
        </div>
      ) : (
        <p className="muted center">다음 대결을 준비하고 있어요.</p>
      )}

      {showBracket && (
        <div className="card stage-bracket" ref={bracketRef}>
          <Bracket data={b} songs={songs} />
        </div>
      )}

      {wide && pair.a && pair.b && (
        <PlayBar
          song={pair[active]!}
          sideLabel={`${sideName(active)} 곡`}
          playing={playing[active]}
          progress={progress[active]}
          clipSeconds={clip}
          busy={busy}
          onToggle={() => playSide(active, false)}
          onUndo={undo}
          onBracket={() => setShowBracket((v) => !v)}
          bracketOpen={showBracket}
        />
      )}

      {!wide && pair.a && pair.b && (
        <div className="pick-bar" role="group" aria-label="고르기">
          <button className={`primary big grow${bothHeard ? " nudge" : ""}`} disabled={busy} onClick={() => pick("a")}>
            위 곡 고르기
          </button>
          <button className={`primary big grow${bothHeard ? " nudge" : ""}`} disabled={busy} onClick={() => pick("b")}>
            아래 곡 고르기
          </button>
        </div>
      )}

    </section>
  );
}

/** 카드 아래 진행 막대: 듣는 중 · 0:12 / 0:30 */
function ClipProgress({ progress, playing }: { progress: Progress | null; playing: boolean }) {
  if (!progress) return <div className="clip-progress idle" aria-hidden />;
  const { elapsed, total } = progress;
  const pct = total > 0 ? Math.min(100, (elapsed / total) * 100) : 0;
  return (
    <div className={`clip-progress${playing ? " on" : ""}`}>
      <div className="clip-track" role="progressbar" aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(elapsed)} aria-label="들은 시간">
        <div className="clip-fill" style={{ width: `${pct}%` }} />
      </div>
      <span className="clip-time">
        {playing ? "듣는 중 · " : ""}
        {fmtTime(elapsed)}
        {total > 0 && ` / ${fmtTime(total)}`}
      </span>
    </div>
  );
}

/** PC 화면 아래 재생 막대(스포티파이 데스크톱 앱처럼): 지금 나오는 곡, 멈춤/듣기, 남은 시간, 되돌리기와 대진표 */
function PlayBar(props: {
  song: Song;
  sideLabel: string;
  playing: boolean;
  progress: Progress | null;
  clipSeconds: number;
  busy: boolean;
  onToggle: () => void;
  onUndo: () => void;
  onBracket: () => void;
  bracketOpen: boolean;
}) {
  const { song, playing, progress } = props;
  const pct = progress && progress.total > 0 ? Math.min(100, (progress.elapsed / progress.total) * 100) : 0;
  const barRef = useRef<HTMLDivElement>(null);
  // 재생 바 높이를 CSS 변수로 알려 줘서, 바가 아래 내용(단축키 안내 등)을 가리지 않게 해요.
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty("--play-bar-h", `${Math.ceil(el.getBoundingClientRect().height)}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--play-bar-h");
    };
  }, []);
  return (
    <div className="play-bar" ref={barRef} role="region" aria-label="지금 나오는 곡">
      <div className="play-now">
        {song.thumbnail ? <img src={fillThumb(song.thumbnail)} alt="" /> : <span className="play-thumb" />}
        <div className="play-text">
          <div className="play-title" title={song.title}>
            {song.title}
          </div>
          <div className="play-sub">
            {playing ? `${props.sideLabel} 듣는 중` : props.sideLabel}
            {song.artist && ` · ${song.artist}`}
          </div>
        </div>
      </div>
      <div className="play-controls">
        <button className={`play-btn${playing ? " is-playing" : ""}`} onClick={props.onToggle} aria-label={playing ? "멈춤" : "듣기"} title={playing ? "멈춤" : "듣기"}>
          <span aria-hidden />
        </button>
        <div className="play-progress">
          <span className="num">{progress ? fmtTime(progress.elapsed) : "0:00"}</span>
          <div className="clip-track">
            <div className="clip-fill" style={{ width: `${pct}%` }} />
          </div>
          <span className="num">{progress?.total ? fmtTime(progress.total) : props.clipSeconds ? fmtTime(props.clipSeconds) : "끝까지"}</span>
        </div>
      </div>
      <div className="play-side">
        <button className="ghost small" onClick={props.onUndo} disabled={props.busy}>
          되돌리기
        </button>
        <button className={`ghost small${props.bracketOpen ? " on" : ""}`} onClick={props.onBracket} aria-pressed={props.bracketOpen}>
          대진표
        </button>
      </div>
    </div>
  );
}
