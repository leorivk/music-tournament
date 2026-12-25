import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { fmtTime } from "../api";

/** 곡 전체를 한 줄로 두고, 듣는 만큼의 창을 끌어 어디부터 들을지 정한다. 놓으면 거기부터 나온다 */
export function StartBar({ title, start, clip, duration, heard, playing, disabled, onMove, onPick }: {
  title: string;
  start: number;
  /** 듣는 시간(초). 0이면 끝까지 */
  clip: number;
  /** 곡 전체 길이(초) */
  duration: number;
  /** 창에서 들은 만큼(0~1) */
  heard: number;
  playing: boolean;
  disabled?: boolean;
  /** 끄는 동안의 시작 지점. 놓거나 그만두면 null */
  onMove: (at: number | null) => void;
  onPick: (at: number) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const grab = useRef<{ id: number; x: number; from: number | null; moved: boolean } | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const keyTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(keyTimer.current), []);

  const len = clip > 0 ? Math.min(clip, duration) : 0;
  const max = Math.max(0, Math.floor(duration - (len || 5)));
  const now = at ?? start;
  const width = Math.min(len || duration - now, duration - now);
  const still = disabled || max < 1;
  const clamp = (s: number) => Math.min(max, Math.max(0, Math.round(s)));
  const show = (s: number | null) => (setAt(s), onMove(s));

  const seconds = (e: PointerEvent) => {
    const r = bar.current!.getBoundingClientRect();
    return ((e.clientX - r.left) / r.width) * duration;
  };
  // 창을 잡았으면 잡은 자리를 지키고, 창 밖을 눌렀으면 거기가 창 가운데가 된다(끝까지 들을 때는 시작 지점)
  const target = (e: PointerEvent) => clamp(seconds(e) - (grab.current!.from ?? len / 2));

  function down(e: PointerEvent) {
    if (still || e.button !== 0 || grab.current) return;
    window.clearTimeout(keyTimer.current);
    const s = seconds(e) - now;
    // 창이 좁아도 손가락으로 잡히게 양옆을 조금 넓혀 준다
    const pad = Math.max(0, (44 / bar.current!.clientWidth) * duration - width) / 2;
    const inside = s >= -pad && s <= (len ? width + pad : pad || 0);
    grab.current = { id: e.pointerId, x: e.clientX, from: inside ? s : null, moved: false };
    bar.current!.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    const g = grab.current;
    if (!g || g.id !== e.pointerId) return;
    if (!g.moved && Math.abs(e.clientX - g.x) < 4) return;
    g.moved = true;
    show(target(e));
  }
  function up(e: PointerEvent) {
    const g = grab.current;
    if (!g || g.id !== e.pointerId) return;
    const to = g.moved || g.from === null ? target(e) : start;
    grab.current = null;
    show(null);
    if (to !== start) onPick(to);
  }
  // 위아래로 넘기려던 것이면 원래대로 둔다
  function stop() {
    if (!grab.current) return;
    grab.current = null;
    show(null);
  }
  // 화살표로 옮기다가 잠깐 멈추면 거기부터 튼다
  function key(e: KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10, Home: -duration, End: duration }[e.key];
    if (!step || still || e.metaKey || e.ctrlKey || e.altKey) return;
    // 진행 화면의 화살표(곡 고르기)로 넘어가지 않게
    e.preventDefault();
    e.stopPropagation();
    const to = clamp(now + step);
    show(to);
    window.clearTimeout(keyTimer.current);
    keyTimer.current = window.setTimeout(() => {
      show(null);
      if (to !== start) onPick(to);
    }, 600);
  }

  return (
    <div
      ref={bar}
      className={`start-bar${playing ? " on" : ""}${at !== null ? " moving" : ""}${still ? " still" : ""}`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      // 마우스로 옮긴 뒤 누르는 화살표가 곡 고르기로 가게, 포커스는 자판으로만 받는다
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="start-line" />
      <div
        className="start-window"
        role="slider"
        tabIndex={still ? -1 : 0}
        aria-label={`${title} 시작 지점`}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={now}
        aria-valuetext={now ? `${fmtTime(now)}부터` : "처음부터"}
        aria-disabled={still || undefined}
        onKeyDown={key}
        style={{ left: `${(now / duration) * 100}%`, width: `${(width / duration) * 100}%` }}
      >
        <div className="start-heard" style={{ width: `${at === null ? heard * 100 : 0}%` }} />
      </div>
      <span className="start-ends" aria-hidden>
        <span>0:00</span>
        <span>{fmtTime(duration)}</span>
      </span>
    </div>
  );
}
