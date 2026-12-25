interface DownloadLogger {
  info(message: string): void;
  warn(message: string): void;
}

export interface ActiveCooldown {
  cooldownUntil: number;
  remainingMs: number;
}

export interface ImageHostCooldownFailurePolicy {
  threshold: number;
  windowMs: number;
  cooldownMs: number;
}

export interface ImageHostCooldownStore {
  getActiveCooldown(key: string): ActiveCooldown | null | undefined;
  isCoolingDown(key: string): boolean;
  recordFailure(
    key: string,
    policy: ImageHostCooldownFailurePolicy,
  ): { cooldownUntil?: number | null; failureCount: number } | null;
  reset(key: string): void;
  clear?(): void;
}

export class MemoryImageHostCooldownStore implements ImageHostCooldownStore {
  private readonly entries = new Map<string, { failures: number[]; cooldownUntil?: number }>();

  getActiveCooldown(key: string): ActiveCooldown | null {
    const cooldownUntil = this.entries.get(key)?.cooldownUntil;
    if (!cooldownUntil) return null;
    const remainingMs = cooldownUntil - Date.now();
    if (remainingMs <= 0) {
      this.reset(key);
      return null;
    }
    return { cooldownUntil, remainingMs };
  }

  isCoolingDown(key: string): boolean {
    return this.getActiveCooldown(key) !== null;
  }

  recordFailure(
    key: string,
    policy: ImageHostCooldownFailurePolicy,
  ): { cooldownUntil?: number | null; failureCount: number } {
    const now = Date.now();
    const entry = this.entries.get(key) ?? { failures: [] };
    const failures = [...entry.failures.filter((timestamp) => now - timestamp <= policy.windowMs), now];
    const cooldownUntil = failures.length >= policy.threshold ? now + policy.cooldownMs : entry.cooldownUntil;
    this.entries.set(key, { failures, cooldownUntil });
    return { cooldownUntil, failureCount: failures.length };
  }

  reset(key: string): void {
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }
}

const IMAGE_HOST_COOLDOWN_MS = 5 * 60 * 1000;
const IMAGE_HOST_FAILURE_POLICY: ImageHostCooldownFailurePolicy = {
  threshold: 3,
  windowMs: IMAGE_HOST_COOLDOWN_MS,
  cooldownMs: IMAGE_HOST_COOLDOWN_MS,
};
/** Downloads running side by side fail together when their host has a hiccup; that is one failure, not several. */
const IMAGE_HOST_FAILURE_BURST_MS = 1_000;
const IMAGE_HOST_COOLDOWN_STATUS_CODES = new Set([408, 429]);

const formatCooldownDetails = (cooldownUntil: number, remainingMs: number): string =>
  `${remainingMs}ms remaining until ${new Date(cooldownUntil).toISOString()}`;

const parseHttpStatus = (message?: string): number | null => {
  const match = message?.match(/\bHTTP (\d{3})\b/u);
  if (!match) {
    return null;
  }

  const status = Number.parseInt(match[1], 10);
  return Number.isFinite(status) ? status : null;
};

const shouldRecordImageHostFailure = (status?: number, reason?: string): boolean => {
  const resolvedStatus = typeof status === "number" && status > 0 ? status : parseHttpStatus(reason);
  if (resolvedStatus === null) {
    return false;
  }

  return IMAGE_HOST_COOLDOWN_STATUS_CODES.has(resolvedStatus) || resolvedStatus >= 500;
};

export const normalizeUrl = (input?: string): string | null => {
  if (!input) {
    return null;
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return null;
  }

  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }

  return null;
};

export const getUrlHost = (url: string): string | null => {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
};

export class ImageHostCooldownTracker {
  private readonly loggedCooldownUntilByImageHost = new Map<string, number>();
  private readonly countedFailureAtByImageHost = new Map<string, number>();

  constructor(
    private readonly store: ImageHostCooldownStore,
    private readonly logger: DownloadLogger,
  ) {}

  filterUrls(urls: string[]): string[] {
    return urls.filter((url) => !this.shouldSkipUrl(url));
  }

  shouldSkipUrl(url: string): boolean {
    const cooldownState = this.getActiveCooldown(url);
    if (!cooldownState) {
      const host = getUrlHost(url);
      if (host) {
        this.clearLoggedCooldown(host);
      }
      return false;
    }

    this.logCooldownSkip(url, cooldownState.host, cooldownState.activeCooldown);
    return true;
  }

  reset(url: string): void {
    const host = getUrlHost(url);
    if (!host) {
      return;
    }

    this.clearLoggedCooldown(host);
    this.store.reset(host);
  }

  resetAll(): void {
    this.store.clear?.();
    this.loggedCooldownUntilByImageHost.clear();
    this.countedFailureAtByImageHost.clear();
  }

  recordFailure(url: string, reason?: string, status?: number): void {
    const host = getUrlHost(url);
    if (!host || this.store.isCoolingDown(host) || !shouldRecordImageHostFailure(status, reason)) {
      return;
    }
    const now = Date.now();
    if (now - (this.countedFailureAtByImageHost.get(host) ?? 0) < IMAGE_HOST_FAILURE_BURST_MS) return;
    this.countedFailureAtByImageHost.set(host, now);

    const state = this.store.recordFailure(host, IMAGE_HOST_FAILURE_POLICY);
    if (state?.cooldownUntil) {
      this.logger.warn(
        `Image host cooldown opened for ${host} for ${IMAGE_HOST_COOLDOWN_MS}ms (${formatCooldownDetails(
          state.cooldownUntil,
          Math.max(0, state.cooldownUntil - Date.now()),
        )}) after ${state.failureCount} failures (${reason ?? "request failed"})`,
      );
    }
  }

  private getActiveCooldown(url: string): { host: string; activeCooldown: ActiveCooldown } | null {
    const host = getUrlHost(url);
    if (!host) {
      return null;
    }

    const activeCooldown = this.store.getActiveCooldown(host);
    return activeCooldown ? { host, activeCooldown } : null;
  }

  private logCooldownSkip(url: string, host: string, activeCooldown: ActiveCooldown): void {
    if (this.loggedCooldownUntilByImageHost.get(host) === activeCooldown.cooldownUntil) {
      return;
    }

    this.loggedCooldownUntilByImageHost.set(host, activeCooldown.cooldownUntil);
    this.logger.warn(
      `Skipping ${url}: image host cooldown active for ${host} (${formatCooldownDetails(
        activeCooldown.cooldownUntil,
        activeCooldown.remainingMs,
      )})`,
    );
  }

  private clearLoggedCooldown(host: string): void {
    this.loggedCooldownUntilByImageHost.delete(host);
  }
}
