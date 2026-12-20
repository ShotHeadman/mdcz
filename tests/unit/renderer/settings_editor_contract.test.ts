import {
  buildAutoSaveFlatPayload,
  buildSettingsBrowseState,
  FIELD_REGISTRY,
  flattenConfig,
  mergeConfigWithFlatPayload,
  runLatestRevisionTask,
  unflattenConfig,
} from "@mdcz/views/settings";
import { describe, expect, it, vi } from "vitest";

const entry = (key: string) => FIELD_REGISTRY.find((candidate) => candidate.key === key);

describe("settings editor metadata and filtering", () => {
  it("keeps registry visibility boundaries explicit and excludes removed or library-owned keys", () => {
    expect(entry("scrape.javdbDelaySeconds")?.visibility).toBe("advanced");
    expect(entry("naming.releaseRule")?.visibility).toBe("advanced");
    expect(entry("naming.censoredStyle")?.visibility).toBe("advanced");
    expect(entry("scrape.r18MetadataLanguage")?.visibility).toBe("hidden");

    const keys = new Set<string>(FIELD_REGISTRY.map((candidate) => candidate.key));
    for (const excluded of [
      "behavior.updateCheck",
      "download.sceneImageConcurrency",
      "ui.showLogsPanel",
      "ui.hideDock",
      "ui.hideMenu",
      "ui.hideWindowButtons",
      "paths.mediaPath",
      "paths.successOutputFolder",
      "behavior.metadataOnly",
      "naming.folderTemplate",
    ]) {
      expect(keys.has(excluded)).toBe(false);
    }
  });

  it("round-trips registered settings through flatten and unflatten", () => {
    const sample = {
      download: {
        tagBadgeItems: [{ condition: "tag", corner: "topLeft", words: ["VR"] }],
        nfoIgnoreFields: ["director"],
      },
      scrape: {
        sites: ["javdb"],
        filenameIgnoreTokens: ["[7SIS-001]+"],
        filenameBlacklistTokens: ["sample."],
      },
      paths: { defaultScanExcludeDirs: ["failed_22", "/archive/output"] },
      aggregation: { fieldPriorities: { durationSeconds: ["dmm_tv", "avbase"] } },
    };

    const flat = flattenConfig(sample);
    expect(flat).toMatchObject({
      "download.tagBadgeItems": sample.download.tagBadgeItems,
      "download.nfoIgnoreFields": sample.download.nfoIgnoreFields,
      "scrape.sites": sample.scrape.sites,
      "paths.defaultScanExcludeDirs": sample.paths.defaultScanExcludeDirs,
      "aggregation.fieldPriorities.durationSeconds": sample.aggregation.fieldPriorities.durationSeconds,
    });
    expect(unflattenConfig(flat)).toMatchObject(sample);
  });

  it("filters by advanced gate, modified-only toggle, conditional fields, and search aliases", () => {
    const normal = buildSettingsBrowseState({ query: "", showAdvanced: false, modifiedKeys: new Set() });
    expect(normal.visibleKeySet.has("paths.actorPhotoFolder")).toBe(true);
    expect(normal.visibleKeySet.has("scrape.javdbDelaySeconds")).toBe(false);

    const advanced = buildSettingsBrowseState({ query: "", showAdvanced: true, modifiedKeys: new Set() });
    expect(advanced.visibleKeySet.has("scrape.javdbDelaySeconds")).toBe(true);
    expect(advanced.hasVisibleAdvancedEntries).toBe(true);

    const modified = buildSettingsBrowseState({
      query: "",
      onlyModified: true,
      showAdvanced: false,
      modifiedKeys: new Set(["scrape.javdbDelaySeconds", "paths.actorPhotoFolder"]),
    });
    expect(modified.hasActiveFilters).toBe(true);
    expect(modified.visibleEntries.map((candidate) => candidate.key)).toEqual(["paths.actorPhotoFolder"]);

    const cases: Array<[string, boolean, string[]]> = [
      ["保留已有横版缩略图", false, ["download.keepThumb"]],
      ["LLM 翻译提示词", false, ["translate.llmPrompt"]],
      ["JavDB 请求延迟", false, []],
      ["JavDB 请求延迟", true, ["scrape.javdbDelaySeconds"]],
      ["fanza", false, ["scrape.sites"]],
    ];
    for (const [query, showAdvanced, expected] of cases) {
      const state = buildSettingsBrowseState({ query, showAdvanced, modifiedKeys: new Set() });
      expect(state.visibleEntries.map((candidate) => candidate.key)).toEqual(expected);
    }

    const aliasHits: Array<[string, string]> = [
      ["subtitle", "download.tagBadgeItems"],
      ["4k", "download.tagBadgeItems"],
      ["top right", "download.tagBadges"],
      ["watermark", "download.tagBadgeLook"],
      ["直连", "scrape.sites"],
    ];
    for (const [query, expectedKey] of aliasHits) {
      const state = buildSettingsBrowseState({ query, showAdvanced: false, modifiedKeys: new Set() });
      expect(state.visibleEntries.map((candidate) => candidate.key)).toContain(expectedKey);
    }
  });

  it("builds autosave payloads, merges cache updates, and drops superseded revisions", async () => {
    const payload = buildAutoSaveFlatPayload(
      "translate.deeplApiKey",
      "secret",
      {
        translate: {
          engine: { type: "server", message: "缺少 API Key" },
          deeplApiKey: { type: "server", message: "缺少 API Key" },
        },
      },
      (fieldPath) => (fieldPath === "translate.engine" ? "openai" : undefined),
    );
    expect(payload).toEqual({ "translate.engine": "openai", "translate.deeplApiKey": "secret" });
    expect(
      mergeConfigWithFlatPayload(
        { translate: { engine: "google", deeplApiKey: "" } },
        { "translate.engine": "deepl", "translate.deeplApiKey": "secret" },
      ),
    ).toEqual({ translate: { engine: "deepl", deeplApiKey: "secret" } });

    const revisions = new Map([["paths.actorPhotoFolder", 2]]);
    const run = vi.fn(async () => {});
    const finalize = vi.fn();

    await runLatestRevisionTask({ revisions, path: "paths.actorPhotoFolder", revision: 1, run, finalize });
    expect(run).not.toHaveBeenCalled();

    await runLatestRevisionTask({ revisions, path: "paths.actorPhotoFolder", revision: 2, run, finalize });
    expect(run).toHaveBeenCalledTimes(1);
    expect(finalize).toHaveBeenCalledTimes(2);
  });
});
