import { useCallback, useEffect, useRef, useState } from "react";
import { THEME_NAME, type ScreenSong } from "../../shared/theme";
import type { RoomState } from "../../shared/types";
import { api, ApiError, fmtTime, inviteLink } from "../api";
import { originalLink } from "../components/SongCard";
import { LineFigure } from "../components/LineFigure";
import { CannotOpen, SlowNote } from "../components/States";
import { reported, useRetry } from "../net";
import { Qr } from "../components/Qr";
import { toggleFullscreen } from "../components/Stage";
import { bestSongs, fmtScore, Pickers, Prompt, RatedDots, RoundRanking, Standings, useJustRevealed, useOpened, winnersOf } from "../components/ThemeParts";
import { ignoreShortcut } from "../keys";
import { SongPlayer, type PlayerHandle, type PlayerInfo } from "../players";
import { Link } from "../router";
import { fillThumb } from "../thumb";
import { Confetti, tidyState } from "./Room";
import { useJustMoved } from "../components/justMoved";
import { backLabel, nextStep, RANK_BY } from "./Theme";
import "./screen.css";

// 주제 선곡의 큰 화면. TV나 노트북에서 /tv/코드 를 열어 두면 여기서 곡이 나온다.
// 로그인이 필요 없고, 진행은 호스트의 폰에서 한다(호스트가 연 기기라면 여기서도 넘길 수 있다).

const BEAT_MS = 15_000;

/**
 * 이 화면이 켜져 있고 지금 곡이 어디까지 나왔는지를 서버에 알린다. 호스트의 폰이 그걸 보고 언제 넘기면 되는지 말해 준다.
 * 바뀔 때마다 보내고, 그대로여도 15초마다 보낸다. 닫으면 닫았다고 보낸다.
 */
function useReport(code: string, on: boolean, at: string | undefined) {
  const song = useRef<ScreenSong | null>(null);
  const [kind, setKind] = useState("");
  const tell = useCallback((next: ScreenSong | null) => {
    song.current = next;
    setKind(next ? `${next.playing}:${next.ended}:${next.problem}` : "");
  }, []);
  useEffect(() => {
    if (!on || !at) return;
    const send = (alive: boolean) =>
      fetch(`/api/rooms/${code}/screen`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(alive ? { on: true, at, song: song.current } : { on: false }), keepalive: true }).catch(() => {});
    // 곡이 막 바뀌어 불러오는 동안을 '멈췄다'고 알리지 않게 조금 기다린다
    const loading = song.current && !song.current.playing && !song.current.ended && !song.current.problem;
    const first = window.setTimeout(() => send(true), loading ? 4000 : 0);
    const beat = window.setInterval(() => send(true), BEAT_MS);
    const bye = () => void send(false);
    window.addEventListener("pagehide", bye);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(beat);
      window.removeEventListener("pagehide", bye);
    };
  }, [code, on, at, kind]);
  return tell;
}

export default function Screen({ code }: { code: string }) {
  const [state, setState] = useState<RoomState | null>(null);
  const [error, setError] = useState("");
  // 브라우저는 한 번 누르기 전에는 소리를 내 주지 않는다
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const version = useRef(0);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const v = version.current;
    try {
      const next = await api<RoomState>(`/rooms/${code}/state`, { room: code });
      if (v === version.current) setState(tidyState(next));
      setError("");
      setFailed(false);
      reported(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return setError(err.message);
      setFailed(true);
      reported(false);
    }
  }, [code]);

  useRetry(load);
  useEffect(() => {
    load();
    const t = window.setInterval(() => !document.hidden && load(), 1500);
    return () => window.clearInterval(t);
  }, [load]);

  const step = useCallback(
    async (to: string) => {
      const at = state?.theme?.at;
      if (busy || !at) return;
      version.current++;
      setBusy(true);
      try {
        const req = to === "start" ? api<RoomState>(`/rooms/${code}/start`, { body: {}, room: code }) : api<RoomState>(`/rooms/${code}/step`, { body: { step: to, at }, room: code });
        setState(tidyState(await req));
      } catch {
        await load();
      } finally {
        setBusy(false);
      }
    },
    [busy, code, load, state?.theme?.at],
  );

  const t = state?.theme;
  const revealing = useJustRevealed(t);
  const tell = useReport(code, on && state?.room.status !== "finished", t?.at);
  const wasPlaying = useRef(false);
  const status = state?.room.status;
  const [celebrate, setCelebrate] = useState(false);
  useEffect(() => {
    if (!status) return;
    setCelebrate(status === "finished" && wasPlaying.current);
    wasPlaying.current = status === "playing";
  }, [status]);

  if (error || (state && !t))
    return (
      <main className="tv tv-center">
        <h1>{error ? "방을 찾지 못했어요" : "토너먼트 방이에요"}</h1>
        <p className="muted">{error ? "지워진 방이거나 주소가 조금 달라요" : `큰 화면은 ${THEME_NAME} 방에서만 써요. 토너먼트는 호스트의 방 화면을 그대로 띄워 주세요.`}</p>
        <Link className="button" href={error ? "/" : `/r/${code}`}>
          {error ? "방 목록 보기" : "방으로 가기"}
        </Link>
      </main>
    );
  if (!state || !t)
    return (
      <main className="tv tv-center" aria-busy={!failed}>
        {failed ? <CannotOpen what="큰 화면을 열지 못했어요" /> : <SlowNote />}
      </main>
    );

  if (!on)
    return (
      <main className="tv tv-center">
        <img className="tv-logo" src="/logo.png" alt="" />
        <h1>{state.room.title}</h1>
        <p className="muted">다 같이 볼 화면이라면 눌러 주세요. 노래가 여기서 나와요</p>
        <button className="primary big" autoFocus onClick={() => setOn(true)}>
          이 화면에서 틀기
        </button>
        <Link className="text-link small" href={`/r/${code}`}>
          이 기기로 참가하기
        </Link>
      </main>
    );

  const scene = status === "collecting" ? "lobby" : status === "finished" ? "final" : `${t.round}:${t.phase}:${t.phase === "listen" ? t.pos : ""}`;
  return (
    <main className="tv">
      <div className="tv-scene" key={scene}>
        {status === "collecting" ? (
          <Lobby state={state} />
        ) : status === "finished" ? (
          <Final state={state} celebrate={celebrate} />
        ) : t.phase === "pick" ? (
          <Pick state={state} />
        ) : t.phase === "listen" ? (
          <Listen state={state} tell={tell} />
        ) : (
          <Result state={state} revealing={revealing} />
        )}
      </div>
      <Controls state={state} busy={busy} step={step} />
    </main>
  );
}

function Lobby({ state }: { state: RoomState }) {
  return (
    <div className="tv-lobby">
      <div>
        <p className="tv-eyebrow">{THEME_NAME}</p>
        <h1 className="tv-title">{state.room.title}</h1>
        <div className="tv-join">
          <Qr text={inviteLink(state.room.code)} label="참가 QR 코드" />
          <div>
            <p className="tv-join-lead">폰 카메라로 QR 코드를 찍어 들어와 주세요</p>
            <p className="tv-lead">
              주소로 들어오려면 {location.host}
              <wbr />
              <span className="nowrap">/r/{state.room.code}</span>
            </p>
          </div>
        </div>
        <ul className="tv-people">
          {state.participants.map((p) => (
            <li key={p.nickname}>{p.nickname}</li>
          ))}
        </ul>
        <p className="tv-lead tv-wait">{state.participants.length < 2 ? "친구를 기다리고 있어요" : `${state.participants.length}명이 왔어요. 다 오면 호스트가 시작해요`}</p>
      </div>
      <LineFigure name="riffle" className="tv-figure" fallback={null} />
    </div>
  );
}

function Pick({ state }: { state: RoomState }) {
  const t = state.theme!;
  const left = state.participants.length - t.submitted;
  return (
    <div className="tv-pick">
      <div className="tv-pick-head">
        <p className="tv-eyebrow">
          주제 {t.round + 1}/{t.rounds}
        </p>
        <div className="tv-late">
          <p className="tv-lead">늦게 왔다면 여기로</p>
          <Qr text={inviteLink(state.room.code)} label="참가 QR 코드" />
        </div>
      </div>
      <Prompt text={t.prompt ?? ""} className={`tv-prompt${Array.from(t.prompt ?? "").length > 26 ? " long" : ""}`} />
      <div className="tv-pick-foot">
        <div>
          <p className="tv-do">{left > 0 ? "폰에서 어울리는 곡을 하나 내 주세요" : "모두 냈어요. 곧 첫 곡이 나와요"}</p>
          <Pickers people={state.participants} />
        </div>
        <LineFigure name="turntable" className="tv-figure small" fallback={null} />
      </div>
    </div>
  );
}

function Listen({ state, tell }: { state: RoomState; tell: (song: ScreenSong | null) => void }) {
  const t = state.theme!;
  const song = t.songs[t.pos];
  const clip = state.room.clipSeconds;
  const player = useRef<PlayerHandle>(null);
  const [info, setInfo] = useState<PlayerInfo>({ playing: false });
  const [ended, setEnded] = useState(false);
  const [started, setStarted] = useState(false);
  const onInfo = (i: PlayerInfo) => {
    setInfo((p) => ({ ...p, ...i }));
    if (i.playing) setStarted(true);
    if (i.ended) setEnded(true);
    else if (i.playing) setEnded(false);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (ignoreShortcut(e) || e.key !== " " || e.target instanceof HTMLButtonElement) return;
      e.preventDefault();
      player.current?.toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const whole = !song ? 0 : Math.max(0, (info.durationSeconds ?? song.durationSeconds ?? 0) - (song.platform === "youtube" ? song.startSeconds : 0));
  const total = clip > 0 ? (whole > 0 ? Math.min(clip, whole) : clip) : whole;
  const elapsed = total > 0 ? Math.min(info.elapsedSeconds ?? 0, total) : (info.elapsedSeconds ?? 0);
  useEffect(() => {
    tell({ playing: info.playing, left: total > 0 ? Math.max(0, total - elapsed) : null, ended, problem: !!info.error });
  }, [tell, info.playing, info.error, ended, total, elapsed]);
  useEffect(() => () => tell(null), [tell]);
  if (!song) return null;
  return (
    <div className="tv-listen">
      {song.thumbnail && <div className="tv-glow" style={{ backgroundImage: `url("${fillThumb(song.thumbnail)}")` }} aria-hidden />}
      <div className="tv-listen-head">
        <p className="tv-eyebrow">{t.prompt}</p>
        <div className="tv-late">
          <p className="tv-lead">늦게 왔다면 여기로</p>
          <Qr text={inviteLink(state.room.code)} label="참가 QR 코드" />
        </div>
      </div>
      <div className="tv-now">
        <div className={`player-frame ${song.platform}`}>
          {song.platform === "spotify" && song.thumbnail && <img className="sp-art" src={fillThumb(song.thumbnail)} alt="" />}
          <div className="player-slot">
            <SongPlayer ref={player} song={song} clipSeconds={clip} bare autoPlay height={song.platform === "spotify" ? 80 : undefined} onInfo={onInfo} />
          </div>
          {/* 영상이 나오기 전까지는 검은 화면 대신 표지를 보여 준다 */}
          {song.platform === "youtube" && song.thumbnail && <img className={`tv-cover${started && !info.error ? " gone" : ""}`} src={fillThumb(song.thumbnail)} alt="" />}
          {ended && song.platform === "youtube" && (
            <div className="ended-cover">
              <p>{song.rated < song.raters ? "폰에서 점수를 눌러 주세요" : "잘 들었어요"}</p>
              <button onClick={() => player.current?.playFromStart()}>다시 듣기</button>
            </div>
          )}
        </div>
        <div className="tv-song">
          <p className="tv-count">
            {t.total}곡 중 {t.pos + 1}번째
          </p>
          <h1 className="tv-song-title">{song.title}</h1>
          {song.artist && <p className="tv-artist">{song.artist}</p>}
          {info.error ? (
            <p className="error">{info.error}</p>
          ) : (
            <div className="clip-progress on">
              <div className="clip-track" role="progressbar" aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(elapsed)} aria-label="들은 시간">
                <div className="clip-fill" style={{ width: `${total > 0 ? (elapsed / total) * 100 : 0}%` }} />
              </div>
              <span className="clip-time">
                {fmtTime(elapsed)}
                {total > 0 && ` / ${fmtTime(total)}`}
              </span>
            </div>
          )}
          <div className="row tv-play">
            {info.error && info.reloadable ? (
              <button
                className="primary"
                onClick={() => {
                  setInfo({ playing: false });
                  player.current?.reload();
                }}
              >
                다시 불러오기
              </button>
            ) : info.error ? (
              <a className="button primary" href={originalLink(song)} target="_blank" rel="noreferrer">
                {song.platform === "youtube" ? "유튜브에서 틀기" : "스포티파이에서 틀기"}
              </a>
            ) : (
              // 다 들은 뒤에는 영상 위에 '다시 듣기'가 뜬다
              !(ended && song.platform === "youtube") && <button onClick={() => player.current?.toggle()}>{info.playing ? "멈추기" : "재생하기"}</button>
            )}
          </div>
          <div className="tv-rate">
            {song.rated < song.raters && !ended && !info.error && <p className="tv-do">폰에서 점수를 눌러 주세요</p>}
            <RatedDots rated={song.rated} raters={song.raters} />
          </div>
        </div>
      </div>
    </div>
  );
}

function Result({ state, revealing }: { state: RoomState; revealing: boolean }) {
  const t = state.theme!;
  const result = t.results[t.results.length - 1];
  // 처음 그릴 때의 값으로 고정한다. 여는 도중에 새로 불러와도 처음부터 다시 열리지 않게
  const [play] = useState(revealing);
  if (!result) return null;
  return (
    <div className="tv-result">
      <p className="tv-eyebrow">
        주제 {t.round + 1}/{t.rounds} 결과
      </p>
      <h1 className="tv-result-prompt">{result.prompt}</h1>
      <RoundRanking result={result} reveal={play} />
    </div>
  );
}

function Final({ state, celebrate }: { state: RoomState; celebrate: boolean }) {
  const t = state.theme!;
  const winners = winnersOf(t);
  const best = bestSongs(t);
  return (
    <div className="tv-final">
      {celebrate && winners.length > 0 && <Confetti />}
      <div>
        <p className="tv-eyebrow">{winners.length > 1 ? "오늘의 공동 우승" : "오늘의 우승"}</p>
        <h1 className={`tv-winner${winners.length > 2 || winners.map((w) => w.nickname).join(", ").length > 7 ? " several" : ""}`}>{winners.length ? winners.map((w) => w.nickname).join(", ") : "매긴 점수가 없어요"}</h1>
        <Standings rows={t.standings} />
        <p className="tv-lead tv-rank-by">{RANK_BY}</p>
      </div>
      {best.length > 0 && (
        <div className="tv-best">
          <p className="tv-best-head">
            가장 높은 점수를 받은 곡
          </p>
          {best[0].thumbnail && <img src={fillThumb(best[0].thumbnail)} alt="" />}
          <p className="tv-best-title">{best.length > 2 ? `${best[0].title} 외 ${best.length - 1}곡` : best.map((s) => s.title).join(", ")}</p>
          <p className="tv-artist">
            {best.length === 1 && `${best[0].submitter} 님이 낸 곡 · `}
            평균 {fmtScore(best[0].average)}점
          </p>
        </div>
      )}
    </div>
  );
}

/** 아래쪽 조작 줄. 마우스를 움직일 때만 보인다. 넘기는 버튼은 호스트가 연 기기에만 있다 */
function Controls({ state, busy, step }: { state: RoomState; busy: boolean; step: (to: string) => void }) {
  const [awake, setAwake] = useState(true);
  const t = state.theme!;
  const playing = state.room.status === "playing";
  // 순위가 다 나오기 전에는 넘기는 버튼이 초록이 아니다
  const opened = useOpened(t, useJustRevealed(t));
  const next = playing ? nextStep(state, opened) : null;
  const moved = useJustMoved(t.at);
  // 호스트가 누르기를 모두 기다리는 때
  const waiting = state.room.status === "collecting" || (playing && t.phase !== "listen");
  useEffect(() => {
    let timer = window.setTimeout(() => setAwake(false), 4000);
    const wake = () => {
      setAwake(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setAwake(false), 4000);
    };
    const events = ["mousemove", "keydown", "touchstart", "focusin"];
    events.forEach((e) => window.addEventListener(e, wake));
    return () => {
      window.clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, wake));
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (ignoreShortcut(e)) return;
      if (e.key.toLowerCase() === "f") toggleFullscreen();
      else if (state.isHost && playing && e.key === "ArrowRight" && !next?.blocked && !moved) step("next");
      else if (state.isHost && playing && e.key === "ArrowLeft") step("back");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.isHost, playing, next?.blocked, moved, step]);
  return (
    // 노래를 듣는 동안에만 숨는다. 넘길 때가 됐거나 곡이 안 나오면 그때도 보인다
    <div className={`tv-controls${awake || (state.isHost && (waiting || next?.ready || t.screen?.song?.problem)) ? "" : " asleep"}`}>
      <button className="ghost small" onClick={toggleFullscreen}>
        전체 화면
      </button>
      {state.isHost && state.room.status === "collecting" && (
        <button className="small" disabled={busy || state.participants.length < 2} onClick={() => step("start")}>
          첫 주제 열기
        </button>
      )}
      {state.isHost && playing && next && (
        <>
          {t.at !== "0:pick:0" && (
            <button className="ghost small" disabled={busy} onClick={() => step("back")}>
              {backLabel(t)}
            </button>
          )}
          <button className={`small${next.ready ? " primary" : ""}`} disabled={busy || moved || !!next.blocked} onClick={() => step("next")}>
            {next.label}
          </button>
        </>
      )}
    </div>
  );
}
