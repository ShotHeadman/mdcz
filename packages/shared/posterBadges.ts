export const POSTER_TAG_BADGE_TYPE_OPTIONS = [
  "subtitle",
  "censored",
  "umr",
  "leak",
  "uncensored",
  "fullHd",
  "fourK",
  "eightK",
] as const;

export type PosterTagBadgeType = (typeof POSTER_TAG_BADGE_TYPE_OPTIONS)[number];

export const POSTER_TAG_BADGE_CORNERS = ["topLeft", "topRight", "bottomLeft", "bottomRight"] as const;

export type PosterTagBadgeCorner = (typeof POSTER_TAG_BADGE_CORNERS)[number];

/** The corner a badge is drawn in, or `off` for one that is never drawn. */
export const POSTER_TAG_BADGE_PLACEMENT_OPTIONS = ["off", ...POSTER_TAG_BADGE_CORNERS] as const;

export type PosterTagBadgePlacement = (typeof POSTER_TAG_BADGE_PLACEMENT_OPTIONS)[number];

export const DEFAULT_POSTER_TAG_BADGE_PLACEMENTS: Record<PosterTagBadgeType, PosterTagBadgePlacement> = {
  subtitle: "topLeft",
  censored: "off",
  umr: "topRight",
  leak: "topRight",
  uncensored: "topRight",
  fullHd: "off",
  fourK: "bottomRight",
  eightK: "bottomRight",
};

export const POSTER_TAG_BADGE_COLORS: Record<
  PosterTagBadgeType,
  { colorStart: string; colorEnd: string; accentColor: string }
> = {
  subtitle: { colorStart: "#F04A3A", colorEnd: "#B91C1C", accentColor: "#FFD5D0" },
  censored: { colorStart: "#0F766E", colorEnd: "#115E59", accentColor: "#CCFBF1" },
  umr: { colorStart: "#E77A0C", colorEnd: "#B45309", accentColor: "#FDE5C2" },
  leak: { colorStart: "#2B6CB0", colorEnd: "#1E3A5F", accentColor: "#D6E8FF" },
  uncensored: { colorStart: "#505B67", colorEnd: "#1F2937", accentColor: "#E5E7EB" },
  fullHd: { colorStart: "#6D28D9", colorEnd: "#5B21B6", accentColor: "#E9D5FF" },
  fourK: { colorStart: "#166534", colorEnd: "#14532D", accentColor: "#DCFCE7" },
  eightK: { colorStart: "#7C2D12", colorEnd: "#9A3412", accentColor: "#FFEDD5" },
};

export const POSTER_TAG_BADGE_ASPECT_WIDTH = 120;
export const POSTER_TAG_BADGE_ASPECT_HEIGHT = 60;
export const POSTER_TAG_BADGE_ASPECT_RATIO = POSTER_TAG_BADGE_ASPECT_WIDTH / POSTER_TAG_BADGE_ASPECT_HEIGHT;

export const POSTER_TAG_BADGE_IMAGE_EXTENSIONS = ["png", "webp", "jpg", "jpeg"] as const;

// Chinese basenames are accepted file names for user-supplied badge images, not display text.
export const POSTER_TAG_BADGE_IMAGE_FILENAMES: Record<PosterTagBadgeType, readonly string[]> = {
  subtitle: ["subtitle", "中字"],
  censored: ["censored", "有码"],
  umr: ["umr", "破解"],
  leak: ["leak", "流出"],
  uncensored: ["uncensored", "无码"],
  fullHd: ["fullHd", "1080P"],
  fourK: ["fourK", "4K"],
  eightK: ["eightK", "8K"],
};
