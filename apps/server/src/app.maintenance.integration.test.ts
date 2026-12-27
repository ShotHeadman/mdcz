import { createHash, randomBytes } from "node:crypto";
import { access, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CrawlerProvider } from "@mdcz/runtime/crawler";
import { MaintenanceRuntime, type MaintenanceRuntimeDependencies, parseNfoSnapshot } from "@mdcz/runtime/maintenance";
import { NetworkClient } from "@mdcz/runtime/network";
import type { AggregationService } from "@mdcz/runtime/scrape";
import {
  DownloadManager,
  FileOrganizer,
  MemoryImageHostCooldownStore,
  NfoGenerator,
  PosterWatermarkService,
} from "@mdcz/runtime/scrape";
import { Website } from "@mdcz/shared/enums";
import type { MaintenanceActiveSessionSnapshot } from "@mdcz/shared/maintenanceTasks";
import {
  normalizedCropToPixels,
  type PixelCropRegion,
  resolvePosterEditorCropRegion,
  resolveThumbToPosterCropRegion,
} from "@mdcz/shared/posterCrop";
import type { LibraryHealthIssue } from "@mdcz/shared/serverDtos";
import type { CrawlerData, MaintenancePresetId, PosterCut, PosterRebuild } from "@mdcz/shared/types";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeTestServers,
  createTempRoot,
  createTestAggregation,
  createTestLibrary,
  createTestPngBytes,
  createTestServer,
  loginAsAdmin,
  startLocalHttpServer,
  startTestImageServer,
} from "./app.testSupport";
import type { ServerConfigService } from "./services/configService";

type TestFastify = Awaited<ReturnType<typeof createTestServer>>["fastify"];

const writeMaintenanceInput = async (root: string, number: string, title: string): Promise<void> => {
  await writeFile(join(root, `${number}.mp4`), "video");
  await writeFile(
    join(root, `${number}.nfo`),
    new NfoGenerator().buildXml({
      title,
      number,
      actors: ["Actor M"],
      genres: ["Drama"],
      scene_images: [],
      website: Website.JAVDB,
    }),
  );
};

const organizedLibrary = { folderTemplate: "{number}", fileTemplate: "{number}" };

const startMaintenancePreview = async (
  fastify: TestFastify,
  token: string,
  { rootId, libraryId }: { rootId: string; libraryId: string },
  presetId: MaintenancePresetId,
  movies: string[] | LibraryHealthIssue,
) => {
  const startResponse = await fastify.inject({
    method: "POST",
    url: "/trpc/maintenance.start",
    headers: { authorization: `Bearer ${token}` },
    payload: Array.isArray(movies)
      ? { presetId, libraryId, refs: movies.map((relativePath) => ({ rootId, relativePath })) }
      : { presetId, libraryFilter: { libraryId, health: movies } },
  });
  expect(startResponse.statusCode, startResponse.body).toBe(200);
  const sessionId = startResponse.json().result.data.sessionId as string;
  const session = await waitForMaintenanceSession(fastify, token, sessionId, "preview", "completed");
  return { session, sessionId };
};

const readMaintenanceSession = async (fastify: TestFastify, token: string) => {
  const response = await fastify.inject({
    method: "GET",
    url: "/trpc/maintenance.getActiveSession",
    headers: { authorization: `Bearer ${token}` },
  });
  expect(response.statusCode).toBe(200);
  return response.json().result.data as MaintenanceActiveSessionSnapshot | null;
};

const waitForMaintenanceSession = async (
  fastify: TestFastify,
  token: string,
  sessionId: string,
  phase: "preview" | "apply",
  status: "paused" | "completed" | "failed",
): Promise<MaintenanceActiveSessionSnapshot> => {
  let session: MaintenanceActiveSessionSnapshot | null = null;
  await expect
    .poll(
      async () => {
        session = await readMaintenanceSession(fastify, token);
        return session?.id === sessionId ? session : null;
      },
      // Rebuilding posters draws badges on every movie of a batch.
      { timeout: 10_000 },
    )
    .toMatchObject({ phase, status });
  if (!session) throw new Error(`Maintenance session disappeared: ${sessionId}`);
  return session;
};

const createMaintenanceRuntime = (
  config: ServerConfigService,
  findNamingPolicy: MaintenanceRuntimeDependencies["findNamingPolicy"],
  aggregationService: AggregationService,
  downloadAll: DownloadManager["downloadAll"] = async () => ({ sceneImages: [], downloaded: [] }),
): MaintenanceRuntime =>
  new MaintenanceRuntime({
    actorImageService: {
      prepareActorProfilesForMovie: async () => undefined,
    } as never,
    aggregationService,
    config,
    findNamingPolicy,
    downloadManager: {
      downloadAll,
    } as never,
    fileOrganizer: new FileOrganizer(),
    nfoGenerator: new NfoGenerator(),
    signalService: {
      setProgress: () => undefined,
      showLogText: () => undefined,
    },
    translateService: {
      translateCrawlerData: async (data: CrawlerData) => ({ data, error: null, failed: [] }),
    } as never,
  });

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

describe("buildServer maintenance integration", () => {
  it.each([
    "files",
    "missing",
  ] as const)("validates maintenance directories before starting a session (%s)", async (kind) => {
    const directory = await createTempRoot("maintenance-directory");
    const source = join(directory, "source");
    if (kind !== "missing") await mkdir(source);
    if (kind === "files") {
      await writeMaintenanceInput(source, "ABC-123", "Local movie");
      await writeFile(join(source, "DEF-456.mp4"), "video without NFO");
      await writeFile(join(source, "holiday-video.mp4"), "video without number or NFO");
    }
    const { fastify, services } = await createTestServer();
    const token = await loginAsAdmin(fastify);
    if (kind === "files") {
      const incoming = join(directory, "incoming");
      await mkdir(incoming);
      await writeFile(join(source, "poster.jpg"), "shared fixed poster");
      await createTestLibrary(fastify, token, incoming, {
        name: "Organized Output",
        sourcePath: incoming,
        outputPath: source,
        placement: "move",
        folderTemplate: "{actor}/{number}",
        fileTemplate: "{number}",
        assetNaming: "fixed",
        nfoNaming: "both",
      });
      await createTestLibrary(fastify, token, source, {
        name: "InPlace Fitch",
        sourcePath: source,
        placement: "inPlace",
      });
    }
    const response = await fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.start",
      headers: { authorization: `Bearer ${token}` },
      payload: { source: { kind: "directory", scanDir: source, recursive: true }, presetId: "import_local" },
    });
    if (kind === "missing") {
      expect(response.statusCode).toBe(400);
      expect(response.body).toContain("Directory does not exist or is inaccessible");
      expect(await services.maintenance.getActiveSession()).toBeNull();
      return;
    }
    expect(response.statusCode).toBe(200);
    const sessionId = response.json().result.data.sessionId;
    await expect.poll(async () => (await services.maintenance.getActiveSession())?.status).toBe("completed");
    const session = await services.maintenance.getActiveSession();
    expect(session).toMatchObject({
      id: sessionId,
      phase: "preview",
      totalEntries: 3,
      directoryScope: { scanDir: source, recursive: true },
    });
    expect(session?.previews.map((preview) => preview.relativePath).sort()).toEqual([
      "ABC-123.mp4",
      "DEF-456.mp4",
      "holiday-video.mp4",
    ]);
    expect(session?.previews.every((preview) => preview.status === "ready")).toBe(true);
    const before = await Promise.all(
      (await readdir(source)).sort().map(async (name) => [name, await readFile(join(source, name), "utf8")]),
    );
    const applied = await fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.execute",
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId },
    });
    expect(applied.statusCode).toBe(200);
    const completed = await waitForMaintenanceSession(fastify, token, sessionId, "apply", "completed");
    expect(completed).toMatchObject({ successCount: 3, failedCount: 0 });
    const { library } = (await services.persistence.getState()).repositories;
    expect(library.summary({})).toMatchObject({ total: 3, issues: { noNfo: 2, missingSynopsis: 3 } });
    expect(
      await Promise.all(
        (await readdir(source)).sort().map(async (name) => [name, await readFile(join(source, name), "utf8")]),
      ),
    ).toEqual(before);
  });
  it("creates exactly one preview per selected ref", async () => {
    const root = await createTempRoot("maintenance-two-selected-root");
    await writeMaintenanceInput(root, "ABC-201", "Local Title ABC-201");
    await writeMaintenanceInput(root, "ABC-202", "Local Title ABC-202");
    await writeMaintenanceInput(root, "ABC-203", "Local Title ABC-203");
    const { fastify } = await createTestServer();
    const token = await loginAsAdmin(fastify);
    const { rootId, libraryId } = await createTestLibrary(fastify, token, root);
    const emptySelection = await fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.start",
      headers: { authorization: `Bearer ${token}` },
      payload: { presetId: "local_organize", libraryId, refs: [] },
    });
    const startResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.start",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        presetId: "local_organize",
        libraryId,
        refs: ["ABC-201.mp4", "ABC-203.mp4"].map((relativePath) => ({ rootId, relativePath })),
      },
    });
    const sessionId = startResponse.json().result.data.sessionId as string;
    const session = await waitForMaintenanceSession(fastify, token, sessionId, "preview", "completed");
    expect(emptySelection.statusCode).toBe(400);
    expect(session.previews.map((item) => item.relativePath)).toEqual(["ABC-201.mp4", "ABC-203.mp4"]);
  });

  it("re-merges stored site results with the current field priorities and title template without crawling", async () => {
    const root = await createTempRoot("maintenance-remerge-root");
    await writeMaintenanceInput(root, "ABC-500", "Local Title ABC-500");
    const { fastify, services } = await createTestServer();
    const token = await loginAsAdmin(fastify);
    const library = await createTestLibrary(fastify, token, root);
    await services.config.update({
      translate: { enableTranslation: false },
      aggregation: { fieldPriorities: { title: [Website.OFFICIAL, Website.DMM] } },
    });
    const siteData = (website: Website, title: string) => ({
      number: "ABC-500",
      title,
      actors: ["Actor M"],
      genres: [],
      scene_images: [],
      website,
      thumb_url: "https://example.com/abc-500.jpg",
    });
    (await services.persistence.getState()).repositories.siteResults.record("ABC-500", [
      { site: Website.DMM, status: "success", elapsedMs: 1, data: siteData(Website.DMM, "DMM Title Actor M") },
      { site: Website.OFFICIAL, status: "success", elapsedMs: 1, data: siteData(Website.OFFICIAL, "Official Title") },
    ]);
    const crawl = vi.spyOn(CrawlerProvider.prototype, "crawl");
    const nfoPath = join(root, "ABC-500.nfo");
    const preview = async (presetId: MaintenancePresetId) => {
      const { session, sessionId } = await startMaintenancePreview(fastify, token, library, presetId, ["ABC-500.mp4"]);
      return { sessionId, preview: session.previews[0] };
    };
    const apply = async (sessionId: string) => {
      const applied = await fastify.inject({
        method: "POST",
        url: "/trpc/maintenance.execute",
        headers: { authorization: `Bearer ${token}` },
        payload: { sessionId },
      });
      expect(applied.statusCode).toBe(200);
      await waitForMaintenanceSession(fastify, token, sessionId, "apply", "completed");
      return (await readFile(nfoPath, "utf8")).match(/<title>(.*)<\/title>/u)?.[1];
    };

    const merged = await preview("remerge");
    expect(merged.preview.fieldDiffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: "title", oldValue: "Local Title ABC-500", newValue: "Official Title" }),
      ]),
    );
    // The title's own difference already shows all that changes in the NFO title.
    expect(merged.preview.nfoTitle).toBeUndefined();
    expect(await apply(merged.sessionId)).toBe("Official Title");

    await services.config.update({ naming: { nfoTitleTemplate: "{number} {title}" } });
    expect((await preview("import_local")).preview.nfoTitle).toBeUndefined();
    const retitled = await preview("remerge");
    expect(retitled.preview.fieldDiffs).toEqual([]);
    expect(retitled.preview.nfoTitle).toEqual({
      status: "update",
      current: "Official Title",
      next: "ABC-500 Official Title",
    });
    expect(await apply(retitled.sessionId)).toBe("ABC-500 Official Title");
    expect((await preview("remerge")).preview.nfoTitle).toBeUndefined();

    await writeFile(nfoPath, (await readFile(nfoPath, "utf8")).replace(">ABC-500 Official Title<", ">My Title<"));
    const edited = await preview("remerge");
    const draftTitle = async (title_zh: "old" | "new") => {
      const { sessionId } = edited;
      await services.maintenance.updateDraft({
        sessionId,
        previewId: edited.preview.id,
        fieldSelections: { title_zh },
      });
      return (await services.maintenance.getActiveSession())?.previews[0].nfoTitle;
    };
    expect(edited.preview.nfoTitle).toEqual({ status: "kept" });
    expect(await draftTitle("new")).toEqual({
      status: "update",
      current: "My Title",
      next: "ABC-500 Official Title",
    });
    expect(await draftTitle("old")).toEqual({ status: "kept" });
    expect(await apply(edited.sessionId)).toBe("My Title");

    await writeFile(nfoPath, (await readFile(nfoPath, "utf8")).replace(">My Title<", ">ABC-500 My Title<"));
    const editedInTemplate = await preview("remerge");
    expect(editedInTemplate.preview.nfoTitle).toBeUndefined();
    expect(await apply(editedInTemplate.sessionId)).toBe("ABC-500 My Title");

    await services.config.update({ naming: { nfoTitleTemplate: "{originaltitle} - {title}" } });
    expect((await preview("remerge")).preview.nfoTitle).toEqual({ status: "kept" });
    expect(crawl).not.toHaveBeenCalled();
  });

  it("rebuilds out-of-date poster badges the way each poster was made, keeping posters MDCz can't tell are its own", async () => {
    const root = await createTempRoot("maintenance-badges-root");
    const solid = async (width: number, height: number, color: { r: number; g: number; b: number }) =>
      await sharp({ create: { width, height, channels: 3, background: color } })
        .jpeg()
        .toBuffer();
    const noise = async (width: number, height: number) =>
      await sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } })
        .jpeg({ quality: 95 })
        .toBuffer();
    const cover = await sharp(await solid(800, 538, { r: 30, g: 90, b: 160 }))
      .composite([{ input: await solid(400, 538, { r: 220, g: 200, b: 40 }), left: 400, top: 0 }])
      .jpeg()
      .toBuffer();
    const listThumb = await solid(147, 200, { r: 100, g: 100, b: 100 });
    // Large enough that the scrape's rule keeps a site poster instead of cropping the cover.
    const sitePoster = await noise(400, 600);
    const amazonImage = await noise(600, 800);
    let imageRequests = 0;
    const images = await startLocalHttpServer((request, response) => {
      imageRequests += 1;
      const body = {
        "/site.jpg": sitePoster,
        "/amazon.jpg": amazonImage,
        "/abc00601pl.jpg": cover,
        "/abc00601ps.jpg": listThumb,
      }[request.url ?? ""];
      if (!body) {
        response.writeHead(404).end();
        return;
      }
      // Size probes read the head of an image through a ranged request.
      const range = /^bytes=0-(\d+)$/u.exec(request.headers.range ?? "");
      response.writeHead(range ? 206 : 200, { "content-type": "image/jpeg" });
      response.end(range ? body.subarray(0, Number(range[1]) + 1) : body);
    });
    const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
    const fromCover = {
      poster_source_url: `${images.url}/abc00601pl.jpg`,
      thumb_source_url: `${images.url}/abc00601pl.jpg`,
    };
    const fromSite = { poster_source_url: `${images.url}/site.jpg`, thumb_source_url: `${images.url}/cover.jpg` };
    const amazonCut = { source: `${images.url}/amazon.jpg`, crop: resolvePosterEditorCropRegion(600, 800) };
    const coverCut = { source: "cover", crop: { x: 0, y: 0, width: (538 * 2) / 3 / 800, height: 1 } };
    const cutOf = (image: Buffer, crop: PixelCropRegion | null) =>
      (crop ? sharp(image).extract(crop) : sharp(image)).jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer();
    const blank = await solid(200, 300, { r: 0, g: 0, b: 0 });
    const rows: Array<{
      name: string;
      sources?: Pick<CrawlerData, "poster_source_url" | "thumb_source_url">;
      poster: Buffer;
      record?: "own" | "changed";
      cut?: PosterCut;
      preview: PosterRebuild;
      plain?: Buffer;
      swapped?: Buffer;
    }> = [
      {
        name: "a cover cut",
        sources: fromCover,
        poster: blank,
        record: "own",
        preview: "redraw",
        plain: await cutOf(cover, resolveThumbToPosterCropRegion(800, 538)),
      },
      { name: "a site poster", sources: fromSite, poster: blank, record: "own", preview: "redraw", plain: sitePoster },
      {
        name: "an Amazon URL with a crop",
        poster: blank,
        record: "own",
        cut: amazonCut,
        preview: "redraw",
        plain: await cutOf(amazonImage, normalizedCropToPixels(amazonCut.crop, 600, 800)),
      },
      {
        name: "the cover with a crop",
        poster: blank,
        record: "own",
        cut: coverCut,
        preview: "redraw",
        plain: await cutOf(cover, normalizedCropToPixels(coverCut.crop, 800, 538)),
      },
      { name: "a file changed after MDCz wrote it", poster: blank, record: "changed", preview: "kept" },
      {
        name: "no record and the same size",
        sources: fromSite,
        poster: await solid(400, 600, { r: 0, g: 0, b: 0 }),
        preview: "redraw",
        plain: sitePoster,
      },
      { name: "no record and another size", poster: blank, preview: "kept" },
      {
        name: "an unreachable source",
        poster: blank,
        record: "own",
        cut: { ...amazonCut, source: `${images.url}/gone.jpg` },
        preview: "redraw",
      },
      {
        name: "a file changed during the review",
        sources: fromSite,
        poster: blank,
        record: "own",
        preview: "redraw",
        swapped: listThumb,
      },
    ];
    const numbered = rows.map((row, index) => ({ ...row, number: `ABC-${601 + index}` }));
    for (const row of numbered) {
      const directory = join(root, row.number);
      await mkdir(directory);
      await writeFile(join(directory, `${row.number}.mp4`), "video");
      await writeFile(join(directory, "thumb.jpg"), cover);
      await writeFile(join(directory, "poster.jpg"), row.poster);
      const record = row.record && {
        stamp: "",
        sha256: sha256(row.record === "own" ? row.poster : Buffer.from("changed")),
        cut: row.cut,
      };
      await writeFile(
        join(directory, `${row.number}.nfo`),
        new NfoGenerator().buildXml(
          {
            title: row.number,
            number: row.number,
            actors: [],
            genres: [],
            scene_images: [],
            website: Website.JAVDB,
            ...row.sources,
          },
          { localState: { posterRecord: record } },
        ),
      );
    }
    const { fastify, services } = await createTestServer();
    const token = await loginAsAdmin(fastify);
    const library = await createTestLibrary(fastify, token, root);
    for (const { number } of numbered)
      (await services.persistence.getState()).repositories.siteResults.record(number, [
        {
          site: Website.JAVDB,
          status: "success",
          elapsedMs: 1,
          data: { number, title: number, actors: [], genres: [], scene_images: [], website: Website.JAVDB },
        },
      ]);
    await services.config.update({
      translate: { enableTranslation: false },
      download: { tagBadges: true, tagBadgeItems: [{ condition: "censored", corner: "topLeft" }] },
    });
    const preview = async () => {
      const previewed = await startMaintenancePreview(
        fastify,
        token,
        library,
        "remerge",
        numbered.map(({ number }) => `${number}/${number}.mp4`),
      );
      const posters = numbered.map(
        ({ number }) => previewed.session.previews.find((item) => item.relativePath.startsWith(`${number}/`))?.poster,
      );
      return { ...previewed, posters };
    };

    const first = await preview();
    expect(first.posters).toEqual(numbered.map((row) => row.preview));

    // Picking fields repeats no image request, and applying still looks at the files themselves.
    for (const { number, swapped } of numbered) if (swapped) await writeFile(join(root, number, "poster.jpg"), swapped);
    const requestsForPreview = imageRequests;
    expect(requestsForPreview).toBeGreaterThan(0);
    for (const { id } of first.session.previews) {
      const picked = await fastify.inject({
        method: "POST",
        url: "/trpc/maintenance.updateDraft",
        headers: { authorization: `Bearer ${token}` },
        payload: { sessionId: first.sessionId, previewId: id, fieldSelections: { website: "old" } },
      });
      expect(picked.statusCode, picked.body).toBe(200);
    }
    expect(imageRequests).toBe(requestsForPreview);
    const reviewed = await readMaintenanceSession(fastify, token);
    expect(reviewed?.previews.map((item) => item.poster)).toEqual(first.session.previews.map((item) => item.poster));

    const applied = await fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.execute",
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId: first.sessionId },
    });
    expect(applied.statusCode, applied.body).toBe(200);
    await waitForMaintenanceSession(fastify, token, first.sessionId, "apply", "completed");

    for (const row of numbered) {
      const posterPath = join(root, row.number, "poster.jpg");
      const poster = await readFile(posterPath);
      const record = parseNfoSnapshot(await readFile(join(root, row.number, `${row.number}.nfo`), "utf8")).localState
        ?.posterRecord;
      if (!row.plain) {
        expect(poster, row.name).toEqual(row.swapped ?? row.poster);
        expect(record?.stamp, row.name).toBe(row.record ? "" : undefined);
        continue;
      }
      const expectedPath = join(root, row.number, "expected.jpg");
      await writeFile(expectedPath, row.plain);
      await new PosterWatermarkService({ dataDir: root }).applyTagBadges(
        expectedPath,
        [{ condition: "censored", corner: "topLeft" }],
        (await services.config.get()).download,
      );
      expect(await sharp(posterPath).raw().toBuffer(), row.name).toEqual(await sharp(expectedPath).raw().toBuffer());
      expect(record?.sha256, row.name).toBe(sha256(poster));
      expect(record?.cut, row.name).toEqual(row.cut);
    }

    // A rebuild writes a record, so it happens once; a poster MDCz can't vouch for stays kept.
    const second = await preview();
    expect(second.posters).toEqual(numbered.map((row) => (row.plain ? undefined : row.swapped ? "kept" : row.preview)));

    // Online refresh of a DMM cover-cut movie (like #180 / MIDV-668) must keep poster unchanged and write 379x538.
    const dmmDetailUrl = "https://www.dmm.co.jp/digital/videoa/-/detail/=/cid=abc00601/";
    const dmmSearchUrl = "https://www.dmm.co.jp/search/=/searchstr=abc00601/sort=ranking/";
    const dmmSearchHtml = `<html><body><script>const item = {"detailUrl":"${dmmDetailUrl.replaceAll("/", "\\/")}"};</script></body></html>`;
    const dmmDetailHtml = `<html><body>
      <h1><span>ABC-601</span></h1>
      <table><tr><th>品番</th><td>ABC-601</td></tr></table>
      <meta property="og:image" content="${images.url}/abc00601ps.jpg">
    </body></html>`;
    const dmmNetwork = new NetworkClient({
      rawDispatch: async (request, dispatch) => {
        const html = { [dmmSearchUrl]: dmmSearchHtml, [dmmDetailUrl]: dmmDetailHtml }[request.url];
        if (!html) return await dispatch();
        const body = new TextEncoder().encode(html);
        return {
          status: 200,
          statusText: "OK",
          headers: new Headers({ "content-type": "text/html; charset=utf-8" }),
          ok: true,
          url: request.url,
          body: null,
          arrayBuffer: async () => body.buffer,
          bytes: async () => body,
          text: async () => html,
          json: async () => JSON.parse(html),
          clone: () => new Response(html),
          abort: () => undefined,
        };
      },
    });
    const onlineServer = await createTestServer({ networkClient: dmmNetwork });
    const onlineToken = await loginAsAdmin(onlineServer.fastify);
    const onlineLibrary = await createTestLibrary(onlineServer.fastify, onlineToken, root);
    await onlineServer.services.config.update({
      scrape: { sites: [Website.DMM] },
      translate: { enableTranslation: false },
      download: { tagBadges: true, tagBadgeItems: [{ condition: "censored", corner: "topLeft" }] },
    });
    const onlineRefresh = await startMaintenancePreview(
      onlineServer.fastify,
      onlineToken,
      onlineLibrary,
      "refresh_metadata",
      ["ABC-601/ABC-601.mp4"],
    );
    expect(onlineRefresh.session.previews[0].fieldDiffs.find((diff) => diff.field === "poster_url")).toBeUndefined();
    expect(onlineRefresh.session.previews[0].unchangedFieldDiffs).toContainEqual(
      expect.objectContaining({
        field: "poster_url",
        changed: false,
        newPreview: { src: "", fallbackSrcs: [] },
      }),
    );
    const onlineApply = await onlineServer.fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.execute",
      headers: { authorization: `Bearer ${onlineToken}` },
      payload: { sessionId: onlineRefresh.sessionId },
    });
    expect(onlineApply.statusCode, onlineApply.body).toBe(200);
    await waitForMaintenanceSession(onlineServer.fastify, onlineToken, onlineRefresh.sessionId, "apply", "completed");
    expect(await sharp(join(root, "ABC-601", "poster.jpg")).metadata()).toMatchObject({ width: 379, height: 538 });
  });

  it("draws landscape images with badges, keeps them current and movable, and removes only its own", async () => {
    const root = await createTempRoot("maintenance-landscape-images");
    const picture = async (width: number, height: number, red: number) =>
      await sharp({ create: { width, height, channels: 3, background: { r: red, g: 90, b: 90 } } })
        .jpeg()
        .toBuffer();
    const cover = await picture(800, 538, 200);
    const foreign = await picture(640, 360, 30);
    const movies = [
      { number: "ABC-701", genres: ["Drama"], images: { "thumb.jpg": cover } },
      { number: "ABC-702", genres: ["Drama"], images: { "thumb.jpg": cover, "landscape.jpg": foreign } },
      { number: "ABC-703", genres: ["Comedy"], images: { "thumb.jpg": cover } },
      { number: "ABC-704", genres: ["Drama"], images: { "fanart.jpg": cover } },
      { number: "ABC-705", genres: ["Drama"], images: { "landscape.jpg": foreign }, thumb: "landscape.jpg" },
    ];
    const { fastify, services } = await createTestServer();
    const token = await loginAsAdmin(fastify);
    const library = await createTestLibrary(fastify, token, root, organizedLibrary);
    const { repositories } = await services.persistence.getState();
    for (const { number, genres, images, thumb } of movies) {
      await mkdir(join(root, number));
      await writeFile(join(root, number, `${number}.mp4`), "video");
      const data = { title: number, number, actors: [], genres, scene_images: [], website: Website.JAVDB };
      await writeFile(join(root, number, `${number}.nfo`), new NfoGenerator().buildXml({ ...data, thumb_url: thumb }));
      for (const [name, bytes] of Object.entries(images)) await writeFile(join(root, number, name), bytes);
      repositories.siteResults.record(number, [{ site: Website.JAVDB, status: "success", elapsedMs: 1, data }]);
    }
    const setLandscapeBadges = async (landscapeBadges: boolean) =>
      await services.config.update({
        translate: { enableTranslation: false },
        download: {
          landscapeBadges,
          tagBadgeItems: [{ condition: "tag", words: ["Drama"], text: "剧情", corner: "topLeft" }],
        },
      });
    const run = async (presetId: MaintenancePresetId, folder: string) => {
      const previewed = await startMaintenancePreview(
        fastify,
        token,
        library,
        presetId,
        movies.map(({ number }) => join(folder, number, `${number}.mp4`)),
      );
      await fastify.inject({
        method: "POST",
        url: "/trpc/maintenance.execute",
        headers: { authorization: `Bearer ${token}` },
        payload: { sessionId: previewed.sessionId },
      });
      const applied = await waitForMaintenanceSession(fastify, token, previewed.sessionId, "apply", "completed");
      expect(applied.currentBatch?.items.map((item) => item.status)).toEqual(movies.map(() => "success"));
      return movies.map(
        ({ number }) =>
          previewed.session.previews.find((item) => item.relativePath.endsWith(`${number}.mp4`))?.landscape,
      );
    };
    const landscapes = async (folder: string) =>
      await Promise.all(
        movies.map(
          async ({ number }) => await readFile(join(root, folder, number, "landscape.jpg")).catch(() => undefined),
        ),
      );

    await setLandscapeBadges(true);
    expect(await run("remerge", "")).toEqual(["draw", undefined, undefined, "draw", undefined]);
    const drawn = await landscapes("");
    expect(drawn[1]).toEqual(foreign);
    expect(drawn[4]).toEqual(foreign);
    expect(drawn[2]).toBeUndefined();
    expect(drawn[3]).toEqual(drawn[0]);
    expect(await sharp(drawn[0]).metadata()).toMatchObject({ format: "jpeg", width: 800, height: 450 });
    expect(await readFile(join(root, "ABC-701", "thumb.jpg"))).toEqual(cover);

    // A new cover is drawn again under the movie's new folder; an image still current, or not MDCz's, moves along.
    await writeFile(join(root, "ABC-701", "thumb.jpg"), await picture(800, 538, 20));
    await writeFile(join(root, "ABC-701", "notes.txt"), "mine");
    expect(await run("local_organize", "")).toEqual(["draw", undefined, undefined, undefined, undefined]);
    const organized = await landscapes("JAV_output");
    expect(organized[0]).not.toEqual(drawn[0]);
    expect(organized.slice(1)).toEqual(drawn.slice(1));
    expect(await readFile(join(root, "JAV_output", "ABC-701", "notes.txt"), "utf8")).toBe("mine");
    expect(await readdir(root)).toEqual(["JAV_output"]);

    await setLandscapeBadges(false);
    expect(await run("remerge", "JAV_output")).toEqual(["remove", undefined, undefined, "remove", undefined]);
    expect(await landscapes("JAV_output")).toEqual([undefined, foreign, undefined, undefined, foreign]);
    expect(await run("remerge", "JAV_output")).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it("pauses and resumes previews through HTTP, refusing scrapes while one is live", async () => {
    const root = await createTempRoot("maintenance-pause-resume-root");
    await writeMaintenanceInput(root, "ABC-211", "Local Title ABC-211");
    await writeMaintenanceInput(root, "ABC-212", "Local Title ABC-212");
    let firstCallStarted!: () => void;
    let releaseFirstCall!: () => void;
    const started = new Promise<void>((resolve) => {
      firstCallStarted = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      releaseFirstCall = resolve;
    });
    let firstPreview = true;
    const { fastify } = await createTestServer({
      createMaintenanceRuntime: (config, findNamingPolicy) => {
        const runtime = createMaintenanceRuntime(
          config,
          findNamingPolicy,
          createTestAggregation("https://example.com/maintenance.png") as AggregationService,
        );
        const createSession = runtime.createSession.bind(runtime);
        runtime.createSession = async (sessionInput) => {
          const sessionRuntime = await createSession(sessionInput);
          const previewMovie = sessionRuntime.previewMovie.bind(sessionRuntime);
          sessionRuntime.previewMovie = async (input) => {
            if (firstPreview) {
              firstPreview = false;
              firstCallStarted();
              await blocked;
            }
            return await previewMovie(input);
          };
          return sessionRuntime;
        };
        return runtime;
      },
    });
    const token = await loginAsAdmin(fastify);
    const { rootId, libraryId } = await createTestLibrary(fastify, token, root);
    const startResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.start",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        presetId: "local_organize",
        libraryId,
        refs: ["ABC-211.mp4", "ABC-212.mp4"].map((relativePath) => ({ rootId, relativePath })),
      },
    });
    const sessionId = startResponse.json().result.data.sessionId as string;
    await started;
    const pauseResponsePromise = fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.pause",
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId },
    });
    await waitForMaintenanceSession(fastify, token, sessionId, "preview", "paused");
    releaseFirstCall();
    const pauseResponse = await pauseResponsePromise;
    expect(pauseResponse.statusCode).toBe(200);
    const scrapeResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/scrape.start",
      headers: { authorization: `Bearer ${token}` },
      payload: { executionMode: "batch", libraryId, refs: [{ rootId, relativePath: "ABC-211.mp4" }] },
    });
    expect(scrapeResponse.statusCode).toBe(409);
    expect(scrapeResponse.json().error.data.domainError).toMatchObject({
      code: "LIBRARY_TASK_CONFLICT",
      details: { running: "maintenance" },
    });

    const resumeResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.resume",
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId },
    });
    expect(resumeResponse.statusCode).toBe(200);
    const completed = await waitForMaintenanceSession(fastify, token, sessionId, "preview", "completed");
    expect(completed.previews.map((item) => item.relativePath)).toEqual(["ABC-211.mp4", "ABC-212.mp4"]);
  });

  it("imports every part's MDCx NFOs and poster untouched, then organizes them without leftovers", async () => {
    const root = await createTempRoot("maintenance-selected-root");
    const parts = ["ABC-225-cd1", "ABC-225-cd2"];
    const nfo =
      "<movie><title>Local Title ABC-225</title><num>ABC-225</num><javdbsearchid>ABC-225</javdbsearchid></movie>";
    await writeFile(join(root, "movie.nfo"), nfo);
    for (const part of parts) {
      await writeFile(join(root, `${part}.mp4`), "video");
      await writeFile(join(root, `${part}.nfo`), nfo);
      await writeFile(join(root, `${part}-poster.jpg`), `poster ${part}`);
    }
    const snapshotFiles = async () =>
      Promise.all(
        (await readdir(root, { withFileTypes: true }))
          .filter((entry) => entry.isFile())
          .map((entry) => entry.name)
          .sort()
          .map(async (name) => [name, await readFile(join(root, name), "utf8")] as const),
      );
    const before = await snapshotFiles();
    const { fastify, services } = await createTestServer();
    const token = await loginAsAdmin(fastify);
    const library = await createTestLibrary(fastify, token, root, organizedLibrary);
    const { rootId } = library;

    const startResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.start",
      headers: { authorization: `Bearer ${token}` },
      payload: {
        presetId: "import_local",
        refs: parts.map((part) => ({ rootId, relativePath: `${part}.mp4` })),
      },
    });
    expect(startResponse.statusCode).toBe(200);
    const sessionId = startResponse.json().result.data.sessionId as string;
    const session = await waitForMaintenanceSession(fastify, token, sessionId, "preview", "completed");

    expect(session.previews).toHaveLength(1);
    expect(session.previews[0]).toMatchObject({
      relativePath: "ABC-225-cd1.mp4",
      status: "ready",
      proposedCrawlerData: { number: "ABC-225", title: "Local Title ABC-225" },
    });

    await fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.execute",
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId },
    });
    const applied = await waitForMaintenanceSession(fastify, token, sessionId, "apply", "completed");
    expect(applied.currentBatch?.items[0]).toMatchObject({ status: "success" });
    const fileId = session.previews[0]?.entry.fileId;
    if (!fileId) throw new Error("Import preview has no movie file");
    const { repositories } = await services.persistence.getState();
    const entry = await repositories.library.getEntryByFileId(fileId);
    expect(entry).toMatchObject({ number: "ABC-225", title: "Local Title ABC-225" });
    expect(
      entry.assets
        .filter((asset) => asset.kind === "nfo" || asset.kind === "poster")
        .map(({ kind, relativePath, published }) => ({ kind, relativePath, published }))
        .sort((left, right) => `${left.kind}${left.relativePath}`.localeCompare(`${right.kind}${right.relativePath}`)),
    ).toEqual([
      ...parts.map((part) => ({ kind: "nfo", relativePath: `${part}.nfo`, published: true })),
      { kind: "nfo", relativePath: "movie.nfo", published: true },
      ...parts.map((part) => ({ kind: "poster", relativePath: `${part}-poster.jpg`, published: true })),
    ]);
    expect(await snapshotFiles()).toEqual(before);

    const organize = await startMaintenancePreview(
      fastify,
      token,
      library,
      "local_organize",
      parts.map((part) => `${part}.mp4`),
    );
    await fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.execute",
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId: organize.sessionId },
    });
    await waitForMaintenanceSession(fastify, token, organize.sessionId, "apply", "completed");
    expect(await readdir(root)).toEqual(["JAV_output"]);
    expect((await readdir(join(root, "JAV_output", "ABC-225"))).filter((name) => name.endsWith(".jpg"))).toHaveLength(
      1,
    );
  });

  it.each([
    "incoming",
    "organized",
    "nested-root",
  ] as const)("reorganizes the selected layout and preserves named assets (%s)", async (location) => {
    const parent = await createTempRoot("maintenance-organize-root");
    const root = location === "nested-root" ? join(parent, "JAV_output") : parent;
    const sourceRelative =
      location === "incoming" ? "" : location === "organized" ? "JAV_output/Old/ABC-125" : "Old/ABC-125";
    const sourceDir = join(root, sourceRelative);
    const outputPath = location === "nested-root" ? root : join(root, "JAV_output");
    await mkdir(sourceDir, { recursive: true });
    await writeFile(join(sourceDir, "ABC-125.mp4"), "video");
    await writeFile(join(sourceDir, "ABC-125.en.srt"), "subtitle");
    await writeFile(join(sourceDir, "ABC-125-poster.jpg"), "original poster");
    await writeFile(
      join(sourceDir, "ABC-125.nfo"),
      new NfoGenerator().buildXml(
        {
          number: "ABC-125",
          title: "Local Title ABC-125",
          studio: "マドンナ",
          actors: [],
          genres: [],
          scene_images: [],
          website: Website.JAVDB,
        },
        { assets: { poster: "ABC-125-poster.jpg", sceneImages: [], downloaded: [] } },
      ),
    );
    const { fastify, services } = await createTestServer();
    const token = await loginAsAdmin(fastify);
    const librarySettings = {
      name: "Library",
      sourcePath: root,
      outputPath,
      placement: "move",
      folderTemplate: "{studio}/{number}",
      fileTemplate: "{number}_new",
      assetNaming: "followVideo",
      nfoNaming: "filename",
    } as const;
    const library = await createTestLibrary(fastify, token, root, librarySettings);
    // Incoming files share a folder, and with it the actor photos, with another library movie.
    if (location === "incoming") {
      await writeFile(join(sourceDir, "XYZ-126.mp4"), "another movie");
      await mkdir(join(sourceDir, ".actors"));
      await writeFile(join(sourceDir, ".actors", "Actor A.jpg"), "actor photo");
      const { repositories } = await services.persistence.getState();
      await repositories.library.upsertEntry({
        movie: {
          assets: [
            {
              kind: "actor",
              uri: ".actors/Actor A.jpg",
              rootId: library.rootId,
              relativePath: ".actors/Actor A.jpg",
              published: true,
            },
          ],
        },
        files: [{ rootId: library.rootId, rootRelativePath: "XYZ-126.mp4", assets: [], fileId: "shared-actor-file" }],
      });
    }
    const relativePath = join(sourceRelative, "ABC-125.mp4").replaceAll("\\", "/");
    const { session, sessionId } = await startMaintenancePreview(fastify, token, library, "local_organize", [
      relativePath,
    ]);
    // The approved preview fixed the target, so later template edits must not change where it publishes.
    await services.libraries.update(library.libraryId, { ...librarySettings, fileTemplate: "{number}_unexpected" });
    const applyResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.execute",
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId },
    });
    const appliedSession = await waitForMaintenanceSession(fastify, token, sessionId, "apply", "completed");
    const libraryResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/library.list",
      headers: { authorization: `Bearer ${token}` },
      payload: { query: "ABC-125", limit: 20 },
    });
    expect(session.previews[0]).toMatchObject({
      presetId: "local_organize",
      relativePath,
      status: "ready",
      proposedCrawlerData: { number: "ABC-125", title: "Local Title ABC-125" },
      affectedFiles: [{ targetPath: join(outputPath, "Madonna", "ABC-125", "ABC-125_new.mp4") }],
    });
    expect(applyResponse.statusCode).toBe(200);
    expect(applyResponse.json().result.data).toEqual({ sessionId });
    expect(appliedSession.currentBatch?.items[0]).toMatchObject({ status: "success" });
    expect(libraryResponse.json().result.data.entries[0]).toMatchObject({
      number: "ABC-125",
      title: "Local Title ABC-125",
    });
    const targetDir = join(outputPath, "Madonna", "ABC-125");
    const organizedVideo = join(targetDir, "ABC-125_new.mp4");
    const organizedNfo = join(targetDir, "ABC-125_new.nfo");
    await expect(access(organizedVideo)).resolves.toBeUndefined();
    await expect(access(organizedNfo)).resolves.toBeUndefined();
    await expect(readFile(join(targetDir, "ABC-125_new.en.srt"), "utf8")).resolves.toBe("subtitle");
    await expect(readFile(join(targetDir, "ABC-125_new-poster.jpg"), "utf8")).resolves.toBe("original poster");
    expect(await readFile(organizedNfo, "utf8")).toContain("ABC-125_new-poster.jpg");
    await expect(access(join(sourceDir, "ABC-125.en.srt"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(access(join(sourceDir, "ABC-125.mp4"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(access(join(sourceDir, "ABC-125-poster.jpg"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(access(join(sourceDir, "ABC-125.nfo"))).rejects.toMatchObject({ code: "ENOENT" });
    if (location === "incoming")
      for (const directory of [targetDir, sourceDir])
        await expect(readFile(join(directory, ".actors", "Actor A.jpg"), "utf8")).resolves.toBe("actor photo");
  });

  it.each([
    "single",
    "multipart",
    "missing",
    "added",
    "metadata-changed",
    "conflict",
    "offline",
    "commit_failure",
  ] as const)("publishes the complete movie or preserves all files (%s)", async (scenario) => {
    const multipart = scenario !== "single";
    const root = await createTempRoot("maintenance-rebuild-root");
    await writeMaintenanceInput(root, "ABC-300", "Stale Local Title");
    const sourceNames = multipart ? ["ABC-300-CD1.mp4", "ABC-300-CD2.mp4"] : ["ABC-300.mp4"];
    if (multipart) {
      await rename(join(root, "ABC-300.mp4"), join(root, sourceNames[0]));
      await writeFile(join(root, sourceNames[1]), "second video");
    }
    await writeFile(join(root, "ABC-300-poster.jpg"), createTestPngBytes());

    const imageServer = await startTestImageServer();
    const aggregation = createTestAggregation(`${imageServer.url}/image.png`, {
      titlePrefix: "Remote Title",
      titleZhPrefix: "远程标题",
    }) as AggregationService;
    const aggregate = vi.spyOn(aggregation, "aggregate");
    const downloadAll = vi.fn(async () => ({ sceneImages: [] as string[], downloaded: [] as string[] }));
    const { fastify, services } = await createTestServer({
      createMaintenanceRuntime: (config, findNamingPolicy) =>
        createMaintenanceRuntime(config, findNamingPolicy, aggregation, downloadAll),
    });
    const token = await loginAsAdmin(fastify);
    const library = await createTestLibrary(fastify, token, root, organizedLibrary);
    const { rootId } = library;
    await services.config.update({
      download: { generateNfo: true, downloadSceneImages: false, downloadTrailer: false },
      translate: { enableTranslation: false },
    });
    const state = await services.persistence.getState();
    for (const name of sourceNames)
      await state.repositories.library.upsertEntry({
        movie: {
          id: "maintenance-movie",
          assets: [
            { kind: "nfo", uri: "ABC-300.nfo", rootId, relativePath: "ABC-300.nfo", published: true },
            { kind: "poster", uri: "ABC-300-poster.jpg", rootId, relativePath: "ABC-300-poster.jpg", published: true },
          ],
        },
        files: [{ fileId: `maintenance-file:${name}`, rootId, rootRelativePath: name, assets: [] }],
      });
    const { session, sessionId } = await startMaintenancePreview(
      fastify,
      token,
      library,
      "rebuild_all",
      sourceNames.slice(-1),
    );
    expect(session.previews).toHaveLength(1);
    expect(session.previews[0]).toMatchObject({
      presetId: "rebuild_all",
      relativePath: sourceNames[0],
      status: "ready",
      proposedCrawlerData: { number: "ABC-300", title: "Remote Title ABC-300" },
    });
    expect(session.previews[0].pathDiff).toBeTruthy();
    expect(session.previews[0].affectedFiles).toHaveLength(sourceNames.length);
    const before = await state.repositories.library.getEntryById("maintenance-movie");
    if (scenario === "missing") await rm(join(root, sourceNames[1]));
    if (scenario === "added") {
      await writeFile(join(root, "ABC-300-CD3.mp4"), "third video");
      await state.repositories.library.upsertEntry({
        movie: { id: before.id },
        files: [{ fileId: "new-file", rootId, rootRelativePath: "ABC-300-CD3.mp4" }],
      });
    }
    if (scenario === "metadata-changed")
      await writeFile(join(root, "ABC-300.nfo"), "<movie><title>Changed after approval</title></movie>");
    if (scenario === "conflict") {
      await mkdir(join(root, "JAV_output", "ABC-300"), { recursive: true });
      await writeFile(join(root, "JAV_output", "ABC-300", sourceNames[0]), "occupied");
    }
    if (scenario === "offline")
      await state.repositories.mediaRoots.upsert({
        ...(await state.repositories.mediaRoots.get(rootId)),
        hostPath: join(root, "offline"),
      });
    if (scenario === "commit_failure")
      vi.spyOn(state.repositories.library, "writeEntry").mockImplementation(() => {
        throw new Error("injected maintenance commit failure");
      });
    const originalFiles = await Promise.all(
      (await readdir(root, { recursive: true, withFileTypes: true }))
        .filter((entry) => entry.isFile())
        .map(async (entry) => {
          const path = join(entry.parentPath, entry.name);
          return { path, bytes: await readFile(path) };
        }),
    );

    const applyResponse = await fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.execute",
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId },
    });
    if (scenario === "offline") {
      expect(applyResponse.statusCode).toBe(500);
      await expect(readFile(join(root, sourceNames[0]), "utf8")).resolves.toBeTruthy();
      return;
    }
    expect(applyResponse.statusCode).toBe(200);
    expect(applyResponse.json().result.data).toEqual({ sessionId });
    const failed = scenario !== "single" && scenario !== "multipart" && scenario !== "added";
    const appliedSession = await waitForMaintenanceSession(
      fastify,
      token,
      sessionId,
      "apply",
      failed ? "failed" : "completed",
    );
    if (failed) {
      expect(appliedSession.currentBatch?.items[0]).toMatchObject({
        status: scenario === "conflict" ? "skipped" : "failed",
      });
      const remainingFiles = (await readdir(root, { recursive: true, withFileTypes: true }))
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name));
      expect(remainingFiles.sort()).toEqual(originalFiles.map((file) => file.path).sort());
      for (const file of originalFiles) expect(await readFile(file.path)).toEqual(file.bytes);
      if (scenario === "commit_failure")
        expect(await state.repositories.library.getEntryById(before.id)).toEqual(before);
      return;
    }
    expect(appliedSession.currentBatch?.items[0]).toMatchObject({ status: "success" });

    const organizedNfo = join(root, "JAV_output", "ABC-300", "ABC-300.nfo");
    for (const name of sourceNames) {
      await expect(access(join(root, "JAV_output", "ABC-300", name))).resolves.toBeUndefined();
      await expect(access(join(root, name))).rejects.toMatchObject({ code: "ENOENT" });
    }
    expect(aggregate).toHaveBeenCalledOnce();
    expect(downloadAll).toHaveBeenCalledOnce();
    expect(downloadAll).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Object),
      expect.any(Object),
      expect.objectContaining({ sharedFolder: false, assetNaming: "fixed" }),
      expect.any(Object),
      expect.objectContaining({
        assetDecisions: { thumb: "replace", poster: "replace", fanart: "replace" },
        forceReplace: { thumb: true, poster: true, fanart: true },
      }),
      expect.objectContaining({
        existingAssets: expect.objectContaining({ poster: join(root, "ABC-300-poster.jpg") }),
      }),
    );
    const refreshed = await state.repositories.library.getEntryById("maintenance-movie");
    expect(refreshed.files.map((file) => file.id).sort()).toEqual(
      [...sourceNames.map((name) => `maintenance-file:${name}`), ...(scenario === "added" ? ["new-file"] : [])].sort(),
    );
    const organizedNfoContent = await readFile(organizedNfo, "utf8");
    expect(organizedNfoContent).toContain("Remote Title ABC-300");
    await expect(access(join(root, "ABC-300.nfo"))).resolves.toBeUndefined();
  });

  it("refreshes a movie whose folder holds another movie under names that follow its video", async () => {
    const root = await createTempRoot("maintenance-shared-folder");
    await writeFile(join(root, "ABC-401.mp4"), "video");
    await writeFile(join(root, "ABC-402.mp4"), "another movie");
    const posterBytes = createTestPngBytes();
    await writeFile(join(root, "poster.jpg"), posterBytes);
    await mkdir(join(root, "extrafanart"));
    await writeFile(join(root, "extrafanart", "fanart1.jpg"), "scene");
    const imageServer = await startTestImageServer();
    const imageUrl = `${imageServer.url}/image.png`;
    const localMovie: CrawlerData = {
      number: "ABC-401",
      title: "Local Title ABC-401",
      actors: [],
      genres: [],
      scene_images: [],
      website: Website.JAVDB,
      poster_source_url: imageUrl,
    };
    const nfoBefore = new NfoGenerator().buildXml(
      { ...localMovie, plot: "Previous plot" },
      {
        assets: {
          poster: join(root, "poster.jpg"),
          sceneImages: [join(root, "extrafanart", "fanart1.jpg")],
          downloaded: [],
        },
      },
    );
    await writeFile(join(root, "ABC-401.nfo"), nfoBefore.replace(/<(plot|outline)>Previous plot<\/\1>/gu, ""));
    const network = new NetworkClient();
    const download = vi.spyOn(network, "download");
    const manager = new DownloadManager(network, { imageHostCooldownStore: new MemoryImageHostCooldownStore() });
    const aggregation = createTestAggregation(imageUrl, { titlePrefix: "Remote Title" }) as AggregationService;
    const serverNetwork = new NetworkClient();
    const notify = vi.spyOn(serverNetwork, "postText").mockResolvedValue("");
    const { fastify, services } = await createTestServer({
      networkClient: serverNetwork,
      createMaintenanceRuntime: (config, findNamingPolicy) =>
        createMaintenanceRuntime(config, findNamingPolicy, aggregation, manager.downloadAll.bind(manager)),
    });
    const token = await loginAsAdmin(fastify);
    // The library's own naming would write poster.jpg, movie.nfo and scene images; the shared folder overrides it.
    const library = await createTestLibrary(fastify, token, root, { placement: "inPlace", nfoNaming: "both" });
    await services.config.update({
      translate: { enableTranslation: false },
      jellyfin: { url: "http://jellyfin.test", apiKey: "test-key" },
      download: {
        downloadThumb: false,
        downloadFanart: false,
        downloadPoster: true,
        downloadSceneImages: true,
        downloadTrailer: false,
      },
    });
    const onLibraryChange = vi.fn();
    const unsubscribe = services.taskEvents.subscribe((event) => {
      if (event.kind === "invalidate" && event.resources.includes("library")) onLibraryChange();
    });
    const state = await services.persistence.getState();
    await state.repositories.library.upsertEntry({
      movie: {
        id: "shared-folder-movie",
        crawlerDataJson: JSON.stringify(localMovie),
        assets: [
          ["nfo", "ABC-401.nfo"],
          ["poster", "poster.jpg"],
          ["scene", "extrafanart/fanart1.jpg"],
        ].map(([kind, relativePath]) => ({
          kind,
          uri: relativePath,
          rootId: library.rootId,
          relativePath,
          published: true,
        })),
      },
      files: [{ rootId: library.rootId, rootRelativePath: "ABC-401.mp4", assets: [], fileId: "shared-folder-file" }],
    });

    const summary = () => services.library.summary({ libraryId: library.libraryId });
    await expect(summary()).resolves.toMatchObject({ missing: { missingSynopsis: 1 } });
    await expect.poll(() => onLibraryChange.mock.calls.length).toBe(1);
    const { session, sessionId } = await startMaintenancePreview(
      fastify,
      token,
      library,
      "refresh_metadata",
      "missingSynopsis",
    );
    expect(session.previews[0].fieldDiffs).toContainEqual(
      expect.objectContaining({ field: "plot", newValue: "Runtime plot" }),
    );
    expect(onLibraryChange).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
    await fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.execute",
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId },
    });
    const applied = await waitForMaintenanceSession(fastify, token, sessionId, "apply", "completed");

    expect(applied.currentBatch?.items[0]).toMatchObject({ status: "success" });
    await expect(readFile(join(root, "ABC-401-poster.jpg"))).resolves.toEqual(posterBytes);
    await expect(access(join(root, "poster.jpg"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(access(join(root, "movie.nfo"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(join(root, "extrafanart", "fanart1.jpg"), "utf8")).resolves.toBe("scene");
    const nfo = await readFile(join(root, "ABC-401.nfo"), "utf8");
    expect(nfo).toContain("Remote Title ABC-401");
    expect(nfo).toContain("<plot>Runtime plot</plot>");
    expect(nfo).toContain("ABC-401-poster.jpg");
    expect(nfo).not.toContain("extrafanart");
    expect(download).not.toHaveBeenCalled();
    const movie = await state.repositories.library.getEntryById("shared-folder-movie");
    if (!movie.crawlerDataJson) throw new Error("Missing record metadata");
    expect(JSON.parse(movie.crawlerDataJson)).toMatchObject({ plot: "Runtime plot" });
    await expect(summary()).resolves.toMatchObject({
      total: 1,
      missing: { missingSynopsis: 0 },
      issues: { missingSynopsis: 0 },
    });
    // Changes within a few seconds reach the clients as one.
    await expect.poll(() => onLibraryChange.mock.calls.length, { timeout: 5_000 }).toBe(2);
    unsubscribe();
    expect(notify).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("/Library/Media/Updated"),
      JSON.stringify({ Updates: [{ Path: root, UpdateType: "Created" }] }),
      expect.anything(),
    );
    expect(movie.assets.filter((asset) => asset.relativePath).map((asset) => [asset.kind, asset.relativePath])).toEqual(
      expect.arrayContaining([
        ["poster", "ABC-401-poster.jpg"],
        ["nfo", "ABC-401.nfo"],
      ]),
    );
    expect(movie.assets.some((asset) => asset.kind === "scene" && asset.relativePath)).toBe(false);
  });

  it("refreshes mirrored metadata while preserving video names and kept artwork", async () => {
    const root = await createTempRoot("maintenance-override-root");
    const metadataRoot = await createTempRoot("maintenance-refresh-metadata");
    const baseName = "ABC-400_LocalName";
    await writeFile(join(root, `${baseName}.mp4`), "video");

    const posterPath = join(metadataRoot, `${baseName}-poster.jpg`);
    const posterBytes = createTestPngBytes();
    await writeFile(posterPath, posterBytes);

    const imageServer = await startTestImageServer();
    const imageUrl = `${imageServer.url}/image.png`;
    await writeFile(
      join(metadataRoot, `${baseName}.nfo`),
      new NfoGenerator()
        .buildXml(
          {
            number: "ABC-400",
            title: "Local Title ABC-400",
            actors: [],
            genres: [],
            scene_images: [],
            website: Website.JAVDB,
            poster_source_url: imageUrl,
          },
          { assets: { poster: posterPath, sceneImages: [], downloaded: [] } },
        )
        .replace('type="javdb"', 'type="num"'),
    );
    const aggregation = createTestAggregation(`${imageServer.url}/image.png`, {
      titlePrefix: "Remote Title",
      titleZhPrefix: "远程标题",
      trailerUrl: `${imageServer.url}/trailer.mp4`,
    }) as AggregationService;
    const network = new NetworkClient();
    const download = vi.spyOn(network, "download");
    const manager = new DownloadManager(network, { imageHostCooldownStore: new MemoryImageHostCooldownStore() });
    const { fastify, services } = await createTestServer({
      createMaintenanceRuntime: (config, findNamingPolicy) =>
        createMaintenanceRuntime(config, findNamingPolicy, aggregation, manager.downloadAll.bind(manager)),
    });
    const token = await loginAsAdmin(fastify);
    const library = await createTestLibrary(fastify, token, root, {
      placement: "metadataOnly",
      outputPath: metadataRoot,
      fileTemplate: "{number}_Changed",
      assetNaming: "followVideo",
      nfoNaming: "filename",
    });
    const { rootId } = library;
    await services.config.update({
      translate: { enableTranslation: false },
      download: {
        downloadThumb: false,
        downloadFanart: false,
        downloadPoster: true,
        downloadSceneImages: false,
        downloadTrailer: true,
      },
    });
    const state = await services.persistence.getState();
    const outputRoot = await services.mediaRoots.ensurePathRecord({ hostPath: metadataRoot });
    await state.repositories.library.upsertEntry({
      movie: {
        assets: [
          {
            kind: "nfo",
            uri: `${baseName}.nfo`,
            rootId: outputRoot.id,
            relativePath: `${baseName}.nfo`,
            published: true,
          },
          {
            kind: "poster",
            uri: `${baseName}-poster.jpg`,
            rootId: outputRoot.id,
            relativePath: `${baseName}-poster.jpg`,
            published: true,
          },
        ],
      },
      files: [
        {
          rootId,
          rootRelativePath: `${baseName}.mp4`,
          assets: [],
          fileId: `${rootId}:${baseName}.mp4`,
        },
      ],
    });
    const { session, sessionId } = await startMaintenancePreview(fastify, token, library, "refresh_metadata", [
      `${baseName}.mp4`,
    ]);
    expect(session.previews[0].pathDiff).toBeFalsy();
    expect(session.previews[0].fieldDiffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: "title", oldValue: "Local Title ABC-400" }),
        expect.objectContaining({ field: "trailer_url", newValue: `${imageServer.url}/trailer.mp4` }),
      ]),
    );
    // Keeping the empty side turns down the trailer the movie lacks.
    const selection = { previewId: session.previews[0].id, fieldSelections: { trailer_url: "old" } };
    const applied = await fastify.inject({
      method: "POST",
      url: "/trpc/maintenance.execute",
      headers: { authorization: `Bearer ${token}` },
      payload: { sessionId, previewIds: [selection.previewId], selections: [selection] },
    });
    expect(applied.statusCode).toBe(200);
    const { currentBatch } = await waitForMaintenanceSession(fastify, token, sessionId, "apply", "completed");
    expect(currentBatch?.items[0]).toMatchObject({ status: "success", error: null });
    await expect(readFile(posterPath)).resolves.toEqual(posterBytes);
    await expect(readFile(join(root, `${baseName}.mp4`), "utf8")).resolves.toBe("video");
    const nfo = await readFile(join(metadataRoot, `${baseName}.nfo`), "utf8");
    expect(nfo).toContain("Remote Title ABC-400");
    expect(nfo).not.toContain("trailer.mp4");
    expect(download).not.toHaveBeenCalled();
  });
});
