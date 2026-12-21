import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Configuration } from "@mdcz/shared/config";
import {
  POSTER_BADGE_DEFAULTS,
  type PosterBadgeItem,
  type PosterBadgeLook,
  posterBadgeColor,
  posterBadgeLabel,
} from "@mdcz/shared/posterBadges";
import type {
  CrawlerData,
  FileInfo,
  ImageRecord,
  NfoLocalState,
  PosterRebuild,
  PosterRecord,
  VideoMeta,
} from "@mdcz/shared/types";
import sharp from "sharp";
import { buildMovieTags, normalizeNfoLocalState } from "../maintenance/movieTags";
import type { ImageDimensions } from "./utils/image";
import { classifyMovie, type MovieClassification } from "./utils/movieClassification";

interface MovieFacts {
  data: CrawlerData;
  fileInfo: FileInfo;
  classification: MovieClassification;
  tags: ReadonlySet<string>;
  /** Genres and tags, compared ignoring case and full-width forms. */
  words: ReadonlySet<string>;
  width?: number;
  durationSeconds?: number;
}

const RESOLUTION_WIDTHS = { fullHd: [1920, 3840], fourK: [3840, 7680], eightK: [7680, Number.POSITIVE_INFINITY] };
const RESOLUTION_FILE_NAME_TOKENS = { fullHd: ["1080P"], fourK: ["4K", "2160P"], eightK: ["8K"] };
const LOW_QUALITY_MAX_WIDTH = 1280;
const LOW_QUALITY_MAX_HEIGHT = 720;
const SUBTITLE_TAGS = ["中文字幕", "字幕", "中字"];
const LOOK_STAMPS: Record<PosterBadgeLook, string> = { arrow: "drawn", image: "images", pill: "pill", tag: "tag" };

const normalizeWord = (word: string): string => word.normalize("NFKC").trim().toLowerCase();

const positive = (value: unknown): number | undefined => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : undefined;
};

/** The video's size and length as its NFO records them; maintenance never opens the video, so both paths read this. */
const recordedVideoMeta = (
  fileinfo: Record<string, unknown> | undefined,
): Pick<VideoMeta, "width" | "durationSeconds"> | undefined => {
  const streams = fileinfo?.streamdetails as Record<string, unknown> | undefined;
  const video = [streams?.video].flat()[0] as Record<string, unknown> | undefined;
  if (!video) return undefined;
  return {
    width: positive(video.width),
    durationSeconds: positive(video.durationinseconds),
  };
};

const matches = (item: PosterBadgeItem, facts: MovieFacts): boolean => {
  const { classification, tags, width } = facts;
  switch (item.condition) {
    case "subtitle":
      return SUBTITLE_TAGS.some((tag) => tags.has(tag));
    case "censored":
      return !classification.uncensored && !classification.umr && !classification.leak;
    case "umr":
      return tags.has("破解");
    case "leak":
      return tags.has("流出");
    case "uncensored":
      return tags.has("无码");
    case "fullHd":
    case "fourK":
    case "eightK": {
      // VR frames are wide and short, so the width decides; a video never measured falls back to its file name.
      if (width === undefined)
        return RESOLUTION_FILE_NAME_TOKENS[item.condition].includes(
          facts.fileInfo.resolution?.trim().toUpperCase() ?? "",
        );
      const [min, max] = RESOLUTION_WIDTHS[item.condition];
      return width >= min && width < max;
    }
    case "lowQuality": {
      if (width !== undefined) return width < LOW_QUALITY_MAX_WIDTH;
      const height = /^(\d{3,4})P$/u.exec(facts.fileInfo.resolution?.trim().toUpperCase() ?? "");
      return height !== null && Number(height[1]) < LOW_QUALITY_MAX_HEIGHT;
    }
    case "duration":
      return facts.durationSeconds !== undefined && facts.durationSeconds >= item.hours * 3600;
    case "rating":
      return facts.data.rating !== undefined && facts.data.rating >= item.rating;
    case "part":
      return facts.fileInfo.part !== undefined;
    case "tag":
      return item.words.some((word) => facts.words.has(normalizeWord(word)));
  }
};

const BADGE_SWITCHES = { poster: "tagBadges", landscape: "landscapeBadges" } as const;
export type BadgedImage = keyof typeof BADGE_SWITCHES;

/**
 * The badges one of a movie's images should carry now, and a stamp of everything that decides how they look. The
 * measured size and length count only where the NFO records them, so a scrape and a later maintenance write decide alike.
 */
export const resolveBadgeStamp = (
  image: BadgedImage,
  data: CrawlerData,
  fileInfo: FileInfo,
  localState: NfoLocalState | undefined,
  download: Configuration["download"],
  videoMeta?: VideoMeta,
): { badges: PosterBadgeItem[]; stamp: string } => {
  if (!download[BADGE_SWITCHES[image]]) return { badges: [], stamp: "" };
  const ignoreFileinfo = download.nfoIgnoreFields.includes("fileinfo");
  const ignoreRuntime = download.nfoIgnoreFields.includes("runtime");
  const recorded = ignoreFileinfo ? undefined : recordedVideoMeta(localState?.fileinfo);
  const normalizedLocalState = normalizeNfoLocalState(localState);
  const tags = new Set(buildMovieTags(data, fileInfo, localState));
  const facts: MovieFacts = {
    data,
    fileInfo,
    classification: classifyMovie(fileInfo, data, normalizedLocalState),
    tags,
    words: new Set([...data.genres, ...tags].map(normalizeWord)),
    width: ignoreFileinfo ? undefined : (videoMeta?.width ?? recorded?.width),
    durationSeconds:
      (!ignoreFileinfo || !ignoreRuntime ? videoMeta?.durationSeconds : undefined) ??
      recorded?.durationSeconds ??
      data.durationSeconds,
  };
  const badges = download.tagBadgeItems.filter((item) => posterBadgeLabel(item) && matches(item, facts));
  if (badges.length === 0) return { badges, stamp: "" };

  const corners = badges.map((badge) => badge.corner);
  const restyled = badges.some(
    (badge) =>
      posterBadgeLabel(badge) !== POSTER_BADGE_DEFAULTS[badge.condition].text ||
      posterBadgeColor(badge) !== POSTER_BADGE_DEFAULTS[badge.condition].color,
  );
  const stamp = [
    badges.map((badge) => badge.condition).join(","),
    // One shared corner is stamped once, as 0.23 stamped every poster; those posters keep their badges.
    new Set(corners).size === 1 ? corners[0] : corners.join(","),
    download.tagBadgeSizePercent,
    download.tagBadgeOpacity,
    download.tagBadgeInsetPercent,
    LOOK_STAMPS[download.tagBadgeLook],
    // 0.24 drew every badge in its default text and colour, so only a restyled badge adds to the stamp.
    ...(restyled ? [JSON.stringify(badges.map((badge) => [posterBadgeLabel(badge), posterBadgeColor(badge)]))] : []),
  ].join("|");
  return { badges, stamp };
};

export const hashImageFile = async (path: string): Promise<string> =>
  createHash("sha256")
    .update(await readFile(path))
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
  if (record) return (await hashImageFile(posterPath)) === record.sha256 ? "redraw" : "kept";
  const [current, rebuilt] = await Promise.all([sharp(posterPath).metadata(), rebuildSize()]);
  return rebuilt && rebuilt.width === current.width && rebuilt.height === current.height ? "redraw" : "kept";
};

export interface LandscapeSources {
  /** What the image is cut from: the thumb, or without one the fanart, which media servers show in its place. */
  cover?: string;
  /** The movie's landscape image on disk, whoever made it. */
  current?: string;
  record?: ImageRecord;
}

/**
 * What a write does with the movie's landscape image: draws it with these badges, or with none removes it. Only a file
 * MDCz made is redrawn or removed; one that another tool or a person made stays as it is.
 */
export const planLandscapeImage = async (
  data: CrawlerData,
  fileInfo: FileInfo,
  localState: NfoLocalState | undefined,
  download: Configuration["download"],
  { cover, current, record }: LandscapeSources,
  videoMeta?: VideoMeta,
): Promise<{ badges: PosterBadgeItem[]; stamp: string } | undefined> => {
  if (current && (current === cover || !record || (await hashImageFile(current)) !== record.sha256)) return undefined;
  const { badges, stamp } = resolveBadgeStamp("landscape", data, fileInfo, localState, download, videoMeta);
  if (badges.length === 0) return current ? { badges, stamp } : undefined;
  if (!cover) return undefined;
  const drawn = `${stamp}|${await hashImageFile(cover)}`;
  return current && record?.stamp === drawn ? undefined : { badges, stamp: drawn };
};
