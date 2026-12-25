import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ActorLookupResult,
  ActorSourceProvider,
  ActorSourceRegistry,
  GfriendsActorSource,
  LocalActorSource,
} from "@mdcz/runtime/actorSource";
import {
  checkJellyfinConnection,
  isJellyfinUuid,
  type MediaServerActorServiceDependencies,
  type MediaServerSignalService,
  stopJellyfinPersonNameMatching,
  syncJellyfinPersons,
} from "@mdcz/runtime/mediaserver";
import type { NetworkClient, RuntimeRequestInit } from "@mdcz/runtime/network";
import { ActorImageService } from "@mdcz/runtime/scrape";
import { type Configuration, configurationSchema, type DeepPartial, defaultConfiguration } from "@mdcz/shared/config";
import { afterEach, describe, expect, it, vi } from "vitest";

const createSignalService = (): MediaServerSignalService => ({
  resetProgress: vi.fn(),
  setProgress: vi.fn(),
  showLogText: vi.fn(),
});

const tempDirs: string[] = [];

const createTempDir = async (): Promise<string> => {
  const dirPath = await mkdtemp(join(tmpdir(), "mdcz-jellyfin-"));
  tempDirs.push(dirPath);
  return dirPath;
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const mergeConfig = <TValue>(base: TValue, overrides: DeepPartial<TValue>): TValue => {
  if (!isPlainRecord(base) || !isPlainRecord(overrides)) {
    return overrides as TValue;
  }

  const output: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(overrides)) {
    output[key] = key in output ? mergeConfig(output[key], value as never) : value;
  }

  return output as TValue;
};

const createConfig = (overrides: DeepPartial<Configuration> = {}) =>
  configurationSchema.parse(mergeConfig(defaultConfiguration, overrides));

class FakeNetworkClient {
  readonly getJson = vi.fn(async (_url: string, _init?: RuntimeRequestInit) => ({}));
  readonly getContent = vi.fn(async (_url: string) => new Uint8Array());
  readonly postContent = vi.fn(async (_url: string, _body: Uint8Array) => undefined);
  readonly postText = vi.fn(async (_url: string, _body: string) => "");
  readonly setDomainLimit = vi.fn();
}

const createActorSourceProvider = (networkClient: FakeNetworkClient, cacheRoot: string) =>
  new ActorSourceProvider({
    registry: new ActorSourceRegistry([
      new LocalActorSource({ actorImageService: new ActorImageService({ cacheRoot }) }),
      new GfriendsActorSource({
        networkClient: networkClient as unknown as NetworkClient,
        actorMapUrl: "https://example.com/empty-map.json",
      }),
    ]),
  });

class FakeActorSourceProvider {
  readonly lookup = vi.fn(
    async (_configuration: ReturnType<typeof createConfig>, name: string): Promise<ActorLookupResult> => ({
      profile: {
        name,
      },
      profileSources: {},
      sourceResults: [],
      warnings: [],
    }),
  );
}

const createStructuredLookupResult = (name = "Actor A"): ActorLookupResult => ({
  profile: {
    name,
    aliases: ["Alias A", "Alias B"],
    birth_date: "2001-02-03",
    birth_place: "東京都",
    blood_type: "A",
    description: "Actor biography",
    height_cm: 160,
    bust_cm: 90,
    waist_cm: 58,
    hip_cm: 88,
    cup_size: "G",
  },
  profileSources: {
    description: "official",
  },
  sourceResults: [],
  warnings: [],
});

const readPostedPayload = (networkClient: FakeNetworkClient, index = 0): Record<string, unknown> => {
  const body = networkClient.postText.mock.calls[index]?.[1];
  return JSON.parse(typeof body === "string" ? body : "{}");
};

const expectManagedActorPayload = (
  payload: Record<string, unknown>,
  overview: string,
  options: {
    tags?: string[];
    taglines?: string[];
  } = {},
): void => {
  expect(payload).toMatchObject({
    Overview: overview,
    Tags: options.tags ?? [],
    Taglines: options.taglines ?? [],
    PremiereDate: "2001-02-03T00:00:00.000Z",
    ProductionYear: 2001,
    ProductionLocations: ["東京都"],
  });
};

describe("Jellyfin services", () => {
  const jellyfinUserId = "123e4567-e89b-12d3-a456-426614174000";

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(
      tempDirs.splice(0, tempDirs.length).map(async (dirPath) => {
        await rm(dirPath, { recursive: true, force: true });
      }),
    );
  });

  it("accepts a standard Jellyfin UUID user ID", () => {
    expect(isJellyfinUuid(jellyfinUserId)).toBe(true);
    expect(isJellyfinUuid("694b00fd656448beaee1a8c424812652")).toBe(true);
    expect(isJellyfinUuid("not-a-uuid")).toBe(false);
  });

  it("returns layered diagnostics for a healthy Jellyfin connection and stops its name search for people", async () => {
    const networkClient = new FakeNetworkClient();
    let serverConfiguration: Record<string, unknown> = {
      EnableMetrics: false,
      MetadataOptions: [{ ItemType: "Movie", DisabledMetadataFetchers: [] }],
    };
    networkClient.postText.mockImplementation(async (url: string, body: string) => {
      expect(new URL(url).pathname).toBe("/System/Configuration");
      serverConfiguration = JSON.parse(body);
      return "";
    });
    networkClient.getJson.mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      const path = parsed.pathname;
      if (path === "/System/Info/Public") {
        return { ServerName: "Jellyfin", Version: "10.11.2" };
      }
      if (path === "/System/Info") {
        return { Version: "10.11.2" };
      }
      if (path === "/Persons") {
        expect(parsed.searchParams.get("personTypes")).toBe("Actor");
        return { Items: [{ Id: "person-1", Name: "Actor A", Overview: "" }] };
      }
      if (path === "/Items/person-1/MetadataEditor") {
        return {};
      }
      if (path === "/System/Configuration") return serverConfiguration;
      throw new Error(`Unexpected URL ${url}`);
    });
    const configuration = createConfig({
      jellyfin: { ...defaultConfiguration.jellyfin, url: "http://127.0.0.1:8096", apiKey: "token" },
    });

    const result = await checkJellyfinConnection(networkClient as unknown as NetworkClient, configuration);

    expect(result.success).toBe(true);
    expect(result.serverInfo).toEqual({ serverName: "Jellyfin", version: "10.11.2" });
    expect(result.steps.map((step) => [step.key, step.status])).toEqual([
      ["server", "ok"],
      ["auth", "ok"],
      ["peopleRead", "ok"],
      ["peopleWrite", "ok"],
    ]);
    expect(result.matchesPeopleByName).toBe(true);
    expect(
      networkClient.getJson.mock.calls.map(([url, init]) => [
        new URL(url).pathname,
        new Headers(init?.headers).has("authorization"),
        init?.bypassProxy,
      ]),
    ).toEqual([
      ["/System/Info/Public", false, true],
      ["/System/Info", true, true],
      ["/Persons", true, true],
      ["/Items/person-1/MetadataEditor", true, true],
      ["/System/Configuration", true, true],
    ]);

    await stopJellyfinPersonNameMatching(networkClient as unknown as NetworkClient, configuration);
    // The rest of the server configuration is written back unchanged.
    expect(serverConfiguration).toMatchObject({
      EnableMetrics: false,
      MetadataOptions: [
        { ItemType: "Movie", DisabledMetadataFetchers: [] },
        {
          ItemType: "Person",
          DisabledMetadataFetchers: ["TheMovieDb", "The Open Movie Database"],
          DisabledImageFetchers: ["TheMovieDb", "The Open Movie Database"],
        },
      ],
    });
    expect(
      (await checkJellyfinConnection(networkClient as unknown as NetworkClient, configuration)).matchesPeopleByName,
    ).toBe(false);
  });

  it("marks auth failure and skips people checks when /System/Info is unauthorized", async () => {
    const networkClient = new FakeNetworkClient();
    networkClient.getJson.mockImplementation(async (url: string) => {
      const path = new URL(url).pathname;
      if (path === "/System/Info/Public") {
        return { ServerName: "Jellyfin", Version: "10.11.2" };
      }
      if (path === "/System/Info") {
        throw new Error(`HTTP 401 Unauthorized for ${url}`);
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    const result = await checkJellyfinConnection(
      networkClient as unknown as NetworkClient,
      createConfig({
        jellyfin: {
          ...defaultConfiguration.jellyfin,
          url: "http://127.0.0.1:8096",
          apiKey: "token",
        },
      }),
    );

    expect(result.success).toBe(false);
    expect(result.steps.map((step) => [step.key, step.status])).toEqual([
      ["server", "ok"],
      ["auth", "error"],
      ["peopleRead", "skipped"],
      ["peopleWrite", "skipped"],
    ]);
  });

  it("classifies /System/Info server errors as service failures instead of auth failures", async () => {
    const networkClient = new FakeNetworkClient();
    networkClient.getJson.mockImplementation(async (url: string) => {
      const path = new URL(url).pathname;
      if (path === "/System/Info/Public") {
        return { ServerName: "Jellyfin", Version: "10.11.2" };
      }
      if (path === "/System/Info") {
        throw new Error(`HTTP 500 Internal Server Error for ${url}`);
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    const result = await checkJellyfinConnection(
      networkClient as unknown as NetworkClient,
      createConfig({
        jellyfin: {
          ...defaultConfiguration.jellyfin,
          url: "http://127.0.0.1:8096",
          apiKey: "token",
        },
      }),
    );

    expect(result.success).toBe(false);
    expect(result.steps[1]).toMatchObject({
      key: "auth",
      status: "error",
      code: "JELLYFIN_UNREACHABLE",
    });
  });

  it("uses local actor overview sources, can lock Overview", async () => {
    const networkClient = new FakeNetworkClient();
    networkClient.getJson.mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === "/Persons") {
        return { Items: [{ Id: "person-1", Name: "Actor A", Overview: "" }] };
      }
      if (parsed.pathname === `/Users/${jellyfinUserId}/Items/person-1`) {
        return { Id: "person-1", Name: "Actor A", LockedFields: [], LockData: false };
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    const actorSourceProvider = new FakeActorSourceProvider();
    actorSourceProvider.lookup.mockResolvedValue(createStructuredLookupResult());

    const deps: MediaServerActorServiceDependencies = {
      signalService: createSignalService(),
      networkClient: networkClient as unknown as NetworkClient,
      actorSourceProvider: actorSourceProvider as unknown as ActorSourceProvider,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
    };

    const result = await syncJellyfinPersons(
      deps,
      createConfig({
        personSync: {
          ...defaultConfiguration.personSync,
          personOverviewSources: ["official"],
        },
        jellyfin: {
          ...defaultConfiguration.jellyfin,
          url: "http://127.0.0.1:8096",
          apiKey: "token",
          userId: jellyfinUserId,
          lockOverviewAfterSync: true,
        },
      }),
      "info",
      "all",
    );

    expect(result).toEqual({ processedCount: 1, failedCount: 0, skippedCount: 0 });
    expect(networkClient.postText).toHaveBeenCalledTimes(1);
    expect(networkClient.postText.mock.calls[0]?.[0]).toMatch(/\/Items\/person-1$/u);
    expectManagedActorPayload(
      readPostedPayload(networkClient),
      "基本资料\n血型：A型\n身高：160cm\n三围：B90 W58 H88\n罩杯：G杯\n\nActor biography\n\n别名：Alias A / Alias B",
    );
    expect(readPostedPayload(networkClient)).toMatchObject({
      LockedFields: ["Overview"],
      LockData: true,
    });
  });

  it("uses the user-scoped item detail endpoint for Jellyfin actor info sync", async () => {
    const networkClient = new FakeNetworkClient();
    networkClient.getJson.mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === "/Persons") {
        return { Items: [{ Id: "person-1", Name: "Actor A", Overview: "" }] };
      }
      if (parsed.pathname === "/Users") {
        return [{ Id: jellyfinUserId, Policy: { IsAdministrator: true, EnableAllFolders: true } }];
      }
      if (parsed.pathname === `/Users/${jellyfinUserId}/Items/person-1`) {
        return { Id: "person-1", Name: "Actor A", LockedFields: [], LockData: false };
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    const actorSourceProvider = new FakeActorSourceProvider();
    actorSourceProvider.lookup.mockResolvedValue(createStructuredLookupResult());

    const deps: MediaServerActorServiceDependencies = {
      signalService: createSignalService(),
      networkClient: networkClient as unknown as NetworkClient,
      actorSourceProvider: actorSourceProvider as unknown as ActorSourceProvider,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
    };

    const result = await syncJellyfinPersons(
      deps,
      createConfig({
        personSync: {
          ...defaultConfiguration.personSync,
          personOverviewSources: ["official"],
        },
        jellyfin: {
          ...defaultConfiguration.jellyfin,
          url: "http://127.0.0.1:8096",
          apiKey: "token",
        },
      }),
      "info",
      "all",
    );

    expect(result).toEqual({ processedCount: 1, failedCount: 0, skippedCount: 0 });
    const requests = networkClient.getJson.mock.calls.map(([url, init]) => ({
      url: new URL(String(url)),
      authorization: new Headers(init?.headers).get("authorization"),
    }));
    expect(requests.map(({ url }) => url.pathname)).toEqual(
      expect.arrayContaining(["/Users", `/Users/${jellyfinUserId}/Items/person-1`]),
    );
    for (const request of requests) {
      expect(request.authorization).toBe('MediaBrowser Token="token"');
      expect([...request.url.searchParams.keys()].some((key) => key.toLowerCase().includes("key"))).toBe(false);
    }
    expect(networkClient.postText).toHaveBeenCalledTimes(1);
  });

  it("resolves the Jellyfin user ID once per info sync run in automatic mode", async () => {
    const networkClient = new FakeNetworkClient();
    networkClient.getJson.mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === "/Persons") {
        return {
          Items: [
            { Id: "person-1", Name: "Actor A", Overview: "" },
            { Id: "person-2", Name: "Actor B", Overview: "" },
          ],
        };
      }
      if (parsed.pathname === "/Users") {
        return [{ Id: jellyfinUserId, Policy: { IsAdministrator: true, EnableAllFolders: true } }];
      }
      if (parsed.pathname === `/Users/${jellyfinUserId}/Items/person-1`) {
        return { Id: "person-1", Name: "Actor A", LockedFields: [], LockData: false };
      }
      if (parsed.pathname === `/Users/${jellyfinUserId}/Items/person-2`) {
        return { Id: "person-2", Name: "Actor B", LockedFields: [], LockData: false };
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    const actorSourceProvider = new FakeActorSourceProvider();
    actorSourceProvider.lookup
      .mockResolvedValueOnce(createStructuredLookupResult("Actor A"))
      .mockResolvedValueOnce(createStructuredLookupResult("Actor B"));

    const deps: MediaServerActorServiceDependencies = {
      signalService: createSignalService(),
      networkClient: networkClient as unknown as NetworkClient,
      actorSourceProvider: actorSourceProvider as unknown as ActorSourceProvider,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
    };

    const result = await syncJellyfinPersons(
      deps,
      createConfig({
        personSync: {
          ...defaultConfiguration.personSync,
          personOverviewSources: ["official"],
        },
        jellyfin: {
          ...defaultConfiguration.jellyfin,
          url: "http://127.0.0.1:8096",
          apiKey: "token",
        },
      }),
      "info",
      "all",
    );

    expect(result).toEqual({ processedCount: 2, failedCount: 0, skippedCount: 0 });
    expect(networkClient.getJson.mock.calls.filter(([url]) => new URL(String(url)).pathname === "/Users")).toHaveLength(
      1,
    );
    expect(networkClient.postText).toHaveBeenCalledTimes(2);
  });

  it("includes empty Jellyfin collection fields for sparse person updates", async () => {
    const networkClient = new FakeNetworkClient();
    networkClient.getJson.mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === "/Persons") {
        return { Items: [{ Id: "person-1", Name: "Actor A", Overview: "" }] };
      }
      if (parsed.pathname === `/Users/${jellyfinUserId}/Items/person-1`) {
        return { Id: "person-1", Name: "Actor A", Overview: "", LockedFields: [], LockData: false };
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    const actorSourceProvider = new FakeActorSourceProvider();
    actorSourceProvider.lookup.mockResolvedValue({
      profile: {
        name: "Actor A",
        aliases: ["Alias A"],
      },
      profileSources: {},
      sourceResults: [],
      warnings: [],
    });

    const deps: MediaServerActorServiceDependencies = {
      signalService: createSignalService(),
      networkClient: networkClient as unknown as NetworkClient,
      actorSourceProvider: actorSourceProvider as unknown as ActorSourceProvider,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
    };

    const result = await syncJellyfinPersons(
      deps,
      createConfig({
        personSync: {
          ...defaultConfiguration.personSync,
          personOverviewSources: ["official"],
        },
        jellyfin: {
          ...defaultConfiguration.jellyfin,
          url: "http://127.0.0.1:8096",
          apiKey: "token",
          userId: jellyfinUserId,
        },
      }),
      "info",
      "all",
    );

    expect(result).toEqual({ processedCount: 1, failedCount: 0, skippedCount: 0 });
    expect(readPostedPayload(networkClient)).toMatchObject({
      Overview: "别名：Alias A",
      Genres: [],
      Tags: [],
      ProviderIds: {},
      Taglines: [],
      ProductionLocations: [],
      LockedFields: [],
      LockData: false,
    });
  });

  it("uploads actor photos as base64 text and falls back to the indexed image endpoint", async () => {
    const root = await createTempDir();
    const cacheRoot = join(await createTempDir(), "actor-image-cache");
    const photoPath = join(root, "Actor A.jpg");
    await writeFile(photoPath, "photo-bytes", "utf8");

    const networkClient = new FakeNetworkClient();
    networkClient.getJson.mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === "/Persons") {
        return { Items: [{ Id: "person-1", Name: "Actor A" }] };
      }
      if (url === "https://example.com/empty-map.json") {
        return { Content: {} };
      }
      throw new Error(`Unexpected URL ${url}`);
    });
    networkClient.postText
      .mockRejectedValueOnce(
        new Error("HTTP 405 Method Not Allowed for http://127.0.0.1:8096/Items/person-1/Images/Primary"),
      )
      .mockResolvedValueOnce("");

    const deps: MediaServerActorServiceDependencies = {
      signalService: createSignalService(),
      networkClient: networkClient as unknown as NetworkClient,
      actorSourceProvider: createActorSourceProvider(networkClient, cacheRoot),
      logger: { debug() {}, info() {}, warn() {}, error() {} },
    };

    const result = await syncJellyfinPersons(
      deps,
      createConfig({
        paths: {
          ...defaultConfiguration.paths,
          actorPhotoFolder: root,
        },
        personSync: {
          ...defaultConfiguration.personSync,
          personImageSources: ["local", "gfriends"],
        },
        jellyfin: {
          ...defaultConfiguration.jellyfin,
          url: "http://127.0.0.1:8096",
          apiKey: "token",
        },
      }),
      "photo",
      "all",
    );

    expect(result).toEqual({ processedCount: 1, failedCount: 0, skippedCount: 0 });
    expect(networkClient.postContent).not.toHaveBeenCalled();
    expect(networkClient.postText).toHaveBeenCalledTimes(2);

    const [firstUrl, firstBody] = networkClient.postText.mock.calls[0];
    const [secondUrl, secondBody] = networkClient.postText.mock.calls[1];
    expect(firstUrl).toContain("/Items/person-1/Images/Primary");
    expect(secondUrl).toContain("/Items/person-1/Images/Primary/0");
    expect(firstBody).toBe(Buffer.from(await readFile(photoPath)).toString("base64"));
    expect(secondBody).toBe(firstBody);
  });
});
