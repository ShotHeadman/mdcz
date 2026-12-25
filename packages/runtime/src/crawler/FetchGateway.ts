import {
  classifyBlockedPage,
  type RuntimeNetworkClient,
  type RuntimeProbeResult,
  SiteError,
} from "@mdcz/runtime/network";

export interface FetchOptions {
  timeout?: number;
  headers?: Record<string, string>;
  cookies?: string;
  signal?: AbortSignal;
}

export interface ProbeFetchOptions extends FetchOptions {
  method?: "HEAD" | "GET";
}

export interface GraphQLOperation {
  operationName: string;
  query: string;
  variables: Record<string, unknown>;
}

const DEFAULT_TIMEOUT = 20_000;

export class FetchGateway {
  constructor(private readonly networkClient: RuntimeNetworkClient) {}

  async fetchHtml(url: string, options: FetchOptions = {}): Promise<string> {
    return this.networkClient.getText(url, this.toHttpInit(options));
  }

  /** Reads a page of a site that serves EUC-JP. UTF-8 comes first because block pages in between are written in it. */
  async fetchEucJpHtml(url: string, options: FetchOptions = {}): Promise<string> {
    if (!this.networkClient.getContent) {
      throw new Error("Network client does not support binary content fetches");
    }

    const bytes = await this.networkClient.getContent(url, this.toHttpInit(options));
    let html: string;
    try {
      html = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      html = new TextDecoder("euc-jp").decode(bytes);
    }
    const blocked = classifyBlockedPage(url, html);
    if (blocked) throw new SiteError(blocked, `${blocked} page served for ${url}`);
    return html;
  }

  async fetchPostHtml(url: string, body: string, options: FetchOptions = {}): Promise<string> {
    return this.networkClient.postText(url, body, this.toHttpInit(options));
  }

  async fetchJson<T>(url: string, options: FetchOptions = {}): Promise<T> {
    return this.networkClient.getJson<T>(url, this.toHttpInit(options));
  }

  async fetchPost<T>(url: string, body: unknown, options: FetchOptions = {}): Promise<T> {
    return this.networkClient.postJson<T>(url, body, this.toHttpInit(options));
  }

  async fetchGraphQL<T>(endpoint: string, operation: GraphQLOperation, options: FetchOptions = {}): Promise<T> {
    const payload = await this.fetchPost<{ data?: T; errors?: unknown }>(endpoint, operation, options);
    if (payload.errors) {
      throw new SiteError("http_error", `GraphQL response contains errors for ${endpoint}`);
    }
    if (payload.data === undefined) {
      throw new SiteError("parse_error", `GraphQL response missing data for ${endpoint}`);
    }
    return payload.data;
  }

  async fetchHead(url: string, options: FetchOptions = {}): Promise<{ status: number; ok: boolean }> {
    return this.networkClient.head(url, this.toHttpInit(options));
  }

  async probeUrl(url: string, options: ProbeFetchOptions = {}): Promise<RuntimeProbeResult> {
    const { method, ...requestOptions } = options;
    return this.networkClient.probe(url, {
      ...this.toHttpInit(requestOptions),
      method,
    });
  }

  private toHeaders(options: { headers?: Record<string, string>; cookies?: string }): Record<string, string> {
    const headers = {
      ...(options.headers ?? {}),
    };

    if (typeof options.cookies === "string" && options.cookies.trim().length > 0) {
      headers.cookie = options.cookies;
    }

    return headers;
  }

  private toHttpInit(options: FetchOptions) {
    return {
      timeout: options.timeout ?? DEFAULT_TIMEOUT,
      headers: this.toHeaders(options),
      signal: options.signal,
    };
  }
}
