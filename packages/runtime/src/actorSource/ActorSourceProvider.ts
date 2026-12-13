import { isUnrecoverableNetworkError } from "@mdcz/runtime/network";
import {
  CachedAsyncResolver,
  hasActorProfileFieldValue,
  noopRuntimeLogger,
  type RuntimeLogger,
  toErrorMessage,
} from "@mdcz/runtime/shared";
import { normalizeActorName, toUniqueActorNames } from "@mdcz/shared/actorNames";
import type { Configuration } from "@mdcz/shared/config";
import { resolveNameCandidates } from "@mdcz/shared/nameMappings";
import { ActorProfileAggregator } from "./ActorProfileAggregator";
import type { ActorSourceRegistry } from "./registry";
import { mergeActorSourceHints } from "./sourceHints";
import type { ActorLookupQuery, ActorLookupResult, ActorSourceName, ActorSourceResult } from "./types";

const LOOKUP_CACHE_TTL_MS = 5 * 60 * 1000;

// The sources that list every name a performer used. avbase answers from two small JSON requests; みんなのAV knows
// performers avbase doesn't, but each answer is an ~80 KB page.
const STAGE_NAME_SOURCES: ActorSourceName[] = ["avbase", "minnano"];

export interface ActorSourceProviderDependencies {
  registry: ActorSourceRegistry;
  aggregator?: ActorProfileAggregator;
  /** Receives per-source failures. Hosts inject their own; without one the failures are only returned, not logged. */
  logger?: RuntimeLogger;
}

const uniqueSourceNames = (configuration: Configuration): ActorSourceName[] => {
  const selected = new Set<ActorSourceName>();

  for (const source of configuration.personSync.personOverviewSources) {
    selected.add(source);
  }
  for (const source of configuration.personSync.personImageSources) {
    selected.add(source);
  }

  return Array.from(selected);
};

const mergeAliases = (name: string, aliases: string[]): string[] => {
  return toUniqueActorNames(aliases).filter((alias) => normalizeActorName(alias) !== normalizeActorName(name));
};

const buildExecutionOrder = (
  configuration: Configuration,
  selected: ActorSourceName[],
  requiredField?: string,
): ActorSourceName[] => {
  if (requiredField === "photo_url") {
    return Array.from(new Set(configuration.personSync.personImageSources));
  }

  const ordered: ActorSourceName[] = [];

  if (selected.includes("local")) {
    ordered.push("local");
  }

  for (const sourceName of selected) {
    if (sourceName === "local" || sourceName === "official") {
      continue;
    }
    ordered.push(sourceName);
  }

  if (selected.includes("official")) {
    ordered.push("official");
  }

  if (configuration.personSync.personOverviewSources.at(-1) === "avjoho" && ordered.includes("avjoho")) {
    ordered.splice(ordered.indexOf("avjoho"), 1);
    ordered.push("avjoho");
  }
  return ordered;
};

const mergeLookupQuery = (query: ActorLookupQuery, result: ActorSourceResult): ActorLookupQuery => {
  return {
    ...query,
    aliases: mergeAliases(query.name, [
      result.profile?.name ?? "",
      ...(query.aliases ?? []),
      ...(result.profile?.aliases ?? []),
    ]),
    sourceHints: mergeActorSourceHints(query.sourceHints, result.sourceHints),
  };
};

const normalizeHintsForCache = (hints: ActorLookupQuery["sourceHints"]): string[] => {
  return mergeActorSourceHints(hints).map((hint) => JSON.stringify(hint));
};

const applyConfiguredAliases = (configuration: Configuration, query: ActorLookupQuery): ActorLookupQuery => {
  const resolved = resolveNameCandidates(configuration.nameMappings.actors, [query.name, ...(query.aliases ?? [])]);
  const name = resolved.canonicalName || query.name;

  return {
    ...query,
    name,
    aliases: mergeAliases(name, resolved.aliases),
  };
};

export class ActorSourceProvider {
  private readonly logger: RuntimeLogger;

  private readonly aggregator: ActorProfileAggregator;

  private readonly lookupResolver = new CachedAsyncResolver<string, ActorLookupResult>();

  private lookupBucket = "";

  constructor(private readonly deps: ActorSourceProviderDependencies) {
    this.aggregator = deps.aggregator ?? new ActorProfileAggregator();
    this.logger = deps.logger ?? noopRuntimeLogger;
  }

  async lookup(configuration: Configuration, query: string | ActorLookupQuery): Promise<ActorLookupResult> {
    const baseQuery: ActorLookupQuery =
      typeof query === "string"
        ? {
            name: query,
            requiredField: undefined,
          }
        : {
            ...query,
            aliases: mergeAliases(query.name, query.aliases ?? []),
            sourceHints: mergeActorSourceHints(query.sourceHints),
          };
    const configuredQuery = applyConfiguredAliases(configuration, baseQuery);
    const normalized = normalizeActorName(configuredQuery.name);
    const bucket = String(Math.floor(Date.now() / LOOKUP_CACHE_TTL_MS));

    if (bucket !== this.lookupBucket) {
      this.lookupResolver.clear();
      this.lookupBucket = bucket;
    }

    if (!normalized) {
      return this.aggregator.aggregate(configuration, configuredQuery, []);
    }

    return this.lookupResolver.resolve(this.buildCacheKey(configuration, normalized, configuredQuery), async () => {
      const selected = uniqueSourceNames(configuration);
      const executionOrder = buildExecutionOrder(configuration, selected, configuredQuery.requiredField);
      const results: ActorSourceResult[] = [];
      let enrichedQuery = configuredQuery;

      for (const sourceName of executionOrder) {
        if (sourceName === "avjoho" && configuration.personSync.personOverviewSources.at(-1) === "avjoho") {
          const current = this.aggregator.aggregate(configuration, configuredQuery, results);
          const { description, birth_date, birth_place } = current.profile;
          if (description && birth_date && birth_place) return current;
        }
        const result = await this.lookupSource(sourceName, configuration, enrichedQuery);
        results.push(result);
        if (
          configuredQuery.requiredField &&
          result.success &&
          hasActorProfileFieldValue(result.profile?.[configuredQuery.requiredField])
        ) {
          break;
        }
        enrichedQuery = mergeLookupQuery(enrichedQuery, result);
      }

      return this.aggregator.aggregate(configuration, enrichedQuery, results);
    });
  }

  /**
   * Every name the performer used, the asked one first, from the first source that knows them; only the asked name
   * when every source answered and none does. Throws when a source failed and none knew the performer, since the one
   * that failed might have.
   */
  async lookupStageNames(configuration: Configuration, name: string): Promise<string[]> {
    const key = normalizeActorName(name);
    const warnings: string[] = [];
    for (const source of STAGE_NAME_SOURCES) {
      const result = await this.lookupSource(source, configuration, { name });
      if (!result.success) {
        warnings.push(...result.warnings);
        continue;
      }
      const talent = result.profile ? [result.profile.name, ...(result.profile.aliases ?? [])] : [];
      // A search can return another performer; only one who used the asked name is a match.
      if (talent.some((each) => normalizeActorName(each) === key)) return toUniqueActorNames([name, ...talent]);
    }
    if (warnings.length > 0) throw new Error(warnings.join("\n"));
    return [name];
  }

  private async lookupSource(
    sourceName: ActorSourceName,
    configuration: Configuration,
    query: ActorLookupQuery,
  ): Promise<ActorSourceResult> {
    const source = this.deps.registry.get(sourceName);
    if (!source) {
      return {
        source: sourceName,
        success: false,
        warnings: [`Actor source "${sourceName}" is not registered.`],
      };
    }

    try {
      const result = await source.lookup(configuration, query);
      for (const warning of result.warnings) {
        this.logger.warn(warning);
      }
      return result;
    } catch (error) {
      if (isUnrecoverableNetworkError(error)) throw error;
      const message = `Actor source "${sourceName}" failed for ${query.name}: ${toErrorMessage(error)}`;
      this.logger.warn(message);
      return {
        source: sourceName,
        success: false,
        warnings: [message],
      };
    }
  }

  private buildCacheKey(configuration: Configuration, normalizedName: string, query: ActorLookupQuery): string {
    return JSON.stringify({
      name: normalizedName,
      aliases: query.aliases ?? [],
      sourceHints: normalizeHintsForCache(query.sourceHints),
      requiredField: query.requiredField,
      actorPhotoFolder: (configuration.paths.actorPhotoFolder ?? "").trim(),
      personOverviewSources: configuration.personSync.personOverviewSources,
      personImageSources: configuration.personSync.personImageSources,
      actorMappings: configuration.nameMappings.actors,
    });
  }
}
