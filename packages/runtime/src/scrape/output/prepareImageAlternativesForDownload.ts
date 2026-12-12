import type { CrawlerData } from "@mdcz/shared/types";
import type { ImageAlternatives, SourceMap } from "../aggregation";
import { buildDmmAwsImageCandidates } from "../utils/dmmImage";

// Full-resolution DMM images exist only on the awsimgsrc mirror, and the aggregated winner is often a non-DMM site,
// so every DMM URL any site reported gets its mirrors; the downloader probes them all and keeps the largest.
const withDmmMirrors = (rawNumber: string, primaryUrl: string | undefined, alternatives: string[] = []): string[] => [
  ...(primaryUrl ? buildDmmAwsImageCandidates(primaryUrl, rawNumber) : []),
  ...alternatives.flatMap((url) => [url, ...buildDmmAwsImageCandidates(url, rawNumber)]),
];

export const prepareImageAlternativesForDownload = (
  data: Pick<CrawlerData, "number" | "thumb_url" | "poster_url">,
  imageAlternatives: Partial<ImageAlternatives> = {},
  sources?: Pick<SourceMap, "scene_images">,
): Partial<ImageAlternatives> => ({
  thumb_url: withDmmMirrors(data.number, data.thumb_url, imageAlternatives.thumb_url),
  poster_url: withDmmMirrors(data.number, data.poster_url, imageAlternatives.poster_url),
  scene_images: (imageAlternatives.scene_images ?? []).map((urls) => [...urls]),
  scene_images_source: imageAlternatives.scene_images_source ?? sources?.scene_images,
  scene_image_sources: [...(imageAlternatives.scene_image_sources ?? [])],
});
