import type { DatabaseSync } from "node:sqlite";
import pg from "pg";

export type Row = Record<string, unknown>;

export interface Stmt {
  run(...args: unknown[]): Promise<{ changes: number }>;
  get(...args: unknown[]): Promise<Row | undefined>;
  all(...args: unknown[]): Promise<Row[]>;
}

export interface Db {
  readonly kind: "sqlite" | "postgres";
  prepare(sql: string): Stmt;
  exec(sql: string): Promise<void>;
  /** Runs fn inside one transaction; commits on resolve, rolls back on throw. */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  /** Resolves once the schema is ready; rejects if the database is unreachable. */
  whenReady(): Promise<void>;
}

function loadSqlite(): typeof import("node:sqlite") {
  const mod = process.getBuiltinModule?.("node:sqlite") as typeof import("node:sqlite") | undefined;
  if (!mod) throw new Error("node:sqlite is not available in this Node.js version; set DATABASE_URL to use Postgres.");
  return mod;
}

/** SQLite via node:sqlite. Statements run synchronously; a transaction holds a lock so other callers wait. */
export class SqliteDb implements Db {
  readonly kind = "sqlite" as const;
  private lock: Promise<void> | null = null;

  constructor(readonly raw: DatabaseSync, private readonly inTx = false) {}

  static open(path: string): SqliteDb {
    const { DatabaseSync: Ctor } = loadSqlite();
    return new SqliteDb(new Ctor(path));
  }

  private async idle() {
    while (!this.inTx && this.lock) await this.lock;
  }

  prepare(sql: string): Stmt {
    const raw = this.raw;
    const self = this;
    return {
      async run(...args) {
        await self.idle();
        const r = raw.prepare(sql).run(...(args as never[]));
        return { changes: Number(r.changes) };
      },
      async get(...args) {
        await self.idle();
        return raw.prepare(sql).get(...(args as never[])) as Row | undefined;
      },
      async all(...args) {
        await self.idle();
        return raw.prepare(sql).all(...(args as never[])) as Row[];
      },
    };
  }

  async exec(sql: string) {
    await this.idle();
    this.raw.exec(sql);
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    if (this.inTx) return fn(this);
    while (this.lock) await this.lock;
    let release!: () => void;
    this.lock = new Promise<void>((r) => { release = r; });
    try {
      this.raw.exec("BEGIN");
      try {
        const out = await fn(new SqliteDb(this.raw, true));
        this.raw.exec("COMMIT");
        return out;
      } catch (e) {
        this.raw.exec("ROLLBACK");
        throw e;
      }
    } finally {
      this.lock = null;
      release();
    }
  }

  async close() {
    this.raw.close();
  }

  async whenReady() {}
}

const toPg = (sql: string) => {
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
};

type Queryable = Pick<pg.Pool, "query">;

class PgStmt implements Stmt {
  constructor(private readonly q: () => Promise<Queryable>, private readonly sql: string) {}
  private async exec(args: unknown[]) {
    return (await this.q()).query(toPg(this.sql), args as unknown[]);
  }
  async run(...args: unknown[]) {
    const r = await this.exec(args);
    return { changes: r.rowCount ?? 0 };
  }
  async get(...args: unknown[]) {
    return (await this.exec(args)).rows[0] as Row | undefined;
  }
  async all(...args: unknown[]) {
    return (await this.exec(args)).rows as Row[];
  }
}

export interface PgOptions {
  /** Isolated schema (used by tests). Not supported through a pooled Neon endpoint. */
  schema?: string;
  max?: number;
}

/** Postgres via node-postgres (Neon pooled endpoint: ?sslmode=require). Schema is created on first use. */
export class PgDb implements Db {
  readonly kind = "postgres" as const;
  private readonly pool: pg.Pool | null;
  private readonly client: pg.PoolClient | null;
  private readonly ready: Promise<void>;

  private constructor(pool: pg.Pool | null, client: pg.PoolClient | null, ready: Promise<void>) {
    this.pool = pool;
    this.client = client;
    this.ready = ready;
  }

  static open(url: string, migrations: readonly { version: number; sql: string }[], opts: PgOptions = {}): PgDb {
    const types = {
      getTypeParser: ((oid: number, format?: "text" | "binary") =>
        oid === 20 ? (v: string) => Number(v) : pg.types.getTypeParser(oid, format as "text")) as typeof pg.types.getTypeParser,
    };
    const base = { connectionString: url, types, connectionTimeoutMillis: 30_000, idleTimeoutMillis: 10_000, max: opts.max ?? 5 };
    const pool = new pg.Pool(opts.schema ? { ...base, options: `-c search_path=${opts.schema}` } : base);
    pool.on("error", (e) => console.error("[proofgate] postgres pool error:", e.message));
    const ready = (async () => {
      if (opts.schema) {
        const admin = new pg.Pool({ connectionString: url, max: 1 });
        try {
          await admin.query(`CREATE SCHEMA IF NOT EXISTS "${opts.schema.replace(/"/g, "")}"`);
        } finally {
          await admin.end();
        }
      }
      await runMigrations(pool, migrations);
    })();
    ready.catch(() => undefined);
    return new PgDb(pool, null, ready);
  }

  private async target(): Promise<Queryable> {
    await this.ready;
    return (this.client ?? this.pool)!;
  }

  prepare(sql: string): Stmt {
    return new PgStmt(() => this.target(), sql);
  }

  async exec(sql: string) {
    await (await this.target()).query(sql);
  }

  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    if (this.client) return fn(this);
    await this.ready;
    const client = await this.pool!.connect();
    try {
      await client.query("BEGIN");
      try {
        const out = await fn(new PgDb(null, client, this.ready));
        await client.query("COMMIT");
        return out;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw e;
      }
    } finally {
      client.release();
    }
  }

  async close() {
    await this.ready.catch(() => undefined);
    await this.pool?.end();
  }

  async whenReady() {
    await this.ready;
  }
}

async function runMigrations(pool: pg.Pool, migrations: readonly { version: number; sql: string }[]) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(727274001)");
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at BIGINT NOT NULL)");
    const done = new Set((await client.query("SELECT version FROM schema_migrations")).rows.map((r) => Number(r.version)));
    for (const m of migrations) {
      if (done.has(m.version)) continue;
      await client.query(m.sql);
      await client.query("INSERT INTO schema_migrations (version, applied_at) VALUES ($1, $2)", [m.version, Date.now()]);
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}
