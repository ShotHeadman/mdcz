import Database from "better-sqlite3";
import { type BetterSQLite3Database, drizzle } from "drizzle-orm/better-sqlite3";

import { schema } from "./schema";

export interface PersistenceDatabaseConfig {
  path: string;
  readonly?: boolean;
  /**
   * Optional explicit path to the better_sqlite3.node native binding.
   * Used by the Electron main process to load an Electron-ABI prebuilt
   * binary kept separate from the hoisted Node-ABI copy in node_modules.
   */
  nativeBinding?: string;
  /** Runs on every write to the library's movies, files, assets or ignored issues, possibly many times in a row. */
  onLibraryChange?: () => void;
}

export interface PersistenceDatabase {
  sqlite: Database.Database;
  db: BetterSQLite3Database<typeof schema>;
  libraryChanged(...entryIds: readonly string[]): void;
  /** Grows with every library write; a movie's own is that of its last write, so a reader rereads only what changed. */
  libraryRevision(entryId?: string): number;
  close(): void;
}

export const createPersistenceDatabase = (config: PersistenceDatabaseConfig): PersistenceDatabase => {
  const sqlite = new Database(config.path, {
    readonly: config.readonly ?? false,
    ...(config.nativeBinding ? { nativeBinding: config.nativeBinding } : {}),
  });
  try {
    if (!config.readonly) {
      const mode = sqlite.pragma("journal_mode = WAL", { simple: true });
      if (config.path !== ":memory:" && mode !== "wal") throw new Error(`SQLite WAL is unavailable: ${config.path}`);
    }
    sqlite.pragma("foreign_keys = ON");
    sqlite.pragma("busy_timeout = 5000");
    sqlite.pragma("synchronous = FULL");
    let libraryRevision = 0;
    const entryRevisions = new Map<string, number>();
    return {
      sqlite,
      db: drizzle(sqlite, { schema }),
      libraryChanged: (...entryIds) => {
        libraryRevision += 1;
        for (const id of entryIds) entryRevisions.set(id, libraryRevision);
        config.onLibraryChange?.();
      },
      libraryRevision: (entryId) => (entryId === undefined ? libraryRevision : (entryRevisions.get(entryId) ?? 0)),
      close: () => sqlite.close(),
    };
  } catch (error) {
    sqlite.close();
    throw error;
  }
};
