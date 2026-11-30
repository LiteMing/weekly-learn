import { DatabaseSync, type SQLInputValue } from "node:sqlite";

/** The D1 operations used by our handlers, backed by one local SQLite connection. */
export class SqliteDatabase {
  readonly native: DatabaseSync;
  constructor(path: string) {
    this.native = new DatabaseSync(path);
    this.native.exec(
      "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;",
    );
  }
  prepare(sql: string) {
    return new SqliteStatement(this, sql);
  }
  async batch<T = Record<string, unknown>>(statements: SqliteStatement[]) {
    return this.transaction(() =>
      statements.map((statement) => {
        if (statement.db !== this)
          throw new Error("Cannot batch different databases");
        return statement.execute<T>();
      }),
    );
  }
  transaction<T>(work: () => T): T {
    // No await inside this scope: other requests cannot interleave a transaction.
    this.native.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.native.exec("COMMIT");
      return result;
    } catch (error) {
      this.native.exec("ROLLBACK");
      throw error;
    }
  }
  asD1(): D1Database {
    return this as unknown as D1Database;
  }
  close() {
    this.native.close();
  }
}

class SqliteStatement {
  constructor(
    readonly db: SqliteDatabase,
    private sql: string,
    private values: SQLInputValue[] = [],
  ) {}
  bind(...values: SQLInputValue[]) {
    return new SqliteStatement(this.db, this.sql, values);
  }
  execute<T = Record<string, unknown>>() {
    const statement = this.db.native.prepare(this.sql);
    let results: T[] = [];
    let changes = 0;
    let lastRowId = 0;
    if (statement.columns().length) {
      results = statement.all(...this.values).map((row) => ({ ...row })) as T[];
    } else {
      const result = statement.run(...this.values);
      changes = Number(result.changes);
      lastRowId = Number(result.lastInsertRowid);
    }
    return {
      success: true,
      results,
      meta: { changes, last_row_id: lastRowId },
    };
  }
  async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
    const row = this.execute<Record<string, unknown>>().results[0];
    return (row ? (column ? row[column] : row) : null) as T | null;
  }
  async all<T = Record<string, unknown>>() {
    return this.execute<T>();
  }
  async run<T = Record<string, unknown>>() {
    return this.execute<T>();
  }
}
