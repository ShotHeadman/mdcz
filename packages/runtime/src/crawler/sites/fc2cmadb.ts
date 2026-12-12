import { SiteError } from "@mdcz/runtime/network";
import { normalizeText, uniqueStrings } from "@mdcz/runtime/shared";
import { Website } from "@mdcz/shared/enums";
import type { CrawlerData } from "@mdcz/shared/types";
import type { CheerioAPI } from "cheerio";
import { z } from "zod";
import { parseDate } from "../base/parser";
import type { Context, SearchPageResolution } from "../base/types";
import type { CrawlerRegistration } from "../registration";
import { BaseFc2Crawler } from "./BaseFc2Crawler";
import { parseClockDurationToSeconds } from "./helpers";

const articleSchema = z.object({
  video_id: z.int().positive(),
  title: z.string().trim().min(1),
  writer: z.object({ name: z.string() }).nullish(),
  tags: z.array(z.object({ name: z.string() })).nullish(),
  release_date: z.string().nullish(),
  duration: z.string().nullish(),
  image_url: z.string().nullish(),
});

export class Fc2CmaDbCrawler extends BaseFc2Crawler {
  site(): Website {
    return Website.FC2CMADB;
  }

  protected async generateSearchUrl(context: Context): Promise<string | null> {
    return /^\d+$/u.test(context.number) ? `https://fc2cmadb.com/articles/${context.number}` : null;
  }

  protected async parseSearchPage(_context: Context, _$: CheerioAPI, searchUrl: string): Promise<SearchPageResolution> {
    return this.reuseSearchDocument(searchUrl);
  }

  protected async parseDetailPage(_context: Context, $: CheerioAPI): Promise<CrawlerData | null> {
    const raw = $('script[data-page="app"][type="application/json"]').first().text();
    if (!raw) return null;

    let page: { props?: { article?: unknown } };
    try {
      page = JSON.parse(raw);
    } catch (cause) {
      throw new SiteError("parse_error", "Invalid FC2CMADB page JSON", { cause });
    }
    const result = articleSchema.safeParse(page?.props?.article);
    if (!result.success) return null;

    const article = result.data;
    const cover = article.image_url || undefined;
    return this.buildFc2Data({
      number: String(article.video_id),
      title: normalizeText(article.title),
      studio: normalizeText(article.writer?.name),
      genres: uniqueStrings(article.tags?.map((tag) => tag.name) ?? []),
      releaseDate: parseDate(article.release_date),
      durationSeconds: parseClockDurationToSeconds(article.duration ?? undefined),
      thumbUrl: cover,
      posterUrl: cover,
    });
  }
}

export const crawlerRegistration: CrawlerRegistration = { site: Website.FC2CMADB, crawler: Fc2CmaDbCrawler };
