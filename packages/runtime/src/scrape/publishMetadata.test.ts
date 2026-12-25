import { configurationSchema } from "@mdcz/shared/config";
import { TranslateEngine, Website } from "@mdcz/shared/enums";
import type { CrawlerData, NfoLocalState } from "@mdcz/shared/types";
import { describe, expect, it, vi } from "vitest";
import { NetworkClient } from "../network";
import { publishMetadata } from "./publishMetadata";
import { TranslateService } from "./TranslateService";

const movie = (overrides: Partial<CrawlerData>): CrawlerData => ({
  title: "Source Title",
  number: "ABC-123",
  actors: ["Actor A"],
  genres: [],
  scene_images: [],
  website: Website.DMM,
  ...overrides,
});

const config = (enableTranslation: boolean) =>
  configurationSchema.parse({ translate: { engine: TranslateEngine.GOOGLE, enableTranslation } });

describe("publishMetadata", () => {
  it.each([
    {
      name: "keeps an existing translation, whoever wrote it, and the measured runtime while the source is unchanged",
      merged: movie({ plot: "Source Plot", durationSeconds: 7380 }),
      published: movie({ title_zh: "外部译名", plot: "Source Plot", plot_zh: "外部简介", durationSeconds: 7377 }),
      expected: { title: "Source Title", title_zh: "外部译名", plot_zh: "外部简介", durationSeconds: 7377 },
      translated: [],
    },
    {
      name: "translates a changed source",
      merged: movie({ title: "New Title" }),
      published: movie({ title_zh: "旧译名" }),
      expected: { title: "New Title", title_zh: "译:New Title" },
      translated: ["New Title"],
    },
    {
      name: "keeps fields locked in the media server",
      merged: movie({ title: "New Title", actors: ["Actor B"], rating: 5, plot: "Site plot" }),
      published: movie({ title_zh: "手改译名", actors: ["Actor A"], rating: 3.55 }),
      localState: { lockedFields: ["name", "Cast", "CommunityRating", "Overview"] },
      expected: { title: "Source Title", title_zh: "手改译名", actors: ["Actor A"], rating: 3.55, plot: undefined },
      translated: [],
    },
    {
      name: "keeps fields edited since publishing when scraping",
      merged: movie({ title: "New Title", genres: ["Site"] }),
      published: movie({ title_zh: "手改标题", genres: ["User"] }),
      localState: { edits: { title: "edited", genre: "edited" } },
      keepEdits: true,
      expected: { title: "Source Title", title_zh: "手改标题", genres: ["User"] },
      translated: [],
    },
    {
      name: "offers site values for edited fields, translating rather than reusing an edited title",
      merged: movie({ genres: ["Site"] }),
      published: movie({ title_zh: "手改标题", genres: ["User"] }),
      localState: { edits: { title: "edited", genre: "edited" } },
      keepEdits: false,
      expected: { title: "Source Title", title_zh: "译:Source Title", genres: ["译:Site"] },
      translated: ["Source Title"],
    },
    {
      name: "re-merges with the genres already in the NFO instead of translating the sites' again",
      merged: movie({ genres: ["Site"] }),
      published: movie({ title_zh: "译名", genres: ["已译"] }),
      keepPublishedGenres: true,
      expected: { genres: ["已译"] },
      translated: [],
    },
    {
      name: "keeps the published title with its translation when translating the changed one fails",
      merged: movie({ title: "New Title", plot: "New Plot" }),
      published: movie({ title_zh: "旧译名" }),
      failing: true,
      expected: { title: "Source Title", title_zh: "旧译名", plot: "New Plot", plot_zh: undefined },
      translated: ["New Title"],
    },
    {
      name: "publishes the source when it changed and translation is off",
      merged: movie({ title: "New Title" }),
      published: movie({ title_zh: "旧译名" }),
      enableTranslation: false,
      expected: { title: "New Title", title_zh: undefined },
      translated: [],
    },
  ] as Array<{
    name: string;
    merged: CrawlerData;
    published: CrawlerData;
    localState?: NfoLocalState;
    keepEdits?: boolean;
    keepPublishedGenres?: boolean;
    enableTranslation?: boolean;
    failing?: boolean;
    expected: Partial<CrawlerData>;
    translated: string[];
  }>)("$name", async ({
    merged,
    published,
    localState,
    keepEdits = true,
    keepPublishedGenres,
    enableTranslation = true,
    failing = false,
    expected,
    translated,
  }) => {
    const translateService = new TranslateService(new NetworkClient());
    const translateMetadata = vi.spyOn(translateService, "translateMetadata").mockImplementation(async (input) => ({
      title: failing || !input.title ? null : `译:${input.title}`,
      plot: failing || !input.plot ? null : `译:${input.plot}`,
      genres: input.genres.map((genre) => `译:${genre}`),
    }));

    const result = await publishMetadata({
      data: merged,
      published: { crawlerData: published, localState },
      keepEdits,
      keepPublishedGenres,
      configuration: config(enableTranslation),
      translateService,
    });

    expect(result.data).toMatchObject(expected);
    expect(Boolean(result.error)).toBe(failing);
    expect(translateMetadata.mock.calls.map(([input]) => input.title).filter(Boolean)).toEqual(translated);
  });
});
