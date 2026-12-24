import type { RoomMode } from "../../shared/types";
import { THEME_NAME } from "../../shared/theme";

export const MODE_NAME: Record<RoomMode, string> = { tournament: "토너먼트", theme: THEME_NAME };
const MODES: { mode: RoomMode; note: string }[] = [
  { mode: "tournament", note: "두 곡씩 겨뤄서 1등 한 곡을 뽑아요" },
  { mode: "theme", note: "주제마다 한 곡씩 내고, 들으면서 점수를 매겨요" },
];

/** 새 방을 만들 때 진행 방식을 고른다. 처음엔 아무것도 골라 두지 않는다. 만든 뒤에는 바꾸지 않는다. */
export function ModePicker({ value, onChange, missing }: { value: RoomMode | null; onChange: (m: RoomMode) => void; missing: boolean }) {
  return (
    <fieldset className={`modes${missing ? " missing" : ""}`} aria-describedby={missing ? "mode-missing" : undefined}>
      <legend>
        어떻게 진행할까요? <span className="muted">만든 뒤에는 못 바꿔요</span>
      </legend>
      {MODES.map((m) => (
        <label key={m.mode} className={`mode${value === m.mode ? " on" : ""}`}>
          <input type="radio" name="room-mode" value={m.mode} checked={value === m.mode} onChange={() => onChange(m.mode)} />
          <span className="mode-text">
            <span className="mode-name">{MODE_NAME[m.mode]}</span>
            <span className="mode-note">{m.note}</span>
          </span>
        </label>
      ))}
      {missing && (
        <p className="error" id="mode-missing" role="alert">
          둘 중 하나를 골라 주세요
        </p>
      )}
    </fieldset>
  );
}

/** 고르지 않고 만들기를 눌렀을 때: 첫 칸으로 데려간다 */
export const focusModes = (form: HTMLElement) => form.querySelector<HTMLInputElement>('input[name="room-mode"]')?.focus();
