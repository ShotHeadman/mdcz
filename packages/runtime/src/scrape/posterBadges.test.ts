import { defaultConfiguration } from "@mdcz/shared/config";
import { Website } from "@mdcz/shared/enums";
import {
  DEFAULT_POSTER_BADGE_ITEMS,
  newPosterBadgeItem,
  type PosterBadgeCondition,
  type PosterBadgeItem,
} from "@mdcz/shared/posterBadges";
import type { CrawlerData, FileInfo, NfoLocalState, VideoMeta } from "@mdcz/shared/types";
import { describe, expect, it } from "vitest";
import { type BadgedImage, resolveBadgeStamp } from "./posterBadges";

const createCrawlerData = (overrides: Partial<CrawlerData> = {}): CrawlerData => ({
  title: "Sample",
  number: "ABC-123",
  actors: [],
  genres: [],
  scene_images: [],
  website: Website.DMM,
  ...overrides,
});

const createFileInfo = (overrides: Partial<FileInfo> = {}): FileInfo => ({
  filePath: "/tmp/ABC-123.mp4",
  fileName: "ABC-123.mp4",
  extension: ".mp4",
  number: "ABC-123",
  isSubtitled: false,
  ...overrides,
});

const allConditions = (): PosterBadgeItem[] => [
  ...(
    ["subtitle", "censored", "umr", "leak", "uncensored", "fullHd", "fourK", "eightK", "lowQuality", "part"] as const
  ).map((condition) => newPosterBadgeItem(condition, "topLeft")),
  { condition: "duration", corner: "topLeft", hours: 4 },
  { condition: "rating", corner: "topLeft", rating: 4.5 },
  { condition: "tag", corner: "topLeft", words: ["ｖｒ", "BEST"] },
];

const resolve = (
  input: {
    image?: BadgedImage;
    data?: Partial<CrawlerData>;
    fileInfo?: Partial<FileInfo>;
    localState?: NfoLocalState;
    videoMeta?: VideoMeta;
    download?: Partial<typeof defaultConfiguration.download>;
  } = {},
) =>
  resolveBadgeStamp(
    input.image ?? "poster",
    createCrawlerData(input.data),
    createFileInfo(input.fileInfo),
    input.localState,
    { ...defaultConfiguration.download, tagBadges: true, tagBadgeItems: allConditions(), ...input.download },
    input.videoMeta,
  );

const recorded = (width: number, durationinseconds: number): NfoLocalState => ({
  fileinfo: { streamdetails: { video: { width, height: width / 2, durationinseconds } } },
});

describe("resolveBadgeStamp", () => {
  it.each<[string, Parameters<typeof resolve>[0], PosterBadgeCondition[]]>([
    [
      "a subtitled censored file named 4K",
      { fileInfo: { isSubtitled: true, subtitleTag: "中文字幕", resolution: " 2160p " } },
      ["subtitle", "censored", "fourK"],
    ],
    ["a local UMR choice, without also counting as censored", { localState: { uncensoredChoice: "umr" } }, ["umr"]],
    ["a leak genre", { data: { genres: ["流出"] } }, ["leak"]],
    ["an uncensored number", { data: { number: "FC2-12345" } }, ["uncensored"]],
    // VR frames are wide and short: the measured width, not the file name or the height, decides.
    [
      "a measured VR video named 1080P",
      { fileInfo: { resolution: "1080P" }, videoMeta: { width: 3840, height: 1920 } },
      ["censored", "fourK"],
    ],
    ["a measured width under 1280", { videoMeta: { width: 960, height: 540 } }, ["censored", "lowQuality"]],
    [
      "measurements while the NFO leaves out fileinfo",
      {
        fileInfo: { resolution: "8K" },
        videoMeta: { width: 960, durationSeconds: 5 * 3600 },
        download: { nfoIgnoreFields: ["fileinfo"] },
      },
      ["censored", "eightK", "duration"],
    ],
    [
      "the size and length the NFO records",
      { videoMeta: { width: 1920 }, localState: recorded(960, 4 * 3600) },
      ["censored", "fullHd", "duration"],
    ],
    [
      "a low-resolution file name while both fileinfo and runtime are ignored",
      {
        fileInfo: { resolution: "480P" },
        videoMeta: { width: 1920, durationSeconds: 5 * 3600 },
        data: { durationSeconds: 3.5 * 3600 },
        download: { nfoIgnoreFields: ["fileinfo", "runtime"] },
      },
      ["censored", "lowQuality"],
    ],
    ["a rating at the threshold", { data: { rating: 4.5 } }, ["censored", "rating"]],
    ["a rating under the threshold", { data: { rating: 4.4 } }, ["censored"]],
    ["one part of a movie", { fileInfo: { part: { number: 1, suffix: "-CD1" } } }, ["censored", "part"]],
    // Words match whole genres or tags, ignoring case and full-width forms.
    ["a genre word in another form", { data: { genres: ["VR", "VR専用作品"] } }, ["censored", "tag"]],
    ["a word inside a longer genre", { data: { genres: ["BEST版"] } }, ["censored"]],
    ["a word among the NFO's own tags", { localState: { tags: ["best"] } }, ["censored", "tag"]],
  ])("matches %s", (_name, input, expected) => {
    expect(resolve(input).badges.map((badge) => badge.condition)).toEqual(expected);
  });

  it("stamps default badges as 0.24 did and adds to the stamp only for a restyled badge", () => {
    const stamp = (
      items: PosterBadgeItem[],
      download: Partial<typeof defaultConfiguration.download> = {},
      image?: BadgedImage,
    ) =>
      resolve({
        image,
        fileInfo: { isSubtitled: true, subtitleTag: "中文字幕", resolution: "4K" },
        localState: { uncensoredChoice: "leak" },
        download: { tagBadgeItems: items, ...download },
      }).stamp;

    expect(stamp(DEFAULT_POSTER_BADGE_ITEMS)).toBe("subtitle,leak,fourK|topLeft,topRight,bottomRight|100|100|3|drawn");
    expect(stamp(DEFAULT_POSTER_BADGE_ITEMS, { tagBadgeLook: "image" })).toBe(
      "subtitle,leak,fourK|topLeft,topRight,bottomRight|100|100|3|images",
    );
    // An unmatched row never changes the stamp, however it is styled.
    expect(stamp([...DEFAULT_POSTER_BADGE_ITEMS, { condition: "eightK", corner: "topLeft", text: "8K+" }])).toBe(
      stamp(DEFAULT_POSTER_BADGE_ITEMS),
    );
    // Picking a badge's own default colour is no restyle.
    expect(stamp([{ condition: "subtitle", corner: "topLeft", color: "#f04a3a" }])).toBe(
      "subtitle|topLeft|100|100|3|drawn",
    );
    expect(stamp([{ condition: "subtitle", corner: "topLeft", text: "CH" }])).toBe(
      'subtitle|topLeft|100|100|3|drawn|[["CH","#F04A3A"]]',
    );
    // Each image has a switch of its own, and both carry the same badges.
    expect(stamp(DEFAULT_POSTER_BADGE_ITEMS, { tagBadges: false, landscapeBadges: true })).toBe("");
    expect(stamp(DEFAULT_POSTER_BADGE_ITEMS, { tagBadges: false, landscapeBadges: true }, "landscape")).toBe(
      stamp(DEFAULT_POSTER_BADGE_ITEMS),
    );
    expect(stamp(DEFAULT_POSTER_BADGE_ITEMS, {}, "landscape")).toBe("");
  });
});
