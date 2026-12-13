import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createMediaRoot } from "@mdcz/media-store";
import { describe, expect, it } from "vitest";
import { createTempDirectory } from "../../../tests/harness/tempDirectory";
import { createPersistenceDatabase } from "./database";
import { MediaRootRepository } from "./mediaRootRepository";
import { defaultMigrationsFolder, runMigrations } from "./migrate";
import { createTestPersistenceDatabase } from "./testDatabase";

const releasedMigrationChecksums = {
  "0000_initial.sql": "5ac9842c4940bfb7571562f68b5ad978000534f89b67bf6525907baf098f40ff",
  "0001_task_execution_and_media_root_identity.sql": "15e03731fe4c578cdb6c64a8659ffd4e17b04b23d2cf1f8a147c927871bf0b4f",
  "0003_additive_roots_and_scan_tasks.sql": "abb0eb1ada49dc0a38d4e52256a5f3cdddfaed1751dcfb8826a92c5b9b500a4a",
} as const;
const migrationFile = "0003_additive_roots_and_scan_tasks.sql";

describe("Persistence migration baseline", () => {
  it("keeps released migrations byte-for-byte intact", async () => {
    for (const [file, checksum] of Object.entries(releasedMigrationChecksums)) {
      const contents = await readFile(join(defaultMigrationsFolder, file));
      expect(createHash("sha256").update(contents).digest("hex")).toBe(checksum);
    }
  });

  it("keeps the migration journal aligned with schema files", async () => {
    const journal = JSON.parse(await readFile(join(defaultMigrationsFolder, "meta", "_journal.json"), "utf8")) as {
      entries: Array<{ idx: number; when: number; tag: string }>;
    };
    const files = (await readdir(defaultMigrationsFolder)).filter((entry) => /^\d{4}_.+\.sql$/u.test(entry)).sort();

    expect(journal.entries).toEqual([
      expect.objectContaining({ idx: 0, when: 0, tag: "0000_initial" }),
      expect.objectContaining({
        idx: 1,
        when: 1_787_424_000_000,
        tag: "0001_task_execution_and_media_root_identity",
      }),
      expect.objectContaining({ idx: 2, when: 1_787_600_000_000, tag: "0002_legacy_012_bridge" }),
      expect.objectContaining({ idx: 3, when: 1_787_875_200_000, tag: "0003_additive_roots_and_scan_tasks" }),
      expect.objectContaining({ idx: 4, when: 1_787_961_600_000, tag: "0004_movie_file_model" }),
      expect.objectContaining({ idx: 5, when: 1_790_985_600_000, tag: "0005_drop_scrape_run_configuration" }),
      expect.objectContaining({ idx: 6, when: 1_791_331_200_000, tag: "0006_libraries_and_pending" }),
      expect.objectContaining({ idx: 7, when: 1_792_281_600_000, tag: "0007_publication_temporary_paths" }),
      expect.objectContaining({ idx: 8, when: 1_793_491_200_000, tag: "0008_library_naming" }),
      expect.objectContaining({ idx: 9, when: 1_794_182_400_000, tag: "0009_library_health_ignores" }),
      expect.objectContaining({ idx: 10, when: 1_794_873_600_000, tag: "0010_library_direct_write" }),
      expect.objectContaining({ idx: 11, when: 1_795_910_400_000, tag: "0011_library_version_links" }),
      expect.objectContaining({ idx: 12, when: 1_797_120_000_000, tag: "0012_library_file_checks" }),
    ]);
    expect(files).toEqual(journal.entries.map((entry) => `${entry.tag}.sql`));
  });

  it("creates the scrape run and authoritative library schema without publication recovery tables", () => {
    const database = createTestPersistenceDatabase();
    try {
      const tables = database.sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all()
        .map((row) => (row as { name: string }).name);
      expect(tables).toContain("scrape_runs");
      expect(tables).toEqual(
        expect.arrayContaining([
          "media_libraries",
          "pending_items",
          "site_results",
          "api_keys",
          "auth_sessions",
          "downloader_sources",
          "downloader_torrents",
        ]),
      );
      expect(tables).not.toContain("scrape_run_items");
      expect(tables).not.toContain("publication_journal");
      expect(tables).not.toContain("library_repair_issues");
      expect(tables).not.toContain("scrape_attempts");
      expect(tables).not.toContain("scrape_item_outcomes");
      expect(tables).not.toContain("maintenance_directory_tasks");

      const columns = (table: string) =>
        database.sqlite
          .prepare(`PRAGMA table_info(${table})`)
          .all()
          .map((row) => (row as { name: string }).name);
      expect(columns("scrape_runs")).toContain("previous_run_id");
      expect(columns("scrape_runs")).toContain("manifest_json");
      expect(columns("scrape_runs")).toContain("total_items");
      expect(columns("scrape_runs")).toContain("success_count");
      expect(columns("scrape_runs")).not.toContain("configuration_json");
      expect(columns("library_items")).not.toContain("uncensored_ambiguous");
      expect(columns("library_item_files")).toContain("retained_source_identity");
      expect(columns("scrape_runs")).toContain("library_id");
      expect(columns("library_item_files")).toEqual(
        expect.arrayContaining(["part_number", "part_suffix", "resolution"]),
      );
      expect(columns("library_item_files")).toContain("entry_identity");
      expect(columns("library_item_files")).not.toContain("source_outcome_id");
      expect(columns("library_item_assets")).toContain("file_id");
      expect(columns("library_item_assets")).not.toContain("historical");

      const fileIndexes = database.sqlite
        .prepare("PRAGMA index_list(library_item_files)")
        .all()
        .map((row) => (row as { name: string }).name);
      expect(fileIndexes).not.toContain("library_item_files_item_id_idx");
      expect(fileIndexes).not.toContain("library_item_files_item_idx");
      expect(fileIndexes).toContain("library_item_files_entry_identity_idx");

      const strict = database.sqlite.prepare("PRAGMA table_list").all() as Array<{ name: string; strict: number }>;
      for (const name of ["library_items", "library_item_files", "library_item_assets"]) {
        expect(strict.find((table) => table.name === name)?.strict).toBe(1);
      }

      const foreignKeys = (table: string) =>
        (
          database.sqlite.prepare(`PRAGMA foreign_key_list(${table})`).all() as Array<{
            table: string;
            on_delete: string;
          }>
        ).map((key) => `${key.table}:${key.on_delete}`);
      expect(foreignKeys("library_item_files")).toEqual(
        expect.arrayContaining(["library_items:CASCADE", "media_roots:RESTRICT"]),
      );
      expect(foreignKeys("library_item_assets")).toEqual(
        expect.arrayContaining(["library_items:CASCADE", "media_roots:RESTRICT"]),
      );
    } finally {
      database.close();
    }
  });

  it("preserves scan and library facts while discarding obsolete generic tasks", async () => {
    const database = createPersistenceDatabase({ path: ":memory:" });
    try {
      database.sqlite.exec(await readFile(join(defaultMigrationsFolder, "0000_initial.sql"), "utf8"));
      database.sqlite
        .prepare(
          "INSERT INTO media_roots (id, display_name, host_path, root_type, enabled, deleted, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run("root-1", "Media", "/media", "mounted-filesystem", 1, 0, 1, 1);
      const insertTask = database.sqlite.prepare(
        "INSERT INTO task_records (id, kind, root_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      );
      insertTask.run("scan-1", "scan", "root-1", "completed", 2, 3);
      insertTask.run("legacy-scrape", "scrape", "root-1", "completed", 2, 3);
      const insertResult = database.sqlite.prepare(
        "INSERT INTO scan_results (task_id, root_id, relative_path, size, modified_at) VALUES (?, ?, ?, ?, ?)",
      );
      insertResult.run("scan-1", "root-1", "movie.mp4", 10, 1);
      insertResult.run("scan-1", "root-1", "movie.mp4", 20, 2);
      insertResult.run("legacy-scrape", "root-1", "stale.mp4", 1, 1);
      database.sqlite
        .prepare("INSERT INTO library_items (id, actors_json, created_at) VALUES (?, ?, ?)")
        .run("item-1", "[]", 4);
      database.sqlite
        .prepare(
          "INSERT INTO library_item_files (id, item_id, root_id, root_relative_path, file_name, directory, size, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run("file-1", "item-1", "root-1", "movie.mp4", "movie.mp4", "", 20, 4, 4);

      database.sqlite.exec(await readFile(join(defaultMigrationsFolder, migrationFile), "utf8"));

      expect(database.sqlite.prepare("SELECT id, root_id, status FROM scan_tasks").all()).toEqual([
        { id: "scan-1", root_id: "root-1", status: "completed" },
      ]);
      expect(database.sqlite.prepare("SELECT relative_path, size FROM scan_results").all()).toEqual([
        { relative_path: "movie.mp4", size: 20 },
      ]);
      expect(database.sqlite.prepare("SELECT item_id, root_id FROM library_item_files").all()).toEqual([
        { item_id: "item-1", root_id: "root-1" },
      ]);
    } finally {
      database.close();
    }
  });

  it("deduplicates legacy roots and remaps retained references before enforcing uniqueness", async () => {
    const database = createPersistenceDatabase({ path: ":memory:" });
    try {
      database.sqlite.exec(await readFile(join(defaultMigrationsFolder, "0000_initial.sql"), "utf8"));
      const insertRoot = database.sqlite.prepare(
        "INSERT INTO media_roots (id, display_name, host_path, root_type, enabled, deleted, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      );
      insertRoot.run("root-1", "Primary", "/media", "mounted-filesystem", 1, 0, 1, 1);
      insertRoot.run("root-2", "Duplicate", "/media", "mounted-filesystem", 1, 0, 2, 2);
      database.sqlite
        .prepare(
          "INSERT INTO task_records (id, kind, root_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run("scan-1", "scan", "root-2", "completed", 3, 3);
      database.sqlite
        .prepare("INSERT INTO scan_results (task_id, root_id, relative_path, size) VALUES (?, ?, ?, ?)")
        .run("scan-1", "root-2", "movie.mp4", 10);
      database.sqlite
        .prepare("INSERT INTO scan_results (task_id, root_id, relative_path, size) VALUES (?, ?, ?, ?)")
        .run("scan-1", "root-1", "movie.mp4", 20);
      database.sqlite
        .prepare("INSERT INTO library_items (id, actors_json, created_at) VALUES (?, ?, ?)")
        .run("item-1", "[]", 4);
      database.sqlite
        .prepare(
          "INSERT INTO library_item_files (id, item_id, root_id, root_relative_path, file_name, directory, size, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run("file-1", "item-1", "root-2", "movie.mp4", "movie.mp4", "", 10, 4, 4);
      database.sqlite
        .prepare(
          "INSERT INTO library_item_files (id, item_id, root_id, root_relative_path, file_name, directory, size, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run("file-2", "item-1", "root-1", "movie.mp4", "movie.mp4", "", 20, 5, 5);

      database.sqlite.exec(await readFile(join(defaultMigrationsFolder, migrationFile), "utf8"));

      expect(database.sqlite.prepare("SELECT id, host_path FROM media_roots").all()).toEqual([
        { id: "root-1", host_path: "/media" },
      ]);
      expect(database.sqlite.prepare("SELECT root_id FROM scan_tasks").get()).toEqual({ root_id: "root-1" });
      expect(database.sqlite.prepare("SELECT root_id FROM scan_results").get()).toEqual({ root_id: "root-1" });
      expect(database.sqlite.prepare("SELECT root_id FROM library_item_files").get()).toEqual({ root_id: "root-1" });
    } finally {
      database.close();
    }
  });

  it("moves each movie's link onto its only file and drops the links no single file owns", async () => {
    const migrations = await createTempDirectory("persistence-0010-migrations");
    const database = createPersistenceDatabase({ path: ":memory:" });
    try {
      const journal = JSON.parse(await readFile(join(defaultMigrationsFolder, "meta", "_journal.json"), "utf8")) as {
        entries: Array<{ idx: number; tag: string }>;
      };
      const entries = journal.entries.filter((entry) => entry.idx <= 10);
      await mkdir(join(migrations.path, "meta"), { recursive: true });
      for (const { tag } of entries)
        await cp(join(defaultMigrationsFolder, `${tag}.sql`), join(migrations.path, `${tag}.sql`));
      await writeFile(join(migrations.path, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }));
      runMigrations(database, { migrationsFolder: migrations.path });
      await new MediaRootRepository(database).upsert(
        createMediaRoot({ id: "root-1", displayName: "Media", hostPath: "/media" }),
      );
      const insertItem = database.sqlite.prepare(
        "INSERT INTO library_items (id, actors_json, created_at) VALUES (?, '[]', 1)",
      );
      const insertFile = database.sqlite.prepare(
        "INSERT INTO library_item_files (id, item_id, root_id, root_relative_path, file_name, directory, created_at, updated_at) VALUES (?, ?, 'root-1', ?, ?, '', 1, 1)",
      );
      const insertAsset = (id: string, itemId: string, fileId: string | null, kind: string, path: string) =>
        database.sqlite
          .prepare(
            "INSERT INTO library_item_assets (id, item_id, file_id, kind, uri, root_id, relative_path, created_at) VALUES (?, ?, ?, ?, ?, 'root-1', ?, 1)",
          )
          .run(id, itemId, fileId, kind, path, path);
      insertItem.run("single");
      insertFile.run("single-file", "single", "ABC-1.mp4", "ABC-1.mp4");
      insertAsset("single-link", "single", null, "link", "out/ABC-1/ABC-1.strm");
      insertAsset("single-nfo", "single", null, "nfo", "out/ABC-1/ABC-1.nfo");
      insertItem.run("versions");
      insertFile.run("versions-1080", "versions", "ABC-2.mp4", "ABC-2.mp4");
      insertFile.run("versions-4k", "versions", "ABC-2-4K.mp4", "ABC-2-4K.mp4");
      insertAsset("versions-link", "versions", null, "link", "out/ABC-2/ABC-2.strm");
      insertAsset("versions-subtitle", "versions", "versions-4k", "subtitle", "out/ABC-2/ABC-2.srt");

      runMigrations(database);

      expect(database.sqlite.prepare("SELECT id, file_id FROM library_item_assets ORDER BY id").all()).toEqual([
        { id: "single-link", file_id: "single-file" },
        { id: "single-nfo", file_id: null },
        { id: "versions-subtitle", file_id: "versions-4k" },
      ]);
      expect(() => insertAsset("movie-link", "single", null, "link", "out/ABC-1/ABC-1 - 1080p.strm")).toThrow(
        "CHECK constraint failed",
      );
      // A journal behind the schema runs the migration again; links already on their file stay.
      insertAsset("versions-4k-link", "versions", "versions-4k", "link", "out/ABC-2/ABC-2.strm");
      database.sqlite.exec(
        (await readFile(join(defaultMigrationsFolder, "0011_library_version_links.sql"), "utf8")).replaceAll(
          "--> statement-breakpoint",
          "",
        ),
      );
      expect(
        database.sqlite.prepare("SELECT id FROM library_item_assets WHERE kind = 'link' ORDER BY id").all(),
      ).toEqual([{ id: "single-link" }, { id: "versions-4k-link" }]);
    } finally {
      database.close();
      await migrations.cleanup();
    }
  });

  it("rolls back a failed migration without changing the baseline", async () => {
    const database = createPersistenceDatabase({ path: ":memory:" });
    try {
      database.sqlite.exec(await readFile(join(defaultMigrationsFolder, "0000_initial.sql"), "utf8"));
      const before = database.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all();
      const sql = (await readFile(join(defaultMigrationsFolder, migrationFile), "utf8"))
        .replaceAll("--> statement-breakpoint", "")
        .concat("\nSELECT * FROM __mdcz_0001_should_not_exist;\n");
      database.sqlite.exec("BEGIN");
      expect(() => database.sqlite.exec(sql)).toThrow();
      database.sqlite.exec("ROLLBACK");
      expect(
        database.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all(),
      ).toEqual(before);
    } finally {
      database.close();
    }
  });
});
