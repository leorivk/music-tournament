import { useEffect, useRef, useState, type ButtonHTMLAttributes, type MouseEvent } from "react";
import "./ui.css";

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick"> & { onClick: (e: MouseEvent<HTMLButtonElement>) => unknown };

/** 누르면 일이 끝날 때까지 그 버튼이 도는 표시로 바뀐다. 너비는 그대로고, 두 번 눌러도 한 번만 한다 */
export function Go({ onClick, children, disabled, className = "", ...rest }: Props) {
  const [going, setGoing] = useState(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  return (
    <button
      {...rest}
      type="button"
      className={`go ${className}`}
      disabled={disabled && !going}
      aria-busy={going}
      onClick={async (e) => {
        if (going) return;
        const work = onClick(e);
        if (!(work instanceof Promise)) return;
        setGoing(true);
        try {
          await work;
        } finally {
          if (here.current) setGoing(false);
        }
      }}
    >
      <span className="go-label">{children}</span>
    </button>
  );
}
