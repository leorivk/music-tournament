import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PreviewBar } from "./preview/mock";
import App from "./App";
import "./styles.css";
import "./theme.css";

// 새 버전이 올라간 직후에는 예전 화면이 찾는 조각 파일이 없어서 빈 화면이 된다. 한 번 새로 불러온다
window.addEventListener("vite:preloadError", () => {
  const last = Number(sessionStorage.getItem("mt:reloaded") ?? 0);
  if (Date.now() - last < 20_000) return;
  sessionStorage.setItem("mt:reloaded", String(Date.now()));
  location.reload();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PreviewBar />
    <App />
  </StrictMode>,
);
