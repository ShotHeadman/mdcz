import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Configuration } from "@mdcz/shared/config";
import {
  POSTER_TAG_BADGE_COLORS,
  POSTER_TAG_BADGE_TYPE_OPTIONS,
  type PosterTagBadgeType,
} from "@mdcz/shared/posterBadges";
import type { CrawlerData, FileInfo, NfoLocalState, PosterRebuild, PosterRecord } from "@mdcz/shared/types";
import sharp from "sharp";
import { buildMovieTags, normalizeNfoLocalState } from "../maintenance/movieTags";
import type { ImageDimensions } from "./utils/image";
import { classifyMovie, type MovieClassification } from "./utils/movieClassification";

export interface PosterBadgeDefinition {
  id: PosterTagBadgeType;
  label: string;
  colorStart: string;
  colorEnd: string;
  accentColor: string;
}

interface PosterBadgeMatchContext {
  classification: MovieClassification | undefined;
  fileInfo: FileInfo | undefined;
  tags: ReadonlySet<string>;
}
const matchesResolution = (fileInfo: FileInfo | undefined, candidates: readonly string[]): boolean => {
  const resolution = fileInfo?.resolution?.trim().toUpperCase();
  if (!resolution) {
    return false;
  }

  return candidates.includes(resolution);
};

const POSTER_BADGE_DEFINITIONS: Array<
  PosterBadgeDefinition & { matches: (context: PosterBadgeMatchContext) => boolean }
> = [
  {
    id: "subtitle",
    label: "中字",
    ...POSTER_TAG_BADGE_COLORS.subtitle,
    matches: ({ tags }) => ["中文字幕", "字幕", "中字"].some((candidate) => tags.has(candidate)),
  },
  {
    id: "censored",
    label: "有码",
    ...POSTER_TAG_BADGE_COLORS.censored,
    matches: ({ classification, fileInfo }) =>
      fileInfo !== undefined &&
      classification !== undefined &&
      !classification.uncensored &&
      !classification.umr &&
      !classification.leak,
  },
  {
    id: "umr",
    label: "破解",
    ...POSTER_TAG_BADGE_COLORS.umr,
    matches: ({ tags }) => tags.has("破解"),
  },
  {
    id: "leak",
    label: "流出",
    ...POSTER_TAG_BADGE_COLORS.leak,
    matches: ({ tags }) => tags.has("流出"),
  },
  {
    id: "uncensored",
    label: "无码",
    ...POSTER_TAG_BADGE_COLORS.uncensored,
    matches: ({ tags }) => tags.has("无码"),
  },
  {
    id: "fullHd",
    label: "1080P",
    ...POSTER_TAG_BADGE_COLORS.fullHd,
    matches: ({ fileInfo }) => matchesResolution(fileInfo, ["1080P"]),
  },
  {
    id: "fourK",
    label: "4K",
    ...POSTER_TAG_BADGE_COLORS.fourK,
    matches: ({ fileInfo }) => matchesResolution(fileInfo, ["4K", "2160P"]),
  },
  {
    id: "eightK",
    label: "8K",
    ...POSTER_TAG_BADGE_COLORS.eightK,
    matches: ({ fileInfo }) => matchesResolution(fileInfo, ["8K"]),
  },
];

const toBadgeDefinition = ({ matches: _matches, ...definition }: (typeof POSTER_BADGE_DEFINITIONS)[number]) =>
  definition;

export const listPosterBadgeDefinitions = (types: readonly PosterTagBadgeType[]): PosterBadgeDefinition[] =>
  POSTER_BADGE_DEFINITIONS.filter(({ id }) => types.includes(id)).map(toBadgeDefinition);

export const resolvePosterBadgeDefinitions = (
  data: CrawlerData,
  fileInfo: FileInfo | undefined,
  localState: NfoLocalState | undefined,
  enabledTypes: readonly PosterTagBadgeType[] = POSTER_TAG_BADGE_TYPE_OPTIONS,
): PosterBadgeDefinition[] => {
  const tags = new Set(buildMovieTags(data, fileInfo, localState));
  const enabledTypeSet = new Set(enabledTypes);
  const normalizedLocalState = normalizeNfoLocalState(localState);
  const classification = fileInfo ? classifyMovie(fileInfo, data, normalizedLocalState) : undefined;

  return POSTER_BADGE_DEFINITIONS.filter(
    (definition) => enabledTypeSet.has(definition.id) && definition.matches({ tags, fileInfo, classification }),
  ).map(toBadgeDefinition);
};

export const listDrawnBadgeTypes = (corners: Configuration["download"]["tagBadgeCorners"]): PosterTagBadgeType[] =>
  POSTER_TAG_BADGE_TYPE_OPTIONS.filter((type) => corners[type] !== "off");

/** The badges a poster should carry now, and a stamp of everything that decides how they look. */
export const resolvePosterBadgeStamp = (
  data: CrawlerData,
  fileInfo: FileInfo | undefined,
  localState: NfoLocalState | undefined,
  download: Configuration["download"],
): { badges: PosterBadgeDefinition[]; stamp: string } => {
  const badges = download.tagBadges
    ? resolvePosterBadgeDefinitions(data, fileInfo, localState, listDrawnBadgeTypes(download.tagBadgeCorners))
    : [];
  const corners = badges.map((badge) => download.tagBadgeCorners[badge.id]);
  const stamp = badges.length
    ? [
        badges.map((badge) => badge.id).join(","),
        // One shared corner is stamped once, as 0.23 stamped every poster; those posters keep their badges.
        new Set(corners).size === 1 ? corners[0] : corners.join(","),
        download.tagBadgeSizePercent,
        download.tagBadgeOpacity,
        download.tagBadgeInsetPercent,
        download.tagBadgeImageOverrides ? "images" : "drawn",
      ].join("|")
    : "";
  return { badges, stamp };
};

export const hashPosterFile = async (posterPath: string): Promise<string> =>
  createHash("sha256")
    .update(await readFile(posterPath))
    .digest("hex");

/**
 * What a write does with a poster whose badges are out of date. MDCz rebuilds only a poster it can tell is its own: the
 * file still has the hash it was written with, or it has no record and its rebuild comes out at exactly its size, which
 * holds for a poster MDCz made because MDCz never resizes one. A poster with no record that shouldn't carry badges is
 * left alone, since nothing says whether it carries any.
 */
export const decidePosterRebuild = async (
  posterPath: string,
  record: PosterRecord | undefined,
  stamp: string,
  rebuildSize: () => Promise<ImageDimensions | undefined>,
): Promise<PosterRebuild | undefined> => {
  if (record ? record.stamp === stamp : stamp === "") return undefined;
  if (record) return (await hashPosterFile(posterPath)) === record.sha256 ? "redraw" : "kept";
  const [current, rebuilt] = await Promise.all([sharp(posterPath).metadata(), rebuildSize()]);
  return rebuilt && rebuilt.width === current.width && rebuilt.height === current.height ? "redraw" : "kept";
};
