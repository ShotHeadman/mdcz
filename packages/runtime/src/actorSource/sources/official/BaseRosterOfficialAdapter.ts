import { isUnrecoverableNetworkError, runWithNetworkSignal, runWithSharedNetworkData } from "@mdcz/runtime/network";
import { CachedAsyncResolver } from "@mdcz/runtime/shared";
import type { ActorSourceHint } from "../../types";
import { createCacheBucket } from "./shared";
import type {
  OfficialActorSourceDependencies,
  OfficialLookupRequest,
  OfficialLookupResult,
  OfficialSiteAdapter,
} from "./types";

// Every actor lookup checks the agency rosters, so a site that is down would otherwise be refetched for each actor.
const ROSTER_FAILURE_TTL_MS = 5 * 60 * 1000;
// Retries included: a lookup waits for every roster, so one agency's dead site holds up the movie being published.
const ROSTER_TIMEOUT_MS = 10_000;

interface RosterOfficialAdapterConfig {
  key: string;
  rateLimitedHosts: string[];
}

export abstract class BaseRosterOfficialAdapter<TRoster> implements OfficialSiteAdapter {
  readonly key: string;

  protected readonly deps: OfficialActorSourceDependencies;

  private readonly rosterResolver = new CachedAsyncResolver<string, TRoster>();

  private rosterBucket = "";

  private rosterFailure: { error: unknown; until: number } | undefined;

  protected constructor(deps: OfficialActorSourceDependencies, config: RosterOfficialAdapterConfig) {
    this.deps = deps;
    this.key = config.key;

    for (const host of config.rateLimitedHosts) {
      deps.networkClient.setDomainLimit?.(host, 1, 1);
    }
  }

  protected async loadCachedRoster(loadRoster: () => Promise<TRoster>): Promise<TRoster> {
    const bucket = createCacheBucket();
    if (bucket !== this.rosterBucket) {
      this.rosterResolver.clear();
      this.rosterBucket = bucket;
    }

    if (this.rosterFailure && Date.now() < this.rosterFailure.until) throw this.rosterFailure.error;
    try {
      return await this.rosterResolver.resolve(this.key, async () => {
        const timeout = AbortSignal.timeout(ROSTER_TIMEOUT_MS);
        try {
          return await runWithNetworkSignal(timeout, async () => await runWithSharedNetworkData(loadRoster));
        } catch (error) {
          if (!timeout.aborted) throw error;
          throw new Error(`The roster didn't load within ${ROSTER_TIMEOUT_MS} ms`, { cause: error });
        }
      });
    } catch (error) {
      if (!isUnrecoverableNetworkError(error))
        this.rosterFailure = { error, until: Date.now() + ROSTER_FAILURE_TTL_MS };
      throw error;
    }
  }

  abstract matchesHints(hints: ActorSourceHint[]): boolean;
  abstract lookup(query: OfficialLookupRequest): Promise<OfficialLookupResult | null>;
}
