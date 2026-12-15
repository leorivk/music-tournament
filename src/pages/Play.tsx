import { useCallback, useEffect, useRef, useState } from "react";
import type { BracketView, Song } from "../../shared/types";
import { api, ApiError, tokens } from "../api";
import { Bracket } from "../components/Bracket";
import { PlatformBadge } from "../components/SongCard";
import { SongPlayer, type PlayerHandle, type PlayerInfo } from "../players";
import { Link, navigate } from "../router";

// 진행 화면 (호스트 노트북·TV): 두 곡을 틀고, 다 같이 정한 곡을 호스트가 고른다.

type Side = "a" | "b";

export default function Play({ code }: { code: string }) {
  const [view, setView] = useState<BracketView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState<Side>("a");
  const [playing, setPlaying] = useState<Record<Side, boolean>>({ a: false, b: false });
  const [playerError, setPlayerError] = useState<Record<Side, string>>({ a: "", b: "" });
  const [toast, setToast] = useState("");
  const [showBracket, setShowBracket] = useState(false);
  const [showTest, setShowTest] = useState(false);
  const refs = { a: useRef<PlayerHandle>(null), b: useRef<PlayerHandle>(null) };

  const load = useCallback(async () => {
    try {
      setView(await api<BracketView>(`/rooms/${code}/bracket`, { host: code }));
      setError("");
    } catch (err) {
      setError((err as Error).message);
      if (err instanceof ApiError && err.status === 409) setTimeout(() => navigate(`/h/${code}`, true), 1500);
    }
  }, [code]);

  useEffect(() => {
    if (!tokens.host(code)) {
      setError("호스트 기기에서만 진행할 수 있어요.");
      return;
    }
    load();
  }, [code, load]);

  const match = view?.matches.find((m) => m.id === view.currentMatchId) ?? null;
  const songA = match?.a ? view!.songs[match.a] : null;
  const songB = match?.b ? view!.songs[match.b] : null;

  // 대결이 바뀌면 재생 상태 초기화
  useEffect(() => {
    setPlaying({ a: false, b: false });
    setPlayerError({ a: "", b: "" });
    setActive("a");
  }, [match?.id]);

  const playSide = useCallback(
    (side: Side, fromStart: boolean) => {
      const other: Side = side === "a" ? "b" : "a";
      refs[other].current?.pause();
      if (fromStart) refs[side].current?.playFromStart();
      else refs[side].current?.toggle();
      setActive(side);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const pick = useCallback(
    async (side: Side) => {
      if (!match || busy) return;
      setBusy(true);
      refs.a.current?.pause();
      refs.b.current?.pause();
      const winner = side === "a" ? songA : songB;
      try {
        const next = await api<BracketView>(`/rooms/${code}/matches/${match.id}`, { body: { side }, host: code });
        setView(next);
        setToast(`'${winner?.title}' 진출!`);
        setTimeout(() => setToast(""), 2200);
      } catch (err) {
        alert((err as Error).message);
        load();
      } finally {
        setBusy(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [match, busy, songA, songB, code, load],
  );

  const undo = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      setView(await api<BracketView>(`/rooms/${code}/undo`, { body: {}, host: code }));
      setToast("직전 선택을 되돌렸어요");
      setTimeout(() => setToast(""), 2000);
    } catch (err) {
      setToast((err as Error).message);
      setTimeout(() => setToast(""), 2000);
    } finally {
      setBusy(false);
    }
  }, [busy, code]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.();
  };

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === " ") {
        e.preventDefault();
        playSide(active, false);
      } else if (k === "1" || k === "a") playSide("a", true);
      else if (k === "2" || k === "b") playSide("b", true);
      else if (k === "r") playSide(active, true);
      else if (e.key === "ArrowLeft") {
        e.preventDefault();
        pick("a");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        pick("b");
      } else if (k === "z" || e.key === "Backspace") {
        e.preventDefault();
        undo();
      } else if (k === "f") toggleFullscreen();
      else if (k === "t") setShowBracket((v) => !v);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, playSide, pick, undo]);

  if (error) {
    return (
      <main className="page narrow">
        <p className="error">{error}</p>
        <Link href={`/h/${code}`}>호스트 화면으로</Link>
      </main>
    );
  }
  if (!view) return <main className="page muted">불러오는 중…</main>;

  const currentProgress = match ? view.progress[match.round] : null;
  const champion = view.champion ? view.songs[view.champion] : null;

  return (
    <main className="play">
      <header className="play-head">
        <div>
          <div className="muted small">{view.room.title}</div>
          <div className="play-round">
            {champion
              ? "우승곡이 정해졌어요!"
              : currentProgress
                ? `${currentProgress.label} ${currentProgress.done + 1}/${currentProgress.total}`
                : ""}
          </div>
        </div>
        <div className="row">
          <button onClick={undo} disabled={busy} title="Z">
            ↶ 되돌리기
          </button>
          <button onClick={() => setShowBracket((v) => !v)} title="T">
            대진표
          </button>
          <button onClick={() => setShowTest((v) => !v)}>재생 테스트</button>
          <button onClick={toggleFullscreen} title="F">
            전체화면
          </button>
          <Link className="button" href={`/h/${code}`}>
            나가기
          </Link>
        </div>
      </header>

      {showTest && <PlayTest view={view} clipSeconds={view.room.clipSeconds} onClose={() => setShowTest(false)} />}

      {champion ? (
        <section className="champion">
          <div className="trophy">🏆</div>
          <h1>{champion.title}</h1>
          {champion.artist && <p className="muted">{champion.artist}</p>}
          <div className="champion-player">
            <SongPlayer song={champion} clipSeconds={0} height={352} />
          </div>
          <div className="row center">
            <Link className="button primary big" href={`/r/${code}/result`}>
              누가 냈는지 공개하기
            </Link>
          </div>
        </section>
      ) : songA && songB && match ? (
        <section className="versus">
          {(["a", "b"] as Side[]).map((side) => {
            const song = side === "a" ? songA : songB;
            return (
              <div key={side} className={`contender${active === side ? " active" : ""}${playing[side] ? " playing" : ""}`}>
                <ContenderHead song={song} side={side} />
                <div className="player-frame">
                  <SongPlayer
                    key={song.id}
                    ref={refs[side]}
                    song={song}
                    clipSeconds={view.room.clipSeconds}
                    height={song.platform === "spotify" ? 352 : undefined}
                    onInfo={(info: PlayerInfo) => {
                      setPlaying((p) => ({ ...p, [side]: info.playing }));
                      if (info.playing) {
                        setActive(side);
                        // 한쪽이 재생되면 다른 쪽은 멈춘다(플레이어 안에서 직접 눌렀을 때 포함)
                        refs[side === "a" ? "b" : "a"].current?.pause();
                      }
                      if (info.error) setPlayerError((e) => ({ ...e, [side]: info.error! }));
                    }}
                  />
                </div>
                {playerError[side] && <p className="error small">{playerError[side]} 다른 곡을 고르거나 그냥 넘어가 주세요.</p>}
                <div className="contender-actions">
                  <button onClick={() => playSide(side, false)}>
                    {playing[side] ? "⏸ 멈춤" : "▶ 듣기"} <kbd>{side === "a" ? "1" : "2"}</kbd>
                  </button>
                  <button onClick={() => playSide(side, true)}>처음부터</button>
                  <button className="primary pick" disabled={busy} onClick={() => pick(side)}>
                    이 곡! <kbd>{side === "a" ? "←" : "→"}</kbd>
                  </button>
                </div>
              </div>
            );
          })}
          <div className="vs">VS</div>
        </section>
      ) : (
        <p className="muted">진행할 대결이 없어요.</p>
      )}

      {toast && <div className="toast">{toast}</div>}

      {showBracket && (
        <section className="card">
          <Bracket view={view} highlight={match?.id} />
        </section>
      )}

      <footer className="keys muted small">
        <kbd>1</kbd>/<kbd>2</kbd> 왼쪽·오른쪽 듣기 · <kbd>Space</kbd> 재생/멈춤 · <kbd>R</kbd> 처음부터 · <kbd>←</kbd>/<kbd>→</kbd> 승자 선택 ·{" "}
        <kbd>Z</kbd> 되돌리기 · <kbd>T</kbd> 대진표 · <kbd>F</kbd> 전체화면
      </footer>
    </main>
  );
}

function ContenderHead({ song, side }: { song: Song; side: Side }) {
  return (
    <div className="contender-head">
      <span className="side-label">{side === "a" ? "왼쪽" : "오른쪽"}</span>
      <div className="contender-title" title={song.title}>
        {song.title}
      </div>
      <div className="song-sub">
        <PlatformBadge platform={song.platform} />
        {song.artist && <span className="artist">{song.artist}</span>}
      </div>
    </div>
  );
}

// 진행 전에 이 브라우저에서 유튜브·스포티파이가 잘 나오는지 확인한다
function PlayTest({ view, clipSeconds, onClose }: { view: BracketView; clipSeconds: number; onClose: () => void }) {
  const songs = Object.values(view.songs);
  const yt = songs.find((s) => s.platform === "youtube");
  const sp = songs.find((s) => s.platform === "spotify");
  const [spDuration, setSpDuration] = useState<number | null>(null);
  const [ytError, setYtError] = useState("");
  return (
    <section className="card play-test">
      <div className="row between">
        <h2>재생 테스트</h2>
        <button onClick={onClose}>닫기</button>
      </div>
      <p className="muted small">각 플레이어에서 재생을 눌러 소리가 나는지 확인해 주세요. 스피커·TV 볼륨도 같이 맞춰요.</p>
      <div className="grid-2">
        <div>
          <h3>YouTube</h3>
          {yt ? (
            <>
              <div className="player-frame">
                <SongPlayer song={yt} clipSeconds={clipSeconds} onInfo={(i) => i.error && setYtError(i.error)} />
              </div>
              {ytError && <p className="error small">{ytError}</p>}
            </>
          ) : (
            <p className="muted">이 방에는 유튜브 곡이 없어요.</p>
          )}
        </div>
        <div>
          <h3>Spotify</h3>
          {sp ? (
            <>
              <SongPlayer
                song={sp}
                clipSeconds={0}
                height={152}
                onInfo={(i) => i.durationSeconds && setSpDuration(i.durationSeconds)}
              />
              {spDuration != null && (
                <p className="small">
                  {spDuration <= 31
                    ? "이 브라우저에서는 30초 미리듣기만 나와요. 그대로 진행해도 괜찮아요."
                    : "이 브라우저에서는 전체 곡이 나와요."}
                </p>
              )}
            </>
          ) : (
            <p className="muted">이 방에는 스포티파이 곡이 없어요.</p>
          )}
        </div>
      </div>
    </section>
  );
}
