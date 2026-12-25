import { createHash } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { Website } from "@mdcz/shared/enums";
import { throwIfAborted } from "../utils/abort";
import { DMM_IMAGE_CONCURRENCY, DMM_IMAGE_HOSTS } from "../utils/dmmImage";
import type { ImageDownloadService } from "./ImageDownloadService";
import { getUrlHost, type ImageHostCooldownTracker } from "./ImageHostCooldownTracker";

interface DownloadLogger {
  info(message: string): void;
  warn(message: string): void;
}

export type SceneImageSet = { urls: string[]; source?: Website };
export type DownloadedSceneImage = {
  path: string;
  url: string;
};

type SceneImageCandidate = { index: number; url: string; host: string | null };

const SCENE_IMAGE_ATTEMPT_TIMEOUT_MS = 3_000;
const SCENE_IMAGE_MIN_BYTES = 4_096;

const buildSceneImageTempFileName = (setIndex: number, index: number): string =>
  `.scene-set-${String(setIndex + 1).padStart(2, "0")}-candidate-${String(index + 1).padStart(3, "0")}.jpg`;

const buildFileSignature = async (filePath: string): Promise<string | undefined> => {
  try {
    const bytes = await readFile(filePath);
    return createHash("sha1").update(bytes).digest("hex");
  } catch {
    return undefined;
  }
};

const formatSceneImageSetDetails = (sceneImageSet: SceneImageSet): string => {
  const hosts = Array.from(
    new Set(sceneImageSet.urls.map((url) => getUrlHost(url)).filter((host): host is string => Boolean(host))),
  );
  const source = sceneImageSet.source ?? "unknown";
  const firstHost = hosts[0] ?? "unknown";
  const hostDetail = hosts.length <= 1 ? firstHost : `${firstHost}; ${hosts.length} hosts`;
  return `source=${source}, firstHost=${hostDetail}`;
};

export class SceneImageDownloader {
  constructor(
    private readonly imageDownloader: ImageDownloadService,
    private readonly hostCooldown: ImageHostCooldownTracker,
    private readonly logger: DownloadLogger,
  ) {}

  async downloadSceneImageSets(input: {
    outputDir: string;
    sceneFolder: string;
    sceneImageSets: SceneImageSet[];
    targetSceneCount: number;
    maxConcurrent: number;
    dedupeAgainstPaths: string[];
    signal?: AbortSignal;
    onSceneProgress?: (downloaded: number, total: number) => void;
  }): Promise<DownloadedSceneImage[]> {
    if (input.targetSceneCount <= 0 || input.sceneImageSets.length === 0) {
      return [];
    }

    let bestPaths: DownloadedSceneImage[] = [];

    for (const [setIndex, sceneImageSet] of input.sceneImageSets.entries()) {
      throwIfAborted(input.signal);
      const attemptedUrls = this.hostCooldown.filterUrls(sceneImageSet.urls.slice(0, input.targetSceneCount));
      const setDetails = formatSceneImageSetDetails(sceneImageSet);

      if (attemptedUrls.length === 0) {
        this.logger.warn(
          `Skipping scene image set ${setIndex + 1}/${input.sceneImageSets.length} (${setDetails}): all image hosts are cooling down`,
        );
        continue;
      }
      if (attemptedUrls.length < bestPaths.length) continue;

      this.logger.info(
        `Trying ${setIndex === 0 ? "preferred" : "fallback"} scene image set ${setIndex + 1}/${input.sceneImageSets.length} (${setDetails}) with ${attemptedUrls.length} image(s)`,
      );

      const { images: downloadedPaths, complete } = await this.downloadSceneImageSet({
        outputDir: input.outputDir,
        sceneFolder: input.sceneFolder,
        setIndex,
        urls: attemptedUrls,
        maxConcurrent: input.maxConcurrent,
        dedupeAgainstPaths: input.dedupeAgainstPaths,
        signal: input.signal,
        onSceneProgress: input.onSceneProgress,
      });

      if (complete && downloadedPaths.length >= bestPaths.length) {
        await this.cleanupTemporarySceneImages(bestPaths);
        return downloadedPaths;
      }

      if (downloadedPaths.length > bestPaths.length) {
        await this.cleanupTemporarySceneImages(bestPaths);
        bestPaths = downloadedPaths;
      } else {
        await this.cleanupTemporarySceneImages(downloadedPaths);
      }

      this.logger.info(
        `Scene image fallback ${setIndex + 1}/${input.sceneImageSets.length} (${setDetails}) after ${downloadedPaths.length}/${attemptedUrls.length} image(s); trying next set`,
      );
    }

    return bestPaths;
  }

  private async downloadSceneImageSet(input: {
    outputDir: string;
    sceneFolder: string;
    setIndex: number;
    urls: string[];
    maxConcurrent: number;
    dedupeAgainstPaths: string[];
    signal?: AbortSignal;
    onSceneProgress?: (downloaded: number, total: number) => void;
  }): Promise<{ images: DownloadedSceneImage[]; complete: boolean }> {
    throwIfAborted(input.signal);

    const results: Array<DownloadedSceneImage | null> = new Array(input.urls.length).fill(null);
    const temporaryPaths = new Set<string>();
    const coolingHosts = new Set<string>();
    const signatureCache = new Map<string, Promise<string | undefined>>();
    const existingSignatures = new Set<string>(
      (
        await Promise.all(
          input.dedupeAgainstPaths.map(async (filePath) => await this.getFileSignature(filePath, signatureCache)),
        )
      ).filter((value): value is string => Boolean(value)),
    );
    const seenSignatures = new Set<string>();
    let existingCount = 0;
    let abandonSet = false;
    let nextIndex = 0;
    // Workers beyond what the hosts serve at once would queue behind a dead host and each wait for its timeout.
    const hostSlots = [...new Set(input.urls.map((url) => getUrlHost(url) ?? url))].reduce(
      (slots, host) => slots + (DMM_IMAGE_HOSTS.includes(host) ? DMM_IMAGE_CONCURRENCY : 1),
      0,
    );
    const workerCount = Math.min(input.urls.length, input.maxConcurrent, hostSlots);
    const runWorker = async (): Promise<void> => {
      while (true) {
        throwIfAborted(input.signal);
        if (abandonSet) {
          return;
        }

        const candidate = this.getNextSceneImageCandidate(input.urls, () => nextIndex++, coolingHosts);
        if (!candidate) {
          return;
        }

        const tempPath = join(
          input.outputDir,
          input.sceneFolder,
          buildSceneImageTempFileName(input.setIndex, candidate.index),
        );
        const downloadResult = await this.imageDownloader.downloadValidatedImageCandidate(candidate.url, tempPath, {
          timeoutMs: SCENE_IMAGE_ATTEMPT_TIMEOUT_MS,
          minBytes: SCENE_IMAGE_MIN_BYTES,
          signal: input.signal,
        });
        if (downloadResult.status !== "downloaded") {
          // A missing or broken image says nothing about the others; a failing host would cost each of them a timeout.
          const hostFailed = downloadResult.reason === "download_failed" || downloadResult.reason === "host_cooldown";
          if (candidate.host && hostFailed) {
            coolingHosts.add(candidate.host);
            abandonSet = true;
          }
          continue;
        }

        const signature = await this.getFileSignature(downloadResult.path, signatureCache);
        const isExisting = signature !== undefined && existingSignatures.has(signature);
        if (isExisting || (signature && seenSignatures.has(signature))) {
          if (isExisting) {
            existingCount += 1;
          }
          await unlink(downloadResult.path).catch(() => undefined);
          continue;
        }

        if (signature) {
          seenSignatures.add(signature);
        }
        temporaryPaths.add(downloadResult.path);
        results[candidate.index] = {
          path: downloadResult.path,
          url: candidate.url,
        };
        input.onSceneProgress?.(
          results.filter((item): item is DownloadedSceneImage => Boolean(item)).length,
          input.urls.length,
        );
      }
    };

    try {
      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    } catch (error) {
      for (const filePath of temporaryPaths) {
        await unlink(filePath).catch(() => undefined);
      }
      throw error;
    }

    const images = results.filter((item): item is DownloadedSceneImage => Boolean(item));
    return { images, complete: images.length > 0 && images.length + existingCount === input.urls.length };
  }

  private getNextSceneImageCandidate(
    urls: string[],
    nextIndex: () => number,
    coolingHosts: Set<string>,
  ): SceneImageCandidate | null {
    while (true) {
      const index = nextIndex();
      const url = urls[index];
      if (!url) {
        return null;
      }

      const host = getUrlHost(url);
      if (host && coolingHosts.has(host)) {
        continue;
      }

      if (this.hostCooldown.shouldSkipUrl(url)) {
        if (host) {
          coolingHosts.add(host);
        }
        continue;
      }

      return { index, url, host };
    }
  }

  private async cleanupTemporarySceneImages(paths: DownloadedSceneImage[]): Promise<void> {
    for (const filePath of paths) {
      await unlink(filePath.path).catch(() => undefined);
    }
  }

  private async getFileSignature(
    filePath: string,
    cache: Map<string, Promise<string | undefined>>,
  ): Promise<string | undefined> {
    let pending = cache.get(filePath);
    if (!pending) {
      pending = buildFileSignature(filePath);
      cache.set(filePath, pending);
    }

    return await pending;
  }
}
