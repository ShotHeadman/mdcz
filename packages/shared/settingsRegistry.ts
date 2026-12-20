import { NAME_MAPPING_FIELDS } from "./nameMappings";

export const SECTION_ORDER = [
  "scrape",
  "network",
  "translate",
  "llm",
  "naming",
  "download",
  "mediaServer",
  "automation",
  "system",
] as const;

export type FieldAnchor = (typeof SECTION_ORDER)[number];

export function isFieldAnchor(value: unknown): value is FieldAnchor {
  return (SECTION_ORDER as readonly unknown[]).includes(value);
}
export type FieldVisibility = "public" | "advanced" | "hidden";

export const AGGREGATION_PRIORITY_KEYS = [
  "aggregation.fieldPriorities.title",
  "aggregation.fieldPriorities.plot",
  "aggregation.fieldPriorities.actors",
  "aggregation.fieldPriorities.genres",
  "aggregation.fieldPriorities.thumb_url",
  "aggregation.fieldPriorities.poster_url",
  "aggregation.fieldPriorities.scene_images",
  "aggregation.fieldPriorities.studio",
  "aggregation.fieldPriorities.director",
  "aggregation.fieldPriorities.publisher",
  "aggregation.fieldPriorities.series",
  "aggregation.fieldPriorities.release_date",
  "aggregation.fieldPriorities.durationSeconds",
  "aggregation.fieldPriorities.rating",
  "aggregation.fieldPriorities.trailer_url",
] as const;

export type AggregationPriorityKey = (typeof AGGREGATION_PRIORITY_KEYS)[number];

const ADVANCED_FIELD_KEYS = new Set<string>([
  "scrape.javdbDelaySeconds",
  "scrape.restAfterCount",
  "scrape.restDuration",
  "naming.releaseRule",
  "naming.censoredStyle",
  "aggregation.maxParallelCrawlers",
  "aggregation.perCrawlerTimeoutMs",
  "aggregation.globalTimeoutMs",
  "aggregation.behavior.maxSceneImages",
  "aggregation.behavior.maxActors",
  "aggregation.behavior.maxGenres",
  ...AGGREGATION_PRIORITY_KEYS,
]);

interface RawFieldEntry {
  key: string;
  anchor: FieldAnchor;
  visibility?: FieldVisibility;
  /** A key, cookie, token or password: never kept in browser storage, and Brief takes it only as typed. */
  secret?: boolean;
}

const RAW_FIELD_REGISTRY = [
  { key: "paths.defaultScanExcludeDirs", anchor: "scrape" },
  { key: "paths.actorPhotoFolder", anchor: "mediaServer" },
  { key: "paths.sceneImagesFolder", anchor: "download" },
  { key: "scrape.sites", anchor: "scrape" },
  { key: "scrape.r18MetadataLanguage", anchor: "scrape", visibility: "hidden" },
  { key: "scrape.filenameIgnoreTokens", anchor: "scrape" },
  { key: "scrape.aiNumberFallback", anchor: "scrape" },
  { key: "scrape.filenameBlacklistTokens", anchor: "scrape" },
  { key: "scrape.filenameSubtitleTokens", anchor: "scrape" },
  { key: "scrape.filenameUmrTokens", anchor: "scrape" },
  { key: "scrape.filenameLeakTokens", anchor: "scrape" },
  { key: "scrape.filenameUncensoredTokens", anchor: "scrape" },
  { key: "scrape.minVideoSizeMb", anchor: "scrape" },
  { key: "scrape.threadNumber", anchor: "scrape" },
  { key: "scrape.javdbDelaySeconds", anchor: "scrape" },
  { key: "scrape.restAfterCount", anchor: "scrape" },
  { key: "scrape.restDuration", anchor: "scrape" },
  { key: "network.proxyType", anchor: "network" },
  { key: "network.proxy", anchor: "network" },
  { key: "network.directSites", anchor: "network", visibility: "hidden" },
  { key: "network.timeout", anchor: "network" },
  { key: "network.retryCount", anchor: "network" },
  { key: "network.javdbUrl", anchor: "network" },
  { key: "network.javdbCookie", anchor: "network", secret: true },
  { key: "network.javbusUrl", anchor: "network" },
  { key: "network.javbusCookie", anchor: "network", secret: true },
  { key: "network.fantiaCookie", anchor: "network", secret: true },
  ...AGGREGATION_PRIORITY_KEYS.map((key) => ({ key, anchor: "scrape" as const })),
  { key: "aggregation.maxParallelCrawlers", anchor: "scrape" },
  { key: "aggregation.perCrawlerTimeoutMs", anchor: "scrape" },
  { key: "aggregation.globalTimeoutMs", anchor: "scrape" },
  { key: "download.downloadThumb", anchor: "download" },
  { key: "download.downloadPoster", anchor: "download" },
  { key: "download.tagBadges", anchor: "download" },
  { key: "download.tagBadgeLook", anchor: "download" },
  { key: "download.tagBadgeItems", anchor: "download" },
  { key: "download.tagBadgeSizePercent", anchor: "download" },
  { key: "download.tagBadgeOpacity", anchor: "download" },
  { key: "download.tagBadgeInsetPercent", anchor: "download" },
  { key: "download.downloadFanart", anchor: "download" },
  { key: "download.downloadSceneImages", anchor: "download" },
  { key: "download.downloadTrailer", anchor: "download" },
  { key: "download.generateNfo", anchor: "download" },
  { key: "download.nfoIgnoreFields", anchor: "download" },
  { key: "download.keepThumb", anchor: "download" },
  { key: "download.keepPoster", anchor: "download" },
  { key: "download.keepFanart", anchor: "download" },
  { key: "download.keepSceneImages", anchor: "download" },
  { key: "download.keepTrailer", anchor: "download" },
  { key: "titleRepair.enabled", anchor: "naming" },
  { key: "titleRepair.stripTrailingActors", anchor: "naming" },
  { key: "naming.nfoTitleTemplate", anchor: "naming" },
  { key: "naming.actorNameMax", anchor: "naming" },
  { key: "naming.actorNameMore", anchor: "naming" },
  { key: "naming.actorFallbackToStudio", anchor: "naming" },
  { key: "naming.releaseRule", anchor: "naming" },
  { key: "naming.folderNameMax", anchor: "naming" },
  { key: "naming.fileNameMax", anchor: "naming" },
  { key: "naming.cnwordStyle", anchor: "naming" },
  { key: "naming.umrStyle", anchor: "naming" },
  { key: "naming.leakStyle", anchor: "naming" },
  { key: "naming.uncensoredStyle", anchor: "naming" },
  { key: "naming.censoredStyle", anchor: "naming" },
  { key: "naming.partStyle", anchor: "naming" },
  { key: "aggregation.behavior.maxSceneImages", anchor: "scrape" },
  { key: "aggregation.behavior.maxActors", anchor: "scrape" },
  { key: "aggregation.behavior.maxGenres", anchor: "scrape" },
  { key: "translate.enableTranslation", anchor: "translate" },
  { key: "translate.fields", anchor: "translate" },
  { key: "translate.engine", anchor: "translate" },
  { key: "translate.deeplApiKey", anchor: "translate", secret: true },
  { key: "translate.baiduService", anchor: "translate" },
  { key: "translate.baiduAppId", anchor: "translate" },
  { key: "translate.baiduSecretKey", anchor: "translate", secret: true },
  { key: "translate.baiduApiKey", anchor: "translate", secret: true },
  { key: "translate.llmPrompt", anchor: "translate" },
  { key: "translate.targetLanguage", anchor: "translate" },
  { key: "llm.brief", anchor: "llm" },
  { key: "llm.briefModel", anchor: "llm", secret: true },
  { key: "llm.briefSendKey", anchor: "llm" },
  { key: "llm.modelName", anchor: "llm" },
  { key: "llm.apiKey", anchor: "llm", secret: true },
  { key: "llm.baseUrl", anchor: "llm" },
  { key: "llm.apiFormat", anchor: "llm" },
  { key: "llm.serviceType", anchor: "llm" },
  { key: "llm.temperature", anchor: "llm" },
  { key: "llm.reasoning", anchor: "llm" },
  { key: "llm.outputFormat", anchor: "llm" },
  { key: "llm.timeout", anchor: "llm" },
  { key: "llm.maxRetries", anchor: "llm" },
  { key: "llm.maxRequestsPerSecond", anchor: "llm" },
  { key: "personSync.personOverviewSources", anchor: "mediaServer" },
  { key: "personSync.personImageSources", anchor: "mediaServer" },
  { key: "personSync.downloadActorPhotos", anchor: "mediaServer" },
  { key: "personSync.syncAfterPublish", anchor: "mediaServer" },
  { key: "personSync.bioLabelLanguage", anchor: "mediaServer" },
  { key: "jellyfin.url", anchor: "mediaServer" },
  { key: "jellyfin.apiKey", anchor: "mediaServer", secret: true },
  { key: "jellyfin.userId", anchor: "mediaServer" },
  { key: "jellyfin.useProxy", anchor: "mediaServer" },
  { key: "jellyfin.lockOverviewAfterSync", anchor: "mediaServer" },
  { key: "jellyfin.notifyAfterPublish", anchor: "mediaServer" },
  { key: "emby.url", anchor: "mediaServer" },
  { key: "emby.apiKey", anchor: "mediaServer", secret: true },
  { key: "emby.userId", anchor: "mediaServer" },
  { key: "emby.useProxy", anchor: "mediaServer" },
  { key: "emby.notifyAfterPublish", anchor: "mediaServer" },
  { key: "automation.pathMappings", anchor: "automation" },
  { key: "automation.qbittorrent.url", anchor: "automation" },
  { key: "automation.qbittorrent.apiKey", anchor: "automation", secret: true },
  { key: "automation.qbittorrent.username", anchor: "automation" },
  { key: "automation.qbittorrent.password", anchor: "automation", secret: true },
  { key: "automation.qbittorrent.category", anchor: "automation" },
  { key: "notifications.webhookUrl", anchor: "automation" },
  { key: "notifications.webhookSecret", anchor: "automation", secret: true },
  { key: "notifications.channels", anchor: "automation" },
  { key: "notifications.telegramBotToken", anchor: "automation", secret: true },
  { key: "notifications.telegramChatId", anchor: "automation" },
  { key: "notifications.barkUrl", anchor: "automation" },
  { key: "notifications.ntfyUrl", anchor: "automation" },
  { key: "notifications.ntfyToken", anchor: "automation", secret: true },
  { key: "notifications.dailyDigest", anchor: "automation" },
  { key: "notifications.digestHour", anchor: "automation" },
  { key: "shortcuts.startOrStopScrape", anchor: "system" },
  { key: "shortcuts.retryScrape", anchor: "system" },
  { key: "shortcuts.openFolder", anchor: "system" },
  { key: "shortcuts.editNfo", anchor: "system" },
  { key: "shortcuts.playVideo", anchor: "system" },
  { key: "ui.useCustomTitleBar", anchor: "system" },
  { key: "ui.closeToTray", anchor: "system" },
  { key: "ui.startMinimizedToTray", anchor: "system" },
] as const satisfies readonly RawFieldEntry[];

/** Display text (labels, descriptions, search aliases) lives in the UI locale dictionaries, keyed by FieldKey. */
export type FieldKey = (typeof RAW_FIELD_REGISTRY)[number]["key"];

export interface FieldEntry {
  key: FieldKey;
  anchor: FieldAnchor;
  visibility: FieldVisibility;
  secret: boolean;
}

export const FIELD_REGISTRY: FieldEntry[] = RAW_FIELD_REGISTRY.map((entry: RawFieldEntry & { key: FieldKey }) => ({
  key: entry.key,
  anchor: entry.anchor,
  visibility: entry.visibility ?? (ADVANCED_FIELD_KEYS.has(entry.key) ? "advanced" : "public"),
  secret: entry.secret === true,
}));

export const FIELD_KEYS = FIELD_REGISTRY.map((entry) => entry.key);

export interface SettingsSchemaExemption {
  path: string;
  kind: "internal" | "dynamic-record";
  reason: string;
}

export const SETTINGS_SCHEMA_EXEMPTIONS: SettingsSchemaExemption[] = [
  {
    path: "scrape.numberMappings",
    kind: "dynamic-record",
    reason: "Number mappings are user-defined file name keywords, saved from pending-list repairs.",
  },
  ...NAME_MAPPING_FIELDS.map((field) => ({
    path: `nameMappings.${field}`,
    kind: "internal" as const,
    reason: "Name mappings are edited in the name mapping tool, next to the library names they merge.",
  })),
  { path: "ui.theme", kind: "internal", reason: "Theme is controlled by the application shell." },
  {
    path: "behavior.updateCheck",
    kind: "internal",
    reason: "Update checks are controlled by the Desktop lifecycle rather than the settings editor.",
  },
];

export interface SettingsSchemaDiff {
  registryOnly: string[];
  schemaOnly: string[];
  staleExemptions: string[];
}

export function diffSettingsRegistrySchemaPaths(
  schemaPaths: readonly string[],
  registryPaths: readonly string[],
  exemptions: readonly SettingsSchemaExemption[] = SETTINGS_SCHEMA_EXEMPTIONS,
): SettingsSchemaDiff {
  const schema = new Set(schemaPaths);
  const registry = new Set(registryPaths);
  const exemptionPaths = new Set(exemptions.map((entry) => entry.path));

  return {
    registryOnly: registryPaths.filter((path) => !schema.has(path)),
    schemaOnly: schemaPaths.filter((path) => !registry.has(path) && !exemptionPaths.has(path)),
    staleExemptions: exemptions.map((entry) => entry.path).filter((path) => !schema.has(path) || registry.has(path)),
  };
}

export const FIELD_REGISTRY_BY_KEY = Object.fromEntries(FIELD_REGISTRY.map((entry) => [entry.key, entry])) as Record<
  FieldKey,
  FieldEntry
>;

export function getNestedValue(obj: Record<string, unknown>, path: string): unknown {
  const parts = path.split(".");
  let cursor: unknown = obj;
  for (const part of parts) {
    if (cursor == null || typeof cursor !== "object") return undefined;
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return cursor;
}

export function setNestedValue(obj: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split(".");
  let cursor: Record<string, unknown> = obj;
  for (const part of parts.slice(0, -1)) {
    if (!cursor[part] || typeof cursor[part] !== "object") cursor[part] = {};
    cursor = cursor[part] as Record<string, unknown>;
  }
  const tail = parts.at(-1);
  if (tail) cursor[tail] = value;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function flattenConfig(data: Record<string, unknown>): Record<string, unknown> {
  const flat: Record<string, unknown> = {};
  for (const entry of FIELD_REGISTRY) {
    flat[entry.key] = getNestedValue(data, entry.key);
  }

  return flat;
}

export function unflattenConfig(flat: Record<string, unknown>): Record<string, unknown> {
  const nested: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(flat)) {
    if (value !== undefined) setNestedValue(nested, key, value);
  }
  return nested;
}

/** Returns a deep copy with all secret fields (API keys, cookies, tokens, passwords, Bark URL) cleared for sharing. */
export function redactConfigurationSecrets<T extends Record<string, unknown>>(config: T): T {
  const cloned = structuredClone(config);
  for (const entry of FIELD_REGISTRY) {
    if (!entry.secret) continue;
    if (entry.key === "llm.briefModel") {
      const briefModel = getNestedValue(cloned, entry.key);
      if (isRecord(briefModel)) briefModel.apiKey = "";
      continue;
    }
    if (getNestedValue(cloned, entry.key) !== undefined) {
      setNestedValue(cloned, entry.key, "");
    }
  }
  if (getNestedValue(cloned, "notifications.barkUrl") !== undefined) {
    setNestedValue(cloned, "notifications.barkUrl", "");
  }
  return cloned;
}
