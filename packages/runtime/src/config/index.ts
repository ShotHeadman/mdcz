import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  type Configuration,
  configurationSchema,
  type DeepPartial,
  defaultConfiguration,
  getConfigurationPathDefault,
} from "@mdcz/shared/config";
import {
  CONFIGURATION_FILE_EXTENSIONS,
  type ConfigurationFileFormat,
  inferConfigurationFileFormat,
  parseConfigurationContent,
  parseConfigurationDocument,
  serializeConfiguration,
  serializeConfigurationDocument,
} from "@mdcz/shared/configCodec";
import { NotFoundError } from "@mdcz/shared/error";
import { redactConfigurationSecrets } from "@mdcz/shared/settingsRegistry";
import { convertLegacyConfiguration, type LegacyConfigurationConversion, removeLibraryNaming } from "./legacyLibrary";

export {
  buildComputedConfiguration,
  type ComputedConfiguration,
  resolveSiteProxyUrl,
  siteNetworkKey,
} from "./computed";
export type { LegacyConfigurationConversion } from "./legacyLibrary";

export const RUNTIME_ACTIVE_PROFILE_META_FILE = ".active-profile.json";
/** The server keeps its administrator credential beside the profiles, so it must never be taken for one. */
const AUTH_STATE_NAME = "auth-state";
export const RUNTIME_AUTH_STATE_FILE = `${AUTH_STATE_NAME}.json`;
export const RUNTIME_DEFAULT_PROFILE_NAME = "default";
export const RUNTIME_PROFILE_NAME_PATTERN = /^[\p{L}\p{N}_-]+$/u;

export class RuntimeConfigValidationError extends Error {
  constructor(
    message: string,
    readonly fields: string[],
    readonly fieldErrors?: Record<string, string>,
  ) {
    super(message);
  }
}

export const formatRuntimeConfigValidationError = (fieldErrors: Record<string, string>): string => {
  const details = Object.entries(fieldErrors)
    .map(([field, message]) => `${field}: ${message}`)
    .join("; ");

  return details ? `Configuration validation failed: ${details}` : "Configuration validation failed";
};

export const normalizeRuntimeProfileName = (name: string): string => {
  const normalized = name.trim();
  if (!normalized) {
    throw new Error("Profile name is required");
  }
  if (!RUNTIME_PROFILE_NAME_PATTERN.test(normalized)) {
    throw new Error('Profile name can only contain letters, numbers, "_" and "-"');
  }
  if (normalized === AUTH_STATE_NAME) {
    throw new Error(`Profile name "${normalized}" is reserved`);
  }
  return normalized;
};

export const getRuntimeConfigProperty = (obj: Record<string, unknown>, propertyPath: string): unknown => {
  const parts = propertyPath.split(".");
  let cursor: unknown = obj;
  for (const part of parts) {
    if (cursor == null || typeof cursor !== "object") {
      return undefined;
    }
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return cursor;
};

export const setRuntimeConfigProperty = (obj: Record<string, unknown>, propertyPath: string, value: unknown): void => {
  const parts = propertyPath.split(".");
  let cursor = obj;
  for (const part of parts.slice(0, -1)) {
    if (!cursor[part] || typeof cursor[part] !== "object") {
      cursor[part] = {};
    }
    cursor = cursor[part] as Record<string, unknown>;
  }
  const tail = parts.at(-1);
  if (tail) {
    cursor[tail] = value;
  }
};

export const parseRuntimeConfiguration = (value: unknown): Configuration => {
  const parsed = configurationSchema.safeParse(value);
  if (parsed.success) {
    return parsed.data;
  }

  const fieldErrors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const issuePath = issue.path.join(".");
    if (issuePath && !(issuePath in fieldErrors)) {
      fieldErrors[issuePath] = issue.message;
    }
  }
  throw new RuntimeConfigValidationError(
    formatRuntimeConfigValidationError(fieldErrors),
    Object.keys(fieldErrors),
    fieldErrors,
  );
};

export const parseRuntimeConfigurationContent = (content: string, format: ConfigurationFileFormat): Configuration => {
  try {
    return parseConfigurationContent(content, format);
  } catch (error) {
    const issues = Array.isArray((error as { issues?: unknown }).issues)
      ? (error as { issues: Array<{ path?: unknown[]; message?: unknown }> }).issues
      : null;
    if (!issues) {
      throw error;
    }

    const fieldErrors: Record<string, string> = {};
    for (const issue of issues) {
      const issuePath = Array.isArray(issue.path) ? issue.path.join(".") : "";
      if (issuePath && !(issuePath in fieldErrors)) {
        fieldErrors[issuePath] = typeof issue.message === "string" ? issue.message : "Invalid value";
      }
    }
    throw new RuntimeConfigValidationError(
      formatRuntimeConfigValidationError(fieldErrors),
      Object.keys(fieldErrors),
      fieldErrors,
    );
  }
};

export const mergeRuntimeConfig = <T>(base: T, patch: DeepPartial<T>): T => {
  if (
    Array.isArray(base) ||
    Array.isArray(patch) ||
    typeof base !== "object" ||
    base === null ||
    typeof patch !== "object" ||
    patch === null
  ) {
    return patch as T;
  }

  const merged: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (value === undefined) {
      continue;
    }
    merged[key] = key in merged ? mergeRuntimeConfig(merged[key], value) : value;
  }
  return merged as T;
};

export interface RuntimeConfigProfileStoreOptions {
  configDir: string;
  dataDir?: string;
  activeProfileName?: string;
}

export interface RuntimeProfileListOutput {
  profiles: string[];
  active: string;
}

export interface RuntimeProfileImportOutput {
  profileName: string;
  overwritten: boolean;
  active: boolean;
}

export interface RuntimeProfileExportOutput {
  profileName: string;
  fileName: string;
  content: string;
}

export interface RuntimeCleanupLogger {
  info(message: string): void;
  warn(message: string): void;
}

export interface RuntimeConfigServiceOptions {
  store: RuntimeConfigProfileStore;
  onBeforeLoad?: () => Promise<void> | void;
  onAfterLoad?: (configuration: Configuration) => Promise<Configuration | undefined> | Configuration | undefined;
  onBeforeSave?: (configuration: Configuration) => Promise<void> | void;
  onSaveError?: (error: unknown) => Promise<void> | void;
  onAfterSave?: (configuration: Configuration) => Promise<Configuration | undefined> | Configuration | undefined;
  onBeforeCommit?: (
    configuration: Configuration,
    context: { source: RuntimeConfigChangeSource; previous: Configuration | null },
  ) => Promise<void> | void;
  onAfterCommit?: (
    configuration: Configuration,
    context: { source: RuntimeConfigChangeSource; previous: Configuration | null },
  ) => Promise<void> | void;
  mapValidationError?: (error: RuntimeConfigValidationError) => Error;
}

export type RuntimeConfigChangeSource = "load" | "save" | "switch";

export interface RuntimeConfigChangeEvent {
  profileName: string;
  configPath: string;
  configuration: Configuration;
  source: RuntimeConfigChangeSource;
}

export interface RuntimeConfigDiagnosticEvent {
  profileName: string;
  configPath: string;
  kind: "read-error";
  message: string;
}

export class RuntimeConfigService {
  private configuration: Configuration | null = null;
  private legacyConversion?: LegacyConfigurationConversion;
  private store: RuntimeConfigProfileStore;
  private readonly changeListeners = new Set<(event: RuntimeConfigChangeEvent) => void>();
  private readonly diagnosticListeners = new Set<(event: RuntimeConfigDiagnosticEvent) => void>();

  constructor(private readonly options: RuntimeConfigServiceOptions) {
    this.store = options.store;
  }

  get activeProfile(): string {
    return this.store.activeProfile;
  }

  get configPath(): string {
    return this.store.configPath;
  }

  get configDirectory(): string {
    return this.store.configDirectory;
  }

  current(): Configuration {
    return this.configuration ?? defaultConfiguration;
  }

  replaceStore(store: RuntimeConfigProfileStore): void {
    this.store = store;
  }

  /** Settings that moved into libraries, read from the active profile; returned once. */
  takeLegacyConversion(): LegacyConfigurationConversion | undefined {
    const conversion = this.legacyConversion;
    this.legacyConversion = undefined;
    return conversion;
  }

  /** True while the active profile still holds settings that moved into libraries. */
  get hasLegacyConversion(): boolean {
    return this.legacyConversion !== undefined;
  }

  onChange(listener: (event: RuntimeConfigChangeEvent) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  onDiagnostic(listener: (event: RuntimeConfigDiagnosticEvent) => void): () => void {
    this.diagnosticListeners.add(listener);
    return () => this.diagnosticListeners.delete(listener);
  }

  reportDiagnostic(kind: RuntimeConfigDiagnosticEvent["kind"], error: unknown): void {
    this.emitDiagnostic(kind, error);
  }

  async load(): Promise<Configuration> {
    this.configuration = await this.runWithValidation(async () => {
      await this.options.onBeforeLoad?.();
      const loaded = await this.store.load();
      this.legacyConversion = this.store.takeLegacyConversion() ?? this.legacyConversion;
      await this.options.onBeforeCommit?.(loaded, { source: "load", previous: this.configuration });
      const next = await this.applyAfterLoad(loaded);
      await this.options.onAfterCommit?.(next, { source: "load", previous: this.configuration });
      return next;
    });
    this.emitChange("load");
    return this.configuration;
  }

  async get(): Promise<Configuration>;
  async get(propertyPath: string): Promise<unknown>;
  async get(propertyPath?: string): Promise<Configuration | unknown> {
    if (!this.configuration) {
      await this.load();
    }

    const configuration = this.configuration ?? defaultConfiguration;
    if (!propertyPath) {
      return configuration;
    }

    return getRuntimeConfigProperty(configuration as unknown as Record<string, unknown>, propertyPath);
  }

  async saveFull(configuration: Configuration): Promise<Configuration> {
    this.configuration = await this.runWithValidation(async () => {
      const parsed = parseRuntimeConfiguration(configuration);
      let beforeSaveCompleted = false;
      try {
        await this.options.onBeforeCommit?.(parsed, { source: "save", previous: this.configuration });
        await this.options.onBeforeSave?.(parsed);
        beforeSaveCompleted = true;
        const saved = await this.store.save(parsed);
        const applied = await this.applyAfterSave(saved);
        await this.options.onAfterCommit?.(applied, { source: "save", previous: this.configuration });
        return applied;
      } catch (error) {
        if (beforeSaveCompleted) {
          await this.options.onSaveError?.(error);
        }
        throw error;
      }
    });
    this.emitChange("save");
    return this.configuration;
  }

  defaults(): Configuration {
    return defaultConfiguration;
  }

  async update(patch: DeepPartial<Configuration>): Promise<Configuration> {
    return await this.runWithValidation(async () => {
      const current = await this.get();
      return await this.saveFull(parseRuntimeConfiguration(mergeRuntimeConfig(current, patch)));
    });
  }

  async reset(propertyPath?: string): Promise<Configuration> {
    if (!propertyPath) {
      return await this.saveFull(defaultConfiguration);
    }

    const resetDefault = getConfigurationPathDefault(propertyPath);
    if (!resetDefault.found) {
      throw new NotFoundError(`Configuration path not found: ${propertyPath}`);
    }

    return await this.runWithValidation(async () => {
      const current = JSON.parse(JSON.stringify(await this.get())) as Record<string, unknown>;
      setRuntimeConfigProperty(current, propertyPath, resetDefault.value);
      return await this.saveFull(parseRuntimeConfiguration(current));
    });
  }

  async import(content: string, format: ConfigurationFileFormat = "toml"): Promise<Configuration> {
    return await this.runWithValidation(
      async () => await this.saveFull(parseRuntimeConfigurationContent(content, format)),
    );
  }

  async export(): Promise<string> {
    return (await this.store.exportProfile(this.store.activeProfile, await this.get())).content;
  }

  async listProfiles(): Promise<RuntimeProfileListOutput> {
    return await this.store.listProfiles();
  }

  async createProfile(name: string, options?: { copyFromActive?: boolean }): Promise<{ profileName: string }> {
    const initialConfiguration = options?.copyFromActive ? await this.get() : undefined;
    return await this.store.createProfile(name, initialConfiguration);
  }

  async switchProfile(name: string): Promise<Configuration> {
    const previousProfile = this.store.activeProfile;
    const previousConfiguration = this.configuration;
    this.configuration = await this.runWithValidation(async () => {
      const switched = await this.store.switchProfile(name);
      this.legacyConversion = this.store.takeLegacyConversion() ?? this.legacyConversion;
      try {
        await this.options.onBeforeCommit?.(switched, { source: "switch", previous: previousConfiguration });
        const next = await this.applyAfterLoad(switched);
        await this.options.onAfterCommit?.(next, { source: "switch", previous: previousConfiguration });
        return next;
      } catch (error) {
        if (this.store.activeProfile !== previousProfile) {
          await this.store.switchProfile(previousProfile).catch(() => undefined);
        }
        throw error;
      }
    });
    this.emitChange("switch");
    return this.configuration;
  }

  async deleteProfile(name: string): Promise<{ profileName: string }> {
    return await this.store.deleteProfile(name);
  }

  async exportProfile(name: string, options?: { redactSecrets?: boolean }): Promise<RuntimeProfileExportOutput> {
    const configuration = name === this.store.activeProfile ? await this.get() : undefined;
    return await this.store.exportProfile(name, configuration, options);
  }

  async importProfile(input: {
    name: string;
    content: string;
    fileName?: string;
    overwrite?: boolean;
  }): Promise<RuntimeProfileImportOutput> {
    const previousConfiguration = this.configuration;
    let importedConfiguration: Configuration | undefined;
    const result = await this.runWithValidation(async () => {
      const format = input.fileName ? inferConfigurationFileFormat(input.fileName) : "toml";
      importedConfiguration = parseRuntimeConfigurationContent(input.content, format);
      if (input.name === this.store.activeProfile) {
        await this.options.onBeforeCommit?.(importedConfiguration, { source: "save", previous: previousConfiguration });
      }
      return await this.store.importProfile(input);
    });
    if (result.active && importedConfiguration) {
      this.configuration = await this.applyAfterLoad(importedConfiguration);
      await this.options.onAfterCommit?.(importedConfiguration, { source: "save", previous: previousConfiguration });
      this.emitChange("save");
    }
    return result;
  }

  async importProfileFromFile(input: {
    sourcePath: string;
    name: string;
    overwrite?: boolean;
  }): Promise<RuntimeProfileImportOutput> {
    const content = await readFile(input.sourcePath, "utf8");
    return await this.importProfile({
      name: input.name,
      content,
      fileName: input.sourcePath,
      overwrite: input.overwrite,
    });
  }

  async cleanupInvalidNonActiveProfiles(logger?: RuntimeCleanupLogger): Promise<void> {
    await this.store.cleanupInvalidNonActiveProfiles(logger);
  }

  async removeLibraryNamingFromInactiveProfiles(): Promise<void> {
    await this.store.removeLibraryNamingFromInactiveProfiles();
  }

  private async applyAfterLoad(configuration: Configuration): Promise<Configuration> {
    const next = await this.options.onAfterLoad?.(configuration);
    return next ?? configuration;
  }

  private async applyAfterSave(configuration: Configuration): Promise<Configuration> {
    const next = await this.options.onAfterSave?.(configuration);
    return next ?? configuration;
  }

  private async runWithValidation<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof RuntimeConfigValidationError && this.options.mapValidationError) {
        throw this.options.mapValidationError(error);
      }
      throw error;
    }
  }

  private emitChange(source: RuntimeConfigChangeSource): void {
    if (!this.configuration) return;
    const event: RuntimeConfigChangeEvent = {
      profileName: this.store.activeProfile,
      configPath: this.store.configPath,
      configuration: this.configuration,
      source,
    };
    for (const listener of this.changeListeners) listener(event);
  }

  private emitDiagnostic(kind: RuntimeConfigDiagnosticEvent["kind"], error: unknown): void {
    const rawMessage =
      error instanceof RuntimeConfigValidationError
        ? error.message
        : error instanceof Error
          ? error.message
          : String(error);
    const message = rawMessage.replaceAll(this.store.configDirectory, "<config-dir>");
    const event: RuntimeConfigDiagnosticEvent = {
      profileName: this.store.activeProfile,
      configPath: path.basename(this.store.configPath),
      kind,
      message,
    };
    for (const listener of this.diagnosticListeners) listener(event);
  }
}

export class RuntimeConfigProfileStore {
  private activeProfileName: string;
  private activeProfileLoaded = false;
  private legacyConversion?: LegacyConfigurationConversion;

  constructor(private readonly options: RuntimeConfigProfileStoreOptions) {
    this.activeProfileName = options.activeProfileName
      ? normalizeRuntimeProfileName(options.activeProfileName)
      : RUNTIME_DEFAULT_PROFILE_NAME;
    this.activeProfileLoaded = Boolean(options.activeProfileName);
  }

  get activeProfile(): string {
    return this.activeProfileName;
  }

  get configPath(): string {
    return this.getProfilePath(this.activeProfileName);
  }

  get configDirectory(): string {
    return this.options.configDir;
  }

  async reloadActiveProfile(): Promise<Configuration> {
    return await this.readConfigurationFile(this.getExistingProfilePath(this.activeProfileName), true);
  }

  takeLegacyConversion(): LegacyConfigurationConversion | undefined {
    const conversion = this.legacyConversion;
    this.legacyConversion = undefined;
    return conversion;
  }

  async reloadActiveProfileName(): Promise<string> {
    await this.loadActiveProfileName();
    return this.activeProfileName;
  }

  async load(): Promise<Configuration> {
    await mkdir(this.options.configDir, { recursive: true });
    if (this.options.dataDir) {
      await mkdir(this.options.dataDir, { recursive: true });
    }
    await this.loadActiveProfileName();
    const profilePath = this.getActiveProfilePath();

    if (!existsSync(profilePath)) {
      await this.save(defaultConfiguration);
      return defaultConfiguration;
    }

    return await this.readConfigurationFile(profilePath, true);
  }

  async save(configuration: Configuration): Promise<Configuration> {
    const parsed = parseRuntimeConfiguration(configuration);
    await mkdir(this.options.configDir, { recursive: true });
    if (this.options.dataDir) {
      await mkdir(this.options.dataDir, { recursive: true });
    }
    await writeFile(this.getProfilePath(this.activeProfileName), serializeConfiguration(parsed), "utf8");
    await this.persistActiveProfileName();
    return parsed;
  }

  async listProfiles(): Promise<RuntimeProfileListOutput> {
    await mkdir(this.options.configDir, { recursive: true });
    if (!this.activeProfileLoaded) {
      await this.loadActiveProfileName();
    }
    const entries = await readdir(this.options.configDir);
    const profiles = entries
      .filter((entry) => this.isProfileConfigFile(entry))
      .map((entry) => entry.replace(/\.(json|toml)$/u, ""))
      .filter((name) => RUNTIME_PROFILE_NAME_PATTERN.test(name) && name !== AUTH_STATE_NAME);
    if (!profiles.includes(RUNTIME_DEFAULT_PROFILE_NAME)) {
      profiles.unshift(RUNTIME_DEFAULT_PROFILE_NAME);
    }
    return { profiles, active: this.activeProfileName };
  }

  async createProfile(
    name: string,
    initialConfiguration: Configuration = defaultConfiguration,
  ): Promise<{ profileName: string }> {
    const profileName = normalizeRuntimeProfileName(name);
    const filePath = this.getProfilePath(profileName);
    if (existsSync(filePath) || existsSync(this.getLegacyProfilePath(profileName))) {
      throw new Error(`Profile "${profileName}" already exists`);
    }
    await mkdir(this.options.configDir, { recursive: true });
    await writeFile(filePath, serializeConfiguration(initialConfiguration), "utf8");
    return { profileName };
  }

  async switchProfile(name: string): Promise<Configuration> {
    const profileName = normalizeRuntimeProfileName(name);
    const filePath = this.getExistingProfilePath(profileName);
    if (!existsSync(filePath)) {
      throw new NotFoundError(`Profile "${profileName}" not found`);
    }
    this.activeProfileName = profileName;
    this.activeProfileLoaded = true;
    await this.persistActiveProfileName();
    return await this.readConfigurationFile(filePath, true);
  }

  async deleteProfile(name: string): Promise<{ profileName: string }> {
    const profileName = normalizeRuntimeProfileName(name);
    if (!this.activeProfileLoaded) {
      await this.loadActiveProfileName();
    }
    if (profileName === this.activeProfileName) {
      throw new Error("Cannot delete the active profile");
    }
    const filePath = this.getExistingProfilePath(profileName);
    if (!existsSync(filePath)) {
      throw new NotFoundError(`Profile "${profileName}" not found`);
    }
    await unlink(filePath);
    return { profileName };
  }

  async exportProfile(
    name: string,
    configuration?: Configuration,
    options?: { redactSecrets?: boolean },
  ): Promise<RuntimeProfileExportOutput> {
    const profileName = normalizeRuntimeProfileName(name);
    const loaded =
      profileName === this.activeProfileName && configuration
        ? configuration
        : await this.readProfileConfiguration(this.getExistingProfilePath(profileName), profileName);
    const exportedConfiguration = options?.redactSecrets ? redactConfigurationSecrets(loaded) : loaded;

    return {
      profileName,
      fileName: `${profileName}${options?.redactSecrets ? "-shared" : ""}${CONFIGURATION_FILE_EXTENSIONS.toml}`,
      content: serializeConfiguration(exportedConfiguration, "toml"),
    };
  }

  async exportProfileToFile(name: string, destinationPath: string, configuration?: Configuration): Promise<void> {
    const exported = await this.exportProfile(name, configuration);
    await writeFile(
      destinationPath,
      serializeConfiguration(
        parseRuntimeConfigurationContent(exported.content, "toml"),
        inferConfigurationFileFormat(destinationPath),
      ),
      "utf8",
    );
  }

  async importProfile(input: {
    name: string;
    content: string;
    fileName?: string;
    overwrite?: boolean;
  }): Promise<RuntimeProfileImportOutput> {
    const profileName = normalizeRuntimeProfileName(input.name);
    const targetPath = this.getProfilePath(profileName);
    const overwritten = existsSync(targetPath) || existsSync(this.getLegacyProfilePath(profileName));

    if (overwritten && !input.overwrite) {
      throw new Error(`Profile "${profileName}" already exists`);
    }

    const configuration = parseRuntimeConfigurationContent(
      input.content,
      input.fileName ? inferConfigurationFileFormat(input.fileName) : "toml",
    );
    await mkdir(this.options.configDir, { recursive: true });
    await writeFile(targetPath, serializeConfiguration(configuration), "utf8");

    return { profileName, overwritten, active: profileName === this.activeProfileName };
  }

  async importProfileFromFile(input: {
    sourcePath: string;
    name: string;
    overwrite?: boolean;
  }): Promise<RuntimeProfileImportOutput> {
    const content = await readFile(input.sourcePath, "utf8");
    return await this.importProfile({
      name: input.name,
      content,
      fileName: input.sourcePath,
      overwrite: input.overwrite,
    });
  }

  async cleanupInvalidNonActiveProfiles(logger?: RuntimeCleanupLogger): Promise<void> {
    await mkdir(this.options.configDir, { recursive: true });
    for (const filePath of await this.inactiveProfilePaths()) {
      const entry = path.basename(filePath);
      try {
        await this.readConfigurationFile(filePath);
      } catch {
        logger?.info(`Removing legacy config file: ${entry}`);
        try {
          await unlink(filePath);
        } catch (error) {
          logger?.warn(
            `Failed to remove legacy file ${entry}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }
  }

  /** Removes library naming from every profile but the active one, which the caller saves itself. */
  async removeLibraryNamingFromInactiveProfiles(): Promise<void> {
    for (const filePath of await this.inactiveProfilePaths()) {
      const format = inferConfigurationFileFormat(filePath);
      const content = await readFile(filePath, "utf8");
      let raw: unknown;
      try {
        raw = parseConfigurationDocument(content, format);
      } catch {
        // A profile that cannot be parsed holds nothing to remove; switching to it reports the error.
        continue;
      }
      if (removeLibraryNaming(raw))
        await writeFile(filePath, serializeConfigurationDocument(raw as Record<string, unknown>, format), "utf8");
    }
  }

  private async inactiveProfilePaths(): Promise<string[]> {
    if (!this.activeProfileLoaded) await this.loadActiveProfileName();
    const active = [`${this.activeProfileName}.json`, `${this.activeProfileName}.toml`];
    return (await readdir(this.options.configDir))
      .filter((entry) => this.isProfileConfigFile(entry) && !active.includes(entry))
      .map((entry) => path.join(this.options.configDir, entry));
  }

  getProfilePath(profileName: string): string {
    return path.join(this.options.configDir, `${profileName}${CONFIGURATION_FILE_EXTENSIONS.toml}`);
  }

  getLegacyProfilePath(profileName: string): string {
    return path.join(this.options.configDir, `${profileName}${CONFIGURATION_FILE_EXTENSIONS.json}`);
  }

  getExistingProfilePath(profileName: string): string {
    const tomlPath = this.getProfilePath(profileName);
    if (existsSync(tomlPath)) {
      return tomlPath;
    }
    return this.getLegacyProfilePath(profileName);
  }

  private getActiveProfilePath(): string {
    return this.getExistingProfilePath(this.activeProfileName);
  }

  private isProfileConfigFile(entry: string): boolean {
    if (entry === RUNTIME_ACTIVE_PROFILE_META_FILE || entry === RUNTIME_AUTH_STATE_FILE) return false;
    return entry.endsWith(CONFIGURATION_FILE_EXTENSIONS.toml) || entry.endsWith(CONFIGURATION_FILE_EXTENSIONS.json);
  }

  private getActiveProfileMetaPath(): string {
    return path.join(this.options.configDir, RUNTIME_ACTIVE_PROFILE_META_FILE);
  }

  private async loadActiveProfileName(): Promise<void> {
    const metaPath = this.getActiveProfileMetaPath();
    if (!existsSync(metaPath)) {
      this.activeProfileName = RUNTIME_DEFAULT_PROFILE_NAME;
      this.activeProfileLoaded = true;
      return;
    }

    try {
      const content = await readFile(metaPath, "utf8");
      const parsed = JSON.parse(content) as { active?: unknown };
      if (typeof parsed.active === "string") {
        this.activeProfileName = normalizeRuntimeProfileName(parsed.active);
        this.activeProfileLoaded = true;
        return;
      }
    } catch {
      // fall back to default
    }

    this.activeProfileName = RUNTIME_DEFAULT_PROFILE_NAME;
    this.activeProfileLoaded = true;
  }

  private async persistActiveProfileName(): Promise<void> {
    await mkdir(this.options.configDir, { recursive: true });
    await writeFile(
      this.getActiveProfileMetaPath(),
      JSON.stringify({ active: this.activeProfileName }, null, 2),
      "utf8",
    );
  }

  private async readConfigurationFile(filePath: string, active = false): Promise<Configuration> {
    const raw = parseConfigurationDocument(await readFile(filePath, "utf8"), inferConfigurationFileFormat(filePath));
    const conversion = convertLegacyConfiguration(raw);
    const configuration = parseRuntimeConfiguration(raw);
    if (active && conversion) this.legacyConversion = conversion;
    return configuration;
  }

  private async readProfileConfiguration(filePath: string, profileName: string): Promise<Configuration> {
    if (!existsSync(filePath)) {
      throw new NotFoundError(`Profile "${profileName}" not found`);
    }
    return await this.readConfigurationFile(filePath);
  }
}
