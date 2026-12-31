import { basename, dirname, extname, join, parse, resolve } from "node:path";
import type { MediaRoot } from "@mdcz/media-store";
import { filesystemPathKey, resolveRootRelativePath } from "@mdcz/media-store";
import type { LibraryEntryRecord } from "@mdcz/persistence";
import { buildMovieAssetFileNames, isMovieNfoBaseName } from "@mdcz/shared/assetNaming";
import type { Configuration, DeepPartial } from "@mdcz/shared/config";
import type { Website } from "@mdcz/shared/enums";
import { toErrorMessage } from "@mdcz/shared/error";
import type { MaintenanceFieldSelectionSide, MaintenanceMovieGroup } from "@mdcz/shared/maintenanceTasks";
import type { NamingPolicy, PublicationTarget } from "@mdcz/shared/mediaLibrary";
import type {
  CrawlerData,
  DownloadedAssets,
  FieldDiff,
  FileInfo,
  LocalScanEntry,
  MaintenanceAddition,
  MaintenanceFileOutcome,
  MaintenanceImageAlternatives,
  MaintenancePresetId,
  NfoLocalState,
  NfoTitleUpdate,
  PathDiff,
  PosterCut,
  PosterRebuild,
} from "@mdcz/shared/types";
import { registeredMediaLocations } from "../library/registeredMedia";
import { runWithScrapeItem } from "../network";
import { resolvePublicationAssetLayout, resolvePublicationNaming } from "../publication/assetLayout";
import type { CommittedMovie } from "../publication/committedMovie";
import { toCommittedMovie } from "../publication/committedMovie";
import { assertFoldersHoldNoOtherMovie, PublicationConflictError } from "../publication/conflicts";
import { MoveOutput } from "../publication/MoveOutput";
import {
  MANAGED_MOVIE_ASSET_KINDS,
  prepareMovieArtifacts,
  retainedRegisteredFeatures,
} from "../publication/movieArtifacts";
import { acquireOutputDirectories } from "../publication/outputMutex";
import { toRootFileRef } from "../publication/outputRefs";
import { createStagingDirectory, removeStagingDirectory } from "../publication/publicationJournal";
import { resolveNameSpelling } from "../publication/publicationPolicy";
import type { PublicationOutputPort } from "../publication/types";
import { WriteOutput } from "../publication/WriteOutput";
import {
  type DownloadManager,
  downloadCrawlerAssets,
  type FileOrganizer,
  type LandscapeOutput,
  type NfoGenerator,
  prepareOutputCrawlerData,
  type ResolvedPublicationLayout,
  renderNfoTitle,
  type TranslateService,
  writePreparedNfo,
} from "../scrape";
import type { RuntimeActorImageService, RuntimeActorSourceProvider } from "../scrape/actorOutput";
import { AggregationService, type CrawlerPort, mergeSiteData, type SiteResultSink } from "../scrape/aggregation";
import { applyNameMappings } from "../scrape/applyNameMappings";
import { DirectoryInventory } from "../scrape/DirectoryInventory";
import { editedKeys, lockedKeys } from "../scrape/nfoEdits";
import { assignVersionSuffixes } from "../scrape/organize/versionSuffixes";
import { hashImageFile, isOwnPoster, planLandscapeImage, resolveBadgeStamp } from "../scrape/posterBadges";
import { prepareOnlineMetadata } from "../scrape/prepareOnlineMetadata";
import { publishMetadata } from "../scrape/publishMetadata";
import type { PrepareScrapeItem } from "../scrape/ScrapeRunner";
import { isAbortError, throwIfAborted } from "../scrape/utils/abort";
import { normalizeText, type RuntimeLogger, runtimeLoggerService } from "../shared";
import type { MaintenancePreviewResult } from "../tasks/session/MaintenanceSession";
import { buildMaintenanceApplyData, type MaintenanceCommitPreview } from "./applyData";
import { partitionCrawlerDataWithOptions } from "./diffCrawlerData";
import { diffPaths } from "./diffPaths";
import { LocalScanService } from "./LocalScanService";
import { buildMovieTags } from "./movieTags";
import { getMaintenancePreset, type MaintenancePreset } from "./presets";

export interface MaintenanceSignalService {
  setProgress(value: number, current: number, total: number): void;
  showLogText(message: string): void;
}

export interface MaintenanceRuntimeConfigProvider {
  get(): Promise<Configuration>;
}

export interface MaintenanceRuntimeDependencies {
  actorImageService: RuntimeActorImageService;
  actorSourceProvider?: RuntimeActorSourceProvider;
  aggregationService?: Pick<AggregationService, "aggregate">;
  crawlerProvider?: CrawlerPort;
  recordSiteResults?: SiteResultSink;
  /** The stored per-site rows for a number; `data` is the site's answer in its source language. */
  loadSiteResults?: (number: string) => Promise<ReadonlyArray<{ site: string; data?: unknown; sourceUrl?: string }>>;
  logger?: RuntimeLogger;
  /** Development record/replay names the recording an online refresh belongs to. */
  prepareScrapeItem?: PrepareScrapeItem;
  config: MaintenanceRuntimeConfigProvider;
  /** The naming policy of the library a movie belongs to, for writes that name no library. */
  findNamingPolicy(hostPath: string): Promise<NamingPolicy | undefined>;
  downloadManager?: DownloadManager;
  fileOrganizer: Pick<FileOrganizer, "plan" | "resolveOutputPlan">;
  nfoGenerator: Pick<NfoGenerator, "writeNfo">;
  signalService: MaintenanceSignalService;
  translateService?: TranslateService;
  postProcessAssets?: (input: {
    assets: DownloadedAssets;
    configuration: Configuration;
    crawlerData: CrawlerData;
    fileInfo: FileInfo;
    localState?: NfoLocalState;
    signal?: AbortSignal;
    signalService: Pick<MaintenanceSignalService, "showLogText" | "setProgress">;
    landscape: LandscapeOutput;
  }) => Promise<DownloadedAssets>;
}

export interface MaintenanceRuntimePreviewMovieInput {
  presetId: MaintenancePresetId;
  entry: LocalScanEntry;
  files: LocalScanEntry[];
  signal?: AbortSignal;
}

export interface MaintenanceRuntimeOutcomeInput {
  entry: LocalScanEntry;
  files: LocalScanEntry[];
  preview: MaintenanceCommitPreview;
  fieldSelections?: Record<string, MaintenanceFieldSelectionSide>;
  signal?: AbortSignal;
}

export interface MaintenanceRuntimeApplyEntryInput {
  presetId: MaintenancePresetId;
  entry: LocalScanEntry;
  files?: LocalScanEntry[];
  committed?: {
    crawlerData?: CrawlerData;
    imageAlternatives?: MaintenanceImageAlternatives;
    assetDecisions?: import("@mdcz/shared/types").MaintenanceAssetDecisions;
  };
  publication: {
    commit(movie: CommittedMovie): void;
    library: Pick<PublicationOutputPort, "publicationSnapshot">;
    roots: readonly Pick<MediaRoot, "id" | "hostPath">[];
    identity: Pick<MaintenanceMovieGroup, "movieId" | "assets">;
  };
  signal?: AbortSignal;
}

export interface MaintenanceRuntimeApplyLibraryEntryInput
  extends Omit<MaintenanceRuntimeApplyEntryInput, "entry" | "files"> {
  root: MediaRoot;
  entry: LibraryEntryRecord;
  localState?: NfoLocalState;
  /** The movie's library: moving presets organize into it, and every preset names files by its policy. */
  target?: PublicationTarget;
}

/** Writing presets keep files and metadata where they are; only the default NFO name comes from this. */
const IN_PLACE_TARGET = {
  placement: "inPlace",
  outputPath: "",
  folderTemplate: "",
  fileTemplate: "",
} as const;

/** What media servers need to know about an applied movie. */
export interface MaintenancePublication {
  /** The folders it was written to, and those its files left. */
  directories: string[];
  /** The paths media servers play it through. */
  videos: string[];
  /** Actors its NFO did not name before. */
  newActors: string[];
}

export interface MaintenanceRuntimeApplySuccess {
  status: "success";
  /** Absent when only the library changed. */
  publication?: MaintenancePublication;
  error?: string | null;
}

export interface MaintenanceRuntimeApplyFailure {
  status: "failed";
  error: string;
}

export type MaintenanceRuntimeApplyResult = MaintenanceRuntimeApplySuccess | MaintenanceRuntimeApplyFailure;

const writesNfo = (preset: MaintenancePreset, config: Configuration): boolean =>
  preset.output !== "none" && (preset.dataSource !== "local" || config.download.generateNfo);

/** Templates collapse the whitespace of every title they render, so whitespace alone is no change. */
const sameTitle = (left: string, right: string): boolean => normalizeText(left) === normalizeText(right);

/** Stands in for the title to show what a template puts around it; no real title holds a private-use character. */
const TITLE_MARK = "\uE000";

const mergeDeep = <T>(base: T, override: DeepPartial<T>): T => {
  if (
    override === undefined ||
    Array.isArray(base) ||
    Array.isArray(override) ||
    typeof base !== "object" ||
    base === null ||
    typeof override !== "object" ||
    override === null
  ) {
    return (override === undefined ? base : override) as T;
  }

  const merged: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(override as Record<string, unknown>)) {
    merged[key] = key in merged ? mergeDeep(merged[key], value as never) : value;
  }
  return merged as T;
};

const recall = async <T extends string | boolean>(
  known: Map<string, T>,
  key: string,
  read: () => Promise<T>,
): Promise<T> => {
  const answer = known.get(key) ?? (await read());
  known.set(key, answer);
  return answer;
};

export class MaintenanceRuntime {
  private readonly localScanService = new LocalScanService();

  /**
   * What the review read from images. Every changed selection needs it again, and some of it takes a request. Applying
   * replaces files, so it reads them itself.
   */
  private readonly reviewed = { ownPosters: new Map<string, boolean>(), hashes: new Map<string, string>() };

  constructor(
    private readonly deps: MaintenanceRuntimeDependencies,
    private readonly target?: PublicationTarget,
    readonly inventory = new DirectoryInventory(),
  ) {}

  async getConfiguration(): Promise<Configuration> {
    return structuredClone(await this.deps.config.get());
  }

  async createSession(input: {
    inventory: DirectoryInventory;
    configuration?: Configuration;
    target?: PublicationTarget;
    signal?: AbortSignal;
  }): Promise<MaintenanceRuntime> {
    const config = structuredClone(input.configuration ?? (await this.getConfiguration()));
    return new MaintenanceRuntime(
      {
        ...this.deps,
        aggregationService:
          this.deps.aggregationService ??
          (this.deps.crawlerProvider
            ? new AggregationService(this.deps.crawlerProvider, {
                config,
                logger: this.deps.logger,
                signal: input.signal,
                recordSiteResults: this.deps.recordSiteResults,
              })
            : undefined),
        config: { get: async () => config },
      },
      input.target,
      input.inventory,
    );
  }

  async scanRefs(input: {
    root: MediaRoot;
    refs: Array<{ relativePath: string }>;
    signal?: AbortSignal;
    registeredOutputs?: Map<string, { nfoPaths: string[] }>;
  }): Promise<LocalScanEntry[]> {
    const config = await this.getPresetConfig("import_local");
    const filePaths = input.refs.map((ref) => resolveRootRelativePath(input.root, ref.relativePath));
    return await this.localScanService.scanFiles(input.root, filePaths, config.paths.sceneImagesFolder, input.signal, {
      registeredOutputs: input.registeredOutputs,
      inventory: this.inventory,
      filenameRules: config.scrape,
    });
  }

  async previewMovie(input: MaintenanceRuntimePreviewMovieInput): Promise<MaintenancePreviewResult> {
    const preset = getMaintenancePreset(input.presetId);
    const config = await this.getPresetConfig(input.presetId);
    const { entry, files, signal } = input;
    throwIfAborted(signal);

    if (preset.dataSource === "local" && entry.scanError) {
      throw new Error(entry.scanError);
    }

    let crawlerData: CrawlerData | undefined;
    let translationError: string | null = null;
    let imageAlternatives: MaintenanceImageAlternatives = {};
    const published = { crawlerData: entry.crawlerData, localState: entry.nfoLocalState };
    const { translateService } = this.deps;
    if (preset.dataSource === "online") {
      if (!this.deps.aggregationService || !translateService) {
        throw new Error("Online preset lacks required aggregation or translation services");
      }
      // A manual-URL fix pinned its detail page; refreshing by number would undo it.
      const pin = entry.nfoLocalState?.sourcePin;
      const caseId = this.deps.prepareScrapeItem?.({
        fileInfo: entry.fileInfo,
        caseId: undefined as string | undefined,
      }).caseId;
      const { aggregationService } = this.deps;
      const prepared = await runWithScrapeItem(
        { caseId, execution: {} },
        async () =>
          await prepareOnlineMetadata({
            number: entry.fileInfo.number,
            configuration: config,
            aggregationService,
            translateService,
            published,
            keepEdits: false,
            manualScrape: pin ? { site: pin.site, detailUrl: pin.url } : undefined,
            signal,
          }),
      );
      crawlerData = prepared.crawlerData;
      translationError = prepared.translationError;
      imageAlternatives = prepared.aggregation.imageAlternatives;
    } else if (preset.dataSource === "stored") {
      if (!this.deps.loadSiteResults || !translateService) {
        throw new Error("Stored preset lacks site result storage or translation services");
      }
      // A pinned movie re-merges only what its pinned page returned; a number search may describe another work.
      const pin = entry.nfoLocalState?.sourcePin;
      const siteData = new Map(
        (await this.deps.loadSiteResults(entry.fileInfo.number)).flatMap(({ site, data, sourceUrl }) =>
          data && (!pin || (site === pin.site && sourceUrl === pin.url))
            ? [[site as Website, data as CrawlerData] as const]
            : [],
        ),
      );
      if (siteData.size === 0) {
        throw new Error(
          pin
            ? `No stored result from the pinned page ${pin.url}; refresh it online`
            : `No stored site results for ${entry.fileInfo.number}; refresh it online`,
        );
      }
      const merged = mergeSiteData(siteData, config);
      imageAlternatives = merged.imageAlternatives;
      const publication = await publishMetadata({
        // Re-merging never fetches remote media, so keep the published artwork fields alongside actor photos.
        data: {
          ...merged.data,
          actor_profiles: entry.crawlerData?.actor_profiles,
          ...(entry.crawlerData
            ? {
                thumb_url: entry.crawlerData.thumb_url,
                thumb_source_url: entry.crawlerData.thumb_source_url,
                poster_url: entry.crawlerData.poster_url,
                poster_source_url: entry.crawlerData.poster_source_url,
                fanart_url: entry.crawlerData.fanart_url,
                fanart_source_url: entry.crawlerData.fanart_source_url,
              }
            : {}),
        },
        published,
        keepEdits: false,
        keepPublishedGenres: true,
        configuration: config,
        translateService,
        signal,
      });
      crawlerData = publication.data;
      translationError = publication.error;
    } else {
      // An import only records what the NFO says; renaming is left to the presets that also write it.
      crawlerData =
        entry.crawlerData && preset.output !== "none"
          ? applyNameMappings(entry.crawlerData, config.nameMappings, lockedKeys(entry.nfoLocalState))
          : entry.crawlerData;
      if (!crawlerData && preset.output === "none") {
        crawlerData = {
          title: entry.fileInfo.fileName,
          number: entry.fileInfo.number,
          actors: [],
          genres: [],
          scene_images: [],
        };
      }
    }

    const preview = {
      presetId: input.presetId,
      ...this.partitionDiffs(entry, preset, config, crawlerData, imageAlternatives),
      proposedCrawlerData: crawlerData ?? null,
      imageAlternatives,
    };
    return {
      ...preview,
      ...(await this.previewOutcome({ entry, files, preview, signal })),
      entry,
      status: "ready",
      error: null,
      translationError,
      files,
    };
  }

  /** Where applying these field selections puts the movie's files. */
  async previewPaths(
    input: MaintenanceRuntimeOutcomeInput,
  ): Promise<Pick<MaintenanceFileOutcome, "pathDiff" | "affectedFiles">> {
    const { entry, files } = input;
    const preset = getMaintenancePreset(input.preview.presetId);
    const config = await this.getPresetConfig(preset.id);
    const failed = preset.dataSource === "local" ? files.find((file) => file.scanError) : undefined;
    if (failed?.scanError) throw new Error(failed.scanError);
    const { crawlerData } = buildMaintenanceApplyData(entry, input.preview, input.fieldSelections);
    const plans = await this.buildPlans(files, config, preset, crawlerData, input.signal);
    const affectedFiles = files.map((file, index) => ({
      fileId: file.fileId,
      currentPath: file.fileInfo.filePath,
      targetPath:
        preset.output === "move" && plans[index].plan ? plans[index].plan.targetVideoPath : file.fileInfo.filePath,
    }));
    if (new Set(affectedFiles.map((file) => file.targetPath)).size !== affectedFiles.length)
      throw new Error("Several files of the movie would get the same path; adjust the naming or the field selections");
    return { pathDiff: plans[this.memberIndex(files, entry)].pathDiff ?? null, affectedFiles };
  }

  /** What applying these field selections does to the movie's files; a changed selection asks again. */
  async previewOutcome(input: MaintenanceRuntimeOutcomeInput): Promise<MaintenanceFileOutcome> {
    const { entry, files, signal } = input;
    const { assets, nfoLocalState, nfoTitle: currentTitle } = entry;
    const preset = getMaintenancePreset(input.preview.presetId);
    const config = await this.getPresetConfig(preset.id);
    const { download } = config;
    const paths = await this.previewPaths(input);
    const { crawlerData, assetDecisions } = buildMaintenanceApplyData(entry, input.preview, input.fieldSelections);
    // A poster replaced by the selections gets its badges when it arrives, as does the new one an online preset that
    // doesn't keep posters fetches.
    const keptPoster =
      preset.dataSource === "online" && (!download.keepPoster || assetDecisions?.poster === "replace")
        ? undefined
        : assets.poster;
    const landscape =
      writesNfo(preset, config) && crawlerData
        ? await planLandscapeImage(crawlerData, entry.fileInfo, nfoLocalState, download, {
            cover: assets.thumb ?? assets.fanart,
            current: assets.landscape,
            record: nfoLocalState?.landscapeRecord,
            hash: (path) => recall(this.reviewed.hashes, path, () => hashImageFile(path)),
          })
        : undefined;
    let nfoTitle: NfoTitleUpdate | undefined;
    if (currentTitle && crawlerData && writesNfo(preset, config)) {
      const next = renderNfoTitle(crawlerData, config.naming, nfoLocalState);
      if (sameTitle(next, currentTitle)) {
        // Only an edited title that skipped the template can be kept; it may still match the template, as one saved in
        // the NFO editor does.
        if (!sameTitle(next, renderNfoTitle(crawlerData, config.naming))) {
          const around = renderNfoTitle(
            {
              ...crawlerData,
              original_title: crawlerData.original_title?.trim() || crawlerData.title.trim(),
              title: TITLE_MARK,
              title_zh: undefined,
            },
            config.naming,
          ).split(TITLE_MARK);
          const title = normalizeText(currentTitle);
          const prefix = around[0];
          const suffix = around[around.length - 1];
          if (
            around.length < 2 ||
            title.length <= prefix.length + suffix.length ||
            !title.startsWith(prefix) ||
            !title.endsWith(suffix)
          ) {
            nfoTitle = { status: "kept" };
          }
        }
      } else if (
        !entry.crawlerData ||
        !sameTitle(currentTitle, renderNfoTitle(entry.crawlerData)) ||
        !sameTitle(next, renderNfoTitle(crawlerData))
      ) {
        nfoTitle = { status: "update", current: currentTitle, next };
      }
    }
    const additions: MaintenanceAddition[] = [];
    if (writesNfo(preset, config) && files.every((file) => !file.nfoPath)) additions.push("nfo");
    // Both are made from the cover, which a kept but missing one cannot provide.
    const cover = assets.thumb ?? (assetDecisions?.thumb === "preserve" ? undefined : crawlerData?.thumb_url);
    if (preset.dataSource === "online" && cover) {
      if (download.downloadPoster && !assets.poster && !assetDecisions?.poster) additions.push("poster");
      if (download.downloadFanart && !assets.fanart) additions.push("fanart");
    }
    return {
      ...paths,
      poster: await this.posterRebuild({
        preset,
        config,
        entry,
        posterPath: keptPoster,
        crawlerData,
        thumbPath: assets.thumb,
        known: this.reviewed.ownPosters,
        signal,
      }),
      landscape: landscape && (landscape.badges.length > 0 ? "draw" : "remove"),
      nfoTitle,
      additions,
    };
  }

  async applyLibraryEntry(input: MaintenanceRuntimeApplyLibraryEntryInput): Promise<MaintenanceRuntimeApplyResult> {
    const libraryEntry = input.entry;
    const roots = new Map(input.publication.roots.map((root) => [root.id, root]));
    const resolveRoot = async (id: string) => {
      const root = roots.get(id);
      if (!root) throw new Error(`Publication root not found: ${id}`);
      return root;
    };
    const locations = await registeredMediaLocations(libraryEntry, resolveRoot);
    // Each confirmation rewrites the files it touches, so no later action may reuse this one's observations.
    const runtime = await this.createSession({
      inventory: new DirectoryInventory(),
      target: input.target,
      signal: input.signal,
    });
    const files: LocalScanEntry[] = [];
    const storedData = libraryEntry.crawlerDataJson
      ? (JSON.parse(libraryEntry.crawlerDataJson) as CrawlerData)
      : undefined;
    for (const rootId of new Set(libraryEntry.files.map((file) => file.rootId))) {
      const root = await resolveRoot(rootId);
      const records = libraryEntry.files.filter((file) => file.rootId === rootId);
      const scanned = await runtime.scanRefs({
        root: { ...input.root, ...root },
        refs: records.map((file) => ({ relativePath: file.rootRelativePath })),
        registeredOutputs: locations,
        signal: input.signal,
      });
      for (const record of records) {
        const file = scanned.find((candidate) => candidate.ref.relativePath === record.rootRelativePath);
        if (!file) throw new Error(`Maintenance scan omitted library file: ${record.id}`);
        files.push({
          ...file,
          fileId: record.id,
          crawlerData: file.crawlerData ?? storedData,
          nfoLocalState: { ...file.nfoLocalState, ...input.localState },
        });
      }
    }
    if (!files.length) throw new Error("Library movie has no media files");
    return runtime.applyEntry({ ...input, entry: files[0], files });
  }

  async applyEntry(input: MaintenanceRuntimeApplyEntryInput): Promise<MaintenanceRuntimeApplyResult> {
    const preset = getMaintenancePreset(input.presetId);
    const { entry, files = [entry], committed, publication, signal } = input;
    const config = await this.getPresetConfig(input.presetId);
    throwIfAborted(signal);

    const crawlerData =
      committed?.crawlerData ??
      entry.crawlerData ??
      (preset.output === "none"
        ? {
            title: entry.fileInfo.fileName,
            number: entry.fileInfo.number,
            actors: [],
            genres: [],
            scene_images: [],
          }
        : undefined);
    if (!crawlerData) throw new Error("Maintenance output requires movie metadata");

    const plans = await this.buildPlans(files, config, preset, crawlerData, signal);
    const layouts = files.map((file, index) => {
      const layout = plans[index].plan;
      if (!layout) throw new Error(`Maintenance file has no resolved layout: ${file.fileId}`);
      return layout;
    });
    const selectedLayout = layouts[this.memberIndex(files, entry)];
    const movieBaseName = basename(selectedLayout.nfoPath, ".nfo");
    // Writes stay in place, yet the movie's library still decides whether its folder is shared by template.
    const naming =
      preset.output === "none"
        ? ({
            sharedFolder: false,
            assetNaming: "fixed",
            nfoNaming: "both",
            sceneImages: true,
          } as const)
        : await resolvePublicationNaming({
            layouts,
            policy: this.target ?? (await this.deps.findNamingPolicy(entry.fileInfo.filePath)),
            config,
            inventory: this.inventory,
          });
    const members = await Promise.all(
      files.map(async (file, index) => {
        const { sourceVideoPath: _sourceVideoPath, ...outputLayout } = layouts[index];
        return {
          source: file.ref,
          fileId: file.fileId,
          fileInfo: file.fileInfo,
          layout: outputLayout,
          assetLayout: await resolvePublicationAssetLayout({
            inventory: this.inventory,
            layout: layouts[index],
            config,
            naming,
            crawlerData,
            existingAssets: file.assets,
            assetDecisions: committed?.assetDecisions,
            movieBaseName,
          }),
          existingAssets: file.assets,
          existingNfoPath: file.nfoPath,
          // Maintenance never places links, and a version's link keeps playing it while the video stays put.
          retainedAssets:
            outputLayout.mode === "preserve"
              ? publication.identity.assets.flatMap((asset) =>
                  asset.fileId === file.fileId && asset.kind === "link"
                    ? [
                        {
                          type: "local" as const,
                          kind: asset.kind,
                          file: { rootId: asset.rootId, relativePath: asset.relativePath },
                        },
                      ]
                    : [],
                )
              : [],
        };
      }),
    );

    let stagingDir: string | undefined;
    try {
      const metadataDir = members[0].layout.metadataDir;
      // Creating the destination before MoveOutput runs prevents a whole-folder rename.
      const stagingParent =
        preset.id === "local_organize" && this.target && metadataDir !== resolve(this.target.outputPath)
          ? dirname(metadataDir)
          : metadataDir;
      const assetNames = buildMovieAssetFileNames(movieBaseName, naming.assetNaming);
      if (preset.dataSource === "online") {
        stagingDir = await createStagingDirectory(stagingParent);
      }

      const preparedOutputData = stagingDir
        ? await prepareOutputCrawlerData({
            actorImageService: this.deps.actorImageService,
            actorSourceProvider: this.deps.actorSourceProvider,
            config,
            crawlerData,
            movieDir: stagingDir,
            sourceVideoPath: entry.fileInfo.filePath,
            signal,
          })
        : { data: crawlerData, actorPhotoPaths: [] };
      throwIfAborted(signal);

      let preparedCrawlerData = preparedOutputData.data ?? crawlerData;
      const preparedActorPhotoPaths = preparedOutputData.actorPhotoPaths;

      let downloadedAssets: DownloadedAssets = {
        poster: undefined,
        fanart: undefined,
        thumb: undefined,
        trailer: undefined,
        sceneImages: [],
        downloaded: [],
      };

      if (stagingDir && preset.dataSource === "online") {
        if (!this.deps.downloadManager) {
          throw new Error("Online preset lacks download service");
        }
        const downloaded = await downloadCrawlerAssets({
          config,
          naming,
          crawlerData: preparedCrawlerData,
          downloadManager: this.deps.downloadManager,
          fileInfo: entry.fileInfo,
          imageAlternatives: committed?.imageAlternatives,
          movieBaseName,
          outputDir: stagingDir,
          existingAssetDir: metadataDir,
          existingAssets: entry.assets,
          inventory: this.inventory,
          sources: undefined,
          callbacks: {
            signal,
            assetDecisions: committed?.assetDecisions,
            forceReplace: {
              thumb: committed?.assetDecisions?.thumb === "replace",
              poster: committed?.assetDecisions?.poster === "replace",
              fanart: committed?.assetDecisions?.fanart === "replace",
            },
          },
        });
        downloadedAssets = downloaded.assets;
        preparedCrawlerData = downloaded.crawlerData;
      }
      throwIfAborted(signal);

      const keptPoster =
        downloadedAssets.poster && downloadedAssets.downloaded.includes(downloadedAssets.poster)
          ? undefined
          : (downloadedAssets.poster ?? entry.assets.poster);
      const thumbPath = downloadedAssets.thumb ?? entry.assets.thumb;
      const posterRebuild =
        preset.dataSource === "online" && committed?.assetDecisions?.poster === "replace"
          ? undefined
          : await this.posterRebuild({
              preset,
              config,
              entry,
              posterPath: keptPoster,
              crawlerData: preparedCrawlerData,
              thumbPath,
              known: new Map(),
              signal,
            });
      const logger = this.deps.logger ?? runtimeLoggerService.getLogger("MaintenanceRuntime");
      if (posterRebuild === "kept")
        logger.warn(
          `[${entry.fileInfo.number}] The poster wasn't made by MDCz, so it keeps its badges; run the tool that made it again to update them`,
        );
      let rebuiltCut: PosterCut | undefined;
      if (keptPoster && posterRebuild === "redraw") {
        if (!this.deps.downloadManager) throw new Error("Rebuilding a poster requires the download service");
        stagingDir ??= await createStagingDirectory(stagingParent);
        const posterName = parse(assetNames.poster).name;
        const cut = entry.nfoLocalState?.posterRecord?.cut;
        const plainPoster = await this.deps.downloadManager.downloadPlainPoster({
          data: preparedCrawlerData,
          coverAlternatives: committed?.imageAlternatives?.thumb_url,
          cut,
          // With the old extension the rebuilt poster replaces the old file instead of landing beside it.
          targetPath: join(stagingDir, `${posterName}${extname(keptPoster).toLowerCase()}`),
          thumbPath,
          signal,
        });
        if (plainPoster) {
          downloadedAssets = {
            ...downloadedAssets,
            poster: plainPoster,
            downloaded: [...downloadedAssets.downloaded, plainPoster],
          };
          rebuiltCut = cut;
        } else {
          logger.warn(`[${entry.fileInfo.number}] No source left to rebuild the poster from; it keeps its badges`);
        }
      }
      throwIfAborted(signal);

      if (this.deps.postProcessAssets && (stagingDir || writesNfo(preset, config))) {
        downloadedAssets = await this.deps.postProcessAssets({
          assets: downloadedAssets,
          configuration: config,
          crawlerData: preparedCrawlerData,
          fileInfo: entry.fileInfo,
          localState: entry.nfoLocalState,
          signal,
          signalService: this.deps.signalService,
          landscape: {
            cover: thumbPath ?? downloadedAssets.fanart ?? entry.assets.fanart,
            current: entry.assets.landscape,
            record: entry.nfoLocalState?.landscapeRecord,
            stagedPath: async () => {
              stagingDir ??= await createStagingDirectory(stagingParent);
              return join(stagingDir, assetNames.landscape);
            },
          },
        });
      }
      if (rebuiltCut && downloadedAssets.posterRecord)
        downloadedAssets = { ...downloadedAssets, posterRecord: { ...downloadedAssets.posterRecord, cut: rebuiltCut } };

      const published = await prepareMovieArtifacts({
        inventory: this.inventory,
        roots: publication.roots,
        members,
        retainedMovieAssets: retainedRegisteredFeatures(members, publication.identity.assets),
        stagingDir,
        downloadedAssets,
        actorPhotoPaths: preparedActorPhotoPaths,
        assetDecisions: committed?.assetDecisions,
        relocateExistingArtifacts: input.presetId === "local_organize",
        ownedAssetPaths: await Promise.all(
          publication.identity.assets
            .filter((asset) => asset.published && MANAGED_MOVIE_ASSET_KINDS.has(asset.kind))
            .map(async (asset) => {
              const root = publication.roots.find((root) => root.id === asset.rootId);
              if (!root) throw new Error(`Publication root not found: ${asset.rootId}`);
              return resolveRootRelativePath(root, asset.relativePath);
            }),
        ),
        naming,
        writeNfo: async (assets, writeFile) =>
          preset.output === "none"
            ? (entry.nfoPath ?? files.find((file) => file.nfoPath)?.nfoPath)
            : await writePreparedNfo({
                assets,
                config,
                naming,
                crawlerData: preparedCrawlerData,
                enabled: writesNfo(preset, config),
                fileInfo: entry.fileInfo,
                localState: entry.nfoLocalState,
                buildTags: buildMovieTags,
                nfoGenerator: this.deps.nfoGenerator,
                nfoPath: selectedLayout.nfoPath,
                writeFile,
              }),
      });
      throwIfAborted(signal);

      if (!published.files.some((candidate) => candidate.fileId === entry.fileId))
        throw new Error("Maintenance publication requires the selected media member");
      if (preset.output === "none" && (published.moves.length || published.artifacts.length))
        throw new Error("Importing local metadata must not change files");

      const movieAssets = [...published.movieAssets];
      if (preset.output === "none") {
        // The shared layout keeps one NFO and image set per directory; import must also own every other member's set.
        const registered = new Set(
          movieAssets.flatMap((asset) =>
            asset.type === "local" ? [`${asset.kind}\0${asset.file.rootId}\0${asset.file.relativePath}`] : [],
          ),
        );
        for (const file of files) {
          for (const [kind, paths] of [
            ["nfo", file.nfoPaths],
            ["thumb", [file.assets.thumb]],
            ["poster", [file.assets.poster]],
            ["landscape", [file.assets.landscape]],
            ["fanart", [file.assets.fanart]],
            ["trailer", [file.assets.trailer]],
            ["scene", file.assets.sceneImages],
            ["actor", file.assets.actorPhotos],
          ] as const) {
            for (const path of paths) {
              if (!path) continue;
              const ref = toRootFileRef(path, publication.roots);
              const key = `${kind}\0${ref.rootId}\0${ref.relativePath}`;
              if (registered.has(key)) continue;
              registered.add(key);
              movieAssets.push({ type: "local", kind, file: ref });
            }
          }
        }
      }
      const movie = toCommittedMovie(
        {
          ...published,
          movieId: publication.identity.movieId,
          movieAssets,
          // Imported NFOs and images become MDCz-owned so later refreshes may rewrite them.
          publishedTargets:
            preset.output === "none"
              ? movieAssets.flatMap((asset) =>
                  asset.type === "local" && MANAGED_MOVIE_ASSET_KINDS.has(asset.kind) ? [asset.file] : [],
                )
              : published.publishedTargets,
        },
        { crawlerData: preparedCrawlerData, sources: undefined },
      );

      const unlock = await acquireOutputDirectories(
        [
          ...published.moves.map((move) => move.targetPath),
          ...published.artifacts.map((artifact) => artifact.targetPath),
          // A moved movie removes the folders it empties, which another may be moving into or leaving, so a library's
          // movies are put in place one at a time.
          ...(this.target && published.moves.length ? [join(this.target.outputPath, movieBaseName)] : []),
        ],
        (directory) => this.inventory.canonicalDirectory(directory),
      );
      try {
        throwIfAborted(signal);
        await assertFoldersHoldNoOtherMovie({
          target: preset.output === "move" && this.target ? this.target : IN_PLACE_TARGET,
          movieId: publication.identity.movieId,
          sourcePaths: files.map((file) => file.fileInfo.filePath),
          folders: published.folders,
          library: publication.library,
        });
        // Movies of one actor share the photos in their folder's .actors, so a movie leaving takes copies.
        const snapshot = publication.library.publicationSnapshot({
          paths: published.artifacts.flatMap((artifact) => artifact.removeSourcesAfterCommit ?? []),
        });
        const usedByOthers = new Set(
          [...snapshot.files, ...snapshot.assets].flatMap((row) => {
            const root = publication.roots.find((candidate) => candidate.id === row.rootId);
            return row.itemId !== publication.identity.movieId && root
              ? [filesystemPathKey(resolveRootRelativePath(root, row.relativePath))]
              : [];
          }),
        );
        for (const artifact of published.artifacts)
          artifact.removeSourcesAfterCommit = artifact.removeSourcesAfterCommit?.filter(
            (path) => !usedByOthers.has(filesystemPathKey(resolve(path))),
          );
        const validate = async () => {
          throwIfAborted(signal);
          await this.inventory.assertUnchanged(files.flatMap((f) => f.nfoPaths));
          throwIfAborted(signal);
        };
        const commit = () => publication.commit(movie);
        if (published.moves.length) {
          await new MoveOutput(undefined, this.deps.logger).install({
            reorganize: true,
            moves: published.moves,
            artifacts: published.artifacts,
            protectedMediaFiles: published.protectedMediaFiles,
            validate,
            commit,
          });
        } else {
          await new WriteOutput(undefined, this.deps.logger).install(published.artifacts, {
            protectedMediaFiles: published.protectedMediaFiles,
            validate,
            commit,
          });
        }
      } finally {
        unlock();
      }

      if (preset.output === "none") return { status: "success", error: null };
      const knownActors = new Set(entry.crawlerData?.actors);
      return {
        status: "success",
        publication: {
          directories: [...new Set([...published.folders, ...published.moves.map((move) => dirname(move.sourcePath))])],
          videos: published.playedPaths,
          // Media servers create people from the NFO, so without one there is nobody to sync.
          newActors: writesNfo(preset, config)
            ? preparedCrawlerData.actors.filter((actor) => !knownActors.has(actor))
            : [],
        },
        error: null,
      };
    } catch (error) {
      if (isAbortError(error) || error instanceof PublicationConflictError || publication === undefined) throw error;
      (this.deps.logger ?? runtimeLoggerService.getLogger("MaintenanceRuntime")).warn(
        `Failed to apply maintenance entry ${entry.fileInfo.filePath}: ${toErrorMessage(error)}`,
      );
      return { status: "failed", error: toErrorMessage(error) };
    } finally {
      if (stagingDir) {
        try {
          await removeStagingDirectory(stagingDir);
        } catch (error) {
          (this.deps.logger ?? runtimeLoggerService.getLogger("MaintenanceRuntime")).warn(
            `Failed to remove maintenance staging ${stagingDir}: ${toErrorMessage(error)}`,
          );
        }
      }
    }
  }

  /**
   * Badges are part of the poster file, so a write that changes the movie's tags or the badge settings rebuilds it, but
   * only if MDCz made it. A poster with no record that shouldn't carry badges is left alone, since nothing says whether
   * it carries any.
   */
  private async posterRebuild(input: {
    preset: MaintenancePreset;
    config: Configuration;
    entry: LocalScanEntry;
    posterPath: string | undefined;
    crawlerData: CrawlerData | undefined;
    thumbPath: string | undefined;
    known: Map<string, boolean>;
    signal: AbortSignal | undefined;
  }): Promise<PosterRebuild | undefined> {
    const { preset, config, entry, posterPath, crawlerData, thumbPath, known, signal } = input;
    if (!posterPath || !crawlerData || !config.download.downloadPoster || !writesNfo(preset, config)) return undefined;
    const { stamp } = resolveBadgeStamp("poster", crawlerData, entry.fileInfo, entry.nfoLocalState, config.download);
    const record = entry.nfoLocalState?.posterRecord;
    if (record ? record.stamp === stamp : stamp === "") return undefined;
    const { poster_source_url, thumb_source_url } = crawlerData;
    const own = await recall(known, JSON.stringify([posterPath, poster_source_url, thumb_source_url, thumbPath]), () =>
      isOwnPoster(posterPath, record, async () => {
        if (!this.deps.downloadManager) throw new Error("Rebuilding a poster requires the download service");
        return await this.deps.downloadManager.plainPosterSize({ data: crawlerData, thumbPath, signal });
      }),
    );
    return own ? "redraw" : "kept";
  }

  private memberIndex(files: readonly LocalScanEntry[], entry: LocalScanEntry): number {
    const index = files.findIndex((file) => file.fileInfo.filePath === entry.fileInfo.filePath);
    if (index < 0) throw new Error(`Maintenance movie does not contain the selected file: ${entry.fileInfo.filePath}`);
    return index;
  }

  private async buildPlans(
    files: readonly LocalScanEntry[],
    config: Configuration,
    preset: MaintenancePreset,
    crawlerData: CrawlerData | undefined,
    signal?: AbortSignal,
  ): Promise<Array<{ plan?: ResolvedPublicationLayout; pathDiff?: PathDiff }>> {
    const suffixes =
      preset.output === "move" && crawlerData
        ? assignVersionSuffixes(
            await Promise.all(
              files.map(async (file) => {
                const playedPath = (await this.planMove(file, config, crawlerData)).targetVideoPath;
                return {
                  sourcePath: file.fileInfo.filePath,
                  playedPath,
                  inPlace: filesystemPathKey(file.fileInfo.filePath) === filesystemPathKey(playedPath),
                  multipart: Boolean(file.fileInfo.part),
                  number: file.fileInfo.number,
                  filenameResolution: file.fileInfo.resolution,
                  size: (await this.inventory.stats(file.fileInfo.filePath)).size,
                };
              }),
            ),
          )
        : [];
    return await Promise.all(
      files.map((file, index) => this.buildPlan(file, config, preset, crawlerData, signal, suffixes[index])),
    );
  }

  // Organizing moves files already in the library, whatever transfer first placed them there.
  private async planMove(
    entry: LocalScanEntry,
    config: Configuration,
    crawlerData: CrawlerData,
    versionSuffix?: string,
  ) {
    if (!this.target) throw new Error("Organizing needs a library to organize into");
    return this.deps.fileOrganizer.plan(
      entry.fileInfo,
      crawlerData,
      config,
      { ...this.target, placement: "move" },
      entry.nfoLocalState,
      { versionSuffix, spellName: await resolveNameSpelling(this.target.outputPath) },
    );
  }

  private async buildPlan(
    entry: LocalScanEntry,
    config: Configuration,
    preset: MaintenancePreset,
    crawlerData: CrawlerData | undefined,
    signal?: AbortSignal,
    versionSuffix?: string,
  ): Promise<{
    plan?: ResolvedPublicationLayout;
    pathDiff?: PathDiff;
  }> {
    throwIfAborted(signal);

    if (!crawlerData) {
      throw new Error("Local NFO does not exist or failed to parse; cannot proceed with subsequent steps");
    }

    if (preset.output !== "move") {
      const layout = this.deps.fileOrganizer.plan(
        entry.fileInfo,
        crawlerData,
        config,
        IN_PLACE_TARGET,
        entry.nfoLocalState,
      );
      const metadataDir = entry.nfoPath ? dirname(entry.nfoPath) : layout.metadataDir;
      const namedNfoPath = join(metadataDir, basename(layout.nfoPath));
      // Versions and links share one NFO named after the movie, while in place each version keeps its own. The NFO
      // saved last decides only what is read, never which NFOs are written.
      const movieNfoPaths = entry.nfoPaths.filter((path) => !isMovieNfoBaseName(basename(path, ".nfo")));
      return {
        plan: await this.deps.fileOrganizer.resolveOutputPlan(
          {
            outputDir: entry.currentDir,
            metadataDir,
            mode: "preserve",
            targetVideoPath: entry.fileInfo.filePath,
            nfoPath:
              movieNfoPaths.find((path) => filesystemPathKey(path) === filesystemPathKey(namedNfoPath)) ??
              movieNfoPaths[0] ??
              namedNfoPath,
            renameSubtitles: false,
          },
          entry.fileInfo.filePath,
          {
            existingMetadataDir: entry.nfoPath ? dirname(entry.nfoPath) : entry.currentDir,
            inventory: this.inventory,
          },
        ),
        pathDiff: undefined,
      };
    }

    const plan = await this.deps.fileOrganizer.resolveOutputPlan(
      await this.planMove(entry, config, crawlerData, versionSuffix),
      entry.fileInfo.filePath,
      {
        existingMetadataDir: entry.nfoPath ? dirname(entry.nfoPath) : entry.currentDir,
        inventory: this.inventory,
      },
    );

    return {
      plan,
      pathDiff: diffPaths(entry, plan),
    };
  }

  private partitionDiffs(
    entry: LocalScanEntry,
    preset: MaintenancePreset,
    config: Configuration,
    crawlerData: CrawlerData | undefined,
    imageAlternatives: MaintenanceImageAlternatives,
  ): { fieldDiffs: FieldDiff[]; unchangedFieldDiffs: FieldDiff[] } {
    if (preset.dataSource === "local" || !crawlerData) return { fieldDiffs: [], unchangedFieldDiffs: [] };

    return partitionCrawlerDataWithOptions(this.buildDiffBaseline(entry, crawlerData), crawlerData, {
      entry,
      imageAlternatives,
      userEdited: editedKeys(entry.nfoLocalState),
      // Only online presets download artwork; the others keep whatever the folder holds.
      downloadedImages:
        preset.dataSource === "online"
          ? new Set([
              ...(config.download.downloadThumb ? (["thumb_url"] as const) : []),
              ...(config.download.downloadPoster ? (["poster_url"] as const) : []),
            ])
          : undefined,
    });
  }

  private buildDiffBaseline(entry: LocalScanEntry, crawlerData: CrawlerData): CrawlerData {
    if (entry.crawlerData) {
      return {
        ...entry.crawlerData,
        trailer_url:
          entry.crawlerData.trailer_url ||
          (entry.assets.trailer ? entry.assets.trailer.split(/[\\/]/u).pop() : undefined),
      };
    }

    return {
      title: "",
      number: crawlerData.number || entry.fileInfo.number,
      actors: [],
      genres: [],
      scene_images: [],
      trailer_url: entry.assets.trailer ? entry.assets.trailer.split(/[\\/]/u).pop() : undefined,
      website: crawlerData.website,
    };
  }

  private async getPresetConfig(presetId: MaintenancePresetId): Promise<Configuration> {
    const preset = getMaintenancePreset(presetId);
    const baseConfig = await this.getConfiguration();
    return mergeDeep(baseConfig, preset.configOverrides);
  }
}
