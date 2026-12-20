import path from "node:path";
import { ASSET_NAMING_MODES, NFO_NAMING_MODES } from "@mdcz/shared/assetNaming";
import type { MediaLibrarySettings } from "@mdcz/shared/mediaLibrary";
import { POSTER_BADGE_CORNERS, POSTER_BADGE_TYPES_0_24 } from "@mdcz/shared/posterBadges";

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const text = (value: unknown, fallback: string): string => (typeof value === "string" ? value.trim() : fallback);
const flag = (value: unknown, fallback: boolean): boolean => (typeof value === "boolean" ? value : fallback);
const option = <T extends string>(value: unknown, options: readonly T[], fallback: T): T =>
  options.includes(value as T) ? (value as T) : fallback;

export type LibraryNaming = Pick<MediaLibrarySettings, "assetNaming" | "nfoNaming">;

export interface LegacyConfigurationConversion {
  /** The library the single-directory settings described; absent when no media directory was set. */
  library?: MediaLibrarySettings;
  /** The naming every existing library takes over from a configuration that held it. */
  naming?: LibraryNaming;
}

/** 0.19 kept one media directory and its organizing rules in the configuration; 0.20 moved them into libraries. */
const isSingleDirectoryConfiguration = (document: Record<string, unknown>): boolean => {
  const paths = record(document.paths);
  const behavior = record(document.behavior);
  const naming = record(document.naming);
  return (
    ["mediaPath", "metadataPath", "successOutputFolder"].some((key) => key in paths) ||
    ["metadataOnly", "successFileMove", "successFileRename"].some((key) => key in behavior) ||
    ["folderTemplate", "fileTemplate"].some((key) => key in naming) ||
    "watch" in document
  );
};

/** Asset and NFO naming were global until 0.21; they belong to each library now. */
const readLibraryNaming = (document: Record<string, unknown>): LibraryNaming | undefined => {
  const naming = record(document.naming);
  const download = record(document.download);
  if (!("assetNamingMode" in naming) && !("nfoNaming" in download)) return undefined;
  return {
    assetNaming: option(naming.assetNamingMode, ASSET_NAMING_MODES, "fixed"),
    nfoNaming: option(download.nfoNaming, NFO_NAMING_MODES, "both"),
  };
};

/** The LLM connection sat under translation until 0.23; translation, the number fallback and Brief share it. */
const MOVED_LLM_KEYS = {
  llmModelName: "modelName",
  llmApiKey: "apiKey",
  llmBaseUrl: "baseUrl",
  llmApiFormat: "apiFormat",
  llmServiceType: "serviceType",
  llmTemperature: "temperature",
  llmReasoning: "reasoning",
  llmOutputFormat: "outputFormat",
  llmTimeout: "timeout",
  llmMaxRetries: "maxRetries",
  llmMaxRequestsPerSecond: "maxRequestsPerSecond",
} as const;

const moveLlmSettings = (document: Record<string, unknown>): boolean => {
  const translate = record(document.translate);
  if (!Object.keys(MOVED_LLM_KEYS).some((key) => key in translate)) return false;
  const llm = { ...record(document.llm) };
  for (const [from, to] of Object.entries(MOVED_LLM_KEYS)) {
    if (!(from in translate)) continue;
    llm[to] ??= translate[from];
    delete translate[from];
  }
  document.llm = llm;
  return true;
};

/** Actor aliases sat under person sync until 0.24; name mappings cover them and five more fields. */
const moveActorAliases = (document: Record<string, unknown>): boolean => {
  const personSync = record(document.personSync);
  if (!("actorAliases" in personSync)) return false;
  // Releases up to 0.19 wrote an empty `[personSync.actorAliases]` table, which is no list of actors.
  if (Array.isArray(personSync.actorAliases)) {
    const nameMappings = record(document.nameMappings);
    nameMappings.actors ??= personSync.actorAliases;
    document.nameMappings = nameMappings;
  }
  delete personSync.actorAliases;
  return true;
};

const BADGE_PLACEMENTS_0_24 = ["off", ...POSTER_BADGE_CORNERS] as const;
const DEFAULT_BADGE_PLACEMENTS_0_24: Record<
  (typeof POSTER_BADGE_TYPES_0_24)[number],
  (typeof BADGE_PLACEMENTS_0_24)[number]
> = {
  subtitle: "topLeft",
  censored: "off",
  umr: "topRight",
  leak: "topRight",
  uncensored: "topRight",
  fullHd: "off",
  fourK: "bottomRight",
  eightK: "bottomRight",
};

/**
 * Badges are a list of rows now. 0.24 gave each badge a corner or off, and a switch took images from the badge folder;
 * until 0.23 a list said which badges to draw and one corner held them all.
 */
const convertPosterBadges = (document: Record<string, unknown>): boolean => {
  const download = record(document.download);
  const { tagBadgeTypes, tagBadgePosition, tagBadgeCorners, tagBadgeImageOverrides } = download;
  if ([tagBadgeTypes, tagBadgePosition, tagBadgeCorners, tagBadgeImageOverrides].every((value) => value === undefined))
    return false;
  const corners = record(tagBadgeCorners);
  const sharedCorner = option(tagBadgePosition, POSTER_BADGE_CORNERS, "topLeft");
  const placement = (type: (typeof POSTER_BADGE_TYPES_0_24)[number]) => {
    if (tagBadgeTypes === undefined && tagBadgePosition === undefined)
      return option(corners[type], BADGE_PLACEMENTS_0_24, DEFAULT_BADGE_PLACEMENTS_0_24[type]);
    const drawn = Array.isArray(tagBadgeTypes)
      ? tagBadgeTypes.includes(type)
      : DEFAULT_BADGE_PLACEMENTS_0_24[type] !== "off";
    return drawn ? sharedCorner : "off";
  };
  download.tagBadgeItems ??= POSTER_BADGE_TYPES_0_24.flatMap((condition) => {
    const corner = placement(condition);
    return corner === "off" ? [] : [{ condition, corner }];
  });
  if (tagBadgeImageOverrides === true) download.tagBadgeLook ??= "image";
  delete download.tagBadgeTypes;
  delete download.tagBadgePosition;
  delete download.tagBadgeCorners;
  delete download.tagBadgeImageOverrides;
  return true;
};

/** Until 0.24 a switch turned the proxy on and off apart from its type; the type "none" is that switch now. */
const mergeProxySwitch = (document: Record<string, unknown>): boolean => {
  const network = record(document.network);
  if (network.useProxy === undefined) return false;
  if (network.useProxy !== true) network.proxyType = "none";
  delete network.useProxy;
  return true;
};

/**
 * Settings that moved into libraries or into sections of their own. This is the only code that reads them: it rewrites
 * `raw` in place for the current schema and returns what libraries take over, which is empty when only a section
 * moved. The caller saves the configuration back once libraries hold it, so a file converts once; undefined means
 * nothing moved and nothing needs saving.
 * A configuration converts in one step whichever release wrote it. 1.0 removes this conversion and refuses
 * configurations older than the last 0.x release.
 */
export const convertLegacyConfiguration = (raw: unknown): LegacyConfigurationConversion | undefined => {
  const document = record(raw);
  const movedSection = [
    moveLlmSettings(document),
    moveActorAliases(document),
    convertPosterBadges(document),
    mergeProxySwitch(document),
  ].some(Boolean);
  const naming = readLibraryNaming(document);
  if (!isSingleDirectoryConfiguration(document)) return naming ? { naming } : movedSection ? {} : undefined;

  const paths = record(document.paths);
  const behavior = record(document.behavior);
  const templates = record(document.naming);
  const watch = record(document.watch);
  const mediaPath = text(paths.mediaPath, "");
  const hasMediaPath = Boolean(mediaPath) && path.isAbsolute(mediaPath);
  // A relative actor photo folder resolved against the media directory; without one it cannot be kept.
  const actorPhotoFolder = text(paths.actorPhotoFolder, "");
  if (actorPhotoFolder && !path.isAbsolute(actorPhotoFolder))
    paths.actorPhotoFolder = hasMediaPath ? path.resolve(mediaPath, actorPhotoFolder) : "";
  if (!hasMediaPath) return {};

  const metadataOnly = flag(behavior.metadataOnly, false);
  const move = flag(behavior.successFileMove, true);
  const outputFolder = text(paths.successOutputFolder, "JAV_output");
  return {
    library: {
      name: path.basename(mediaPath) || mediaPath,
      sourcePath: mediaPath,
      outputPath: metadataOnly
        ? text(paths.metadataPath, "")
        : move && outputFolder
          ? path.resolve(mediaPath, outputFolder)
          : "",
      folderTemplate: text(templates.folderTemplate, "{actor}/{number}"),
      fileTemplate: flag(behavior.successFileRename, true) ? text(templates.fileTemplate, "{number}") : "{filename}",
      placement: metadataOnly ? "metadataOnly" : move ? "move" : "inPlace",
      assetNaming: naming?.assetNaming ?? "fixed",
      nfoNaming: naming?.nfoNaming ?? "both",
      automation: flag(watch.enabled, false) ? "scrape" : "off",
      discovery: "events",
      cloudPath: "",
      directWrite: false,
      scanIntervalMinutes:
        typeof watch.intervalMinutes === "number" ? Math.min(1440, Math.max(1, Math.trunc(watch.intervalMinutes))) : 15,
    },
  };
};

/**
 * Drops the naming keys from a profile that is not active. Its libraries already took the active profile's naming, so
 * switching to it later must not copy its own over them. A 0.19 profile stays whole: it still describes a library,
 * which it becomes when it is next loaded as the active profile.
 */
export const removeLibraryNaming = (raw: unknown): boolean => {
  const document = record(raw);
  if (isSingleDirectoryConfiguration(document) || !readLibraryNaming(document)) return false;
  delete record(document.naming).assetNamingMode;
  delete record(document.download).nfoNaming;
  return true;
};
