import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { assertFoldersHoldNoOtherMovie } from "@mdcz/runtime/publication";
import { type AggregationResult, PosterWatermarkService } from "@mdcz/runtime/scrape";
import { ScrapeFailureError } from "@mdcz/runtime/scrape/scrapeFailure";
import { Website } from "@mdcz/shared/enums";
import type { ScrapeRunSnapshotDto } from "@mdcz/shared/serverDtos";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "./app";
import {
  closeTestServers,
  createTempRoot,
  createTestAggregation,
  createTestLibrary,
  createTestPngBytes,
  createTestServer,
  loginAsAdmin,
  startTestImageServer,
  waitForScrapeRunStatus,
} from "./app.testSupport";
import { ServerConfigService } from "./services/configService";
import type { ScrapeServiceResources } from "./services/scrapeService";

vi.mock("mediainfo.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("mediainfo.js")>()),
  // Test videos state their probed height in their content, e.g. "height=800".
  mediaInfoFactory: async () => ({
    analyzeData: async (size: () => number, read: (length: number, offset: number) => Promise<Uint8Array>) => {
      const height = /height=(\d+)/u.exec(Buffer.from(await read(size(), 0)).toString())?.[1];
      return { media: { track: height ? [{ "@type": "Video", Height: height }] : [] } };
    },
  }),
}));

const createAmbiguousUncensoredAggregation = (
  imageUrl: string,
): NonNullable<ScrapeServiceResources["aggregationService"]> => ({
  async aggregate(number: string): Promise<AggregationResult> {
    return {
      data: {
        title: `Runtime UC Title ${number}`,
        title_zh: `运行时无码标题 ${number}`,
        number,
        actors: ["Actor A"],
        genres: ["无码"],
        studio: "Runtime Studio",
        plot: "Runtime plot",
        release_date: "2024-01-15",
        thumb_url: imageUrl,
        poster_url: imageUrl,
        fanart_url: imageUrl,
        scene_images: [],
        website: Website.JAVDB,
      },
      sources: {
        title: Website.JAVDB,
      },
      imageAlternatives: {
        thumb_url: [],
        poster_url: [],
        scene_images: [],
        scene_image_sources: [],
      },
      stats: {
        totalSites: 1,
        successCount: 1,
        failedCount: 0,
        skippedCount: 0,
        siteResults: [{ site: Website.JAVDB, status: "success", elapsedMs: 1 }],
        totalElapsedMs: 1,
      },
    };
  },
});

const createGatedAggregation = (
  imageUrl: string,
): {
  aggregation: NonNullable<ScrapeServiceResources["aggregationService"]>;
  aggregatedNumbers: string[];
  firstCallStarted: Promise<void>;
  releaseFirstCall: () => void;
} => {
  const inner = createTestAggregation(imageUrl);
  const aggregatedNumbers: string[] = [];
  let resolveStarted!: () => void;
  let releaseFirstCall!: () => void;
  const firstCallStarted = new Promise<void>((resolve) => {
    resolveStarted = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    releaseFirstCall = resolve;
  });

  return {
    aggregatedNumbers,
    firstCallStarted,
    releaseFirstCall: () => {
      releaseFirstCall();
    },
    aggregation: {
      async aggregate(number): Promise<AggregationResult> {
        const isFirstCall = aggregatedNumbers.length === 0;
        aggregatedNumbers.push(number);
        if (isFirstCall) {
          resolveStarted();
          await gate;
        }
        return await inner.aggregate(number);
      },
    },
  };
};

afterEach(async () => {
  await closeTestServers();
});

beforeEach(() => {
  (
    globalThis as typeof globalThis & {
      __mdczImpitMock?: { fetch: (url: string, init?: RequestInit) => Promise<Response> };
    }
  ).__mdczImpitMock = {
    fetch: (url, init) => fetch(url, init),
  };
});

describe("buildServer scrape integration", () => {
  it.each([
    "files",
    "empty",
    "missing",
  ] as const)("validates directory admission before backend discovery (%s)", async (kind) => {
    const root = await createTempRoot("directory-task");
    const source = join(root, "source");
    const targetDir = join(root, "output");
    if (kind !== "missing") await mkdir(source);
    if (kind === "files") {
      await mkdir(join(source, "nested"));
      await writeFile(join(source, "nested", "ABC-123.mp4"), "video");
      await writeFile(join(source, "nested", "trailer.mp4"), "sidecar");
    }
    const { fastify, services } = await createTestServer({
      scrapeAggregation: createTestAggregation("https://unused.example/image.png"),
    });
    await services.config.update({
      download: {
        downloadThumb: false,
        downloadPoster: false,
        downloadFanart: false,
        downloadSceneImages: false,
        downloadTrailer: false,
      },
    });
    const token = await loginAsAdmin(fastify);
    const { libraryId } = await createTestLibrary(fastify, token, root, { outputPath: targetDir });
    const accepted = await fastify.inject({
      method: "POST",
      url: "/trpc/scrape.start",
      headers: { authorization: `Bearer ${token}` },
      payload: { executionMode: "batch", libraryId, source: { kind: "directory", scanDir: source, recursive: true } },
    });
    if (kind === "missing") {
      expect(accepted.statusCode).toBe(400);
      expect(accepted.body).toContain("Directory does not exist or is inaccessible");
      return;
    }
    expect(accepted.statusCode).toBe(200);
    const taskId = accepted.json().result.data.runId;
    await waitForScrapeRunStatus(fastify, token, taskId, "completed");
    const snapshot = await services.scrape.snapshot({ taskId });
    expect(snapshot.directorySource).toMatchObject({ scanDir: source, recursive: true });
    expect(snapshot.task.totalItems).toBe(kind === "files" ? 1 : 0);
    const manifest = await (await services.persistence.getState()).repositories.scrapeRuns.get(taskId);
    expect(manifest.items.map((item) => item.relativePath)).toEqual(
      kind === "files" ? ["source/nested/ABC-123.mp4"] : [],
    );
    expect(manifest.manifestFixedAt).not.toBeNull();
    if (kind !== "files") expect(manifest.items).toEqual([]);
  });

  it.each([
    "inPlace",
    "copy",
  ] as const)("leaves the videos a library already has out of folder scrapes (%s)", async (placement) => {
    const root = await createTempRoot("folder-scrape-owned");
    const source = join(root, "source");
    // In place, each movie needs a folder of its own.
    const addMovie = async (number: string) => {
      await mkdir(join(source, number), { recursive: true });
      await writeFile(join(source, number, `${number}.mp4`), "video");
    };
    await addMovie("ABC-123");
    const { fastify, services } = await createTestServer({
      scrapeAggregation: createTestAggregation("https://unused.example/image.png"),
    });
    await services.config.update({
      download: {
        downloadThumb: false,
        downloadPoster: false,
        downloadFanart: false,
        downloadSceneImages: false,
        downloadTrailer: false,
      },
    });
    const token = await loginAsAdmin(fastify);
    const { libraryId } = await createTestLibrary(fastify, token, root, {
      placement,
      ...(placement === "inPlace" ? { outputPath: "" } : {}),
    });
    const scrape = async (procedure: "start" | "rerunDirectory", payload: object) => {
      const response = await fastify.inject({
        method: "POST",
        url: `/trpc/scrape.${procedure}`,
        headers: { authorization: `Bearer ${token}` },
        payload,
      });
      expect(response.statusCode, response.body).toBe(200);
      const taskId: string = response.json().result.data.runId;
      await waitForScrapeRunStatus(fastify, token, taskId, "completed");
      const snapshot = await services.scrape.snapshot({ taskId });
      return {
        taskId,
        files: snapshot.items.map((item) => item.relativePath.split("/").at(-1)),
        discovery: { candidates: snapshot.discovery?.candidates, inLibrary: snapshot.discovery?.inLibrary },
      };
    };

    const first = await scrape("start", {
      executionMode: "batch",
      libraryId,
      source: { kind: "directory", scanDir: source, recursive: true },
    });
    await addMovie("XYZ-111");
    const rerun = await scrape("rerunDirectory", { taskId: first.taskId });
    const unchanged = await scrape("rerunDirectory", { taskId: first.taskId });

    expect([first, rerun, unchanged].map(({ files, discovery }) => ({ files, discovery }))).toEqual([
      { files: ["ABC-123.mp4"], discovery: { candidates: 1, inLibrary: 0 } },
      { files: ["XYZ-111.mp4"], discovery: { candidates: 1, inLibrary: 1 } },
      { files: [], discovery: { candidates: 0, inLibrary: 2 } },
    ]);
  });
  it.each([
    "conflict",
    "metadata",
  ] as const)("prepares the whole selection and isolates failures according to their scope (%s)", async (failure) => {
    const root = await createTempRoot("scrape-preflight-root");
    const numbers = ["XYZ-111", "ABF-981", "XYZ-222", "XYZ-333"];
    const files = new Map<string, string>();
    for (const number of numbers) {
      files.set(join(root, `${number}.mp4`), `source ${number}`);
    }
    for (const number of failure === "conflict" ? ["ABF-981", "XYZ-222"] : [])
      for (const suffix of [".mp4", ".nfo", "-poster.jpg"])
        files.set(join(root, `JAV_output/fixed/${number}/${number}${suffix}`), `existing ${number}${suffix}`);
    for (const [file, content] of files) {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, content);
    }
    const aggregation = createTestAggregation("https://unused.example/image.png");
    const aggregateOriginal = aggregation.aggregate.bind(aggregation);
    const aggregate = vi.spyOn(aggregation, "aggregate");
    aggregate.mockImplementation(async (...args) => {
      if (failure === "metadata" && args[0] === "ABF-981") throw new Error("Metadata failure");
      return await aggregateOriginal(...args);
    });
    const { fastify, services } = await createTestServer({ scrapeAggregation: aggregation });
    await services.config.update({
      download: {
        downloadThumb: false,
        downloadPoster: false,
        downloadFanart: false,
        downloadSceneImages: false,
        downloadTrailer: false,
      },
    });
    const token = await loginAsAdmin(fastify);
    const { rootId, libraryId } = await createTestLibrary(fastify, token, root, { folderTemplate: "fixed/{number}" });
    const state = await services.persistence.getState();
    const entry = await state.repositories.library.upsertEntry({
      movie: { title: "Original title", number: "ABF-981" },
      files: [
        {
          rootId,
          rootRelativePath: "JAV_output/fixed/ABF-981/ABF-981.mp4",
          fileId: `${rootId}:JAV_output/fixed/ABF-981/ABF-981.mp4`,
        },
      ],
    });
    const response = await fastify.inject({
      method: "POST",
      url: "/trpc/scrape.start",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        executionMode: "batch",
        refs: numbers.map((number) => ({ rootId, relativePath: `${number}.mp4` })),
        libraryId,
      },
    });
    expect(response.statusCode).toBe(200);
    const taskId = response.json().result.data.runId;
    await waitForScrapeRunStatus(fastify, token, taskId, "failed");
    const terminal = await services.scrape.snapshot({ taskId });
    if (failure === "metadata") {
      expect(terminal.task).toMatchObject({ status: "failed", failedCount: 1, skippedCount: 0, successCount: 3 });
      expect(aggregate).toHaveBeenCalledTimes(4);
      for (const number of ["XYZ-111", "XYZ-222", "XYZ-333"]) {
        expect(await readFile(join(root, `JAV_output/fixed/${number}/${number}.mp4`), "utf8")).toBe(`source ${number}`);
      }
      expect(await readFile(join(root, "ABF-981.mp4"), "utf8")).toBe("source ABF-981");
      return;
    }
    expect(terminal.task).toMatchObject({ status: "failed", failedCount: 2, skippedCount: 0, successCount: 2 });
    const conflict = `Target directory already contains a movie with the same name.\nSource: ${join(root, "XYZ-222.mp4")}\nDestination: ${join(root, "JAV_output/fixed/XYZ-222/XYZ-222.mp4")}`;
    expect(terminal.task.error).toBe(conflict);
    expect(terminal.items.find((item) => item.relativePath === "XYZ-222.mp4")?.error).toBe(conflict);
    expect(aggregate).toHaveBeenCalledTimes(4);
    expect((await services.scrape.liveRuns()).runs).toEqual([]);
    expect((await services.scrape.history({ taskId })).runs).toHaveLength(1);
    expect(await state.repositories.library.getEntryById(entry.id)).toEqual(entry);
    // The library movie's file holds the name, and the new file has no resolution to label it with.
    expect(terminal.items.find((item) => item.relativePath === "ABF-981.mp4")?.error).toContain(
      "Versions of ABF-981 would share the name ABF-981: the version already in the library, ABF-981.mp4 (14 B, resolution unknown).",
    );
    for (const number of ["ABF-981", "XYZ-222"]) {
      expect(await readFile(join(root, `${number}.mp4`), "utf8")).toBe(`source ${number}`);
      expect(await readFile(join(root, `JAV_output/fixed/${number}/${number}.mp4`), "utf8")).toBe(
        `existing ${number}.mp4`,
      );
    }
    for (const number of ["XYZ-111", "XYZ-333"]) {
      await expect(stat(join(root, `${number}.mp4`))).rejects.toMatchObject({ code: "ENOENT" });
      expect(await readFile(join(root, `JAV_output/fixed/${number}/${number}.mp4`), "utf8")).toBe(`source ${number}`);
    }
  });

  it.each([
    "move",
    "strm",
  ] as const)("keeps what version names add, suffixes the rest by resolution, attaches later versions and keeps other movies out of its folder (%s)", async (placement) => {
    const root = await createTempRoot("scrape-versions-root");
    for (const [name, content] of [
      ["ABC-123.mp4", "height=800"],
      ["ABC-123-4K.mp4", "height=2160"],
      ["ABC-123-LTX.mp4", "height=800"],
      ["DEF-456.mp4", "copy"],
      ["DEF-456-2.mp4", "copy"],
      ["XYZ-999.mp4", "other"],
    ])
      await writeFile(join(root, name), content);
    const outputRoot = placement === "move" ? join(root, "JAV_output") : await createTempRoot("scrape-versions-output");
    // Folder names are cut to 60 characters, so every title starting with this prefix names the same folder.
    const titlePrefix = "很长的系列标题".repeat(10);
    const { fastify, services } = await createTestServer({
      scrapeAggregation: createTestAggregation("https://unused.example/image.png", { titlePrefix }),
    });
    const collected = vi.spyOn(services.actorSync, "collect");
    await services.config.update({
      download: {
        downloadThumb: false,
        downloadPoster: false,
        downloadFanart: false,
        downloadSceneImages: false,
        downloadTrailer: false,
      },
    });
    const token = await loginAsAdmin(fastify);
    const { rootId, libraryId } = await createTestLibrary(fastify, token, root, {
      placement,
      outputPath: outputRoot,
      folderTemplate: "fixed/{title}",
    });
    const scrape = async (names: string[], status: "completed" | "failed" = "completed") => {
      const response = await fastify.inject({
        method: "POST",
        url: "/trpc/scrape.start",
        headers: { authorization: `Bearer ${token}` },
        payload: {
          executionMode: "batch",
          refs: names.map((name) => ({ rootId, relativePath: name })),
          libraryId,
        },
      });
      const taskId = response.json().result.data.runId;
      await waitForScrapeRunStatus(fastify, token, taskId, status);
      return await services.scrape.snapshot({ taskId });
    };
    const output = join(outputRoot, "fixed", titlePrefix.slice(0, 60));
    const ext = placement === "move" ? ".mp4" : ".strm";
    // The version each published name plays, and where a rescrape finds it.
    const published = [
      { name: "ABC-123", source: "ABC-123.mp4", content: "height=800" },
      { name: "ABC-123-4K", source: "ABC-123-4K.mp4", content: "height=2160" },
      { name: "ABC-123 - 1080p", source: "extra/ABC-123.mp4", content: "height=1080" },
      { name: "ABC-123-LTX", source: "ABC-123-LTX.mp4", content: "height=800" },
    ].map((version) => ({
      ...version,
      ref: placement === "move" ? relative(root, join(output, `${version.name}.mp4`)) : version.source,
    }));
    const { repositories } = await services.persistence.getState();

    const first = await scrape(
      ["ABC-123.mp4", "ABC-123-4K.mp4", "ABC-123-LTX.mp4", "DEF-456.mp4", "DEF-456-2.mp4"],
      "failed",
    );
    await mkdir(join(root, "extra"));
    await writeFile(join(root, "extra/ABC-123.mp4"), "height=1080");
    const preview = await services.scans.candidates({ scanDir: join(root, "extra"), recursive: false, libraryId });
    expect(preview.candidates[0].existingVersions).toBe(3);
    expect((await scrape(["extra/ABC-123.mp4"])).items[0].existingVersions).toBe(3);
    expect((await scrape([published[0].ref])).items[0].existingVersions).toBeUndefined();
    await scrape([published[1].ref]);
    const other = await scrape(["XYZ-999.mp4"], "failed");
    expect(other.items[0]?.removed).toBeUndefined();

    for (const item of first.items.filter((item) => item.relativePath.startsWith("DEF-456")))
      expect(item.error).toContain(
        "Versions of DEF-456 would share the name DEF-456: DEF-456.mp4 (4 B, resolution unknown), DEF-456-2.mp4 (4 B, resolution unknown).",
      );
    expect(other.items[0]?.error).toContain("add {number} to the library's folder template");
    // A template that already has {number} can't be fixed by adding it.
    await expect(
      assertFoldersHoldNoOtherMovie({
        target: { placement, folderTemplate: "fixed/{number}" },
        movieId: "other-movie",
        sourcePaths: [join(root, "XYZ-999.mp4")],
        folders: [output],
        library: repositories.library,
      }),
    ).rejects.toThrow("remove one of the two from the library");
    for (const name of ["XYZ-999.mp4", "DEF-456.mp4", "DEF-456-2.mp4"])
      await expect(stat(join(root, name))).resolves.toBeDefined();
    // 重新合并 rewrites the movie's NFO and records without placing its links again.
    repositories.siteResults.record("ABC-123", [
      {
        site: Website.DMM,
        status: "success",
        elapsedMs: 1,
        data: { number: "ABC-123", title: "Remerged", actors: [], genres: [], scene_images: [], website: Website.DMM },
      },
    ]);
    const remerge = await fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.start",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        presetId: "remerge",
        libraryId,
        refs: published.map((version) => ({ rootId, relativePath: version.ref })),
      },
    });
    const sessionId: string = remerge.json().result.data.sessionId;
    const settled = async (phase: "preview" | "apply") =>
      await expect
        .poll(async () => {
          const session = await services.maintenance.getActiveSession();
          return session?.id === sessionId && session.phase === phase ? session.status : undefined;
        })
        .toBe("completed");
    await settled("preview");
    await fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.execute",
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId },
    });
    await settled("apply");
    expect((await readdir(output)).sort()).toEqual(
      [...published.map((version) => `${version.name}${ext}`), "ABC-123.nfo", "movie.nfo"].sort(),
    );
    // Media servers play the placed file, which is the link when the video stays at its source.
    const placedPaths = (names: string[]) => names.map((name) => join(output, `${name}${ext}`)).sort();
    const reported = collected.mock.calls.map(([, { videos }]) => [...videos].sort());
    expect(reported[0]).toEqual(placedPaths(["ABC-123", "ABC-123-4K", "ABC-123-LTX"]));
    expect(reported.at(-1)).toEqual(placedPaths(published.map((version) => version.name)));
    for (const version of published)
      expect(await readFile(join(output, `${version.name}${ext}`), "utf8")).toBe(
        placement === "move" ? version.content : `${join(root, version.source)}\n`,
      );
    for (const nfo of ["ABC-123.nfo", "movie.nfo"])
      expect(await readFile(join(output, nfo), "utf8")).toContain("<title>Remerged</title>");
    const [movie, ...others] = await repositories.library.listEntries();
    expect(others).toEqual([]);
    expect(movie.files.map((file) => file.rootRelativePath).sort()).toEqual(
      published.map((version) => version.ref).sort(),
    );
    expect(movie.title).toBe("Remerged");
    const links = movie.assets.flatMap((asset) =>
      asset.kind === "link"
        ? [
            [
              movie.files.find((file) => file.id === asset.fileId)?.rootRelativePath,
              asset.relativePath?.split("/").at(-1),
            ],
          ]
        : [],
    );
    expect(links.sort()).toEqual(
      placement === "move" ? [] : published.map((version) => [version.ref, `${version.name}.strm`]).sort(),
    );
    for (const file of movie.files) {
      const detail = await fastify.inject({
        method: "GET",
        url: `/trpc/scrape.result?input=${encodeURIComponent(JSON.stringify({ id: file.id }))}`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(detail.statusCode).toBe(200);
      expect(detail.json().result.data.result).toMatchObject({
        outputRootId: file.rootId,
        outputRelativePath: file.rootRelativePath,
        crawlerData: { number: "ABC-123" },
      });
    }
    // Removing a version whose source is gone takes down the link MDCz made for it, never a video or a link
    // someone pointed elsewhere.
    const [, , hd, ltx] = published;
    const checkFiles = async () => {
      await services.library.checkFiles(libraryId);
      await vi.waitFor(async () => expect((await services.library.fileCheck(libraryId))?.status).toBe("completed"));
      return (await services.library.fileCheck(libraryId))?.problems ?? [];
    };
    expect(await checkFiles()).toEqual([]);
    if (placement === "strm") {
      const missing = join(output, `${hd.name}.strm`);
      await rm(missing);
      const [problem] = await checkFiles();
      if (!problem.repairableLinkId) throw new Error("Expected a repairable STRM");
      const repair = { libraryId, fileId: problem.fileId, linkId: problem.repairableLinkId };
      await services.library.rebuildLink(repair);
      expect((await services.library.fileCheck(libraryId))?.problems).toEqual([]);
      expect(await readFile(missing, "utf8")).toBe(`${join(root, hd.source)}\n`);
      await rm(join(root, ltx.source));
      await writeFile(join(output, `${hd.name}.strm`), "https://example.com/hd.mp4\n");
      await expect(services.library.rebuildLink(repair)).rejects.toMatchObject({ code: "EEXIST" });
      expect(
        (await services.library.compare(movie.id)).map((detail) => detail.video?.height ?? 0).sort((a, b) => a - b),
      ).toEqual([0, 800, 1080, 2160]);
      expect((await checkFiles()).map(({ reason }) => reason).sort()).toEqual(["customTarget", "missingFile"]);
      const relativePath = "replacement.mp4";
      await writeFile(join(root, relativePath), "height=2160");
      const fileId = movie.files.find((file) => file.rootRelativePath === ltx.ref)?.id;
      if (!fileId) throw new Error("Missing LTX version");
      const { entry } = await services.library.relink({ fileId, rootId, relativePath });
      expect(entry.fileRefs.find((file) => file.id === fileId)).toMatchObject({
        relativePath,
        resolution: "2160p",
        available: true,
      });
      expect(await readFile(join(output, `${ltx.name}.strm`), "utf8")).toBe(`${join(root, relativePath)}\n`);
      expect(await readFile(join(output, `${hd.name}.strm`), "utf8")).toBe("https://example.com/hd.mp4\n");
    }
    for (const version of [hd, ltx]) {
      const removal = await fastify.inject({
        method: "POST",
        url: "/trpc/library.removeFile",
        headers: { authorization: `Bearer ${token}` },
        payload: { fileId: movie.files.find((file) => file.rootRelativePath === version.ref)?.id },
      });
      expect(removal.statusCode).toBe(200);
    }
    expect((await readdir(output)).sort()).toEqual(
      [
        ...published.filter((version) => placement === "move" || version !== ltx).map((version) => version.name + ext),
        "ABC-123.nfo",
        "movie.nfo",
      ].sort(),
    );
    expect((await repositories.library.getEntryById(movie.id)).files).toHaveLength(2);
  });

  it("indexes scraped output and resolves its details and poster editing after restart", async () => {
    const root = await createTempRoot("scrape-runtime-root");
    const actorRoot = await createTempRoot("actor-root");
    const actorPhotoPath = join(actorRoot, "Actor A.jpg");
    await writeFile(join(root, "ABC-123.mp4"), "video");
    await writeFile(actorPhotoPath, createTestPngBytes());
    const imageServer = await startTestImageServer();
    const { fastify, services } = await createTestServer({
      scrapeAggregation: createTestAggregation(`${imageServer.url}/image.png`, {
        actorPhotoPath,
        director: "Runtime Director",
        trailerUrl: "https://example.com/runtime-trailer.mp4",
        trailerSourceUrl: "https://example.com/runtime-trailer-source.mp4",
      }),
    });
    const taskEvents: unknown[] = [];
    const unsubscribeTaskEvents = services.taskEvents.subscribe((event) => {
      taskEvents.push(event);
    });
    const token = await loginAsAdmin(fastify);
    const { rootId, libraryId } = await createTestLibrary(fastify, token, root);
    await fastify.inject({
      method: "POST",
      url: "/trpc/config.update",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        download: { downloadSceneImages: false, downloadTrailer: false, nfoIgnoreFields: ["director"] },
        paths: { actorPhotoFolder: actorRoot },
      },
    });

    const startResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/scrape.start",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        executionMode: "batch",
        refs: [{ rootId, relativePath: "ABC-123.mp4" }],
        libraryId,
      },
    });
    const taskId = startResponse.json().result.data.runId;
    expect(startResponse.json().result.data).toEqual({ runId: taskId });

    await waitForScrapeRunStatus(fastify, token, taskId, "completed");

    const scrapeHistoryResponse = await fastify.inject({
      method: "GET",
      url: `/trpc/scrape.history?input=${encodeURIComponent(JSON.stringify({ taskId }))}`,
      headers: { authorization: `Bearer ${token}` },
    });
    const scrapeResult = scrapeHistoryResponse.json().result.data.results[0];
    const liveRuns = await services.scrape.liveRuns();
    expect(liveRuns.runs).toEqual([]);
    const terminalResponse = await fastify.inject({
      method: "GET",
      url: `/trpc/scrape.snapshot?input=${encodeURIComponent(JSON.stringify({ taskId }))}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(terminalResponse.statusCode).toBe(200);
    expect(terminalResponse.json().result.data).toMatchObject({
      task: { id: taskId, status: "completed", continuity: "final", successCount: 1, error: null },
      progress: { percent: 100 },
      items: [
        expect.objectContaining({
          resultId: scrapeResult.id,
          status: "success",
          crawlerData: scrapeResult.crawlerData,
          assets: expect.arrayContaining([expect.objectContaining({ kind: "poster", type: "local" })]),
        }),
      ],
    });
    expect(scrapeHistoryResponse.json().result.data.runs[0].executionMode).toBe("batch");
    const video = { rootId, relativePath: "JAV_output/Actor A/ABC-123/ABC-123.mp4" };
    const cropSessionResponse = await fastify.inject({
      method: "GET",
      url: `/trpc/scrape.posterCropSession?input=${encodeURIComponent(JSON.stringify(video))}`,
      headers: { authorization: `Bearer ${token}` },
    });
    const cropSession = cropSessionResponse.json().result.data;
    const cropSaveResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/scrape.posterCropSave",
      headers: { authorization: `Bearer ${token}` },
      payload: { ...video, crop: cropSession.initialCrop },
    });

    const libraryResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/library.list",
      headers: { authorization: `Bearer ${token}` },
      payload: { query: "ABC-123", limit: 20 },
    });
    const entry = libraryResponse.json().result.data.entries[0];
    const availabilityResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/library.availability",
      headers: { authorization: `Bearer ${token}` },
      payload: { ids: [entry.id] },
    });
    const detailResponse = await fastify.inject({
      method: "GET",
      url: `/trpc/library.detail?input=${encodeURIComponent(JSON.stringify({ id: entry.id }))}`,
      headers: { authorization: `Bearer ${token}` },
    });
    const overviewResponse = await fastify.inject({
      method: "GET",
      url: "/trpc/overview.summary",
      headers: { authorization: `Bearer ${token}` },
    });
    const assetResponse = await fastify.inject({
      method: "GET",
      url: `/api/library/assets/${encodeURIComponent(rootId)}/${encodeURI("JAV_output/Actor A/ABC-123/poster.png")}?token=${encodeURIComponent(token)}`,
    });
    const unauthorizedAssetResponse = await fastify.inject({
      method: "GET",
      url: `/api/library/assets/${encodeURIComponent(rootId)}/${encodeURI("JAV_output/Actor A/ABC-123/poster.png")}`,
    });
    const escapingAssetResponse = await fastify.inject({
      method: "GET",
      url: `/api/library/assets/${encodeURIComponent(rootId)}/..%2Fconfig%2Fdefault.png?token=${encodeURIComponent(token)}`,
    });
    const outputRelativePath = "JAV_output/Actor A/ABC-123/ABC-123.mp4";
    const nfoRelativePath = "JAV_output/Actor A/ABC-123/ABC-123.nfo";
    const nfoContent = await readFile(join(root, nfoRelativePath), "utf8");
    const actorPhotoContent = await readFile(join(root, "JAV_output/Actor A/ABC-123/.actors/Actor A.jpg"));
    const posterContent = await readFile(join(root, "JAV_output/Actor A/ABC-123/poster.png"));

    expect(libraryResponse.statusCode).toBe(200);
    expect(cropSessionResponse.statusCode).toBe(200);
    expect(cropSession.sourceRelativePath).toBe("JAV_output/Actor A/ABC-123/thumb.png");
    expect(cropSession.targetRelativePath).toBe("JAV_output/Actor A/ABC-123/poster.png");
    expect(cropSaveResponse.statusCode).toBe(200);
    expect(cropSaveResponse.json().result.data.revision).toEqual(expect.any(String));
    expect(libraryResponse.json().result.data.total).toBe(1);
    expect(entry).toMatchObject({
      actors: ["Actor A"],
      available: "unchecked",
      mediaIdentity: "ABC-123",
      number: "ABC-123",
      fileRefs: [
        expect.objectContaining({ fileName: "ABC-123.mp4", rootId, rootDisplayName: root.split(/[\\/]+/u).at(-1) }),
      ],
    });
    expect(entry.fileRefs.find((file: { id: string }) => file.id === entry.displayFileId)?.relativePath).toBe(
      outputRelativePath,
    );
    expect(availabilityResponse.statusCode).toBe(200);
    expect(availabilityResponse.json().result.data.entries[0]).toMatchObject({
      id: entry.id,
      available: "available",
      fileRefs: [expect.objectContaining({ available: true })],
    });
    expect(entry.thumbnailPath).toBe("JAV_output/Actor A/ABC-123/poster.png");
    expect(detailResponse.statusCode).toBe(200);
    expect(detailResponse.json().result.data.entry.crawlerData).toMatchObject({
      number: "ABC-123",
      studio: "Runtime Studio",
      title: "Runtime Title ABC-123",
      website: "javdb",
    });
    expect(detailResponse.json().result.data.entry.fileRefs[0]).toMatchObject({
      relativePath: outputRelativePath,
      available: true,
    });
    expect(detailResponse.json().result.data.entry.assets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "thumb", uri: "JAV_output/Actor A/ABC-123/thumb.png" }),
        expect.objectContaining({ kind: "poster", uri: "JAV_output/Actor A/ABC-123/poster.png" }),
      ]),
    );
    expect(scrapeResult.assets).toEqual(
      expect.arrayContaining([
        { type: "local", kind: "poster", file: { rootId, relativePath: "JAV_output/Actor A/ABC-123/poster.png" } },
        { type: "local", kind: "thumb", file: { rootId, relativePath: "JAV_output/Actor A/ABC-123/thumb.png" } },
      ]),
    );
    // `downloadTrailer: false` skips writing the file and the NFO entry, but the source site's URL
    // still reaches the detail view as a remote ref.
    expect(scrapeResult.assets).toContainEqual({
      type: "remote",
      kind: "trailer",
      url: "https://example.com/runtime-trailer-source.mp4",
    });
    expect(nfoContent).toContain("Runtime Title ABC-123");
    expect(nfoContent).not.toContain(".actors/");
    expect(nfoContent).not.toContain("<director>Runtime Director</director>");
    expect(actorPhotoContent.length).toBeGreaterThan(8000);
    expect(posterContent.length).toBeGreaterThan(0);
    expect(assetResponse.statusCode).toBe(200);
    expect(assetResponse.headers["content-type"]).toContain("image/png");
    expect(Buffer.from(assetResponse.rawPayload).length).toBe(posterContent.length);
    expect(unauthorizedAssetResponse.statusCode).toBe(401);
    expect(escapingAssetResponse.statusCode).toBe(400);
    expect(overviewResponse.json().result.data.recentAcquisitions[0]).toMatchObject({
      id: entry.id,
      rootId,
      number: "ABC-123",
      available: true,
    });
    await expect
      .poll(() => taskEvents)
      .toContainEqual(expect.objectContaining({ kind: "invalidate", resources: ["library"] }));
    unsubscribeTaskEvents();

    await fastify.close();
    const restarted = buildServer({
      services: { config: new ServerConfigService(services.config.runtimePaths) },
      webStaticDir: false,
    });
    try {
      const snapshot = await restarted.services.scrape.snapshot({ taskId });
      expect(snapshot.items).toEqual([]);
      const detail = await restarted.services.scrape.result(entry.displayFileId);
      expect(detail.result).toMatchObject({
        id: entry.displayFileId,
        rootId,
        outputRootId: rootId,
        relativePath: outputRelativePath,
        outputRelativePath,
        nfoRootId: rootId,
        nfoRelativePath,
        crawlerData: { number: "ABC-123", title: "Runtime Title ABC-123" },
        assets: expect.arrayContaining([
          { type: "local", kind: "poster", file: { rootId, relativePath: entry.thumbnailPath } },
        ]),
      });
      const crop = await restarted.services.scrape.posterCropSession(video);
      expect(crop).toMatchObject({
        sourceRelativePath: cropSession.sourceRelativePath,
        targetRelativePath: cropSession.targetRelativePath,
      });
      await expect(
        restarted.services.scrape.posterCropSave({
          ...video,
          crop: crop?.initialCrop ?? { x: 0, y: 0, width: 1, height: 1 },
        }),
      ).resolves.toMatchObject({ revision: expect.any(String) });
    } finally {
      await restarted.fastify.close();
    }
  });

  it("applies configured badges to the poster and the landscape image, and drops the image once it is off", async () => {
    const root = await createTempRoot("scrape-runtime-watermark");
    await writeFile(join(root, "ABC-123.mp4"), "video");
    const sourcePoster = Buffer.concat([
      await sharp({
        create: {
          width: 400,
          height: 600,
          channels: 3,
          background: { r: 240, g: 240, b: 240 },
        },
      })
        .png()
        .toBuffer(),
      Buffer.alloc(9000),
    ]);
    const imageServer = await startTestImageServer(sourcePoster);
    const { fastify, services } = await createTestServer({
      scrapeAggregation: createTestAggregation(`${imageServer.url}/image.png`),
    });
    const token = await loginAsAdmin(fastify);
    const { rootId, libraryId } = await createTestLibrary(fastify, token, root);
    await fastify.inject({
      method: "POST",
      url: "/trpc/config.update",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        download: {
          downloadSceneImages: false,
          downloadTrailer: false,
          tagBadges: true,
          landscapeBadges: true,
          tagBadgeItems: [{ condition: "censored", corner: "bottomRight" }],
        },
      },
    });
    const scrape = async (relativePath: string) => {
      const startResponse = await fastify.inject({
        method: "POST",
        url: "/trpc/scrape.start",
        headers: { authorization: `Bearer ${token}` },
        payload: { executionMode: "batch", refs: [{ rootId, relativePath }], libraryId },
      });
      expect(startResponse.statusCode, startResponse.body).toBe(200);
      await waitForScrapeRunStatus(fastify, token, startResponse.json().result.data.runId, "completed");
    };
    const movieDir = "JAV_output/Actor A/ABC-123";
    await scrape("ABC-123.mp4");

    const expectedPosterPath = join(root, "expected-poster.png");
    await writeFile(expectedPosterPath, sourcePoster);
    await new PosterWatermarkService({ dataDir: root }).applyTagBadges(
      expectedPosterPath,
      [{ condition: "censored", corner: "bottomRight" }],
      (await services.config.get()).download,
    );

    const serverPoster = await readFile(join(root, movieDir, "poster.png"));
    const expectedPoster = await readFile(expectedPosterPath);
    const [serverPixels, expectedPixels, sourcePixels] = await Promise.all([
      sharp(serverPoster).raw().toBuffer(),
      sharp(expectedPoster).raw().toBuffer(),
      sharp(sourcePoster).raw().toBuffer(),
    ]);
    expect(serverPixels.equals(sourcePixels)).toBe(false);
    expect(serverPixels).toEqual(expectedPixels);

    const landscapePath = join(root, movieDir, "landscape.jpg");
    const landscape = await readFile(landscapePath);
    expect(await sharp(landscape).metadata()).toMatchObject({ width: 400, height: 225 });
    await services.config.update({ download: { downloadPoster: false, tagBadges: false } });
    await scrape(`${movieDir}/ABC-123.mp4`);
    expect(await readFile(landscapePath)).toEqual(landscape);
    await services.config.update({ download: { landscapeBadges: false } });
    await scrape(`${movieDir}/ABC-123.mp4`);
    await expect(readFile(landscapePath)).rejects.toMatchObject({ code: "ENOENT" });

    const destination = join(root, "JAV_output", "Actor A", "ABC-124");
    await mkdir(destination);
    await writeFile(join(root, "ABC-124.mp4"), "video");
    await writeFile(join(destination, "movie.nfo"), "invalid NFO");
    await writeFile(join(destination, "landscape.jpg"), "foreign");
    await scrape("ABC-124.mp4");
    expect(await readFile(join(destination, "ABC-124.mp4"), "utf8")).toBe("video");
    expect(await readFile(join(destination, "landscape.jpg"), "utf8")).toBe("foreign");
  });

  it.each([
    ["inPlace", "https://cloud.invalid/ABC-123.mp4"],
    ["move", "cloud/ABC-123.mp4"],
    ["strm", "https://cloud.invalid/ABC-123.mp4"],
  ] as const)("scrapes a .strm stub source without reading its target (%s)", async (placement, target) => {
    const root = await createTempRoot("stub-source");
    const output = await createTempRoot("stub-output");
    await writeFile(join(root, "ABC-123.strm"), `${target}\n`);
    const imageServer = await startTestImageServer();
    const { fastify, services } = await createTestServer({
      scrapeAggregation: createTestAggregation(`${imageServer.url}/image.png`),
    });
    const token = await loginAsAdmin(fastify);
    const headers = { authorization: `Bearer ${token}` };
    const probe = await fastify.inject({
      method: "GET",
      url: `/trpc/libraries.probeStubs?input=${encodeURIComponent(JSON.stringify({ sourcePath: root }))}`,
      headers,
    });
    const { rootId, libraryId } = await createTestLibrary(fastify, token, root, { placement, outputPath: output });
    await services.config.update({ download: { downloadSceneImages: false, downloadTrailer: false } });
    const started = await fastify.inject({
      method: "POST",
      url: "/trpc/scrape.start",
      headers,
      payload: { executionMode: "batch", refs: [{ rootId, relativePath: "ABC-123.strm" }], libraryId },
    });
    const taskId = started.json().result.data.runId;

    expect(probe.json().result.data).toEqual({ hasStubs: true });
    if (placement === "strm") {
      // A stub of a stub would point at MDCz's copy of a link, never at the video.
      await waitForScrapeRunStatus(fastify, token, taskId, "failed");
      expect((await services.scrape.snapshot({ taskId })).items[0]?.error).toContain(
        "A .strm source is already a link",
      );
      return;
    }
    await waitForScrapeRunStatus(fastify, token, taskId, "completed");
    const stub = placement === "inPlace" ? join(root, "ABC-123.strm") : join(output, "Actor A/ABC-123/ABC-123.strm");
    // A moved stub's relative target is resolved against where the stub was, so it still reaches the video.
    expect(await readFile(stub, "utf8")).toBe(`${placement === "move" ? join(root, target) : target}\n`);
    expect(await readFile(join(dirname(stub), "ABC-123.nfo"), "utf8")).toContain("Runtime Title ABC-123");
    if (placement === "move") await expect(stat(join(root, "ABC-123.strm"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it.each([
    "metadataOnly",
    "strm",
  ] as const)("serves metadata beside an untouched source and keeps its outputs but the link when removed (%s)", async (placement) => {
    const mediaRoot = await createTempRoot("separate-metadata-media");
    const metadataRoot = await createTempRoot("separate-metadata-local");
    const nextMetadataRoot = await createTempRoot("separate-metadata-local-next");
    await writeFile(join(mediaRoot, "ABC-123.mp4"), "video");
    await writeFile(join(mediaRoot, "ABC-123.en.forced.srt"), "subtitle");
    await writeFile(join(mediaRoot, "poster.jpg"), "source poster");
    const imageServer = await startTestImageServer();
    const { fastify, services } = await createTestServer({
      scrapeAggregation: createTestAggregation(`${imageServer.url}/image.png`),
    });
    const token = await loginAsAdmin(fastify);
    const { rootId, libraryId } = await createTestLibrary(fastify, token, mediaRoot, {
      placement,
      outputPath: metadataRoot,
      fileTemplate: "{number}_output",
    });
    await services.config.update({ download: { downloadSceneImages: false, downloadTrailer: false } });

    const startResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/scrape.start",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        executionMode: "batch",
        refs: [{ rootId, relativePath: "ABC-123.mp4" }],
        libraryId,
      },
    });
    const taskId = startResponse.json().result.data.runId;
    await waitForScrapeRunStatus(fastify, token, taskId, "completed");

    const historyResponse = await fastify.inject({
      method: "GET",
      url: `/trpc/scrape.history?input=${encodeURIComponent(JSON.stringify({ taskId }))}`,
      headers: { authorization: `Bearer ${token}` },
    });
    const result = historyResponse.json().result.data.results[0];
    const directory = "Actor A/ABC-123";
    const outputRelativePath = "ABC-123.mp4";
    const nfoRelativePath = `${directory}/ABC-123_output.nfo`;
    const posterRelativePath = `${directory}/poster.png`;

    expect(result).toMatchObject({
      rootId,
      outputRelativePath,
      nfoRelativePath,
      nfoRootId: expect.any(String),
      status: "success",
    });
    expect(result.nfoRootId).not.toBe(rootId);
    await expect(readFile(join(mediaRoot, outputRelativePath), "utf8")).resolves.toBe("video");
    await expect(readFile(join(mediaRoot, nfoRelativePath), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(join(metadataRoot, nfoRelativePath), "utf8")).resolves.toContain("Runtime Title ABC-123");
    const posterContent = await readFile(join(metadataRoot, posterRelativePath));
    expect([...posterContent.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const strm = readFile(join(metadataRoot, directory, "ABC-123_output.strm"), "utf8");
    if (placement === "strm") await expect(strm).resolves.toBe(`${join(mediaRoot, "ABC-123.mp4")}\n`);
    else await expect(strm).rejects.toMatchObject({ code: "ENOENT" });

    const rootsResponse = await fastify.inject({
      method: "GET",
      url: "/trpc/mediaRoots.list",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(rootsResponse.json().result.data.roots.map((root: { id: string }) => root.id)).toContain(result.nfoRootId);
    await fastify.inject({
      method: "POST",
      url: "/trpc/libraries.update",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        id: libraryId,
        settings: { name: "Library", sourcePath: mediaRoot, outputPath: nextMetadataRoot, placement },
      },
    });
    const nextMetadataRootRecord = await fastify.inject({
      method: "POST",
      url: "/trpc/mediaRoots.ensurePath",
      headers: { authorization: `Bearer ${token}` },
      payload: { hostPath: nextMetadataRoot },
    });
    const rootsAfterMetadataChange = await fastify.inject({
      method: "GET",
      url: "/trpc/mediaRoots.list",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(nextMetadataRootRecord.json().result.data.id).not.toBe(result.nfoRootId);
    expect(rootsAfterMetadataChange.json().result.data.roots.map((root: { id: string }) => root.id)).toEqual(
      expect.arrayContaining([result.nfoRootId, nextMetadataRootRecord.json().result.data.id]),
    );

    const assetResponse = await fastify.inject({
      method: "GET",
      url: `/api/library/assets/${encodeURIComponent(result.nfoRootId)}/${encodeURI(posterRelativePath)}?token=${encodeURIComponent(token)}`,
    });
    expect(assetResponse.statusCode).toBe(200);

    const nfoResponse = await fastify.inject({
      method: "GET",
      url: `/trpc/scrape.nfoRead?input=${encodeURIComponent(
        JSON.stringify({
          rootId: result.nfoRootId,
          relativePath: nfoRelativePath,
          videoRelativePath: outputRelativePath,
        }),
      )}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(nfoResponse.statusCode).toBe(200);
    expect(nfoResponse.json().result.data.data).toMatchObject({ number: "ABC-123" });
    const state = await services.persistence.getState();
    const entry = await state.repositories.library.getEntry(rootId, outputRelativePath);
    expect(entry.assets.map((asset) => asset.kind)).toEqual(expect.arrayContaining(["nfo", "subtitle", "poster"]));
    await expect(readFile(join(mediaRoot, "ABC-123.en.forced.srt"), "utf8")).resolves.toBe("subtitle");
    const readChanges = async ({ task, libraryRevision }: ScrapeRunSnapshotDto) =>
      await services.scrape.snapshot({ taskId, known: { revision: task.revision, libraryRevision } });
    const beforeEdit = await services.scrape.snapshot({ taskId });
    expect((await readChanges(beforeEdit)).items).toEqual([]);
    const edit = await fastify.inject({
      method: "POST",
      url: "/trpc/scrape.nfoWrite",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        rootId: result.nfoRootId,
        relativePath: nfoRelativePath,
        data: { ...nfoResponse.json().result.data.data, title: "Edited independent output" },
        changedFields: ["title"],
      },
    });
    expect(edit.statusCode).toBe(200);
    expect(await readFile(join(metadataRoot, nfoRelativePath), "utf8")).toContain("Edited independent output");
    expect(await state.repositories.library.getEntryById(entry.id)).toMatchObject({
      title: "Edited independent output",
      crawlerDataJson: expect.stringContaining("Edited independent output"),
    });
    const afterEdit = await readChanges(beforeEdit);
    expect(afterEdit.items).toMatchObject([
      { status: "success", nfoRelativePath, crawlerData: { title: "Edited independent output" } },
    ]);
    expect((await readChanges(afterEdit)).items).toEqual([]);
    const video = { rootId, relativePath: outputRelativePath };
    const crop = await fastify.inject({
      method: "GET",
      url: `/trpc/scrape.posterCropSession?input=${encodeURIComponent(JSON.stringify(video))}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(crop.statusCode).toBe(200);
    expect(crop.json().result.data.rootId).toBe(result.nfoRootId);
    const savedCrop = await fastify.inject({
      method: "POST",
      url: "/trpc/scrape.posterCropSave",
      headers: { authorization: `Bearer ${token}` },
      payload: { ...video, crop: crop.json().result.data.initialCrop },
    });
    expect(savedCrop.statusCode).toBe(200);
    const retainedPath = `${directory}/checksum.txt`;
    await writeFile(join(metadataRoot, retainedPath), "retained resource");
    await state.repositories.library.upsertEntry({
      movie: {
        ...entry,
        assets: [
          ...entry.assets.filter((asset) => asset.fileId === null),
          {
            kind: "checksum",
            uri: retainedPath,
            rootId: result.nfoRootId,
            relativePath: retainedPath,
            published: true,
          },
        ],
      },
      files: [
        {
          ...entry,
          fileId: entry.files[0].id,
          rootId: entry.files[0].rootId,
          rootRelativePath: entry.files[0].rootRelativePath,
          assets: entry.assets.filter((asset) => asset.fileId === entry.files[0].id),
        },
      ],
    });
    const confirmed = await state.repositories.library.getEntryById(entry.id);
    expect(confirmed.assets.map((asset) => asset.kind)).toEqual(
      expect.arrayContaining(["nfo", "subtitle", "poster", "checksum"]),
    );
    expect(confirmed.assets).toContainEqual(
      expect.objectContaining({
        kind: "nfo",
        rootId: result.nfoRootId,
        relativePath: nfoRelativePath,
      }),
    );
    const localFiles = [
      { rootId: confirmed.files[0].rootId, relativePath: confirmed.files[0].rootRelativePath },
      ...confirmed.assets.flatMap((asset) =>
        asset.rootId && asset.relativePath && asset.kind !== "link"
          ? [{ rootId: asset.rootId, relativePath: asset.relativePath }]
          : [],
      ),
    ];
    const retained = await Promise.all(
      localFiles.map(async (file) => {
        const path = join((await state.repositories.mediaRoots.get(file.rootId)).hostPath, file.relativePath);
        return { path, bytes: await readFile(path) };
      }),
    );
    const removal = await fastify.inject({
      method: "POST",
      url: "/trpc/scrape.removeRecord",
      headers: { authorization: `Bearer ${token}` },
      payload: { rootId: confirmed.files[0].rootId, relativePath: confirmed.files[0].rootRelativePath },
    });
    expect(removal.statusCode).toBe(200);
    await expect(state.repositories.library.getEntryById(entry.id)).rejects.toThrow("not found");
    expect((await services.scrape.snapshot({ taskId })).items).toMatchObject([{ status: "success", removed: true }]);
    for (const file of retained) expect(await readFile(file.path)).toEqual(file.bytes);
    await expect(stat(join(metadataRoot, directory, "ABC-123_output.strm"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(join(mediaRoot, "poster.jpg"), "utf8")).toBe("source poster");
    expect(await readFile(join(mediaRoot, "ABC-123.mp4"), "utf8")).toBe("video");
    expect(await readFile(join(mediaRoot, "ABC-123.en.forced.srt"), "utf8")).toBe("subtitle");
  });

  it.each([
    "single",
    "multipart",
    "missing",
    "commit_failure",
  ] as const)("confirms a published uncensored movie from the pending list across its files (%s)", async (scenario) => {
    const root = await createTempRoot("ambiguous-uncensored-root");
    const names = scenario === "single" ? ["ABP-999-U.mp4"] : ["ABP-999-U-CD1.mp4", "ABP-999-U-CD2.mp4"];
    for (const name of names) await writeFile(join(root, name), "video");
    const imageServer = await startTestImageServer(
      Buffer.concat([
        await sharp({ create: { width: 400, height: 600, channels: 3, background: { r: 240, g: 240, b: 240 } } })
          .png()
          .toBuffer(),
        Buffer.alloc(9000),
      ]),
    );
    let aggregateCount = 0;
    const aggregation = createAmbiguousUncensoredAggregation(`${imageServer.url}/image.png`);
    const { fastify, services } = await createTestServer({
      scrapeAggregation: {
        async aggregate(...args) {
          aggregateCount += 1;
          if (aggregateCount > 1) throw new Error("confirmation must not scrape again");
          return await aggregation.aggregate(...args);
        },
      },
    });
    const token = await loginAsAdmin(fastify);
    const headers = { authorization: `Bearer ${token}` };
    const { rootId, libraryId } = await createTestLibrary(fastify, token, root);
    await services.config.update({
      download: { tagBadges: true, tagBadgeItems: [{ condition: "leak", corner: "topLeft" }] },
    });
    const startResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/scrape.start",
      headers,
      payload: { executionMode: "batch", refs: names.map((relativePath) => ({ rootId, relativePath })), libraryId },
    });
    await waitForScrapeRunStatus(fastify, token, startResponse.json().result.data.runId, "completed");
    const pendingItems = async () =>
      (await fastify.inject({ method: "GET", url: "/trpc/pending.list", headers })).json().result.data.items;
    const [item, ...others] = await pendingItems();
    expect(others).toEqual([]);
    expect(item).toMatchObject({ kind: "uncensored", libraryId });
    const state = await services.persistence.getState();
    const originalEntry = await state.repositories.library.getEntryById(item.movieId);
    expect(originalEntry.files).toHaveLength(names.length);
    await expect(readFile(join(root, names[0]))).rejects.toMatchObject({ code: "ENOENT" });

    if (scenario === "missing") await rm(join(root, originalEntry.files[1].rootRelativePath));
    // A movie whose folder was deleted by hand still holds the path this confirmation moves the video to.
    if (scenario === "single")
      state.repositories.library.writeEntry({ id: "deleted-by-hand" }, [
        { fileId: "deleted-by-hand", rootId, rootRelativePath: "JAV_output/Actor A/ABP-999-流出/ABP-999-流出.mp4" },
      ]);
    if (scenario === "commit_failure")
      vi.spyOn(state.repositories.pending, "delete").mockImplementation(() => {
        throw new Error("injected confirmation failure");
      });
    const originalFiles = await Promise.all(
      (await readdir(root, { recursive: true, withFileTypes: true }))
        .filter((entry) => entry.isFile())
        .map(async (entry) => {
          const path = join(entry.parentPath, entry.name);
          return { path, bytes: await readFile(path) };
        }),
    );
    const confirm = async () =>
      await fastify.inject({
        method: "POST",
        url: "/trpc/pending.confirmUncensored",
        headers,
        payload: { ids: [item.id], choice: "leak" },
      });
    const confirmResponse = await confirm();

    if (scenario === "missing" || scenario === "commit_failure") {
      expect(confirmResponse.statusCode).toBe(500);
      if (scenario === "missing") expect(confirmResponse.json().error.message).toContain("Maintenance scan failed");
      expect(await state.repositories.library.getEntryById(originalEntry.id)).toEqual(originalEntry);
      const remainingFiles = (await readdir(root, { recursive: true, withFileTypes: true }))
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name));
      expect(remainingFiles.sort()).toEqual(originalFiles.map((file) => file.path).sort());
      for (const file of originalFiles) expect(await readFile(file.path)).toEqual(file.bytes);
      expect(await pendingItems()).toEqual([expect.objectContaining({ id: item.id })]);
      return;
    }
    expect(confirmResponse.statusCode, confirmResponse.body).toBe(200);
    expect(aggregateCount).toBe(1);
    if (scenario === "single")
      await expect(state.repositories.library.getEntryById("deleted-by-hand")).rejects.toThrow("not found");
    const confirmed = await state.repositories.library.getEntryById(originalEntry.id);
    expect(confirmed.files.map((file) => file.id).sort()).toEqual(originalEntry.files.map((file) => file.id).sort());
    for (const file of confirmed.files) {
      expect(file.rootRelativePath).toContain("流出");
      await expect(readFile(join(root, file.rootRelativePath), "utf8")).resolves.toBe("video");
    }
    // Confirming re-organizes the whole movie: the NFO and its images move with the video, not only the video.
    const confirmedDirectory = dirname(confirmed.files[0].rootRelativePath);
    const previousDirectory = dirname(originalEntry.files[0].rootRelativePath);
    expect(confirmedDirectory).not.toBe(previousDirectory);
    expect((await readdir(join(root, confirmedDirectory))).some((name) => name.endsWith(".nfo"))).toBe(true);
    for (const asset of confirmed.assets) {
      if (asset.relativePath) expect(dirname(asset.relativePath)).toBe(confirmedDirectory);
    }
    const previousEntries = await readdir(join(root, previousDirectory)).catch(() => [] as string[]);
    expect(previousEntries.some((name) => name.endsWith(".nfo"))).toBe(false);
    // The scrape badged the poster 无码; the confirmed type redraws it from the cover instead of stamping over it.
    const expectedPoster = join(root, "expected-poster.png");
    await sharp(join(root, confirmedDirectory, "thumb.png"))
      .rotate()
      .png()
      .toFile(expectedPoster);
    await new PosterWatermarkService({ dataDir: root }).applyTagBadges(
      expectedPoster,
      [{ condition: "leak", corner: "topLeft" }],
      (await services.config.get()).download,
    );
    const [posterPixels, expectedPixels] = await Promise.all(
      [join(root, confirmedDirectory, "poster.png"), expectedPoster].map((path) => sharp(path).raw().toBuffer()),
    );
    expect(posterPixels).toEqual(expectedPixels);
    expect(await pendingItems()).toEqual([]);
    expect((await confirm()).statusCode).not.toBe(200);
    expect(aggregateCount).toBe(1);
  });

  it("lists pending entries despite unreadable stored candidates and rejects repairs for unknown ones", async () => {
    const root = await createTempRoot("pending-candidates-root");
    const { fastify, services } = await createTestServer();
    const token = await loginAsAdmin(fastify);
    const headers = { authorization: `Bearer ${token}` };
    const { rootId, libraryId } = await createTestLibrary(fastify, token, root);
    const candidate = { site: "dmm", detailUrl: "https://example.com/a", title: "Readable" };
    // A site removed in a later release leaves candidates the current schema rejects; they must not hide the list.
    const stored = [candidate, { ...candidate, site: "removed_site", title: "Unreadable" }];
    (await services.persistence.getState()).repositories.pending.upsert({
      kind: "ambiguous",
      rootId,
      relativePath: "SW-130.mp4",
      libraryId,
      number: "SW-130",
      candidatesJson: JSON.stringify(stored),
    });
    const listed = await fastify.inject({ method: "GET", url: "/trpc/pending.list", headers });
    expect(listed.json().result.data.items).toEqual([
      expect.objectContaining({ number: "SW-130", candidates: [candidate] }),
    ]);

    for (const [procedure, payload] of [
      ["pending.confirmUncensored", { ids: ["missing-item"], choice: "uncensored" }],
      ["pending.retry", { id: "missing-item", number: "ABC-123" }],
      ["pending.retryMany", { ids: ["missing-item"] }],
      ["pending.ignore", { ids: ["missing-item"] }],
      ["pending.copyAsIs", { ids: ["missing-item"] }],
    ] as const) {
      const response = await fastify.inject({ method: "POST", url: `/trpc/${procedure}`, headers, payload });
      if (procedure === "pending.ignore") expect(response.statusCode).toBe(200);
      else expect(response.json().error.message).toContain("Pending item not found");
    }
  });

  it("scrapes selected pending entries again in one task per library and ignores a selection at once", async () => {
    const roots = [await createTempRoot("pending-batch-a"), await createTempRoot("pending-batch-b")];
    const imageServer = await startTestImageServer();
    const aggregation = createTestAggregation(`${imageServer.url}/image.png`);
    let startLookup = () => {};
    const lookup = new Promise<void>((resolve) => {
      startLookup = resolve;
    });
    const { fastify, services } = await createTestServer({
      scrapeAggregation: {
        async aggregate(...args) {
          await lookup;
          return await aggregation.aggregate(...args);
        },
      },
    });
    const token = await loginAsAdmin(fastify);
    const headers = { authorization: `Bearer ${token}` };
    const [first, second] = [
      await createTestLibrary(fastify, token, roots[0]),
      await createTestLibrary(fastify, token, roots[1]),
    ];
    const pending = (await services.persistence.getState()).repositories.pending;
    const files = [
      { library: first, root: roots[0], name: "ABC-201.mp4", kind: "not_found" },
      { library: first, root: roots[0], name: "ABC-202.mp4", kind: "failed" },
      { library: second, root: roots[1], name: "ABC-203.mp4", kind: "new_file" },
    ] as const;
    for (const file of files) {
      await writeFile(join(file.root, file.name), "video");
      pending.upsert({
        kind: file.kind,
        rootId: file.library.rootId,
        relativePath: file.name,
        libraryId: file.library.libraryId,
      });
    }
    pending.upsert({
      kind: "uncensored",
      rootId: first.rootId,
      relativePath: "ABC-204.mp4",
      libraryId: first.libraryId,
    });
    const pendingItems = async (): Promise<Array<{ id: string; kind: string; fileName: string; scraping: boolean }>> =>
      (await fastify.inject({ method: "GET", url: "/trpc/pending.list", headers })).json().result.data.items;
    const mutate = async (procedure: string, payload: Record<string, unknown>) =>
      await fastify.inject({ method: "POST", url: `/trpc/pending.${procedure}`, headers, payload });
    const listed = await pendingItems();
    const scrapable = listed.filter((item) => item.kind !== "uncensored").map((item) => item.id);
    const published = listed.filter((item) => item.kind === "uncensored").map((item) => item.id);

    expect((await mutate("retryMany", { ids: [...scrapable, ...published] })).json().error.message).toContain(
      "confirm its type instead",
    );
    const retried = await mutate("retryMany", { ids: scrapable });
    expect(retried.statusCode, retried.body).toBe(200);
    const { taskIds } = retried.json().result.data as { taskIds: string[] };
    expect(taskIds).toHaveLength(2);
    const scraping = (await pendingItems()).filter((item) => item.scraping).map((item) => item.id);
    expect(scraping.sort()).toEqual(scrapable.sort());
    startLookup();
    for (const taskId of taskIds) await waitForScrapeRunStatus(fastify, token, taskId, "completed");
    const scraped = await Promise.all(taskIds.map(async (taskId) => await services.scrape.snapshot({ taskId })));
    expect(scraped.map((snapshot) => snapshot.items.length).sort()).toEqual([1, 2]);
    expect((await pendingItems()).map((item) => item.fileName)).toEqual(["ABC-204.mp4"]);

    expect((await mutate("ignore", { ids: published })).statusCode).toBe(200);
    expect(await pendingItems()).toEqual([]);
  });

  it("copies failed .strm files as-is as library movies, which later scrapes of their sources leave out or replace", async () => {
    const root = await createTempRoot("pending-copy-strm-source");
    const output = await createTempRoot("pending-copy-strm-output");
    const numbered = "nested/MISS-404.strm";
    const unnumbered = "nested/女教师的秘密.strm";
    await mkdir(join(root, "nested"));
    await writeFile(join(root, numbered), "cloud/raw.mp4\n", "utf8");
    await writeFile(join(root, unnumbered), "https://cloud.invalid/raw.mp4\n", "utf8");

    let listed = false;
    const aggregation = createTestAggregation("https://unused.example/image.png");
    const { fastify, services } = await createTestServer({
      scrapeAggregation: {
        async aggregate(...args) {
          if (!listed) throw new ScrapeFailureError("not_found", "Simulated not found");
          return await aggregation.aggregate(...args);
        },
      },
    });
    await services.config.update({
      download: { downloadThumb: false, downloadPoster: false, downloadFanart: false, downloadSceneImages: false },
    });
    const token = await loginAsAdmin(fastify);
    const headers = { authorization: `Bearer ${token}` };
    const { rootId, libraryId } = await createTestLibrary(fastify, token, root, {
      placement: "copy",
      outputPath: output,
      directWrite: true,
    });
    const scrape = async (files: object, status: "completed" | "failed") => {
      const started = await fastify.inject({
        method: "POST",
        url: "/trpc/scrape.start",
        headers,
        payload: { executionMode: "batch", libraryId, ...files },
      });
      expect(started.statusCode, started.body).toBe(200);
      const taskId: string = started.json().result.data.runId;
      await waitForScrapeRunStatus(fastify, token, taskId, status);
      return (await services.scrape.snapshot({ taskId })).items.length;
    };
    const folder = { source: { kind: "directory", scanDir: root, recursive: true } };
    const pendingIds = async () =>
      (
        (await fastify.inject({ method: "GET", url: "/trpc/pending.list", headers })).json().result.data
          .items as Array<{
          id: string;
        }>
      ).map((item) => item.id);
    const movies = async () =>
      (await (await services.persistence.getState()).repositories.library.listEntries())
        .map(({ title, number, mediaIdentity, files }) => ({
          title,
          number,
          mediaIdentity,
          files: files.map((file) => file.rootRelativePath),
        }))
        .sort((left, right) => (left.number ?? "").localeCompare(right.number ?? ""));

    expect(await scrape(folder, "failed")).toBe(2);
    const copied = await fastify.inject({
      method: "POST",
      url: "/trpc/pending.copyAsIs",
      headers,
      payload: { ids: await pendingIds() },
    });
    expect(copied.statusCode, copied.body).toBe(200);
    expect(await pendingIds()).toEqual([]);
    await expect(readFile(join(root, numbered), "utf8")).resolves.toBe("cloud/raw.mp4\n");
    await expect(readFile(join(output, numbered), "utf8")).resolves.toBe(`${join(root, "nested/cloud/raw.mp4")}\n`);
    expect((await readdir(join(output, "nested"))).sort()).toEqual(["MISS-404.strm", "女教师的秘密.strm"]);
    const unnumberedMovie = {
      title: "女教师的秘密",
      number: null,
      mediaIdentity: "女教师的秘密",
      files: [unnumbered],
    };
    expect(await movies()).toEqual([
      unnumberedMovie,
      { title: "MISS-404", number: "MISS-404", mediaIdentity: "MISS-404", files: [numbered] },
    ]);

    expect(await scrape(folder, "completed")).toBe(0);
    expect(await pendingIds()).toEqual([]);

    listed = true;
    await scrape({ refs: [{ rootId, relativePath: numbered }] }, "completed");
    expect(await movies()).toEqual([
      unnumberedMovie,
      {
        title: "Runtime Title MISS-404",
        number: "MISS-404",
        mediaIdentity: "MISS-404",
        files: ["Actor A/MISS-404/MISS-404.strm"],
      },
    ]);
  });

  it("accepts scrape refs that span multiple registered media roots", async () => {
    const root = await createTempRoot("selected-scrape-root");
    const otherRoot = await createTempRoot("selected-scrape-other");
    await writeFile(join(root, "ABC-129.mp4"), "video");
    await writeFile(join(otherRoot, "ABC-130.mp4"), "video");
    const { fastify, services } = await createTestServer();
    const token = await loginAsAdmin(fastify);
    const { rootId, libraryId } = await createTestLibrary(fastify, token, root);
    const otherRootId = (
      await fastify.inject({
        method: "POST",
        url: "/trpc/mediaRoots.ensurePath",
        headers: { authorization: `Bearer ${token}` },
        payload: { hostPath: otherRoot },
      })
    ).json().result.data.id;

    const startResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/scrape.start",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        executionMode: "batch",
        refs: [
          { rootId, relativePath: "ABC-129.mp4" },
          { rootId: otherRootId, relativePath: "ABC-130.mp4" },
        ],
        libraryId,
      },
    });

    expect(startResponse.statusCode).toBe(200);
    const manifest = await (await services.persistence.getState()).repositories.scrapeRuns.get(
      startResponse.json().result.data.runId,
    );
    expect(manifest.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rootId, relativePath: "ABC-129.mp4" }),
        expect.objectContaining({ rootId: otherRootId, relativePath: "ABC-130.mp4" }),
      ]),
    );
  });

  it("rejects scrape refs for an unregistered media root", async () => {
    const root = await createTempRoot("selected-unregistered-root");
    await writeFile(join(root, "ABC-130.mp4"), "video");
    const { fastify } = await createTestServer();
    const token = await loginAsAdmin(fastify);
    const { libraryId } = await createTestLibrary(fastify, token, root);

    const startResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/scrape.start",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        executionMode: "batch",
        refs: [{ rootId: "missing-root", relativePath: "ABC-130.mp4" }],
        libraryId,
      },
    });

    expect(startResponse.statusCode).toBe(404);
    expect(startResponse.json().error.message).toContain("Media root not found");
  });

  it("aborts an in-flight scrape item when the task is stopped", async () => {
    const root = await createTempRoot("scrape-stop-root");
    await writeFile(join(root, "ABC-124.mp4"), "video");
    const imageServer = await startTestImageServer();
    const control = createGatedAggregation(`${imageServer.url}/image.png`);
    const { fastify } = await createTestServer({ scrapeAggregation: control.aggregation });
    const token = await loginAsAdmin(fastify);
    const { rootId, libraryId } = await createTestLibrary(fastify, token, root);

    const startResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/scrape.start",
      headers: { authorization: `Bearer ${token}` },
      payload: { executionMode: "batch", refs: [{ rootId, relativePath: "ABC-124.mp4" }], libraryId },
    });
    const taskId = startResponse.json().result.data.runId;
    await control.firstCallStarted;

    const stopping = fastify.inject({
      method: "POST",
      url: "/trpc/scrape.stop",
      headers: { authorization: `Bearer ${token}` },
      payload: { taskId },
    });
    control.releaseFirstCall();
    const stopResponse = await stopping;

    expect(stopResponse.statusCode).toBe(200);
    await waitForScrapeRunStatus(fastify, token, taskId, "stopped");

    const historyResponse = await fastify.inject({
      method: "GET",
      url: `/trpc/scrape.history?input=${encodeURIComponent(JSON.stringify({ taskId }))}`,
      headers: { authorization: `Bearer ${token}` },
      payload: undefined,
    });
    expect(historyResponse.json().result.data.results[0]?.status).toBe("skipped");
  });

  it("reads manifest-only runs as interrupted history", async () => {
    const root = await createTempRoot("scrape-interrupted-root");
    const { fastify, services } = await createTestServer();
    const token = await loginAsAdmin(fastify);
    const { rootId, libraryId } = await createTestLibrary(fastify, token, root);
    const state = await services.persistence.getState();
    const manifest = await state.repositories.scrapeRuns.create({
      id: "interrupted-run",
      libraryId,
      rootId,
      executionMode: "batch",
      createdAt: new Date(1_700_000_000_000),
      items: [{ id: "failed-item", ordinal: 0, rootId, relativePath: "ABC-127.mp4" }],
    });
    await state.repositories.scrapeRuns.finalize({
      runId: manifest.id,
      disposition: "interrupted",
      error: "boom",
      failedCount: 1,
    });

    const readTotalChanges = (): number => {
      const row = state.database.sqlite.prepare("SELECT total_changes() AS count").get();
      if (!row || typeof row !== "object" || !("count" in row) || typeof row.count !== "number") {
        throw new Error("SQLite total_changes() returned an invalid row");
      }
      return row.count;
    };
    const changesBeforeProjectionReads = readTotalChanges();

    const historyResponse = await fastify.inject({
      method: "GET",
      url: `/trpc/scrape.history?input=${encodeURIComponent(JSON.stringify({ taskId: manifest.id }))}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(historyResponse.statusCode).toBe(200);
    expect(historyResponse.json().result.data.runs[0]).toMatchObject({
      id: manifest.id,
      disposition: "interrupted",
      completedAt: expect.any(String),
      failedCount: 1,
    });
    expect(historyResponse.json().result.data.results).toEqual([]);

    const repeatedHistoryResponse = await fastify.inject({
      method: "GET",
      url: `/trpc/scrape.history?input=${encodeURIComponent(JSON.stringify({ taskId: manifest.id }))}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(repeatedHistoryResponse.json().result.data).toEqual(historyResponse.json().result.data);
    expect(readTotalChanges()).toBe(changesBeforeProjectionReads);
  });

  it("retains completed preparation while a paused task resumes", async () => {
    const root = await createTempRoot("scrape-pause-resume-root");
    await writeFile(join(root, "ABC-123.mp4"), "video");
    await writeFile(join(root, "ABC-456.mp4"), "video");
    const imageServer = await startTestImageServer();
    const gated = createGatedAggregation(`${imageServer.url}/image.png`);
    const { fastify } = await createTestServer({ scrapeAggregation: gated.aggregation });
    const token = await loginAsAdmin(fastify);
    const { rootId, libraryId } = await createTestLibrary(fastify, token, root);
    await fastify.inject({
      method: "POST",
      url: "/trpc/config.update",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        scrape: { threadNumber: 1 },
        download: { downloadSceneImages: false, downloadTrailer: false },
      },
    });

    const startResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/scrape.start",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        executionMode: "batch",
        refs: [
          { rootId, relativePath: "ABC-123.mp4" },
          { rootId, relativePath: "ABC-456.mp4" },
        ],
        libraryId,
      },
    });
    const taskId = startResponse.json().result.data.runId;

    // Pause while the first file is still inside its aggregation call, so the second file has
    // not been dequeued yet and stays pending.
    await gated.firstCallStarted;
    const pausedResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/scrape.pause",
      headers: { authorization: `Bearer ${token}` },
      payload: { taskId },
    });
    expect(pausedResponse.statusCode).toBe(200);
    expect(pausedResponse.json().result.data).toEqual({ runId: taskId });
    await waitForScrapeRunStatus(fastify, token, taskId, "paused");
    gated.releaseFirstCall();
    expect(gated.aggregatedNumbers).toEqual(["ABC-123"]);

    await expect
      .poll(
        async () => {
          // As the page asks: a query sent as POST, with nothing held yet.
          const response = await fastify.inject({
            method: "POST",
            url: "/trpc/scrape.liveRuns",
            headers: { authorization: `Bearer ${token}` },
            payload: {},
          });
          return response.json().result.data.runs[0];
        },
        { timeout: 10_000 },
      )
      .toMatchObject({
        task: { id: taskId, status: "paused", continuity: "live" },
        progress: { percent: 25, completedItems: 0, totalItems: 2 },
        items: expect.arrayContaining([
          expect.objectContaining({ status: "pending" }),
          expect.objectContaining({ status: "pending" }),
        ]),
      });

    await fastify.inject({
      method: "POST",
      url: "/trpc/scrape.resume",
      headers: { authorization: `Bearer ${token}` },
      payload: { taskId },
    });
    await waitForScrapeRunStatus(fastify, token, taskId, "completed");

    // The resumed run fetches only the file whose preparation never completed.
    expect(gated.aggregatedNumbers).toEqual(["ABC-123", "ABC-456"]);

    const historyResponse = await fastify.inject({
      method: "GET",
      url: `/trpc/scrape.history?input=${encodeURIComponent(JSON.stringify({ taskId }))}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(historyResponse.json().result.data.runs[0].successCount).toBe(2);
  });
});
