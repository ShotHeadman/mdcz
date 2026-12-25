import { type Configuration, resolveSiteUrl } from "@mdcz/shared/config";
import { ProxyType, Website } from "@mdcz/shared/enums";

export interface ComputedConfiguration {
  proxyUrl?: string;
  directSites: ReadonlySet<Website>;
  siteCookies: Partial<Record<Website, string>>;
  siteUrls: Partial<Record<Website, string>>;
  networkTimeoutMs: number;
  networkRetryCount: number;
  enabledSites: Set<Website>;
  orderedSites: Website[];
}

const normalizeProxyUrl = (configuration: Configuration): string | undefined => {
  const { proxyType } = configuration.network;
  const proxy = configuration.network.proxy.trim();
  if (proxyType === ProxyType.NONE || !proxy) return undefined;
  if (/^[a-z][a-z0-9+.-]*:\/\//iu.test(proxy)) {
    return proxy;
  }

  return `${proxyType}://${proxy}`;
};

export const buildComputedConfiguration = (configuration: Configuration): ComputedConfiguration => {
  const proxyUrl = normalizeProxyUrl(configuration);
  const orderedSites = [...new Set(configuration.scrape.sites)];
  const { javdbCookie, javbusCookie, fantiaCookie } = configuration.network;

  return {
    proxyUrl,
    directSites: new Set(configuration.network.directSites),
    siteCookies: {
      [Website.JAVDB]: javdbCookie.trim(),
      [Website.JAVBUS]: javbusCookie.trim(),
      [Website.FANTIA]: fantiaCookie.trim(),
    },
    siteUrls: {
      [Website.JAVDB]: resolveSiteUrl(configuration.network, Website.JAVDB),
      [Website.JAVBUS]: resolveSiteUrl(configuration.network, Website.JAVBUS),
    },
    networkTimeoutMs: Math.max(1, Math.trunc(configuration.network.timeout * 1000)),
    networkRetryCount: Math.max(0, Math.trunc(configuration.network.retryCount)),
    enabledSites: new Set(orderedSites),
    orderedSites,
  };
};

/** Non-crawler requests follow the global proxy unless the caller or target address opts out. */
export const resolveSiteProxyUrl = (computed: ComputedConfiguration, site?: Website): string | undefined =>
  site && computed.directSites.has(site) ? undefined : computed.proxyUrl;

export const siteNetworkKey = (computed: ComputedConfiguration, site: Website): string =>
  JSON.stringify([
    resolveSiteProxyUrl(computed, site) ?? null,
    computed.siteCookies[site] ?? null,
    computed.siteUrls[site] ?? null,
  ]);
