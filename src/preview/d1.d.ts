// 미리보기 전용. 화면 쪽 타입 검사에서 worker/theme.ts를 읽을 때만 쓴다
interface D1Stmt {
  bind(...v: unknown[]): D1Stmt;
  first<T = unknown>(): Promise<T | null>;
  run(): Promise<{ meta: { changes: number } }>;
}
interface D1Database {
  prepare(sql: string): D1Stmt;
  batch(s: D1Stmt[]): Promise<{ meta: { changes: number } }[]>;
}
