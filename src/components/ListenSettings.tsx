import { useEffect, useState } from "react";
import type { RoomState, Song } from "../../shared/types";
import { fmtTime, parseTimeInput } from "../api";
import type { Act, Flash } from "../pages/Room";
import { Go } from "./Go";

type Props = { state: RoomState; act: Act; busy: boolean; flash: Flash };

/** 지금 겨루는 두 곡. 시작 위치는 유튜브 곡에만 있다 */
function facing(state: RoomState): Song[] {
  const m = state.bracket?.matches.find((x) => x.id === state.bracket!.currentMatchId);
  return [m?.a, m?.b].flatMap((id) => (state.songs ?? []).find((s) => s.id === id) ?? []).filter((s) => s.platform === "youtube");
}

/** 토너먼트를 진행하면서 바꾸는 것: 곡마다 어디부터 틀지, 그리고 방 전체의 듣는 시간. only를 주면 그 곡의 시작 위치만 */
export function ListenSettings({ only, ...props }: Props & { only?: string }) {
  const songs = facing(props.state).filter((s) => !only || s.id === only);
  return (
    <div className="listen-settings">
      {songs.map((s) => (
        <StartTime key={s.id} song={s} {...props} />
      ))}
      {!only && <ClipTime {...props} />}
    </div>
  );
}

function StartTime({ song, act, busy, flash }: Props & { song: Song }) {
  const now = song.startSeconds ? fmtTime(song.startSeconds) : "";
  const [text, setText] = useState(now);
  const [left, setLeft] = useState(false);
  useEffect(() => setText(now), [now]);
  const at = parseTimeInput(text);
  const error = at === null ? "분:초로 적어 주세요. 예: 1:30" : song.durationSeconds && at >= song.durationSeconds ? `곡 길이(${fmtTime(song.durationSeconds)})보다 앞이어야 해요` : "";
  const changed = at !== song.startSeconds;
  const id = `start-${song.id}`;
  async function save() {
    if (error) return setLeft(true);
    if (!changed || busy) return;
    if (await act(`/entries/${song.id}`, { startSeconds: at }, "PATCH")) flash(at ? `이제 ${fmtTime(at)}부터 나와요` : "이제 처음부터 나와요");
  }
  return (
    <form
      className="start-field"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label htmlFor={id}>
        <span className="ellipsis">{song.title}</span> <span className="nowrap">시작 위치</span>
      </label>
      <div className="row">
        <input
          id={id}
          className={`time-input${error && left ? " invalid" : ""}`}
          value={text}
          onChange={(e) => (setText(e.target.value), setLeft(false))}
          onBlur={() => setLeft(true)}
          placeholder="0:00"
          inputMode="numeric"
          autoComplete="off"
          aria-invalid={!!error && left}
          aria-describedby={`${id}-help`}
        />
        <span>부터</span>
        <Go className={changed && !error ? "primary" : ""} disabled={busy || !changed || !!error} onClick={save}>
          바꾸기
        </Go>
      </div>
      <p id={`${id}-help`} className={error && left ? "error small" : "hint"}>
        {(left && error) || (song.startSeconds ? `지금은 ${now}부터 나와요. 비우면 처음부터 나와요` : "지금은 처음부터 나와요")}
      </p>
    </form>
  );
}

export function ClipTime({ state, act, busy }: Pick<Props, "state" | "act" | "busy">) {
  return (
    <label>
      곡당 듣는 시간
      <select value={state.room.clipSeconds} disabled={busy} onChange={(e) => act("", { clipSeconds: Number(e.target.value) }, "PATCH")}>
        {(state.theme ? [30, 45, 60, 90, 120] : [15, 30, 45, 60]).map((n) => (
          <option key={n} value={n}>
            {n}초
          </option>
        ))}
        <option value={0}>끝까지</option>
      </select>
    </label>
  );
}
