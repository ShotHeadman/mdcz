import { z } from "zod";

/** The badges 0.24 drew, in its order; as conditions they keep their names. */
export const POSTER_BADGE_TYPES_0_24 = [
  "subtitle",
  "censored",
  "umr",
  "leak",
  "uncensored",
  "fullHd",
  "fourK",
  "eightK",
] as const;

/** What a badge row checks a movie for. */
export const POSTER_BADGE_CONDITIONS = [
  ...POSTER_BADGE_TYPES_0_24,
  "lowQuality",
  "duration",
  "rating",
  "part",
  "tag",
] as const;

export type PosterBadgeCondition = (typeof POSTER_BADGE_CONDITIONS)[number];

export const POSTER_BADGE_CORNERS = ["topLeft", "topRight", "bottomLeft", "bottomRight"] as const;

export type PosterBadgeCorner = (typeof POSTER_BADGE_CORNERS)[number];

export const POSTER_BADGE_LOOKS = ["arrow", "pill", "tag", "image"] as const;

export type PosterBadgeLook = (typeof POSTER_BADGE_LOOKS)[number];

/** The text and colour of a row that sets none; a tag row's text is its first word. */
export const POSTER_BADGE_DEFAULTS: Record<PosterBadgeCondition, { text: string; color: string }> = {
  subtitle: { text: "中字", color: "#F04A3A" },
  censored: { text: "有码", color: "#0F766E" },
  umr: { text: "破解", color: "#E77A0C" },
  leak: { text: "流出", color: "#2B6CB0" },
  uncensored: { text: "无码", color: "#505B67" },
  fullHd: { text: "1080P", color: "#6D28D9" },
  fourK: { text: "4K", color: "#166534" },
  eightK: { text: "8K", color: "#7C2D12" },
  lowQuality: { text: "低清", color: "#6B7280" },
  duration: { text: "长片", color: "#0E7490" },
  rating: { text: "高分", color: "#CA8A04" },
  part: { text: "分段", color: "#475569" },
  tag: { text: "", color: "#7C3AED" },
};

export const POSTER_BADGE_IMAGE_EXTENSIONS = ["png", "webp", "jpg", "jpeg"] as const;

const VALUE_CONDITIONS = ["duration", "rating", "tag"] as const;
const PLAIN_CONDITIONS = POSTER_BADGE_CONDITIONS.filter(
  (condition): condition is Exclude<PosterBadgeCondition, (typeof VALUE_CONDITIONS)[number]> =>
    !(VALUE_CONDITIONS as readonly string[]).includes(condition),
);

const itemLook = {
  corner: z.enum(POSTER_BADGE_CORNERS),
  text: z
    .string()
    .trim()
    .max(12)
    .transform((value) => value || undefined)
    .optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/u)
    .optional(),
};

export const posterBadgeItemSchema = z.discriminatedUnion("condition", [
  z.object({ condition: z.enum(PLAIN_CONDITIONS), ...itemLook }),
  z.object({ condition: z.literal("duration"), hours: z.number().min(0.5).max(12).default(4), ...itemLook }),
  z.object({ condition: z.literal("rating"), rating: z.number().min(0.1).max(5).default(4.5), ...itemLook }),
  // A row without words matches nothing, so a new row can be saved before its first word is typed.
  z.object({
    condition: z.literal("tag"),
    words: z.array(z.string().trim().min(1).max(40)).default([]),
    ...itemLook,
  }),
]);

export type PosterBadgeItem = z.infer<typeof posterBadgeItemSchema>;
export type PosterBadgeItemInput = z.input<typeof posterBadgeItemSchema>;

export const DEFAULT_POSTER_BADGE_ITEMS: PosterBadgeItem[] = [
  { condition: "subtitle", corner: "topLeft" },
  { condition: "umr", corner: "topRight" },
  { condition: "leak", corner: "topRight" },
  { condition: "uncensored", corner: "topRight" },
  { condition: "fourK", corner: "bottomRight" },
  { condition: "eightK", corner: "bottomRight" },
];

/** A new row of the condition, with its value set to the condition's default. */
export const newPosterBadgeItem = (condition: PosterBadgeCondition, corner: PosterBadgeCorner): PosterBadgeItem =>
  posterBadgeItemSchema.parse({ condition, corner });

/** The text a row draws; empty only for a tag row with no text and no words yet. */
export const posterBadgeLabel = (item: PosterBadgeItem): string =>
  item.text?.trim() || (item.condition === "tag" ? (item.words[0] ?? "") : POSTER_BADGE_DEFAULTS[item.condition].text);

export const posterBadgeColor = (item: PosterBadgeItem): string =>
  (item.color ?? POSTER_BADGE_DEFAULTS[item.condition].color).toUpperCase();

/** Image files a row takes from the badge folder: named after its text, or for a 0.24 badge with default text also its old name. */
export const posterBadgeImageNames = (item: PosterBadgeItem): string[] => {
  const names = new Set([posterBadgeLabel(item)]);
  if (!item.text && (POSTER_BADGE_TYPES_0_24 as readonly string[]).includes(item.condition)) names.add(item.condition);
  names.delete("");
  return [...names].flatMap((name) => POSTER_BADGE_IMAGE_EXTENSIONS.map((extension) => `${name}.${extension}`));
};
