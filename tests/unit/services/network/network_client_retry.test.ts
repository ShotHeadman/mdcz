import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchMock, sleepMock, impitConstructorMock } = vi.hoisted(() => {
  const fetchMock = vi.fn();
  const sleepMock = vi.fn().mockResolvedValue(undefined);
  const impitConstructorMock = vi.fn();
  return { fetchMock, sleepMock, impitConstructorMock };
});

vi.mock("node:timers/promises", () => {
  return {
    setTimeout: sleepMock,
  };
});

import { CrawlerProvider } from "@mdcz/runtime/crawler/CrawlerProvider";
import { FetchGateway } from "@mdcz/runtime/crawler/FetchGateway";
import { InMemoryCookieJar, NetworkClient, runWithCrawlerSource, runWithNetworkSignal } from "@mdcz/runtime/network";
import { Website } from "@mdcz/shared/enums";

const createProbeResponse = (
  body: Uint8Array,
  init: {
    status?: number;
    statusText?: string;
    headers?: Record<string, string>;
    url?: string;
  } = {},
) => {
  const bytes = vi.fn(async () => body);
  return {
    response: {
      status: init.status ?? 200,
      ok: (init.status ?? 200) >= 200 && (init.status ?? 200) < 300,
      statusText: init.statusText ?? "",
      headers: new Headers(init.headers),
      url: init.url ?? "https://example.com/poster.jpg",
      bytes,
    } as unknown as Response,
    bytes,
  };
};

const JPEG_PROBE_BYTES = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00,
  0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x04, 0x38, 0x07, 0x80, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11,
  0x01, 0xff, 0xd9,
]);
const WEBP_PROBE_BYTES = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 0x16, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58, 0x0a, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x7f, 0x02, 0x00, 0x67, 0x01, 0x00,
]);

describe("NetworkClient retry policy", () => {
  beforeEach(() => {
    (
      globalThis as typeof globalThis & {
        __mdczImpitMock?: { fetch: typeof fetchMock; constructorSpy: typeof impitConstructorMock };
      }
    ).__mdczImpitMock = {
      fetch: fetchMock,
      constructorSpy: impitConstructorMock,
    };
    fetchMock.mockReset();
    sleepMock.mockClear();
    impitConstructorMock.mockClear();
  });

  it("does not retry unretryable failures", async () => {
    const cases = [
      {
        setup: () => {
          fetchMock.mockResolvedValueOnce(
            new Response("blocked", {
              status: 403,
              statusText: "Forbidden",
            }),
          );
        },
        expectedError: "HTTP 403",
      },
      {
        setup: () => {
          fetchMock.mockResolvedValueOnce(
            new Response("rate-limited", {
              status: 429,
              statusText: "Too Many Requests",
            }),
          );
        },
        expectedError: "HTTP 429",
      },
    ];

    for (const { setup, expectedError } of cases) {
      fetchMock.mockReset();
      sleepMock.mockClear();
      setup();

      const client = new NetworkClient();
      await expect(client.getText("https://example.com/failure")).rejects.toThrow(expectedError);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(sleepMock).not.toHaveBeenCalled();
    }
  });

  it("retries transport failures through the configured retry count", async () => {
    fetchMock.mockRejectedValue(new Error("socket hang up"));
    const client = new NetworkClient({ getRetryCount: () => 2 });

    await expect(client.getText("https://example.com/transport-failure")).rejects.toThrow("socket hang up");

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleepMock).toHaveBeenNthCalledWith(1, 1000);
    expect(sleepMock).toHaveBeenNthCalledWith(2, 2000);
  });

  it("does not retry abort errors", async () => {
    const abortError = new Error("Operation aborted");
    abortError.name = "AbortError";
    fetchMock.mockRejectedValue(abortError);
    const client = new NetworkClient({ getRetryCount: () => 3 });

    await expect(client.getText("https://example.com/aborted")).rejects.toBe(abortError);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleepMock).not.toHaveBeenCalled();
  });

  it("aborts a request made inside a network signal scope while it waits on the server, without retrying", async () => {
    fetchMock.mockImplementation(
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason))),
    );
    const controller = new AbortController();
    const client = new NetworkClient({ getRetryCount: () => 3 });

    const request = runWithNetworkSignal(controller.signal, () => client.getText("https://example.com/hanging"));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    controller.abort();

    await expect(request).rejects.toThrow("aborted");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sleepMock).not.toHaveBeenCalled();
  });

  it("retries postJsonDetailed when reading the response body fails", async () => {
    const json = vi.fn().mockRejectedValue(new Error("Error reading response stream: kind: Body"));
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: "OK",
        url: "https://example.com/responses",
        headers: new Headers({ "content-type": "application/json" }),
        json,
      })
      .mockResolvedValueOnce(
        new Response('{"output":"ok"}', {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        }),
      );
    const client = new NetworkClient({ getRetryCount: () => 1 });

    await expect(client.postJsonDetailed("https://example.com/responses", {})).resolves.toMatchObject({
      ok: true,
      data: { output: "ok" },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(json).toHaveBeenCalledTimes(1);
    expect(sleepMock).toHaveBeenCalledWith(1000);

    // The caller reads this answer and decides itself when to ask again.
    fetchMock.mockResolvedValueOnce(new Response("busy", { status: 429, headers: { "retry-after": "2" } }));
    await expect(client.postJsonDetailed("https://example.com/responses", {})).resolves.toMatchObject({ status: 429 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("retries interrupted transfers and publishes only complete downloads of real assets", async () => {
    const directory = await mkdtemp(join(tmpdir(), "mdcz-network-download-"));
    const target = join(directory, "trailer.mp4");
    fetchMock.mockResolvedValueOnce(new Response(Uint8Array.from([1, 2, 3, 4])));

    try {
      const client = new NetworkClient({ getRetryCount: () => 1 });
      await expect(
        client.download("https://example.com/trailer.mp4", target, {
          readTimeoutMs: 1_000,
          totalTimeoutMs: 5_000,
        }),
      ).resolves.toBe(target);

      await expect(readFile(target)).resolves.toEqual(Buffer.from([1, 2, 3, 4]));
      await expect(readdir(directory)).resolves.toEqual(["trailer.mp4"]);
      expect(fetchMock.mock.calls[0]?.[1]?.timeout).toBe(5_000);
      const interrupted = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(16));
        },
        pull(controller) {
          controller.error(new Error("connection reset"));
        },
      });
      fetchMock.mockResolvedValueOnce(new Response(interrupted)).mockResolvedValueOnce(new Response("cover"));
      await client.download("https://example.com/cover.jpg", target, { expectedBytes: 835_597 });
      expect(fetchMock.mock.calls[1]?.[1]?.timeout).toBe(30_000);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      const placeholder = Object.assign(new Response("placeholder"), { abort: vi.fn() });
      Object.defineProperty(placeholder, "url", {
        value: "https://imgsrc.dmm.com/pics/mono/movie/n/now_printing/now_printing.jpg?w=800",
      });
      fetchMock.mockResolvedValueOnce(placeholder);
      await expect(client.download("https://pics.dmm.co.jp/missing.jpg", target)).rejects.toMatchObject({
        reason: "not_found",
      });
      expect(fetchMock).toHaveBeenCalledTimes(4);
      const webPage = Object.assign(
        new Response("<html>Gone</html>", { headers: { "content-type": "text/html; charset=utf-8" } }),
        { abort: vi.fn() },
      );
      fetchMock.mockResolvedValueOnce(webPage);
      await expect(client.download("https://example.com/gone.mp4", target)).rejects.toThrow("A web page was served");
      expect(webPage.abort).toHaveBeenCalledOnce();
      expect(fetchMock).toHaveBeenCalledTimes(5);
      await expect(readFile(target, "utf8")).resolves.toBe("cover");
      await expect(readdir(directory)).resolves.toEqual(["trailer.mp4"]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("retries supported throttling and transient server failures", async () => {
    const cases = [
      {
        setup: () => {
          fetchMock
            .mockResolvedValueOnce(
              new Response("rate-limited", {
                status: 429,
                statusText: "Too Many Requests",
                headers: {
                  "Retry-After": "60",
                },
              }),
            )
            .mockResolvedValueOnce(
              new Response("ok", {
                status: 200,
              }),
            );
        },
        client: () => new NetworkClient(),
        expectedBody: "ok",
        expectedSleepCalls: [15_000],
        expectedFetchCalls: 2,
      },
      {
        setup: () => {
          fetchMock
            .mockResolvedValueOnce(
              new Response("temporary-down-1", {
                status: 503,
                statusText: "Service Unavailable",
              }),
            )
            .mockResolvedValueOnce(
              new Response("temporary-down-2", {
                status: 503,
                statusText: "Service Unavailable",
              }),
            )
            .mockResolvedValueOnce(
              new Response("ok", {
                status: 200,
              }),
            );
        },
        client: () =>
          new NetworkClient({
            getRetryCount: () => 2,
          }),
        expectedBody: "ok",
        expectedSleepCalls: [1_000, 2_000],
        expectedFetchCalls: 3,
      },
    ];

    for (const { setup, client, expectedBody, expectedSleepCalls, expectedFetchCalls } of cases) {
      fetchMock.mockReset();
      sleepMock.mockClear();
      setup();

      await expect(client().getText("https://example.com/retryable")).resolves.toBe(expectedBody);

      expect(fetchMock).toHaveBeenCalledTimes(expectedFetchCalls);
      expect(sleepMock).toHaveBeenCalledTimes(expectedSleepCalls.length);
      expectedSleepCalls.forEach((delay, index) => {
        expect(sleepMock).toHaveBeenNthCalledWith(index + 1, delay);
      });
    }
  });

  it("captures image dimensions from ranged probes, keeps a small whole body and hangs up on a large one", async () => {
    const abortUnread = vi.fn();
    const cases = [
      {
        setup: () => {
          const { response } = createProbeResponse(JPEG_PROBE_BYTES, {
            url: "https://imgsrc.dmm.com/pics/mono/movie/n/now_printing/now_printing.jpg?f=.jpg&w=800",
          });
          fetchMock.mockResolvedValueOnce(Object.assign(response, { abort: vi.fn() }));
        },
        url: "https://pics.dmm.co.jp/missing.jpg",
        expectedResult: { ok: false, status: 200, reason: "not_found" },
        expectedRanges: ["bytes=0-65535"],
        expectedBody: undefined,
      },
      {
        setup: () => {
          const { response: initialResponse } = createProbeResponse(JPEG_PROBE_BYTES.subarray(0, 20), {
            status: 206,
            headers: {
              "Content-Type": "image/jpeg",
              "Content-Length": "20",
              "Content-Range": "bytes 0-19/123456",
            },
          });
          const { response: retryResponse } = createProbeResponse(JPEG_PROBE_BYTES, {
            status: 206,
            headers: {
              "Content-Type": "image/jpeg",
              "Content-Length": String(JPEG_PROBE_BYTES.length),
              "Content-Range": `bytes 0-${JPEG_PROBE_BYTES.length - 1}/123456`,
            },
          });
          fetchMock.mockResolvedValueOnce(initialResponse).mockResolvedValueOnce(retryResponse);
        },
        url: "https://example.com/poster.jpg",
        expectedResult: {
          ok: true,
          status: 206,
          contentLength: 123456,
          width: 1920,
          height: 1080,
        },
        expectedRanges: ["bytes=0-65535", "bytes=0-262143"],
        expectedBody: undefined,
      },
      ...([true, false] as const).map((withLength) => ({
        setup: () => {
          const response = withLength
            ? createProbeResponse(WEBP_PROBE_BYTES, {
                status: 200,
                headers: { "Content-Type": "image/webp", "Content-Length": String(WEBP_PROBE_BYTES.length) },
              }).response
            : Object.assign(
                new Response(WEBP_PROBE_BYTES, { status: 200, headers: { "Content-Type": "image/webp" } }),
                { abort: vi.fn() },
              );
          fetchMock.mockResolvedValueOnce(response);
        },
        url: "https://example.com/poster.webp",
        expectedResult: { ok: true, status: 200, contentLength: WEBP_PROBE_BYTES.length, width: 640, height: 360 },
        expectedRanges: ["bytes=0-65535"],
        expectedBody: WEBP_PROBE_BYTES,
      })),
      {
        setup: () => {
          const { response } = createProbeResponse(JPEG_PROBE_BYTES, {
            status: 200,
            headers: { "Content-Type": "image/jpeg", "Content-Length": "5000000" },
          });
          fetchMock.mockResolvedValueOnce(Object.assign(response, { abort: abortUnread }));
        },
        url: "https://example.com/ignores-range.jpg",
        expectedResult: { ok: true, status: 200, contentLength: 5_000_000 },
        expectedRanges: ["bytes=0-65535"],
        expectedBody: undefined,
      },
    ];

    for (const { setup, url, expectedResult, expectedRanges, expectedBody } of cases) {
      fetchMock.mockReset();
      sleepMock.mockClear();
      setup();

      const client = new NetworkClient();
      const result = await client.probe(url, { captureImageSize: true });
      expect(result).toMatchObject(expectedResult);
      expect(result.body && Buffer.from(result.body)).toEqual(expectedBody && Buffer.from(expectedBody));

      expect(fetchMock).toHaveBeenCalledTimes(expectedRanges.length);
      expectedRanges.forEach((range, index) => {
        expect(fetchMock.mock.calls[index]?.[1]?.method).toBe("GET");
        expect(new Headers(fetchMock.mock.calls[index]?.[1]?.headers).get("range")).toBe(range);
      });
    }
    expect(abortUnread).toHaveBeenCalledOnce();
  });

  it("reuses a shared Impit client until proxy settings change, and keeps direct sites, local hosts, and bypassing requests off the proxy, including cookie sessions", async () => {
    let proxyUrl = "http://proxy-a";
    fetchMock.mockImplementation(async () => new Response("ok", { status: 200 }));
    const client = new NetworkClient({
      getProxyUrl: (site) => (site === Website.DMM ? undefined : proxyUrl),
    });

    await expect(client.getText("https://example.com/one")).resolves.toBe("ok");
    await expect(client.getText("https://example.com/two")).resolves.toBe("ok");

    expect(impitConstructorMock).toHaveBeenCalledTimes(1);
    expect(impitConstructorMock.mock.calls[0]?.[0]).toMatchObject({
      proxyUrl: "http://proxy-a",
    });

    proxyUrl = "http://proxy-b";
    await expect(client.getText("https://example.com/three")).resolves.toBe("ok");

    expect(impitConstructorMock).toHaveBeenCalledTimes(2);
    expect(impitConstructorMock.mock.calls[1]?.[0]).toMatchObject({
      proxyUrl: "http://proxy-b",
    });

    await runWithCrawlerSource(Website.DMM, () => client.getText("https://example.com/direct"));
    expect(impitConstructorMock).toHaveBeenCalledTimes(3);
    expect(impitConstructorMock.mock.calls[2]?.[0].proxyUrl).toBeUndefined();

    for (const url of [
      "http://127.0.0.1:8096/System/Info",
      "http://192.168.1.50:8096/System/Info",
      "http://100.100.1.2:8096/System/Info",
      "http://jellyfin:8096/System/Info",
      "http://nas.local:8096/System/Info",
    ]) {
      await expect(client.getText(url)).resolves.toBe("ok");
    }
    await expect(client.getText("https://emby.example.com/System/Info", { bypassProxy: true })).resolves.toBe("ok");
    expect(impitConstructorMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.lastCall?.[1]).not.toHaveProperty("bypassProxy");

    const cookieJar = new InMemoryCookieJar();
    const session = client.createSession({ cookieJar });
    await expect(session.getText("http://192.168.1.50/login")).resolves.toBe("ok");
    await expect(session.getText("https://example.com/login")).resolves.toBe("ok");
    await expect(session.getText("https://example.com/again")).resolves.toBe("ok");
    expect(impitConstructorMock.mock.calls.slice(3).map(([options]) => [options.proxyUrl, options.cookieJar])).toEqual([
      [undefined, cookieJar],
      ["http://proxy-b", cookieJar],
    ]);
  });

  it("applies crawler-registered site request defaults without overriding explicit headers", async () => {
    fetchMock.mockImplementation(async () => new Response("ok", { status: 200 }));
    const client = new NetworkClient();
    new CrawlerProvider({
      fetchGateway: new FetchGateway(client),
      siteRequestConfigRegistrar: client,
    });

    await expect(client.getText("https://www.javbus.com/search/ABP-123")).resolves.toBe("ok");

    const defaultHeaders = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(defaultHeaders.get("referer")).toBe("https://www.javbus.com/");
    expect(defaultHeaders.get("accept-language")).toContain("zh-CN");

    fetchMock.mockClear();
    await expect(
      client.getText("https://www.javbus.com/search/ABP-123", {
        headers: {
          referer: "https://custom.example/",
        },
      }),
    ).resolves.toBe("ok");

    const explicitHeaders = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(explicitHeaders.get("referer")).toBe("https://custom.example/");
    expect(explicitHeaders.get("accept-language")).toContain("zh-CN");

    fetchMock.mockClear();
    await expect(client.getText("https://pics.javbus.com/sample.jpg")).resolves.toBe("ok");

    const subdomainHeaders = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(subdomainHeaders.get("referer")).toBe("https://www.javbus.com/");
    expect(subdomainHeaders.get("accept-language")).toContain("zh-CN");
  });

  it("dispatches the final request after site headers are applied and before the response is consumed", async () => {
    fetchMock.mockResolvedValueOnce(new Response("raw body", { status: 200 }));
    const dispatched: Array<{ url: string; method: string | undefined; referer: string | null; timeout: number }> = [];
    const client = new NetworkClient({
      timeoutMs: 4321,
      rawDispatch: async (request, dispatch) => {
        dispatched.push({
          url: request.url,
          method: request.init.method,
          referer: request.init.headers.get("referer"),
          timeout: request.init.timeout,
        });
        return await dispatch();
      },
    });

    await expect(client.getText("https://example.com/final-request")).resolves.toBe("raw body");
    expect(dispatched).toEqual([
      {
        url: "https://example.com/final-request",
        method: "GET",
        referer: "https://example.com/",
        timeout: 4321,
      },
    ]);
  });
});
