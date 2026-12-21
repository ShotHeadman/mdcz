import type { ActorSourceProvider } from "@mdcz/runtime/actorSource";
import type { PersistentCooldownStore } from "@mdcz/runtime/cooldown";
import type { CrawlerProvider } from "@mdcz/runtime/crawler";
import { MaintenanceRuntime, type MaintenanceRuntimeDependencies } from "@mdcz/runtime/maintenance";
import type { NetworkClient } from "@mdcz/runtime/network";
import {
  type ActorImageService,
  applyPosterTagBadgesIfNeeded,
  DownloadManager,
  FileOrganizer,
  NfoGenerator,
  type SiteResultSink,
  TranslateService,
  updateLandscapeImage,
} from "@mdcz/runtime/scrape";
import { runtimeLoggerService } from "@mdcz/runtime/shared";
import type { TranslationMappingStore } from "@mdcz/runtime/translate";
import type { ServerConfigService } from "./services/configService";

export interface ServerMaintenanceRuntimeDependencies {
  config: ServerConfigService;
  prepareScrapeItem?: MaintenanceRuntimeDependencies["prepareScrapeItem"];
  networkClient: NetworkClient;
  crawlerProvider: CrawlerProvider;
  imageHostCooldownStore: PersistentCooldownStore;
  actorImageService: ActorImageService;
  actorSourceProvider: ActorSourceProvider;
  mappingStore?: TranslationMappingStore;
  recordSiteResults: SiteResultSink;
  loadSiteResults: MaintenanceRuntimeDependencies["loadSiteResults"];
  findNamingPolicy: MaintenanceRuntimeDependencies["findNamingPolicy"];
}

export const createServerMaintenanceRuntime = (deps: ServerMaintenanceRuntimeDependencies): MaintenanceRuntime => {
  const logger = runtimeLoggerService.getLogger("maintenance");
  return new MaintenanceRuntime({
    actorImageService: deps.actorImageService,
    actorSourceProvider: deps.actorSourceProvider,
    crawlerProvider: deps.crawlerProvider,
    recordSiteResults: deps.recordSiteResults,
    loadSiteResults: deps.loadSiteResults,
    logger,
    prepareScrapeItem: deps.prepareScrapeItem,
    config: deps.config,
    findNamingPolicy: deps.findNamingPolicy,
    downloadManager: new DownloadManager(deps.networkClient, {
      imageHostCooldownStore: deps.imageHostCooldownStore,
      logger,
    }),
    fileOrganizer: new FileOrganizer(),
    nfoGenerator: new NfoGenerator(),
    postProcessAssets: async ({ configuration, ...input }) => {
      const output = { ...input, config: configuration, dataDir: deps.config.runtimePaths.dataDir, logger };
      return await updateLandscapeImage({ ...output, assets: await applyPosterTagBadgesIfNeeded(output) });
    },
    signalService: {
      setProgress: () => undefined,
      showLogText: () => undefined,
    },
    translateService: new TranslateService(deps.networkClient, { logger, mappingStore: deps.mappingStore }),
  });
};
