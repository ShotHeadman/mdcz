import { randomUUID } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { BlockList, isIP } from "node:net";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Website } from "@mdcz/shared/enums";
import type { FailureReason } from "@mdcz/shared/siteResults";
import { type Browser, Impit, type RequestInit as ImpitFetchInit } from "impit";
import { createAbortError, isAbortError } from "../scrape/utils/abort";
import { parseImageDimensions } from "../scrape/utils/image";
import { runtimeLoggerService } from "../shared";
import { parseRetryAfterMs } from "../shared/utils";
import type { RuntimeJsonResponse } from "./index";
import {
  getCrawlerExecutionSource,
  getNetworkSignal,
  isUnrecoverableNetworkError,
  preserveNetworkExecutionContext,
} from "./networkExecution";
import { RateLimiter } from "./RateLimiter";
import {
  classifyBlockedPage,
  failureReasonForStatus,
  isDmmPlaceholder,
  SiteError,
  toTransportSiteError,
} from "./siteError";

const RETRY_STATUS_CODE = 429;
const RETRY_AFTER_CAP_MS = 15_000;
const RETRYABLE_STATUS_CODES = new Set([408, 500, 502, 503, 504]);
const PROBE_FALLBACK_STATUS_CODES = new Set([403, 405, 501]);
const PROBE_RANGE_HEADER = "bytes=0-0";
const IMAGE_METADATA_PROBE_BYTES = 64 * 1024;
const IMAGE_METADATA_PROBE_RETRY_BYTES = 256 * 1024;
const ERROR_BODY_PREVIEW_BYTES = 64 * 1024;
type HeaderInit = ConstructorParameters<typeof Headers>[0];
// impit accepts `timeout: null` to disable timeouts; every request here sets one, and the runtime network contracts only allow numbers.
type ImpitRequestInit = Omit<ImpitFetchInit, "timeout"> & { timeout?: number; bypassProxy?: boolean };

const localNetworks = new BlockList();
localNetworks.addSubnet("127.0.0.0", 8);
localNetworks.addSubnet("10.0.0.0", 8);
localNetworks.addSubnet("172.16.0.0", 12);
localNetworks.addSubnet("192.168.0.0", 16);
localNetworks.addSubnet("169.254.0.0", 16);
localNetworks.addSubnet("100.64.0.0", 10);
localNetworks.addAddress("::1", "ipv6");
localNetworks.addSubnet("fc00::", 7, "ipv6");
localNetworks.addSubnet("fe80::", 10, "ipv6");

export const isLocalNetworkUrl = (url: string): boolean => {
  const host = new URL(url).hostname.replace(/^\[|\]$/gu, "").toLowerCase();
  const family = isIP(host);
  if (family !== 0) return localNetworks.check(host, family === 6 ? "ipv6" : "ipv4");
  return host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || !host.includes(".");
};
export interface RawNetworkResponse {
  readonly status: number;
  readonly statusText: string;
  readonly headers: Headers;
  readonly ok: boolean;
  readonly url: string;
  readonly body: ReadableStream<Uint8Array> | null;
  arrayBuffer(): Promise<ArrayBuffer>;
  bytes(): Promise<Uint8Array>;
  text(): Promise<string>;
  json(): Promise<unknown>;
  clone(): Response;
  abort(): void;
}

export interface RawNetworkRequest {
  url: string;
  init: ImpitRequestInit & {
    headers: Headers;
    timeout: number;
  };
}

export type RawNetworkDispatch = (
  request: RawNetworkRequest,
  dispatch: () => Promise<RawNetworkResponse>,
) => Promise<RawNetworkResponse>;
type ProbeMethod = "HEAD" | "GET";
type ProbeOptions = Omit<ImpitRequestInit, "method"> & {
  method?: ProbeMethod;
  captureImageSize?: boolean;
};
type DownloadOptions = Omit<ImpitRequestInit, "method"> & {
  expectedBytes?: number;
  readTimeoutMs?: number;
  totalTimeoutMs?: number;
};

export interface NetworkCookieJar {
  getCookieString(url: string): Promise<string> | string;
  setCookie(cookie: string, url: string, cb?: unknown): Promise<void> | void;
}

export interface NetworkSession {
  getText(url: string, init?: Omit<ImpitRequestInit, "method">): Promise<string>;
}

export interface SiteRequestConfig {
  id: string;
  /** `site` is the crawler the request belongs to, which identifies mirrors that the host alone cannot. */
  matches: (url: URL, site: Website | undefined) => boolean;
  headers?: HeaderInit | ((url: URL) => HeaderInit | undefined);
  /** Recognizes pages this site serves in place of the requested resource. */
  classifyBlockedPage?: (body: string) => FailureReason | null;
}

export interface SiteRequestConfigRegistrar {
  registerSiteRequestConfig(config: SiteRequestConfig): void;
  registerSiteRequestConfigs(configs: readonly SiteRequestConfig[]): void;
}

export interface NetworkClientOptions {
  timeoutMs?: number;
  browserImpersonation?: Browser;
  /** Receives the crawler site a request belongs to, if any, so sites can opt out of the proxy. */
  getProxyUrl?: (site?: Website) => string | undefined;
  getTimeoutMs?: () => number | undefined;
  getRetryCount?: () => number | undefined;
  rateLimiter?: RateLimiter;
  siteRequestConfigs?: readonly SiteRequestConfig[];
  rawDispatch?: RawNetworkDispatch;
}

export interface ProbeResult {
  ok: boolean;
  status: number;
  contentLength: number | null;
  resolvedUrl: string;
  width?: number;
  height?: number;
  /** Only full GET probes read the page, so only they report why it failed. */
  reason?: FailureReason;
  /** The whole image, when the server ignored the range and sent all of it; saves fetching it twice. */
  body?: Uint8Array;
}

interface RequestBehavior<TResult> {
  allowNonOkResponse?: boolean;
  retryLogPrefix?: string;
  /** False for a caller that reads "too many requests" itself and sets its own pace. */
  retryRateLimited?: boolean;
  transformResponse?: (response: RawNetworkResponse) => Promise<TResult> | TResult;
}

export class NetworkClient implements SiteRequestConfigRegistrar {
  private readonly logger = runtimeLoggerService.getLogger("NetworkClient");

  private readonly options: Required<Pick<NetworkClientOptions, "timeoutMs" | "browserImpersonation">> &
    Pick<NetworkClientOptions, "getProxyUrl" | "getTimeoutMs" | "getRetryCount">;

  private readonly rateLimiter: RateLimiter;

  private readonly siteRequestConfigs: SiteRequestConfig[] = [];

  private readonly rawDispatch?: RawNetworkDispatch;

  private readonly clientsByProxy = new Map<string, Impit>();

  constructor(options: NetworkClientOptions = {}) {
    this.options = {
      timeoutMs: options.timeoutMs ?? 10_000,
      browserImpersonation: options.browserImpersonation ?? "chrome142",
      getProxyUrl: options.getProxyUrl,
      getTimeoutMs: options.getTimeoutMs,
      getRetryCount: options.getRetryCount,
    };
    this.rateLimiter = options.rateLimiter ?? new RateLimiter(5);
    this.rawDispatch = options.rawDispatch;
    this.registerSiteRequestConfigs(options.siteRequestConfigs ?? []);
  }

  setDomainInterval(domain: string, intervalMs: number, intervalCap = 1, concurrency = 1): void {
    this.rateLimiter.setDomainInterval(domain, intervalMs, intervalCap, concurrency);
  }

  setDomainLimit(domain: string, requestsPerSecond: number, concurrency = 1): void {
    this.rateLimiter.setDomainLimit(domain, requestsPerSecond, concurrency);
  }

  clearDomainLimit(domain: string): void {
    this.rateLimiter.clearDomainLimit(domain);
  }

  async getText(url: string, init: Omit<ImpitRequestInit, "method"> = {}): Promise<string> {
    return await this.requestText(url, { ...init, method: "GET" });
  }

  async getJson<T>(url: string, init: Omit<ImpitRequestInit, "method"> = {}): Promise<T> {
    return this.parseJson<T>(url, await this.requestText(url, { ...init, method: "GET" }));
  }

  async getContent(url: string, init: Omit<ImpitRequestInit, "method"> = {}): Promise<Uint8Array> {
    const response = await this.request(url, {
      ...init,
      method: "GET",
    });

    return response.bytes();
  }

  async postText(url: string, body: string, init: Omit<ImpitRequestInit, "method" | "body"> = {}): Promise<string> {
    return await this.requestText(url, { ...init, method: "POST", body });
  }

  async deleteText(url: string, init: Omit<ImpitRequestInit, "method" | "body"> = {}): Promise<string> {
    return await this.requestText(url, { ...init, method: "DELETE" });
  }

  async postJson<TResponse>(
    url: string,
    payload: unknown,
    init: Omit<ImpitRequestInit, "method" | "body"> = {},
  ): Promise<TResponse> {
    const headers = new Headers(init.headers);
    headers.set("content-type", "application/json");
    const text = await this.requestText(url, { ...init, method: "POST", headers, body: JSON.stringify(payload) });
    return this.parseJson<TResponse>(url, text);
  }

  async postJsonDetailed<TResponse>(
    url: string,
    payload: unknown,
    init: Omit<ImpitRequestInit, "method" | "body"> = {},
  ): Promise<RuntimeJsonResponse<TResponse>> {
    const headers = new Headers(init.headers);
    headers.set("content-type", "application/json");

    return await this.executeRequest(
      url,
      {
        ...init,
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      },
      undefined,
      {
        allowNonOkResponse: true,
        retryRateLimited: false,
        transformResponse: async (response) => ({
          ok: response.ok,
          status: response.status,
          statusText: response.statusText,
          resolvedUrl: response.url || url,
          headers: response.headers,
          data: await this.parseJsonResponseBody<TResponse>(response),
        }),
      },
    );
  }

  async postContent(
    url: string,
    body: Uint8Array,
    init: Omit<ImpitRequestInit, "method" | "body"> = {},
  ): Promise<void> {
    await this.request(url, {
      ...init,
      method: "POST",
      body,
    });
  }

  async download(url: string, outputPath: string, init: DownloadOptions = {}): Promise<string> {
    const { expectedBytes, totalTimeoutMs, readTimeoutMs: idleTimeout, ...requestInit } = init;
    const timeout = requestInit.timeout ?? this.resolveTimeoutMs();
    // Large assets can take longer than a single request timeout even while chunks keep arriving.
    const largeDownload = (expectedBytes ?? 0) > IMAGE_METADATA_PROBE_RETRY_BYTES;
    const readTimeoutMs = idleTimeout ?? (largeDownload ? timeout : undefined);
    const totalTimeoutSignal = totalTimeoutMs ? AbortSignal.timeout(totalTimeoutMs) : undefined;
    const signal =
      requestInit.signal && totalTimeoutSignal
        ? AbortSignal.any([requestInit.signal, totalTimeoutSignal])
        : (requestInit.signal ?? totalTimeoutSignal);
    const temporaryPath = `${outputPath}.${randomUUID()}.download.part`;
    await mkdir(path.dirname(outputPath), { recursive: true });
    try {
      await this.executeRequest(
        url,
        {
          ...requestInit,
          method: "GET",
          signal,
          timeout: totalTimeoutMs ?? (largeDownload ? Math.max(timeout, 30_000) : timeout),
        },
        undefined,
        {
          transformResponse: async (response) => {
            if (isDmmPlaceholder(response.url || url)) {
              response.abort();
              throw new SiteError("not_found", `DMM returned a placeholder for ${url}`);
            }
            // Sites answer a dead or refused file with a page of their own and status 200.
            if (response.headers.get("content-type")?.toLowerCase().startsWith("text/html")) {
              response.abort();
              throw new SiteError("not_found", `A web page was served instead of ${url}`);
            }
            if (!response.body) throw new Error(`Download response has no body: ${url}`);
            const handle = await open(temporaryPath, "w");
            try {
              const reader = response.body.getReader();
              while (true) {
                let timer: ReturnType<typeof setTimeout> | undefined;
                const chunk = readTimeoutMs
                  ? await Promise.race([
                      reader.read(),
                      new Promise<never>((_, reject) => {
                        timer = setTimeout(() => {
                          response.abort();
                          reject(new Error(`Download body timed out after ${readTimeoutMs}ms: ${url}`));
                        }, readTimeoutMs);
                      }),
                    ]).finally(() => clearTimeout(timer))
                  : await reader.read();
                if (chunk.done) break;
                if (chunk.value) await handle.write(chunk.value);
              }
            } finally {
              await handle.close();
            }
            await rename(temporaryPath, outputPath);
            return outputPath;
          },
        },
      );
      return outputPath;
    } catch (error) {
      await rm(temporaryPath, { force: true });
      if (totalTimeoutSignal?.aborted && !requestInit.signal?.aborted) {
        throw new Error(`Download timed out after ${totalTimeoutMs}ms: ${url}`, { cause: error });
      }
      throw error;
    }
  }

  async head(url: string, init: Omit<ImpitRequestInit, "method"> = {}): Promise<{ status: number; ok: boolean }> {
    const { status, ok } = await this.probe(url, init);

    return {
      status,
      ok,
    };
  }

  async probe(url: string, init: ProbeOptions = {}): Promise<ProbeResult> {
    const { captureImageSize = false, ...requestInit } = init;
    if (captureImageSize) {
      return await this.probeWithImageSize(url, requestInit);
    }

    const method = requestInit.method ?? "HEAD";
    if (method === "GET") {
      const response = await this.requestForProbe(url, {
        ...requestInit,
        method: "GET",
      });
      const result = this.toProbeResult(url, response);
      if (result.reason === "not_found") return result;
      const reason =
        this.classifyBlockedPage(result.resolvedUrl, await response.text()) ??
        (response.ok ? undefined : failureReasonForStatus(response.status));
      return reason ? { ...result, ok: false, reason } : result;
    }

    const response = await this.requestForProbe(url, {
      ...requestInit,
      method: "HEAD",
    });
    if (response.ok || !PROBE_FALLBACK_STATUS_CODES.has(response.status)) {
      return this.toProbeResult(url, response);
    }

    const fallbackResponse = await this.requestForProbe(url, {
      ...requestInit,
      method: "GET",
      headers: this.buildProbeHeaders(requestInit.headers, PROBE_RANGE_HEADER),
    });

    const result = this.toProbeResult(url, fallbackResponse);
    fallbackResponse.abort();
    return result;
  }

  createSession(options: { cookieJar?: NetworkCookieJar } = {}): NetworkSession {
    const { cookieJar } = options;
    const clientsByProxy = new Map<string, Impit>();

    return {
      getText: async (url: string, init: Omit<ImpitRequestInit, "method"> = {}) => {
        let client: Impit | undefined;
        if (cookieJar) {
          const proxyUrl = this.resolveProxyUrl(url, init.bypassProxy);
          client = clientsByProxy.get(proxyUrl ?? "");
          if (!client) {
            client = this.createImpitClient(cookieJar, proxyUrl);
            clientsByProxy.set(proxyUrl ?? "", client);
          }
        }
        const response = await this.executeRequest(
          url,
          {
            ...init,
            method: "GET",
          },
          client,
        );
        return response.text();
      },
    };
  }

  registerSiteRequestConfig(config: SiteRequestConfig): void {
    const existingIndex = this.siteRequestConfigs.findIndex((candidate) => candidate.id === config.id);
    if (existingIndex >= 0) {
      this.siteRequestConfigs.splice(existingIndex, 1, config);
      return;
    }

    this.siteRequestConfigs.push(config);
  }

  registerSiteRequestConfigs(configs: readonly SiteRequestConfig[]): void {
    for (const config of configs) {
      this.registerSiteRequestConfig(config);
    }
  }

  private toProbeResult(url: string, response: RawNetworkResponse): ProbeResult {
    const resolvedUrl = response.url || url;
    if (isDmmPlaceholder(resolvedUrl)) {
      response.abort();
      return {
        status: response.status,
        ok: false,
        contentLength: this.parseResponseContentLength(response),
        resolvedUrl,
        reason: "not_found",
      };
    }
    return {
      status: response.status,
      ok: response.ok,
      contentLength: this.parseResponseContentLength(response),
      resolvedUrl,
    };
  }

  private async probeWithImageSize(url: string, init: Omit<ProbeOptions, "captureImageSize">): Promise<ProbeResult> {
    const firstAttempt = await this.requestProbeWithImageSize(url, init, IMAGE_METADATA_PROBE_BYTES);
    if (!this.shouldRetryProbeWithImageSize(firstAttempt.response, firstAttempt.result, IMAGE_METADATA_PROBE_BYTES)) {
      return firstAttempt.result;
    }

    const secondAttempt = await this.requestProbeWithImageSize(url, init, IMAGE_METADATA_PROBE_RETRY_BYTES);
    return secondAttempt.result;
  }

  private async requestProbeWithImageSize(
    url: string,
    init: Omit<ProbeOptions, "captureImageSize">,
    byteCount: number,
  ): Promise<{ response: RawNetworkResponse; result: ProbeResult }> {
    const response = await this.requestForProbe(url, {
      ...init,
      method: "GET",
      headers: this.buildProbeHeaders(init.headers, this.buildProbeRangeValue(byteCount)),
    });

    return {
      response,
      result: await this.toProbeResultWithImageSize(url, response),
    };
  }

  private shouldRetryProbeWithImageSize(response: RawNetworkResponse, result: ProbeResult, byteCount: number): boolean {
    if (this.hasProbeImageSize(result) || !result.ok || byteCount >= IMAGE_METADATA_PROBE_RETRY_BYTES) {
      return false;
    }

    if (response.status !== 206) {
      return false;
    }

    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    return !contentType || contentType.startsWith("image/jpeg");
  }

  private hasProbeImageSize(result: ProbeResult): result is ProbeResult & { width: number; height: number } {
    return (
      typeof result.width === "number" && result.width > 0 && typeof result.height === "number" && result.height > 0
    );
  }

  private async request(url: string, init: ImpitRequestInit): Promise<RawNetworkResponse> {
    return this.executeRequest(url, init);
  }

  private async requestText(url: string, init: ImpitRequestInit): Promise<string> {
    return await this.executeRequest(url, init, undefined, {
      transformResponse: async (response) => {
        const text = await response.text();
        const reason = this.classifyBlockedPage(response.url || url, text);
        if (reason) {
          throw new SiteError(reason, `${reason} page served for ${url}`, { httpStatus: response.status });
        }
        return text;
      },
    });
  }

  private parseJson<T>(url: string, text: string): T {
    try {
      return JSON.parse(text) as T;
    } catch (error) {
      throw new SiteError("parse_error", `Invalid JSON from ${url}`, { cause: error });
    }
  }

  private async requestForProbe(url: string, init: ImpitRequestInit): Promise<RawNetworkResponse> {
    return this.executeRequest(url, init, undefined, {
      allowNonOkResponse: true,
      retryLogPrefix: `probe ${url}`,
    });
  }

  private async executeRequest<TResult = RawNetworkResponse>(
    url: string,
    requestInit: ImpitRequestInit,
    client?: Impit,
    behavior: RequestBehavior<TResult> = {},
  ): Promise<TResult> {
    const scopeSignal = getNetworkSignal();
    const init = scopeSignal
      ? {
          ...requestInit,
          signal: requestInit.signal ? AbortSignal.any([requestInit.signal, scopeSignal]) : scopeSignal,
        }
      : requestInit;
    const budget = getCrawlerExecutionSource()?.budget;
    let dispatched = false;
    budget?.pause();
    try {
      return await this.rateLimiter.schedule(
        url,
        preserveNetworkExecutionContext(async () => {
          dispatched = true;
          budget?.resume();
          return await this.runRequest(url, init, client, behavior);
        }),
        init.signal,
      );
    } finally {
      if (!dispatched) budget?.resume();
    }
  }

  private async runRequest<TResult>(
    url: string,
    init: ImpitRequestInit,
    client: Impit | undefined,
    behavior: RequestBehavior<TResult>,
  ): Promise<TResult> {
    if (init.signal?.aborted) {
      throw createAbortError();
    }

    const maxRetries = this.resolveRetryCount();
    let attempt = 0;
    const transformResponse = behavior.transformResponse ?? ((response: RawNetworkResponse) => response as TResult);
    const retryTransportError = async (error: unknown): Promise<void> => {
      if (
        isAbortError(error) ||
        isUnrecoverableNetworkError(error) ||
        error instanceof SiteError ||
        init.signal?.aborted
      ) {
        throw error;
      }
      if (attempt >= maxRetries) {
        throw toTransportSiteError(error, url);
      }

      const delayMs = this.getRetryDelayMsForAttempt(attempt);
      attempt += 1;
      this.logger.warn(
        `Retrying ${behavior.retryLogPrefix ?? url} (${attempt}/${maxRetries}) after ${delayMs}ms due to transport error: ${error instanceof Error ? error.message : String(error)}`,
      );
      await this.waitForRetryDelay(delayMs, init.signal);
    };

    while (true) {
      let response: RawNetworkResponse;
      try {
        response = await this.fetchOnce(url, init, client);
      } catch (error) {
        await retryTransportError(error);
        continue;
      }

      if (!response.ok) {
        if (attempt < maxRetries && this.shouldRetryResponse(response, behavior.retryRateLimited)) {
          const delayMs = this.getRetryDelayMs(response, attempt);
          attempt += 1;
          this.logger.warn(
            `Retrying ${behavior.retryLogPrefix ?? url} (${attempt}/${maxRetries}) after ${delayMs}ms due to HTTP ${response.status}`,
          );
          await this.waitForRetryDelay(delayMs, init.signal);
          continue;
        }

        if (!behavior.allowNonOkResponse) {
          throw await this.toHttpError(url, response);
        }
      }

      try {
        return await transformResponse(response);
      } catch (error) {
        await retryTransportError(error);
      }
    }
  }

  private async waitForRetryDelay(delayMs: number, signal?: AbortSignal): Promise<void> {
    if (!signal) {
      await sleep(delayMs);
      return;
    }

    if (signal.aborted) {
      throw createAbortError();
    }

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, delayMs);

      const onAbort = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        reject(createAbortError());
      };

      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  private async fetchOnce(url: string, init: ImpitRequestInit, client?: Impit): Promise<RawNetworkResponse> {
    if (init.signal?.aborted) {
      throw createAbortError();
    }

    const { bypassProxy, ...requestInit } = init;
    const currentClient = client ?? this.getClient(this.resolveProxyUrl(url, bypassProxy));
    const headers = new Headers(requestInit.headers);
    this.applySiteRequestConfig(url, headers);

    const finalInit = {
      ...requestInit,
      timeout: requestInit.timeout ?? this.resolveTimeoutMs(),
      headers,
    };
    const dispatch = async (): Promise<RawNetworkResponse> => await currentClient.fetch(url, finalInit);
    return this.rawDispatch ? await this.rawDispatch({ url, init: finalInit }, dispatch) : await dispatch();
  }

  private async toHttpError(url: string, response: RawNetworkResponse): Promise<SiteError> {
    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    const readable = !contentType || contentType.startsWith("text/") || contentType.includes("json");
    let body = "";
    if (readable && response.body) {
      // Block pages identify themselves early; reading only a preview keeps large error bodies off the wire.
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let received = 0;
      while (received < ERROR_BODY_PREVIEW_BYTES) {
        const chunk = await reader.read().catch(() => ({ done: true as const, value: undefined }));
        if (chunk.done) break;
        received += chunk.value.byteLength;
        body += decoder.decode(chunk.value, { stream: true });
      }
      await reader.cancel().catch(() => undefined);
    }
    return new SiteError(
      this.classifyBlockedPage(response.url || url, body) ?? failureReasonForStatus(response.status),
      `HTTP ${response.status} ${response.statusText} for ${url}`,
      {
        httpStatus: response.status,
        retryAfterMs: parseRetryAfterMs(response.headers.get("retry-after")) ?? undefined,
      },
    );
  }

  private async parseJsonResponseBody<T>(response: RawNetworkResponse): Promise<T | string | null> {
    if (response.status === 204) {
      return null;
    }

    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    if (contentType.includes("json")) {
      return (await response.json()) as T;
    }

    const text = await response.text();
    if (!text.trim()) {
      return null;
    }

    try {
      return JSON.parse(text) as T;
    } catch {
      return text;
    }
  }

  private buildProbeRangeValue(byteCount: number): string {
    return `bytes=0-${Math.max(0, byteCount - 1)}`;
  }

  private buildProbeHeaders(headersInit: ImpitRequestInit["headers"], rangeValue: string): Headers {
    const headers = new Headers(headersInit);
    headers.set("range", headers.get("range") ?? rangeValue);
    return headers;
  }

  private async toProbeResultWithImageSize(url: string, response: RawNetworkResponse): Promise<ProbeResult> {
    const result = this.toProbeResult(url, response);
    const contentType = response.headers.get("content-type")?.toLowerCase();
    const bodyLength = this.parseContentLength(response.headers.get("content-length"));
    if (
      !result.ok ||
      (contentType && !contentType.startsWith("image/")) ||
      (response.status === 200 &&
        ((bodyLength !== null && bodyLength > IMAGE_METADATA_PROBE_RETRY_BYTES) ||
          (bodyLength === null && !response.body)))
    ) {
      // A server that ignores the range keeps sending the whole image down a connection nobody reads.
      response.abort();
      return result;
    }

    try {
      let complete = response.status === 200;
      let bytes: Uint8Array;
      if (response.status === 200 && bodyLength === null && response.body) {
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        try {
          for (let part = await reader.read(); !part.done; part = await reader.read()) {
            chunks.push(part.value);
            total += part.value.byteLength;
            if (total > IMAGE_METADATA_PROBE_RETRY_BYTES) {
              complete = false;
              response.abort();
              await reader.cancel().catch(() => undefined);
              break;
            }
          }
        } finally {
          reader.releaseLock();
        }
        bytes = Buffer.concat(chunks, Math.min(total, IMAGE_METADATA_PROBE_RETRY_BYTES));
      } else {
        bytes = await response.bytes();
      }
      const dimensions = parseImageDimensions(bytes);
      if (!dimensions) return result;
      return {
        ...result,
        contentLength: result.contentLength ?? (complete ? bytes.byteLength : null),
        width: dimensions.width,
        height: dimensions.height,
        ...(complete ? { body: bytes } : {}),
      };
    } catch {
      return result;
    }
  }

  private parseContentLength(value: string | null): number | null {
    if (!value) {
      return null;
    }

    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }

  private parseResponseContentLength(response: RawNetworkResponse): number | null {
    const contentRange = response.headers.get("content-range");
    if (contentRange) {
      const match = contentRange.match(/\/(\d+)$/u);
      if (match) {
        const parsed = Number.parseInt(match[1], 10);
        if (Number.isFinite(parsed) && parsed >= 0) {
          return parsed;
        }
      }
    }

    return this.parseContentLength(response.headers.get("content-length"));
  }

  private getRetryAfterDelayMs(response: RawNetworkResponse): number | null {
    if (response.status !== RETRY_STATUS_CODE) {
      return null;
    }

    const rawRetryAfter = response.headers.get("retry-after");
    const parsed = parseRetryAfterMs(rawRetryAfter);
    if (parsed === null) {
      return null;
    }

    return Math.min(parsed, RETRY_AFTER_CAP_MS);
  }

  private shouldRetryResponse(response: RawNetworkResponse, retryRateLimited = true): boolean {
    if (response.status === RETRY_STATUS_CODE) {
      return retryRateLimited && this.getRetryAfterDelayMs(response) !== null;
    }

    return RETRYABLE_STATUS_CODES.has(response.status);
  }

  private getRetryDelayMs(response: RawNetworkResponse, attempt: number): number {
    const retryAfterMs = this.getRetryAfterDelayMs(response);
    if (retryAfterMs !== null) {
      return retryAfterMs;
    }

    return this.getRetryDelayMsForAttempt(attempt);
  }

  private getRetryDelayMsForAttempt(attempt: number): number {
    return Math.min(1000 * 2 ** attempt, RETRY_AFTER_CAP_MS);
  }

  private resolveTimeoutMs(): number {
    const value = this.options.getTimeoutMs?.() ?? this.options.timeoutMs;
    return Math.max(1, Math.trunc(value));
  }

  private resolveRetryCount(): number {
    const value = this.options.getRetryCount?.();
    if (value === undefined) {
      return 1;
    }

    return Math.max(0, Math.trunc(value));
  }

  private resolveProxyUrl(url: string, bypassProxy?: boolean): string | undefined {
    return bypassProxy || isLocalNetworkUrl(url)
      ? undefined
      : this.options.getProxyUrl?.(getCrawlerExecutionSource()?.website);
  }

  private getClient(proxyUrl: string | undefined): Impit {
    let client = this.clientsByProxy.get(proxyUrl ?? "");
    if (!client) {
      // Requests go either through the global proxy or direct, so any other cached proxy has been replaced.
      const liveKeys = new Set([proxyUrl ?? "", this.options.getProxyUrl?.() ?? "", ""]);
      for (const key of this.clientsByProxy.keys()) {
        if (!liveKeys.has(key)) this.clientsByProxy.delete(key);
      }
      client = this.createImpitClient(undefined, proxyUrl);
      this.clientsByProxy.set(proxyUrl ?? "", client);
    }
    return client;
  }

  private createImpitClient(cookieJar: NetworkCookieJar | undefined, proxyUrl: string | undefined): Impit {
    return new Impit({
      browser: this.options.browserImpersonation,
      timeout: this.resolveTimeoutMs(),
      proxyUrl,
      followRedirects: true,
      vanillaFallback: true,
      http3: false,
      cookieJar,
    });
  }

  private applySiteRequestConfig(url: string, headers: Headers): void {
    const parsedUrl = new URL(url);

    for (const [key, value] of this.resolveSiteHeaders(parsedUrl)) {
      if (!headers.has(key)) {
        headers.set(key, value);
      }
    }

    if (!headers.has("referer")) {
      headers.set("referer", `${parsedUrl.origin}/`);
    }
  }

  private matchingSiteRequestConfigs(url: URL): SiteRequestConfig[] {
    const site = getCrawlerExecutionSource()?.website;
    return this.siteRequestConfigs.filter((config) => config.matches(url, site));
  }

  private classifyBlockedPage(url: string, body: string): FailureReason | null {
    return (
      classifyBlockedPage(url, body) ??
      this.matchingSiteRequestConfigs(new URL(url))
        .map((config) => config.classifyBlockedPage?.(body) ?? null)
        .find((reason) => reason !== null) ??
      null
    );
  }

  private resolveSiteHeaders(url: URL): Headers {
    const headers = new Headers();

    for (const config of this.matchingSiteRequestConfigs(url)) {
      const resolvedHeaders = typeof config.headers === "function" ? config.headers(url) : config.headers;
      if (!resolvedHeaders) {
        continue;
      }

      for (const [key, value] of new Headers(resolvedHeaders)) {
        headers.set(key, value);
      }
    }

    return headers;
  }
}
