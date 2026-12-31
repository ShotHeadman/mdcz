import { existsSync } from "node:fs";
import path from "node:path";
import type { ActorSourceProvider } from "@mdcz/runtime/actorSource";
import { resolveSiteProxyUrl, siteNetworkKey } from "@mdcz/runtime/config";
import { PersistentCooldownStore } from "@mdcz/runtime/cooldown";
import { CrawlerProvider, FetchGateway } from "@mdcz/runtime/crawler";
import {
  findNamingPolicy,
  MediaLibraryService,
  PendingService,
  resolveLibraryDirectWrite,
} from "@mdcz/runtime/library";
import type { MaintenanceRuntime } from "@mdcz/runtime/maintenance";
import { ActorSyncFollowUp, PersonSyncLock } from "@mdcz/runtime/mediaserver";
import { type CookieResolver, NetworkClient } from "@mdcz/runtime/network";
import { publicationPolicy } from "@mdcz/runtime/publication";
import {
  ActorImageService,
  applyScrapeNetworkPolicy,
  createVideoProbe,
  type PrepareScrapeItem,
} from "@mdcz/runtime/scrape";
import { runtimeLoggerService } from "@mdcz/runtime/shared";
import { LibraryTaskConflictError, LibraryTaskGate } from "@mdcz/runtime/tasks";
import type { FileTranslationMappingStore } from "@mdcz/runtime/translate";
import { formatValidationError, NotFoundError } from "@mdcz/shared/error";
import {
  automationRecentInputSchema,
  automationScrapeStartInputSchema,
  cloudDriveNotifySchema,
} from "@mdcz/shared/serverDtos";
import { type CreateFastifyContextOptions, fastifyTRPCPlugin } from "@trpc/server/adapters/fastify";
import Fastify, { type FastifyInstance } from "fastify";
import sharp from "sharp";
import { createServerActorSourceProvider, serverActorImageCacheRoot } from "./actorSourceFactory";
import { getBearerToken } from "./http/auth";
import { applyCorsHeaders } from "./http/cors";
import { createHealthPayload } from "./http/health";
import { registerLibraryAssets } from "./http/libraryAssets";
import { writeTaskEventsStream } from "./http/sse";
import { defaultWebStaticDir, registerStaticWeb } from "./http/staticWeb";
import { createServerMaintenanceRuntime } from "./maintenanceRuntimeFactory";
import { appRouter } from "./routers";
import type { ServerServices } from "./services";
import { ActivityService } from "./services/activityService";
import { AuthenticationError, AuthService } from "./services/authService";
import { AutomationService } from "./services/automationService";
import { BriefService } from "./services/briefService";
import { BrowserService } from "./services/browserService";
import { ServerConfigService } from "./services/configService";
import { LibraryEditService } from "./services/libraryEditService";
import { LibraryScanService } from "./services/libraryScanService";
import { LibraryService } from "./services/libraryService";
import { LibraryWatchService } from "./services/libraryWatchService";
import { MaintenanceService } from "./services/maintenanceService";
import { MediaRootService } from "./services/mediaRootService";
import { NameMappingService } from "./services/nameMappingService";
import { ServerPersistenceService } from "./services/persistenceService";
import { PersonSyncService } from "./services/personSyncService";
import { PublicationFollowUp } from "./services/publicationFollowUp";
import { QbittorrentService } from "./services/qbittorrentService";
import { RuntimeActionService } from "./services/runtimeActionService";
import { RuntimeLogService } from "./services/runtimeLogService";
import { ScanQueueService } from "./services/scanQueueService";
import { ScrapeService, type ScrapeServiceResources } from "./services/scrapeService";
import { ServerPathService } from "./services/serverPathService";
import { StageNameChecker } from "./services/stageNameChecker";
import { SystemService } from "./services/systemService";
import { ToolsService } from "./services/toolsService";
import { createTaskEventBus } from "./taskEvents";
import { createServerTranslationMappingStore } from "./translationMappingStore";

export interface ServerResourceOverrides {
  networkClient?: NetworkClient;
  fetchGateway?: FetchGateway;
  crawlerProvider?: CrawlerProvider;
  imageHostCooldownStore?: PersistentCooldownStore;
  actorImageService?: ActorImageService;
  actorSourceProvider?: ActorSourceProvider;
  avjohoCookieResolver?: CookieResolver;
  mappingStore?: FileTranslationMappingStore;
  aggregationService?: ScrapeServiceResources["aggregationService"];
  prepareScrapeItem?: PrepareScrapeItem;
  mediaInfoWasmPath?: string;
  maintenanceRuntime?: MaintenanceRuntime;
}

export interface BuildServerOptions {
  services?: Partial<ServerServices>;
  resources?: ServerResourceOverrides;
  webStaticDir?: string | false;
  /**
   * The library watcher, qBittorrent polling and outbound notifications. Desktop turns them off: it quits with its
   * window and does not launch at login, and an imported server profile must not start polling or messaging.
   */
  backgroundAutomation?: boolean;
}

export interface ServerApp {
  fastify: FastifyInstance;
  services: ServerServices;
  /** A scrape (running or paused), an analysing or applying maintenance session, a scan, a library scan adding movies, a batch edit or a person sync. */
  taskRunning: () => boolean;
}

export const buildServer = (options: BuildServerOptions = {}): ServerApp => {
  const config = options.services?.config ?? new ServerConfigService();
  const persistence = options.services?.persistence ?? new ServerPersistenceService(config.runtimePaths);
  const taskEvents = options.services?.taskEvents ?? createTaskEventBus();
  persistence.onLibraryChange = () => taskEvents.invalidateSoon("library");
  const mediaRoots = options.services?.mediaRoots ?? new MediaRootService(persistence);
  const runtimeLogs = options.services?.runtimeLogs ?? new RuntimeLogService(1000, taskEvents);
  const libraries =
    options.services?.libraries ??
    new MediaLibraryService(
      async () => (await persistence.getState()).repositories.mediaLibraries,
      mediaRoots,
      async () => await config.get(),
    );
  config.onDiagnostic((event) => {
    runtimeLogs
      .getLogger("config")
      .warn(`Configuration ${event.kind} for profile ${event.profileName}: ${event.message}`);
  });
  runtimeLoggerService.setFactory((name) => runtimeLogs.getLogger(name));
  const publicationPolicyHooks = {
    stagingRoot: () => path.join(config.runtimePaths.dataDir, "staging"),
    resolveTarget: async (targetPath: string) => resolveLibraryDirectWrite(await libraries.list(), targetPath),
  };
  publicationPolicy.configure(publicationPolicyHooks);
  // libvips keeps cached WebP inputs open, and Windows refuses to rename or delete an open file, failing publication.
  sharp.cache({ files: 0 });
  const mappingStore = options.resources?.mappingStore ?? createServerTranslationMappingStore();
  const networkClient =
    options.resources?.networkClient ??
    new NetworkClient({
      getProxyUrl: (site) => resolveSiteProxyUrl(config.getComputed(), site),
      getTimeoutMs: () => config.getComputed().networkTimeoutMs,
      getRetryCount: () => config.getComputed().networkRetryCount,
    });
  // Connection checks and manual syncs can run before the first scrape.
  let mediaServerHosts = new Set<string>();
  config.onChange(({ configuration }) => {
    mediaServerHosts = applyScrapeNetworkPolicy(networkClient, configuration, mediaServerHosts);
  });
  const fetchGateway = options.resources?.fetchGateway ?? new FetchGateway(networkClient);
  const crawlerProvider =
    options.resources?.crawlerProvider ??
    new CrawlerProvider({
      fetchGateway,
      siteRequestConfigRegistrar: networkClient,
      getSiteNetworkKey: (site) => siteNetworkKey(config.getComputed(), site),
    });
  const imageHostCooldownStore =
    options.resources?.imageHostCooldownStore ??
    new PersistentCooldownStore({
      filePath: path.join(config.runtimePaths.dataDir, "image-host-cooldowns.json"),
      logger: runtimeLoggerService.getLogger("ImageHostCooldownStore"),
    });
  const actorImageService =
    options.resources?.actorImageService ??
    new ActorImageService({
      cacheRoot: serverActorImageCacheRoot(config),
      logger: runtimeLoggerService.getLogger("ActorImageService"),
      networkClient,
    });
  const actorSourceProvider =
    options.resources?.actorSourceProvider ??
    createServerActorSourceProvider(
      networkClient,
      actorImageService,
      async () => (await persistence.getState()).repositories.library,
      options.resources?.avjohoCookieResolver,
    );
  const stageNames = new StageNameChecker({
    filePath: path.join(config.runtimePaths.dataDir, "actor-stage-names.json"),
    actorSources: actorSourceProvider,
    configuration: async () => await config.get(),
    logger: runtimeLoggerService.getLogger("StageNames"),
    onChange: () => taskEvents.invalidate("stage-names"),
  });
  const taskGate = new LibraryTaskGate();
  const personSyncLock = new PersonSyncLock();
  const actorSync =
    options.services?.actorSync ??
    new ActorSyncFollowUp({
      networkClient,
      actorSourceProvider,
      logger: runtimeLoggerService.getLogger("ActorSync"),
      lock: personSyncLock,
      onChange: (job) => taskEvents.actorSync(job),
    });
  const followUp = new PublicationFollowUp({ networkClient, actorSync, stageNames });
  const probeVideo = createVideoProbe(options.resources?.mediaInfoWasmPath);
  const scrape =
    options.services?.scrape ??
    new ScrapeService(persistence, mediaRoots, config, taskEvents, {
      networkClient,
      crawlerProvider,
      imageHostCooldownStore,
      actorImageService,
      actorSourceProvider,
      followUp,
      mappingStore,
      taskGate,
      aggregationService: options.resources?.aggregationService,
      prepareScrapeItem: options.resources?.prepareScrapeItem,
      probeVideo,
    });
  const library =
    options.services?.library ?? new LibraryService(persistence, mediaRoots, libraries, () => config.get(), probeVideo);
  const maintenanceRuntime =
    options.resources?.maintenanceRuntime ??
    createServerMaintenanceRuntime({
      config,
      prepareScrapeItem: options.resources?.prepareScrapeItem,
      networkClient,
      crawlerProvider,
      imageHostCooldownStore,
      actorImageService,
      actorSourceProvider,
      mappingStore,
      recordSiteResults: async (number, results) =>
        (await persistence.getState()).repositories.siteResults.record(number, results),
      loadSiteResults: async (number) => (await persistence.getState()).repositories.siteResults.list(number),
      findNamingPolicy: async (hostPath) => findNamingPolicy(await libraries.list(), hostPath),
    });
  const maintenance =
    options.services?.maintenance ??
    new MaintenanceService(persistence, mediaRoots, taskEvents, maintenanceRuntime, taskGate, followUp, library);
  const libraryScan =
    options.services?.libraryScan ??
    new LibraryScanService(persistence, mediaRoots, libraries, maintenanceRuntime, taskGate, taskEvents);
  const scans = options.services?.scans ?? new ScanQueueService(persistence, mediaRoots, taskEvents, config);
  const system = options.services?.system ?? new SystemService();
  const notePending = (count: number) => {
    automation.notePending(count);
    taskEvents.invalidate("pending");
  };
  const libraryWatch =
    options.services?.libraryWatch ??
    new LibraryWatchService({
      config,
      libraries,
      mediaRoots,
      scrape,
      maintenance,
      persistence,
      logger: runtimeLogs.getLogger("LibraryWatch"),
      onPending: notePending,
    });
  const activity = options.services?.activity ?? new ActivityService({ libraries, scans, scrape, maintenance });
  const automation: AutomationService =
    options.services?.automation ??
    new AutomationService({
      activity,
      scrape,
      config,
      libraries,
      libraryWatch,
      mediaRoots,
      persistence,
      taskEvents,
      logger: runtimeLogs.getLogger("Automation"),
    });
  scrape.onPending = (count) => automation.notePending(count);
  const pending =
    options.services?.pending ??
    new PendingService({
      repositories: async () => (await persistence.getState()).repositories,
      mediaRoots,
      startScrape: async (input) => ({ taskId: (await scrape.start(input)).task.id }),
      unfinishedFiles: () => scrape.unfinishedFiles(),
      getConfiguration: async () => await config.get(),
      updateConfiguration: async (patch) => await config.update(patch),
      maintenanceRuntime,
      onChanged: () => taskEvents.invalidate("pending"),
      onPublished: ({ directories, configuration }) => void followUp.published({ directories, configuration }),
    });
  const libraryEdit =
    options.services?.libraryEdit ??
    new LibraryEditService(config, persistence, mediaRoots, taskEvents, taskGate, followUp);
  const services: ServerServices = {
    activity,
    actorSync,
    brief: options.services?.brief ?? new BriefService(config, libraries, library, networkClient),
    automation,
    auth: options.services?.auth ?? new AuthService(config.runtimePaths, persistence),
    browser: options.services?.browser ?? new BrowserService(mediaRoots),
    config,
    libraries,
    libraryWatch,
    library,
    libraryEdit,
    libraryScan,
    maintenance,
    mediaRoots,
    nameMappings:
      options.services?.nameMappings ?? new NameMappingService(persistence, mappingStore, libraryEdit, stageNames),
    persistence,
    personSync:
      options.services?.personSync ??
      new PersonSyncService(config, taskEvents, { networkClient, actorSourceProvider, lock: personSyncLock }),
    runtimeLogs,
    runtimeActions:
      options.services?.runtimeActions ?? new RuntimeActionService(config, networkClient, crawlerProvider),
    pending,
    qbittorrent:
      options.services?.qbittorrent ??
      new QbittorrentService({
        config,
        automation,
        libraries,
        persistence,
        logger: runtimeLogs.getLogger("qBittorrent"),
      }),
    scans,
    scrape,
    serverPaths: options.services?.serverPaths ?? new ServerPathService(mediaRoots, config, libraries),
    system,
    taskEvents,
    tools:
      options.services?.tools ??
      new ToolsService(config, mediaRoots, scrape, persistence, {
        networkClient,
        crawlerProvider,
        imageHostCooldownStore,
        followUp,
      }),
  };
  const fastify = Fastify({
    logger: false,
    // Task requests list their files, which outgrows Fastify's 1 MiB in large libraries. A limit stays because bodies
    // are read into memory before the login is checked.
    bodyLimit: 32 * 1024 * 1024,
  });
  // Plain HTTP routes (automation callbacks, asset and event streams) throw AuthenticationError; a rejected
  // credential is 401, not the 500 a bare Error would produce. tRPC formats its own errors.
  fastify.setErrorHandler((error, _request, reply) => {
    if (error instanceof AuthenticationError) {
      return reply.code(401).send({ statusCode: 401, error: "Unauthorized", message: error.message });
    }
    if (error instanceof NotFoundError) {
      return reply.code(404).send({ statusCode: 404, error: "Not Found", message: error.message });
    }
    if (error instanceof LibraryTaskConflictError) {
      return reply.code(409).send({ statusCode: 409, error: "Conflict", message: error.message });
    }
    const validationMessage = formatValidationError(error);
    if (validationMessage) {
      return reply.code(400).send({ statusCode: 400, error: "Bad Request", message: validationMessage });
    }
    reply.send(error);
  });
  const shutdownController = new AbortController();

  fastify.addHook("onReady", async () => {
    await services.persistence.initialize();
    await services.config.load();
    // Settings that moved into libraries reach them before the configuration is saved without them. Saving the active
    // profile comes last: until then it still holds the settings, so an interrupted start converts again.
    const legacy = services.config.takeLegacyConversion();
    if (legacy) {
      await services.libraries.adoptLegacyConfiguration(legacy);
      await services.config.removeLibraryNamingFromInactiveProfiles();
      await services.config.save(await services.config.get());
    }
    await services.scans.recoverInterrupted();
    await services.auth.status();
    if (options.backgroundAutomation === false) return;
    await services.libraryWatch.start();
    services.automation.start();
    services.qbittorrent.start();
  });

  fastify.addHook("preClose", async () => {
    shutdownController.abort();
  });

  let closed = false;
  fastify.addHook("onClose", async () => {
    if (closed) return;
    closed = true;
    publicationPolicy.reset(publicationPolicyHooks);
    services.automation.close();
    services.actorSync.close();
    // An in-flight poll submits through library watch, so it ends first.
    const results = await Promise.allSettled([services.qbittorrent.close()]);
    results.push(...(await Promise.allSettled([services.libraryWatch.close()])));
    results.push(
      ...(await Promise.allSettled([
        services.scans.close(),
        services.scrape.close(),
        services.maintenance.close(),
        services.libraryScan.close(),
      ])),
    );
    results.push(...(await Promise.allSettled([stageNames.close()])));
    results.push(...(await Promise.allSettled([imageHostCooldownStore.flush()])));
    results.push(...(await Promise.allSettled([services.persistence.close()])));
    const errors = results.flatMap((result) => (result.status === "rejected" ? [result.reason] : []));
    if (errors.length) throw new AggregateError(errors, "Server shutdown failed");
  });

  fastify.addHook("onRequest", async (request, reply) => {
    applyCorsHeaders(request, reply);
    if (request.method === "OPTIONS") {
      return reply.code(204).send();
    }
  });

  const webStaticDir =
    options.webStaticDir === false ? null : path.resolve(options.webStaticDir ?? defaultWebStaticDir());
  const hasStaticWeb = Boolean(webStaticDir && existsSync(path.join(webStaticDir, "index.html")));
  if (!hasStaticWeb) {
    fastify.get("/", async () => createHealthPayload());
  }
  fastify.get("/health", async () => createHealthPayload());
  fastify.get("/ready", async (_request, reply) => {
    if (shutdownController.signal.aborted || !services.persistence.initialized) {
      return reply.code(503).send({ status: "unavailable" });
    }
    try {
      const { database } = await services.persistence.getState();
      database.sqlite.prepare("SELECT count(*) FROM media_roots").get();
      return { status: "ready" };
    } catch (error) {
      runtimeLogs.getLogger("readiness").error(String(error));
      return reply.code(503).send({ status: "unavailable" });
    }
  });

  fastify.get("/api/automation/library/recent", async (request) => {
    await services.auth.assertAuthenticated(getBearerToken(request));
    const input = automationRecentInputSchema.parse(request.query);
    return await services.automation.recent(input);
  });

  fastify.get("/api/automation/webhooks/status", async (request) => {
    await services.auth.assertAuthenticated(getBearerToken(request));
    return await services.automation.deliveryStatus();
  });

  fastify.post("/api/automation/scrape/start", async (request) => {
    await services.auth.assertAuthenticated(getBearerToken(request));
    // Downloaders pass the path as a query parameter (see the qBittorrent command); scripts may send JSON.
    const input = automationScrapeStartInputSchema.parse({
      ...(request.query as object),
      ...(request.body && typeof request.body === "object" ? request.body : {}),
    });
    return await services.automation.scrapeStart(input);
  });

  // CloudDrive2's file system watcher. Answered at once, so scanning a FUSE subtree never stalls CloudDrive.
  fastify.post("/api/webhooks/clouddrive", async (request, reply) => {
    await services.auth.assertAuthenticated(getBearerToken(request));
    services.libraryWatch.submitCloudDriveChanges(cloudDriveNotifySchema.parse(request.body).data);
    return reply.code(204).send();
  });

  fastify.register(fastifyTRPCPlugin, {
    prefix: "/trpc",
    trpcOptions: {
      router: appRouter,
      allowMethodOverride: true,
      createContext: ({ req }: CreateFastifyContextOptions) => ({
        services,
        token: getBearerToken(req),
        clientAddress: req.ip,
      }),
    },
  });

  fastify.get("/events/tasks", async (request, reply) => {
    await services.auth.assertAuthenticated(getBearerToken(request));
    reply.hijack();
    await writeTaskEventsStream(
      services,
      reply.raw,
      request.headers.origin,
      request.headers.host,
      shutdownController.signal,
    );
  });

  registerLibraryAssets(fastify, services);

  if (hasStaticWeb && webStaticDir) {
    registerStaticWeb(fastify, webStaticDir);
  }

  return {
    fastify,
    services,
    taskRunning: () => taskGate.busy || services.scans.busy || services.personSync.busy,
  };
};
