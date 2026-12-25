import { randomUUID } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { atomicCopyFile } from "@mdcz/media-store";
import { failureReasonOf, type RuntimeDownloadNetworkClient, type RuntimeProbeResult } from "../../network";
import { toErrorMessage } from "../../shared";
import { isAbortError, throwIfAborted } from "../utils/abort";
import {
  getImageFileExtensionForFormat,
  type ImageDimensions,
  type ImageFileFormat,
  replaceImageFileExtension,
  validateImage,
} from "../utils/image";
import type { ImageHostCooldownTracker } from "./ImageHostCooldownTracker";

interface DownloadLogger {
  warn(message: string): void;
}

type DownloadSkipReason = "host_cooldown" | "not_found" | "download_failed";
type SafeDownloadResult = { status: "downloaded"; path: string } | { status: "skipped"; reason: DownloadSkipReason };
export type DownloadValidatedImageResult =
  | { status: "downloaded"; path: string; width: number; height: number; format?: ImageFileFormat }
  | { status: "skipped"; reason: DownloadSkipReason | "invalid_image" };
export type ProbedImageCandidate = RuntimeProbeResult & { index: number; url: string };
type ProbedImageCandidateWithDimensions = ProbedImageCandidate & { width: number; height: number };
type SavedImage = ImageDimensions & { path: string; url: string; failedUrls: readonly string[] };
type DownloadedImageCandidate = {
  path: string;
  width: number;
  height: number;
  format?: ImageFileFormat;
  rank: number;
};

const IMAGE_PROBE_TERMINAL_MISS_STATUS_CODES = new Set([404, 410]);

const createFailedProbeCandidate = (url: string, index: number): ProbedImageCandidate => ({
  url,
  index,
  ok: false,
  contentLength: null,
  status: 0,
  resolvedUrl: url,
});

export class ImageDownloadService {
  constructor(
    private readonly networkClient: RuntimeDownloadNetworkClient,
    private readonly hostCooldown: ImageHostCooldownTracker,
    private readonly logger: DownloadLogger,
  ) {}

  /** Saves the largest image the candidates hold, naming the candidate it came from and the ones that failed. */
  async downloadBestImage(
    candidates: string[],
    outputPath: string,
    signal?: AbortSignal,
  ): Promise<SavedImage | undefined> {
    if (candidates.length === 0) {
      return undefined;
    }

    const probedCandidates = await this.orderImageCandidatesByProbe(candidates, signal);
    const failedUrls = probedCandidates
      .filter((candidate) => !this.shouldAttemptCandidateDownload(candidate))
      .map((candidate) => candidate.url);
    const downloadableCandidates = probedCandidates.filter((candidate) =>
      this.shouldAttemptCandidateDownload(candidate),
    );
    if (downloadableCandidates.length === 0) {
      return undefined;
    }

    const saved = await this.downloadCandidates(downloadableCandidates, outputPath, failedUrls, signal);
    const largest = downloadableCandidates.find((candidate) => candidate.ok);
    if (
      saved &&
      largest &&
      this.hasProbeDimensions(largest) &&
      largest.width * largest.height > saved.width * saved.height
    ) {
      this.logger.warn(
        `Image resolution dropped from ${largest.width}x${largest.height} (${largest.url}) to ${saved.width}x${saved.height} (${saved.url})`,
      );
    }
    return saved;
  }

  /** Reads an image's size through the ranged probe, without downloading it. */
  async probeImageSize(url: string, signal?: AbortSignal): Promise<ImageDimensions | undefined> {
    const probed = await this.probeImageCandidate(url, 0, signal);
    return probed.ok && this.hasProbeDimensions(probed) ? { width: probed.width, height: probed.height } : undefined;
  }

  async downloadValidatedImageCandidate(
    url: string,
    outputPath: string,
    options: {
      timeoutMs?: number;
      minBytes?: number;
      signal?: AbortSignal;
      body?: Uint8Array;
      expectedBytes?: number;
    } = {},
  ): Promise<DownloadValidatedImageResult> {
    throwIfAborted(options.signal);
    const temporaryPath = `${outputPath}.${randomUUID()}.part`;
    try {
      let downloadResult: SafeDownloadResult = { status: "downloaded", path: temporaryPath };
      if (options.body) {
        await writeFile(temporaryPath, options.body);
      } else {
        downloadResult = await this.downloadFile(url, temporaryPath, options);
      }
      if (downloadResult.status !== "downloaded") return downloadResult;
      const validation = await validateImage(downloadResult.path, options.minBytes);
      if (validation.valid) {
        const normalizedPath = this.resolveImageOutputPath(outputPath, validation.format);
        await atomicCopyFile(downloadResult.path, normalizedPath);
        return {
          status: "downloaded",
          path: normalizedPath,
          width: validation.width,
          height: validation.height,
          format: validation.format,
        };
      }

      this.logger.warn(`Image invalid (${validation.reason ?? "parse_failed"}): ${url}`);
    } catch (error) {
      if (isAbortError(error)) throw error;
      const message = toErrorMessage(error);
      this.logger.warn(`Image validation failed for ${url}: ${message}`);
    } finally {
      await unlink(temporaryPath).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
    return { status: "skipped", reason: "invalid_image" };
  }

  async copyDerivedImage(sourcePath: string, targetPath: string, targetLabel: string): Promise<string | null> {
    try {
      await atomicCopyFile(sourcePath, targetPath);
      return targetPath;
    } catch (error) {
      const message = toErrorMessage(error);
      this.logger.warn(`Failed to derive ${targetLabel} image: ${message}`);
      return null;
    }
  }

  async downloadFile(
    url: string,
    outputPath: string,
    options: {
      timeoutMs?: number;
      expectedBytes?: number;
      readTimeoutMs?: number;
      totalTimeoutMs?: number;
      signal?: AbortSignal;
    } = {},
  ): Promise<SafeDownloadResult> {
    throwIfAborted(options.signal);
    if (this.hostCooldown.shouldSkipUrl(url)) {
      return { status: "skipped", reason: "host_cooldown" };
    }

    try {
      const downloadedPath = await this.networkClient.download(url, outputPath, {
        timeout: options.timeoutMs,
        expectedBytes: options.expectedBytes,
        readTimeoutMs: options.readTimeoutMs,
        totalTimeoutMs: options.totalTimeoutMs,
        signal: options.signal,
      });
      this.hostCooldown.reset(url);
      return { status: "downloaded", path: downloadedPath };
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      const message = toErrorMessage(error);
      this.hostCooldown.recordFailure(url, message);
      this.logger.warn(`Download failed for ${url}: ${message}`);
      return { status: "skipped", reason: failureReasonOf(error) === "not_found" ? "not_found" : "download_failed" };
    }
  }

  private async downloadCandidates(
    candidates: ProbedImageCandidate[],
    outputPath: string,
    failedUrls: string[],
    signal?: AbortSignal,
  ): Promise<SavedImage | undefined> {
    const ranked = candidates.every((candidate) => candidate.ok && this.hasProbeDimensions(candidate));
    let bestCandidate: DownloadedImageCandidate | null = null;
    const tempPaths = new Set<string>();

    try {
      for (const [rank, candidate] of candidates.entries()) {
        throwIfAborted(signal);
        if (bestCandidate && this.canSkipCandidateDownload(candidate, bestCandidate)) {
          continue;
        }
        // The probe already retried these; with an image saved, a dead link is not worth asking again.
        if (bestCandidate && !candidate.ok && (candidate.status === 0 || candidate.status >= 500)) {
          failedUrls.push(candidate.url);
          continue;
        }

        const tempPath = ranked ? outputPath : `${outputPath}.candidate-${rank + 1}.part`;
        const downloaded = await this.downloadValidatedImageCandidate(candidate.url, tempPath, {
          signal,
          body: candidate.body,
          expectedBytes: candidate.contentLength ?? undefined,
        });
        if (downloaded.status !== "downloaded") {
          failedUrls.push(candidate.url);
          continue;
        }

        if (ranked) {
          return {
            path: downloaded.path,
            width: downloaded.width,
            height: downloaded.height,
            url: candidate.url,
            failedUrls,
          };
        }
        tempPaths.add(downloaded.path);
        const downloadedCandidate: DownloadedImageCandidate = {
          path: downloaded.path,
          width: downloaded.width,
          height: downloaded.height,
          format: downloaded.format,
          rank,
        };

        if (!bestCandidate || this.isHigherResolutionCandidate(downloadedCandidate, bestCandidate)) {
          if (bestCandidate) {
            await unlink(bestCandidate.path).catch(() => undefined);
            tempPaths.delete(bestCandidate.path);
          }
          bestCandidate = downloadedCandidate;
          continue;
        }

        await unlink(downloadedCandidate.path).catch(() => undefined);
        tempPaths.delete(downloadedCandidate.path);
      }

      if (!bestCandidate) {
        return undefined;
      }

      throwIfAborted(signal);
      const finalPath = this.resolveImageOutputPath(outputPath, bestCandidate.format);
      await atomicCopyFile(bestCandidate.path, finalPath);
      await this.removePublishedSource(bestCandidate.path);
      tempPaths.delete(bestCandidate.path);
      return {
        path: finalPath,
        width: bestCandidate.width,
        height: bestCandidate.height,
        url: candidates[bestCandidate.rank].url,
        failedUrls,
      };
    } finally {
      for (const tempPath of tempPaths) {
        await unlink(tempPath).catch(() => undefined);
      }
    }
  }

  private resolveImageOutputPath(outputPath: string, format: ImageFileFormat | undefined): string {
    const extension = getImageFileExtensionForFormat(format);
    return extension ? replaceImageFileExtension(outputPath, extension) : outputPath;
  }

  private async removePublishedSource(filePath: string): Promise<void> {
    try {
      await unlink(filePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        this.logger.warn(`Published image but failed to remove stale source ${filePath}: ${toErrorMessage(error)}`);
      }
    }
  }

  private isHigherResolutionCandidate(
    candidate: DownloadedImageCandidate,
    currentBest: DownloadedImageCandidate,
  ): boolean {
    const resolutionComparison = this.compareImageResolution(candidate, currentBest);
    return resolutionComparison < 0 || (resolutionComparison === 0 && candidate.rank < currentBest.rank);
  }

  private canSkipCandidateDownload(candidate: ProbedImageCandidate, currentBest: DownloadedImageCandidate): boolean {
    return this.hasProbeDimensions(candidate) && this.compareImageResolution(candidate, currentBest) >= 0;
  }

  private shouldAttemptCandidateDownload(candidate: ProbedImageCandidate): boolean {
    return candidate.reason !== "not_found" && !IMAGE_PROBE_TERMINAL_MISS_STATUS_CODES.has(candidate.status);
  }

  private hasProbeDimensions(candidate: ProbedImageCandidate): candidate is ProbedImageCandidateWithDimensions {
    return (
      typeof candidate.width === "number" &&
      candidate.width > 0 &&
      typeof candidate.height === "number" &&
      candidate.height > 0
    );
  }

  private compareImageResolution(
    candidate: Pick<DownloadedImageCandidate, "width" | "height">,
    currentBest: Pick<DownloadedImageCandidate, "width" | "height">,
  ): number {
    const candidatePixels = candidate.width * candidate.height;
    const bestPixels = currentBest.width * currentBest.height;

    if (candidatePixels !== bestPixels) {
      return bestPixels - candidatePixels;
    }

    if (candidate.width !== currentBest.width) {
      return currentBest.width - candidate.width;
    }

    if (candidate.height !== currentBest.height) {
      return currentBest.height - candidate.height;
    }

    return 0;
  }

  private compareProbedImageCandidates(a: ProbedImageCandidate, b: ProbedImageCandidate): number {
    const aHasDimensions = this.hasProbeDimensions(a);
    const bHasDimensions = this.hasProbeDimensions(b);

    if (aHasDimensions && bHasDimensions) {
      const resolutionComparison = this.compareImageResolution(a, b);
      if (resolutionComparison !== 0) {
        return resolutionComparison;
      }
    } else if (aHasDimensions !== bHasDimensions) {
      return aHasDimensions ? -1 : 1;
    }

    if (a.ok !== b.ok) {
      return a.ok ? -1 : 1;
    }

    return (b.contentLength ?? 0) - (a.contentLength ?? 0) || a.index - b.index;
  }

  private async orderImageCandidatesByProbe(
    candidates: string[],
    signal?: AbortSignal,
  ): Promise<ProbedImageCandidate[]> {
    throwIfAborted(signal);
    const probedCandidates = await Promise.all(
      candidates.map((url, index) => this.probeImageCandidate(url, index, signal)),
    );

    return [...probedCandidates].sort((a, b) => this.compareProbedImageCandidates(a, b));
  }

  private async probeImageCandidate(url: string, index: number, signal?: AbortSignal): Promise<ProbedImageCandidate> {
    throwIfAborted(signal);
    if (this.hostCooldown.shouldSkipUrl(url)) {
      return createFailedProbeCandidate(url, index);
    }

    try {
      const result = await this.networkClient.probe(url, { signal, captureImageSize: true });
      if (!result.ok) {
        this.hostCooldown.recordFailure(url, `HTTP ${result.status}`, result.status);
      }
      return { ...result, index, url };
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      const message = toErrorMessage(error);
      this.hostCooldown.recordFailure(url, message);
      return createFailedProbeCandidate(url, index);
    }
  }
}
