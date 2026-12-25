import { type Configuration, OFFICIAL_SITE_HOSTS, resolveSiteUrl } from "@mdcz/shared/config";
import { Website } from "@mdcz/shared/enums";
import { MEDIA_SERVER_CONCURRENCY } from "../mediaserver/client";
import { ScrapeRestGate } from "./restGate";
import { DMM_IMAGE_CONCURRENCY, DMM_IMAGE_HOSTS } from "./utils/dmmImage";

export interface ScrapeNetworkPolicyClient {
  setDomainInterval(domain: string, intervalMs: number, intervalCap?: number, concurrency?: number): void;
  setDomainLimit(domain: string, requestsPerSecond: number, concurrency?: number): void;
  clearDomainLimit(domain: string): void;
}

export interface ScrapeExecutionPolicy {
  concurrency: number;
  restGate: ScrapeRestGate | null;
}

export const getScrapeConcurrency = (configuration: Configuration): number =>
  Math.max(1, Math.trunc(configuration.scrape.threadNumber));

export const applyScrapeNetworkPolicy = (
  networkClient: ScrapeNetworkPolicyClient,
  configuration: Configuration,
  previousServers: ReadonlySet<string> = new Set(),
): Set<string> => {
  const servers = new Set<string>();
  for (const { url } of [configuration.emby, configuration.jellyfin]) {
    const host = URL.parse(url)?.host;
    if (host) servers.add(host);
  }
  for (const host of previousServers) {
    if (!servers.has(host)) networkClient.clearDomainLimit(host);
  }
  for (const host of servers) networkClient.setDomainLimit(host, 5, MEDIA_SERVER_CONCURRENCY);
  for (const host of DMM_IMAGE_HOSTS) networkClient.setDomainLimit(host, 5, DMM_IMAGE_CONCURRENCY);

  const javdbHosts = new Set([
    ...OFFICIAL_SITE_HOSTS[Website.JAVDB],
    new URL(resolveSiteUrl(configuration.network, Website.JAVDB)).host,
  ]);
  const delaySeconds = Math.max(0, Math.trunc(configuration.scrape.javdbDelaySeconds));
  for (const host of javdbHosts) {
    if (delaySeconds > 0) {
      networkClient.setDomainInterval(host, delaySeconds * 1000, 1, 1);
    } else {
      networkClient.clearDomainLimit(host);
    }
  }
  return servers;
};

export const createScrapeExecutionPolicy = (
  configuration: Configuration,
  onRest: (message: string) => void,
): ScrapeExecutionPolicy => ({
  concurrency: getScrapeConcurrency(configuration),
  restGate:
    configuration.scrape.restDuration > 0
      ? new ScrapeRestGate(configuration.scrape.restAfterCount, configuration.scrape.restDuration, onRest)
      : null,
});
