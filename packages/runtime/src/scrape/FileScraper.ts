import { randomUUID } from "node:crypto";
import path from "node:path";
import { filesystemPathKey, type MediaRoot } from "@mdcz/media-store";
import { buildMovieAssetFileNames } from "@mdcz/shared/assetNaming";
import type { Configuration } from "@mdcz/shared/config";
import { toErrorMessage } from "@mdcz/shared/error";
import { formatBytes } from "@mdcz/shared/format";
import { buildFileId } from "@mdcz/shared/mediaIdentity";
import type { MovieNaming, PublicationTarget } from "@mdcz/shared/mediaLibrary";
import type { RootFileRef } from "@mdcz/shared/mediaRef";
import type {
  CrawlerData,
  DownloadedAssets,
  FileInfo,
  NfoLocalState,
  ScrapePendingOutcome,
  ScrapeResult,
  VideoMeta,
} from "@mdcz/shared/types";
import {
  type PublicationAssetLayout,
  resolvePublicationAssetLayout,
  resolvePublicationNaming,
} from "../publication/assetLayout";
import {
  type PreparedMovieOutput,
  prepareMovieArtifacts,
  retainedRegisteredFeatures,
} from "../publication/movieArtifacts";
import { toRootFileRef } from "../publication/outputRefs";
import { createStagingDirectory, removeStagingDirectory } from "../publication/publicationJournal";
import { resolveNameSpelling } from "../publication/publicationPolicy";
import type { RuntimeActorImageService, RuntimeActorSourceProvider } from "./actorOutput";
import type { AggregationResult, AggregationService, ManualScrapeOptions } from "./aggregation";
import { DirectoryInventory } from "./DirectoryInventory";
import type { DownloadManager } from "./download";
import type { FileOrganizer, MediaLink, OrganizePlan, ResolvedPublicationLayout } from "./FileOrganizer";
import { resolveFileInfoWithSubtitles } from "./media";
import { getNfoReadCandidates, getNfoWritePaths, type NfoGenerator, type NfoOptions } from "./nfo";
import { assignVersionSuffixes, versionHeight, versionKey } from "./organize/versionSuffixes";
import {
  downloadCrawlerAssets,
  prepareOutputCrawlerData,
  reportItemProgress,
  writePreparedNfo,
} from "./output/executeOutputSteps";
import type { LandscapeOutput } from "./output/updateLandscapeImage";
import { prepareOnlineMetadata } from "./prepareOnlineMetadata";
import { pendingOutcomeOf, ScrapeFailureError } from "./scrapeFailure";
import { newestNfosFirst, preferredLocalNfoBaseNames, selectLocalNfoNames } from "./selectLocalNfo";
import type { TranslateService } from "./TranslateService";
import { isAbortError, throwIfAborted } from "./utils/abort";
import { classifyMovie, isLikelyUncensoredNumber } from "./utils/movieClassification";
import { acceptAiNumber, parseFileInfo } from "./utils/number";

const entryNameMatches = (entryName: string, candidateName: string): boolean =>
  process.platform === "win32" ? entryName.toLowerCase() === candidateName.toLowerCase() : entryName === candidateName;

const findExistingNfoInInventory = async (
  inventory: DirectoryInventory,
  nfoPath: string,
  nfoNaming: Parameters<typeof getNfoReadCandidates>[1],
): Promise<string | undefined> => {
  for (const candidatePath of getNfoReadCandidates(nfoPath, nfoNaming)) {
    const name = path.basename(candidatePath);
    if ((await inventory.files(path.dirname(candidatePath), (entry) => entryNameMatches(entry, name))).length)
      return candidatePath;
  }
  return undefined;
};

export interface RuntimeScrapeSignalService {
  showFailedInfo(input: { fileInfo: FileInfo; error: string }): void;
  showLogText(message: string): void;
  showScrapeStep(step: "search" | "download"): void;
  setProgress(value: number, current: number, total: number): void;
}

export interface FileScraperDependencies {
  actorImageService: RuntimeActorImageService;
  actorSourceProvider?: RuntimeActorSourceProvider;
  aggregationService: Pick<AggregationService, "aggregate">;
  downloadManager: DownloadManager;
  fileOrganizer: FileOrganizer;
  findExistingMovie?(input: {
    playedPath: string;
    link?: MediaLink["kind"];
    number: string;
    sourcePaths: readonly string[];
  }): Promise<Pick<PreparedMovieGroup, "movieId" | "assets"> | undefined>;
  getConfiguration(): Promise<Configuration>;
  logger: { info(message: string): void; warn(message: string): void; error(message: string): void };
  nfoGenerator: NfoGenerator;
  buildTags?: NfoOptions["buildTags"];
  postProcessAssets?(input: {
    assets: DownloadedAssets;
    configuration: Configuration;
    crawlerData: CrawlerData;
    fileInfo: FileInfo;
    localState?: NfoLocalState;
    signal?: AbortSignal;
    signalService: Pick<RuntimeScrapeSignalService, "showLogText" | "setProgress">;
    videoMeta?: VideoMeta;
    landscape: LandscapeOutput;
  }): Promise<DownloadedAssets>;
  probeVideoMetadata?(sourcePath: string): Promise<VideoMeta | undefined>;
  readFileNumber?: TranslateService["readFileNumber"];
  signalService: RuntimeScrapeSignalService;
  translateService: Pick<TranslateService, "translateCrawlerData">;
}

export type ScrapeExecutionMode = "single" | "batch";
export interface FileScrapeProgress {
  fileIndex: number;
  totalFiles: number;
  onProgress?: (percent: number) => void;
}
export type FileScrapeOptions = {
  configuration?: Configuration;
  localState?: NfoLocalState;
  signalService?: RuntimeScrapeSignalService;
  manualScrape?: ManualScrapeOptions;
  scrapeSessionId?: string;
  source?: RootFileRef;
  roots?: readonly Pick<MediaRoot, "id" | "hostPath">[];
  itemId?: string;
  operationId?: string;
  target: PublicationTarget;
  /** Search by number even when the NFO pins a detail page, and drop the pin. */
  unpin?: boolean;
};
export interface ScrapeGroupResult {
  results: ScrapeResult[];
  output?: PreparedMovieOutput;
  release?: () => Promise<void>;
}
type FileScrapeFailure = ScrapeResult & { status: "failed" | "skipped" };
type ScrapeIdentity = Pick<ScrapeResult, "fileId" | "rootId" | "relativePath" | "fileName" | "part" | "assets">;

export interface PreparedMovieMember {
  signalService: RuntimeScrapeSignalService;
  progress: FileScrapeProgress;
  fileInfo: FileInfo;
  identity: ScrapeIdentity;
  localState?: NfoLocalState;
  videoMeta?: VideoMeta;
  outputPlan: ResolvedPublicationLayout;
  assetLayout: PublicationAssetLayout;
  roots: readonly Pick<MediaRoot, "id" | "hostPath">[];
  itemId: string;
}

export interface PreparedMovieGroup {
  inventory: DirectoryInventory;
  movieId: string;
  assets: Array<RootFileRef & { fileId: string | null; kind: string; published: boolean }>;
  configuration: Configuration;
  naming: MovieNaming;
  crawlerData: CrawlerData;
  translationError?: string;
  aggregation: AggregationResult;
  artifactPaths: string[];
  members: PreparedMovieMember[];
}

export type FilePreparationResult = { status: "prepared"; prepared: PreparedMovieGroup } | FileScrapeFailure;

const toScrapeIdentity = (fileId: string, fileInfo: FileInfo, options: FileScrapeOptions): ScrapeIdentity => ({
  fileId,
  rootId: options.source?.rootId ?? "local",
  relativePath: options.source?.relativePath ?? fileInfo.filePath,
  fileName: fileInfo.fileName,
  assets: [],
  ...(fileInfo.part ? { part: fileInfo.part } : {}),
});

const plannedArtifactPaths = (
  configuration: Configuration,
  naming: MovieNaming,
  members: readonly PreparedMovieMember[],
): string[] => {
  const videos = new Set(
    members.flatMap((member) => [
      path.resolve(member.fileInfo.filePath),
      path.resolve(member.outputPlan.targetVideoPath),
    ]),
  );
  const paths = new Set<string>();
  for (const member of members) {
    const { outputPlan: plan } = member;
    if (configuration.download.generateNfo)
      for (const nfo of getNfoWritePaths(plan.nfoPath, naming.nfoNaming).requiredPaths) paths.add(path.resolve(nfo));
    for (const sidecar of plan.sidecars) paths.add(path.resolve(sidecar.targetPath));
    for (const target of [...member.assetLayout.staged.values(), ...member.assetLayout.retained.values()])
      paths.add(target);
  }
  return [...paths].filter((target) => !videos.has(target));
};

export interface CreateFileScraperOptions {
  mode?: ScrapeExecutionMode;
  scrapeSessionId?: string;
  inventory?: DirectoryInventory;
}
export class FileScraper {
  constructor(
    private readonly deps: FileScraperDependencies,
    private readonly options: CreateFileScraperOptions = {},
  ) {}

  async prepareGroup(
    entries: readonly {
      fileInfo: FileInfo;
      groupMovieId?: string;
      groupFileId?: string;
      groupAssets?: Array<RootFileRef & { fileId: string | null; kind: string; published: boolean }>;
      progress?: FileScrapeProgress;
      options: FileScrapeOptions;
    }[],
    signal?: AbortSignal,
  ): Promise<FilePreparationResult> {
    if (!entries.length) {
      return {
        fileId: "",
        rootId: "local",
        relativePath: "",
        fileName: "",
        status: "skipped",
        error: "Movie group is empty",
        assets: [],
      };
    }
    const configuration = structuredClone(entries[0].options.configuration ?? (await this.deps.getConfiguration()));
    const inventory = this.options.inventory ?? new DirectoryInventory();
    const members = entries.map(({ fileInfo, groupMovieId, groupFileId, groupAssets, options, progress }, index) => {
      const fileId = groupFileId ?? buildFileId(fileInfo.filePath);
      return {
        options,
        groupMovieId,
        groupAssets,
        progress: progress ?? { fileIndex: index + 1, totalFiles: entries.length },
        fileInfo,
        identity: toScrapeIdentity(fileId, fileInfo, options),
        signalService: options.signalService ?? this.deps.signalService,
      };
    });
    try {
      throwIfAborted(signal);
      const inspected = [];
      let publishedData: CrawlerData | undefined;
      for (const member of members) {
        const { options, progress, fileInfo: parsedFileInfo } = member;
        if (!options.roots?.length) throw new Error("Scrape publication requires registered media roots");
        this.setProgress(progress, 0);
        const facts = await inventory.stats(parsedFileInfo.filePath).catch((error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT")
            throw new Error(
              `Source file not found: ${parsedFileInfo.filePath} (file may have been moved to target path; please check target directory)`,
              {
                cause: error,
              },
            );
          throw error;
        });
        if (!facts.isFile()) throw new Error("Scrape source is not a file");
        const resolved = await resolveFileInfoWithSubtitles(parsedFileInfo, inventory);
        member.fileInfo = resolved.fileInfo;
        member.identity = toScrapeIdentity(member.identity.fileId, resolved.fileInfo, options);
        let localState = options.localState;
        const directory = path.dirname(parsedFileInfo.filePath);
        const singleMovie = !(await inventory.holdsOtherMovies(
          directory,
          parsedFileInfo.filePath,
          configuration.scrape,
        ));
        const candidates = preferredLocalNfoBaseNames(
          parsedFileInfo.fileName,
          parsedFileInfo.part?.suffix,
          singleMovie,
        );
        const nfos = await inventory.files(directory, (name) => path.extname(name).toLowerCase() === ".nfo");
        const [selectedName] = selectLocalNfoNames(
          nfos.map((entry) => entry.name),
          candidates,
          singleMovie,
        );
        const registered =
          inventory.registeredNfos.get(filesystemPathKey(await inventory.entryPath(parsedFileInfo.filePath))) ?? [];
        const nfoPath =
          (await newestNfosFirst(registered, (nfoPath) => inventory.stats(nfoPath)))[0] ??
          (selectedName ? path.join(directory, selectedName) : undefined);
        const snapshot = nfoPath ? await inventory.loadNfo(nfoPath) : undefined;
        publishedData ??= snapshot?.crawlerData;
        localState = snapshot?.localState || localState ? { ...snapshot?.localState, ...localState } : undefined;
        inspected.push({
          ...member,
          size: facts.size,
          roots: options.roots,
          subtitleSidecars: resolved.subtitleSidecars,
          localState,
          videoMeta: await this.deps.probeVideoMetadata?.(parsedFileInfo.filePath),
        });
      }
      const { fileInfo, options, signalService } = inspected[0];
      // A pinned detail page is the user's earlier choice; searching by number again could pick the other work.
      const pin = options.unpin ? undefined : inspected[0].localState?.sourcePin;
      const manualScrape = options.manualScrape ?? (pin ? { site: pin.site, detailUrl: pin.url } : undefined);
      if (!fileInfo.number.trim() && !manualScrape?.detailUrl)
        throw new ScrapeFailureError("no_number", `No number recognized in ${fileInfo.fileName}`);
      for (const member of inspected) {
        const { sourcePin: _previous, ...rest } = member.localState ?? {};
        const sourcePin = manualScrape?.detailUrl
          ? { site: manualScrape.site, url: manualScrape.detailUrl }
          : undefined;
        member.localState = sourcePin ? { ...rest, sourcePin } : member.localState && rest;
      }
      const scrapeSessionId = options.scrapeSessionId ?? this.options.scrapeSessionId;
      signalService.showLogText(
        `Preparing movie scrape task ${randomUUID()} for ${fileInfo.number} (scrapeSessionId: ${scrapeSessionId ?? "standalone"})`,
      );
      signalService.showScrapeStep("search");
      const published = { crawlerData: publishedData, localState: inspected[0].localState };
      const searchOnline = (number: string) =>
        prepareOnlineMetadata({
          number,
          configuration,
          aggregationService: this.deps.aggregationService,
          translateService: this.deps.translateService,
          published,
          keepEdits: true,
          manualScrape,
          signal,
        });
      let online: Awaited<ReturnType<typeof searchOnline>>;
      try {
        online = await searchOnline(fileInfo.number);
      } catch (error) {
        const { readFileNumber } = this.deps;
        // Only the parser's own reading can be junk picked out of the name; a corrected or mapped number is the user's.
        const parsedNumber = parseFileInfo(fileInfo.filePath, { ...configuration.scrape, numberMappings: {} }).number;
        if (
          !(error instanceof ScrapeFailureError && error.kind === "not_found") ||
          !configuration.scrape.aiNumberFallback ||
          !readFileNumber ||
          manualScrape ||
          fileInfo.number !== parsedNumber
        )
          throw error;
        const answer = await readFileNumber(fileInfo.fileName, fileInfo.number, configuration, signal).catch(
          (aiError: unknown) => {
            if (isAbortError(aiError)) throw aiError;
            this.deps.logger.warn(`AI number reading failed for ${fileInfo.fileName}: ${toErrorMessage(aiError)}`);
            return null;
          },
        );
        const aiNumber = answer ? acceptAiNumber(fileInfo.fileName, fileInfo.number, answer) : undefined;
        if (!aiNumber) {
          if (answer) signalService.showLogText(`Ignored AI number ${answer} for ${fileInfo.fileName}`);
          throw error;
        }
        signalService.showLogText(`AI read ${aiNumber} from ${fileInfo.fileName}; ${fileInfo.number} was not found`);
        for (const member of inspected) member.fileInfo = { ...member.fileInfo, number: aiNumber };
        online = await searchOnline(aiNumber);
      }
      const { aggregation, crawlerData, translationError } = online;
      const spellName = await resolveNameSpelling(options.target.outputPath);
      const planMember = (
        member: { fileInfo: FileInfo; localState?: NfoLocalState; options: FileScrapeOptions },
        versionSuffix?: string,
      ) =>
        this.deps.fileOrganizer.plan(
          member.fileInfo,
          crawlerData,
          configuration,
          member.options.target,
          member.localState,
          { versionSuffix, spellName },
        );
      const plans = inspected.map((member) => planMember(member));
      let movieId = inspected[0].groupMovieId ?? randomUUID();
      let assets = inspected[0].groupAssets ?? [];
      const playedPath = (plan: OrganizePlan) => plan.link?.path ?? plan.targetVideoPath;
      // Versions left at their sources keep their own names; placed videos and links share the movie's name.
      const versioned = plans[0].mode === "move" || plans[0].link !== undefined;
      const occupiedKeys = new Set<string>();
      const sourcePaths = inspected.map((member) => member.fileInfo.filePath);
      for (const plan of versioned ? plans : []) {
        const existing = await this.deps.findExistingMovie?.({
          playedPath: playedPath(plan),
          link: plan.link?.kind,
          number: crawlerData.number,
          sourcePaths,
        });
        if (!existing) continue;
        if (occupiedKeys.size && existing.movieId !== movieId)
          throw new Error("Movie versions belong to different library movies");
        occupiedKeys.add(versionKey(playedPath(plan)));
        movieId = existing.movieId;
        assets = existing.assets;
      }
      const candidates = versioned
        ? await Promise.all(
            inspected.map(async (member, index) => {
              const { link, targetVideoPath } = plans[index];
              const source = filesystemPathKey(await inventory.entryPath(member.fileInfo.filePath));
              const placed = link
                ? await inventory.linkedIdentity(link.kind, link.path)
                : filesystemPathKey(await inventory.entryPath(targetVideoPath));
              return {
                sourcePath: member.fileInfo.filePath,
                playedPath: playedPath(plans[index]),
                inPlace: placed === source,
                multipart: Boolean(member.fileInfo.part),
                number: member.fileInfo.number,
                height: member.videoMeta?.height,
                filenameResolution: member.fileInfo.resolution,
                size: member.size,
              };
            }),
          )
        : [];
      const suffixes = assignVersionSuffixes(candidates, occupiedKeys);
      const suffixedPlans = inspected.map((member, index) => {
        const suffix = suffixes[index];
        return suffix ? planMember(member, suffix) : plans[index];
      });
      const sharedNames = new Map<string, number[]>();
      for (const [index, plan] of versioned ? suffixedPlans.entries() : []) {
        const key = versionKey(playedPath(plan));
        sharedNames.set(key, [...(sharedNames.get(key) ?? []), index]);
      }
      for (const [key, indices] of sharedNames) {
        const occupied = occupiedKeys.has(key);
        if (indices.length < 2 && !occupied) continue;
        const versions = indices.map((index) => {
          const height = versionHeight(candidates[index]);
          const resolution = height ? `${height}p` : "resolution unknown";
          return `${path.basename(sourcePaths[index])} (${formatBytes(candidates[index].size)}, ${resolution})`;
        });
        if (occupied) versions.unshift("the version already in the library");
        const name = path.parse(playedPath(suffixedPlans[indices[0]])).name;
        throw new Error(
          `Versions of ${crawlerData.number} would share the name ${name}: ${versions.join(", ")}. ` +
            'Versions are told apart by what their file names add after the number, or by resolution: add a suffix where it is missing (for example "-4K" or "-LTX"), or remove the copy you don\'t need.',
        );
      }
      const outputPlans = [];
      for (const [index, member] of inspected.entries()) {
        outputPlans.push(
          await this.deps.fileOrganizer.resolveOutputPlan(suffixedPlans[index], member.fileInfo.filePath, {
            existingMetadataDir: path.dirname(member.fileInfo.filePath),
            subtitleSidecars: member.subtitleSidecars,
            inventory,
          }),
        );
        throwIfAborted(signal);
        this.setProgress(member.progress, 50);
      }
      const naming = await resolvePublicationNaming({
        layouts: outputPlans,
        policy: options.target,
        config: configuration,
        inventory,
      });
      const movieBaseName = path.basename(outputPlans[0].nfoPath, ".nfo");
      const preparedMembers: PreparedMovieMember[] = [];
      for (const [index, member] of inspected.entries()) {
        const outputPlan = outputPlans[index];
        preparedMembers.push({
          signalService: member.signalService,
          progress: member.progress,
          fileInfo: member.fileInfo,
          identity: member.identity,
          localState: member.localState,
          videoMeta: member.videoMeta,
          outputPlan,
          assetLayout: await resolvePublicationAssetLayout({
            layout: outputPlan,
            config: configuration,
            naming,
            crawlerData,
            movieBaseName,
            inventory,
          }),
          roots: member.roots,
          itemId: member.options.itemId ?? member.options.operationId ?? member.identity.fileId,
        });
      }
      return {
        status: "prepared",
        prepared: {
          inventory,
          movieId,
          assets,
          configuration,
          naming,
          crawlerData,
          translationError: translationError ? `Translation failed: ${translationError}` : undefined,
          aggregation,
          artifactPaths: plannedArtifactPaths(configuration, naming, preparedMembers),
          members: preparedMembers,
        },
      };
    } catch (error) {
      return isAbortError(error)
        ? this.skipped(members[0].identity, "Operation aborted")
        : this.failed(
            members[0].identity,
            members[0].fileInfo,
            toErrorMessage(error),
            pendingOutcomeOf(error, members[0].fileInfo.number),
          );
    }
  }

  async executePreparedFiles(prepared: PreparedMovieGroup, signal?: AbortSignal): Promise<ScrapeGroupResult> {
    if (!prepared.members.length) return { results: [] };
    const first = prepared.members[0];
    const { configuration, naming, aggregation } = prepared;
    const plan = first.outputPlan;
    const { fileInfo, signalService, progress } = first;
    const { postProcessAssets } = this.deps;
    const roots = [
      ...new Map(prepared.members.flatMap((member) => member.roots).map((root) => [root.id, root])).values(),
    ];
    let stagingDir: string | undefined;

    try {
      throwIfAborted(signal);
      const toRef = (absolutePath: string) => toRootFileRef(absolutePath, roots);
      const movieBaseName = path.basename(plan.nfoPath, ".nfo");
      const landscapeName = buildMovieAssetFileNames(movieBaseName, naming.assetNaming).landscape;
      const members = await Promise.all(
        prepared.members.map(async (member) => {
          const { sourceVideoPath: _sourceVideoPath, ...layout } = member.outputPlan;
          const [landscape] = await prepared.inventory.files(layout.metadataDir, (name) => name === landscapeName);
          return {
            source: toRef(member.fileInfo.filePath),
            layout,
            member,
            assetLayout: member.assetLayout,
            existingAssets: {
              landscape: landscape && path.join(layout.metadataDir, landscape.name),
              sceneImages: [],
              actorPhotos: [],
            },
          };
        }),
      );
      const participants = {
        movieId: prepared.movieId,
        members: members.map((member) => ({
          ...member,
          fileId: member.member.identity.fileId,
        })),
        assets: prepared.assets,
      };
      const directory = await createStagingDirectory(plan.metadataDir);
      stagingDir = directory;
      const metadataOutputDir = plan.metadataDir;
      const existingNfoPath = await findExistingNfoInInventory(prepared.inventory, plan.nfoPath, naming.nfoNaming);
      const landscape = members[0].existingAssets.landscape;
      // The record lies with the image: a version scraped into the movie's folder brings an NFO of its own, or none.
      let landscapeRecord: NfoLocalState["landscapeRecord"];
      if (landscape && existingNfoPath) {
        try {
          landscapeRecord = (await prepared.inventory.loadNfo(existingNfoPath))?.localState?.landscapeRecord;
        } catch (error) {
          this.deps.logger.warn(
            `Keeping ${landscape}: cannot read ownership from ${existingNfoPath}: ${toErrorMessage(error)}`,
          );
        }
      }
      let { videoMeta } = first;
      if (videoMeta && first.fileInfo.part) {
        const lengths = prepared.members.map((member) => member.videoMeta?.durationSeconds);
        // A movie split into parts is as long as all of them; with one unread, the length the site gives is used.
        const durationSeconds = lengths.reduce((sum, length) => sum && length && sum + length);
        videoMeta = { ...videoMeta, durationSeconds };
      }
      let crawlerData = prepared.crawlerData;
      if (!crawlerData.website) throw new Error("Scrape crawler website not initialized");
      signalService.showScrapeStep("download");
      if (configuration.personSync.downloadActorPhotos && crawlerData.actors.length > 0) {
        signalService.showLogText(`[${fileInfo.number}] Resolving actor profiles (${crawlerData.actors.length})...`);
      }
      const actorOutput = await prepareOutputCrawlerData({
        actorImageService: this.deps.actorImageService,
        actorSourceProvider: this.deps.actorSourceProvider,
        config: configuration,
        crawlerData,
        movieDir: stagingDir,
        sourceVideoPath: first.fileInfo.filePath,
        signal,
      });
      crawlerData = actorOutput.data ?? crawlerData;
      throwIfAborted(signal);
      this.setProgress(progress, 60);
      const downloaded = await downloadCrawlerAssets({
        config: configuration,
        naming,
        crawlerData,
        downloadManager: this.deps.downloadManager,
        fileInfo,
        imageAlternatives: aggregation.imageAlternatives,
        movieBaseName,
        outputDir: stagingDir,
        existingAssetDir: metadataOutputDir,
        inventory: prepared.inventory,
        sources: aggregation.sources,
        callbacks: { signal },
        onLog: (message) => signalService.showLogText(message),
        postProcessAssets: postProcessAssets
          ? (assets, resolvedCrawlerData) =>
              postProcessAssets({
                assets,
                configuration,
                crawlerData: resolvedCrawlerData,
                fileInfo,
                localState: first.localState,
                signal,
                signalService,
                videoMeta,
                landscape: {
                  cover: assets.thumb ?? assets.fanart,
                  current: landscape,
                  record: landscapeRecord,
                  stagedPath: async () => path.join(directory, landscapeName),
                },
              })
          : undefined,
      });
      crawlerData = downloaded.crawlerData;
      throwIfAborted(signal);
      this.setProgress(progress, 80);
      const publication = await prepareMovieArtifacts({
        inventory: prepared.inventory,
        roots,
        members: participants.members.map(({ member, ...rest }) => {
          const classification = classifyMovie(member.fileInfo, crawlerData, member.localState);
          const { assets: _assets, ...memberIdentity } = member.identity;
          return {
            ...rest,
            existingNfoPath: configuration.download.generateNfo ? undefined : existingNfoPath,
            scrape: {
              itemId: member.itemId,
              identity: memberIdentity,
              fileInfo: member.fileInfo,
              videoMeta: member.videoMeta,
              error: prepared.translationError,
              uncensoredAmbiguous:
                classification.uncensored &&
                !member.localState?.uncensoredChoice &&
                !classification.umr &&
                !classification.leak &&
                !isLikelyUncensoredNumber(crawlerData.number || member.fileInfo.number),
            },
          };
        }),
        retainedMovieAssets: retainedRegisteredFeatures(participants.members, participants.assets),
        stagingDir,
        downloadedAssets: downloaded.assets,
        actorPhotoPaths: actorOutput.actorPhotoPaths,
        naming,
        remoteData: crawlerData,
        writeNfo: async (assets, writeFile) =>
          await writePreparedNfo({
            assets,
            config: configuration,
            naming,
            crawlerData,
            enabled: configuration.download.generateNfo,
            fileInfo,
            localState: first.localState,
            nfoGenerator: this.deps.nfoGenerator,
            buildTags: this.deps.buildTags,
            nfoPath: plan.nfoPath,
            sources: aggregation.sources,
            videoMeta,
            writeFile,
          }),
      });
      throwIfAborted(signal);
      for (const member of prepared.members) this.setProgress(member.progress, 95);
      return {
        results: [],
        output: {
          ...publication,
          movieId: participants.movieId,
          scrape: {
            crawlerData,
            sources: aggregation.sources,
            nfo: publication.nfoPath ? toRootFileRef(publication.nfoPath, roots) : undefined,
          },
        },
        release: () => removeStagingDirectory(directory),
      };
    } catch (error) {
      if (stagingDir) {
        try {
          await removeStagingDirectory(stagingDir);
        } catch (cleanupError) {
          throw new AggregateError([error, cleanupError], "Scrape preparation and staging cleanup failed");
        }
      }
      return {
        results: prepared.members.map((member) => {
          this.setProgress(member.progress, 100);
          return isAbortError(error)
            ? this.skipped(member.identity, "Operation aborted")
            : this.failed(member.identity, member.fileInfo, toErrorMessage(error), {
                kind: "failed",
                number: member.fileInfo.number || undefined,
              });
        }),
      };
    }
  }

  private failed(
    identity: ScrapeIdentity,
    fileInfo: FileInfo,
    error: string,
    pending: ScrapePendingOutcome,
  ): FileScrapeFailure & { status: "failed" } {
    this.deps.logger.error(`Scrape failed for ${fileInfo.filePath}: ${error}`);
    const result = { ...identity, status: "failed" as const, error, pending };
    this.deps.signalService.showFailedInfo({ fileInfo, error });
    return result;
  }

  private skipped(identity: ScrapeIdentity, error: string): FileScrapeFailure & { status: "skipped" } {
    return { ...identity, status: "skipped" as const, error };
  }

  private setProgress(progress: FileScrapeProgress, percent: number): void {
    if (progress.onProgress) {
      progress.onProgress(percent);
      return;
    }
    reportItemProgress(this.deps.signalService, progress, percent);
  }
}
