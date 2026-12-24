import type { RoomMode } from "../../shared/types";

const MODES: { mode: RoomMode; name: string; note: string }[] = [
  { mode: "tournament", name: "토너먼트", note: "두 곡씩 붙여서 마지막 한 곡을 뽑아요." },
  { mode: "theme", name: "주제 음감회", note: "주제마다 한 곡씩 골라 같이 듣고 점수를 매겨요." },
];

/** 새 방을 만들 때 진행 방식을 고른다. 만든 뒤에는 바꾸지 않는다. */
export function ModePicker({ value, onChange }: { value: RoomMode; onChange: (m: RoomMode) => void }) {
  return (
    <fieldset className="modes">
      <legend>진행 방식</legend>
      {MODES.map((m) => (
        <label key={m.mode} className={`mode${value === m.mode ? " on" : ""}`}>
          <input type="radio" name="room-mode" value={m.mode} checked={value === m.mode} onChange={() => onChange(m.mode)} />
          <span className="mode-text">
            <span className="mode-name">{m.name}</span>
            <span className="mode-note">{m.note}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
