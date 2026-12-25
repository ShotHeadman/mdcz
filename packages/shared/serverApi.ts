import type { BriefCheckResponse, BriefPlan, BriefPlanInput } from "./briefCatalog";
import type { Configuration, LlmConnectionSettingsInput } from "./config";
import type { LibraryEditJobDto, LibraryEditStartInput } from "./libraryEdit";
import type { MaintenanceActiveSessionSnapshot } from "./maintenanceTasks";
import type {
  MediaLibraryDto,
  MediaLibraryIdInput,
  MediaLibraryListResponse,
  MediaLibrarySettingsInput,
  MediaLibrarySourceInput,
  MediaLibraryStubProbeResponse,
  MediaLibraryUpdateInput,
} from "./mediaLibrary";
import type { RootFileRef } from "./mediaRef";
import type { NameMappingApplyInput, NameMappingSourcesResponse, StageNamesResponse } from "./nameMappings";
import type {
  PendingConfirmUncensoredInput,
  PendingDetailResponse,
  PendingIdInput,
  PendingIdsInput,
  PendingListResponse,
  PendingRetryInput,
  PendingRetryManyInput,
  PendingRetryManyResponse,
  PendingRetryResponse,
} from "./pending";
import type {
  ActivityListInput,
  ActivityListResponse,
  ActorSyncCancelInput,
  ActorSyncJobDto,
  ApiKeyCreateInput,
  ApiKeyCreateResponse,
  ApiKeyListResponse,
  AppEnsureWatermarkDirectoryResponse,
  AppPreviewPosterBadgesInput,
  AppPreviewPosterBadgesResponse,
  AuthChangePasswordInput,
  AuthLoginInput,
  AuthSessionDto,
  ConfigImportInput,
  ConfigPathInput,
  ConfigProfileCreateInput,
  ConfigProfileExportResponse,
  ConfigProfileImportInput,
  ConfigProfileImportResponse,
  ConfigProfileListResponse,
  ConfigProfileNameInput,
  ConfigProfileNameResponse,
  ConfigUpdateInput,
  CrawlerListSitesResponse,
  CrawlerProbeSiteConnectivityInput,
  FileActionInput,
  FileActionResponse,
  HealthResponse,
  IntegrationStatusResponse,
  LibraryAvailabilityInput,
  LibraryAvailabilityResponse,
  LibraryDeleteInput,
  LibraryDetailInput,
  LibraryDetailResponse,
  LibraryFileCheck,
  LibraryFileDetails,
  LibraryIgnoreHealthInput,
  LibraryListInput,
  LibraryListResponse,
  LibraryRelinkInput,
  LibraryRestoreIgnoredInput,
  LibrarySummaryInput,
  LibrarySummaryResponse,
  LlmTestInputDto,
  LlmTestResponse,
  LogListInput,
  LogListResponse,
  MaintenanceApplyInput,
  MaintenanceDiscardSessionInput,
  MaintenanceMutationAckDto,
  MaintenanceSessionInput,
  MaintenanceStartInput,
  MaintenanceUpdateDraftInput,
  MediaRootEnsurePathInput,
  MediaRootEnsurePathResponse,
  MediaRootListResponse,
  MediaServerTestInputDto,
  MediaServerTestResponse,
  NetworkCheckCookiesInput,
  NetworkCheckCookiesResponse,
  NfoReadInput,
  NfoReadResponse,
  NfoWriteInput,
  NfoWriteResponse,
  NotificationTestInputDto,
  OverviewSummaryResponse,
  PersistenceStatusDto,
  PersonSyncJobDto,
  PersonSyncStartInput,
  PosterCropSaveInput,
  PosterCropSessionResponse,
  RebuildLinkInput,
  RootBrowserInput,
  RootBrowserResponse,
  ScanCandidatesInput,
  ScanCandidatesResponse,
  ScanStartInput,
  ScanTaskDetailResponse,
  ScanTaskDto,
  ScanTaskIdInput,
  ScanTaskListResponse,
  ScrapeHistoryResponse,
  ScrapeLiveRunsInput,
  ScrapeLiveRunsResponse,
  ScrapeMutationAckDto,
  ScrapeRerunDirectoryInput,
  ScrapeResultDetailResponse,
  ScrapeResultIdInput,
  ScrapeRunSnapshotDto,
  ScrapeSnapshotInput,
  ScrapeStartInput,
  ScrapeTaskControlInput,
  ServerPathSuggestInput,
  ServerPathSuggestResponse,
  SetupCompleteInput,
  SetupStatusDto,
  SiteConnectivityProbeResponse,
  SystemAboutResponse,
  TaskEventListResponse,
  ToolCatalogResponse,
  ToolExecuteInput,
  ToolExecuteResponse,
  TranslateTestInputDto,
  TranslateTestResponse,
} from "./serverDtos";
import type { NamingPreviewItem } from "./types";

export interface ServerApiContract {
  auth: {
    setup(): Promise<AuthSessionDto>;
    login(input: AuthLoginInput): Promise<AuthSessionDto>;
    changePassword(input: AuthChangePasswordInput): Promise<{ success: true }>;
    status(): Promise<AuthSessionDto>;
  };
  app: {
    ensureWatermarkDirectory(): Promise<AppEnsureWatermarkDirectoryResponse>;
    previewPosterBadges(input: AppPreviewPosterBadgesInput): Promise<AppPreviewPosterBadgesResponse>;
  };
  brief: {
    plan(input: BriefPlanInput): Promise<BriefPlan>;
    check(input: LlmConnectionSettingsInput): Promise<BriefCheckResponse>;
  };
  browser: {
    list(input: RootBrowserInput): Promise<RootBrowserResponse>;
  };
  crawler: {
    listSites(): Promise<CrawlerListSitesResponse>;
    probeSiteConnectivity(input: CrawlerProbeSiteConnectivityInput): Promise<SiteConnectivityProbeResponse>;
  };
  network: {
    checkCookies(input?: NetworkCheckCookiesInput): Promise<NetworkCheckCookiesResponse>;
  };
  llm: {
    test(input: LlmTestInputDto): Promise<LlmTestResponse>;
  };
  mediaServer: {
    test(input: MediaServerTestInputDto): Promise<MediaServerTestResponse>;
  };
  translate: {
    test(input: TranslateTestInputDto): Promise<TranslateTestResponse>;
  };
  serverPaths: {
    suggest(input: ServerPathSuggestInput): Promise<ServerPathSuggestResponse>;
  };
  config: {
    defaults(): Promise<Configuration>;
    export(): Promise<string>;
    import(input: ConfigImportInput): Promise<Configuration>;
    read(): Promise<Configuration>;
    reset(input?: Exclude<ConfigPathInput, undefined>): Promise<Configuration>;
    update(input: ConfigUpdateInput): Promise<Configuration>;
    profiles: {
      list(): Promise<ConfigProfileListResponse>;
      create(input: ConfigProfileCreateInput): Promise<ConfigProfileNameResponse>;
      switch(input: ConfigProfileNameInput): Promise<Configuration>;
      delete(input: ConfigProfileNameInput): Promise<ConfigProfileNameResponse>;
      export(input: ConfigProfileNameInput): Promise<ConfigProfileExportResponse>;
      import(input: ConfigProfileImportInput): Promise<ConfigProfileImportResponse>;
    };
  };
  health: {
    read(): Promise<HealthResponse>;
  };
  system: {
    about(): Promise<SystemAboutResponse>;
  };
  logs: {
    list(input?: LogListInput): Promise<LogListResponse>;
    clearRuntime(): Promise<{ ok: true; cleared: number }>;
  };
  maintenance: {
    execute(input: MaintenanceApplyInput): Promise<MaintenanceMutationAckDto>;
    pause(input: MaintenanceSessionInput): Promise<MaintenanceMutationAckDto>;
    getActiveSession(): Promise<MaintenanceActiveSessionSnapshot | null>;
    updateDraft(input: MaintenanceUpdateDraftInput): Promise<MaintenanceMutationAckDto>;
    discardSession(input?: MaintenanceDiscardSessionInput): Promise<MaintenanceMutationAckDto>;
    resume(input: MaintenanceSessionInput): Promise<MaintenanceMutationAckDto>;
    start(input: MaintenanceStartInput): Promise<MaintenanceMutationAckDto>;
    stop(input: MaintenanceSessionInput): Promise<MaintenanceMutationAckDto>;
  };
  activity: {
    list(input?: ActivityListInput): Promise<ActivityListResponse>;
  };
  library: {
    edit: {
      start(input: LibraryEditStartInput): Promise<LibraryEditJobDto>;
      status(): Promise<LibraryEditJobDto | null>;
    };
    removeFile(input: import("./serverDtos").LibraryFileRemoveInput): Promise<{ success: true }>;
    availability(input: LibraryAvailabilityInput): Promise<LibraryAvailabilityResponse>;
    checkFiles(input: MediaLibraryIdInput): Promise<LibraryFileCheck>;
    fileCheck(input: MediaLibraryIdInput): Promise<LibraryFileCheck | null>;
    cancelFileCheck(input: MediaLibraryIdInput): Promise<LibraryFileCheck | null>;
    compare(input: LibraryDetailInput): Promise<LibraryFileDetails[]>;
    rebuildLink(input: RebuildLinkInput): Promise<{ success: true }>;
    list(input?: LibraryListInput): Promise<LibraryListResponse>;
    summary(input?: LibrarySummaryInput): Promise<LibrarySummaryResponse>;
    detail(input: LibraryDetailInput): Promise<LibraryDetailResponse>;
    refresh(input: LibraryDetailInput): Promise<LibraryDetailResponse>;
    rescan(input: LibraryDetailInput): Promise<ScanTaskDto>;
    relink(input: LibraryRelinkInput): Promise<LibraryDetailResponse & { skippedLinks: string[] }>;
    delete(input: LibraryDeleteInput): Promise<{ success: true }>;
    ignoreHealth(input: LibraryIgnoreHealthInput): Promise<{ success: true }>;
    restoreIgnored(input: LibraryRestoreIgnoredInput): Promise<{ success: true }>;
  };
  overview: {
    summary(): Promise<OverviewSummaryResponse>;
    removeRecentAcquisition(input: LibraryDetailInput): Promise<{ success: true }>;
  };
  libraries: {
    list(): Promise<MediaLibraryListResponse>;
    create(input: MediaLibrarySettingsInput): Promise<MediaLibraryDto>;
    update(input: MediaLibraryUpdateInput): Promise<MediaLibraryDto>;
    delete(input: MediaLibraryIdInput): Promise<{ success: true }>;
    previewNaming(input: MediaLibrarySettingsInput): Promise<{ items: NamingPreviewItem[] }>;
    probeStubs(input: MediaLibrarySourceInput): Promise<MediaLibraryStubProbeResponse>;
  };
  pending: {
    list(): Promise<PendingListResponse>;
    detail(input: PendingIdInput): Promise<PendingDetailResponse>;
    retry(input: PendingRetryInput): Promise<PendingRetryResponse>;
    retryMany(input: PendingRetryManyInput): Promise<PendingRetryManyResponse>;
    confirmUncensored(input: PendingConfirmUncensoredInput): Promise<{ success: true }>;
    ignore(input: PendingIdsInput): Promise<{ success: true }>;
    copyAsIs(input: PendingIdsInput): Promise<{ success: true }>;
  };
  apiKeys: {
    list(): Promise<ApiKeyListResponse>;
    create(input: ApiKeyCreateInput): Promise<ApiKeyCreateResponse>;
    delete(input: { id: string }): Promise<{ success: true }>;
  };
  notifications: {
    test(input: NotificationTestInputDto): Promise<{ success: true }>;
  };
  integrations: {
    status(): Promise<IntegrationStatusResponse>;
  };
  mediaRoots: {
    ensurePath(input: MediaRootEnsurePathInput): Promise<MediaRootEnsurePathResponse>;
    list(): Promise<MediaRootListResponse>;
  };
  persistence: {
    status(): Promise<PersistenceStatusDto>;
  };
  nameMappings: {
    sources(): Promise<NameMappingSourcesResponse>;
    stageNames(): Promise<StageNamesResponse>;
    /** Starts checking, online, the stage names of the library's actors not checked recently. */
    checkStageNames(): Promise<StageNamesResponse>;
    cancelStageNameCheck(): Promise<StageNamesResponse>;
    applyToLibrary(input: NameMappingApplyInput): Promise<LibraryEditJobDto | null>;
  };
  tools: {
    catalog(): Promise<ToolCatalogResponse>;
    execute(input: ToolExecuteInput): Promise<ToolExecuteResponse>;
    startPersonSync(input: PersonSyncStartInput): Promise<PersonSyncJobDto>;
    personSyncStatus(): Promise<PersonSyncJobDto | null>;
  };
  scans: {
    cancelCandidates(input: { scanId: string }): Promise<{ ok: true }>;
    candidates(input: ScanCandidatesInput): Promise<ScanCandidatesResponse>;
    detail(input: ScanTaskIdInput): Promise<ScanTaskDetailResponse>;
    events(input: ScanTaskIdInput): Promise<TaskEventListResponse>;
    list(): Promise<ScanTaskListResponse>;
    retry(input: ScanTaskIdInput): Promise<ScanTaskDto>;
    start(input: ScanStartInput): Promise<ScanTaskDto>;
  };
  scrape: {
    actorSyncStatus(): Promise<ActorSyncJobDto[]>;
    cancelActorSync(input: ActorSyncCancelInput): Promise<ScrapeMutationAckDto>;
    liveRuns(input: ScrapeLiveRunsInput): Promise<ScrapeLiveRunsResponse>;
    snapshot(input: ScrapeSnapshotInput): Promise<ScrapeRunSnapshotDto>;
    removeRecord(input: FileActionInput): Promise<FileActionResponse>;
    history(input?: ScrapeTaskControlInput): Promise<ScrapeHistoryResponse>;
    nfoRead(input: NfoReadInput): Promise<NfoReadResponse>;
    nfoWrite(input: NfoWriteInput): Promise<NfoWriteResponse>;
    posterCropSession(input: RootFileRef): Promise<PosterCropSessionResponse | null>;
    posterCropSave(input: PosterCropSaveInput): Promise<PosterCropSessionResponse>;
    pause(input: ScrapeTaskControlInput): Promise<ScrapeMutationAckDto>;
    result(input: ScrapeResultIdInput): Promise<ScrapeResultDetailResponse>;
    resume(input: ScrapeTaskControlInput): Promise<ScrapeMutationAckDto>;
    retry(input: ScrapeTaskControlInput): Promise<ScrapeMutationAckDto>;
    rerunDirectory(input: ScrapeRerunDirectoryInput): Promise<ScrapeMutationAckDto>;
    start(input: ScrapeStartInput): Promise<ScrapeMutationAckDto>;
    stop(input: ScrapeTaskControlInput): Promise<ScrapeMutationAckDto>;
  };
  setup: {
    complete(input: SetupCompleteInput): Promise<AuthSessionDto>;
    status(): Promise<SetupStatusDto>;
  };
}
