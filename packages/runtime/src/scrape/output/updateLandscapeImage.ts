import { toErrorMessage } from "@mdcz/shared/error";
import type { DownloadedAssets } from "@mdcz/shared/types";
import { PosterWatermarkService } from "../PosterWatermarkService";
import { hashImageFile, type LandscapeSources, planLandscapeImage } from "../posterBadges";
import { throwIfAborted } from "../utils/abort";
import type { BadgeOutputInput } from "./applyPosterTagBadges";

export interface LandscapeOutput extends LandscapeSources {
  /** Where to draw it in the staging directory, asked for only when there is something to draw. */
  stagedPath(): Promise<string>;
}

/** Badges for the landscape cards of media servers, on an image of their own so the cover stays clean. */
export const updateLandscapeImage = async (
  input: BadgeOutputInput & { landscape: LandscapeOutput },
): Promise<DownloadedAssets> => {
  const { assets, landscape } = input;
  const { cover, current, record } = landscape;
  const kept = { ...assets, landscapeRecord: current ? record : undefined };
  try {
    const plan = await planLandscapeImage(
      input.crawlerData,
      input.fileInfo,
      input.localState,
      input.config.download,
      landscape,
      input.videoMeta,
    );
    if (!plan) return kept;
    if (!cover || plan.badges.length === 0) return { ...assets, staleLandscape: current };
    throwIfAborted(input.signal);
    input.signalService?.showLogText(`[${input.fileInfo.number}] Drawing the landscape image...`);
    const path = await landscape.stagedPath();
    await new PosterWatermarkService({ dataDir: input.dataDir }).drawLandscape(
      cover,
      path,
      plan.badges,
      input.config.download,
      (message) => input.logger.warn(message),
    );
    return {
      ...assets,
      landscape: path,
      downloaded: [...assets.downloaded, path],
      landscapeRecord: { stamp: plan.stamp, sha256: await hashImageFile(path) },
      staleLandscape: current,
    };
  } catch (error) {
    throwIfAborted(input.signal);
    input.logger.warn(`[${input.fileInfo.number}] Failed to draw the landscape image: ${toErrorMessage(error)}`);
    return kept;
  }
};
