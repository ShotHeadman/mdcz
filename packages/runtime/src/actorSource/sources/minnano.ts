import { isUnrecoverableNetworkError, type NetworkClient } from "@mdcz/runtime/network";
import { buildUrl, normalizeText, toErrorMessage } from "@mdcz/runtime/shared";
import { normalizeActorName, toUniqueActorNames } from "@mdcz/shared/actorNames";
import type { Configuration } from "@mdcz/shared/config";
import { load } from "cheerio";
import type { ActorLookupQuery, ActorSourceResult, BaseActorSource } from "../types";

const DEFAULT_MINNANO_BASE_URL = "https://www.minnano-av.com";

// Names read "凪ひかる （なぎひかる / Nagi Hikaru）": the name, then its reading and romaji.
const withoutReading = (value: string): string => normalizeText(value.split(/[（(]/u)[0] ?? "");

export interface MinnanoActorSourceDependencies {
  networkClient: NetworkClient;
  baseUrl?: string;
}

/** みんなのAV, a community-edited actress database; it answers only stage-name checks, with every name an actress used. */
export class MinnanoActorSource implements BaseActorSource {
  readonly name = "minnano" as const;

  private readonly baseUrl: string;

  constructor(private readonly deps: MinnanoActorSourceDependencies) {
    this.baseUrl = deps.baseUrl?.replace(/\/+$/u, "") ?? DEFAULT_MINNANO_BASE_URL;
    deps.networkClient.setDomainLimit(new URL(this.baseUrl).host, 1, 1);
  }

  async lookup(_configuration: Configuration, query: ActorLookupQuery): Promise<ActorSourceResult> {
    try {
      // A search one actress matches redirects to her profile; otherwise it lists each matching name with a link to
      // its actress, so her other names link to the same page.
      let $ = load(
        await this.deps.networkClient.getText(
          buildUrl(this.baseUrl, "/search_result.php", { search_scope: "actress", search_word: query.name }),
        ),
      );
      if ($(".act-profile").length === 0) {
        const key = normalizeActorName(query.name);
        const pages = new Set(
          $("h2.ttl a")
            .toArray()
            .filter((link) => normalizeActorName($(link).text()) === key)
            .map((link) => $(link).attr("href")),
        );
        // No page, or two actresses who used the same name and can't be told apart.
        const [page] = pages;
        if (pages.size !== 1 || !page) return { source: this.name, success: true, warnings: [] };
        $ = load(await this.deps.networkClient.getText(new URL(page, `${this.baseUrl}/`).toString()));
      }
      const name = withoutReading($(".act-profile h2").first().text());
      if (!name) throw new Error("The actress page has no name.");
      const aliases = toUniqueActorNames(
        $(".act-profile td")
          .toArray()
          .filter((cell) => $(cell).children("span").first().text().trim() === "別名")
          .map((cell) => withoutReading($(cell).children("p").first().text())),
      ).filter((alias) => normalizeActorName(alias) !== normalizeActorName(name));
      return {
        source: this.name,
        success: true,
        profile: { name, aliases: aliases.length > 0 ? aliases : undefined },
        warnings: [],
      };
    } catch (error) {
      if (isUnrecoverableNetworkError(error)) throw error;
      return {
        source: this.name,
        success: false,
        warnings: [`Failed to load みんなのAV actor data: ${toErrorMessage(error)}`],
      };
    }
  }
}
