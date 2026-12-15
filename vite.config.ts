import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// 화면(React)은 Vite가 dist/로 빌드하고, 워커(wrangler)가 그 파일과 /api를 같이 서비스한다.
// `npm run dev:web`으로 화면만 띄울 때는 /api 요청을 로컬 워커(8787)로 넘긴다.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: { "/api": "http://localhost:8787" },
  },
});
