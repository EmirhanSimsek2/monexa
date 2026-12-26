import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

const MIGRATIONS = fileURLToPath(new URL('../../migrations', import.meta.url).href);

class Statement {
  constructor(
    private readonly db: DatabaseSync,
    private readonly sql: string,
    private readonly values: SQLInputValue[] = []
  ) {}

  bind(...values: unknown[]): Statement {
    // D1 refuses `undefined` too
    if (values.includes(undefined)) throw new Error('D1_TYPE_ERROR: undefined cannot be bound');
    return new Statement(this.db, this.sql, values as SQLInputValue[]);
  }

  run() {
    const results = this.db.prepare(this.sql).all(...this.values).map((row) => ({ ...row }));
    return { success: true as const, results };
  }

  async all() {
    return this.run();
  }

  async first(column?: string) {
    const row = this.run().results[0] as Record<string, unknown> | undefined;
    if (!row) return null;
    return column ? row[column] : row;
  }
}

/**
 * The part of D1 the Worker uses, on an SQLite database in memory with the real migrations. A batch is one transaction,
 * as on D1. Its limits (CPU time, sizes, bound values) are not simulated.
 */
export function createFakeD1(): D1Database {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort()) {
    db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
  }
  const fake = {
    prepare: (sql: string) => new Statement(db, sql),
    batch: async (statements: Statement[]) => {
      db.exec('BEGIN');
      try {
        const results = statements.map((statement) => statement.run());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return fake as unknown as D1Database;
}
