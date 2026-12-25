import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { BracketData, MatchView, Song } from "../../shared/types";
import { feeders, layout, type Line } from "../bracketLayout";
import { fillThumb } from "../thumb";
import { useWide } from "../useWide";
import "./bracket.css";

type Props = { data: BracketData; songs: Record<string, Song> };

/** 대진표. 넓은 화면에서는 이어지는 선으로 한눈에, 폰에서는 라운드를 하나씩 크게 */
export function Bracket(props: Props) {
  return useWide() ? <Tree {...props} /> : <Rounds {...props} />;
}

function Match({ m, data, songs, style }: Props & { m: MatchView; style?: CSSProperties }) {
  const now = m.id === data.currentMatchId;
  const ref = useRef<HTMLDivElement>(null);
  // 열 때 한 번만. 다음 대결로 넘어갈 때마다 옮기면 보던 화면이 튄다
  useEffect(() => {
    // 새 브라우저에서는 값을 돌려주는 함수라, 그대로 돌려주면 창을 닫을 때 화면이 멈춘다
    if (now) ref.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);
  return (
    <div ref={ref} className={`br-match${now ? " now" : ""}${!m.a && !m.b ? " empty" : ""}`} style={style}>
      {now && <span className="br-now">지금</span>}
      {(["a", "b"] as const).map((side) => {
        const id = m[side];
        const won = !!m.winner && m.winner === id;
        return (
          <div key={side} className={`br-slot${won ? " win" : m.winner ? " lose" : ""}`}>
            {id ? <Name song={songs[id]} /> : <span className="sr-only">아직 안 정해졌어요</span>}
            {won && data.champion === id && m.round === data.roundLabels.length - 1 ? <span className="br-champ">우승</span> : won && <span className="sr-only">이김</span>}
          </div>
        );
      })}
    </div>
  );
}

function Name({ song }: { song?: Song }) {
  return (
    <>
      {song?.thumbnail ? <img src={fillThumb(song.thumbnail)} alt="" loading="lazy" /> : <span className="br-blank" />}
      <span className="br-name" title={song?.title}>
        {song?.title ?? "지워진 곡"}
      </span>
    </>
  );
}

const byes = (data: BracketData) => data.matches.filter((m) => m.isBye).length;
const nowRound = (data: BracketData) => data.matches.find((m) => m.id === data.currentMatchId)?.round ?? data.roundLabels.length - 1;

// ---------------------------------------------------------------- 넓은 화면

/** 판과 판 사이 선의 폭 (칸 단위) */
const REACH = 0.9;
const path = ({ from, to }: Line) => {
  const x = REACH / 2;
  const d = to - from;
  if (Math.abs(d) < 0.01) return `M0 ${from}H${REACH}`;
  const r = Math.min(0.22, Math.abs(d) / 2) * Math.sign(d);
  const rx = Math.abs(r);
  return `M0 ${from}H${x - rx}Q${x} ${from} ${x} ${from + r}V${to - r}Q${x} ${to} ${x + rx} ${to}H${REACH}`;
};

function Tree({ data, songs }: Props) {
  const { placed, lines, height } = layout(data.matches);
  const at = nowRound(data);
  return (
    <div className="bracket br-tree" style={{ "--rounds": data.roundLabels.length, "--rows": height, "--reach": REACH } as CSSProperties}>
      {data.roundLabels.map((label, r) => (
        <section className="br-col" key={r} aria-label={label}>
          <h4 className={r === at ? "at" : undefined}>
            {label}
            {r === 0 && byes(data) > 0 && <span>{byes(data)}곡은 바로 올라가요</span>}
          </h4>
          <div className="br-lane">
            {placed
              .filter((p) => p.m.round === r)
              .map((p) => (
                <Match key={p.m.id} m={p.m} data={data} songs={songs} style={{ "--top": p.top } as CSSProperties} />
              ))}
            <svg viewBox={`0 0 ${REACH} ${height}`} aria-hidden>
              {lines
                .filter((l) => l.round === r)
                .sort((x, y) => Number(x.decided) - Number(y.decided))
                .map((l) => (
                  <path key={l.from} d={path(l)} className={l.decided ? "went" : undefined} />
                ))}
            </svg>
          </div>
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- 폰

function Rounds({ data, songs }: Props) {
  // 고르기 전에는 지금 겨루는 라운드를 따라간다
  const [picked, setPicked] = useState<number | null>(null);
  const r = picked ?? nowRound(data);
  const next = data.roundLabels[r + 1];
  // 다음 판에서 만날 사이끼리 묶는다
  const groups = next
    ? data.matches.filter((m) => m.round === r + 1).map((m) => ({ next: m, from: feeders(data.matches, m) }))
    : [{ next: null, from: data.matches.filter((m) => m.round === r) }];
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const on = tabs.current?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (on && tabs.current) tabs.current.scrollLeft = on.offsetLeft - (tabs.current.clientWidth - on.offsetWidth) / 2;
  }, [r]);
  const pairs = groups.some((g) => g.next && g.from.length === 2);
  return (
    <div className="bracket br-rounds">
      <div className="br-tabs" ref={tabs}>
        {data.roundLabels.map((label, i) => (
          <button type="button" key={i} aria-pressed={i === r} onClick={() => setPicked(i)}>
            {label}
          </button>
        ))}
      </div>
      {pairs && <p className="muted small">선으로 이어진 두 대결의 이긴 곡끼리 {next}에서 만나요</p>}
      {groups
        .filter((g) => g.from.length)
        .map((g) => {
          // 한 판만 올라가면 상대는 이미 정해져 기다리고 있다
          const wait = g.next && g.from.length === 1 ? songs[g.next[g.from[0].idx % 2 ? "a" : "b"] ?? ""] : undefined;
          return (
            <div className={`br-group${g.next && g.from.length === 2 ? " pair" : ""}`} key={g.next?.id ?? "last"}>
              {g.from.map((m) => (
                <Match key={m.id} m={m} data={data} songs={songs} />
              ))}
              {wait && (
                <p className="br-wait">
                  <span>이기면 {next}에서</span> <Name song={wait} />
                </p>
              )}
            </div>
          );
        })}
      {r === 0 && byes(data) > 0 && <p className="muted small">{byes(data)}곡은 겨루지 않고 바로 {next}에 올라가요</p>}
    </div>
  );
}
