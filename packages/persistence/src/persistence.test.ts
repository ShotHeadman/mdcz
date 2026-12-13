import { cp, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createMediaRoot } from "@mdcz/media-store";
import { NotFoundError } from "@mdcz/shared/error";
import { afterEach, describe, expect, it } from "vitest";
import { createTempDirectory } from "../../../tests/harness/tempDirectory";

import { createPersistenceDatabase, type PersistenceDatabase } from "./database";
import { persistenceErrorCodes } from "./errors";
import { LibraryRepository, selectRepresentativeFile } from "./libraryRepository";
import { MediaRootRepository } from "./mediaRootRepository";
import { defaultMigrationsFolder, runMigrations } from "./migrate";
import { PendingRepository } from "./pendingRepository";
import { ScanTaskRepository } from "./scanTaskRepository";
import { SiteResultRepository } from "./siteResultRepository";
import { createTestPersistenceDatabase } from "./testDatabase";

let database: PersistenceDatabase | undefined;

afterEach(() => {
  database?.close();
  database = undefined;
});

const addRoots = async (...ids: string[]): Promise<void> => {
  if (!database) throw new Error("Test database is not initialized");
  const roots = new MediaRootRepository(database);
  await Promise.all(ids.map((id) => roots.upsert(createMediaRoot({ id, displayName: id, hostPath: `/${id}` }))));
};

const readSchema = (target: PersistenceDatabase) =>
  target.sqlite
    .prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name")
    .all();

describe("Persistence migrations", () => {
  it("migrates isolated test databases with the package migration facade", () => {
    database = createTestPersistenceDatabase();

    const tables = database.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => (row as { name: string }).name);

    expect(tables).toContain("media_roots");
    expect(tables).toContain("scan_tasks");
    expect(tables).toContain("scan_task_events");
    expect(tables).toContain("scrape_runs");
    expect(tables).not.toContain("scrape_run_items");
    expect(tables).toContain("library_items");
    expect(tables).toContain("library_item_files");
    expect(tables).toContain("library_item_assets");
    expect(tables).toContain("__drizzle_migrations");

    const indexes = database.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name")
      .all()
      .map((row) => (row as { name: string }).name);
    expect(indexes).toEqual(
      expect.arrayContaining([
        "library_item_assets_item_idx",
        "library_item_assets_output_idx",
        "library_item_files_root_path_idx",
        "scan_results_task_root_path_idx",
        "scan_tasks_queue_idx",
        "scan_task_events_task_created_at_idx",
      ]),
    );
  });

  it("configures SQLite for bounded WAL concurrency", () => {
    database = createTestPersistenceDatabase();

    expect(database.sqlite.pragma("journal_mode", { simple: true })).toBe("memory");
    expect(database.sqlite.pragma("busy_timeout", { simple: true })).toBe(5000);
    expect(database.sqlite.pragma("synchronous", { simple: true })).toBe(2);
  });

  it("resets the legacy library index while preserving roots, scans, and scrape history", async () => {
    const migrations = await createTempDirectory("persistence-v011-migrations");
    try {
      await mkdir(join(migrations.path, "meta"), { recursive: true });
      await cp(join(defaultMigrationsFolder, "0000_initial.sql"), join(migrations.path, "0000_initial.sql"));
      const journal = JSON.parse(await readFile(join(defaultMigrationsFolder, "meta", "_journal.json"), "utf8")) as {
        entries: Array<{ idx: number }>;
      };
      await writeFile(
        join(migrations.path, "meta", "_journal.json"),
        JSON.stringify({ ...journal, entries: journal.entries.filter((entry) => entry.idx === 0) }),
      );

      database = createPersistenceDatabase({ path: ":memory:" });
      runMigrations(database, { migrationsFolder: migrations.path });
      const insertScanResult = database.sqlite.prepare(
        "INSERT INTO scan_results (task_id, root_id, relative_path, size, modified_at) VALUES (?, ?, ?, ?, ?)",
      );
      insertScanResult.run("task-1", "root-1", "ABC-001.mp4", 10, 100);
      insertScanResult.run("task-1", "root-1", "ABC-001.mp4", 20, 200);
      const insertRoot = database.sqlite.prepare(
        "INSERT INTO media_roots (id, display_name, host_path, root_type, enabled, deleted, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      );
      insertRoot.run("123e4567-e89b-12d3-a456-426614174000", "Legacy", "/legacy", "mounted-filesystem", 1, 0, 1, 1);
      insertRoot.run("path-deterministic", "Current", "/current", "mounted-filesystem", 1, 0, 1, 1);
      insertRoot.run("mdcz-metadata-output", "Metadata", "/metadata", "mounted-filesystem", 1, 0, 1, 1);
      database.sqlite
        .prepare(
          "INSERT INTO task_records (id, kind, root_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run("task-1", "scan", "root-1", "queued", 1, 1);
      database.sqlite
        .prepare(
          "INSERT INTO library_items (id, media_identity, crawler_data_json, source_task_id, scrape_output_id, title, number, actors_json, created_at, last_refreshed_at, hidden_from_recent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          "library-1",
          "ABC-001",
          '{"number":"ABC-001"}',
          "legacy-scrape-task",
          "legacy-scrape-output",
          "Legacy title",
          "ABC-001",
          '["Actor"]',
          10,
          11,
          null,
        );
      database.sqlite
        .prepare(
          "INSERT INTO library_item_files (id, item_id, root_id, root_relative_path, file_name, directory, size, modified_at, last_known_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          "library-1:primary",
          "library-1",
          "path-deterministic",
          "ABC-001/ABC-001.mp4",
          "ABC-001.mp4",
          "ABC-001",
          123,
          12,
          "ABC-001/ABC-001.mp4",
          10,
          11,
        );
      database.sqlite
        .prepare(
          "INSERT INTO library_item_assets (id, item_id, kind, uri, root_id, relative_path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run("asset-1", "library-1", "poster", "ABC-001/poster.jpg", "path-deterministic", "ABC-001/poster.jpg", 10);

      for (const name of [
        "0001_task_execution_and_media_root_identity.sql",
        "0002_legacy_012_bridge.sql",
        "0003_additive_roots_and_scan_tasks.sql",
      ]) {
        await cp(join(defaultMigrationsFolder, name), join(migrations.path, name));
      }
      await writeFile(
        join(migrations.path, "meta", "_journal.json"),
        JSON.stringify({ ...journal, entries: journal.entries.filter((entry) => entry.idx <= 3) }),
      );
      runMigrations(database, { migrationsFolder: migrations.path });
      database.sqlite.exec(`
        INSERT INTO scrape_runs (id, root_id, execution_mode, created_at)
        VALUES ('scrape-run-1', 'path-deterministic', 'single', 20);
        INSERT INTO scrape_run_items (id, run_id, ordinal, root_id, relative_path)
        VALUES ('scrape-item-1', 'scrape-run-1', 0, 'path-deterministic', 'ABC-001.mp4');
        INSERT INTO scrape_attempts (id, item_id, attempt, admitted_at)
        VALUES ('scrape-attempt-1', 'scrape-item-1', 1, 20);
        INSERT INTO scrape_item_outcomes (id, attempt_id, outcome, completed_at)
        VALUES ('scrape-outcome-1', 'scrape-attempt-1', 'success', 21);
      `);
      await cp(
        join(defaultMigrationsFolder, "0004_movie_file_model.sql"),
        join(migrations.path, "0004_movie_file_model.sql"),
      );
      await writeFile(
        join(migrations.path, "meta", "_journal.json"),
        JSON.stringify({ ...journal, entries: journal.entries.filter((entry) => entry.idx <= 4) }),
      );
      runMigrations(database, { migrationsFolder: migrations.path });
      runMigrations(database);
      expect(database.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'scrape_runs'").all()).toEqual([
        { name: "scrape_runs" },
      ]);
      expect(database.sqlite.prepare("SELECT count(*) AS count FROM __drizzle_migrations").get()).toEqual({
        count: 13,
      });

      expect(
        database.sqlite.prepare("SELECT task_id, root_id, relative_path, size, modified_at FROM scan_results").all(),
      ).toEqual([{ task_id: "task-1", root_id: "root-1", relative_path: "ABC-001.mp4", size: 20, modified_at: 200 }]);
      expect(() => insertScanResult.run("task-1", "root-1", "ABC-001.mp4", 30, null)).toThrow(
        /UNIQUE constraint failed/u,
      );
      expect(database.sqlite.prepare("SELECT id, root_id, status FROM scan_tasks WHERE id = ?").get("task-1")).toEqual({
        id: "task-1",
        root_id: "root-1",
        status: "queued",
      });
      expect(database.sqlite.prepare("SELECT id FROM media_roots ORDER BY id").all()).toEqual([
        { id: "123e4567-e89b-12d3-a456-426614174000" },
        { id: "mdcz-metadata-output" },
        { id: "path-deterministic" },
      ]);
      expect(
        database.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'scrape_item_outcomes'").all(),
      ).toEqual([]);
      expect(database.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'scrape_run_items'").all()).toEqual(
        [],
      );
      expect(database.sqlite.prepare("SELECT * FROM library_items").all()).toEqual([]);
      expect(database.sqlite.prepare("SELECT * FROM library_item_files").all()).toEqual([]);
      expect(database.sqlite.prepare("SELECT * FROM library_item_assets").all()).toEqual([]);
    } finally {
      await migrations.cleanup();
    }
  });

  it("upgrades a released v0.12 database through the compatibility bridge", async () => {
    const migrations = await createTempDirectory("persistence-v012-migrations");
    try {
      await mkdir(join(migrations.path, "meta"), { recursive: true });
      await Promise.all(
        ["0000_initial.sql", "0001_task_execution_and_media_root_identity.sql"].map((file) =>
          cp(join(defaultMigrationsFolder, file), join(migrations.path, file)),
        ),
      );
      const journal = JSON.parse(await readFile(join(defaultMigrationsFolder, "meta", "_journal.json"), "utf8")) as {
        entries: Array<{ idx: number }>;
      };
      await writeFile(
        join(migrations.path, "meta", "_journal.json"),
        JSON.stringify({ ...journal, entries: journal.entries.filter((entry) => entry.idx <= 1) }),
      );

      database = createPersistenceDatabase({ path: ":memory:" });
      runMigrations(database, { migrationsFolder: migrations.path });
      database.sqlite
        .prepare(
          "INSERT INTO media_roots (id, display_name, host_path, root_type, enabled, deleted, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run("root-1", "Media", "/media", "mounted-filesystem", 1, 0, 1, 1);
      database.sqlite
        .prepare(
          "INSERT INTO task_records (id, kind, root_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run("scan-1", "scan", "root-1", "completed", 2, 3);
      database.sqlite
        .prepare("INSERT INTO scan_results (task_id, root_id, relative_path, size, modified_at) VALUES (?, ?, ?, ?, ?)")
        .run("scan-1", "root-1", "movie.mp4", 20, 2);

      runMigrations(database);
      runMigrations(database);

      expect(database.sqlite.prepare("SELECT count(*) AS count FROM __drizzle_migrations").get()).toEqual({
        count: 13,
      });
      expect(database.sqlite.prepare("SELECT id, root_id, status FROM scan_tasks").all()).toEqual([
        { id: "scan-1", root_id: "root-1", status: "completed" },
      ]);
      expect(database.sqlite.prepare("SELECT task_id, root_id, relative_path, size FROM scan_results").all()).toEqual([
        { task_id: "scan-1", root_id: "root-1", relative_path: "movie.mp4", size: 20 },
      ]);
      expect(database.sqlite.prepare("PRAGMA integrity_check").pluck().all()).toEqual(["ok"]);
      expect(database.sqlite.prepare("PRAGMA foreign_key_check").all()).toEqual([]);

      const indexes = database.sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name")
        .pluck()
        .all();
      expect(indexes).toContain("scan_task_events_task_created_at_idx");
      expect(indexes).not.toContain("task_events_task_created_at_idx");

      const fresh = createTestPersistenceDatabase();
      try {
        expect(readSchema(database)).toEqual(readSchema(fresh));
      } finally {
        fresh.close();
      }
    } finally {
      await migrations.cleanup();
    }
  });

  it("accepts the released v0.15 migration record without replaying it", async () => {
    const migrations = await createTempDirectory("persistence-v015-migrations");
    try {
      await mkdir(join(migrations.path, "meta"), { recursive: true });
      await cp(join(defaultMigrationsFolder, "0000_initial.sql"), join(migrations.path, "0000_initial.sql"));
      await cp(
        join(defaultMigrationsFolder, "0003_additive_roots_and_scan_tasks.sql"),
        join(migrations.path, "0001_additive_roots_and_scan_tasks.sql"),
      );
      await writeFile(
        join(migrations.path, "meta", "_journal.json"),
        JSON.stringify({
          version: "7",
          dialect: "sqlite",
          entries: [
            { idx: 0, version: "7", when: 0, tag: "0000_initial", breakpoints: true },
            {
              idx: 1,
              version: "7",
              when: 1_787_875_200_000,
              tag: "0001_additive_roots_and_scan_tasks",
              breakpoints: true,
            },
          ],
        }),
      );

      database = createPersistenceDatabase({ path: ":memory:" });
      runMigrations(database, { migrationsFolder: migrations.path });
      runMigrations(database);

      expect(database.sqlite.prepare("SELECT count(*) AS count FROM __drizzle_migrations").get()).toEqual({
        count: 11,
      });
      const fresh = createTestPersistenceDatabase();
      try {
        expect(readSchema(database)).toEqual(readSchema(fresh));
      } finally {
        fresh.close();
      }
    } finally {
      await migrations.cleanup();
    }
  });
});

describe("MediaRootRepository", () => {
  it("persists and reads media roots through the facade", async () => {
    database = createTestPersistenceDatabase();
    const repository = new MediaRootRepository(database);
    const root = createMediaRoot({
      id: "root-1",
      displayName: "Movies",
      hostPath: "/mnt/media",
      now: new Date("2026-04-28T00:00:00.000Z"),
    });

    await repository.upsert(root);

    await expect(repository.get("root-1")).resolves.toEqual(root);
    await expect(repository.list()).resolves.toEqual([root]);
  });

  it("registers a nested root independently of its enclosing root", async () => {
    database = createTestPersistenceDatabase();
    const repository = new MediaRootRepository(database);
    const directory = await createTempDirectory("root-parent");
    const root = createMediaRoot({
      id: "root-parent",
      displayName: "Parent",
      hostPath: directory.path,
      now: new Date("2026-08-22T00:00:00.000Z"),
    });

    try {
      await mkdir(join(directory.path, "child"));
      await repository.upsert(root);
      const admitted = await repository.ensurePath(join(directory.path, "child"));
      expect(admitted.id).not.toBe(root.id);
      expect(admitted.hostPath).toBe(join(directory.path, "child"));
      await expect(repository.ensurePath(join(directory.path, "child"))).resolves.toEqual(admitted);
      await expect(repository.get(root.id)).resolves.toEqual({ ...root, realPath: await realpath(directory.path) });
      await expect(repository.list()).resolves.toHaveLength(2);
    } finally {
      await directory.cleanup();
    }
  });

  it("coalesces concurrent registrations for the same host path", async () => {
    database = createTestPersistenceDatabase();
    const first = new MediaRootRepository(database);
    const second = new MediaRootRepository(database);
    const directory = await createTempDirectory("root-registration");
    try {
      const roots = await Promise.all([
        first.ensurePath(directory.path, "First"),
        second.ensurePath(directory.path, "Second"),
      ]);
      expect(roots[0].id).toBe(roots[1].id);
      await expect(first.list()).resolves.toEqual([roots[0]]);
    } finally {
      await directory.cleanup();
    }
  });

  it("reports a missing record as NotFoundError", async () => {
    database = createTestPersistenceDatabase();
    const lookups: Array<(database: PersistenceDatabase) => Promise<unknown>> = [
      async (database) => await new MediaRootRepository(database).get("missing"),
      async (database) => await new LibraryRepository(database).getEntryById("missing"),
      async (database) => await new LibraryRepository(database).getEntryByFileId("missing"),
      async (database) => new PendingRepository(database).get("missing"),
      async (database) => await new ScanTaskRepository(database).get("missing"),
    ];

    for (const lookup of lookups) await expect(lookup(database)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("LibraryRepository", () => {
  it.each([
    {
      files: [
        { id: "part-2", partNumber: 2, resolution: "4K" },
        { id: "part-1", partNumber: 1, resolution: "1080p" },
      ],
      expected: "part-1",
    },
    {
      files: [
        { id: "1080", partNumber: null, resolution: "1080p" },
        { id: "4k", partNumber: null, resolution: "4K" },
      ],
      expected: "4k",
    },
    {
      files: [
        { id: "b", partNumber: null, resolution: "2160P" },
        { id: "a", partNumber: null, resolution: "4k" },
      ],
      expected: "a",
    },
  ])("selects a stable representative file ($expected)", ({ files, expected }) => {
    const candidates = files as Array<{ id: string; partNumber: number | null; resolution: string | null }>;
    expect(selectRepresentativeFile(candidates)?.id).toBe(expected);
    expect(selectRepresentativeFile([...candidates].reverse())?.id).toBe(expected);
  });

  it("upserts durable library entries by declared identity", async () => {
    database = createTestPersistenceDatabase();
    await addRoots("root-1");
    const repository = new LibraryRepository(database);
    const completedAt = new Date("2026-04-30T00:00:00.000Z");
    await repository.upsertEntry({
      movie: {
        id: "entry",
        title: "Title",
        number: "ABC-123",
        actors: ["Actor"],
        crawlerDataJson: JSON.stringify({ title: "Title", number: "ABC-123", poster_url: "poster.jpg" }),
        createdAt: completedAt,
      },
      files: [
        {
          rootId: "root-1",
          rootRelativePath: "ABC-123/ABC-123.mp4",
          size: 10,
          fileId: "root-1:ABC-123/ABC-123.mp4",
        },
      ],
    });
    await repository.upsertEntry({
      movie: { id: "entry", createdAt: new Date("2026-04-30T00:01:00.000Z") },
      files: [
        {
          rootId: "root-1",
          rootRelativePath: "ABC-123/ABC-123.mp4",
          size: 11,
          fileId: "root-1:ABC-123/ABC-123.mp4",
        },
        {
          rootId: "root-1",
          rootRelativePath: "ABC-123/ABC-123-CD2.mp4",
          size: 12,
          fileId: "root-1:ABC-123/ABC-123-CD2.mp4",
        },
      ],
    });
    const rewritten = await repository.upsertEntry({
      movie: { id: "new-movie", title: "Rescrape", number: "ABC-123" },
      files: [
        {
          rootId: "root-1",
          rootRelativePath: "ABC-123/ABC-123.mp4",
          size: 13,
          fileId: "rescrape-file",
        },
      ],
    });

    expect(rewritten.id).toBe("entry");
    expect(rewritten.title).toBe("Rescrape");
    expect(rewritten.files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "root-1:ABC-123/ABC-123.mp4", size: 13 }),
        expect.objectContaining({ id: "root-1:ABC-123/ABC-123-CD2.mp4", size: 12 }),
      ]),
    );
    await expect(repository.getEntryById("new-movie")).rejects.toThrow("Library entry not found");

    await expect(repository.listEntries()).resolves.toEqual([
      expect.objectContaining({
        id: "entry",
        title: "Rescrape",
        files: expect.arrayContaining([
          expect.objectContaining({ rootRelativePath: "ABC-123/ABC-123.mp4", size: 13 }),
          expect.objectContaining({ rootRelativePath: "ABC-123/ABC-123-CD2.mp4", size: 12 }),
        ]),
        size: 25,
        actors: ["Actor"],
      }),
    ]);
  });

  it("keeps one pending entry per source file, replaced by its newest outcome", async () => {
    database = createTestPersistenceDatabase();
    await addRoots("root-1");
    const pending = new PendingRepository(database);

    expect(pending.upsert({ kind: "no_number", rootId: "root-1", relativePath: "A.mp4" })).toBe(true);
    expect(pending.upsert({ kind: "new_file", rootId: "root-1", relativePath: "B.mp4" })).toBe(true);
    expect(
      pending.upsert(
        { kind: "ambiguous", rootId: "root-1", relativePath: "A.mp4", number: "SW-130", candidatesJson: "[]" },
        new Date(Date.now() + 1000),
      ),
    ).toBe(false);
    expect(pending.list().map(({ kind, relativePath, number }) => ({ kind, relativePath, number }))).toEqual([
      { kind: "ambiguous", relativePath: "A.mp4", number: "SW-130" },
      { kind: "new_file", relativePath: "B.mp4", number: null },
    ]);

    pending.deleteFiles([{ rootId: "root-1", relativePath: "A.mp4" }]);
    expect(pending.list().map((item) => item.relativePath)).toEqual(["B.mp4"]);
  });

  it("paginates library entries with a stable created-at and id cursor", async () => {
    database = createTestPersistenceDatabase();
    await addRoots("root-1", "root-2");
    const repository = new LibraryRepository(database);
    const createdAt = new Date("2026-05-01T00:00:00.000Z");
    await repository.upsertEntry({
      movie: { id: "entry-a", title: "Alpha", createdAt },
      files: [
        {
          rootId: "root-1",
          rootRelativePath: "A/ABC-001.mp4",
          fileId: "root-1:A/ABC-001.mp4",
        },
      ],
    });
    await repository.upsertEntry({
      movie: { id: "entry-b", title: "Beta", createdAt },
      files: [
        {
          rootId: "root-1",
          rootRelativePath: "B/ABC-002.mp4",
          fileId: "root-1:B/ABC-002.mp4",
        },
      ],
    });
    await repository.upsertEntry({
      movie: { id: "entry-c", title: "Gamma", createdAt: new Date("2026-05-02T00:00:00.000Z") },
      files: [
        {
          rootId: "root-2",
          rootRelativePath: "C/DEF-003.mp4",
          fileId: "root-2:C/DEF-003.mp4",
        },
      ],
    });

    const first = await repository.listEntriesPage({ limit: 2 });
    const second = await repository.listEntriesPage({ cursor: first.nextCursor ?? undefined, limit: 2 });

    expect(first.entries.map((entry) => entry.id)).toEqual(["entry-c", "entry-b"]);
    expect(first).toMatchObject({ hasMore: true, total: 3 });
    expect(second.entries.map((entry) => entry.id)).toEqual(["entry-a"]);
    expect(second).toMatchObject({ hasMore: false, nextCursor: null, total: 3 });
  });

  it("sorts paged library entries by createdAt, number, and localized title across pages", async () => {
    database = createTestPersistenceDatabase();
    await addRoots("root-1");
    const repository = new LibraryRepository(database);
    const seed = [
      {
        id: "entry-1",
        number: "SSIS-10",
        title: "Original One",
        crawlerDataJson: JSON.stringify({ title_zh: "中国故事" }),
        createdAt: new Date("2026-05-01T00:00:00.000Z"),
      },
      {
        id: "entry-2",
        number: "SSIS-2",
        title: "Original Two",
        crawlerDataJson: JSON.stringify({ title_zh: "啊哈日记" }),
        createdAt: new Date("2026-05-03T00:00:00.000Z"),
      },
      {
        id: "entry-3",
        number: "ABP-001",
        title: "冰雪奇缘",
        crawlerDataJson: null,
        createdAt: new Date("2026-05-02T00:00:00.000Z"),
      },
    ];
    for (const movie of seed) {
      await repository.upsertEntry({
        movie,
        files: [{ rootId: "root-1", rootRelativePath: `${movie.id}.mp4`, fileId: `root-1:${movie.id}.mp4` }],
      });
    }

    const collectAll = async (sortBy: "createdAt" | "number" | "title", sortOrder: "asc" | "desc") => {
      const ids: string[] = [];
      let cursor: Awaited<ReturnType<LibraryRepository["listEntriesPage"]>>["nextCursor"] | undefined;
      do {
        const page = await repository.listEntriesPage({ limit: 2, sortBy, sortOrder, cursor: cursor ?? undefined });
        ids.push(...page.entries.map((entry) => entry.id));
        cursor = page.nextCursor;
      } while (cursor);
      return ids;
    };

    expect(await collectAll("createdAt", "asc")).toEqual(["entry-1", "entry-3", "entry-2"]);
    expect(await collectAll("number", "asc")).toEqual(["entry-3", "entry-2", "entry-1"]);
    expect(await collectAll("number", "desc")).toEqual(["entry-1", "entry-2", "entry-3"]);
    expect(await collectAll("title", "desc")).toEqual(["entry-1", "entry-3", "entry-2"]);
    expect(await collectAll("title", "asc")).toEqual(["entry-2", "entry-3", "entry-1"]);

    await repository.upsertEntry({
      movie: { ...seed[2], title: "最后一夜" },
      files: [{ rootId: "root-1", rootRelativePath: "entry-3.mp4", fileId: "root-1:entry-3.mp4" }],
    });
    expect(await collectAll("title", "asc")).toEqual(["entry-2", "entry-1", "entry-3"]);
  });

  it("filters paged library entries by file/root and metadata in SQL", async () => {
    database = createTestPersistenceDatabase();
    await addRoots("root-1", "root-2");
    const repository = new LibraryRepository(database);
    await repository.upsertEntry({
      movie: { id: "entry-1", actors: ["Actor One"], title: "First title", number: "ABC-123" },
      files: [
        {
          rootId: "root-1",
          rootRelativePath: "movies/ABC-123.mp4",
          fileId: "root-1:movies/ABC-123.mp4",
        },
      ],
    });
    await repository.upsertEntry({
      movie: { id: "entry-2", title: "Second title" },
      files: [
        {
          rootId: "root-2",
          rootRelativePath: "other/DEF-456.mp4",
          fileId: "root-2:other/DEF-456.mp4",
        },
      ],
    });

    await expect(repository.listEntriesPage({ limit: 10, query: "actor one" })).resolves.toMatchObject({
      entries: [expect.objectContaining({ id: "entry-1" })],
      total: 1,
    });
    for (const query of ["abc-123", "abc123"])
      await expect(repository.listEntriesPage({ limit: 10, query })).resolves.toMatchObject({
        entries: [expect.objectContaining({ id: "entry-1" })],
        total: 1,
      });
    await expect(repository.listEntriesPage({ limit: 10, rootId: "root-2" })).resolves.toMatchObject({
      entries: [expect.objectContaining({ id: "entry-2" })],
      total: 1,
    });
  });

  it("summarizes library health and facets and filters by them within a library's directories", async () => {
    database = createTestPersistenceDatabase();
    await addRoots("root-1", "root-2");
    const repository = new LibraryRepository(database);
    const asset = (rootId: string, kind: string, relativePath: string) => ({
      kind,
      uri: relativePath,
      rootId,
      relativePath,
    });
    const crawlerDataJson = (data: object) => JSON.stringify(data);
    await repository.upsertEntry({
      movie: {
        id: "healthy",
        number: "ABC-123",
        actors: ["Alice"],
        crawlerDataJson: crawlerDataJson({ plot: "A plot", studio: "S1", genres: ["drama"] }),
        assets: ["poster", "fanart", "nfo"].map((kind) => asset("root-1", kind, `abc/${kind}`)),
      },
      files: ["ABC-123.mp4", "ABC-123-4K.mp4"].map((name) => ({ rootId: "root-1", rootRelativePath: `abc/${name}` })),
    });
    await repository.upsertEntry({
      movie: {
        id: "bare",
        number: "abc-123",
        actors: ["Alice", "Bob"],
        crawlerDataJson: crawlerDataJson({ plot: " ", studio: "S1", genres: ["drama", "3p"] }),
      },
      files: [{ rootId: "root-2", rootRelativePath: "abc/ABC-123.mp4" }],
    });
    await repository.upsertEntry({
      movie: {
        id: "translated",
        number: "",
        actors: ["Bob"],
        crawlerDataJson: crawlerDataJson({ plot_zh: "译文", studio: "S2", genres: [] }),
        assets: [asset("root-1", "nfo", "def/movie.nfo")],
      },
      files: [1, 2].map((partNumber) => ({
        rootId: "root-1",
        rootRelativePath: `def/DEF-456-CD${partNumber}.mp4`,
        partNumber,
      })),
    });
    // Movies without a number never duplicate each other.
    await repository.upsertEntry({
      movie: {
        id: "unnumbered",
        number: "",
        crawlerDataJson: crawlerDataJson({ plot: "A plot" }),
        assets: ["poster", "fanart", "nfo"].map((kind) => asset("root-1", kind, `none/${kind}`)),
      },
      files: [
        { rootId: "root-1", rootRelativePath: "none/clip.mp4" },
        { rootId: "root-1", rootRelativePath: "none/clip-CD1.mp4", partNumber: 1 },
      ],
    });
    // Copied as-is without metadata, so nothing counts as missing from it.
    await repository.upsertEntry({
      movie: { id: "copied", number: "MISS-404" },
      files: [{ rootId: "root-1", rootRelativePath: "none/MISS-404.strm" }],
    });

    const summary = repository.summary({});
    expect(summary).toEqual({
      total: 5,
      multiVersion: 1,
      resourceTotal: 4,
      missing: { missingPoster: 2, missingBackdrop: 2, missingSynopsis: 1, noNfo: 1 },
      issues: { missingPoster: 2, missingBackdrop: 2, missingSynopsis: 1, noNfo: 1, duplicate: 2 },
      ignored: 0,
      facets: {
        actors: [
          { name: "Alice", count: 2 },
          { name: "Bob", count: 2 },
        ],
        studios: [
          { name: "S1", count: 2 },
          { name: "S2", count: 1 },
        ],
        tags: [
          { name: "drama", count: 2 },
          { name: "3p", count: 1 },
        ],
      },
    });
    expect(repository.summary({ pathPrefixes: [`${resolve("/root-1")}/`] }).issues).toEqual({
      missingPoster: 1,
      missingBackdrop: 1,
      missingSynopsis: 0,
      noNfo: 0,
      duplicate: 0,
    });
    const ids = async (filter: object) =>
      (await repository.listEntriesPage({ limit: 10, ...filter })).entries.map((entry) => entry.id).sort();
    await expect(ids({ health: "noNfo" })).resolves.toEqual(["bare"]);
    await expect(ids({ multiVersion: true })).resolves.toEqual(["healthy"]);
    await expect(ids({ multiVersion: true, health: "noNfo" })).resolves.toEqual([]);
    expect(repository.summary({ pathPrefixes: [resolve("/root-2")] }).multiVersion).toBe(0);
    expect(repository.summary({ disabledResources: ["missingBackdrop"] })).toEqual({
      ...summary,
      missing: { missingPoster: 2, missingSynopsis: 1, noNfo: 1 },
      issues: { ...summary.issues, missingBackdrop: 0 },
    });
    await expect(ids({ health: "missingBackdrop", disabledResources: ["missingBackdrop"] })).resolves.toEqual([]);
    await expect(ids({ health: "missingBackdrop" })).resolves.toEqual(["bare", "translated"]);
    // The other copy lives in a different library, so neither side counts it.
    await expect(ids({ health: "duplicate", pathPrefixes: [resolve("/root-1")] })).resolves.toEqual([]);
    await expect(ids({ health: "duplicate" })).resolves.toEqual(["bare", "healthy"]);
    await expect(ids({ actor: "Bob" })).resolves.toEqual(["bare", "translated"]);
    await expect(ids({ studio: "S2", tag: "drama" })).resolves.toEqual([]);
    await expect(ids({ tag: "3p" })).resolves.toEqual(["bare"]);
    // A list field counts each of its entries, a scalar field its one value, among the movies the filter lists.
    expect(repository.crawlerFieldValueCounts({}, "genres")).toEqual([
      { name: "drama", count: 2 },
      { name: "3p", count: 1 },
    ]);
    expect(repository.crawlerFieldValueCounts({ pathPrefixes: [resolve("/root-1")] }, "studio")).toEqual([
      { name: "S1", count: 1 },
      { name: "S2", count: 1 },
    ]);
    expect(repository.crawlerFieldValueCounts({ tag: "3p" }, "studio")).toEqual([{ name: "S1", count: 1 }]);
    expect(repository.idsWithCrawlerFieldValues("genres", ["3p", "unknown"])).toEqual(["bare"]);

    // An ignored issue stops counting for that movie only; its other issues still list it.
    repository.ignoreHealth({ health: "missingSynopsis" });
    repository.ignoreHealth({ health: "missingSynopsis" });
    expect(repository.summary({})).toEqual({
      ...summary,
      issues: { ...summary.issues, missingSynopsis: 0 },
      ignored: 1,
    });
    await expect(ids({ health: "missingSynopsis" })).resolves.toEqual([]);
    await expect(ids({ health: "noNfo" })).resolves.toEqual(["bare"]);
    await expect(ids({ healthIgnored: true })).resolves.toEqual(["bare"]);
    repository.restoreIgnored({});
    expect(repository.summary({})).toEqual(summary);
    repository.ignoreHealth({ health: "noNfo" });
    repository.deleteEntries(["bare"]);
    expect(database.sqlite.prepare("SELECT count(*) AS count FROM library_health_ignores").get()).toEqual({ count: 0 });
  });

  it("includes all registered roots and treats LIKE metacharacters literally", async () => {
    database = createTestPersistenceDatabase();
    const repository = new LibraryRepository(database);
    const roots = new MediaRootRepository(database);
    const now = new Date("2026-05-01T00:00:00.000Z");
    await roots.upsert(createMediaRoot({ id: "active-root", displayName: "Active", hostPath: "/active", now }));
    await roots.upsert(createMediaRoot({ id: "deleted-root", displayName: "Deleted", hostPath: "/deleted", now }));
    await repository.upsertEntry({
      movie: { id: "active-entry", title: "100% title", createdAt: now },
      files: [
        {
          rootId: "active-root",
          rootRelativePath: "100%-title.mp4",
          fileId: "active-root:100%-title.mp4",
        },
      ],
    });
    await repository.upsertEntry({
      movie: { id: "deleted-entry", title: "Deleted title", createdAt: new Date(now.getTime() - 1) },
      files: [
        {
          rootId: "deleted-root",
          rootRelativePath: "deleted.mp4",
          fileId: "deleted-root:deleted.mp4",
        },
      ],
    });

    await expect(repository.listEntriesPage({ limit: 1 })).resolves.toMatchObject({
      entries: [expect.objectContaining({ id: "active-entry" })],
      total: 2,
      hasMore: true,
    });
    await expect(repository.listEntriesPage({ limit: 10, query: "%" })).resolves.toMatchObject({
      entries: [expect.objectContaining({ id: "active-entry" })],
      total: 1,
    });
  });

  it("prefers poster assets for library row artwork", async () => {
    database = createTestPersistenceDatabase();
    await addRoots("root-1");
    const repository = new LibraryRepository(database);

    await repository.upsertEntry({
      movie: {
        crawlerDataJson: JSON.stringify({
          thumb_url: "ABC-123/thumb.jpg",
          poster_url: "ABC-123/poster.jpg",
        }),
        assets: [
          { kind: "thumb", uri: "ABC-123/thumb.jpg", rootId: "root-1", relativePath: "ABC-123/thumb.jpg" },
          { kind: "poster", uri: "ABC-123/poster.jpg", rootId: "root-1", relativePath: "ABC-123/poster.jpg" },
        ],
      },
      files: [
        {
          rootId: "root-1",
          rootRelativePath: "ABC-123/ABC-123.mp4",
          assets: [],
          fileId: "root-1:ABC-123/ABC-123.mp4",
        },
      ],
    });

    await expect(repository.listEntries()).resolves.toEqual([
      expect.objectContaining({
        thumbnailPath: "ABC-123/poster.jpg",
      }),
    ]);
  });

  it("relinks a stable library file without retaining the old path", async () => {
    database = createTestPersistenceDatabase();
    await addRoots("root-1");
    const repository = new LibraryRepository(database);
    const entry = await repository.upsertEntry({
      movie: { id: "entry-1" },
      files: [
        {
          rootId: "root-1",
          rootRelativePath: "old/ABC-123.mp4",
          size: 10,
          fileId: "root-1:old/ABC-123.mp4",
        },
      ],
    });

    repository.relinkFile({
      fileId: entry.files[0].id,
      rootId: "root-1",
      rootRelativePath: "new/ABC-123-流出.mp4",
      resolution: "1080p",
      size: 11,
    });

    await expect(repository.getEntryById("entry-1")).resolves.toMatchObject({
      size: 11,
      files: [expect.objectContaining({ rootRelativePath: "new/ABC-123-流出.mp4", resolution: "1080p" })],
    });
    await expect(repository.getEntry("root-1", "old/ABC-123.mp4")).rejects.toThrow("Library entry not found");
    database.sqlite.prepare("UPDATE media_roots SET real_path = ? WHERE id = ?").run("/mnt/disk/root-1", "root-1");
    expect(
      repository
        .publicationSnapshot({ paths: ["/mnt/disk/root-1/new/ABC-123-流出.mp4"] })
        .files.map((file) => file.relativePath),
    ).toEqual(["new/ABC-123-流出.mp4"]);
  });

  it("rejects an asset file reference owned by a different movie", async () => {
    database = createTestPersistenceDatabase();
    await addRoots("root-1");
    const repository = new LibraryRepository(database);
    await repository.upsertEntry({
      movie: { id: "entry-1" },
      files: [{ rootId: "root-1", rootRelativePath: "A.mp4", fileId: "root-1:A.mp4" }],
    });
    const second = await repository.upsertEntry({
      movie: { id: "entry-2" },
      files: [{ rootId: "root-1", rootRelativePath: "B.mp4", fileId: "root-1:B.mp4" }],
    });

    expect(() =>
      database?.sqlite
        .prepare(
          "INSERT INTO library_item_assets (id, item_id, file_id, kind, uri, published, created_at) VALUES (?, ?, ?, 'subtitle', ?, 0, ?)",
        )
        .run("bad-asset", "entry-1", second.files[0].id, "B.srt", 1),
    ).toThrow(/FOREIGN KEY constraint failed/u);
  });

  it("retains file-specific assets when another file is added to the movie", async () => {
    database = createTestPersistenceDatabase();
    await addRoots("root-1");
    const repository = new LibraryRepository(database);
    await repository.upsertEntry({
      movie: { id: "entry-1", assets: [] },
      files: [
        {
          fileId: "file-1",
          rootId: "root-1",
          rootRelativePath: "ABC-123-CD1.mp4",
          size: 10,
          partNumber: 1,
          partSuffix: "CD1",
          assets: [{ kind: "subtitle", uri: "ABC-123-CD1.srt", rootId: "root-1", relativePath: "ABC-123-CD1.srt" }],
        },
      ],
    });
    const firstAssetId = (await repository.getEntryById("entry-1")).assets[0]?.id;
    await repository.upsertEntry({
      movie: { id: "entry-1", assets: [] },
      files: [
        {
          fileId: "file-2",
          rootId: "root-1",
          rootRelativePath: "ABC-123-CD2.mp4",
          size: 20,
          partNumber: 2,
          partSuffix: "CD2",
          assets: [{ kind: "subtitle", uri: "ABC-123-CD2.srt", rootId: "root-1", relativePath: "ABC-123-CD2.srt" }],
        },
      ],
    });

    const entry = await repository.getEntryById("entry-1");
    expect(entry).toMatchObject({
      displayFileId: "file-1",
      size: 30,
      files: [expect.objectContaining({ id: "file-1" }), expect.objectContaining({ id: "file-2" })],
    });
    expect(entry.assets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ fileId: "file-1" }),
        expect.objectContaining({ fileId: "file-2" }),
      ]),
    );
    expect(entry.assets.find((asset) => asset.fileId === "file-1")?.id).toBe(firstAssetId);
    await expect(repository.getOverviewSummary(10)).resolves.toMatchObject({
      fileCount: 2,
      totalBytes: 30,
      recentEntries: [expect.objectContaining({ id: "entry-1", size: 30 })],
    });
    for (const assets of [undefined, []]) {
      await repository.upsertEntry({
        movie: { id: "entry-1", assets },
        files: [{ fileId: "file-2", rootId: "root-1", rootRelativePath: "ABC-123-CD2.mp4" }],
      });
      expect((await repository.getEntryById("entry-1")).assets).toEqual(entry.assets);
    }
    await repository.upsertEntry({
      movie: { id: "entry-1", assets: [{ kind: "poster", uri: "poster.jpg" }] },
      files: [{ fileId: "file-2", rootId: "root-1", rootRelativePath: "ABC-123-CD2.mp4" }],
    });
    await repository.upsertEntry({
      movie: { id: "entry-1" },
      files: [{ fileId: "file-2", rootId: "root-1", rootRelativePath: "ABC-123-CD2.mp4", assets: [] }],
    });
    expect((await repository.getEntryById("entry-1")).assets.map((asset) => asset.kind).sort()).toEqual([
      "poster",
      "subtitle",
    ]);
    for (const kind of ["subtitle", "link", "poster"]) {
      await expect(
        repository.upsertEntry({
          movie: { id: "entry-1", ...(kind === "poster" ? {} : { assets: [{ kind, uri: "invalid" }] }) },
          files: [
            {
              fileId: "file-2",
              rootId: "root-1",
              rootRelativePath: "ABC-123-CD2.mp4",
              ...(kind === "poster" ? { assets: [{ kind, uri: "invalid" }] } : {}),
            },
          ],
        }),
      ).rejects.toThrow("Invalid library asset scope");
    }
    expect((await repository.getEntryById("entry-1")).assets.map((asset) => asset.kind).sort()).toEqual([
      "poster",
      "subtitle",
    ]);
  });

  it("hides entries from recent acquisitions without deleting the library item", async () => {
    database = createTestPersistenceDatabase();
    await addRoots("root-1");
    const repository = new LibraryRepository(database);
    const createdAt = new Date("2026-05-01T00:00:00.000Z");
    const hiddenAt = new Date("2026-05-12T00:00:00.000Z");

    await repository.upsertEntry({
      movie: { id: "entry-1", title: "Title", createdAt },
      files: [
        {
          rootId: "root-1",
          rootRelativePath: "ABC-123/ABC-123.mp4",
          fileId: "root-1:ABC-123/ABC-123.mp4",
        },
      ],
    });

    await repository.hideFromRecent("entry-1", hiddenAt);
    await repository.upsertEntry({
      movie: { id: "entry-1", title: "Refreshed title", createdAt: new Date("2026-05-20T00:00:00.000Z") },
      files: [
        {
          rootId: "root-1",
          rootRelativePath: "ABC-123/ABC-123.mp4",
          fileId: "root-1:ABC-123/ABC-123.mp4",
        },
      ],
    });

    await expect(repository.getEntryById("entry-1")).resolves.toEqual(
      expect.objectContaining({
        id: "entry-1",
        title: "Refreshed title",
        createdAt,
        hiddenFromRecentAt: hiddenAt,
      }),
    );
    await expect(repository.listEntries()).resolves.toHaveLength(1);
  });

  it("deletes a library item with file and asset rows without touching unrelated entries", async () => {
    database = createTestPersistenceDatabase();
    await addRoots("root-1");
    const repository = new LibraryRepository(database);

    await repository.upsertEntry({
      movie: {
        id: "entry-1",
        assets: [{ kind: "poster", uri: "ABC-123/poster.jpg", rootId: "root-1", relativePath: "ABC-123/poster.jpg" }],
      },
      files: [
        {
          rootId: "root-1",
          rootRelativePath: "ABC-123/ABC-123.mp4",
          assets: [],
          fileId: "root-1:ABC-123/ABC-123.mp4",
        },
      ],
    });
    await repository.upsertEntry({
      movie: { id: "entry-2" },
      files: [
        {
          rootId: "root-1",
          rootRelativePath: "DEF-456/DEF-456.mp4",
          fileId: "root-1:DEF-456/DEF-456.mp4",
        },
      ],
    });

    await repository.upsertEntry({
      movie: { id: "entry-3" },
      files: [
        {
          rootId: "root-1",
          rootRelativePath: "GHI-789/GHI-789.mp4",
          fileId: "root-1:GHI-789/GHI-789.mp4",
        },
      ],
    });

    repository.deleteEntries(["entry-1", "entry-3", "already-gone"]);

    await expect(repository.getEntryById("entry-1")).rejects.toThrow("Library entry not found");
    await expect(repository.getEntryById("entry-3")).rejects.toThrow("Library entry not found");
    await expect(repository.listEntries()).resolves.toEqual([
      expect.objectContaining({
        id: "entry-2",
        files: [expect.objectContaining({ rootRelativePath: "DEF-456/DEF-456.mp4" })],
      }),
    ]);
  });
});

describe("SiteResultRepository", () => {
  it("keeps the latest outcome per site and the site's last answer about the movie", () => {
    database = createTestPersistenceDatabase();
    const siteResults = new SiteResultRepository(database);
    const data = { title: "DMM Title" };
    const latest = () =>
      siteResults
        .list("snos-301")
        .map(({ site, status, reason, skipReason, data }) => ({ site, status, reason, skipReason, data }));

    siteResults.record(" snos-301 ", [
      { site: "dmm", status: "success", elapsedMs: 900, data },
      { site: "javdb", status: "success", elapsedMs: 1200, data: { title: "JavDB Title" } },
    ]);
    siteResults.record("SNOS-301", [
      { site: "dmm", status: "failed", reason: "timeout", detail: "budget", elapsedMs: 20_000 },
      { site: "javdb", status: "failed", reason: "not_found", httpStatus: 404, elapsedMs: 300 },
    ]);
    expect(latest()).toEqual([
      { site: "dmm", status: "failed", reason: "timeout", skipReason: undefined, data },
      { site: "javdb", status: "failed", reason: "not_found", skipReason: undefined, data: undefined },
    ]);

    siteResults.record("SNOS-301", [
      { site: "dmm", status: "skipped", skipReason: "unavailable", reason: "region_blocked", elapsedMs: 0 },
    ]);
    expect(latest()[0]).toEqual({
      site: "dmm",
      status: "skipped",
      reason: "region_blocked",
      skipReason: "unavailable",
      data,
    });

    siteResults.record("SNOS-301", [
      { site: "javdb", status: "success", elapsedMs: 800, data: { title: "Pinned" }, sourceUrl: "https://javdb/v/1" },
    ]);
    expect(siteResults.list("SNOS-301")[1]).toMatchObject({
      data: { title: "Pinned" },
      sourceUrl: "https://javdb/v/1",
    });

    // No stored answer for a number naming several works can be attributed to one of them, whatever site holds it.
    siteResults.record("SNOS-301", [{ site: "avbase", status: "failed", reason: "ambiguous", elapsedMs: 400 }]);
    expect(siteResults.list("SNOS-301").map(({ site, data, sourceUrl }) => ({ site, data, sourceUrl }))).toEqual([
      { site: "avbase", data: undefined, sourceUrl: undefined },
      { site: "dmm", data: undefined, sourceUrl: undefined },
      { site: "javdb", data: undefined, sourceUrl: undefined },
    ]);
  });
});

describe("ScanTaskRepository", () => {
  it("claims an explicitly queued task atomically", async () => {
    database = createTestPersistenceDatabase();
    const first = new ScanTaskRepository(database);
    const second = new ScanTaskRepository(database);
    await first.create({ id: "task-1", rootId: "root-1" });

    const claims = await Promise.all([first.claim("task-1"), second.claim("task-1")]);

    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(claims.find(Boolean)).toMatchObject({ id: "task-1", status: "running" });
    await expect(first.claim("task-1")).resolves.toBeNull();
  });

  it("requeues terminal tasks atomically", async () => {
    database = createTestPersistenceDatabase();
    const repository = new ScanTaskRepository(database);
    await repository.create({ id: "task-1", rootId: "root-1" });
    const claimed = await repository.claim("task-1");
    expect(claimed).not.toBeNull();

    await repository.complete({ taskId: "task-1", rootId: "root-1", directoryCount: 0, results: [] });
    await expect(repository.requeue("task-1")).resolves.toMatchObject({ status: "queued", videoCount: 0 });
  });

  it("commits scan results only for a running task", async () => {
    database = createTestPersistenceDatabase();
    const repository = new ScanTaskRepository(database);
    await repository.create({ id: "task-1", rootId: "root-1" });

    await expect(
      repository.complete({
        taskId: "task-1",
        rootId: "root-1",
        directoryCount: 1,
        results: [{ relativePath: "stale.mp4", size: 1, modifiedAt: null }],
      }),
    ).resolves.toBeNull();
    await expect(repository.listScanResults("task-1")).resolves.toEqual([]);
    await repository.claim("task-1");
    await expect(
      repository.complete({
        taskId: "task-1",
        rootId: "root-1",
        directoryCount: 1,
        results: [{ relativePath: "fresh.mp4", size: 1, modifiedAt: null }],
      }),
    ).resolves.toMatchObject({ status: "completed", videoCount: 1 });
  });

  it("rejects duplicate scan paths within one task and root", async () => {
    database = createTestPersistenceDatabase();
    const repository = new ScanTaskRepository(database);
    const duplicate = { relativePath: "ABC-123.mp4", size: 10, modifiedAt: null };
    await repository.create({ id: "task-1", rootId: "root-1" });
    await repository.claim("task-1");

    await expect(
      repository.complete({
        taskId: "task-1",
        rootId: "root-1",
        directoryCount: 1,
        results: [duplicate, duplicate],
      }),
    ).rejects.toMatchObject({
      code: persistenceErrorCodes.ConstraintViolation,
      message: "Duplicate scan result path for task task-1: ABC-123.mp4",
    });
  });
});
