import { useEffect, useRef, useState } from "react";

type Props = {
  name: "query" | "riffle" | "slow" | "turntable";
  className: string;
  /** 그림을 못 받았을 때 대신 보여 줄 것. 없으면 아래 글만 남는다 */
  fallback: React.ReactNode;
  children?: React.ReactNode;
};

/**
 * 마우스를 따라 움직이는 선 그림(Hairline). 장식이라 화면 낭독기와 Tab 순서에서는 뺀다.
 * 움직임 줄이기 설정이면 라이브러리가 알아서 멈춰 둔다. 색은 CSS의 --hairline-* 로 정하고,
 * --hairline-plate는 그림 뒤 배경색과 같아야 한다.
 */
export function LineFigure({ name, className, fallback, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let gone = false;
    let figure: { destroy(): void } | undefined;
    import("../figures")
      .then((figures) => {
        if (gone || !box.current) return;
        figure = figures[name](box.current, { theme: "dark", intensity: 0.5, play: true });
        box.current.removeAttribute("tabindex"); // 카드 상자는 그대로 두면 Tab이 한 번 걸린다
      })
      .catch(() => {
        if (!gone) setFailed(true);
      });
    return () => {
      gone = true;
      figure?.destroy();
    };
  }, [name]);

  if (failed) return <>{fallback ?? children}</>;
  return (
    <>
      <div className={`line-figure ${className}`} aria-hidden>
        <div ref={box} />
      </div>
      {children}
    </>
  );
}
