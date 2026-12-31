import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMediaRoot } from "@mdcz/media-store";
import { LibraryRepository, MediaRootRepository } from "@mdcz/persistence";
import { createTestPersistenceDatabase } from "@mdcz/persistence/test";
import { configurationSchema, defaultConfiguration } from "@mdcz/shared/config";
import { describe, expect, it, vi } from "vitest";
import { createTempDirectory } from "../../../tests/harness/tempDirectory";
import { createServerActorSourceProvider, serverActorImageCacheRoot } from "./actorSourceFactory";
import type { ServerConfigService } from "./services/configService";

const runtimeRoot = join(tmpdir(), "mdcz-actor-source");
const fakeConfig = {
  runtimePaths: {
    configDir: join(runtimeRoot, "config"),
    dataDir: join(runtimeRoot, "data"),
    configPath: join(runtimeRoot, "config", "default.toml"),
    databasePath: join(runtimeRoot, "data", "mdcz.sqlite"),
  },
} as ServerConfigService;

class FakeNetworkClient {
  readonly getJson = vi.fn(async () => ({}));
  readonly getText = vi.fn(async () => "");
  readonly getContent = vi.fn(async () => new Uint8Array());
  readonly postText = vi.fn(async () => "");
  readonly postJson = vi.fn(async () => ({}));
  readonly head = vi.fn(async () => ({ status: 200, ok: true }));
  readonly probe = vi.fn(async () => ({ ok: true, status: 200, contentLength: null, resolvedUrl: "" }));
  readonly download = vi.fn(async () => "");
  readonly createSession = vi.fn(() => ({ getText: vi.fn(async () => "") }));
  readonly registerSiteRequestConfigs = vi.fn();
  readonly setDomainLimit = vi.fn();
}

describe("createServerActorSourceProvider", () => {
  it("roots the actor image cache under runtimePaths.dataDir", () => {
    expect(serverActorImageCacheRoot(fakeConfig)).toBe(join(fakeConfig.runtimePaths.dataDir, "actor-image-cache"));
  });

  it("answers from the library's movies of an actor, however the name is spaced", async () => {
    const directory = await createTempDirectory("actor-source-factory");
    const database = createTestPersistenceDatabase();
    try {
      await new MediaRootRepository(database).upsert(
        createMediaRoot({ id: "root-1", displayName: "Movies", hostPath: directory.path }),
      );
      const library = new LibraryRepository(database);
      const addMovie = async (id: string, actors: string[], studio: string, photos: string[]) => {
        await mkdir(join(directory.path, id, ".actors"), { recursive: true });
        for (const name of photos) await writeFile(join(directory.path, id, ".actors", `${name}.jpg`), "photo");
        await library.upsertEntry({
          movie: {
            id,
            actors,
            createdAt: new Date(Number(id)),
            crawlerDataJson: JSON.stringify({ website: "dmm", studio }),
            assets: photos.map((name) => ({
              kind: "actor",
              uri: `${id}/.actors/${name}.jpg`,
              rootId: "root-1",
              relativePath: `${id}/.actors/${name}.jpg`,
            })),
          },
          files: [{ rootId: "root-1", rootRelativePath: `${id}/movie.mp4` }],
        });
      };
      await addMovie("1", ["中森 ななみ"], "S1", ["中森 ななみ"]);
      await addMovie("2", ["中森ななみ", "Alice"], "S1", ["Alice", "中森ななみ"]);
      await addMovie("3", ["中森ななみ"], "S2", []);
      await addMovie("4", ["Alice"], "S3", ["Alice"]);

      const provider = createServerActorSourceProvider(
        new FakeNetworkClient() as never,
        {
          cacheRoot: serverActorImageCacheRoot(fakeConfig),
          resolveLocalImage: async () => undefined,
          materializeForMovie: async () => undefined,
          prepareActorProfilesForMovie: async () => undefined,
        } as never,
        async () => library,
      );
      const lookup = async (name: string) => {
        const result = await provider.lookup(
          configurationSchema.parse({
            ...defaultConfiguration,
            personSync: {
              ...defaultConfiguration.personSync,
              personOverviewSources: ["official"],
              personImageSources: ["local"],
            },
          }),
          { name },
        );
        const local = result.sourceResults.find(({ source }) => source === "local");
        return { photo: result.profile.photo_url, studios: local?.sourceHints?.map(({ studio }) => studio) };
      };

      expect(await lookup("中森　ななみ")).toEqual({
        photo: join(directory.path, "2", ".actors", "中森ななみ.jpg"),
        studios: ["S1", "S2"],
      });
      expect(await lookup("Unknown")).toEqual({ photo: undefined, studios: [] });
    } finally {
      database.close();
      await directory.cleanup();
    }
  });
});
