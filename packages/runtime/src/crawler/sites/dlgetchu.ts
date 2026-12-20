import { classifyBlockedPage, SiteError } from "@mdcz/runtime/network";
import { normalizeText, uniqueStrings } from "@mdcz/runtime/shared";
import { Website } from "@mdcz/shared/enums";
import type { CrawlerData } from "@mdcz/shared/types";
import type { CheerioAPI } from "cheerio";
import { type ContentType, extractDlGetchuItemId } from "../../scrape/utils/movieClassification";
import { BaseCrawler } from "../base/BaseCrawler";
import { parseDate } from "../base/parser";
import type { Context, SearchPageResolution } from "../base/types";
import type { CrawlerRegistration } from "../registration";
import { pageIdentityUrl, toAbsoluteUrl } from "./helpers";

const ITEM_ID_FROM_URL = /\/i\/item(\d+)\/?(?:[?#]|$)/iu;
const IMAGE_URL_PATTERN = /\.(?:jpe?g|png|gif|webp)(?:[?#]|$)/iu;

const findDetailCell = ($: CheerioAPI, label: string) =>
  $("td.bluetext")
    .filter((_, element) => normalizeText($(element).text()) === label)
    .first()
    .next("td");

const readRowLinks = ($: CheerioAPI, label: string): string[] =>
  findDetailCell($, label)
    .find("a")
    .toArray()
    .map((element) => normalizeText($(element).text()))
    .filter(Boolean);

export class DlGetchuCrawler extends BaseCrawler {
  static readonly contentTypes: readonly ContentType[] = ["dlgetchu"];

  site(): Website {
    return Website.DLGETCHU;
  }

  protected async generateSearchUrl(context: Context): Promise<string | null> {
    const id = extractDlGetchuItemId(context.number);
    return id ? `https://dl.getchu.com/i/item${id}` : null;
  }

  protected override async fetch(url: string, context: Context): Promise<string> {
    const normalizedUrl = url.replace(/\/+(?=[?#]|$)/u, "");
    const bytes = await this.gateway.fetchContent(normalizedUrl, this.createFetchOptions(context));
    // DL Getchu serves EUC-JP; UTF-8 is attempted first so pure-ASCII or future UTF-8 pages decode cleanly.
    let html: string;
    try {
      html = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      html = new TextDecoder("euc-jp").decode(bytes);
    }
    const blocked = classifyBlockedPage(normalizedUrl, html);
    if (blocked) {
      throw new SiteError(blocked, `${blocked} page served for ${normalizedUrl}`);
    }
    return html;
  }

  protected async parseSearchPage(_context: Context, _$: CheerioAPI, searchUrl: string): Promise<SearchPageResolution> {
    return this.reuseSearchDocument(searchUrl);
  }

  protected override classifyDetailFailure(context: Context, _detailHtml: string, $: CheerioAPI): SiteError | null {
    return $("title").first().text().includes("エラーが発生しました")
      ? new SiteError("not_found", `Item not found on DL Getchu for ${context.number}`)
      : null;
  }

  protected async parseDetailPage(_context: Context, $: CheerioAPI, detailUrl: string): Promise<CrawlerData | null> {
    const itemId = (pageIdentityUrl($) || detailUrl).match(ITEM_ID_FROM_URL)?.[1];
    if (!itemId) return null;

    // The body title decodes non-EUC-JP entities (e.g. ♡) cleanly; og:title double-escapes them.
    const title =
      normalizeText($("img[src*='shosai_tl']").first().closest("tr").find("div.bold").first().text()) ||
      normalizeText($("meta[property='og:title']").first().attr("content"));
    if (!title) return null;

    const circleCell = findDetailCell($, "サークル");
    const circle = normalizeText(circleCell.find("a").first().text() || circleCell.text()) || undefined;
    const author = normalizeText(findDetailCell($, "作者").text()) || undefined;
    const maker = circle ?? author;
    const thumbUrl = toAbsoluteUrl(
      detailUrl,
      normalizeText($("meta[property='og:image']").first().attr("content")) ||
        $("img[src*='/data/item_img/'][src*='top.']").first().attr("src"),
    );
    const plotCell = findDetailCell($, "作品内容").clone();
    plotCell.find("script, style, noscript").remove();
    plotCell.find("br").replaceWith("\n");
    const plot =
      plotCell
        .text()
        .replace(/\r\n?/gu, "\n")
        .replace(/[^\S\n]+/gu, " ")
        .replace(/^ | $/gmu, "")
        .replace(/\n{3,}/gu, "\n\n")
        .trim() || undefined;

    return {
      number: `GETCHU-${itemId}`,
      title,
      actors: [],
      genres: uniqueStrings([
        ...readRowLinks($, "作品形式").filter((tag) => tag !== "スマホ対応"),
        ...readRowLinks($, "趣向"),
      ]),
      studio: maker,
      director: author,
      publisher: maker,
      plot,
      release_date: parseDate(normalizeText(findDetailCell($, "配信開始日").text()) || undefined),
      thumb_url: thumbUrl,
      scene_images: uniqueStrings(
        $("a.highslide[href]")
          .toArray()
          .map((element) => toAbsoluteUrl(detailUrl, $(element).attr("href")))
          .filter((url): url is string => Boolean(url && IMAGE_URL_PATTERN.test(url) && url !== thumbUrl)),
      ),
      website: Website.DLGETCHU,
    };
  }
}

export const crawlerRegistration: CrawlerRegistration = { site: Website.DLGETCHU, crawler: DlGetchuCrawler };
