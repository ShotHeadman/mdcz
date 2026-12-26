import { Website } from "@mdcz/shared/enums";
import type { CrawlerData, LocalScanEntry, MaintenancePreviewItem, ScrapeResult } from "@mdcz/shared/types";
import {
  buildDetailArtworkCandidates,
  formatBitrate,
  formatDuration,
  normalizeDetailOutlineText,
  toDetailViewItemFromMaintenanceEntry,
  toDetailViewItemFromScrapeResult,
} from "@mdcz/views/detail";
import { getNfoChangedFields, normalizeEditableNfoData, validateEditableNfoData } from "@mdcz/views/nfo";
import { describe, expect, it, vi } from "vitest";

const createCrawlerData = (overrides: Partial<CrawlerData> = {}): CrawlerData => ({
  title: "Original Title",
  title_zh: "本地标题",
  number: "ABC-123",
  actors: ["Actor A"],
  genres: ["Drama"],
  scene_images: ["https://example.com/remote-scene.jpg"],
  website: Website.DMM,
  ...overrides,
});

const createEntry = (crawlerData?: CrawlerData): LocalScanEntry => ({
  fileId: "entry-1",
  ref: { rootId: "test-root", relativePath: "test.mp4" },
  nfoPath: "/media/ABC-123.nfo",
  nfoPaths: ["/media/ABC-123.nfo"],
  fileInfo: {
    filePath: "/media/ABC-123.mp4",
    fileName: "ABC-123.mp4",
    extension: ".mp4",
    number: "ABC-123",
    isSubtitled: false,
    resolution: "1080p",
  },
  crawlerData,
  scanError: undefined,
  assets: {
    poster: "/media/poster.jpg",
    thumb: "/media/thumb.jpg",
    fanart: "/media/fanart.jpg",
    sceneImages: ["/media/extrafanart/fanart1.jpg"],
    trailer: "/media/trailer.mp4",
    actorPhotos: [],
  },
  currentDir: "/media",
});

describe("detail panel adapter contract", () => {
  it("normalizes text and formats numeric metadata for the redesigned detail panel", () => {
    expect(normalizeDetailOutlineText('第一段<br/>第二段<a href="https://example.com">链接文字</a>')).toBe(
      "第一段\n第二段链接文字",
    );
    expect(formatDuration(3661)).toBe("01:01:01");
    expect(formatDuration(0)).toBeUndefined();
    expect(formatBitrate(12_500_000)).toBe("12.5 Mbps");
    expect(formatBitrate(Number.POSITIVE_INFINITY)).toBeUndefined();

    const initial = normalizeEditableNfoData(
      createCrawlerData({
        actors: ["ＡＩ", "ジューン・ラブジョイ"],
        actor_profiles: [{ name: "AI" }, { name: "ジューンラブジョイ" }],
      }),
    );
    const edited = { ...initial, studio: "Edited Studio", rating: "4.67", scene_images: [] };
    expect(validateEditableNfoData(edited).data?.rating).toBe(4.67);
    for (const rating of ["0", "-1", "5.01", "NaN"]) {
      expect(validateEditableNfoData({ ...initial, rating }).errors.rating).toBeTruthy();
    }
    expect(getNfoChangedFields(initial, edited)).toEqual(["studio", "rating", "scene_images"]);
    expect(getNfoChangedFields(initial, initial)).toEqual([]);
    expect(getNfoChangedFields(initial, { ...edited, studio: initial.studio })).not.toContain("studio");
    const validated = validateEditableNfoData(initial);
    expect(validated.valid).toBe(true);
    expect(validated.data?.actors).toEqual(["ＡＩ", "ジューン・ラブジョイ", "ジューンラブジョイ"]);
  });

  it("maps scrape results into the shared detail item shape with local asset priority", () => {
    const payload: ScrapeResult = {
      fileId: "file:/library/ABC-123/ABC-123.mp4",
      status: "success",
      rootId: "library",
      relativePath: "ABC-123/ABC-123.mp4",
      fileName: "ABC-123.mp4",
      crawlerData: createCrawlerData({
        title: "Remote Title",
        title_zh: "中文标题",
        plot: "Original plot",
        plot_zh: "中文简介",
        release_date: "2025-01-02",
        durationSeconds: 3600,
        rating: 4.6,
        thumb_url: "https://example.com/thumb.jpg",
        poster_url: "https://example.com/poster.jpg",
        fanart_url: "https://example.com/fanart.jpg",
        director: "Director A",
        studio: "Studio A",
        publisher: "Publisher A",
        series: "Series A",
        scene_images: [],
        trailer_url: "https://example.com/remote-trailer.mp4",
      }),
      videoMeta: {
        durationSeconds: 3661,
        width: 1920,
        height: 1080,
        bitrate: 12_500_000,
      },
      assets: [
        { type: "local", kind: "poster", file: { rootId: "metadata-root", relativePath: "art/poster.jpg" } },
        { type: "local", kind: "thumb", file: { rootId: "metadata-root", relativePath: "art/thumb.jpg" } },
        { type: "local", kind: "fanart", file: { rootId: "metadata-root", relativePath: "art/fanart.jpg" } },
        { type: "local", kind: "scene", file: { rootId: "metadata-root", relativePath: "art/scene-1.jpg" } },
        { type: "local", kind: "trailer", file: { rootId: "metadata-root", relativePath: "art/trailer.mp4" } },
      ],
      output: { rootId: "output", relativePath: "organized/ABC-123/ABC-123.mp4" },
      nfo: { rootId: "output", relativePath: "organized/ABC-123/ABC-123.nfo" },
    };

    expect(toDetailViewItemFromScrapeResult(payload)).toMatchObject({
      id: "file:/library/ABC-123/ABC-123.mp4",
      status: "success",
      number: "ABC-123",
      title: "中文标题",
      plot: "中文简介",
      durationSeconds: 3661,
      resolution: "1920x1080",
      bitrate: 12_500_000,
      path: "organized/ABC-123/ABC-123.mp4",
      fileRef: { rootId: "output", relativePath: "organized/ABC-123/ABC-123.mp4" },
      nfoRef: { rootId: "output", relativePath: "organized/ABC-123/ABC-123.nfo" },
      posterUrl: "local-file://metadata-root/art/poster.jpg",
      thumbUrl: "local-file://metadata-root/art/thumb.jpg",
      fanartUrl: "local-file://metadata-root/art/fanart.jpg",
      sceneImages: ["local-file://metadata-root/art/scene-1.jpg"],
      trailerUrl: "local-file://metadata-root/art/trailer.mp4",
      trailerFallbackUrls: ["https://example.com/remote-trailer.mp4"],
      outputPath: "organized/ABC-123",
      nfoPath: "organized/ABC-123/ABC-123.nfo",
      rating: 4.6,
    });

    expect(buildDetailArtworkCandidates(toDetailViewItemFromScrapeResult(payload))).toEqual({
      poster: [
        "local-file://metadata-root/art/poster.jpg",
        "organized/ABC-123/ABC-123-poster.jpg",
        "organized/ABC-123/poster.jpg",
      ],
      thumb: [
        "local-file://metadata-root/art/thumb.jpg",
        "organized/ABC-123/ABC-123-thumb.jpg",
        "organized/ABC-123/thumb.jpg",
      ],
    });
  });

  it("falls back to remote scene and trailer references when local assets are absent", () => {
    const result = toDetailViewItemFromScrapeResult({
      fileId: "root:ABC-123.mp4",
      status: "success",
      rootId: "root",
      relativePath: "ABC-123.mp4",
      fileName: "ABC-123.mp4",
      assets: [],
      crawlerData: createCrawlerData({ trailer_url: "https://example.com/remote-trailer.mp4" }),
    });

    expect(result.sceneImages).toEqual(["https://example.com/remote-scene.jpg"]);
    expect(result.trailerUrl).toBe("https://example.com/remote-trailer.mp4");
    expect(result.trailerFallbackUrls).toBeUndefined();
  });

  it("keeps both remote trailer candidates for local and source fallback playback", () => {
    const local = toDetailViewItemFromScrapeResult({
      fileId: "root:ABC-123.mp4",
      status: "success",
      rootId: "root",
      relativePath: "ABC-123.mp4",
      fileName: "ABC-123.mp4",
      assets: [{ type: "local", kind: "trailer", file: { rootId: "output", relativePath: "trailer.mp4" } }],
      crawlerData: createCrawlerData({
        trailer_source_url: "https://source.example/trailer.mp4",
        trailer_url: "https://fallback.example/trailer.mp4",
      }),
    });
    const remote = toDetailViewItemFromScrapeResult({
      fileId: "root:ABC-124.mp4",
      status: "success",
      rootId: "root",
      relativePath: "ABC-124.mp4",
      fileName: "ABC-124.mp4",
      assets: [],
      crawlerData: createCrawlerData({
        trailer_source_url: "https://source.example/trailer.mp4",
        trailer_url: "https://fallback.example/trailer.mp4",
      }),
    });

    expect(local.trailerFallbackUrls).toEqual([
      "https://source.example/trailer.mp4",
      "https://fallback.example/trailer.mp4",
    ]);
    expect(remote.trailerUrl).toBe("https://source.example/trailer.mp4");
    expect(remote.trailerFallbackUrls).toEqual(["https://fallback.example/trailer.mp4"]);
  });

  it("prefers the local file per asset kind when a run mixes downloaded and remote-only assets", () => {
    const result = toDetailViewItemFromScrapeResult({
      fileId: "root:ABC-123.mp4",
      status: "success",
      rootId: "root",
      relativePath: "ABC-123.mp4",
      fileName: "ABC-123.mp4",
      assets: [
        { type: "remote", kind: "poster", url: "https://example.com/remote-poster.jpg" },
        { type: "local", kind: "poster", file: { rootId: "output", relativePath: "ABC-123/poster.jpg" } },
        { type: "remote", kind: "trailer", url: "https://example.com/remote-trailer.mp4" },
      ],
      crawlerData: createCrawlerData(),
    });

    expect(result.posterUrl).toBe("local-file://output/ABC-123/poster.jpg");
    expect(result.trailerUrl).toBe("https://example.com/remote-trailer.mp4");
  });

  it("builds the same poster and thumbnail fallback candidates as the desktop detail controller", () => {
    // Packaged desktop pages had a `file://` origin; relative asset paths must not resolve against it.
    vi.stubGlobal("location", { origin: "file://" });
    expect(
      buildDetailArtworkCandidates({
        id: "file:/library/ABC-123/ABC-123.mp4",
        status: "success",
        number: "ABC-123",
        path: "/library/ABC-123/ABC-123.mp4",
        outputPath: "/output/ABC-123",
        posterUrl: "/output/ABC-123/custom-poster.jpg",
        thumbUrl: "relative-thumb.jpg",
      }),
    ).toEqual({
      poster: ["/output/ABC-123/custom-poster.jpg", "/output/ABC-123/ABC-123-poster.jpg", "/output/ABC-123/poster.jpg"],
      thumb: ["/output/ABC-123/relative-thumb.jpg", "/output/ABC-123/ABC-123-thumb.jpg", "/output/ABC-123/thumb.jpg"],
    });
    vi.unstubAllGlobals();
  });

  it("keeps maintenance scan errors minimal but can fall back to successful preview data", () => {
    expect(
      toDetailViewItemFromMaintenanceEntry({
        ...createEntry(),
        scanError: "NFO 解析失败: Invalid NFO root",
        crawlerData: undefined,
      }),
    ).toMatchObject({
      id: "entry-1",
      status: "failed",
      minimalErrorView: true,
      title: "ABC-123.mp4",
      errorMessage: "NFO 解析失败: Invalid NFO root",
    });

    // A movie blocked before it was scanned has nothing but its path and the reason.
    expect(
      toDetailViewItemFromMaintenanceEntry(createEntry(), {
        fileId: "entry-1",
        status: "blocked",
        error: "duplicate part numbers",
      }),
    ).toMatchObject({ minimalErrorView: true, path: "/media/ABC-123.mp4", errorMessage: "duplicate part numbers" });

    const entry = {
      ...createEntry(undefined),
      scanError: "NFO 解析失败: NFO missing website",
    };
    const preview: MaintenancePreviewItem = {
      fileId: entry.fileId,
      status: "ready",
      proposedCrawlerData: createCrawlerData({
        title: "Remote Title",
        title_zh: "远程标题",
        plot: "Remote Plot",
        poster_url: "https://example.com/poster.jpg",
      }),
    };

    expect(toDetailViewItemFromMaintenanceEntry(entry, preview)).toMatchObject({
      id: "entry-1",
      status: "success",
      minimalErrorView: false,
      title: "远程标题",
      plot: "Remote Plot",
      posterUrl: "/media/poster.jpg",
      outputPath: "/media",
    });
  });
});
