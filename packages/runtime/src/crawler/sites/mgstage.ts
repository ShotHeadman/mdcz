import { uniqueStrings } from "@mdcz/runtime/shared";
import { Website } from "@mdcz/shared/enums";
import { parseRating } from "@mdcz/shared/rating";
import type { CrawlerData } from "@mdcz/shared/types";
import type { CheerioAPI } from "cheerio";

import { BaseCrawler } from "../base/BaseCrawler";
import { extractText, parseDate } from "../base/parser";
import type { Context } from "../base/types";
import type { CrawlerRegistration } from "../registration";
import { extractByLabel, pickSearchResultDetailUrl, toAbsoluteUrl } from "./helpers";

const MGSTAGE_BASE_URL = "https://www.mgstage.com";

type CheerioInput = Parameters<CheerioAPI>[0];

export class MGStageCrawler extends BaseCrawler {
  static readonly numberPattern =
    /^(?:\d{3}[A-Z]+|SIRO|LUXU|GANA|ARA|MAAN|SCUTE|S-CUTE|SPAY|KIRAY|NAMA|MIUM|ABF|ABP|ABW|ABS|CHN|ENF|ESK|MBM|MGT|PPT|RDT|TEM|TKT|YRH|FIV|SGA|KBI|NTR|NDY|STARS|SDDE|SDJS|SDAB)[-_]?\d+$/iu;
  site(): Website {
    return Website.MGSTAGE;
  }

  protected override buildHeaders(context: Context): Record<string, string> {
    return {
      ...super.buildHeaders(context),
      "accept-language": "ja-JP,ja;q=0.9",
      cookie: "adc=1",
    };
  }

  protected async generateSearchUrl(context: Context): Promise<string | null> {
    const number = context.number.trim();
    if (!number) {
      return null;
    }

    // MGStage search requires the numeric part to be 3-digit padded without extra leading zeros (e.g. 300MIUM-123).
    const match = number.match(/^(\d*[A-Z]+(?:-[A-Z]+)?)[-_]?0*(\d+)$/iu);
    const searchWord = match ? `${match[1].toUpperCase()}-${match[2].padStart(3, "0")}` : number;

    return `${MGSTAGE_BASE_URL}/search/cSearch.php?search_word=${encodeURIComponent(searchWord)}`;
  }

  protected async parseSearchPage(context: Context, $: CheerioAPI, _searchUrl: string): Promise<string | null> {
    const candidates = $("a[href*='/product/product_detail/']")
      .toArray()
      .map((element: CheerioInput) => $(element).attr("href"))
      .filter((href: string | undefined): href is string => Boolean(href));

    return pickSearchResultDetailUrl(MGSTAGE_BASE_URL, candidates, context.number);
  }

  protected async parseDetailPage(_context: Context, $: CheerioAPI, _detailUrl: string): Promise<CrawlerData | null> {
    const titleRaw = extractText($, "h1.tag") ?? extractText($, "title");
    if (!titleRaw) {
      return null;
    }

    const title = titleRaw.replace(/\s*-\s*MGS動画\s*$/u, "").trim();
    if (!title) {
      return null;
    }

    const number = extractByLabel($, "品番") ?? "";
    const releaseDate = parseDate(extractByLabel($, "配信開始日") ?? extractByLabel($, "発売日")) ?? undefined;
    const studio = extractByLabel($, "メーカー");
    const publisher = extractByLabel($, "レーベル") ?? studio;
    const series = extractByLabel($, "シリーズ");

    const actors = uniqueStrings(
      $("a[href*='/search/cSearch.php?tag_id='], a[href*='/search/cSearch.php?actor[]=']")
        .toArray()
        .map((element: CheerioInput) => $(element).text().trim())
        .filter((name: string) => name.length > 0),
    );

    const genres = uniqueStrings(
      $("a[href*='/search/cSearch.php?genre='], a[href*='/search/cSearch.php?genre[]=']")
        .toArray()
        .map((element: CheerioInput) => $(element).text().trim())
        .filter((name: string) => name.length > 0),
    );

    const plot = $("p.txt.introduction").text().trim() || undefined;

    const thumbUrl = $("a.enlarge_image").first().attr("href") ?? $("img.enlarge_image").first().attr("src");
    const thumbUrlAbsolute = thumbUrl ? toAbsoluteUrl(MGSTAGE_BASE_URL, thumbUrl) : undefined;

    const sceneImages = $("a.sample_image")
      .toArray()
      .map((element: CheerioInput) => $(element).attr("href"))
      .filter((href: string | undefined): href is string => Boolean(href))
      .map((href: string) => toAbsoluteUrl(MGSTAGE_BASE_URL, href))
      .filter((url): url is string => Boolean(url));

    const ratingText = extractText($, "span.review_average") ?? extractByLabel($, "評価");

    return {
      title,
      number,
      actors,
      genres,
      studio,
      director: undefined,
      publisher,
      series,
      plot,
      release_date: releaseDate,
      rating: parseRating(ratingText?.match(/^[\d.]+/u)?.[0]),
      thumb_url: thumbUrlAbsolute,
      poster_url: undefined,
      fanart_url: undefined,
      scene_images: sceneImages,
      trailer_url: undefined,
      website: Website.MGSTAGE,
    };
  }
}

export const crawlerRegistration: CrawlerRegistration = {
  site: Website.MGSTAGE,
  crawler: MGStageCrawler,
};
