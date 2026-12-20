import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultConfiguration } from "@mdcz/shared/config";
import { serializeConfiguration } from "@mdcz/shared/configCodec";
import { describe, expect, it } from "vitest";
import {
  mergeRuntimeConfig,
  parseRuntimeConfiguration,
  RUNTIME_AUTH_STATE_FILE,
  RuntimeConfigProfileStore,
  RuntimeConfigService,
  RuntimeConfigValidationError,
} from "./index";

describe("RuntimeConfigProfileStore", () => {
  it("creates a default TOML profile and reloads persisted configuration", async () => {
    const configDir = await createTempDir();
    const store = new RuntimeConfigProfileStore({ configDir });

    const configuration = await store.load();
    const persisted = await readFile(join(configDir, "default.toml"), "utf8");

    expect(configuration).toEqual(defaultConfiguration);
    expect(persisted).toContain("[network]");

    await store.save({
      ...defaultConfiguration,
      network: { ...defaultConfiguration.network, timeout: 22 },
      download: { ...defaultConfiguration.download, nfoIgnoreFields: ["plot", "director"] },
    });

    const reloaded = await new RuntimeConfigProfileStore({ configDir }).load();
    expect(reloaded.network.timeout).toBe(22);
    expect(reloaded.download.nfoIgnoreFields).toEqual(["plot", "director"]);
  });

  it("manages profile lifecycle and preserves active profile injection", async () => {
    const configDir = await createTempDir();
    const store = new RuntimeConfigProfileStore({ configDir });

    await store.load();
    await store.createProfile("windows-dev");
    await store.switchProfile("windows-dev");
    await expect(store.createProfile("auth-state")).rejects.toThrow("reserved");

    expect(await store.listProfiles()).toEqual({
      profiles: ["default", "windows-dev"],
      active: "windows-dev",
    });

    const reloaded = new RuntimeConfigProfileStore({ configDir, activeProfileName: "windows-dev" });
    expect(reloaded.configPath).toBe(join(configDir, "windows-dev.toml"));
  });

  it("imports, exports, and validates profile content", async () => {
    const configDir = await createTempDir();
    const store = new RuntimeConfigProfileStore({ configDir });
    await store.load();

    const result = await store.importProfile({
      name: "imported",
      content: serializeConfiguration({
        ...defaultConfiguration,
        network: { ...defaultConfiguration.network, timeout: 22 },
      }),
    });

    expect(result).toEqual({ profileName: "imported", overwritten: false, active: false });
    expect((await store.exportProfile("imported")).content).toContain("timeout = 22");

    await store.importProfile({
      name: "json-imported",
      content: JSON.stringify({
        ...defaultConfiguration,
        network: { ...defaultConfiguration.network, timeout: 44 },
      }),
      fileName: "json-imported.json",
    });
    expect((await store.exportProfile("json-imported")).content).toContain("timeout = 44");

    await store.createProfile("copied", {
      ...defaultConfiguration,
      network: { ...defaultConfiguration.network, timeout: 33, javdbCookie: "sid=secret" },
      llm: { ...defaultConfiguration.llm, apiKey: "sk-main", modelName: "gpt-test" },
      notifications: { ...defaultConfiguration.notifications, barkUrl: "https://api.day.app/secret-key" },
    });
    const sharedExport = await store.exportProfile("copied", undefined, { redactSecrets: true });
    expect(sharedExport.fileName).toBe("copied-shared.toml");
    expect(sharedExport.content).toContain("timeout = 33");
    expect(sharedExport.content).toContain('modelName = "gpt-test"');
    expect(sharedExport.content).not.toContain("sid=secret");
    expect(sharedExport.content).not.toContain("sk-main");
    expect(sharedExport.content).not.toContain("secret-key");

    await expect(
      store.importProfile({
        name: "bad",
        content: '[naming]\npartStyle = "invalid"\n',
      }),
    ).rejects.toBeInstanceOf(RuntimeConfigValidationError);
  });

  it("cleans invalid inactive legacy profiles without touching the active profile or the admin credential", async () => {
    const configDir = await createTempDir();
    const store = new RuntimeConfigProfileStore({ configDir });
    await store.load();
    await writeFile(join(configDir, "broken.json"), JSON.stringify({ jellyfin: { userId: "not-a-uuid" } }), "utf8");
    const authStatePath = join(configDir, RUNTIME_AUTH_STATE_FILE);
    await writeFile(authStatePath, JSON.stringify({ passwordHash: "scrypt$x$y", jellyfin: 1 }), "utf8");

    await store.cleanupInvalidNonActiveProfiles();
    await store.removeLibraryNamingFromInactiveProfiles();

    expect((await store.listProfiles()).profiles).toEqual(["default"]);
    expect(JSON.parse(await readFile(authStatePath, "utf8"))).toEqual({ passwordHash: "scrypt$x$y", jellyfin: 1 });
  });
});

describe("runtime config helpers", () => {
  it("merges patches, reports field errors, and converts moved settings once", async () => {
    const merged = mergeRuntimeConfig(defaultConfiguration, { network: { timeout: 33 } });

    expect(parseRuntimeConfiguration(merged).network.timeout).toBe(33);
    expect(() => parseRuntimeConfiguration({ paths: { actorPhotoFolder: "actors" } })).toThrow(
      RuntimeConfigValidationError,
    );
    expect(() => parseRuntimeConfiguration({ naming: { partStyle: "invalid" } })).toThrow(RuntimeConfigValidationError);

    const configDir = await createTempDir();
    const mediaPath = join(configDir, "media");
    await writeFile(
      join(configDir, "default.toml"),
      [
        "[paths]",
        `mediaPath = ${JSON.stringify(mediaPath)}`,
        'successOutputFolder = "out"',
        'actorPhotoFolder = "actors"',
        "[behavior]",
        "successFileRename = false",
        "[naming]",
        'folderTemplate = "{number}"',
        'assetNamingMode = "followVideo"',
        "[download]",
        'nfoNaming = "movie"',
        "[watch]",
        "enabled = true",
        "intervalMinutes = 30",
      ].join("\n"),
      "utf8",
    );
    const service = new RuntimeConfigService({ store: new RuntimeConfigProfileStore({ configDir }) });
    const loaded = await service.load();

    expect(loaded.paths.actorPhotoFolder).toBe(join(mediaPath, "actors"));
    expect(loaded).not.toHaveProperty("watch");
    expect(service.takeLegacyConversion()).toEqual({
      library: {
        name: "media",
        sourcePath: mediaPath,
        outputPath: join(mediaPath, "out"),
        folderTemplate: "{number}",
        fileTemplate: "{filename}",
        placement: "move",
        assetNaming: "followVideo",
        nfoNaming: "movie",
        automation: "scrape",
        discovery: "events",
        cloudPath: "",
        directWrite: false,
        scanIntervalMinutes: 30,
      },
    });
    expect(service.takeLegacyConversion()).toBeUndefined();

    // A 0.20 configuration names files for every library; its libraries take that naming over.
    const libraryDir = await createTempDir();
    await writeFile(
      join(libraryDir, "default.toml"),
      '[naming]\nassetNamingMode = "followVideo"\n[download]\nnfoNaming = "bogus"\n',
      "utf8",
    );
    const libraryService = new RuntimeConfigService({
      store: new RuntimeConfigProfileStore({ configDir: libraryDir }),
    });
    expect((await libraryService.load()).naming).not.toHaveProperty("assetNamingMode");
    expect(libraryService.takeLegacyConversion()).toEqual({
      naming: { assetNaming: "followVideo", nfoNaming: "both" },
    });

    // A 0.22 configuration only moves sections, its LLM connection, actor aliases, badges and proxy switch;
    // libraries take nothing, but the file is still saved back.
    const llmDir = await createTempDir();
    await writeFile(
      join(llmDir, "default.toml"),
      '[translate]\nllmModelName = "local-model"\nllmApiKey = "sk-local"\nllmTemperature = 0.4\n' +
        '[[personSync.actorAliases]]\nname = "河北彩花"\naliases = ["河北彩伽"]\n' +
        '[download]\ntagBadgeTypes = ["subtitle", "fullHd"]\ntagBadgePosition = "bottomLeft"\n' +
        '[network]\nuseProxy = false\nproxyType = "http"\nproxy = "127.0.0.1:7890"\n',
      "utf8",
    );
    const llmService = new RuntimeConfigService({ store: new RuntimeConfigProfileStore({ configDir: llmDir }) });
    const llmLoaded = await llmService.load();
    expect(llmLoaded.translate).not.toHaveProperty("llmModelName");
    expect(llmLoaded.llm).toMatchObject({ modelName: "local-model", apiKey: "sk-local", temperature: 0.4 });
    expect(llmLoaded.personSync).not.toHaveProperty("actorAliases");
    expect(llmLoaded.nameMappings.actors).toEqual([{ name: "河北彩花", aliases: ["河北彩伽"] }]);
    expect(llmLoaded.network).toMatchObject({ proxyType: "none", proxy: "127.0.0.1:7890" });
    expect(llmLoaded.network).not.toHaveProperty("useProxy");
    expect(llmLoaded.download.tagBadgeItems).toEqual([
      { condition: "subtitle", corner: "bottomLeft" },
      { condition: "fullHd", corner: "bottomLeft" },
    ]);
    expect(llmService.takeLegacyConversion()).toEqual({});

    // A 0.24 configuration gives each badge a corner or off; unset badges keep 0.24's corners, in 0.24's order.
    const badgeDir = await createTempDir();
    await writeFile(
      join(badgeDir, "default.toml"),
      '[download]\ntagBadgeImageOverrides = true\n[download.tagBadgeCorners]\nsubtitle = "bottomRight"\numr = "off"\nfullHd = "topLeft"\n',
      "utf8",
    );
    const badgeLoaded = await new RuntimeConfigService({
      store: new RuntimeConfigProfileStore({ configDir: badgeDir }),
    }).load();
    expect(badgeLoaded.download).toMatchObject({
      tagBadgeLook: "image",
      tagBadgeItems: [
        { condition: "subtitle", corner: "bottomRight" },
        { condition: "leak", corner: "topRight" },
        { condition: "uncensored", corner: "topRight" },
        { condition: "fullHd", corner: "topLeft" },
        { condition: "fourK", corner: "bottomRight" },
        { condition: "eightK", corner: "bottomRight" },
      ],
    });
    expect(badgeLoaded.download).not.toHaveProperty("tagBadgeCorners");

    const mixedDir = await createTempDir();
    await writeFile(
      join(mixedDir, "default.toml"),
      '[download]\ntagBadgeLook = "pill"\ntagBadgeImageOverrides = true\n[[download.tagBadgeItems]]\ncondition = "part"\ncorner = "bottomLeft"\n',
      "utf8",
    );
    const mixedLoaded = await new RuntimeConfigService({
      store: new RuntimeConfigProfileStore({ configDir: mixedDir }),
    }).load();
    expect(mixedLoaded.download).toMatchObject({
      tagBadgeLook: "pill",
      tagBadgeItems: [{ condition: "part", corner: "bottomLeft" }],
    });
  });

  it("removes library naming from inactive profiles but keeps a single-directory profile whole", async () => {
    const configDir = await createTempDir();
    const active = '[download]\nnfoNaming = "movie"\n';
    const singleDirectory = '[paths]\nmediaPath = "/media"\n[download]\nnfoNaming = "filename"\n';
    await writeFile(join(configDir, "default.toml"), active, "utf8");
    await writeFile(
      join(configDir, "other.json"),
      JSON.stringify({ naming: { assetNamingMode: "followVideo", actorNameMax: 2 }, download: { nfoNaming: "both" } }),
      "utf8",
    );
    await writeFile(join(configDir, "old.toml"), singleDirectory, "utf8");
    await writeFile(join(configDir, "broken.toml"), "[[[", "utf8");
    const store = new RuntimeConfigProfileStore({ configDir });

    await store.removeLibraryNamingFromInactiveProfiles();

    expect(JSON.parse(await readFile(join(configDir, "other.json"), "utf8"))).toEqual({
      naming: { actorNameMax: 2 },
      download: {},
    });
    await expect(readFile(join(configDir, "old.toml"), "utf8")).resolves.toBe(singleDirectory);
    await expect(readFile(join(configDir, "default.toml"), "utf8")).resolves.toBe(active);
    await expect(readFile(join(configDir, "broken.toml"), "utf8")).resolves.toBe("[[[");
  });
});

describe("RuntimeConfigService profile watcher", () => {
  it("validates an active profile import before replacing its file", async () => {
    const configDir = await createTempDir();
    const profilePath = join(configDir, "default.toml");
    const sourcePath = join(configDir, "incoming.toml");
    let afterCommit = 0;
    const service = new RuntimeConfigService({
      store: new RuntimeConfigProfileStore({ configDir }),
      onBeforeCommit: (configuration) => {
        if (configuration.paths.actorPhotoFolder) throw new Error("actor folder unavailable");
      },
      onAfterCommit: (_configuration, { source }) => {
        if (source === "save") afterCommit += 1;
      },
    });
    await service.load();
    const original = await readFile(profilePath, "utf8");
    await writeFile(
      sourcePath,
      serializeConfiguration({
        ...defaultConfiguration,
        paths: { ...defaultConfiguration.paths, actorPhotoFolder: "/offline/actors" },
      }),
      "utf8",
    );

    await expect(service.importProfileFromFile({ sourcePath, name: "default", overwrite: true })).rejects.toThrow(
      "actor folder unavailable",
    );
    await expect(readFile(profilePath, "utf8")).resolves.toBe(original);
    await expect(service.get()).resolves.toMatchObject({ paths: { actorPhotoFolder: "" } });
    expect(afterCommit).toBe(0);
  });

  it("does not register after commit when save finalization fails", async () => {
    const configDir = await createTempDir();
    let afterCommit = 0;
    const service = new RuntimeConfigService({
      store: new RuntimeConfigProfileStore({ configDir }),
      onAfterSave: () => {
        throw new Error("persist failed");
      },
      onAfterCommit: (_configuration, { source }) => {
        if (source === "save") afterCommit += 1;
      },
    });
    await service.load();

    await expect(service.update({ network: { timeout: 12 } })).rejects.toThrow("persist failed");
    expect(afterCommit).toBe(0);
  });

  it("rejects a switched profile before applying loaded configuration", async () => {
    const configDir = await createTempDir();
    const appliedActorFolders: string[] = [];
    const store = new RuntimeConfigProfileStore({ configDir });
    const service = new RuntimeConfigService({
      store,
      onAfterLoad: (configuration) => {
        appliedActorFolders.push(configuration.paths.actorPhotoFolder);
        return configuration;
      },
      onBeforeCommit: (configuration, { source }) => {
        if (source === "switch" && configuration.paths.actorPhotoFolder) throw new Error("actor folder unavailable");
      },
    });
    await service.load();
    await store.createProfile("offline");
    await writeFile(
      join(configDir, "offline.toml"),
      serializeConfiguration({
        ...defaultConfiguration,
        paths: { ...defaultConfiguration.paths, actorPhotoFolder: "/offline/actors" },
      }),
      "utf8",
    );

    await expect(service.switchProfile("offline")).rejects.toThrow("actor folder unavailable");
    expect(appliedActorFolders).toEqual([""]);
    await expect(service.get()).resolves.toMatchObject({ paths: { actorPhotoFolder: "" } });
    expect((await store.listProfiles()).active).toBe("default");
  });
});

const createTempDir = async (): Promise<string> => await mkdtemp(join(tmpdir(), "mdcz-runtime-config-"));
