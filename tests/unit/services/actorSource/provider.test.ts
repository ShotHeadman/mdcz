import { ActorSourceProvider, ActorSourceRegistry, type BaseActorSource } from "@mdcz/runtime/actorSource";
import { configurationSchema, defaultConfiguration } from "@mdcz/shared/config";
import type { ActorProfile } from "@mdcz/shared/types";
import { describe, expect, it, vi } from "vitest";

const createConfig = (overrides: Record<string, unknown> = {}) =>
  configurationSchema.parse({
    ...defaultConfiguration,
    ...overrides,
  });

const createSource = (
  name: BaseActorSource["name"],
  profile: Partial<ActorProfile> | undefined,
): BaseActorSource & { lookup: ReturnType<typeof vi.fn> } => {
  return {
    name,
    lookup: vi.fn(async () => ({
      source: name,
      success: true,
      profile: profile ? { name: "Actor A", ...profile } : undefined,
      warnings: [],
    })),
  };
};

describe("ActorSourceProvider image lookup", () => {
  it("applies configured aliases to lookups and refreshes the cache when the mapping changes", async () => {
    const source = createSource("official", { photo_url: "https://official.example.com/actor.jpg" });
    const provider = new ActorSourceProvider({ registry: new ActorSourceRegistry([source]) });
    const basePersonSync = {
      ...defaultConfiguration.personSync,
      personImageSources: ["official"] as const,
    };
    const config = createConfig({
      personSync: basePersonSync,
      nameMappings: {
        ...defaultConfiguration.nameMappings,
        actors: [{ name: "河北彩花", aliases: ["河北彩伽", "河北彩花（河北彩伽）"] }],
      },
    });

    await provider.lookup(config, { name: "河北彩伽", requiredField: "photo_url" });
    await provider.lookup(config, { name: "河北彩花", requiredField: "photo_url" });

    expect(source.lookup).toHaveBeenCalledTimes(1);
    expect(source.lookup).toHaveBeenCalledWith(
      config,
      expect.objectContaining({
        name: "河北彩花",
        aliases: ["河北彩伽", "河北彩花（河北彩伽）"],
      }),
    );

    const updatedConfig = createConfig({
      personSync: basePersonSync,
      nameMappings: { ...defaultConfiguration.nameMappings, actors: [{ name: "河北彩花", aliases: ["河北彩伽"] }] },
    });
    await provider.lookup(updatedConfig, { name: "河北彩花", requiredField: "photo_url" });

    expect(source.lookup).toHaveBeenCalledTimes(2);
  });

  it("respects image-source ordering and stops once an earlier source returns photo_url", async () => {
    const cases = [
      {
        registry: () => {
          const official = createSource("official", {
            photo_url: "https://official.example.com/actor-a.jpg",
          });
          const avbase = createSource("avbase", {
            photo_url: "https://avbase.example.com/actor-a.jpg",
          });
          return { sources: { official, avbase }, registry: new ActorSourceRegistry([official, avbase]) };
        },
        config: createConfig({
          personSync: {
            ...defaultConfiguration.personSync,
            personOverviewSources: ["avjoho", "avbase", "official"],
            personImageSources: ["official", "avbase"],
          },
        }),
        expectedPhotoUrl: "https://official.example.com/actor-a.jpg",
        expectedSource: "official",
        called: { official: 1, avbase: 0 },
      },
      {
        registry: () => {
          const local = createSource("local", {
            photo_url: "/tmp/Actor A.jpg",
          });
          const official = createSource("official", {
            photo_url: "https://official.example.com/actor-a.jpg",
          });
          return { sources: { local, official }, registry: new ActorSourceRegistry([local, official]) };
        },
        config: createConfig({
          personSync: {
            ...defaultConfiguration.personSync,
            personImageSources: ["local", "official"],
          },
        }),
        expectedPhotoUrl: "/tmp/Actor A.jpg",
        expectedSource: "local",
        called: { local: 1, official: 0 },
      },
    ];

    for (const { registry, config, expectedPhotoUrl, expectedSource, called } of cases) {
      const { registry: sourceRegistry, sources } = registry();
      const provider = new ActorSourceProvider({
        registry: sourceRegistry,
      });

      const result = await provider.lookup(config, {
        name: "Actor A",
        requiredField: "photo_url",
      });

      expect(result.profile?.photo_url).toBe(expectedPhotoUrl);
      expect(result.profileSources.photo_url).toBe(expectedSource);
      for (const [name, count] of Object.entries(called)) {
        expect(sources[name as keyof typeof sources]?.lookup).toHaveBeenCalledTimes(count);
      }
    }
  });

  it("ignores avjoho photo_url while keeping its overview metadata in full lookups", async () => {
    const avjoho = createSource("avjoho", {
      photo_url: "https://db.avjoho.com/wp-content/uploads/veo00064ps.jpg",
      description: "AVJOHO profile",
    });
    const avbase = createSource("avbase", {
      photo_url: "https://pics.dmm.co.jp/mono/actjpgs/nanase_arisu.jpg",
    });

    const provider = new ActorSourceProvider({
      registry: new ActorSourceRegistry([avjoho, avbase]),
    });

    const result = await provider.lookup(
      createConfig({
        personSync: {
          ...defaultConfiguration.personSync,
          personOverviewSources: ["avjoho", "avbase", "official"],
          personImageSources: ["local", "avbase"],
        },
      }),
      {
        name: "七瀬アリス",
      },
    );

    expect(result.profile?.description).toBe("AVJOHO profile");
    expect(result.profile?.photo_url).toBe("https://pics.dmm.co.jp/mono/actjpgs/nanase_arisu.jpg");
    expect(result.profileSources.description).toBe("avjoho");
    expect(result.profileSources.photo_url).toBe("avbase");
    expect(avjoho.lookup).toHaveBeenCalledTimes(1);
    expect(avbase.lookup).toHaveBeenCalledTimes(1);
  });

  it("takes the bio from the first qualified source and fills its missing facts from later sources that agree with it", async () => {
    const cases = [
      {
        registry: () => {
          const official = createSource("official", {
            aliases: ["Official Alias"],
          });
          const avbase = createSource("avbase", {
            description: "AVBASE profile",
            birth_date: "1999-05-08",
            bust_cm: 79,
          });
          // Differing measurements don't make this another actress.
          const avjoho = createSource("avjoho", {
            birth_date: "1999-05-08",
            birth_place: "神奈川県",
            blood_type: "A",
            height_cm: 166,
            bust_cm: 82,
          });
          return {
            sources: { official, avbase, avjoho },
            registry: new ActorSourceRegistry([official, avbase, avjoho]),
          };
        },
        config: createConfig({
          personSync: {
            ...defaultConfiguration.personSync,
            personOverviewSources: ["official", "avbase", "avjoho"],
            personImageSources: ["official", "avbase"],
          },
        }),
        assert: (result: Awaited<ReturnType<ActorSourceProvider["lookup"]>>) => {
          expect(result.profile).toMatchObject({
            name: "Actor A",
            aliases: ["Official Alias"],
            description: "AVBASE profile",
            birth_date: "1999-05-08",
            birth_place: "神奈川県",
            blood_type: "A",
            height_cm: 166,
            bust_cm: 79,
          });
          expect(result.profileSources.description).toBe("avbase");
          expect(result.profileSources.birth_date).toBe("avbase");
          expect(result.profileSources.birth_place).toBe("avjoho");
        },
      },
      {
        registry: () => {
          const official = createSource("official", {
            aliases: ["Official Alias"],
          });
          const avbase = createSource("avbase", {
            birth_date: "1999-05-08",
            birth_place: "神奈川県",
            height_cm: 166,
          });
          const avjoho = createSource("avjoho", { description: "AVJOHO profile" });
          return {
            sources: { official, avbase, avjoho },
            registry: new ActorSourceRegistry([official, avbase, avjoho]),
          };
        },
        config: createConfig({
          personSync: {
            ...defaultConfiguration.personSync,
            personOverviewSources: ["official", "avbase", "avjoho"],
          },
        }),
        assert: (result: Awaited<ReturnType<ActorSourceProvider["lookup"]>>) => {
          // The primary source lists only facts, so the bio text comes from the next source that has one.
          expect(result.profile.description).toBe("AVJOHO profile");
          expect(result.profileSources.description).toBe("avjoho");
          expect(result.profile.birth_date).toBe("1999-05-08");
          expect(result.profile.birth_place).toBe("神奈川県");
          expect(result.profile.height_cm).toBe(166);
          expect(result.profileSources.birth_date).toBe("avbase");
          expect(result.profile.aliases).toEqual(["Official Alias"]);
        },
      },
      {
        registry: () => {
          const official = createSource("official", {
            description: "Official profile",
            birth_date: "1999-05-08",
            height_cm: 166,
          });
          // Other actresses with the same name: one's birthday and the other's height differ, so neither fills the gaps.
          const avbase = createSource("avbase", { birth_date: "1990-01-01", birth_place: "大阪府" });
          const avjoho = createSource("avjoho", { height_cm: 150, birth_place: "大阪府", blood_type: "B" });
          return {
            sources: { official, avbase, avjoho },
            registry: new ActorSourceRegistry([official, avbase, avjoho]),
          };
        },
        config: createConfig({
          personSync: {
            ...defaultConfiguration.personSync,
            personOverviewSources: ["official", "avbase", "avjoho"],
          },
        }),
        assert: (result: Awaited<ReturnType<ActorSourceProvider["lookup"]>>) => {
          expect(result.profile).toMatchObject({ description: "Official profile", birth_date: "1999-05-08" });
          expect(result.profile.birth_place).toBeUndefined();
          expect(result.profile.blood_type).toBeUndefined();
        },
      },
    ];

    for (const { registry, config, assert } of cases) {
      const provider = new ActorSourceProvider({
        registry: registry().registry,
      });

      const result = await provider.lookup(config, {
        name: "Actor A",
      });

      assert(result);
    }
  });
});
