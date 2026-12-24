// 미리보기 브랜치 전용 워커. 화면 파일만 내보내고 DB는 읽지도 쓰지도 않는다. main에 합치지 않는다.
export default {
  async fetch(request: Request, env: { ASSETS: Fetcher }): Promise<Response> {
    if (new URL(request.url).pathname.startsWith("/api/")) return new Response('{"error":"미리보기에는 서버가 없어요."}', { status: 404, headers: { "content-type": "application/json" } });
    return env.ASSETS.fetch(request);
  },
};
