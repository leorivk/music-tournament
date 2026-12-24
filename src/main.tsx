import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PreviewBar } from "./preview/mock";
import App from "./App";
import "./styles.css";
import "./theme.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PreviewBar />
    <App />
  </StrictMode>,
);
