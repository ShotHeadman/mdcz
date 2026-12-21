import type { Configuration } from "@mdcz/shared/config";
import { toErrorMessage } from "@mdcz/shared/error";
import type { CrawlerData, DownloadedAssets, FileInfo, NfoLocalState, VideoMeta } from "@mdcz/shared/types";
import type { RuntimeScrapeSignalService } from "../FileScraper";
import { PosterWatermarkService } from "../PosterWatermarkService";
import { hashImageFile, resolveBadgeStamp } from "../posterBadges";
import { throwIfAborted } from "../utils/abort";

export interface BadgeOutputInput {
  assets: DownloadedAssets;
  config: Pick<Configuration, "download">;
  crawlerData: CrawlerData;
  dataDir: string;
  fileInfo: FileInfo;
  localState?: NfoLocalState;
  logger: { warn(message: string): void };
  signal?: AbortSignal;
  signalService?: Pick<RuntimeScrapeSignalService, "showLogText">;
  /** What a scrape measured; maintenance leaves it out and the NFO's record stands in. */
  videoMeta?: VideoMeta;
}

/** Badges go only on a poster this run produced, so they never stack; the record says what the file carries. */
export const applyPosterTagBadgesIfNeeded = async (
  input: BadgeOutputInput & { watermarkService?: Pick<PosterWatermarkService, "applyTagBadges"> },
): Promise<DownloadedAssets> => {
  const posterPath = input.assets.poster;
  if (!posterPath || !input.assets.downloaded.includes(posterPath)) {
    return input.assets;
  }

  const { badges, stamp } = resolveBadgeStamp(
    "poster",
    input.crawlerData,
    input.fileInfo,
    input.localState,
    input.config.download,
    input.videoMeta,
  );
  let drawn = "";
  if (badges.length > 0) {
    throwIfAborted(input.signal);
    input.signalService?.showLogText(`[${input.fileInfo.number}] Applying poster tag badges...`);

    try {
      const watermarkService = input.watermarkService ?? new PosterWatermarkService({ dataDir: input.dataDir });
      await watermarkService.applyTagBadges(posterPath, badges, input.config.download, (message) =>
        input.logger.warn(message),
      );
      drawn = stamp;
    } catch (error) {
      input.logger.warn(`Failed to apply poster tag badges for ${posterPath}: ${toErrorMessage(error)}`);
    }

    throwIfAborted(input.signal);
  }

  return { ...input.assets, posterRecord: { stamp: drawn, sha256: await hashImageFile(posterPath) } };
};
