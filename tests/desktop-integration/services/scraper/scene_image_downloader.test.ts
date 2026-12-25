import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { getSceneImageSets, SceneImageDownloader } from "@mdcz/runtime/scrape";
import { afterEach, describe, expect, it, vi } from "vitest";

const tempDirs: string[] = [];

const createTempDir = async (): Promise<string> => {
  const dirPath = await mkdtemp(join(tmpdir(), "mdcz-scene-image-downloader-"));
  tempDirs.push(dirPath);
  return dirPath;
};

const writeSceneCandidate = async (filePath: string, content: string): Promise<string> => {
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, content, "utf8");
  return filePath;
};

describe("SceneImageDownloader", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(
      tempDirs.splice(0, tempDirs.length).map(async (dirPath) => {
        await rm(dirPath, { recursive: true, force: true });
      }),
    );
  });

  it("normalizes and removes duplicate URLs across preferred and fallback sets", () => {
    expect(
      getSceneImageSets(
        { scene_images: ["https://IMG.example.com/1.jpg#preferred"] } as never,
        {
          scene_images: [["https://img.example.com/1.jpg#fallback", "https://img.example.com/2.jpg"]],
        },
        2,
      ).map((set) => set.urls),
    ).toEqual([["https://IMG.example.com/1.jpg#preferred"], ["https://img.example.com/2.jpg"]]);
  });

  it("replaces an incomplete set with a complete one that is no smaller, downloading side by side from DMM only", async () => {
    const root = await createTempDir();
    const active = new Map<string, number>();
    const peaks = new Map<string, number>();
    const downloadValidatedImageCandidate = vi.fn(async (url: string, outputPath: string) => {
      const { host } = new URL(url);
      active.set(host, (active.get(host) ?? 0) + 1);
      peaks.set(host, Math.max(peaks.get(host) ?? 0, active.get(host) ?? 0));
      const path = await writeSceneCandidate(outputPath, url);
      active.set(host, (active.get(host) ?? 0) - 1);
      return url === "https://set1.example.com/1.jpg"
        ? { status: "skipped" as const, reason: "not_found" as const }
        : { status: "downloaded" as const, path, width: 1_200, height: 800 };
    });
    const hostCooldown = {
      filterUrls: vi.fn((urls: string[]) => urls),
      shouldSkipUrl: vi.fn(() => false),
    };
    const logger = { info: vi.fn(), warn: vi.fn() };
    const downloader = new SceneImageDownloader(
      { downloadValidatedImageCandidate } as never,
      hostCooldown as never,
      logger,
    );

    const result = await downloader.downloadSceneImageSets({
      outputDir: root,
      sceneFolder: "extrafanart",
      sceneImageSets: [
        {
          urls: ["https://set1.example.com/1.jpg", "https://set1.example.com/2.jpg", "https://set1.example.com/3.jpg"],
        },
        { urls: ["https://set2.example.com/1.jpg"] },
        {
          urls: ["https://pics.dmm.co.jp/1.jpg", "https://pics.dmm.co.jp/2.jpg"],
        },
      ],
      targetSceneCount: 3,
      maxConcurrent: 5,
      dedupeAgainstPaths: [],
    });

    // The second set can't hold more than the first already gave, so its host isn't asked.
    expect(Object.fromEntries(peaks)).toEqual({ "set1.example.com": 1, "pics.dmm.co.jp": 2 });

    expect(result.map((item) => item.url)).toEqual(["https://pics.dmm.co.jp/1.jpg", "https://pics.dmm.co.jp/2.jpg"]);
    await expect(readFile(result[0]?.path ?? "", "utf8")).resolves.toBe("https://pics.dmm.co.jp/1.jpg");
    await expect(readFile(result[1]?.path ?? "", "utf8")).resolves.toBe("https://pics.dmm.co.jp/2.jpg");
    await expect(access(join(root, "extrafanart", ".scene-set-01-candidate-002.jpg"))).rejects.toThrow();
  });

  it("drops scene images that duplicate an existing asset without trying another set", async () => {
    const root = await createTempDir();
    const existingPath = join(root, "thumb.jpg");
    await writeFile(existingPath, "duplicate-image", "utf8");

    const downloadValidatedImageCandidate = vi.fn(async (url: string, outputPath: string) => {
      const content = url.includes("duplicate") ? "duplicate-image" : "unique-image";
      return {
        status: "downloaded" as const,
        path: await writeSceneCandidate(outputPath, content),
        width: 1_200,
        height: 800,
      };
    });
    const downloader = new SceneImageDownloader(
      { downloadValidatedImageCandidate } as never,
      {
        filterUrls: vi.fn((urls: string[]) => urls),
        shouldSkipUrl: vi.fn(() => false),
      } as never,
      { info: vi.fn(), warn: vi.fn() },
    );

    const result = await downloader.downloadSceneImageSets({
      outputDir: root,
      sceneFolder: "extrafanart",
      sceneImageSets: [
        {
          urls: ["https://img.example.com/duplicate.jpg", "https://img.example.com/unique.jpg"],
        },
        { urls: ["https://fallback.example.com/1.jpg", "https://fallback.example.com/2.jpg"] },
      ],
      targetSceneCount: 2,
      maxConcurrent: 2,
      dedupeAgainstPaths: [existingPath],
    });

    expect(result.map((item) => item.url)).toEqual(["https://img.example.com/unique.jpg"]);
    expect(downloadValidatedImageCandidate).toHaveBeenCalledTimes(2);
    await expect(readFile(result[0]?.path ?? "", "utf8")).resolves.toBe("unique-image");
    await expect(access(join(root, "extrafanart", ".scene-set-01-candidate-001.jpg"))).rejects.toThrow();
  });

  it("warns when every scene image host is cooling down", async () => {
    const logger = { info: vi.fn(), warn: vi.fn() };
    const downloader = new SceneImageDownloader(
      { downloadValidatedImageCandidate: vi.fn() } as never,
      {
        filterUrls: vi.fn(() => []),
        shouldSkipUrl: vi.fn(() => true),
      } as never,
      logger,
    );

    await expect(
      downloader.downloadSceneImageSets({
        outputDir: await createTempDir(),
        sceneFolder: "extrafanart",
        sceneImageSets: [{ urls: ["https://img.example.com/1.jpg"] }],
        targetSceneCount: 1,
        maxConcurrent: 1,
        dedupeAgainstPaths: [],
      }),
    ).resolves.toEqual([]);

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("all image hosts are cooling down"));
  });
});
