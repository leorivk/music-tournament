import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { RoomState } from "../../shared/types";
import { MAX_ROUNDS, PROMPT_MAX, SCORES, tidy, type ThemeSong, type ThemeView } from "../../shared/theme";
import { api, copyText, fmtTime, inviteLink } from "../api";
import { LineFigure } from "../components/LineFigure";
import { SongCard } from "../components/SongCard";
import { bestSongs, fmtScore, Pickers, Prompt, RatedDots, revealGap, RoundRanking, Standings, useJustRevealed, winnersOf } from "../components/ThemeParts";
import { fillThumb } from "../thumb";
import { useWide } from "../useWide";
import { AddSong, Confetti, JoinCard, Playlists, Settings, type Act } from "./Room";

// 주제 선곡의 참가자 화면(주로 폰). 곡은 큰 화면(/tv/코드)에서 나오고, 여기서는 곡을 고르고 점수를 매긴다.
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

/** 이기는 법. 큰 화면의 최종 순위 아래에 나온다. 시작 전에는 폰에서 짧게 알려 준다 */
export const RULE = "라운드마다 1위 곡을 낸 사람이 1승, 승이 가장 많은 사람이 우승이에요. 승이 같으면 점수 합으로 정해요.";

export const screenLink = (code: string) => `${location.origin}/tv/${code}`;

// 끝날 때 방 화면의 틀이 바뀌어 이 화면이 새로 만들어지므로, 컴포넌트 밖에 기억해 둔다
let lastScene: { code: string; scene: string } | null = null;

export function ThemeRoom(props: Props) {
  const { state, act, busy } = props;
  const t = state.theme!;
  const opened = useOpened(t, useJustRevealed(t));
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
        {!state.me && lateNote(t) && <JoinCard act={act} busy={busy} note={lateNote(t)} />}
        {t.phase === "pick" ? <Pick {...props} /> : t.phase === "listen" ? <Listen {...props} /> : <RoundResult {...props} opened={opened} />}
      </div>
      {/* 떠오르는 움직임 밖에 둔다. 안에 있으면 아래에 붙은 버튼이 잠깐 위로 튄다 */}
      {state.isHost && <HostSteps {...props} opened={opened} key={`steps:${t.round}:${t.phase}`} />}
    </>
  );
}

/** 늦게 온 사람이 지금 들어오면 무엇부터 할 수 있는지. 더 할 게 없으면 빈 글 */
function lateNote(t: ThemeView): string {
  if (t.phase === "pick") return "들어오면 이번 주제부터 바로 곡을 낼 수 있어요.";
  const more = t.round + 1 < t.rounds;
  if (t.phase === "listen") return more ? "들어오면 바로 점수를 매길 수 있어요. 곡은 다음 주제부터 내요." : "마지막 라운드예요. 들어오면 점수를 매길 수 있어요.";
  return more ? "들어오면 다음 주제부터 곡을 낼 수 있어요." : "";
}

/** 폰이 먼저 결과를 말해 버리지 않게, 큰 화면에서 순위가 다 열릴 때까지는 false */
function useOpened(t: ThemeView, revealing: boolean): boolean {
  const key = `${t.round}:${t.phase}`;
  const [done, setDone] = useState("");
  const count = t.phase === "result" ? (t.results[t.results.length - 1]?.songs.length ?? 0) : 0;
  useEffect(() => {
    if (!revealing) return setDone("");
    const quick = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => setDone(key), quick ? 1500 : 2600 + count * revealGap(count));
    return () => window.clearTimeout(timer);
  }, [revealing, key, count]);
  return !revealing || done === key;
}

// ---------------------------------------------------------------- 시작 전

function Gathering({ state, act, busy, flash, code, apply }: Props) {
  const { room, isHost, me } = state;
  const t = state.theme!;
  const people = state.participants;
  const enough = people.length >= 2;
  const tvOn = !!t.screen?.on;
  const { flush, afterSave } = useAfterSave();
  const invite = async () => (await copyText(inviteLink(room.code))) && flash("참가 링크를 복사했어요. 친구들에게 보내 주세요");
  const minutes = room.clipSeconds ? Math.max(5, Math.round((t.rounds * people.length * (room.clipSeconds + 20) + t.rounds * 180) / 300) * 5) : 0;
  return (
    <div className="collect-cols">
      <div className="theme-col">
        {!me && <JoinCard act={act} busy={busy} note={isHost ? "호스트도 참가하면 같이 곡을 내고 점수를 매길 수 있어요." : "참가하면 곡을 내고 점수를 매길 수 있어요."} />}
        {isHost ? (
          <>
            <section className="card">
              <h2>이 순서대로 준비해요</h2>
              <ol className="todo">
                <li className={tvOn ? "done" : ""}>
                  <h3>{tvOn ? "큰 화면이 켜졌어요" : "큰 화면 켜기"}</h3>
                  {!tvOn && (
                    <>
                      <p className="muted small">노래는 큰 화면에서만 나와요. TV나 노트북에서 이 주소를 열고 ‘이 화면에서 틀기’를 눌러 주세요.</p>
                      <p className="screen-url">
                        {location.host}
                        <wbr />
                        <span className="nowrap">/tv/{room.code}</span>
                      </p>
                      <div className="row wrap">
                        <OpenScreen code={room.code} flash={flash} />
                      </div>
                    </>
                  )}
                </li>
                <li>
                  <h3>친구 부르기</h3>
                  <p className="muted small">큰 화면의 QR 코드를 찍게 하거나, 링크를 보내 주세요.</p>
                  <button className={tvOn && !enough ? "primary" : ""} onClick={invite}>
                    참가 링크 복사
                  </button>
                </li>
                <li>
                  <h3>주제 정하기</h3>
                  <p className="muted small">주제마다 한 라운드씩 하고, 1위 곡을 낸 사람이 1승을 가져가요. 비워 둔 칸은 차례가 되면 자동으로 정해져요.</p>
                  <PromptEditor t={t} code={code} apply={apply} flash={flash} flush={flush} note={minutes > 0 && enough ? `약 ${duration(minutes)} 걸려요` : undefined} />
                </li>
                <li>
                  <h3>다 모이면 시작</h3>
                  <p className="muted small">{!enough ? "두 명이 모이면 시작할 수 있어요." : tvOn ? `지금 ${people.length}명이에요. 누르면 첫 주제가 바로 나와요.` : "큰 화면을 먼저 켜 주세요. 지금 시작하면 노래가 안 나와요."}</p>
                  <button className={enough && tvOn ? "primary" : ""} disabled={busy || !enough} onClick={() => afterSave(() => act("/start"))}>
                    시작하기
                  </button>
                </li>
              </ol>
            </section>
            <section className="card">
              <h2>바꾸고 싶을 때만</h2>
              <details className="fold">
                <summary>
                  듣는 시간, 호스트 추가 <span className="muted"> · 지금은 한 곡에 {room.clipSeconds ? `${room.clipSeconds}초` : "끝까지"}</span>
                </summary>
                <Settings state={state} act={act} busy={busy} flash={flash} />
              </details>
            </section>
          </>
        ) : (
          <section className="card">
            {me && (
              <>
                <h2>들어왔어요. 곧 시작해요</h2>
                <p className="muted small">지금은 기다리면 돼요. 호스트가 시작하면 이 화면에 첫 주제가 나와요.</p>
              </>
            )}
            {me ? <h3 className="how-title">시작하면 이렇게 해요</h3> : <h2>이렇게 해요</h2>}
            <ol className="todo plain">
              <li>주제에 어울리는 곡을 하나 골라 유튜브나 스포티파이 링크로 내요</li>
              <li>큰 화면에서 나오는 곡을 다 같이 들으면서, 폰으로 1점부터 5점까지 매겨요</li>
              <li>라운드마다 1위 곡을 낸 사람이 1승을 가져가고, 승이 가장 많으면 우승해요</li>
            </ol>
          </section>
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
        {!isHost && me && (
          <button className="invite-button" onClick={invite}>
            참가 링크 복사
          </button>
        )}
      </section>
    </div>
  );
}

const duration = (m: number) => [m >= 60 && `${Math.floor(m / 60)}시간`, m % 60 && `${m % 60}분`].filter(Boolean).join(" ");

/** 주제 칸이 아직 저장하지 못한 것을 마저 저장한다. 시작하거나 넘기기 전에 부른다 */
type Flush = RefObject<(() => Promise<boolean>) | null>;

/** 적던 주제를 저장한 뒤에 넘긴다. 저장을 기다리는 사이 한 번 더 눌러도 한 번만 넘어간다 */
function useAfterSave() {
  const flush: Flush = useRef<(() => Promise<boolean>) | null>(null);
  const going = useRef(false);
  const afterSave = async (go: () => Promise<unknown>) => {
    if (going.current) return;
    going.current = true;
    try {
      if (!flush.current || (await flush.current())) await go();
    } finally {
      going.current = false;
    }
  };
  return { flush, afterSave };
}

const same = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);

/** 긴 주제도 다 보이게 칸을 글만큼 키운다 */
function fitText(el: HTMLTextAreaElement) {
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

/**
 * 주제를 칸마다 하나씩 적는다. 칸 수가 곧 라운드 수이고, 칸마다 빼기, 아래에 추가 버튼이 있다.
 * 손을 멈추거나 칸을 벗어나거나 칸을 더하고 빼면 바로 저장된다.
 * 진행 중에는 앞의 locked개를 못 고치고, 지금 라운드의 칸은 못 뺀다.
 */
function PromptEditor({ t, code, apply, flash, flush, locked = 0, playing = false, note }: { t: ThemeView; code: string; apply: (s: RoomState) => void; flash: (m: string) => void; flush: Flush; locked?: number; playing?: boolean; note?: string }) {
  const saved = t.prompts ?? [];
  const [rows, setRows] = useState(saved);
  // 글을 적어 둔 칸을 빼면 되돌릴 수 있게 기억한다. 맨 뒤가 마지막에 뺀 것
  const [removed, setRemoved] = useState<{ at: number; text: string }[]>([]);
  const [justSaved, setJustSaved] = useState(false);
  const known = useRef(saved);
  const sent = useRef("");
  const boxes = useRef<(HTMLTextAreaElement | null)[]>([]);
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));
  const savedKey = JSON.stringify(saved);

  // 다른 호스트가 고쳤거나 빈칸이 채워졌으면 따라가되, 여기서 고치는 중인 칸은 그대로 둔다
  useEffect(() => {
    const before = known.current;
    const now = JSON.parse(savedKey) as string[];
    known.current = now;
    // 내가 방금 저장한 것이면 그 사이에 더 고친 칸이 있을 수 있으니 건드리지 않는다
    if (savedKey === sent.current) return;
    setRows((r) => Array.from({ length: r.length === before.length ? now.length : r.length }, (_, i) => (r[i] === undefined || tidy(r[i]) === (before[i] ?? "") ? (now[i] ?? r[i] ?? "") : r[i])));
  }, [savedKey]);

  const wanted = (r = rows) => r.map((p, i) => (i < locked ? (saved[i] ?? "") : tidy(p)));
  const latest = useRef(wanted());
  useEffect(() => {
    latest.current = wanted();
  });
  const save = () =>
    (queue.current = queue.current.then(async () => {
      const list = latest.current;
      if (same(list, known.current)) return true;
      sent.current = JSON.stringify(list);
      try {
        apply(await api<RoomState>(`/rooms/${code}`, { body: { prompts: list }, method: "PATCH", room: code }));
        setJustSaved(true);
        return true;
      } catch (err) {
        flash(`주제를 저장하지 못했어요. ${(err as Error).message}`);
        return false;
      }
    }));
  useEffect(() => {
    flush.current = save;
    return () => {
      flush.current = null;
    };
  });

  const set = (i: number, v: string) => {
    setJustSaved(false);
    setRows((r) => r.map((p, j) => (j === i ? v : p)));
  };
  /** 칸을 더하거나 뺀 목록을 바로 화면에 올리고 저장한다 */
  const change = (next: string[]) => {
    setJustSaved(false);
    // 휴대폰은 누른 그 순간에 칸으로 옮겨야 자판이 올라온다
    flushSync(() => setRows(next));
    latest.current = wanted(next);
    void save();
  };
  const add = () => {
    change([...rows, ""]);
    boxes.current[rows.length]?.focus();
  };
  const remove = (i: number) => {
    const text = tidy(rows[i]);
    if (text) setRemoved((r) => [...r, { at: i, text }]);
    change(rows.filter((_, j) => j !== i));
  };
  const last = removed.at(-1);
  const undo = () => {
    if (!last) return;
    setRemoved((r) => r.slice(0, -1));
    const at = Math.max(first, Math.min(last.at, rows.length));
    change([...rows.slice(0, at), last.text, ...rows.slice(at)]);
  };
  const leave = (i: number) => {
    // 모두가 보고 있는 주제는 비울 수 없어 원래대로 돌린다
    if (playing && i === t.round && !tidy(rows[i] ?? "")) return set(i, saved[i] ?? "");
    void save();
  };
  // 칸을 벗어나지 않고 화면을 떠나도 남도록, 손을 멈추면 저장한다
  useEffect(() => {
    if (same(wanted(), known.current) || (playing && !tidy(rows[t.round] ?? ""))) return;
    const timer = setTimeout(() => void save(), 800);
    return () => clearTimeout(timer);
  }, [rows]);
  // 글꼴이 늦게 오면 줄 수가 달라지므로 한 번 더 맞춘다
  useEffect(() => {
    void document.fonts?.ready.then(() => boxes.current.forEach((el) => el && fitText(el)));
  }, []);
  /** 여기부터 뺄 수 있다 */
  const first = Math.max(locked, playing ? t.round + 1 : 0);
  const full = rows.length >= MAX_ROUNDS;
  return (
    <div className="prompt-editor">
      <ol>
        {rows.map((row, i) =>
          i < locked ? (
            <li key={i} className="locked">
              <p>{saved[i]}</p>
            </li>
          ) : (
            <li key={i}>
              <textarea
                ref={(el) => {
                  boxes.current[i] = el;
                  if (el) fitText(el);
                }}
                rows={1}
                value={row}
                maxLength={PROMPT_MAX}
                enterKeyHint={i + 1 < rows.length ? "next" : "done"}
                placeholder={i === 0 ? "예: 비 오는 날 듣고 싶은 곡" : "비워 두면 자동으로 나와요"}
                aria-label={`${i + 1}번째 주제`}
                onChange={(e) => set(i, e.target.value.replace(/\n/g, " "))}
                onBlur={() => leave(i)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  if (i + 1 < rows.length) boxes.current[i + 1]?.focus();
                  else e.currentTarget.blur();
                }}
              />
              {i >= first && rows.length > 1 && (
                <button type="button" className="ghost remove" onClick={() => remove(i)} aria-label={`${i + 1}번째 주제 빼기`}>
                  빼기
                </button>
              )}
            </li>
          ),
        )}
      </ol>
      {last && !full && (
        <p className="undo small">
          <span className="ellipsis">‘{last.text}’</span>
          <span className="nowrap">뺐어요.</span>
          <button type="button" className="link" onClick={undo}>
            되돌리기
          </button>
        </p>
      )}
      <div className="row wrap">
        {full ? <span className="muted">주제는 {MAX_ROUNDS}개까지 넣을 수 있어요</span> : (
          <button type="button" onClick={add}>
            주제 추가
          </button>
        )}
        {note && <span className="muted small">{note}</span>}
      </div>
      <p className="muted small" role="status">
        {justSaved && same(wanted(), saved) ? "저장했어요" : "적으면 바로 저장돼요"}
      </p>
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

function Pick({ state, flash, code, apply }: Props) {
  const t = state.theme!;
  const [changing, setChanging] = useState(false);
  const mine = state.me?.entries[0];
  const left = state.participants.length - t.submitted;
  return (
    <>
      <section className="prompt-block">
        <RoundLabel t={t} extra="주제" />
        <Prompt text={t.prompt ?? ""} />
      </section>
      {state.me && (
        <section className="card stack">
          {mine ? (
            <>
              <LineFigure name="turntable" className="wait-figure" fallback={null}>
                <div className="wait-note">
                  <h2>곡을 냈어요</h2>
                  <p className="muted small">{state.isHost ? "모두 내면 아래에서 듣기를 시작해 주세요." : "이제 기다리면 돼요. 노래는 큰 화면에서 듣고, 점수는 여기서 눌러요."}</p>
                </div>
              </LineFigure>
              <SongCard song={mine}>
                <button className="ghost" aria-expanded={changing} onClick={() => setChanging((v) => !v)}>
                  {changing ? "안 바꿀래요" : "곡 바꾸기"}
                </button>
              </SongCard>
              {changing && (
                <>
                  <p className="small">바꿀 곡의 링크를 붙여 넣어 주세요. 새 곡을 내기 전까지는 원래 곡이 그대로 있어요.</p>
                  <AddSong
                    theme
                    code={code}
                    flash={flash}
                    replace={mine.id}
                    onAdded={(s) => {
                      setChanging(false);
                      apply(s);
                    }}
                  />
                </>
              )}
            </>
          ) : (
            <>
              <h2>{left === 1 ? "나만 남았어요. 어울리는 곡을 하나 내 주세요" : "이 주제에 어울리는 곡을 하나 내 주세요"}</h2>
              <p className="muted small">
                <a className="text-link" href="https://www.youtube.com/" target="_blank" rel="noreferrer">
                  유튜브
                </a>
                나{" "}
                <a className="text-link" href="https://open.spotify.com/search" target="_blank" rel="noreferrer">
                  스포티파이
                </a>
                에서 곡을 찾아 공유를 누르고, 링크를 복사해 여기에 붙여 넣어요.
              </p>
              <AddSong theme code={code} onAdded={apply} flash={flash} />
            </>
          )}
        </section>
      )}
      <section className="card">
        <h3>{left <= 0 ? "모두 냈어요" : left === 1 && state.me && !mine ? "다른 사람은 모두 냈어요" : `${left}명이 아직 고르고 있어요`}</h3>
        <Pickers people={state.participants} me={state.me?.nickname} />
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
  const blank = (s: ThemeSong) => !s.mine && s.myScore === null;
  const missed = earlier.filter((s) => blank(s) && scoreOf(s) === null).length;
  // 안 매긴 곡이 먼저, 그다음은 최근에 들은 순서
  const list = [...earlier].reverse().sort((a, b) => Number(blank(b)) - Number(blank(a)));
  const onlyMe = song.raters > 1 && song.rated === song.raters - 1;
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
            <p className="mine-note">
              <strong>내가 낸 곡이에요.</strong> 이번엔 듣기만 하면 돼요. 누가 냈는지는 라운드가 끝나면 나와요.
            </p>
          ) : (
            <div className="rate-box">
              <p className="rate-ask" role="status">
                {scoreOf(song) === null ? (
                  onlyMe ? <strong>나만 남았어요. 점수를 눌러 주세요</strong> : "들으면서 점수를 눌러 주세요"
                ) : (
                  <>
                    <strong>{scoreOf(song)}점을 줬어요.</strong> <span className="muted">다른 점수를 누르면 바뀌어요</span>
                  </>
                )}
              </p>
              <Rater value={scoreOf(song)} onRate={(n) => rate(song, n)} label={`${song.title} 점수`} />
            </div>
          ))}
        <RatedDots rated={song.rated} raters={song.raters} />
        {state.me && !state.me.entries.length && scoreOf(song) === null && <p className="muted small top-gap">이번 주제에는 내 곡이 없어요. 점수만 매기면 돼요.</p>}
      </section>
      {earlier.some((s) => !s.mine) && state.me && (
        <section className="card">
          <h3>{missed ? `앞에서 점수를 안 준 곡이 ${missed}곡 있어요` : "앞에 들은 곡"}</h3>
          <p className="muted small">{missed ? "점수가 공개되기 전까지 매길 수 있어요. 못 들은 곡은 비워 둬도 돼요." : "점수가 공개되기 전까지 고칠 수 있어요."}</p>
          <ul className="earlier">
            {list.map((s) => (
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
          <button key={n} className={value === n ? "on" : ""} aria-pressed={value === n} aria-label={`${n}점`} onClick={() => onRate(n)}>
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

function RoundResult({ state, opened }: Props & { opened: boolean }) {
  const t = state.theme!;
  const result = t.results[t.results.length - 1];
  if (!result) return null;
  const more = t.round + 1 < t.rounds;
  return (
    <>
      <section className="prompt-block">
        <RoundLabel t={t} extra="결과" />
        <p className="listen-prompt">{result.prompt}</p>
      </section>
      {opened ? (
        <>
          {!state.isHost && <p className="next-note">{more ? "호스트가 넘기면 여기에 다음 주제가 나와요." : "마지막 라운드였어요. 우승은 큰 화면에서 나와요."}</p>}
          <section className="card scene-in">
            <RoundRanking result={result} />
          </section>
          {/* 마지막 라운드에서는 순위를 보여 주지 않는다. 우승은 큰 화면에서 먼저 나온다 */}
          {more && (
            <section className="card scene-in">
              <h3>지금까지 순위</h3>
              <Standings rows={t.standings} />
            </section>
          )}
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

/** 우승은 큰 화면에서 먼저 나온다. 끝나는 순간을 보고 있던 폰은 잠깐 기다린다 */
const FINAL_WAIT_MS = 6000;

function Final({ state, act, busy, flash, code, celebrate }: Props) {
  const t = state.theme!;
  const [waiting, setWaiting] = useState(() => lastScene?.code === code && lastScene.scene.includes(":") && !!t.screen?.on);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setWaiting(false), FINAL_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [waiting]);
  const winners = winnersOf(t);
  const best = bestSongs(t);
  const [open, setOpen] = useState(false);
  if (waiting)
    return (
      <section className="card look-up">
        <h2>큰 화면을 봐 주세요</h2>
        <p className="muted small">오늘의 우승이 나와요.</p>
      </section>
    );
  return (
    <>
      <section className="card theme-final">
        {celebrate && winners.length > 0 && <Confetti />}
        <p className="round-line">{winners.length > 1 ? "오늘의 공동 우승" : "오늘의 우승"}</p>
        <p className="final-name">{winners.length ? winners.map((w) => w.nickname).join(", ") : "매긴 점수가 없어요"}</p>
        {best.length === 1 && (
          <p className="muted">
            최고점 곡은 {best[0].submitter} 님의 <strong>{best[0].title}</strong>, 평균 {fmtScore(best[0].average)}점
          </p>
        )}
        {best.length > 1 && (
          <p className="muted">
            최고점 곡은 <strong>{best.map((s) => s.title).join(", ")}</strong>, 똑같이 평균 {fmtScore(best[0].average)}점
          </p>
        )}
        <Standings rows={t.standings} />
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

interface Next {
  label: string;
  /** 눌러도 좋은 때라서 초록으로 보인다 */
  ready: boolean;
  blocked?: boolean;
  note: string;
  /** 1초마다 바뀌는 글이라 화면 읽기 프로그램이 매번 읽지 않게 한다 */
  counting?: boolean;
  /** 큰 화면이 꺼져 있어서, 넘기기보다 켜는 것이 먼저다 */
  screenOff?: boolean;
}

/** 지금 단계에서 앞으로 넘기는 버튼의 이름, 넘겨도 좋은 때인지, 왜 그런지 한 줄 */
export function nextStep(state: RoomState, opened = true, left = state.theme!.screen?.song?.left ?? null): Next {
  const t = state.theme!;
  const next = stepOf(state, opened, left);
  // 전에 저장해 둔 화면에는 screen이 없을 수 있다
  if (!t.screen || t.screen.on) return next;
  return { ...next, ready: false, screenOff: true, note: "큰 화면이 꺼져 있어요. 노래는 큰 화면에서만 나와요" };
}

function stepOf(state: RoomState, opened: boolean, left: number | null): Next {
  const t = state.theme!;
  if (t.phase === "pick") {
    const waiting = state.participants.length - t.submitted;
    const meLeft = !!state.me && !state.me.entries.length;
    if (t.submitted < 2) return { label: "듣기 시작", ready: false, blocked: true, note: "두 곡이 모이면 듣기를 시작할 수 있어요" };
    if (waiting <= 0) return { label: "듣기 시작", ready: true, note: "모두 냈어요. 이제 듣기를 시작해 주세요" };
    return { label: `안 낸 ${waiting}명 빼고 듣기`, ready: false, note: !meLeft ? `${waiting}명을 기다리는 중이에요` : waiting === 1 ? "내 곡만 내면 다 모여요" : `나까지 ${waiting}명이 아직 안 냈어요` };
  }
  if (t.phase === "listen") {
    const song = t.songs[t.pos];
    const live = t.screen?.song;
    const last = t.pos + 1 >= t.total;
    const label = last ? "점수 공개" : "다음 곡";
    if (!live) return { label, ready: false, note: "큰 화면에서 곡을 트는 중이에요" };
    if (live.problem) return { label, ready: false, note: `이 곡이 큰 화면에서 안 나와요. 큰 화면에서 ‘${song?.platform === "spotify" ? "스포티파이" : "유튜브"}에서 틀기’를 누르거나 넘겨 주세요` };
    if (live.ended || (live.playing && left === 0)) {
      if (!last) return { label, ready: true, note: "다 들었어요. 다음 곡으로 넘겨 주세요" };
      const empty = t.songs.filter((s) => s.rated < s.raters).length;
      return { label, ready: true, note: empty ? `점수가 빈 곡이 ${empty}곡 있어요. 공개하면 더는 못 매겨요` : "다 들었어요. 점수를 공개해 주세요" };
    }
    if (!live.playing) return { label, ready: false, note: "곡이 멈춰 있어요. 큰 화면에서 재생을 눌러 주세요" };
    return { label, ready: false, counting: true, note: left === null ? "곡이 나오고 있어요" : `곡이 ${fmtTime(left)} 남았어요` };
  }
  const more = t.round + 1 < t.rounds;
  const label = more ? "다음 주제 열기" : "우승 공개";
  if (!opened) return { label, ready: false, note: "큰 화면에서 점수를 공개하는 중이에요" };
  return { label, ready: true, note: more ? "다 봤으면 다음 주제로 넘어가 주세요" : "마지막 라운드였어요. 우승은 큰 화면에서 나와요" };
}

/** 큰 화면의 곡이 몇 초 남았는지. 소식 사이에도 1초마다 줄어든다 */
function useLeft(t: ThemeView): number | null {
  const got = useMemo(() => ({ left: t.screen?.song?.left ?? null, playing: !!t.screen?.song?.playing, at: Date.now() }), [t]);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!got.playing || got.left === null) return;
    const timer = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [got]);
  return got.left !== null && got.playing ? Math.max(0, got.left - (Date.now() - got.at) / 1000) : got.left;
}

/** 큰 화면을 켜는 버튼. PC라면 이 기기에서 열고, 폰이라면 TV나 노트북에서 열 주소를 준다 */
function OpenScreen({ code, flash, main = true }: { code: string; flash: (m: string) => void; main?: boolean }) {
  const wide = useWide();
  const copy = async () => (await copyText(screenLink(code))) && flash("큰 화면 주소를 복사했어요");
  const open = (primary: boolean) => (
    <a className={`button${primary ? " primary" : " ghost"}`} href={`/tv/${code}`} target="_blank" rel="noreferrer">
      {wide ? "큰 화면 열기" : "이 폰에서 열기"}
    </a>
  );
  return (
    <>
      {wide && open(main)}
      <button className={!wide && main ? "primary" : "ghost"} onClick={copy}>
        주소 복사
      </button>
      {!wide && open(false)}
    </>
  );
}

function HostSteps({ state, act, busy, flash, code, apply, opened }: Props & { opened: boolean }) {
  const t = state.theme!;
  const next = nextStep(state, opened, useLeft(t));
  const [more, setMore] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { flush, afterSave } = useAfterSave();
  const step = (s: string) => afterSave(() => act("/step", { step: s, at: t.at }));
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
          <h3>주제</h3>
          <PromptEditor t={t} code={code} apply={apply} flash={flash} flush={flush} locked={locked} playing />
          {canFinish && (
            <div>
              <button disabled={busy} onClick={() => step("finish")}>
                여기까지 하고 마치기
              </button>
              <p className="hint">결과가 나온 라운드까지만 세어 최종 결과를 보여 줘요.</p>
            </div>
          )}
          <div className="row wrap">
            <button onClick={async () => (await copyText(inviteLink(code))) && flash("참가 링크를 복사했어요. 친구들에게 보내 주세요")}>참가 링크 복사</button>
            <button className="ghost" onClick={async () => (await copyText(screenLink(code))) && flash("큰 화면 주소를 복사했어요")}>
              큰 화면 주소 복사
            </button>
          </div>
          <Settings state={state} act={act} busy={busy} flash={flash} />
        </section>
      )}
      <div className="pick-bar step-bar" role="group" aria-label="호스트 진행">
        <p className={`step-note${next.ready || next.screenOff ? " go" : ""}`} role={next.counting ? undefined : "status"}>
          {next.note}
        </p>
        {next.screenOff && (
          <div className="screen-off">
            <p className="small">
              TV나 노트북에서 이 주소를 열어 주세요
              <br />
              {location.host}
              <wbr />
              <span className="nowrap">/tv/{state.room.code}</span>
            </p>
            <OpenScreen code={state.room.code} flash={flash} />
          </div>
        )}
        <button className="ghost" disabled={busy || (t.phase === "pick" && t.round === 0)} onClick={() => step("back")}>
          이전
        </button>
        <button className={`grow${next.ready ? " primary" : ""}${next.ready && t.phase !== "result" ? " nudge" : ""}`} disabled={busy || !!next.blocked} onClick={() => step("next")}>
          {next.label}
        </button>
        <button className="ghost" onClick={() => setMore((v) => !v)} aria-expanded={more}>
          {more ? "닫기" : "설정"}
        </button>
      </div>
    </>
  );
}

