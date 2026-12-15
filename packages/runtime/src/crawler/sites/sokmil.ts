import { SiteError } from "@mdcz/runtime/network";
import { normalizeText, uniqueStrings } from "@mdcz/runtime/shared";
import { Website } from "@mdcz/shared/enums";
import type { CrawlerData } from "@mdcz/shared/types";
import type { CheerioAPI } from "cheerio";
import type { ContentType } from "../../scrape/utils/movieClassification";
import { BaseCrawler } from "../base/BaseCrawler";
import { movieNumbersMatch } from "../base/identity";
import { parseDate } from "../base/parser";
import type { Context, SearchPageResolution } from "../base/types";
import type { CrawlerRegistration } from "../registration";
import { toAbsoluteUrl } from "./helpers";
import { readFirstJsonLdRecord, readJsonLdRating } from "./jsonLd";

const SOKMIL_BASE_URL = "https://www.sokmil.com";

/**
 * sectionid=1 → AV, sectionid=2 → idol/gravure.
 * Default to idol section since sokmil is mainly used for gravure content
 * via idolerotic.net links. AV section requires age-auth cookies.
 */
const DEFAULT_SECTION_ID = "2";

type CheerioInput = Parameters<CheerioAPI>[0];

const JAPANESE_CHARACTER_PATTERN = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;

const normalizeSokmilSearchText = (value: string | undefined | null): string =>
  normalizeText(value)
    .replace(/[\s\-_/・]+/gu, "")
    .toLowerCase();

const normalizeSokmilSearchQuery = (value: string | undefined | null): string => {
  const normalized = normalizeText(value);
  if (!normalized) {
    return "";
  }

  if (!JAPANESE_CHARACTER_PATTERN.test(normalized)) {
    return normalized;
  }

  return normalized.replace(/[-_]+/gu, " ").replace(/\s+/gu, " ").trim();
};

const isSokmilLoginWall = ($: CheerioAPI): boolean => {
  const title = $("title").first().text().trim();
  const h1 = $("h1").first().text().trim();
  return (
    title.includes("ログイン") ||
    h1 === "ログイン" ||
    $("form[action*='/member/login']").length > 0 ||
    $("input[name='login_id'], input[name='mailaddress']").length > 0
  );
};

const extractDtDdValue = ($: CheerioAPI, label: string): string | undefined => {
  const dt = $("dt")
    .filter((_i: number, el: CheerioInput) => $(el).text().trim() === label)
    .first();
  if (dt.length === 0) {
    return undefined;
  }
  const value = dt.next("dd").text().trim();
  return value || undefined;
};

export class SokmilCrawler extends BaseCrawler {
  static readonly contentTypes: readonly ContentType[] = ["censored"];
  site(): Website {
    return Website.SOKMIL;
  }

  protected override buildHeaders(context: Context): Record<string, string> {
    const headers = super.buildHeaders(context);
    // Ensure age-auth cookie is always present for AV section access
    const existing = headers.cookie ?? "";
    if (!existing.includes("AGEAUTH=")) {
      headers.cookie = existing ? `${existing}; AGEAUTH=ok` : "AGEAUTH=ok";
    }
    return headers;
  }

  protected async generateSearchUrl(context: Context): Promise<string | null> {
    const number = normalizeSokmilSearchQuery(context.number);
    if (!number) {
      return null;
    }

    return `${SOKMIL_BASE_URL}/search/keyword/?sectionid=${DEFAULT_SECTION_ID}&q=${encodeURIComponent(number)}`;
  }

  protected async parseSearchPage(
    context: Context,
    $: CheerioAPI,
    _searchUrl: string,
  ): Promise<string | SearchPageResolution | null> {
    const searchText = normalizeSokmilSearchText(context.number);
    if (!searchText) {
      return null;
    }

    if (isSokmilLoginWall($)) {
      throw new SiteError("login_wall", "SOKMIL: login wall");
    }

    const match = $(".product[data-pid]")
      .toArray()
      .map((element: CheerioInput) => {
        const root = $(element);
        const title = root.find(".product-title .title-link").first().text().trim();
        const actor = root.find(".stars").text().trim();
        return {
          href: root.find("a[href*='_item/item']").first().attr("href"),
          title,
          actor,
        };
      })
      .find((item) => {
        const candidates = [item.title, [item.title, item.actor].filter(Boolean).join(" ")]
          .map((value) => normalizeSokmilSearchText(value))
          .filter((value) => value.length > 0);

        return candidates.includes(searchText);
      });

    if (!match?.href) {
      return null;
    }

    return toAbsoluteUrl(SOKMIL_BASE_URL, match.href.split("?")[0]) ?? null;
  }

  protected async parseDetailPage(context: Context, $: CheerioAPI, _detailUrl: string): Promise<CrawlerData | null> {
    if (isSokmilLoginWall($)) {
      throw new SiteError("login_wall", "SOKMIL: login wall");
    }

    const h1 = $("h1").first().text().trim();
    if (!h1) {
      return null;
    }

    const product = readFirstJsonLdRecord($, (record) => String(record["@id"]).endsWith("#main-entity"));
    const title = h1;
    const release = parseDate(extractDtDdValue($, "発売日")?.replace(/\//gu, "-")) ?? undefined;
    const studio = extractDtDdValue($, "メーカー");
    const publisher = extractDtDdValue($, "レーベル");
    const director = extractDtDdValue($, "監督");
    const series = extractDtDdValue($, "シリーズ");

    const actorDd = $("dt")
      .filter((_i: number, el: CheerioInput) => $(el).text().trim() === "出演")
      .first()
      .next("dd");
    const actorLinks = actorDd
      .find("a")
      .map((_i: number, el: CheerioInput) => $(el).text().trim())
      .get()
      .filter((name: string) => name.length > 0);
    const actorText = actorDd.text().trim();
    const actors =
      actorLinks.length > 0 ? uniqueStrings(actorLinks) : actorText ? uniqueStrings(actorText.split(/[,、]/u)) : [];

    const genreDd = $("dt")
      .filter((_i: number, el: CheerioInput) => $(el).text().trim() === "ジャンル")
      .first()
      .next("dd");
    const genres = genreDd
      .find("a")
      .map((_i: number, el: CheerioInput) => $(el).text().trim())
      .get()
      .filter((name: string) => name.length > 0);

    const jacketImg = toAbsoluteUrl(SOKMIL_BASE_URL, $("img.jacket-img").first().attr("src") ?? undefined);

    return {
      title,
      number:
        [extractDtDdValue($, "品番"), title, `${title} ${actors.join(" ")}`].find(
          (candidate) => candidate !== undefined && movieNumbersMatch(candidate, context.number),
        ) ?? "",
      actors,
      genres,
      studio,
      director,
      publisher,
      series,
      plot: undefined,
      release_date: release,
      rating: readJsonLdRating(product?.aggregateRating),
      thumb_url: jacketImg,
      poster_url: undefined,
      fanart_url: undefined,
      scene_images: [],
      trailer_url: undefined,
      website: Website.SOKMIL,
    };
  }
}

export const crawlerRegistration: CrawlerRegistration = {
  site: Website.SOKMIL,
  crawler: SokmilCrawler,
};
