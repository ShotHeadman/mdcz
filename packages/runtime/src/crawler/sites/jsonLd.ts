import { isRecord, normalizeText, uniqueStrings } from "@mdcz/runtime/shared";
import { parseRating } from "@mdcz/shared/rating";
import type { CheerioAPI } from "cheerio";

export type JsonLdRecord = Record<string, unknown>;

const unpackGraphRecords = (record: JsonLdRecord): JsonLdRecord[] => {
  const graph = record["@graph"];
  if (!Array.isArray(graph)) {
    return [record];
  }

  const fromGraph = graph.filter(isRecord);
  return fromGraph.length > 0 ? fromGraph : [record];
};

export const readFirstJsonLdRecord = <T extends JsonLdRecord = JsonLdRecord>(
  $: CheerioAPI,
  matches?: (record: JsonLdRecord) => boolean,
): T | null => {
  const scripts = $("script[type='application/ld+json']").toArray();

  for (const script of scripts) {
    const text = $(script).text().trim();
    if (!text) {
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      // A malformed script can precede the movie metadata.
      continue;
    }
    for (const record of Array.isArray(parsed) ? parsed : [parsed]) {
      if (!isRecord(record)) continue;
      const graph = unpackGraphRecords(record);
      const candidate = matches ? graph.find(matches) : graph[0];
      if (candidate) return candidate as T;
    }
  }

  return null;
};

export const readJsonLdRating = (value: unknown): number | undefined => {
  if (!isRecord(value)) return undefined;
  const count = value.ratingCount ?? value.reviewCount;
  if (count != null && Number(count) === 0) return undefined;
  return parseRating(value.ratingValue);
};

export const parseIsoDurationToSeconds = (value: unknown): number | undefined => {
  if (typeof value !== "string") {
    return undefined;
  }

  const matched = value.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/iu);
  if (!matched) {
    return undefined;
  }

  const hours = Number.parseInt(matched[1] ?? "0", 10);
  const minutes = Number.parseInt(matched[2] ?? "0", 10);
  const seconds = Number.parseInt(matched[3] ?? "0", 10);
  const total = hours * 3600 + minutes * 60 + seconds;
  return total > 0 ? total : undefined;
};

/** Actor names from a JSON-LD `actor` value, which may be a name, a Person, or a list of either. */
export const readJsonLdActors = (value: unknown): string[] =>
  uniqueStrings(
    (Array.isArray(value) ? value : [value]).map((actor) => {
      const name = isRecord(actor) ? actor.name : actor;
      return typeof name === "string" ? normalizeText(name) : undefined;
    }),
  );
