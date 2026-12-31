import { mkdir, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { NfoGenerator } from "@mdcz/runtime/scrape";
import { Website } from "@mdcz/shared/enums";
import type { LibraryScan } from "@mdcz/shared/serverDtos";
import { afterEach, describe, expect, it } from "vitest";
import {
  closeTestServers,
  createTempRoot,
  createTestAggregation,
  createTestLibrary,
  createTestServer,
  loginAsAdmin,
  waitForScrapeRunStatus,
} from "./app.testSupport";

const put = async (path: string, content: string): Promise<void> => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
};

const nfo = (number: string): string =>
  new NfoGenerator().buildXml({
    title: `Title ${number}`,
    number,
    actors: ["Actor M"],
    genres: [],
    scene_images: [],
    website: Website.JAVDB,
  });

const readFiles = async (root: string): Promise<Record<string, string>> => {
  const entries = (await readdir(root, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());
  const paths = entries.map((entry) => join(entry.parentPath, entry.name)).sort();
  return Object.fromEntries(await Promise.all(paths.map(async (path) => [path, await readFile(path, "utf8")])));
};

afterEach(async () => {
  await closeTestServers();
});

describe("library scan", () => {
  it.each(["move", "strm"] as const)("brings a library's records in line with its folder (%s)", async (placement) => {
    const root = await createTempRoot("library-scan");
    const source = join(root, "source");
    const output = join(root, "output");
    for (const name of ["ABC-101", "ABC-102", "ABC-103-CD1", "ABC-103-CD2"])
      await put(join(source, `${name}.mp4`), name);
    const { fastify, services } = await createTestServer({
      scrapeAggregation: createTestAggregation("https://unused.example/image.png"),
    });
    await services.config.update({
      paths: { defaultScanExcludeDirs: ["Excluded"] },
      download: {
        downloadThumb: false,
        downloadPoster: false,
        downloadFanart: false,
        downloadSceneImages: false,
        downloadTrailer: false,
      },
    });
    const token = await loginAsAdmin(fastify);
    const { libraryId } = await createTestLibrary(fastify, token, source, { outputPath: output, placement });
    const call = async (path: string, payload: object) => {
      const response = await fastify.inject({
        method: "POST",
        url: `/trpc/${path}`,
        headers: { authorization: `Bearer ${token}` },
        payload,
      });
      expect(response.statusCode, response.body).toBe(200);
      return response.json().result.data;
    };
    const scrapeFolder = async (scanDir: string) => {
      const { runId } = await call("scrape.start", {
        executionMode: "batch",
        libraryId,
        source: { kind: "directory", scanDir, recursive: true },
      });
      await waitForScrapeRunStatus(fastify, token, runId, "completed");
      return await services.scrape.snapshot({ taskId: runId });
    };
    const scan = async (): Promise<LibraryScan> => {
      expect(await call("library.scan", { id: libraryId })).toMatchObject({ status: "running" });
      await expect(
        services.scrape.start({
          executionMode: "batch",
          libraryId,
          source: { kind: "directory", scanDir: output, recursive: true },
        }),
      ).rejects.toThrow("A library scan is running");
      await expect
        .poll(async () => (await services.libraryScan.report(libraryId))?.status, { timeout: 10_000 })
        .not.toBe("running");
      const report = await services.libraryScan.report(libraryId);
      if (!report) throw new Error("Expected a scan report");
      expect(report.error).toBeUndefined();
      return report;
    };
    const { library } = (await services.persistence.getState()).repositories;

    await scrapeFolder(source);
    expect(library.summary({})).toMatchObject({ total: 3, issues: { duplicate: 0 } });
    const placed = Object.keys(await readFiles(output));
    if (placement === "strm") {
      // A link stays its movie's after someone edits its target, and one whose record is gone still names the video.
      await writeFile(placed.find((path) => path.endsWith("ABC-102.strm")) ?? "", "https://example.com/102.mp4\n");
      const { database } = await services.persistence.getState();
      database.sqlite.prepare("DELETE FROM library_item_assets WHERE kind = 'link' AND uri LIKE '%ABC-103%'").run();
    }

    const other = join(output, "Other tool");
    await put(join(other, "ABC-101", "ABC-101.mp4"), "second copy");
    await put(join(other, "ABC-101", "ABC-101.nfo"), nfo("ABC-101"));
    await put(join(other, "ABC-201.strm"), "https://example.com/201.mp4\n");
    await put(join(other, "ABC-201-4K.strm"), "https://example.com/201-4k.mp4\n");
    await put(join(other, "ABC-201.nfo"), nfo("ABC-201"));
    await put(join(other, "ABC-202.mp4"), "no NFO");
    await put(join(other, "ABC-203", "ABC-203.mp4"), "broken NFO");
    await put(join(other, "ABC-203", "ABC-203.nfo"), "<movie><title></title></movie>");
    await put(join(output, "Excluded", "ABC-205", "ABC-205.mp4"), "excluded");
    const before = await readFiles(root);

    const first = await scan();
    expect(first).toMatchObject({ status: "completed", added: 2, unscraped: 1 });
    expect(first.current).toBe(first.total);
    expect(first.rejected).toEqual([
      { path: join(other, "ABC-203", "ABC-203.mp4"), error: expect.stringContaining("Failed to parse NFO") },
    ]);
    // A video that lies in the output itself is played directly, so only the videos kept elsewhere lack a link.
    expect(first.problems.map(({ reason }) => reason).sort()).toEqual(
      placement === "strm" ? ["customTarget", "unregistered", "unregistered"] : [],
    );
    expect(library.summary({})).toMatchObject({ total: 5, multiVersion: 1, issues: { duplicate: 2 } });
    expect((await library.listEntries()).find(({ number }) => number === "ABC-201")?.title).toBe("Title ABC-201");
    expect(await readFiles(root)).toEqual(before);

    // A version placed beside a recorded movie, or beside its link, joins it, and what can't be read is reported.
    const folder = dirname(placed.find((path) => /ABC-101\.(mp4|strm)$/u.test(path)) ?? "");
    await put(join(folder, "ABC-101-4K.mp4"), "4K");
    const loop = join(other, "loop");
    await symlink(loop, loop);
    expect(await scan()).toMatchObject({ added: 1, unscraped: 1, inaccessible: { count: 1, paths: [loop] } });
    await rm(loop);
    expect((await scan()).inaccessible).toBeUndefined();
    expect(library.summary({})).toMatchObject({ total: 5, multiVersion: 2, issues: { duplicate: 2 } });

    // Maintenance reads a placed link as its movie, too.
    const { sessionId } = await call("maintenance.start", {
      source: { kind: "directory", scanDir: output, recursive: true },
      presetId: "import_local",
    });
    await expect.poll(async () => (await services.maintenance.getActiveSession())?.status).toBe("completed");
    await call("maintenance.execute", { sessionId });
    await expect
      .poll(
        async () =>
          (await services.maintenance.getActiveSession())?.phase === "apply" &&
          services.maintenance.getStatus()?.status,
      )
      .toBe("completed");
    expect(library.summary({}).total).toBe(6);

    if (placement === "strm") {
      // Organizing moves videos, which a link must not cause.
      const incoming = join(root, "incoming");
      await mkdir(incoming);
      const organized = await createTestLibrary(fastify, token, incoming, { outputPath: join(root, "organized") });
      await call("maintenance.start", {
        source: { kind: "directory", scanDir: folder, recursive: true },
        presetId: "local_organize",
        libraryId: organized.libraryId,
      });
      await expect.poll(async () => (await services.maintenance.getActiveSession())?.status).toBe("failed");
      expect((await services.maintenance.getActiveSession())?.previews).toEqual([
        expect.objectContaining({ status: "blocked", error: expect.stringContaining("Only a link to this video") }),
      ]);
    } else {
      // What a scan leaves out is what a scrape of the folder takes; the movies the library holds are not scraped again.
      await rm(join(other, "ABC-203"), { recursive: true });
      await put(join(other, "ABC-204", "ABC-204.mp4"), "no NFO");
      const scraped = await scrapeFolder(output);
      expect(scraped.items.map((item) => item.relativePath)).toEqual([expect.stringContaining("ABC-204.mp4")]);
      expect(await scan()).toMatchObject({ added: 0, unscraped: 0, rejected: [] });
    }

    // Without its folder nothing can be added, and the recorded files are still checked.
    await rename(output, join(root, "unmounted"));
    await call("library.scan", { id: libraryId });
    await expect
      .poll(async () => (await services.libraryScan.report(libraryId))?.status, { timeout: 10_000 })
      .toBe("failed");
    const failed = await services.libraryScan.report(libraryId);
    expect(failed?.error).toContain("does not exist or is inaccessible");
    expect(failed?.problems).not.toEqual([]);
  });
});
