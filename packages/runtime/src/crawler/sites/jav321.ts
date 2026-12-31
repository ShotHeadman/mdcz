import { normalizeText, uniqueStrings } from "@mdcz/runtime/shared";
import { Website } from "@mdcz/shared/enums";
import { parseRating } from "@mdcz/shared/rating";
import type { CrawlerData } from "@mdcz/shared/types";
import type { CheerioAPI } from "cheerio";
import type { ContentType } from "../../scrape/utils/movieClassification";
import { BaseCrawler } from "../base/BaseCrawler";
import { parseDate } from "../base/parser";
import type { Context, CrawlerInput, SearchPageResolution } from "../base/types";
import type { CrawlerRegistration } from "../registration";
import { pageIdentityUrl, pickSearchResultDetailUrl } from "./helpers";

const JAV321_BASE_URL = "https://www.jav321.com";

type CheerioInput = Parameters<CheerioAPI>[0];

interface Jav321Context extends Context {
  postBody?: string;
}

// Unlinked performers are separated by &nbsp;, while a plain space can belong to one name. JAV321 also repeats the
// same performer on some pages.
const splitActorText = (value: string | undefined): string[] =>
  uniqueStrings(
    (value ?? "").split(/&nbsp;|[、,，/&＆]/iu).map((name) => name.replace(/[♀♂]/gu, " ").replace(/\s+/gu, " ")),
  );

const normalizeImageUrl = (value: string | undefined): string | undefined =>
  value?.replace(/^(https:\/\/[^/]+)\/{2,}/iu, "$1/");

export class Jav321Crawler extends BaseCrawler {
  static readonly contentTypes: readonly ContentType[] = ["censored"];
  site(): Website {
    return Website.JAV321;
  }

  protected override newContext(input: CrawlerInput): Jav321Context {
    const context = super.newContext(input) as Jav321Context;
    context.postBody = `sn=${encodeURIComponent(input.number)}`;
    return context;
  }

  protected async generateSearchUrl(_context: Jav321Context): Promise<string | null> {
    return `${JAV321_BASE_URL}/search`;
  }

  protected override async fetch(url: string, context: Jav321Context): Promise<string> {
    if (url === `${JAV321_BASE_URL}/search` && context.postBody) {
      const headers = this.buildHeaders(context);
      headers["content-type"] = "application/x-www-form-urlencoded";
      return this.gateway.fetchPostHtml(url, context.postBody, {
        timeout: context.options.timeoutMs,
        signal: context.options.signal,
        headers,
      });
    }

    return super.fetch(url, context);
  }

  protected async parseSearchPage(
    context: Jav321Context,
    $: CheerioAPI,
    searchUrl: string,
  ): Promise<string | SearchPageResolution | null> {
    // A search with one match redirects to its detail page.
    if ($("div.panel-heading h1").length > 0) {
      return this.reuseSearchDocument(searchUrl);
    }

    const candidates = $("a[href*='/video/']")
      .toArray()
      .map((element: CheerioInput) => $(element).attr("href"))
      .filter((href: string | undefined): href is string => Boolean(href));

    return pickSearchResultDetailUrl(JAV321_BASE_URL, candidates, context.number);
  }

  protected async parseDetailPage(
    context: Jav321Context,
    $: CheerioAPI,
    _detailUrl: string,
  ): Promise<CrawlerData | null> {
    const heading = $("div.panel-heading h1").first().clone();
    // The number and the performers follow the title in small print.
    heading.find("small").remove();
    const title = normalizeText(heading.text());
    if (!title) {
      return null;
    }

    // Extract metadata from info block
    const infoHtml = $("div.col-md-9").first().html() ?? "";

    const extractField = (label: string): string | undefined => {
      const regex = new RegExp(`<b>${label}</b>\\s*:?\\s*(.+?)(?:<br|<\\/div|$)`, "iu");
      const match = infoHtml.match(regex);
      if (!match?.[1]) {
        return undefined;
      }
      // Strip HTML tags and trim
      const value = match[1].replace(/<[^>]*>/gu, "").trim();
      return value.length > 0 ? value : undefined;
    };

    const extractFieldLinks = (label: string): string[] => {
      const regex = new RegExp(`<b>${label}</b>\\s*:?\\s*(.+?)(?:<br|<\\/div|$)`, "iu");
      const match = infoHtml.match(regex);
      if (!match?.[1]) {
        return [];
      }
      const linkMatches = match[1].matchAll(/<a[^>]*>([^<]+)<\/a>/giu);
      return Array.from(linkMatches)
        .map((m) => m[1]?.trim())
        .filter((v): v is string => Boolean(v) && v.length > 0);
    };

    // JAV321 lists 3DSVR-2055 as dsvr-2055 and 300MIUM-1000 as mium-1000; only the page address keeps the digits.
    const listedNumber = (extractField("品番") ?? "").toUpperCase();
    const [, digits = "", label = ""] = context.number.match(/^(\d+)([A-Z]+)/iu) ?? [];
    const number =
      digits && pageIdentityUrl($).toLowerCase().includes(`${digits}${label}`.toLowerCase())
        ? `${digits}${listedNumber}`
        : listedNumber;
    const releaseDate = parseDate(extractField("配信開始日") ?? extractField("発売日")) ?? undefined;
    const studio = extractFieldLinks("メーカー")[0];
    const publisher = extractFieldLinks("レーベル")[0] ?? studio;

    const genres = uniqueStrings(
      $("a[href*='/genre/']")
        .toArray()
        .map((element: CheerioInput) => $(element).text().trim())
        .filter((name: string) => name.length > 0),
    );

    const linkedActors = uniqueStrings(
      $("a[href*='/star/']")
        .toArray()
        .map((element: CheerioInput) => $(element).text().trim())
        .filter((name: string) => name.length > 0),
    );
    const actors =
      linkedActors.length > 0 ? linkedActors : splitActorText(extractField("出演者") ?? extractField("女優"));

    // Snapshot 0 is the landscape cover and the others are stills; the page itself leads with a portrait thumbnail.
    const snapshots = $("a[href*='/snapshot/'] img")
      .toArray()
      .map((element: CheerioInput) => ({
        isCover: /\/0$/u.test($(element).closest("a").attr("href") ?? ""),
        url: normalizeImageUrl($(element).attr("src")),
      }));
    const cover =
      snapshots.find(({ isCover }) => isCover)?.url ??
      normalizeImageUrl($("img.img-responsive").first().attr("src"))?.replace(/ps\.jpg$/iu, "pl.jpg");

    const plot = $("div.panel-body")
      .first()
      .find("div.col-md-12")
      .toArray()
      .map((element: CheerioInput) => {
        const cell = $(element).clone();
        // The trailer player has a cell of its own; DMM's delivery note and campaign links share the plot's.
        cell.find("script, a, p.mg-t6, h2, ul").remove();
        cell.find("br").replaceWith("\n");
        return cell
          .text()
          .replace(/\s*\n\s*/gu, "\n")
          .trim();
      })
      .find(Boolean);

    return {
      title,
      number,
      actors,
      genres,
      studio,
      director: undefined,
      publisher,
      series: undefined,
      plot,
      release_date: releaseDate,
      rating: parseRating(extractField("平均評価")),
      thumb_url: cover,
      poster_url: undefined,
      fanart_url: undefined,
      scene_images: uniqueStrings(snapshots.filter(({ isCover }) => !isCover).map(({ url }) => url)),
      trailer_url: undefined,
      website: Website.JAV321,
    };
  }
}

export const crawlerRegistration: CrawlerRegistration = {
  site: Website.JAV321,
  crawler: Jav321Crawler,
};
