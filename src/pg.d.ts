declare module 'pg' {
  export class Pool {
    constructor(options?: Record<string, unknown>);
    query(text: string, values?: unknown[]): Promise<{ rows: any[]; rowCount: number }>;
    connect(): Promise<{ query(text: string, values?: unknown[]): Promise<{ rows: any[]; rowCount: number }>; release(): void }>;
    on(event: string, listener: (err: unknown) => void): void;
    end(): Promise<void>;
  }
  const pg: { Pool: typeof Pool };
  export default pg;
}
