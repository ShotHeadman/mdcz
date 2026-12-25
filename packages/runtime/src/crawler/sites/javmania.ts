import { Website } from "@mdcz/shared/enums";
import type { CrawlerData } from "@mdcz/shared/types";
import type { CheerioAPI } from "cheerio";
import { BaseCrawler } from "../base/BaseCrawler";
import { parseDate } from "../base/parser";
import type { Context, SearchPageResolution } from "../base/types";
import type { CrawlerRegistration } from "../registration";
import { pageIdentityUrl, toAbsoluteUrl } from "./helpers";
import { parseIsoDurationToSeconds, readFirstJsonLdRecord, readJsonLdActors } from "./jsonLd";

const BASE_URL = "https://www.jav-mania.net";

// Uncensored studios without an official crawler; JAV Mania keeps one page per release at /movies/<slug>/<id>/.
const STUDIOS = [
  { prefix: "PACO", id: String.raw`\d{6}_\d{3}`, slug: "pacopacomama", studio: "パコパコママ" },
  { prefix: "CARIBPR", id: String.raw`\d{6}_\d{3}`, slug: "caribbeanpremium", studio: "カリビアンコムプレミアム" },
  { prefix: "MURA", id: String.raw`\d{6}_\d{3,4}`, slug: "muramura", studio: "ムラムラ" },
  { prefix: "KIN8", id: String.raw`\d{3,4}`, slug: "kin8", studio: "金8天国" },
  { prefix: "NYOSHIN", id: String.raw`(?:N|LES)\d{3,4}`, slug: "nyoshin", studio: "女体のしんぴ" },
  { prefix: "HGMO", id: String.raw`\d{4}`, slug: "hgmo", studio: "Hey動画" },
  { prefix: "C0930", id: String.raw`[A-Z]{2,8}\d{3,6}`, slug: "c0930", studio: "C0930" },
  { prefix: "PIKKUR", id: String.raw`\d{5}`, slug: "pikkur", studio: "pikkur" },
  { prefix: "AV9898", id: String.raw`\d{2,4}`, slug: "av9898", studio: "AV9898" },
];

const RELEASE_PATH = /\/movies\/([^/]+)\/([^/?#]+)/u;

const stringList = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter((item): item is string => typeof item === "string" && !!item.trim());

export class JavManiaCrawler extends BaseCrawler {
  static readonly numberPattern = new RegExp(
    `^(?:${STUDIOS.map(({ prefix, id }) => `${prefix}-${id}`).join("|")})$`,
    "iu",
  );

  site(): Website {
    return Website.JAVMANIA;
  }

  protected async generateSearchUrl(context: Context): Promise<string | null> {
    const [, prefix, id] = context.number.match(/^([^-]+)-(.+)$/u) ?? [];
    const studio = STUDIOS.find((candidate) => candidate.prefix === prefix);
    return studio ? `${BASE_URL}/movies/${studio.slug}/${id.toLowerCase()}/` : null;
  }

  protected async parseSearchPage(_context: Context, _$: CheerioAPI, searchUrl: string): Promise<SearchPageResolution> {
    return this.reuseSearchDocument(searchUrl);
  }

  protected async parseDetailPage(_context: Context, $: CheerioAPI, detailUrl: string): Promise<CrawlerData | null> {
    const video = readFirstJsonLdRecord($);
    const [path, slug, id] = pageIdentityUrl($).match(RELEASE_PATH) ?? [];
    const release = STUDIOS.find((candidate) => candidate.slug === slug);
    if (!release || video?.["@type"] !== "VideoObject" || typeof video.name !== "string") return null;
    // The page's first VideoObject could describe another release, such as a related one.
    if (typeof video.url === "string" && video.url.match(RELEASE_PATH)?.[0] !== path) return null;

    // Performer names: the Japanese name follows each English one in a <span lang="ja">【…】</span>.
    const performerCell = $("table.detail-table tr")
      .filter((_, row) => /^Performers?$/u.test($(row).find("th").first().text().trim()))
      .first()
      .find("td");
    const japaneseNames = performerCell
      .find("span[lang='ja']")
      .toArray()
      .map((span) =>
        $(span)
          .text()
          .replace(/[【】]/gu, "")
          .trim(),
      )
      .filter(Boolean);
    const thumb = toAbsoluteUrl(detailUrl, stringList(video.thumbnailUrl)[0]);

    return {
      number: `${release.prefix}-${id.toUpperCase()}`,
      title: video.name.replace(/\s*\([^()]*\)$/u, "").trim() || video.name,
      actors: japaneseNames.length > 0 ? japaneseNames : readJsonLdActors(video.actor),
      genres: stringList(video.genre),
      studio: release.studio,
      publisher: release.studio,
      plot: typeof video.description === "string" ? video.description : undefined,
      release_date: parseDate(typeof video.uploadDate === "string" ? video.uploadDate : undefined),
      durationSeconds: parseIsoDurationToSeconds(video.duration),
      thumb_url: thumb,
      poster_url: undefined,
      scene_images: $(".gallery img")
        .toArray()
        .map((img) => toAbsoluteUrl(detailUrl, $(img).attr("src")))
        .filter((url): url is string => !!url && url !== thumb),
      trailer_url: typeof video.contentUrl === "string" ? video.contentUrl : undefined,
      website: Website.JAVMANIA,
    };
  }
}

export const crawlerRegistration: CrawlerRegistration = { site: Website.JAVMANIA, crawler: JavManiaCrawler };
