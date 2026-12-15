import { fillThumb } from "../thumb";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RoomState, Song } from "../../shared/types";
import type { Act } from "../pages/Room";
import { SongPlayer, type PlayerHandle, type PlayerInfo } from "../players";
import { Bracket } from "./Bracket";
import { useWide } from "../useWide";
import { PlatformBadge } from "./SongCard";

// 호스트 진행 화면: 두 곡을 틀고, 다 같이 정한 곡을 누른다.

type Side = "a" | "b";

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

  const [active, setActive] = useState<Side>("a");
  const [playing, setPlaying] = useState<Record<Side, boolean>>({ a: false, b: false });
  const [playerError, setPlayerError] = useState<Record<Side, string>>({ a: "", b: "" });
  const [showBracket, setShowBracket] = useState(false);
  const wide = useWide();
  const a = useRef<PlayerHandle>(null);
  const bRef = useRef<PlayerHandle>(null);
  const refs = useMemo(() => ({ a, b: bRef }), []);

  useEffect(() => {
    setPlaying({ a: false, b: false });
    setPlayerError({ a: "", b: "" });
    setActive("a");
  }, [match?.id]);

  const playSide = useCallback(
    (side: Side, fromStart: boolean) => {
      refs[side === "a" ? "b" : "a"].current?.pause();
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
      const title = pair[side]?.title;
      const next = await act(`/matches/${match.id}`, { side });
      if (next) flash(`'${title}' ${next.room.status === "finished" ? "우승!" : "진출!"}`);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [match?.id, busy, act, flash, refs, pair.a?.id, pair.b?.id],
  );

  const undo = useCallback(async () => {
    if (await act("/undo")) flash("직전 선택을 되돌렸어요");
  }, [act, flash]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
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

  return (
    <section className="stage">
      <div className="row between">
        <div className="round-label">{round ? `${round.label} · ${round.done + 1}/${round.total}` : ""}</div>
        {!wide && (
          <div className="row">
            <button className="ghost" onClick={undo} disabled={busy}>
              되돌리기
            </button>
            <button className="ghost" onClick={() => setShowBracket((v) => !v)}>
              대진표
            </button>
          </div>
        )}
      </div>

      {pair.a && pair.b && match ? (
        <div className="versus">
          {(["a", "b"] as Side[]).map((side) => {
            const song = pair[side]!;
            const card = (
              <div key={side} className={`contender${active === side ? " active" : ""}${playing[side] ? " playing" : ""}`}>
                <div className="contender-head">
                  <div className="contender-title" title={song.title}>
                    {song.title}
                  </div>
                  <div className="song-sub">
                    <PlatformBadge platform={song.platform} />
                    {song.artist && <span>{song.artist}</span>}
                  </div>
                </div>
                <div className={`player-frame ${song.platform}`}>
                  <SongPlayer
                    key={song.id}
                    ref={refs[side]}
                    song={song}
                    clipSeconds={state.room.clipSeconds}
                    height={song.platform === "spotify" ? 152 : undefined}
                    onInfo={(info: PlayerInfo) => {
                      setPlaying((p) => ({ ...p, [side]: info.playing }));
                      if (info.playing) {
                        setActive(side);
                        refs[side === "a" ? "b" : "a"].current?.pause();
                      }
                      if (info.error) setPlayerError((e) => ({ ...e, [side]: info.error! }));
                    }}
                  />
                </div>
                {playerError[side] && <p className="error small">{playerError[side]} 그냥 다른 쪽을 고르거나 넘어가 주세요.</p>}
                <div className="row contender-actions">
                  <button className="big grow" onClick={() => playSide(side, false)}>
                    {playing[side] ? "멈춤" : "듣기"}
                  </button>
                  <button className="primary big grow" disabled={busy} onClick={() => pick(side)}>
                    이 곡!
                  </button>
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
        <div className="card">
          <Bracket data={b} songs={songs} />
        </div>
      )}

      {wide && pair.a && pair.b && (
        <PlayBar
          song={pair[active]!}
          side={active}
          playing={playing[active]}
          clipSeconds={state.room.clipSeconds}
          round={round ? `${round.label} · ${round.done + 1}/${round.total}` : ""}
          busy={busy}
          onToggle={() => playSide(active, false)}
          onPlay={(side) => playSide(side, true)}
          onUndo={undo}
          onBracket={() => setShowBracket((v) => !v)}
          bracketOpen={showBracket}
        />
      )}

      <p className="keys">
        <kbd>1</kbd> <kbd>2</kbd> 듣기 · <kbd>Space</kbd> 멈춤 · <kbd>←</kbd> <kbd>→</kbd> 고르기 · <kbd>Z</kbd> 되돌리기 · <kbd>F</kbd> 전체 화면
      </p>
    </section>
  );
}

/** PC 화면 아래 재생 바(스포티파이 데스크톱 앱처럼): 지금 고른 쪽 곡, 재생 단추, 라운드와 되돌리기 */
function PlayBar(props: {
  song: Song;
  side: Side;
  playing: boolean;
  clipSeconds: number;
  round: string;
  busy: boolean;
  onToggle: () => void;
  onPlay: (side: Side) => void;
  onUndo: () => void;
  onBracket: () => void;
  bracketOpen: boolean;
}) {
  const { song, side, playing } = props;
  return (
    <div className="play-bar" role="region" aria-label="재생">
      <div className="play-now">
        {song.thumbnail ? <img src={fillThumb(song.thumbnail)} alt="" /> : <span className="play-thumb" />}
        <div className="play-text">
          <div className="play-title" title={song.title}>
            {song.title}
          </div>
          <div className="play-sub">
            {side === "a" ? "왼쪽 곡" : "오른쪽 곡"}
            {song.artist && ` · ${song.artist}`}
          </div>
        </div>
      </div>
      <div className="play-controls">
        <button className="ghost small" onClick={() => props.onPlay("a")}>
          <kbd>1</kbd> 왼쪽 처음부터
        </button>
        <button className={`play-btn${playing ? " is-playing" : ""}`} onClick={props.onToggle} aria-label={playing ? "멈춤" : "듣기"}>
          <span aria-hidden />
        </button>
        <button className="ghost small" onClick={() => props.onPlay("b")}>
          <kbd>2</kbd> 오른쪽 처음부터
        </button>
        <div className="play-clip">{props.clipSeconds ? `곡마다 ${props.clipSeconds}초씩 들어요` : "곡을 끝까지 들어요"}</div>
      </div>
      <div className="play-side">
        <span className="play-round">{props.round}</span>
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
