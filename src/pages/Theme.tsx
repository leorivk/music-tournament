import { useEffect, useRef, useState } from "react";
import type { RoomState } from "../../shared/types";
import { drawPrompt, MAX_ROUNDS, PROMPT_MAX, PROMPT_PACKS, SCORES, type ThemeSong, type ThemeView } from "../../shared/theme";
import { copyText, inviteLink } from "../api";
import { LineFigure } from "../components/LineFigure";
import { SongCard } from "../components/SongCard";
import { bestSongs, fmtScore, Pickers, Prompt, RatedDots, revealGap, RoundRanking, Standings, useJustRevealed, winnersOf } from "../components/ThemeParts";
import { fillThumb } from "../thumb";
import { AddSong, Confetti, JoinCard, Playlists, Settings, type Act } from "./Room";

// 주제 음감회의 참가자 화면(주로 폰). 곡은 큰 화면(/tv/코드)에서 나오고, 여기서는 곡을 고르고 점수를 매긴다.
// 호스트에게는 아래에 넘기는 버튼이 붙는다.

interface Props {
  state: RoomState;
  act: Act;
  busy: boolean;
  flash: (m: string) => void;
  code: string;
  apply: (s: RoomState) => void;
  celebrate?: boolean;
}

export const screenLink = (code: string) => `${location.origin}/tv/${code}`;

// 끝날 때 방 화면의 틀이 바뀌어 이 화면이 새로 만들어지므로, 컴포넌트 밖에 기억해 둔다
let lastScene: { code: string; scene: string } | null = null;

export function ThemeRoom(props: Props) {
  const { state, act, busy } = props;
  const t = state.theme!;
  const revealing = useJustRevealed(t);
  const status = state.room.status;
  // 단계가 바뀌면 새 화면의 맨 위부터 보인다
  const scene = status === "playing" ? `${t.round}:${t.phase}` : status;
  useEffect(() => {
    if (lastScene?.code === props.code && lastScene.scene !== scene) window.scrollTo(0, 0);
    lastScene = { code: props.code, scene };
  }, [props.code, scene]);
  if (status === "collecting") return <Gathering {...props} />;
  if (status === "finished") return <Final {...props} />;
  return (
    <>
      <div className="theme-body" key={`${t.round}:${t.phase}`}>
        {!state.me && <JoinCard act={act} busy={busy} note="지금 들어와도 점수를 매기고 다음 주제부터 곡을 낼 수 있어요." />}
        {t.phase === "pick" ? <Pick {...props} /> : t.phase === "listen" ? <Listen {...props} /> : <RoundResult {...props} revealing={revealing} />}
      </div>
      {/* 떠오르는 움직임 밖에 둔다. 안에 있으면 아래에 붙은 버튼이 잠깐 위로 튄다 */}
      {state.isHost && <HostSteps {...props} key={`steps:${t.round}:${t.phase}`} />}
    </>
  );
}

// ---------------------------------------------------------------- 시작 전

function Gathering({ state, act, busy, flash }: Props) {
  const { room, isHost, me } = state;
  const t = state.theme!;
  const people = state.participants;
  const [open, setOpen] = useState(false);
  const invite = async () => (await copyText(inviteLink(room.code))) && flash("참가 링크를 복사했어요. 친구들에게 보내 주세요");
  const minutes = room.clipSeconds ? Math.max(5, Math.round((t.rounds * people.length * (room.clipSeconds + 20) + t.rounds * 180) / 300) * 5) : 0;
  return (
    <>
      {isHost && (
        <section className="card host-bar">
          <div className="row between wrap">
            <div>
              <div className="eyebrow">호스트</div>
              <div>{people.length < 2 ? "두 명 이상 들어오면 시작할 수 있어요." : `${people.length}명 들어왔어요. 큰 화면을 켜고 시작해요.`}</div>
            </div>
            <div className="row wrap host-actions">
              <button className={people.length < 2 ? "primary" : ""} onClick={invite}>
                참가 링크 복사
              </button>
              <button className={people.length < 2 ? "" : "primary"} disabled={busy || people.length < 2} onClick={() => act("/start")}>
                음감회 시작
              </button>
              <button className="ghost" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
                {open ? "설정 닫기" : "설정"}
              </button>
            </div>
          </div>
          {open && <Settings state={state} act={act} busy={busy} flash={flash} />}
        </section>
      )}
      <div className="collect-cols">
        <div className="theme-col">
          {!me && <JoinCard act={act} busy={busy} note="주제마다 한 곡씩 내고, 다 같이 들으며 점수를 매겨요." />}
          {isHost && (
            <section className="card">
              <h2>큰 화면</h2>
              <p className="muted small top-gap">TV나 노트북에서 이 주소를 열면 곡이 거기서 나와요. 로그인은 필요 없어요.</p>
              <p className="screen-url">
                {location.host}
                <wbr />
                <span className="nowrap">/tv/{room.code}</span>
              </p>
              <div className="row wrap">
                <a className="button" href={`/tv/${room.code}`} target="_blank" rel="noreferrer">
                  이 기기에서 열기
                </a>
                <button className="ghost" onClick={async () => (await copyText(screenLink(room.code))) && flash("큰 화면 주소를 복사했어요")}>
                  주소 복사
                </button>
              </div>
            </section>
          )}
          {isHost ? (
            <section className="card">
              <details>
                <summary>
                  주제 {t.rounds}개{minutes > 0 && people.length > 1 && <span className="muted"> · 약 {minutes}분</span>}
                </summary>
                <PromptEditor t={t} act={act} busy={busy} flash={flash} />
              </details>
              <p className="hint">주제는 라운드가 시작될 때 하나씩 공개돼요. 여기를 열면 미리 보고 고칠 수 있어요.</p>
            </section>
          ) : (
            me && (
              <section className="card stack">
                <h2>곧 시작해요</h2>
                <p className="muted small">호스트가 시작하면 첫 주제가 나와요. 주제에 어울리는 곡 하나를 골라 유튜브나 스포티파이 링크로 내면 돼요.</p>
              </section>
            )
          )}
        </div>
        <section className="card">
          <h2>들어온 사람 {people.length}명</h2>
          <ul className="people">
            {people.map((p) => (
              <li key={p.nickname}>
                {p.nickname}
                {p.realName && <span className="real">{p.realName}</span>}
                {p.role && <span className="host-tag">호스트</span>}
              </li>
            ))}
          </ul>
          {!isHost && (
            <button className="invite-button" onClick={invite}>
              참가 링크 복사
            </button>
          )}
        </section>
      </div>
    </>
  );
}

/** 주제를 고치고, 바꾸고, 늘리고, 뺀다. 고친 것은 저장을 눌러야 반영된다. locked개까지는 이미 지나서 못 고친다 */
function PromptEditor({ t, act, busy, flash, locked = 0 }: { t: ThemeView; act: Act; busy: boolean; flash: (m: string) => void; locked?: number }) {
  const saved = t.prompts ?? [];
  const [rows, setRows] = useState(saved);
  const [pack, setPack] = useState<string | undefined>(undefined);
  const savedKey = saved.join("\n");
  // 다른 호스트가 고쳤으면 따라간다
  useEffect(() => setRows(savedKey ? savedKey.split("\n") : []), [savedKey]);
  const set = (i: number, v: string) => setRows((r) => r.map((x, j) => (j === i ? v : x)));
  const redraw = (i: number) => {
    const p = drawPrompt(rows, pack);
    if (p) set(i, p);
    else flash("이 묶음의 주제를 다 썼어요. 직접 적어 주세요");
  };
  const filled = rows.map((r) => r.trim()).filter(Boolean);
  const dirty = filled.join("\n") !== savedKey;
  return (
    <div className="prompt-editor">
      <div className="packs" role="group" aria-label="새로 뽑을 주제 묶음">
        {[undefined, ...PROMPT_PACKS.map((p) => p.name)].map((name) => (
          <button key={name ?? "all"} type="button" className="small" aria-pressed={pack === name} onClick={() => setPack(name)}>
            {name ?? "골고루"}
          </button>
        ))}
      </div>
      <ol>
        {rows.map((r, i) =>
          i < locked ? (
            <li key={i} className="locked">
              {r}
            </li>
          ) : (
            <li key={i}>
              <input value={r} maxLength={PROMPT_MAX} onChange={(e) => set(i, e.target.value)} placeholder="주제를 적어 주세요" aria-label={`${i + 1}라운드 주제`} />
              <button type="button" className="ghost small" onClick={() => redraw(i)} aria-label={`${i + 1}라운드 주제 다시 뽑기`}>
                다시 뽑기
              </button>
              {rows.length > Math.max(1, locked) && (
                <button type="button" className="ghost small" onClick={() => setRows((x) => x.filter((_, j) => j !== i))} aria-label={`${i + 1}라운드 빼기`}>
                  빼기
                </button>
              )}
            </li>
          ),
        )}
      </ol>
      <div className="row wrap">
        {rows.length < MAX_ROUNDS && (
          <button type="button" onClick={() => setRows((x) => [...x, drawPrompt(x, pack) ?? ""])}>
            라운드 추가
          </button>
        )}
        <button
          type="button"
          className="primary"
          disabled={busy || !dirty || !filled.length}
          onClick={async () => (await act("", { prompts: filled }, "PATCH")) && flash("주제를 저장했어요")}
        >
          {dirty ? "저장" : "저장됨"}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 곡 고르기

function RoundLabel({ t, extra }: { t: ThemeView; extra?: string }) {
  return (
    <p className="round-line">
      라운드 {t.round + 1} / {t.rounds}
      {extra && <span className="muted"> · {extra}</span>}
    </p>
  );
}

function Pick({ state, act, flash, code, apply }: Props) {
  const t = state.theme!;
  const mine = state.me?.entries[0];
  return (
    <>
      <section className="prompt-block">
        <RoundLabel t={t} />
        <Prompt text={t.prompt ?? ""} />
      </section>
      {state.me && (
        <section className="card stack">
          {mine ? (
            <>
              <SongCard song={mine}>
                <button className="ghost" onClick={() => act(`/entries/${mine.id}`, undefined, "DELETE")}>
                  바꾸기
                </button>
              </SongCard>
              <LineFigure name="turntable" className="wait-figure" fallback={null}>
                <div className="wait-note">
                  <h3>냈어요</h3>
                  <p className="muted small">다 모이면 큰 화면에서 한 곡씩 같이 들어요.</p>
                </div>
              </LineFigure>
            </>
          ) : (
            <>
              <h2>이 주제에 낼 한 곡</h2>
              <AddSong code={code} onAdded={apply} flash={flash} />
            </>
          )}
        </section>
      )}
      <section className="card">
        <h2>
          {t.submitted} / {state.participants.length}명이 냈어요
        </h2>
        <Pickers people={state.participants} />
      </section>
    </>
  );
}

// ---------------------------------------------------------------- 듣고 점수 매기기

function Listen({ state, act, flash }: Props) {
  const t = state.theme!;
  const song = t.songs[t.pos];
  const earlier = t.songs.slice(0, t.pos);
  // 누르자마자 색이 바뀌게 먼저 그려 두고, 저장이 안 되면 되돌린다
  const [pending, setPending] = useState<Record<string, number>>({});
  if (!song) return null;
  const scoreOf = (s: ThemeSong) => pending[s.id] ?? s.myScore;
  const rate = async (s: ThemeSong, score: number) => {
    setPending((p) => ({ ...p, [s.id]: score }));
    await act("/rate", { entryId: s.id, score });
    setPending(({ [s.id]: _, ...rest }) => rest);
  };
  return (
    <>
      <section className="listen" key={song.id}>
        <RoundLabel t={t} extra={`${t.total}곡 중 ${t.pos + 1}번째`} />
        <p className="listen-prompt">{t.prompt}</p>
        {song.thumbnail && <img className="listen-art" src={fillThumb(song.thumbnail)} alt="" />}
        <h2 className="listen-title">{song.title}</h2>
        {song.artist && <p className="muted">{song.artist}</p>}
        {state.me &&
          (song.mine ? (
            <p className="mine-note">내가 낸 곡이에요. 점수는 다른 사람들이 매겨요.</p>
          ) : (
            <Rater value={scoreOf(song)} onRate={(n) => rate(song, n)} label={`${song.title} 점수`} />
          ))}
        <RatedDots rated={song.rated} raters={song.raters} />
      </section>
      {earlier.length > 0 && state.me && (
        <section className="card">
          <h3>앞에 들은 곡</h3>
          <p className="muted small">라운드 결과가 나오기 전까지 고칠 수 있어요.</p>
          <ul className="earlier">
            {[...earlier].reverse().map((s) => (
              <li key={s.id}>
                <span className="earlier-title">{s.title}</span>
                {s.mine ? <span className="muted small">내 곡</span> : <Rater small value={scoreOf(s)} onRate={(n) => rate(s, n)} label={`${s.title} 점수`} />}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Rater({ value, onRate, label, small }: { value: number | null; onRate: (n: number) => void; label: string; small?: boolean }) {
  return (
    <div className={`rater${small ? " small" : ""}`}>
      <div className="rater-row" role="group" aria-label={label}>
        {SCORES.map((n) => (
          <button key={n} className={value !== null && n <= value ? "on" : ""} aria-pressed={value === n} aria-label={`${n}점`} onClick={() => onRate(n)}>
            {n}
          </button>
        ))}
      </div>
      {!small && (
        <div className="rater-ends" aria-hidden>
          <span>글쎄요</span>
          <span>최고예요</span>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 라운드 결과

function RoundResult({ state, revealing }: Props & { revealing: boolean }) {
  const t = state.theme!;
  const result = t.results[t.results.length - 1];
  // 폰이 먼저 결과를 말해 버리지 않게, 큰 화면에서 다 열릴 때까지 기다린다
  const [ready, setReady] = useState(!revealing);
  const count = result?.songs.length ?? 0;
  useEffect(() => {
    if (ready) return;
    const quick = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => setReady(true), quick ? 1500 : 2600 + count * revealGap(count));
    return () => window.clearTimeout(timer);
  }, [ready, count]);
  if (!result) return null;
  return (
    <>
      <section className="prompt-block">
        <RoundLabel t={t} extra="결과" />
        <p className="listen-prompt">{result.prompt}</p>
      </section>
      {ready ? (
        <>
          <section className="card scene-in">
            <RoundRanking result={result} />
          </section>
          <section className="card scene-in">
            <h3>지금까지</h3>
            <Standings rows={t.standings} />
          </section>
        </>
      ) : (
        <section className="card look-up">
          <h2>큰 화면을 봐 주세요</h2>
          <p className="muted small">누가 낸 곡인지와 점수가 하나씩 나와요.</p>
        </section>
      )}
    </>
  );
}

// ---------------------------------------------------------------- 끝

function Final({ state, act, busy, flash, celebrate }: Props) {
  const t = state.theme!;
  const winners = winnersOf(t);
  const best = bestSongs(t);
  const [open, setOpen] = useState(false);
  return (
    <>
      <section className="card theme-final">
        {celebrate && winners.length > 0 && <Confetti />}
        <p className="round-line">{winners.length > 1 ? "오늘의 공동 우승" : "오늘의 우승"}</p>
        <p className="final-name">{winners.length ? winners.map((w) => w.nickname).join(", ") : "매긴 점수가 없어요"}</p>
        {best.length === 1 && (
          <p className="muted">
            최고점 곡은 {best[0].submitter} 님의 <strong>{best[0].title}</strong>, {fmtScore(best[0].average)}점
          </p>
        )}
        {best.length > 1 && (
          <p className="muted">
            최고점 곡은 <strong>{best.map((s) => s.title).join(", ")}</strong>, 똑같이 {fmtScore(best[0].average)}점
          </p>
        )}
        <Standings rows={t.standings} />
        <p className="hint">이긴 라운드가 많은 순서예요. 같으면 라운드마다 받은 평균 점수를 더해서 가려요.</p>
      </section>
      <Playlists state={state} act={act} busy={busy} />
      <div className="round-cards">
        {t.results.map((r) => (
          <section key={r.round} className="card">
            <p className="round-line small">라운드 {r.round + 1}</p>
            <h3>{r.prompt}</h3>
            <RoundRanking result={r} />
          </section>
        ))}
      </div>
      {state.isHost && (
        <section className="card host-bar">
          <div className="row between wrap">
            <button className="ghost" disabled={busy} onClick={() => act("/step", { step: "back", at: t.at })}>
              끝내기 전으로 돌아가기
            </button>
            <button className="ghost" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
              {open ? "설정 닫기" : "설정"}
            </button>
          </div>
          {open && <Settings state={state} act={act} busy={busy} flash={flash} />}
        </section>
      )}
    </>
  );
}

// ---------------------------------------------------------------- 호스트가 넘기는 버튼

/** 지금 단계에서 앞으로 넘기는 버튼의 이름과, 넘겨도 좋은 때인지 */
export function nextStep(state: RoomState): { label: string; ready: boolean; blocked?: string } {
  const t = state.theme!;
  if (t.phase === "pick") return { label: "듣기 시작", ready: t.submitted >= state.participants.length, blocked: t.submitted < 2 ? "두 곡 모이면 시작" : undefined };
  if (t.phase === "listen") {
    const s = t.songs[t.pos];
    return { label: t.pos + 1 < t.total ? "다음 곡" : "점수 공개", ready: !!s && s.rated >= s.raters };
  }
  return { label: t.round + 1 < t.rounds ? "다음 라운드" : "최종 결과", ready: false };
}

function HostSteps({ state, act, busy, flash }: Props) {
  const t = state.theme!;
  const next = nextStep(state);
  const [more, setMore] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const step = (s: string) => act("/step", { step: s, at: t.at });
  useEffect(() => {
    if (more) box.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [more]);
  const canFinish = (t.phase === "result" && t.round + 1 < t.rounds) || (t.phase === "pick" && t.round > 0);
  const locked = t.round + (t.phase !== "pick" || t.submitted > 0 ? 1 : 0);
  return (
    <>
      {more && (
        <section className="card stack" ref={box}>
          <h2>진행 설정</h2>
          <PromptEditor t={t} act={act} busy={busy} flash={flash} locked={locked} />
          {canFinish && (
            <div>
              <button disabled={busy} onClick={() => step("finish")}>
                여기까지 하고 마치기
              </button>
              <p className="hint">결과가 나온 라운드까지만 세어 최종 결과를 보여 줘요.</p>
            </div>
          )}
          <p className="hint">
            큰 화면 주소: {screenLink(state.room.code).replace(/^https?:\/\//, "")}
          </p>
          <Settings state={state} act={act} busy={busy} flash={flash} />
        </section>
      )}
      <div className="pick-bar step-bar" role="group" aria-label="호스트 진행">
        <button className="ghost" disabled={busy || (t.phase === "pick" && t.round === 0)} onClick={() => step("back")}>
          이전
        </button>
        <button className={`primary grow${next.ready ? " nudge" : ""}`} disabled={busy || !!next.blocked} onClick={() => step("next")}>
          {next.blocked ?? next.label}
        </button>
        <button className="ghost" onClick={() => setMore((v) => !v)} aria-expanded={more}>
          {more ? "닫기" : "설정"}
        </button>
      </div>
    </>
  );
}

