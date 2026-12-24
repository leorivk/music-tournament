import { Component, useState, type ReactNode } from "react";
import { retryNow, useLost, useSlow } from "../net";
import { LineFigure } from "./LineFigure";
import "./states.css";

// 비었을 때, 늦을 때, 안 될 때의 화면. 어느 것이나 무슨 일인지 한 문장, 지금 할 일 하나만 둔다.

/** 화면 전체를 쓰는 안내: 그림, 무슨 일인지, 지금 할 일 하나 */
export function Notice({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  const text = (
    <>
      <h1>{title}</h1>
      {children && <p className="muted">{children}</p>}
      {action}
    </>
  );
  return (
    <LineFigure name="query" className="missing-figure" fallback={text}>
      <div className="missing-note">{text}</div>
    </LineFigure>
  );
}

/** 처음부터 불러오지 못했을 때. 다시 이어지면 저절로 열리고, 기다리기 싫으면 누른다 */
export function CannotOpen({ what, note = "연결되면 저절로 열려요. 계속 이러면 인터넷을 확인해 주세요" }: { what: string; note?: string }) {
  return (
    <Notice title={what} action={<RetryButton primary />}>
      {note}
    </Notice>
  );
}

export function RetryButton({ primary }: { primary?: boolean }) {
  const [trying, setTrying] = useState(false);
  return (
    <button
      type="button"
      className={primary ? "primary" : ""}
      disabled={trying}
      onClick={() => {
        setTrying(true);
        window.setTimeout(() => setTrying(false), 1500);
        retryNow();
      }}
    >
      {trying ? "다시 불러오는 중…" : "다시 불러오기"}
    </button>
  );
}

/** 보던 화면은 그대로 두고 위에 뜨는 알림 */
export function LostBar() {
  const lost = useLost();
  const [trying, setTrying] = useState(false);
  if (!lost) return null;
  return (
    <div className="lost" role="status">
      <span>연결이 끊겼어요</span>
      <button
        type="button"
        className="link"
        disabled={trying}
        onClick={() => {
          setTrying(true);
          window.setTimeout(() => setTrying(false), 1500);
          retryNow();
        }}
      >
        {trying ? "연결하는 중…" : "다시 연결하기"}
      </button>
    </div>
  );
}

/** 뼈대 화면이 오래 떠 있을 때만 나오는 한마디 */
export function SlowNote() {
  const slow = useSlow(true, 4000);
  return (
    <p className="slow-note muted" role="status">
      {slow && "평소보다 오래 걸려요. 조금만 기다려 주세요"}
    </p>
  );
}

/** 화면을 그리다 멈췄거나 화면 조각을 못 받았을 때. 하얀 화면 대신 다시 여는 버튼을 준다 */
export class Boundary extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <main className="page narrow">
        <div className="missing-note plain">
          <h1>화면을 열지 못했어요</h1>
          <p className="muted">방과 곡은 그대로 있어요. 다시 열면 이어서 볼 수 있어요</p>
          <button type="button" className="primary" onClick={() => location.reload()}>
            다시 열기
          </button>
        </div>
      </main>
    );
  }
}
