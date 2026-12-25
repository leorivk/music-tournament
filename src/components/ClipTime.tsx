import type { RoomState } from "../../shared/types";
import type { Act } from "../pages/Room";

/** 방 전체에 똑같이 적용되는, 곡당 듣는 시간. 어디부터 들을지는 진행 화면에서 곡마다 끌어서 정한다 */
export function ClipTime({ state, act, busy }: { state: RoomState; act: Act; busy: boolean }) {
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
