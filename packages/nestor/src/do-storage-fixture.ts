import type { DatabaseSync } from "node:sqlite";

import { Schema } from "effect";

import type { DurableObjectSqlStorage } from "./store.ts";

const PageSizeRowSchema = Schema.Struct({ size: Schema.Number });
// BOUNDARY: Decode SQLite page-size pragma row in the DO storage test adapter.
const decodePageSize = Schema.decodeUnknownSync(PageSizeRowSchema);

export function createDurableObjectStorageAdapter(
  db: DatabaseSync
): DurableObjectSqlStorage {
  return {
    sql: {
      get databaseSize(): number {
        const [row] = db
          .prepare(
            "SELECT page_count * page_size AS size FROM pragma_page_count(), pragma_page_size()"
          )
          .all();
        return row === undefined ? 0 : decodePageSize(row).size;
      },
      exec(query: string, ...bindings: readonly (string | number | null)[]) {
        if (bindings.length === 0) {
          const upper = query.trimStart().toUpperCase();
          if (upper.startsWith("SELECT") || upper.includes("RETURNING")) {
            const rows = db.prepare(query).all();
            return { toArray: () => rows };
          }
          db.exec(query);
          return { toArray: () => [] };
        }
        const rows = db.prepare(query).all(...bindings);
        return { toArray: () => rows };
      },
    },
    transactionSync<T>(closure: () => T): T {
      db.exec("BEGIN IMMEDIATE");
      let committed = false;
      try {
        const value = closure();
        db.exec("COMMIT");
        committed = true;
        return value;
      } finally {
        if (!committed) {
          db.exec("ROLLBACK");
        }
      }
    },
  };
}
