declare module "sql.js" {
  interface Statement { bind(v?: never): boolean; step(): boolean; getAsObject(): Record<string, unknown>; free(): void }
  interface Database { prepare(q: string): Statement; run(q: string): void; exec(q: string): { values: unknown[][] }[]; export(): Uint8Array; close(): void; getRowsModified(): number }
  const init: (o: { locateFile: (f: string) => string }) => Promise<{ Database: new (b?: Uint8Array) => Database }>;
  export default init;
}
declare module "*.wasm?url" { const u: string; export default u }
