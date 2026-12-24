// 미리보기 브랜치 전용. 화면 가장자리의 작은 손잡이: 다른 장면, 연결 상태 바꿔 보기
import { flag } from "./server";
export function mountBar() {
  if (window.top !== window) return;
  const d = document.createElement("details");
  d.style.cssText = "position:fixed;right:0;top:38%;z-index:9999;font:600 13px/1.4 Pretendard,system-ui;color:#fff;background:#2b2b5e;border-radius:10px 0 0 10px;max-width:220px";
  const nets = [["", "정상"], ["slow", "느림"], ["offline", "끊김"], ["error", "서버 오류"]];
  d.innerHTML = `<summary style="list-style:none;cursor:pointer;padding:10px 6px;writing-mode:vertical-rl">미리보기</summary>
  <div style="padding:4px 14px 14px;display:grid;gap:8px"><a href="/start.html" style="color:#fff">다른 장면 고르기</a>
  <label>연결 <select data-k="net" style="font:inherit;color:#000;background:#fff;border-radius:6px;padding:4px">${nets.map(([v, t]) => `<option value="${v}"${flag("net") === v ? " selected" : ""}>${t}</option>`).join("")}</select></label>
  <label><input type="checkbox" data-k="pause"${flag("pause") ? " checked" : ""}> 친구들 멈추기</label></div>`;
  d.addEventListener("toggle", () => ((d.querySelector("summary") as HTMLElement).style.writingMode = d.open ? "horizontal-tb" : "vertical-rl"));
  d.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement;
    const v = t.type === "checkbox" ? (t.checked ? "1" : "") : t.value;
    if (v) localStorage.setItem(`pv:${t.dataset.k}`, v);
    else localStorage.removeItem(`pv:${t.dataset.k}`);
  });
  document.body.append(d);
}
