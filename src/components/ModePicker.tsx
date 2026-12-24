import type { RoomMode } from "../../shared/types";

const MODES: { mode: RoomMode; name: string; note: string }[] = [
  { mode: "tournament", name: "토너먼트", note: "미리 모은 곡을 두 곡씩 겨뤄 1등 한 곡을 뽑아요. 올라간 곡은 여러 번 들어요." },
  { mode: "theme", name: "주제 음감회", note: "주제가 나올 때마다 한 곡씩 내요. 모든 곡을 한 번씩만 듣고 폰으로 점수를 매겨요." },
];

/** 새 방을 만들 때 진행 방식을 고른다. 만든 뒤에는 바꾸지 않는다. */
export function ModePicker({ value, onChange }: { value: RoomMode; onChange: (m: RoomMode) => void }) {
  return (
    <fieldset className="modes">
      <legend>
        진행 방식 <span className="muted">만든 뒤에는 바꿀 수 없어요</span>
      </legend>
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
