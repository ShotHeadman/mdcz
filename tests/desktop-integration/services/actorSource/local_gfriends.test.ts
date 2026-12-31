import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ActorSourceProvider,
  ActorSourceRegistry,
  GfriendsActorSource,
  LocalActorSource,
} from "@mdcz/runtime/actorSource";
import type { NetworkClient } from "@mdcz/runtime/network";
import { configurationSchema, defaultConfiguration } from "@mdcz/shared/config";
import { afterEach, describe, expect, it, vi } from "vitest";

const tempDirs: string[] = [];

const createTempDir = async (): Promise<string> => {
  const dirPath = await mkdtemp(join(tmpdir(), "mdcz-actor-source-"));
  tempDirs.push(dirPath);
  return dirPath;
};

const createConfig = (overrides: Record<string, unknown> = {}) =>
  configurationSchema.parse({
    ...defaultConfiguration,
    ...overrides,
  });

class FakeNetworkClient {
  readonly getJson = vi.fn(async (_url: string) => ({}));
  readonly setDomainLimit = vi.fn();
}

describe("Actor source local and gfriends", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(
      tempDirs.splice(0, tempDirs.length).map(async (dirPath) => {
        await rm(dirPath, { recursive: true, force: true });
      }),
    );
  });

  it.each([
    "local",
    "gfriends",
  ] as const)("respects image source order with movie-local photos: %s first", async (first) => {
    const actorsDir = join(await createTempDir(), "ABC-123", ".actors");
    await mkdir(actorsDir, { recursive: true });
    const photoPath = join(actorsDir, "Actor A.jpg");
    const coStarPhotoPath = join(actorsDir, "Actor B.jpg");
    await writeFile(photoPath, "photo");
    await writeFile(coStarPhotoPath, "photo");
    const deletedPhotoPath = join(actorsDir, "..", "deleted", "Actor A.jpg");

    const networkClient = new FakeNetworkClient();
    networkClient.getJson.mockImplementation(async (url: string) => {
      if (url === "https://example.com/Filetree.json") {
        return {
          Content: {
            actresses: {
              "Actor A": "actor-a.jpg",
            },
          },
        };
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    const provider = new ActorSourceProvider({
      registry: new ActorSourceRegistry([
        new LocalActorSource({
          findLibraryActor: async () => ({
            photoPaths: [coStarPhotoPath, deletedPhotoPath, photoPath],
            sourceHints: [],
          }),
        }),
        new GfriendsActorSource({
          networkClient: networkClient as unknown as NetworkClient,
          actorMapUrl: "https://example.com/Filetree.json",
        }),
      ]),
    });

    const result = await provider.lookup(
      createConfig({
        personSync: {
          ...defaultConfiguration.personSync,
          personImageSources: first === "local" ? ["local", "gfriends"] : ["gfriends", "local"],
        },
      }),
      { name: "Actor A", requiredField: "photo_url" },
    );

    expect(result.profile).toMatchObject({
      name: "Actor A",
      photo_url: first === "local" ? photoPath : "https://example.com/Content/actresses/actor-a.jpg",
    });
    expect(result.profileSources.photo_url).toBe(first);
    expect(networkClient.getJson).toHaveBeenCalledTimes(first === "local" ? 0 : 1);
  });
});
