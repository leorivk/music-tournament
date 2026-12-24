import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { RoomState } from "../../shared/types";
import { MAX_ROUNDS, PROMPT_MAX, SCORES, tidy, type ThemeSong, type ThemeView } from "../../shared/theme";
import { api, fmtTime, sendLink, SHARES } from "../api";
import { Dock } from "../components/Dock";
import { Go } from "../components/Go";
import { InviteButton } from "../components/Invite";
import { Sheet } from "../components/Sheet";
import { LineFigure } from "../components/LineFigure";
import { SongCard } from "../components/SongCard";
import { Pickers, Prompt, RatedDots, revealGap, RoundRanking, Standings, useJustRevealed, winnersOf } from "../components/ThemeParts";
import { useRetry } from "../net";
import { fillThumb } from "../thumb";
import { useWide } from "../useWide";
import { AddSong, BandArt, Confetti, How, Join, PasteHelp, Playlists, Settings, type Act, type Flash } from "./Room";
import "./play.css";

// 주제 선곡의 참가자 화면(주로 폰). 곡은 큰 화면(/tv/코드)에서 나오고, 여기서는 곡을 고르고 점수를 매긴다.
// 호스트에게는 아래에 넘기는 버튼이 붙는다.

interface Props {
  state: RoomState;
  act: Act;
  busy: boolean;
  flash: Flash;
  code: string;
  apply: (s: RoomState) => void;
  celebrate?: boolean;
}

export const RANK_BY = "이긴 주제가 많은 순, 같으면 점수 합이 높은 순이에요";

export const screenLink = (code: string) => `${location.origin}/tv/${code}`;

// 끝날 때 방 화면의 틀이 바뀌어 이 화면이 새로 만들어지므로, 컴포넌트 밖에 기억해 둔다
let lastScene: { code: string; scene: string } | null = null;

export function ThemeRoom(props: Props) {
  const { state, act } = props;
  const t = state.theme!;
  // 큰 화면이 꺼져 있으면 거기서 먼저 볼 것이 없으니 폰에서 바로 보여 준다
  const seen = useOpened(t, useJustRevealed(t));
  const opened = seen || screenOff(t);
  const rating = useRating(act);
  // 붙여 넣고 아직 안 낸 곡이 있으면 듣기로 넘기지 않는다
  const [draft, setDraft] = useState(false);
  const status = state.room.status;
  // 단계가 바뀌면 새 화면의 맨 위부터 보인다
  const scene = status === "playing" ? `${t.round}:${t.phase}` : status;
  useEffect(() => {
    if (lastScene?.code === props.code && lastScene.scene !== scene) window.scrollTo(0, 0);
    lastScene = { code: props.code, scene };
  }, [props.code, scene]);
  if (status === "collecting") return <Gathering {...props} />;
  if (status === "finished") return <Final {...props} />;
  const late = !state.me && lateNote(t);
  return (
    <>
      <div className="theme-body" key={`${t.round}:${t.phase}`}>
        {t.phase === "pick" ? <Pick {...props} onDraft={setDraft} /> : t.phase === "listen" ? <Listen {...props} rating={rating} /> : <RoundResult {...props} opened={opened} />}
      </div>
      {/* 아래에 붙는 것은 떠오르는 움직임 밖에 둔다. 안에 있으면 버튼이 잠깐 위로 튄다 */}
      {late && <Join state={state} act={act} note={late} />}
      {state.isHost ? <HostSteps {...props} opened={opened} draft={draft} key={`steps:${t.round}:${t.phase}`} /> : t.phase === "listen" && <RateDock state={state} rating={rating} />}
    </>
  );
}

/** 늦게 온 사람이 지금 들어오면 무엇부터 할 수 있는지. 더 할 게 없으면 빈 글 */
function lateNote(t: ThemeView): string {
  if (t.phase === "pick") return "들어오면 이번 주제부터 바로 곡을 낼 수 있어요";
  const more = t.round + 1 < t.rounds;
  if (t.phase === "listen") return more ? "들어오면 바로 점수를 매길 수 있어요. 곡은 다음 주제부터 내요" : "마지막 주제예요. 들어오면 점수를 매길 수 있어요";
  return more ? "들어오면 다음 주제부터 곡을 낼 수 있어요" : "";
}

const screenOff = (t: ThemeView) => !!t.screen && !t.screen.on;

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
  const ready = enough && tvOn;
  const { flush, afterSave } = useAfterSave();
  const minutes = room.clipSeconds ? Math.max(5, Math.round((t.rounds * people.length * (room.clipSeconds + 20) + t.rounds * 180) / 300) * 5) : 0;
  return (
    <>
      <div className="collect-cols">
        <div className="theme-col">
          {!me && <Join state={state} act={act} steps={isHost ? undefined : THEME_HOW} />}
          {isHost ? (
            <section className="block">
              <h2>이 순서대로 준비해요</h2>
              <ol className="todo">
                <li className={tvOn ? "done" : ""}>
                  <h3>{tvOn ? "큰 화면이 켜졌어요" : "큰 화면 켜기"}</h3>
                  {!tvOn && <OpenScreen code={room.code} title={room.title} flash={flash} />}
                </li>
                <li className={enough ? "done" : ""}>
                  <h3>친구 부르기</h3>
                  {!enough && <p className="muted">링크를 보내거나, 큰 화면의 QR 코드를 찍게 해 주세요</p>}
                  <InviteButton className={tvOn && !enough ? "primary" : ""} code={room.code} title={room.title} flash={flash} />
                </li>
                <li>
                  <h3>주제 정하기</h3>
                  <p className="muted">주제마다 한 곡씩 내요</p>
                  <PromptEditor t={t} code={code} apply={apply} flash={flash} flush={flush} note={minutes > 0 && enough ? `모두 약 ${duration(minutes)} 걸려요` : undefined} />
                </li>
              </ol>
            </section>
          ) : (
            me && (
              <>
                <section className="block">
                  <h2>들어왔어요. 곧 시작해요</h2>
                  <p className="muted">호스트가 시작하면 여기에 첫 주제가 나와요</p>
                </section>
                <How title="시작하면 이렇게 해요" steps={THEME_HOW} />
              </>
            )
          )}
        </div>
        <section className="block">
          <h2>{people.length}명이 왔어요</h2>
          <ul className="people">
            {people.map((p) => (
              <li key={p.nickname}>
                {p.nickname}
                {p.realName && <span className="real">{p.realName}</span>}
                {p.nickname === me?.nickname ? <span className="me-tag">나</span> : p.role && <span className="me-tag">호스트</span>}
              </li>
            ))}
          </ul>
          {!isHost && me && <InviteButton className="invite-button" code={room.code} title={room.title} flash={flash} />}
        </section>
      </div>
      {isHost && (
        <Dock note={!enough ? "두 명이 모이면 시작할 수 있어요" : tvOn ? "다 모였으면 시작해 주세요. 첫 주제가 바로 나와요" : "큰 화면을 먼저 켜야 노래가 나와요"} strong={ready}>
          <Go className={`main${ready ? " primary" : ""}`} disabled={busy || !enough} onClick={() => afterSave(() => act("/start"))}>
            첫 주제 열기
          </Go>
        </Dock>
      )}
    </>
  );
}

const THEME_HOW = ["주제가 나오면 어울리는 곡을 하나 내요", "큰 화면에서 다 같이 듣고, 폰으로 점수를 매겨요", "주제마다 1위 곡을 낸 사람이 1승, 승이 가장 많으면 우승해요"];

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
function PromptEditor({ t, code, apply, flash, flush, locked = 0, playing = false, note }: { t: ThemeView; code: string; apply: (s: RoomState) => void; flash: Flash; flush: Flush; locked?: number; playing?: boolean; note?: string }) {
  const saved = t.prompts ?? [];
  const [rows, setRows] = useState(saved);
  // 글을 적어 둔 칸을 빼면 되돌릴 수 있게 기억한다. 맨 뒤가 마지막에 뺀 것
  const [removed, setRemoved] = useState<{ at: number; text: string }[]>([]);
  const [justSaved, setJustSaved] = useState(false);
  // 저장하지 못한 채로 화면에만 있는 주제가 있는지
  const [unsaved, setUnsaved] = useState(false);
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
        setUnsaved(false);
        return true;
      } catch {
        setUnsaved(true);
        return false;
      }
    }));
  useEffect(() => {
    flush.current = async () => {
      const ok = await save();
      if (!ok) flash("주제를 아직 저장하지 못했어요. 저장되면 넘어갈 수 있어요");
      return ok;
    };
    return () => {
      flush.current = null;
    };
  });

  // 연결이 돌아오면 못 한 저장을 이어서 한다
  const again = useRef(() => {});
  again.current = () => void (unsaved && save());
  useRetry(useCallback(() => again.current(), []));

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
                placeholder={i === 0 ? "예: 비 오는 날 듣고 싶은 곡" : "비워 두면 알아서 정해져요"}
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
          <span className="nowrap">뺐어요</span>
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
      {unsaved ? (
        <p className="error unsaved" role="alert">
          아직 저장하지 못했어요
          <button type="button" className="link" onClick={() => void save()}>
            다시 저장하기
          </button>
        </p>
      ) : (
        <p className="muted small" role="status">
          {justSaved && same(wanted(), saved) ? "저장했어요" : "적으면 저절로 저장돼요"}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 곡 고르기

function RoundLabel({ t, extra }: { t: ThemeView; extra?: string }) {
  return (
    <p className="round-line">
      주제 {t.round + 1}/{t.rounds}
      {extra && <span className="muted"> {extra}</span>}
    </p>
  );
}

function Pick({ state, flash, code, apply, onDraft }: Props & { onDraft: (on: boolean) => void }) {
  const t = state.theme!;
  const [changing, setChanging] = useState(false);
  const mine = state.me?.entries[0];
  const left = state.participants.length - t.submitted;
  return (
    <>
      <section className="prompt-block">
        <RoundLabel t={t} />
        <Prompt text={t.prompt ?? ""} />
      </section>
      {state.me && (
        <section className="my-pick">
          {mine ? (
            <>
              {!changing && (
                <LineFigure name="turntable" className="wait-figure" fallback={null}>
                  <div className="wait-note">
                    <h2>곡을 냈어요</h2>
                    {/* 모두 낸 뒤에 호스트가 할 일은 아래 버튼 위에 적혀 있다 */}
                    {(left > 0 || !state.isHost) && <p className="muted">{left > 0 ? "모두 내면 큰 화면에서 같이 들어요" : "곧 큰 화면에서 첫 곡이 나와요"}</p>}
                  </div>
                </LineFigure>
              )}
              <SongCard song={mine}>
                <button className="ghost" aria-expanded={changing} onClick={() => setChanging((v) => !v)}>
                  {changing ? "그대로 두기" : "곡 바꾸기"}
                </button>
              </SongCard>
              {changing && (
                <>
                  <p className="muted">새 곡을 낼 때까지 원래 곡은 그대로 있어요</p>
                  <AddSong
                    theme
                    code={code}
                    flash={flash}
                    replace={mine.id}
                    onDraft={onDraft}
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
              <h2>{left === 1 ? "나만 남았어요. 한 곡 내 주세요" : "어울리는 곡을 하나 내 주세요"}</h2>
              <PasteHelp />
              <AddSong theme code={code} onAdded={apply} onDraft={onDraft} flash={flash} />
            </>
          )}
        </section>
      )}
      <section className="block">
        <h3>{left <= 0 ? "모두 냈어요" : `${left}명이 고르고 있어요`}</h3>
        <Pickers people={state.participants} me={state.me?.nickname} />
      </section>
    </>
  );
}

// ---------------------------------------------------------------- 듣고 점수 매기기

interface Rating {
  scoreOf: (s: ThemeSong) => number | null;
  rate: (s: ThemeSong, score: number) => Promise<void>;
}

/** 누르자마자 색이 바뀌게 먼저 그려 두고, 저장이 안 되면 되돌린다 */
function useRating(act: Act): Rating {
  const [pending, setPending] = useState<Record<string, number>>({});
  return {
    scoreOf: (s) => pending[s.id] ?? s.myScore,
    rate: async (s, score) => {
      setPending((p) => ({ ...p, [s.id]: score }));
      await act("/rate", { entryId: s.id, score });
      setPending(({ [s.id]: _, ...rest }) => rest);
    },
  };
}

/** 지금 나오는 곡에 점수를 매기라는 말과 버튼 다섯 개 */
function RateNow({ song, rating: { scoreOf, rate } }: { song: ThemeSong; rating: Rating }) {
  const score = scoreOf(song);
  const onlyMe = song.raters > 1 && song.rated === song.raters - 1;
  return (
    <div className="rate-box">
      <p className="rate-ask" role="status">
        {score === null ? onlyMe ? "나만 남았어요. 점수를 눌러 주세요" : "들으면서 점수를 눌러 주세요" : `${score}점을 줬어요. 다른 점수를 누르면 바뀌어요`}
      </p>
      <Rater value={score} onRate={(n) => rate(song, n)} label={`${song.title} 점수`} />
    </div>
  );
}

/** 참가자에게는 점수 버튼이 늘 같은 자리, 엄지가 닿는 아래에 있다 */
function RateDock({ state, rating }: { state: RoomState; rating: Rating }) {
  const song = state.theme!.songs[state.theme!.pos];
  if (!state.me || !song || song.mine) return null;
  return (
    <Dock>
      <RateNow song={song} rating={rating} key={song.id} />
    </Dock>
  );
}

function Listen({ state, rating }: Props & { rating: Rating }) {
  const t = state.theme!;
  const song = t.songs[t.pos];
  const earlier = t.songs.slice(0, t.pos);
  if (!song) return null;
  const { scoreOf, rate } = rating;
  const blank = (s: ThemeSong) => !s.mine && s.myScore === null;
  const missed = earlier.filter((s) => blank(s) && scoreOf(s) === null).length;
  const onlyMe = !!state.me && !song.mine && scoreOf(song) === null && song.raters - song.rated === 1;
  // 안 매긴 곡이 먼저, 그다음은 최근에 들은 순서
  const list = [...earlier].reverse().sort((a, b) => Number(blank(b)) - Number(blank(a)));
  return (
    <>
      <section className="listen" key={song.id}>
        <p className="listen-prompt">{t.prompt}</p>
        {song.thumbnail && <img className="listen-art" src={fillThumb(song.thumbnail)} alt="" />}
        <h2 className="listen-title">{song.title}</h2>
        {song.artist && <p className="muted">{song.artist}</p>}
        {state.me && song.mine && (
          <p className="mine-note">
            <strong>내가 낸 곡이에요.</strong> 편하게 들어 주세요
          </p>
        )}
        {state.isHost && state.me && !song.mine && <RateNow song={song} rating={rating} />}
        {/* 나만 남았을 때는 점수 버튼 위의 말이 이미 알려 준다 */}
        {!onlyMe && <RatedDots rated={song.rated} raters={song.raters} />}
      </section>
      {/* 지금 곡의 점수 버튼과 헷갈리지 않게, 지난 곡의 버튼은 접어 둔다 */}
      {earlier.some((s) => !s.mine) && state.me && (
        <details className="block fold">
          <summary>{missed ? `앞에 나온 ${missed}곡에 점수를 안 줬어요` : "앞에 나온 곡 점수 바꾸기"}</summary>
          <ul className="earlier">
            {list.map((s) => (
              <li key={s.id}>
                <span className="earlier-title">{s.title}</span>
                {s.mine ? <span className="muted small">내 곡</span> : <Rater small value={scoreOf(s)} onRate={(n) => rate(s, n)} label={`${s.title} 점수`} />}
              </li>
            ))}
          </ul>
        </details>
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
        <h2 className="result-prompt">{result.prompt}</h2>
      </section>
      {opened ? (
        <>
          <section className="scene-in">
            <RoundRanking result={result} />
          </section>
          {/* 첫 주제 뒤에는 바로 위 결과와 같은 순위라 두 번 보여 주지 않는다. 마지막 주제 뒤에는 우승이 먼저 나와야 한다 */}
          {more && t.round > 0 && (
            <section className="block scene-in">
              <h3>지금까지 순위</h3>
              <p className="muted rank-by">{RANK_BY}</p>
              <Standings rows={t.standings} />
            </section>
          )}
          {!state.isHost && <p className="next-note">{more ? "호스트가 넘기면 여기에 다음 주제가 나와요" : screenOff(t) ? "마지막 주제였어요. 곧 우승이 나와요" : "마지막 주제였어요. 우승은 큰 화면에서 나와요"}</p>}
        </>
      ) : (
        <section className="look-up">
          <h2>큰 화면을 봐 주세요</h2>
          <p className="muted">누가 낸 곡인지와 점수가 하나씩 나와요</p>
        </section>
      )}
    </>
  );
}

// ---------------------------------------------------------------- 끝

/** 우승은 큰 화면에서 먼저 나온다. 끝나는 순간을 보고 있던 폰은 잠깐 기다린다 */
const FINAL_WAIT_MS = 6000;

function Final({ state, act, busy, code, celebrate }: Props) {
  const t = state.theme!;
  const [waiting, setWaiting] = useState(() => lastScene?.code === code && lastScene.scene.includes(":") && !!t.screen?.on);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setWaiting(false), FINAL_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [waiting]);
  const winners = winnersOf(t);
  // 우승한 사람이 낸 곡 가운데 점수가 가장 높은 곡의 표지. 다른 사람의 곡이 우승한 것처럼 보이지 않게
  const art = t.results
    .flatMap((r) => r.songs)
    .filter((s) => s.thumbnail && winners.some((w) => w.nickname === s.submitter))
    .sort((a, b) => (b.average ?? 0) - (a.average ?? 0))[0]?.thumbnail;
  if (waiting)
    return (
      <section className="look-up">
        <h2>큰 화면을 봐 주세요</h2>
        <p className="muted">오늘의 우승이 나와요</p>
      </section>
    );
  return (
    <>
      <section className="theme-final">
        {art && (
          <>
            <BandArt src={fillThumb(art)} />
            <img className="final-art" src={fillThumb(art)} alt="" />
          </>
        )}
        {celebrate && winners.length > 0 && <Confetti />}
        <div>
          <p className="final-eyebrow">{winners.length > 1 ? "오늘의 공동 우승" : "오늘의 우승"}</p>
          <p className="final-name">{winners.length ? winners.map((w) => w.nickname).join(", ") : "매긴 점수가 없어요"}</p>
          {winners.length > 0 && (
            <p className="muted">
              주제 {t.results.length}개 중 {winners[0].wins}번 1위
            </p>
          )}
        </div>
      </section>
      <section className="block">
        <h2>전체 순위</h2>
        <p className="muted rank-by">{RANK_BY}</p>
        <Standings rows={t.standings} />
      </section>
      <Playlists state={state} act={act} busy={busy} />
      <div className="round-cards">
        {t.results.map((r) => (
          <section key={r.round} className="block">
            <h2>{r.prompt}</h2>
            <RoundRanking result={r} />
          </section>
        ))}
      </div>
      {state.isHost && (
        <Go className="ghost back-step" disabled={busy} onClick={() => act("/step", { step: "back", at: t.at })}>
          우승 공개 전으로 돌아가기
        </Go>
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
  /** 큰 화면이 꺼져 있다. now는 넘기기보다 켜는 것이 먼저일 때 */
  screenOff?: "now" | "later";
}

/** 넘기는 버튼을 빠르게 두 번 눌러 다음 것까지 지나치지 않게, 화면이 바뀐 직후에는 잠깐 쉰다 */
export function useJustMoved(at: string): boolean {
  const [seen, setSeen] = useState(at);
  useEffect(() => {
    const timer = window.setTimeout(() => setSeen(at), 1200);
    return () => window.clearTimeout(timer);
  }, [at]);
  return seen !== at;
}

/** 뒤로 가는 버튼에도 어디로 가는지 적는다 */
export const backLabel = (t: ThemeView) => (t.phase === "pick" ? "앞 주제 결과" : t.phase === "listen" ? (t.pos === 0 ? "곡 다시 받기" : "이전 곡") : "마지막 곡으로");

/** 지금 단계에서 앞으로 넘기는 버튼의 이름, 넘겨도 좋은 때인지, 왜 그런지 한 줄 */
export function nextStep(state: RoomState, opened = true, left = state.theme!.screen?.song?.left ?? null): Next {
  const t = state.theme!;
  const next = stepOf(state, opened, left);
  // 결과는 노래가 없어도 볼 수 있으니 큰 화면을 재촉하지 않는다
  if (!screenOff(t) || t.phase === "result") return next;
  if (t.phase === "listen") return { ...next, ready: false, screenOff: "now", note: "큰 화면이 꺼져 있어서 노래가 안 나와요" };
  return next.ready ? { ...next, ready: false, screenOff: "now", note: "모두 냈어요. 큰 화면을 켜면 들을 수 있어요" } : { ...next, screenOff: "later" };
}

function stepOf(state: RoomState, opened: boolean, left: number | null): Next {
  const t = state.theme!;
  if (t.phase === "pick") {
    const waiting = state.participants.length - t.submitted;
    const meLeft = !!state.me && !state.me.entries.length;
    if (t.submitted < 2) return { label: "첫 곡 듣기", ready: false, blocked: true, note: "두 곡이 모이면 들을 수 있어요" };
    if (waiting <= 0) return { label: "첫 곡 듣기", ready: true, note: "모두 냈어요. 이제 들어 볼까요?" };
    return { label: `모인 ${t.submitted}곡만 듣기`, ready: false, note: !meLeft ? `${waiting}명이 아직 고르고 있어요` : waiting === 1 ? "내 곡만 내면 다 모여요" : `나 포함 ${waiting}명이 아직 고르고 있어요` };
  }
  if (t.phase === "listen") {
    const song = t.songs[t.pos];
    const live = t.screen?.song;
    const last = t.pos + 1 >= t.total;
    const label = last ? "점수 공개하기" : "다음 곡 듣기";
    if (!live) return { label, ready: false, note: "큰 화면에서 곡을 트는 중이에요" };
    if (live.problem) return { label, ready: false, note: `이 곡이 큰 화면에서 안 나와요. 큰 화면의 버튼을 눌러 따로 듣거나 넘겨 주세요` };
    if (live.ended || (live.playing && left === 0)) {
      if (!last) return { label, ready: true, note: "다 들었어요. 다음 곡으로 넘겨 주세요" };
      const empty = t.songs.filter((s) => s.rated < s.raters).length;
      return { label, ready: true, note: empty ? `점수가 빈 곡이 ${empty}곡 있어요. 공개하면 더는 못 매겨요` : "다 들었어요. 이제 점수를 볼까요?" };
    }
    if (!live.playing) return { label, ready: false, note: "곡이 멈춰 있어요. 큰 화면에서 재생을 눌러 주세요" };
    return { label, ready: false, counting: true, note: left === null ? "곡이 나오고 있어요" : `곡이 ${fmtTime(left)} 남았어요` };
  }
  const more = t.round + 1 < t.rounds;
  const label = more ? "다음 주제 열기" : "우승자 공개하기";
  if (!opened) return { label, ready: false, note: "큰 화면에서 점수를 공개하는 중이에요" };
  return { label, ready: true, note: more ? "다 봤으면 다음 주제로 넘어가요" : "마지막 주제였어요" };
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

/** 큰 화면을 켜는 법. PC라면 이 기기에서 열고, 폰이라면 TV나 노트북에서 열 주소를 준다 */
function OpenScreen({ code, title, flash }: { code: string; title: string; flash: Flash }) {
  // 창을 좁혀 둔 노트북도 이 기기에서 열 수 있다. 폰만 아니면 된다
  const wide = useWide() || matchMedia("(hover: hover) and (pointer: fine)").matches;
  const send = async () => {
    if ((await sendLink(`${title} 큰 화면`, screenLink(code))) === "copied") flash("큰 화면 주소를 복사했어요");
  };
  return (
    <div className="open-screen">
      <p className="muted">노래는 큰 화면에서만 나와요. {wide ? "이 컴퓨터에서 열거나, " : ""}TV나 노트북에서 이 주소를 열어 주세요</p>
      <p className="screen-url">
        {location.host}
        <wbr />
        <span className="nowrap">/tv/{code}</span>
      </p>
      <div className="row wrap">
        {wide && (
          <a className="button primary" href={`/tv/${code}`} target="_blank" rel="noreferrer">
            이 컴퓨터에서 열기
          </a>
        )}
        <Go className={wide ? "" : "primary"} onClick={send}>
          {SHARES ? "이 주소 보내기" : "주소 복사하기"}
        </Go>
      </div>
    </div>
  );
}

function HostSteps({ state, act, busy, flash, opened, draft }: Props & { opened: boolean; draft: boolean }) {
  const t = state.theme!;
  const left = useLeft(t);
  const next: Next = draft ? { ...nextStep(state, opened, left), ready: false, blocked: true, screenOff: undefined, note: "붙여 넣은 곡을 먼저 내 주세요" } : nextStep(state, opened, left);
  const [turnOn, setTurnOn] = useState(false);
  const moved = useJustMoved(t.at);
  const step = (s: string) => act("/step", { step: s, at: t.at });
  const first = t.phase === "pick" && t.round === 0;
  // 큰 화면이 켜지면 켜는 법 창은 할 일을 다 했다
  useEffect(() => {
    if (!next.screenOff) setTurnOn(false);
  }, [next.screenOff]);
  return (
    <>
      <Dock note={next.note} strong={next.ready || draft || next.screenOff === "now"} counting={next.counting}>
        {!first && (
          <Go className="ghost" disabled={busy} onClick={() => step("back")}>
            {backLabel(t)}
          </Go>
        )}
        {next.screenOff && (
          <button className={next.screenOff === "now" ? "main primary" : ""} onClick={() => setTurnOn(true)}>
            큰 화면 켜기
          </button>
        )}
        <Go className={`main${next.ready ? " primary" : ""}`} disabled={busy || moved || !!next.blocked} onClick={() => step("next")}>
          {next.label}
        </Go>
      </Dock>
      {turnOn && (
        <Sheet title="큰 화면 켜기" onClose={() => setTurnOn(false)}>
          <OpenScreen code={state.room.code} title={state.room.title} flash={flash} />
        </Sheet>
      )}
    </>
  );
}

/** 진행 중에 여는 설정: 남은 주제 고치기, 여기까지 하고 마치기, 방 설정 */
export function PlaySettings({ state, act, busy, flash, code, apply, onClose }: Props & { onClose: () => void }) {
  const t = state.theme!;
  const { flush, afterSave } = useAfterSave();
  const canFinish = (t.phase === "result" && t.round + 1 < t.rounds) || (t.phase === "pick" && t.round > 0);
  const locked = t.round + (t.phase !== "pick" || t.submitted > 0 ? 1 : 0);
  return (
    <>
      <section>
        <h3>주제</h3>
        <PromptEditor t={t} code={code} apply={apply} flash={flash} flush={flush} locked={locked} playing />
      </section>
      {canFinish && (
        <section>
          <Go
            disabled={busy}
            onClick={() =>
              afterSave(async () => {
                if (await act("/step", { step: "finish", at: t.at })) onClose();
              })
            }
          >
            여기까지만 하고 우승자 공개하기
          </Go>
          <p className="hint">결과가 나온 주제까지만 세어요</p>
        </section>
      )}
      <section className="row wrap">
        <InviteButton code={code} title={state.room.title} flash={flash} />
        <Go
          className="ghost"
          onClick={async () => {
            if ((await sendLink(`${state.room.title} 큰 화면`, screenLink(code))) === "copied") flash("큰 화면 주소를 복사했어요");
          }}
        >
          {SHARES ? "큰 화면 주소 보내기" : "큰 화면 주소 복사하기"}
        </Go>
      </section>
      <Settings state={state} act={act} busy={busy} flash={flash} />
    </>
  );
}
