import { noopRuntimeLogger } from "@mdcz/runtime/shared";
import { type Configuration, defaultConfiguration } from "@mdcz/shared/config";
import type { ActorProfile } from "@mdcz/shared/types";
import { describe, expect, it, vi } from "vitest";
import { ActorSourceProvider } from "./ActorSourceProvider";
import { ActorSourceRegistry } from "./registry";
import type { ActorSourceResult, BaseActorSource } from "./types";

describe("ActorSourceProvider media-server ports", () => {
  it("keeps the configured spelling when a source is unavailable", async () => {
    const provider = new ActorSourceProvider({ registry: new ActorSourceRegistry() });

    for (const name of ["Actor A", "ActorA"]) {
      const result = await provider.lookup(
        {
          paths: { actorPhotoFolder: "", mediaPath: "" },
          nameMappings: { actors: [{ name, aliases: ["Stage Name"] }] },
          personSync: {
            personImageSources: ["gfriends"],
            personOverviewSources: [],
          },
        } as never,
        "Stage Name",
      );

      expect(result.profile).toEqual({ name, aliases: ["Stage Name"] });
      expect(result.warnings).toEqual(['Actor source "gfriends" is not registered.']);
    }
  });

  it("stops when the requested photo or overview is complete and retains collected aliases", async () => {
    const calls: string[] = [];
    const warn = vi.fn();
    const source = (
      name: BaseActorSource["name"],
      profile: Omit<ActorProfile, "name">,
      warnings: string[] = [],
    ): BaseActorSource => ({
      name,
      lookup: async () => {
        calls.push(name);
        return { source: name, success: true, profile: { name: "Actor A", ...profile }, warnings };
      },
    });
    const provider = new ActorSourceProvider({
      logger: { ...noopRuntimeLogger, warn },
      registry: new ActorSourceRegistry([
        source("local", { photo_url: "/photos/actor-a.jpg" }, ["local source note"]),
        source("gfriends", { photo_url: "https://example.com/actor-a.jpg" }),
        source("avbase", { aliases: ["Primary"], description: "Bio", birth_date: "2000-01-01", birth_place: "Tokyo" }),
        source("official", { aliases: ["Other"] }),
        source("avjoho", {}),
      ]),
    });
    const config: Configuration = {
      ...defaultConfiguration,
      personSync: { ...defaultConfiguration.personSync, personImageSources: ["local", "gfriends"] },
    };
    const photo = await provider.lookup(config, { name: "Actor A", requiredField: "photo_url" });
    expect(calls).toEqual(["local"]);
    expect(photo.profile.photo_url).toBe("/photos/actor-a.jpg");
    expect(photo.profileSources.photo_url).toBe("local");
    expect(warn).toHaveBeenCalledExactlyOnceWith("local source note");

    const overview = await provider.lookup(
      {
        ...config,
        personSync: {
          ...config.personSync,
          personImageSources: [],
          personOverviewSources: ["avbase", "official", "avjoho"],
        },
      },
      "Actor A",
    );
    expect(calls).toEqual(["local", "avbase", "official"]);
    expect(overview.profile.aliases).toEqual(["Primary", "Other"]);
  });

  it("lists the stage names of the first source whose performer used the name, and fails when one that failed might have known them", async () => {
    const calls: string[] = [];
    const source = (name: "minnano" | "avbase", result: Omit<ActorSourceResult, "source" | "warnings">) => ({
      name,
      lookup: async (): Promise<ActorSourceResult> => {
        calls.push(name);
        return { source: name, warnings: [`${name} note`], ...result };
      },
    });
    const lookup = (registry: BaseActorSource[], name: string) =>
      new ActorSourceProvider({ registry: new ActorSourceRegistry(registry) }).lookupStageNames({} as never, name);
    const minnanoKnows = source("minnano", { success: true, profile: { name: "橋本ありな", aliases: ["新ありな"] } });

    await expect(
      lookup(
        [source("avbase", { success: true, profile: { name: "新ありな", aliases: ["橋本ありな"] } }), minnanoKnows],
        "橋本ありな",
      ),
    ).resolves.toEqual(["橋本ありな", "新ありな"]);
    expect(calls).toEqual(["avbase"]);
    // avbase's search returned someone else, so みんなのAV decides.
    await expect(
      lookup(
        [source("avbase", { success: true, profile: { name: "別人", aliases: ["別名"] } }), minnanoKnows],
        "橋本ありな",
      ),
    ).resolves.toEqual(["橋本ありな", "新ありな"]);
    await expect(
      lookup([source("avbase", { success: true }), source("minnano", { success: true })], "Nobody"),
    ).resolves.toEqual(["Nobody"]);
    await expect(lookup([source("avbase", { success: false }), minnanoKnows], "橋本ありな")).resolves.toEqual([
      "橋本ありな",
      "新ありな",
    ]);
    await expect(
      lookup([source("avbase", { success: false }), source("minnano", { success: true })], "Nobody"),
    ).rejects.toThrow(/avbase note/u);
  });
});
