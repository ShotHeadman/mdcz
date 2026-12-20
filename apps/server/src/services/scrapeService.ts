import { randomUUID } from "node:crypto";
import type { ActorSourceProvider } from "@mdcz/runtime/actorSource";
import type { CrawlerProvider } from "@mdcz/runtime/crawler";
import { removeLibraryFile } from "@mdcz/runtime/library";
import { type ActorSyncFollowUp, notifyMediaServersOfPublish } from "@mdcz/runtime/mediaserver";
import type { NetworkClient } from "@mdcz/runtime/network";
import {
  type ActorImageService,
  type AggregationService,
  applyPosterTagBadgesIfNeeded,
  type createVideoProbe,
  DownloadManager,
  type ImageHostCooldownStore,
  NfoGenerator,
  PosterCropService,
  PosterWatermarkService,
  type PrepareScrapeItem,
  ScrapeRunner,
} from "@mdcz/runtime/scrape";
import { runtimeLoggerService } from "@mdcz/runtime/shared";
import type { LibraryTaskGate } from "@mdcz/runtime/tasks";
import type { TranslationMappingStore } from "@mdcz/runtime/translate";
import { NotFoundError, toErrorMessage } from "@mdcz/shared/error";
import type { RootFileRef } from "@mdcz/shared/mediaRef";
import type {
  FileActionInput,
  FileActionResponse,
  NfoReadInput,
  NfoReadResponse,
  NfoWriteInput,
  NfoWriteResponse,
  PosterCropSaveInput,
  PosterCropSessionResponse,
  ScrapeHistoryResponse,
  ScrapeLiveRunsResponse,
  ScrapeRerunDirectoryInput,
  ScrapeResultDetailResponse,
  ScrapeRunSnapshotDto,
  ScrapeStartInput,
  ScrapeTaskControlInput,
  TaskEventDto,
} from "@mdcz/shared/serverDtos";
import type { TaskEventBus } from "../taskEvents";
import type { ServerConfigService } from "./configService";
import type { MediaRootService } from "./mediaRootService";
import type { ServerPersistenceService } from "./persistenceService";
import { decorateTaskLog } from "./runtimeLogService";
import { ServerNfoAdapter, ServerPosterCropAdapter } from "./scrapeAdapters";
import type { StageNameChecker } from "./stageNameChecker";

export interface ScrapeServiceResources {
  networkClient: NetworkClient;
  crawlerProvider: CrawlerProvider;
  imageHostCooldownStore: ImageHostCooldownStore & { clear?: () => void; flush?: () => Promise<void> };
  actorImageService: ActorImageService;
  actorSourceProvider?: ActorSourceProvider;
  actorSync?: Pick<ActorSyncFollowUp, "collect" | "finish">;
  stageNames?: Pick<StageNameChecker, "checkPublished">;
  mappingStore?: TranslationMappingStore;
  taskGate: LibraryTaskGate;
  aggregationService?: Pick<AggregationService, "aggregate">;
  prepareScrapeItem?: PrepareScrapeItem;
  probeVideo?: ReturnType<typeof createVideoProbe>;
}

export class ScrapeService {
  /** Set by the automation service so new pending entries reach the next notification. */
  onPending?: (count: number) => void;
  private readonly nfoAdapter: ServerNfoAdapter;
  private readonly posterCropAdapter: ServerPosterCropAdapter;
  private readonly networkClient: NetworkClient;
  private readonly crawlerProvider: CrawlerProvider;
  private readonly imageHostCooldownStore: ImageHostCooldownStore & { clear?: () => void; flush?: () => Promise<void> };
  private readonly actorImageService: ActorImageService;
  private readonly actorSourceProvider?: ActorSourceProvider;
  private readonly actorSync?: ScrapeServiceResources["actorSync"];
  private readonly stageNames?: ScrapeServiceResources["stageNames"];
  private readonly mappingStore?: TranslationMappingStore;
  private readonly taskGate: LibraryTaskGate;
  private readonly aggregationService?: ScrapeServiceResources["aggregationService"];
  private readonly prepareScrapeItem?: PrepareScrapeItem;
  private readonly probeVideo?: ReturnType<typeof createVideoProbe>;
  private posterWatermarkService: PosterWatermarkService | null = null;
  private runnerInstance: ScrapeRunner | null = null;
  private runnerInitPromise: Promise<ScrapeRunner> | null = null;
  private scrapeInvalidationTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly announcedRunIds = new Set<string>();
  private closed = false;

  constructor(
    private readonly persistence: ServerPersistenceService,
    private readonly mediaRoots: MediaRootService,
    private readonly config: ServerConfigService,
    private readonly taskEvents: TaskEventBus,
    resources: ScrapeServiceResources,
  ) {
    this.networkClient = resources.networkClient;
    this.crawlerProvider = resources.crawlerProvider;
    this.imageHostCooldownStore = resources.imageHostCooldownStore;
    this.actorImageService = resources.actorImageService;
    this.actorSourceProvider = resources.actorSourceProvider;
    this.actorSync = resources.actorSync;
    this.stageNames = resources.stageNames;
    this.mappingStore = resources.mappingStore;
    this.taskGate = resources.taskGate;
    this.aggregationService = resources.aggregationService;
    this.prepareScrapeItem = resources.prepareScrapeItem;
    this.probeVideo = resources.probeVideo;
    const nfoGenerator = new NfoGenerator();
    this.nfoAdapter = new ServerNfoAdapter(this.mediaRoots, this.config, nfoGenerator, this.persistence);
    this.posterCropAdapter = new ServerPosterCropAdapter(
      this.mediaRoots,
      this.config,
      new PosterCropService(
        new DownloadManager(this.networkClient, { imageHostCooldownStore: this.imageHostCooldownStore }),
      ),
      this.persistence,
      nfoGenerator,
    );
  }

  private async runner(): Promise<ScrapeRunner> {
    if (this.closed) throw new Error("Scrape queue is closing");
    if (this.runnerInstance) return this.runnerInstance;
    this.runnerInitPromise ??= (async () => {
      const state = await this.persistence.initialize();
      if (this.closed) throw new Error("Scrape queue is closing");
      this.posterWatermarkService ??= new PosterWatermarkService({ dataDir: this.config.runtimePaths.dataDir });
      const posterWatermarkService = this.posterWatermarkService;
      this.runnerInstance = new ScrapeRunner({
        persistence: {
          scrapeRuns: state.repositories.scrapeRuns,
          library: state.repositories.library,
          libraries: state.repositories.mediaLibraries,
          pending: state.repositories.pending,
          mediaRoots: this.mediaRoots,
          downloaders: state.repositories.downloaders,
        },
        onPublished: ({ runId, directories, actors, configuration }) => {
          void notifyMediaServersOfPublish(
            this.networkClient,
            configuration,
            directories,
            runtimeLoggerService.getLogger("MediaServerNotify"),
          );
          this.actorSync?.collect(runId, { actors, directories }, configuration);
          // A new name may be a performer's new stage name, so its check runs while the scrape goes on.
          this.stageNames
            ?.checkPublished(actors)
            .catch((error) =>
              runtimeLoggerService
                .getLogger("StageNames")
                .warn(`Could not queue stage name checks: ${toErrorMessage(error)}`),
            );
        },
        onPending: (count) => {
          this.onPending?.(count);
          this.taskEvents.invalidate("pending");
        },
        recordSiteResults: (number, results) => state.repositories.siteResults.record(number, results),
        getConfiguration: async () => await this.config.get(),
        networkClient: this.networkClient,
        crawlerProvider: this.crawlerProvider,
        imageHostCooldownStore: this.imageHostCooldownStore,
        actorImageService: this.actorImageService,
        actorSourceProvider: this.actorSourceProvider,
        mappingStore: this.mappingStore,
        taskGate: this.taskGate,
        aggregationService: this.aggregationService,
        prepareScrapeItem: this.prepareScrapeItem,
        probeVideo: this.probeVideo,
        postProcessAssets: async ({
          assets,
          configuration,
          crawlerData,
          fileInfo,
          localState,
          signal,
          signalService,
          videoMeta,
        }) =>
          await applyPosterTagBadgesIfNeeded({
            assets,
            config: configuration,
            crawlerData,
            dataDir: this.config.runtimePaths.dataDir,
            fileInfo,
            localState,
            logger: runtimeLoggerService.getLogger("ScrapeRunner"),
            signal,
            signalService,
            videoMeta,
            watermarkService: posterWatermarkService,
          }),
        platform: "server",
        logger: runtimeLoggerService.getLogger("ScrapeRunner"),
        onCommitted: (runId, result) => {
          this.addEvent(
            runId,
            result.status === "success" ? "item-success" : result.status === "skipped" ? "item-skipped" : "item-failed",
            result.status === "success"
              ? `Generated NFO: ${result.nfo?.relativePath ?? "not generated"}`
              : result.error
                ? `${result.relativePath}: ${result.error}`
                : result.relativePath,
            result.fileId,
          );
        },
        onInvalidate: (runs) => {
          for (const {
            snapshot: { task },
          } of runs) {
            if (task.status !== "running" || this.announcedRunIds.has(task.id)) continue;
            this.announcedRunIds.add(task.id);
            this.taskEvents.lifecycle({
              id: task.id,
              kind: "scrape",
              rootId: task.rootId,
              rootDisplayName: task.rootDisplayName,
              status: task.status,
              startedAt: task.startedAt,
              completedAt: task.completedAt,
              error: task.error,
            });
          }
          this.scheduleScrapeInvalidation();
        },
        onTerminal: async (run, snapshot) => {
          this.announcedRunIds.delete(run.id);
          void this.actorSync
            ?.finish(run.id)
            .catch((error) =>
              runtimeLoggerService
                .getLogger("ActorSync")
                .error(`Actor sync after scrape failed: ${toErrorMessage(error)}`),
            );
          const summary = (await this.persistence.getState()).repositories.scrapeRuns.summary(run);
          const terminalStatus = summary?.disposition ?? snapshot.task.status;
          this.addEvent(
            run.id,
            terminalStatus,
            terminalStatus === "completed"
              ? `Scrape completed. Succeeded: ${summary?.successCount ?? 0}, Failed: ${summary?.failedCount ?? 0}`
              : `Scrape failed. Succeeded: ${summary?.successCount ?? 0}, Failed: ${summary?.failedCount ?? 0}, Skipped: ${summary?.skippedCount ?? 0}`,
          );
          this.taskEvents.lifecycle({
            id: run.id,
            kind: "scrape",
            rootId: run.rootId,
            rootDisplayName: snapshot.task.rootDisplayName,
            status: terminalStatus,
            startedAt: snapshot.task.startedAt,
            completedAt: snapshot.task.completedAt,
            error: snapshot.task.error,
            counts: {
              success: summary?.successCount ?? 0,
              failed: summary?.failedCount ?? 0,
              skipped: summary?.skippedCount ?? 0,
            },
          });
          this.taskEvents.invalidate("scrape-history", "pending");
        },
        onError: async (runId, error) => {
          runtimeLoggerService.getLogger(`scrape:${runId}`).error(`Scrape execution failed: ${toErrorMessage(error)}`);
        },
      });
      return this.runnerInstance;
    })().finally(() => {
      this.runnerInitPromise = null;
    });
    return await this.runnerInitPromise;
  }

  async start(input: ScrapeStartInput): Promise<ScrapeRunSnapshotDto> {
    const runner = await this.runner();
    const result = await runner.start(input);
    this.addEvent(result.taskId, "queued", "Scrape task queued");
    return result.snapshot;
  }

  async liveRuns(): Promise<ScrapeLiveRunsResponse> {
    return await (await this.runner()).liveRuns();
  }

  async history(input?: ScrapeTaskControlInput): Promise<ScrapeHistoryResponse> {
    return await (await this.runner()).history(input);
  }

  async snapshot(input: ScrapeTaskControlInput): Promise<ScrapeRunSnapshotDto> {
    const snapshot = await (await this.runner()).getSnapshot(input.taskId);
    if (!snapshot) throw new NotFoundError(`Scrape run not found: ${input.taskId}`);
    return snapshot;
  }

  async result(id: string): Promise<ScrapeResultDetailResponse> {
    return await (await this.runner()).result(id);
  }

  async stop(input: ScrapeTaskControlInput): Promise<string> {
    await (await this.runner()).stop(input.taskId);
    return input.taskId;
  }

  async pause(input: ScrapeTaskControlInput): Promise<string> {
    await (await this.runner()).pause(input.taskId);
    this.addEvent(input.taskId, "paused", "Scrape task paused");
    return input.taskId;
  }

  async resume(input: ScrapeTaskControlInput): Promise<string> {
    await (await this.runner()).resume(input.taskId);
    this.addEvent(input.taskId, "queued", "Scrape task queued");
    return input.taskId;
  }

  async retry(input: ScrapeTaskControlInput): Promise<ScrapeRunSnapshotDto> {
    const runner = await this.runner();
    const result = await runner.retry(input.taskId, input.itemIds);
    this.addEvent(result.taskId, "queued", "Scrape retry queued");
    return result.snapshot;
  }

  async rerunDirectory(input: ScrapeRerunDirectoryInput): Promise<ScrapeRunSnapshotDto> {
    const runner = await this.runner();
    const result = await runner.rerunDirectory(input.taskId);
    this.addEvent(result.taskId, "queued", "Directory rescan queued");
    return result.snapshot;
  }

  async nfoRead(input: NfoReadInput): Promise<NfoReadResponse> {
    return await this.nfoAdapter.read(input);
  }

  async nfoWrite(input: NfoWriteInput): Promise<NfoWriteResponse> {
    return await this.nfoAdapter.write(input);
  }

  async posterCropSession(video: RootFileRef): Promise<PosterCropSessionResponse | null> {
    return await this.posterCropAdapter.session(video);
  }

  async posterCropSave(input: PosterCropSaveInput): Promise<PosterCropSessionResponse> {
    return await this.posterCropAdapter.save(input);
  }

  async removeRecord(input: FileActionInput): Promise<FileActionResponse> {
    const [target] = await this.mediaRoots.canonicalizeFileRefs([input]);
    if (!target) throw new Error("File ref is required");
    const state = await this.persistence.getState();
    const entry = await state.repositories.library.getEntry(target.rootId, target.relativePath);
    const file = entry.files.find(
      (candidate) => candidate.rootId === target.rootId && candidate.rootRelativePath === target.relativePath,
    );
    if (!file) throw new NotFoundError(`Library file not found: ${target.rootId}:${target.relativePath}`);
    await removeLibraryFile({
      fileId: file.id,
      entry,
      resolveRoot: (id) => this.mediaRoots.get(id),
      remove: (fileId) => state.repositories.library.removeFile(fileId),
    });
    this.taskEvents.invalidate("scrape-history");
    return { ok: true, ...target };
  }

  async close(): Promise<void> {
    if (this.scrapeInvalidationTimer) {
      clearTimeout(this.scrapeInvalidationTimer);
      this.scrapeInvalidationTimer = null;
    }
    this.closed = true;
    await this.runnerInitPromise?.catch(() => undefined);
    await this.runnerInstance?.shutdown();
  }

  private addEvent(runId: string, type: string, message: string, itemId?: string): TaskEventDto {
    const createdAt = new Date();
    const event: TaskEventDto = {
      id: randomUUID(),
      taskId: runId,
      type,
      message,
      createdAt: createdAt.toISOString(),
    };
    if (this.runnerInstance) {
      this.runnerInstance.recordLog(runId, {
        level: type.includes("failed") ? "error" : "info",
        message,
        itemId: itemId ?? null,
        timestamp: createdAt,
      });
    }
    this.taskEvents.log(decorateTaskLog(event));
    return event;
  }

  private scheduleScrapeInvalidation(): void {
    if (this.scrapeInvalidationTimer) return;
    this.scrapeInvalidationTimer = setTimeout(() => {
      this.scrapeInvalidationTimer = null;
      this.taskEvents.invalidate("scrape-live");
    }, 250);
  }
}
