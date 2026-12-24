import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Participant } from "../../shared/types";
import type { ThemeRoundResult, ThemeStanding, ThemeView } from "../../shared/theme";
import { fillThumb } from "../thumb";

// 폰 화면(Theme)과 큰 화면(Screen)이 같이 쓰는 조각들

/** 주제가 낱말 하나씩 떠오른다. key를 라운드로 주면 새 주제에서만 다시 움직인다 */
export function Prompt({ text, className = "" }: { text: string; className?: string }) {
  return (
    <p className={`prompt ${className}`}>
      {text.split(" ").map((w, i) => (
        <span key={i}>
          <span className="prompt-word" style={{ animationDelay: `${0.15 + i * 0.09}s` }}>
            {w}
          </span>{" "}
        </span>
      ))}
    </p>
  );
}

/** 곡을 낸 사람은 체크가 붙는다. 무슨 곡인지는 여기서도 안 보인다 */
export function Pickers({ people, me }: { people: Participant[]; me?: string }) {
  return (
    <ul className="pickers">
      {people.map((p) => (
        <li key={p.nickname} className={p.count ? "in" : ""}>
          <span className="tick" aria-hidden />
          {p.nickname}
          {p.nickname === me && <span className="me-tag">나</span>}
          <span className="sr-only">{p.count ? " 곡을 냈어요" : " 고르는 중"}</span>
        </li>
      ))}
    </ul>
  );
}

/** 점수를 매긴 사람 수만큼 점이 찬다. 누가 매겼는지, 몇 점인지는 안 보인다 */
export function RatedDots({ rated, raters }: { rated: number; raters: number }) {
  const all = raters > 0 && rated >= raters;
  return (
    <div className={`rated${all ? " all" : ""}`}>
      <span className="rated-dots" aria-hidden>
        {Array.from({ length: raters }, (_, i) => (
          <span key={i} className={i < rated ? "on" : ""} />
        ))}
      </span>
      <span>{all ? "모두 점수를 매겼어요" : `${raters - rated}명이 아직 안 매겼어요`}</span>
    </div>
  );
}

/** 한 줄 여는 간격. 곡이 많으면 빨라져서 다 여는 데 9초를 넘지 않는다 */
export const revealGap = (count: number) => Math.min(900, 7200 / Math.max(1, count));

/**
 * 순위를 아래에서부터 한 줄씩 연다. 몇 줄까지 열렸는지 돌려준다.
 * play가 false면(이미 지나간 결과를 다시 볼 때) 처음부터 다 열려 있다.
 */
export function useReveal(count: number, play: boolean): number {
  const [open, setOpen] = useState(play ? 0 : count);
  useEffect(() => {
    if (!play || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setOpen(count);
      return;
    }
    // 1위 앞에서는 조금 더 기다린다
    const wait = open === 0 ? 700 : open === count - 1 ? 1400 : revealGap(count);
    if (open >= count) return;
    const t = window.setTimeout(() => setOpen((n) => n + 1), wait);
    return () => window.clearTimeout(t);
  }, [open, count, play]);
  return open;
}

export const fmtScore = (n: number | null, digits = 1) => (n === null ? "-" : n.toFixed(digits));

/** 순위는 다른데 똑같은 점수로 보이는 줄이 있으면 소수 둘째 자리까지 보여 준다 */
function digitsFor(values: (number | null)[]): number {
  const exact = new Set(values.filter((v) => v !== null).map((v) => v.toFixed(4)));
  const seen = new Set([...exact].map((v) => Number(v).toFixed(1)));
  return seen.size < exact.size ? 2 : 1;
}

/** 라운드 결과: 곡마다 낸 사람과 평균 점수 */
export function RoundRanking({ result, reveal = false }: { result: ThemeRoundResult; reveal?: boolean }) {
  const { songs } = result;
  const digits = digitsFor(songs.map((s) => s.average));
  const open = useReveal(songs.length, reveal);
  // 큰 화면은 스크롤 없이 한눈에 보여야 해서, 곡이 많으면 두 줄로 나누고 곡 이름만 남긴다
  const two = songs.length > 8;
  const rows = two ? Math.ceil(songs.length / 2) : songs.length;
  const fit = `${two ? " two" : ""}${rows > 6 ? " dense" : ""}`;
  return (
    <ol className={`round-ranking${fit}`} style={{ "--rows": rows } as CSSProperties}>
      {songs.map((s, i) => {
        const shown = i >= songs.length - open;
        return (
          <li key={s.id} className={`${shown ? "shown" : "hidden"}${s.winner ? " win" : ""}`}>
            <span className="rr-rank">{s.rank ?? "-"}</span>
            {shown ? (
              <>
                {s.thumbnail ? <img src={fillThumb(s.thumbnail)} alt="" /> : <span className="rr-blank" />}
                <span className="rr-text">
                  <span className="rr-title">{s.title}</span>
                  <span className="rr-sub">{s.artist}</span>
                </span>
                <span className="rr-who">
                  {s.submitter}
                  {s.mine && <span className="me-tag">나</span>}
                  {s.winner && <span className="rr-win">+1승</span>}
                </span>
                <span className="rr-score">
                  {s.average === null ? (
                    <span className="no-score">점수 없음</span>
                  ) : (
                    <>
                      {fmtScore(s.average, digits)}
                      <span className="unit">점</span>
                    </>
                  )}
                </span>
              </>
            ) : (
              <span className="rr-wait" />
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function Standings({ rows }: { rows: ThemeStanding[] }) {
  const digits = digitsFor(rows.map((r) => r.points));
  return (
    <ol className="standings" style={{ "--rows": rows.length + 1 } as CSSProperties}>
      <li className="st-head" aria-hidden>
        <span />
        <span />
        <span>이긴 주제</span>
        <span className="st-points">점수 합</span>
      </li>
      {rows.map((s) => (
        <li key={s.nickname} className={`${s.rank === 1 && s.points > 0 ? "top" : ""}${s.me ? " me" : ""}`}>
          <span className="st-rank">{s.rank}</span>
          <span className="st-name">{s.nickname}</span>
          <span className="st-wins">{s.wins}승</span>
          <span className="st-points">{s.points.toFixed(digits)}점</span>
        </li>
      ))}
    </ol>
  );
}

/** 우승한 사람들. 아무도 점수를 안 매겼으면 없다 */
export const winnersOf = (t: ThemeView) => t.standings.filter((s) => s.rank === 1 && s.points > 0);

/** 오늘 가장 높은 점수를 받은 곡. 같은 점수면 여럿이다 */
export function bestSongs(t: ThemeView) {
  const rated = t.results.flatMap((r) => r.songs).filter((s) => s.average !== null);
  const top = Math.max(...rated.map((s) => s.average!));
  return rated.filter((s) => top - s.average! < 1e-9);
}

/** 이 화면을 보고 있는 동안 듣기에서 결과로 넘어왔는지. 새로 연 화면이면 false */
export function useJustRevealed(t: ThemeView | null | undefined): boolean {
  const prev = useRef<string | null>(null);
  const [round, setRound] = useState<number | null>(null);
  const key = t ? `${t.round}:${t.phase}` : null;
  useEffect(() => {
    if (!t || !key) return;
    if (t.phase === "result") {
      if (prev.current === `${t.round}:listen`) setRound(t.round);
    } else setRound(null);
    prev.current = key;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // 결과로 바뀐 첫 그림에서도 순위가 잠깐 다 보이지 않게, 저장되기 전에도 알아챈다
  return !!t && t.phase === "result" && (round === t.round || prev.current === `${t.round}:listen`);
}

/** 폰이 먼저 결과를 말해 버리지 않게, 큰 화면에서 순위가 다 열릴 때까지는 false */
export function useOpened(t: ThemeView, revealing: boolean): boolean {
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
