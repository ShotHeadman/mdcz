import { z } from "zod";
import {
  BAIDU_SERVICE_OPTIONS,
  type Configuration,
  type DeepPartial,
  downloadSchema,
  llmConnectionSchema,
  mirrorUrlSchema,
  type notificationsSchema,
} from "./config";
import { directorySourceSchema, directoryTaskScopeSchema } from "./directoryTasks";
import { TRANSLATION_TARGET_OPTIONS, TranslateEngine, Website } from "./enums";
import { libraryEditJobSchema } from "./libraryEdit";
import { LIBRARY_SORT_FIELDS, LIBRARY_SORT_ORDERS } from "./libraryPagination";

export type { LibraryEditJobDto, LibraryEditStartInput } from "./libraryEdit";
export { libraryEditStartInputSchema } from "./libraryEdit";

import { assetRefSchema, type RootFileRef, rootFileRefSchema } from "./mediaRef";
import { normalizedCropRegionSchema } from "./posterCrop";
import { FAILURE_REASONS, siteHealthSchema } from "./siteResults";
import type { MediaCandidate, VideoDetails } from "./types";

export const maintenancePresetIdSchema = z.enum([
  "import_local",
  "refresh_metadata",
  "remerge",
  "local_organize",
  "rebuild_all",
]);

export const mediaRootAvailabilitySchema = z.object({
  available: z.boolean(),
  checkedAt: z.string(),
  error: z.string().nullable(),
});

export type MediaRootAvailabilityDto = z.infer<typeof mediaRootAvailabilitySchema>;

export const mediaRootSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  hostPath: z.string(),
  availability: mediaRootAvailabilitySchema.optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type MediaRootDto = z.infer<typeof mediaRootSchema>;

export const mediaRootListResponseSchema = z.object({
  roots: z.array(mediaRootSchema),
});

export type MediaRootListResponse = z.infer<typeof mediaRootListResponseSchema>;

export const mediaRootEnsurePathInputSchema = z.object({
  displayName: z.string().trim().min(1).optional(),
  hostPath: z.string().trim().min(1),
});

export type MediaRootEnsurePathInput = z.infer<typeof mediaRootEnsurePathInputSchema>;

export const mediaRootEnsurePathResponseSchema = mediaRootSchema.extend({
  relativeDirectory: z.string(),
});

export type MediaRootEnsurePathResponse = z.infer<typeof mediaRootEnsurePathResponseSchema>;

export const rootBrowserInputSchema = z.object({
  rootId: z.string().trim().min(1),
  relativePath: z.string().optional().default(""),
});

export type RootBrowserInput = z.input<typeof rootBrowserInputSchema>;

export type { RootFileRef } from "./mediaRef";

export const rootBrowserEntrySchema = z.object({
  type: z.enum(["directory", "file"]),
  name: z.string(),
  relativePath: z.string(),
  size: z.number().optional(),
  lastModified: z.string().nullable(),
  classification: z.enum(["video", "non-video"]).optional(),
});

export type RootBrowserEntryDto = z.infer<typeof rootBrowserEntrySchema>;

export const rootBrowserResponseSchema = z.object({
  root: mediaRootSchema,
  relativePath: z.string(),
  entries: z.array(rootBrowserEntrySchema),
});

export type RootBrowserResponse = z.infer<typeof rootBrowserResponseSchema>;

export const serverPathIntentSchema = z.enum(["settings", "workbench-scan", "workbench-output", "media-root"]);

export const serverPathSuggestInputSchema = z.object({
  path: z.string().optional().default(""),
  kind: z.literal("directory").optional().default("directory"),
  intent: serverPathIntentSchema.optional(),
});

export type ServerPathSuggestInput = z.input<typeof serverPathSuggestInputSchema>;

export const serverPathSuggestionEntrySchema = z.object({
  type: z.literal("directory"),
  name: z.string(),
  label: z.string(),
  path: z.string(),
});

export type ServerPathSuggestionEntryDto = z.infer<typeof serverPathSuggestionEntrySchema>;

export const serverPathSuggestResponseSchema = z.object({
  path: z.string(),
  parentPath: z.string(),
  exists: z.boolean(),
  accessible: z.boolean(),
  entries: z.array(serverPathSuggestionEntrySchema),
  error: z.string().optional(),
});

export type ServerPathSuggestResponse = z.infer<typeof serverPathSuggestResponseSchema>;

export const taskKindSchema = z.enum(["scan", "scrape", "maintenance"]);

export const scanStatusSchema = z.enum(["queued", "running", "completed", "failed", "paused", "stopping"]);

export const taskStatusSchema = z.enum([
  "queued",
  "discovering",
  "running",
  "paused",
  "stopping",
  "completed",
  "failed",
  "stopped",
  "interrupted",
]);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

export const crawlerDataSchema = z.object({
  title: z.string(),
  original_title: z.string().optional(),
  title_zh: z.string().optional(),
  number: z.string(),
  actors: z.array(z.string()),
  actor_profiles: z
    .array(
      z.object({
        name: z.string(),
        aliases: z.array(z.string()).optional(),
        gender: z.string().optional(),
        birth_date: z.string().optional(),
        birth_place: z.string().optional(),
        blood_type: z.string().optional(),
        description: z.string().optional(),
        photo_url: z.string().optional(),
        height_cm: z.number().optional(),
        bust_cm: z.number().optional(),
        waist_cm: z.number().optional(),
        hip_cm: z.number().optional(),
        cup_size: z.string().optional(),
      }),
    )
    .optional(),
  genres: z.array(z.string()),
  content_type: z.string().optional(),
  studio: z.string().optional(),
  director: z.string().optional(),
  publisher: z.string().optional(),
  series: z.string().optional(),
  plot: z.string().optional(),
  plot_zh: z.string().optional(),
  release_date: z.string().optional(),
  durationSeconds: z.number().optional(),
  rating: z.number().optional(),
  thumb_url: z.string().optional(),
  poster_url: z.string().optional(),
  fanart_url: z.string().optional(),
  thumb_source_url: z.string().optional(),
  poster_source_url: z.string().optional(),
  fanart_source_url: z.string().optional(),
  trailer_source_url: z.string().optional(),
  scene_images: z.array(z.string()),
  trailer_url: z.string().optional(),
  website: z.nativeEnum(Website).optional(),
});

export type CrawlerDataDto = z.infer<typeof crawlerDataSchema>;

export const scanTaskSchema = z.object({
  id: z.string(),
  kind: taskKindSchema,
  rootId: z.string(),
  rootDisplayName: z.string(),
  status: scanStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  videoCount: z.number(),
  directoryCount: z.number(),
  error: z.string().nullable(),
  videos: z.array(z.string()).optional(),
  continuity: z.enum(["live", "final", "interrupted"]).optional(),
});

export type ScanTaskDto = z.infer<typeof scanTaskSchema>;

export const scrapeRunTaskSchema = z.object({
  id: z.string(),
  kind: z.literal("scrape"),
  rootId: z.string(),
  rootDisplayName: z.string(),
  status: taskStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  totalItems: z.number().int().nonnegative().nullable(),
  successCount: z.number().int().nonnegative(),
  failedCount: z.number().int().nonnegative(),
  skippedCount: z.number().int().nonnegative(),
  error: z.string().nullable(),
  revision: z.number().int().nonnegative(),
  continuity: z.enum(["live", "final", "interrupted"]),
  previousTaskId: z.string().nullable(),
  /** The library the run publishes into; re-scrapes of its items go there too. */
  libraryId: z.string().nullable(),
});

export const scanTaskListResponseSchema = z.object({
  tasks: z.array(scanTaskSchema),
});

export type ScanTaskListResponse = z.infer<typeof scanTaskListResponseSchema>;

export const scanTaskIdInputSchema = z.object({
  taskId: z.string().trim().min(1),
});

export type ScanTaskIdInput = z.infer<typeof scanTaskIdInputSchema>;

export const scanStartInputSchema = z.object({
  rootId: z.string().trim().min(1),
});

export type ScanStartInput = z.infer<typeof scanStartInputSchema>;

export const cancelCandidatesInputSchema = z.object({ scanId: z.string().min(1) });

export const scanCandidatesInputSchema = z.object({
  libraryId: z.string().trim().min(1).optional(),
  scanId: z.string().min(1).optional(),
  recursive: z.boolean(),
  excludeDirPaths: z.array(z.string().trim().min(1)).optional(),
  scanDir: z.string().trim().min(1),
  supportedExtensions: z.array(z.string().trim().min(1)).optional(),
});

export type ScanCandidatesInput = z.infer<typeof scanCandidatesInputSchema>;

export interface ScanCandidatesResponse {
  warnings: { count: number; paths: string[] };
  candidates: MediaCandidate[];
}

export const scrapeFileRefSchema = rootFileRefSchema;

export type ScrapeFileRefDto = RootFileRef;

export const scrapeStartInputSchema = z.union([
  z.object({ executionMode: z.literal("batch"), libraryId: z.string().trim().min(1), source: directorySourceSchema }),
  z.object({
    executionMode: z.enum(["batch", "single"]),
    libraryId: z.string().trim().min(1),
    refs: z.array(scrapeFileRefSchema).min(1),
    manualUrl: z.string().trim().min(1).optional(),
    /** Replaces the number parsed from the file name. */
    number: z.string().trim().min(1).optional(),
    /** Search by number even where an NFO pins a detail page, and drop that pin. */
    unpin: z.boolean().optional(),
  }),
]);

export type ScrapeStartInput = z.output<typeof scrapeStartInputSchema>;

export const scrapeTaskControlInputSchema = z.object({
  taskId: z.string().trim().min(1),
  itemIds: z.array(z.string().trim().min(1)).min(1).optional(),
});

export type ScrapeTaskControlInput = z.infer<typeof scrapeTaskControlInputSchema>;

export const scrapeRerunDirectoryInputSchema = z.object({ taskId: z.string().trim().min(1) });
export type ScrapeRerunDirectoryInput = z.infer<typeof scrapeRerunDirectoryInputSchema>;

export const scrapeResultIdInputSchema = z.object({
  id: z.string().trim().min(1),
});

export type ScrapeResultIdInput = z.infer<typeof scrapeResultIdInputSchema>;

/** Poster editing addresses the video file, so maintenance items without a scrape result can be cropped too. */
export const posterCropSaveInputSchema = rootFileRefSchema.extend({
  crop: normalizedCropRegionSchema,
});

export type PosterCropSaveInput = z.infer<typeof posterCropSaveInputSchema>;

export const posterCropSessionResponseSchema = z.object({
  rootId: z.string().trim().min(1),
  /** Set when the source is a file in the root; otherwise `sourceUrl` names a remote image the browser loads. */
  sourceRelativePath: z.string().trim().min(1).optional(),
  sourceUrl: z.string().trim().min(1).optional(),
  targetRelativePath: z.string().trim().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  initialCrop: normalizedCropRegionSchema,
  revision: z.string().optional(),
});

export type PosterCropSessionResponse = z.infer<typeof posterCropSessionResponseSchema>;

export const nfoReadInputSchema = z.object({
  rootId: z.string().trim().min(1),
  relativePath: z.string().trim().min(1),
  videoRelativePath: z.string().trim().min(1).optional(),
});

export type NfoReadInput = z.infer<typeof nfoReadInputSchema>;

export const nfoWriteInputSchema = nfoReadInputSchema.extend({
  data: crawlerDataSchema.extend({ rating: z.number().positive().max(5).optional() }),
  changedFields: z.array(crawlerDataSchema.omit({ original_title: true }).keyof()),
});

export type NfoWriteInput = z.infer<typeof nfoWriteInputSchema>;

export const taskEventSchema = z.object({
  id: z.string(),
  taskId: z.string(),
  type: z.string(),
  message: z.string(),
  createdAt: z.string(),
});

export type TaskEventDto = z.infer<typeof taskEventSchema>;

export const scanTaskDetailResponseSchema = z.object({
  task: scanTaskSchema,
  events: z.array(taskEventSchema),
});

export type ScanTaskDetailResponse = z.infer<typeof scanTaskDetailResponseSchema>;

export const taskEventListResponseSchema = z.object({
  events: z.array(taskEventSchema),
});

export type TaskEventListResponse = z.infer<typeof taskEventListResponseSchema>;

export const scrapeResultSchema = z.object({
  id: z.string(),
  taskId: z.string(),
  rootId: z.string(),
  rootDisplayName: z.string(),
  outputRootId: z.string().nullable().optional(),
  relativePath: z.string(),
  fileName: z.string(),
  status: z.enum(["pending", "processing", "success", "failed", "skipped"]),
  error: z.string().nullable(),
  crawlerData: crawlerDataSchema.nullable(),
  nfoRootId: z.string().nullable(),
  nfoRelativePath: z.string().nullable(),
  outputRelativePath: z.string().nullable(),
  assets: z.array(assetRefSchema),
  manualUrl: z.string().nullable(),
  persistenceState: z.enum(["terminal", "interrupted"]).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type ScrapeResultDto = z.infer<typeof scrapeResultSchema>;

/**
 * A live item belongs to an in-process scrape run.  Unlike ScrapeResultDto it
 * is not persisted history: its `id` is the stable manifest item id and it
 * can therefore describe pending and processing work as well as a committed
 * terminal outcome.
 */
export const scrapeRunStageSchema = z.enum([
  "discovering",
  "prepare",
  "rest",
  "execute",
  "search",
  "download",
  "completed",
]);

export type ScrapeRunStage = z.infer<typeof scrapeRunStageSchema>;

export const scrapeLiveItemSchema = z.object({
  id: z.string(),
  existingVersions: z.number().int().positive().optional(),
  /** The published file has since been removed from the library. */
  removed: z.boolean().optional(),
  resultId: z.string().nullable(),
  rootId: z.string(),
  relativePath: z.string(),
  fileName: z.string(),
  status: z.enum(["pending", "processing", "success", "failed", "skipped"]),
  error: z.string().nullable(),
  crawlerData: crawlerDataSchema.nullable(),
  nfoRootId: z.string().nullable(),
  nfoRelativePath: z.string().nullable(),
  outputRootId: z.string().nullable(),
  outputRelativePath: z.string().nullable(),
  assets: z.array(assetRefSchema),
  manualUrl: z.string().nullable(),
  /** The run's revision at which the item last changed. */
  revision: z.number().int().nonnegative(),
});

export type ScrapeLiveItemDto = z.infer<typeof scrapeLiveItemSchema>;

export const scrapeResultDetailResponseSchema = z.object({
  result: scrapeResultSchema,
});

export type ScrapeResultDetailResponse = z.infer<typeof scrapeResultDetailResponseSchema>;

export const scrapeHistoryRunSchema = z.object({
  id: z.string(),
  rootId: z.string(),
  rootDisplayName: z.string(),
  libraryId: z.string().nullable(),
  requestedOutputRootId: z.string().nullable(),
  outputRootId: z.string().nullable(),
  executionMode: z.enum(["single", "batch"]),
  disposition: z.enum(["completed", "failed", "stopped", "interrupted"]),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  successCount: z.number().int().nonnegative(),
  failedCount: z.number().int().nonnegative(),
  skippedCount: z.number().int().nonnegative(),
  totalBytes: z.number().nonnegative(),
  error: z.string().nullable(),
});

export type ScrapeHistoryRunDto = z.infer<typeof scrapeHistoryRunSchema>;

export const scrapeHistoryResponseSchema = z.object({
  runs: z.array(scrapeHistoryRunSchema),
  results: z.array(scrapeResultSchema),
});

export type ScrapeHistoryResponse = z.infer<typeof scrapeHistoryResponseSchema>;

export const nfoReadResponseSchema = z.object({
  rootId: z.string(),
  relativePath: z.string(),
  effectiveRelativePath: z.string(),
  exists: z.boolean(),
  data: crawlerDataSchema.nullable(),
});

export type NfoReadResponse = z.infer<typeof nfoReadResponseSchema>;

export const nfoWriteResponseSchema = z.object({
  rootId: z.string(),
  relativePath: z.string(),
  effectiveRelativePath: z.string(),
  data: crawlerDataSchema,
});

export type NfoWriteResponse = z.infer<typeof nfoWriteResponseSchema>;

export const fileActionInputSchema = z.object({
  rootId: z.string().trim().min(1),
  relativePath: z.string().trim().min(1),
});

export type FileActionInput = z.infer<typeof fileActionInputSchema>;

export const fileActionResponseSchema = z.object({
  ok: z.boolean(),
  rootId: z.string(),
  relativePath: z.string(),
});

export type FileActionResponse = z.infer<typeof fileActionResponseSchema>;

export const maintenanceSessionInputSchema = z.object({
  sessionId: z.string().trim().min(1),
});

export type MaintenanceSessionInput = z.infer<typeof maintenanceSessionInputSchema>;

export const maintenanceUpdateDraftInputSchema = maintenanceSessionInputSchema.extend({
  previewId: z.string().min(1),
  fieldSelections: z.record(z.string(), z.enum(["old", "new"])),
});
export type MaintenanceUpdateDraftInput = z.infer<typeof maintenanceUpdateDraftInputSchema>;

export const maintenanceDiscardSessionInputSchema = z.object({ sessionId: z.string().min(1).optional() }).optional();
export type MaintenanceDiscardSessionInput = z.infer<typeof maintenanceDiscardSessionInputSchema>;

export const maintenanceMutationAckSchema = z.object({ sessionId: z.string() });
export type MaintenanceMutationAckDto = z.infer<typeof maintenanceMutationAckSchema>;

export const maintenanceApplyInputSchema = maintenanceSessionInputSchema.extend({
  previewIds: z.array(z.string().trim().min(1)).optional(),
  selections: z
    .array(
      z.object({
        previewId: z.string().trim().min(1),
        fieldSelections: z.record(z.string(), z.enum(["old", "new"])).optional(),
      }),
    )
    .optional(),
});

export type MaintenanceApplyInput = z.infer<typeof maintenanceApplyInputSchema>;

export const logEntrySchema = taskEventSchema.extend({
  source: z.enum(["task", "runtime"]),
  level: z.enum(["OK", "WARN", "ERR", "REQ", "INFO"]).optional(),
});

export type LogEntryDto = z.infer<typeof logEntrySchema>;

export const logListInputSchema = z
  .object({
    kind: z.enum(["all", "task", "runtime"]).optional(),
    taskIds: z.array(z.string().trim().min(1)).optional(),
  })
  .nullish();

export type LogListInput = z.infer<typeof logListInputSchema>;

export const logListResponseSchema = z.object({
  logs: z.array(logEntrySchema),
});

export type LogListResponse = z.infer<typeof logListResponseSchema>;

export const scrapeRunSnapshotSchema = z.object({
  task: scrapeRunTaskSchema,
  progress: z.object({
    percent: z.number().min(0).max(100).nullable(),
    completedItems: z.number().int().nonnegative(),
    totalItems: z.number().int().nonnegative().nullable(),
  }),
  directorySource: directoryTaskScopeSchema.nullable(),
  discovery: z
    .object({
      directories: z.number(),
      candidates: z.number(),
      skipped: z.number(),
      inLibrary: z.number().optional(),
      elapsedMs: z.number(),
      currentPath: z.string().nullable(),
      warnings: z.array(z.string()),
    })
    .nullable(),
  items: z.array(scrapeLiveItemSchema),
  latestStage: z
    .object({
      stage: scrapeRunStageSchema,
      relativePath: z.string().nullable(),
    })
    .nullable(),
  /** The library state the published items show. */
  libraryRevision: z.number().int().nonnegative(),
});

export type ScrapeRunSnapshotDto = z.infer<typeof scrapeRunSnapshotSchema>;

export const scrapeSnapshotInputSchema = z.object({
  taskId: z.string().trim().min(1),
  /** What the page holds of the run; only the items that changed since are answered. */
  known: z
    .object({ revision: z.number().int().nonnegative(), libraryRevision: z.number().int().nonnegative() })
    .optional(),
});

export type ScrapeSnapshotInput = z.infer<typeof scrapeSnapshotInputSchema>;

/** An object even when the page holds no run: a query sent as POST can't carry a missing input. */
export const scrapeLiveRunsInputSchema = z.object({ held: scrapeSnapshotInputSchema.optional() });

export type ScrapeLiveRunsInput = z.infer<typeof scrapeLiveRunsInputSchema>;

export const scrapeLiveRunsResponseSchema = z.object({
  runs: z.array(scrapeRunSnapshotSchema),
});

export type ScrapeLiveRunsResponse = z.infer<typeof scrapeLiveRunsResponseSchema>;

export const scrapeMutationAckSchema = z.object({
  runId: z.string(),
});

export type ScrapeMutationAckDto = z.infer<typeof scrapeMutationAckSchema>;

export const personSyncStartInputSchema = z.object({
  server: z.enum(["emby", "jellyfin"]),
  kind: z.enum(["info", "photo"]),
  mode: z.enum(["all", "missing"]),
});

export type PersonSyncStartInput = z.infer<typeof personSyncStartInputSchema>;

export const personSyncJobSchema = personSyncStartInputSchema.extend({
  id: z.string(),
  status: z.enum(["running", "completed", "failed"]),
  current: z.number().int(),
  total: z.number().int(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  result: z.object({ processedCount: z.number(), failedCount: z.number(), skippedCount: z.number() }).nullable(),
  error: z.string().nullable(),
});

export type PersonSyncJobDto = z.infer<typeof personSyncJobSchema>;

/** The actor sync that follows a scrape run; counts are actors times servers. */
export const actorSyncJobSchema = z.object({
  runId: z.string(),
  servers: z.array(z.enum(["emby", "jellyfin"])),
  status: z.enum(["queued", "waiting", "syncing", "completed", "cancelled"]),
  total: z.number().int(),
  found: z.number().int(),
  synced: z.number().int(),
  failed: z.number().int(),
  notFound: z.number().int(),
  /** Servers on which none of the actors missing at the first check appeared before the deadline. */
  scanMissed: z.array(z.enum(["emby", "jellyfin"])),
});

export type ActorSyncJobDto = z.infer<typeof actorSyncJobSchema>;

export const actorSyncCancelInputSchema = z.object({ runId: z.string().trim().min(1) });

export type ActorSyncCancelInput = z.infer<typeof actorSyncCancelInputSchema>;

export const taskNotificationSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("invalidate"),
    resources: z.array(
      z.enum(["ready", "activity", "scrape-live", "maintenance", "pending", "library", "stage-names"]),
    ),
  }),
  z.object({ kind: z.literal("log"), log: logEntrySchema }),
  z.object({ kind: z.literal("library-edit"), job: libraryEditJobSchema }),
  z.object({ kind: z.literal("person-sync"), job: personSyncJobSchema }),
  z.object({ kind: z.literal("actor-sync"), job: actorSyncJobSchema }),
]);

export type TaskNotificationDto = z.infer<typeof taskNotificationSchema>;

export const libraryEntrySchema = z.object({
  id: z.string(),
  mediaIdentity: z.string().nullable(),
  displayFileId: z.string(),
  size: z.number(),
  title: z.string().nullable(),
  number: z.string().nullable(),
  actors: z.array(z.string()),
  crawlerData: crawlerDataSchema.nullable(),
  thumbnailPath: z.string().nullable(),
  thumbnailRootId: z.string().nullable().optional(),
  createdAt: z.string(),
  lastRefreshedAt: z.string().nullable(),
  hiddenFromRecentAt: z.string().nullable(),
  available: z.enum(["available", "partial", "unavailable", "unchecked"]),
  fileRefs: z.array(
    z.object({
      id: z.string(),
      rootId: z.string(),
      rootDisplayName: z.string(),
      relativePath: z.string(),
      fileName: z.string(),
      directory: z.string(),
      size: z.number(),
      modifiedAt: z.string().nullable(),
      lastKnownPath: z.string().nullable(),
      partNumber: z.number().int().positive().nullable(),
      partSuffix: z.string().nullable(),
      resolution: z.string().nullable(),
      available: z.boolean().nullable(),
      availabilityError: z.string().nullable(),
    }),
  ),
  assets: z.array(
    z.object({
      id: z.string(),
      fileId: z.string().nullable(),
      kind: z.string(),
      uri: z.string(),
      rootId: z.string().nullable(),
      relativePath: z.string().nullable(),
    }),
  ),
});

export type LibraryEntryDto = z.infer<typeof libraryEntrySchema>;

export interface LibraryFileDetails {
  fileId: string;
  size?: number;
  video?: VideoDetails;
  error?: string;
}

export const LIBRARY_HEALTH_ISSUES = [
  "missingPoster",
  "missingBackdrop",
  "missingSynopsis",
  "noNfo",
  "duplicate",
] as const;
export const libraryHealthIssueSchema = z.enum(LIBRARY_HEALTH_ISSUES);
export type LibraryHealthIssue = z.infer<typeof libraryHealthIssueSchema>;

/** Compares a library's folder with its records: adds the movies only the folder has, and checks the recorded files. */
export interface LibraryScan {
  status: "running" | "cancelled" | "completed" | "failed";
  current: number;
  total: number;
  checkedAt?: number;
  error?: string;
  /** How many movies this scan added or gave new files. */
  added?: number;
  /** How many movies have no NFO, so they are left for a scrape. */
  unscraped?: number;
  /** Movies that could not be added. */
  rejected?: { path: string; error: string }[];
  /** What the scan could not read, so movies there are left out of its counts. Only the first few are named. */
  inaccessible?: { count: number; paths: string[] };
  problems: {
    movieId: string;
    fileId: string;
    repairableLinkId?: string;
    path: string;
    reason:
      | "missingFile"
      | "missingLink"
      | "wrongTarget"
      | "conflict"
      | "unregistered"
      | "inaccessible"
      | "customTarget";
  }[];
}

export const rebuildLinkInputSchema = z.object({
  libraryId: z.string().trim().min(1),
  fileId: z.string().trim().min(1),
  linkId: z.string().trim().min(1),
});
export type RebuildLinkInput = z.infer<typeof rebuildLinkInputSchema>;

/** Narrows a listing or a summary to one library, and within it to one issue or one actor, studio or tag. */
const libraryScopeFields = {
  libraryId: z.string().trim().min(1).optional(),
  multiVersion: z.boolean().optional(),
  health: libraryHealthIssueSchema.optional(),
  /** The movies whose ignored issues still apply, in place of one issue. */
  ignored: z.boolean().optional(),
  actor: z.string().trim().min(1).optional(),
  studio: z.string().trim().min(1).optional(),
  tag: z.string().trim().min(1).optional(),
};

export const librarySortFieldSchema = z.enum(LIBRARY_SORT_FIELDS);
export const librarySortOrderSchema = z.enum(LIBRARY_SORT_ORDERS);

export const libraryListInputSchema = z
  .object({
    cursor: z.string().trim().min(1).max(2048).optional(),
    query: z.string().optional(),
    rootId: z.string().optional(),
    limit: z.number().int().min(1).max(500).optional(),
    sortBy: librarySortFieldSchema.optional(),
    sortOrder: librarySortOrderSchema.optional(),
    ...libraryScopeFields,
  })
  .optional();

export type LibraryListInput = z.infer<typeof libraryListInputSchema>;

export const librarySummaryInputSchema = z.object({ libraryId: libraryScopeFields.libraryId }).optional();
export type LibrarySummaryInput = z.infer<typeof librarySummaryInputSchema>;

const libraryFacetSchema = z.array(z.object({ name: z.string(), count: z.number().int() }));

export const librarySummaryResponseSchema = z.object({
  total: z.number().int(),
  multiVersion: z.number().int(),
  resourceTotal: z.number().int(),
  missing: z.partialRecord(libraryHealthIssueSchema.exclude(["duplicate"]), z.number().int()),
  issues: z.record(libraryHealthIssueSchema, z.number().int()),
  ignored: z.number().int(),
  facets: z.object({ actors: libraryFacetSchema, studios: libraryFacetSchema, tags: libraryFacetSchema }),
});
export type LibrarySummaryResponse = z.infer<typeof librarySummaryResponseSchema>;

/** Restoring and ignoring act on what the list shows, so they take the list's scope and search. */
export const libraryRestoreIgnoredInputSchema = z
  .object({ ...libraryScopeFields, query: z.string().optional() })
  .omit({ health: true, ignored: true });
export type LibraryRestoreIgnoredInput = z.infer<typeof libraryRestoreIgnoredInputSchema>;

export const libraryIgnoreHealthInputSchema = libraryRestoreIgnoredInputSchema.extend({
  health: libraryHealthIssueSchema,
});
export type LibraryIgnoreHealthInput = z.infer<typeof libraryIgnoreHealthInputSchema>;

/** Presets that move files organize them into the library's output with its templates. */
export const maintenanceStartInputSchema = z.union([
  z.object({ rerunSessionId: z.string().min(1) }),
  z.object({
    source: directorySourceSchema,
    libraryId: z.string().trim().min(1).optional(),
    presetId: maintenancePresetIdSchema,
  }),
  z.object({
    refs: z.array(scrapeFileRefSchema).min(1),
    libraryId: z.string().trim().min(1).optional(),
    presetId: maintenancePresetIdSchema,
  }),
  /** Every movie the library lists with this issue. */
  z.object({ libraryFilter: libraryIgnoreHealthInputSchema, presetId: maintenancePresetIdSchema }),
]);

export type MaintenanceStartInput = z.infer<typeof maintenanceStartInputSchema>;

export const libraryDetailInputSchema = z.object({
  id: z.string().trim().min(1),
});

export type LibraryDetailInput = z.infer<typeof libraryDetailInputSchema>;

export const libraryDeleteInputSchema = z.object({ ids: z.array(z.string().trim().min(1)).min(1) });

export type LibraryDeleteInput = z.infer<typeof libraryDeleteInputSchema>;

export const libraryRelinkInputSchema = z.object({
  fileId: z.string().trim().min(1),
  rootId: z.string().trim().min(1),
  relativePath: z.string().trim().min(1),
});

export type LibraryRelinkInput = z.infer<typeof libraryRelinkInputSchema>;

export const libraryFileRemoveInputSchema = z.object({
  fileId: z.string().trim().min(1),
});
export type LibraryFileRemoveInput = z.infer<typeof libraryFileRemoveInputSchema>;

export const libraryListResponseSchema = z.object({
  fileCount: z.number(),
  totalBytes: z.number(),
  entries: z.array(libraryEntrySchema),
  hasMore: z.boolean(),
  nextCursor: z.string().nullable(),
  total: z.number(),
});

export type LibraryListResponse = z.infer<typeof libraryListResponseSchema>;

export const libraryAvailabilityInputSchema = z.object({
  ids: z.array(z.string().trim().min(1)).min(1).max(200),
  /** Checks the disk now instead of answering from the recent checks; for an explicit refresh. */
  fresh: z.boolean().optional(),
});

export type LibraryAvailabilityInput = z.infer<typeof libraryAvailabilityInputSchema>;

export const libraryAvailabilityResponseSchema = z.object({
  entries: z.array(
    z.object({
      id: z.string(),
      available: z.enum(["available", "partial", "unavailable", "unchecked"]),
      fileRefs: z.array(
        z.object({
          id: z.string(),
          available: z.boolean().nullable(),
          availabilityError: z.string().nullable(),
        }),
      ),
    }),
  ),
});

export type LibraryAvailabilityResponse = z.infer<typeof libraryAvailabilityResponseSchema>;

export const libraryDetailResponseSchema = z.object({
  entry: libraryEntrySchema,
});

export type LibraryDetailResponse = z.infer<typeof libraryDetailResponseSchema>;

export const overviewRecentAcquisitionSchema = z.object({
  id: z.string(),
  rootId: z.string(),
  number: z.string(),
  title: z.string().nullable(),
  actors: z.array(z.string()),
  thumbnailPath: z.string().nullable(),
  thumbnailRootId: z.string().nullable().optional(),
  relativePath: z.string(),
  completedAt: z.string(),
  lastRefreshedAt: z.string().nullable(),
  available: z.boolean().nullable(),
});

export type OverviewRecentAcquisitionDto = z.infer<typeof overviewRecentAcquisitionSchema>;

export const overviewOutputSummarySchema = z.object({
  fileCount: z.number(),
  totalBytes: z.number(),
});

export const overviewSummaryResponseSchema = z.object({
  output: overviewOutputSummarySchema,
  recentAcquisitions: z.array(overviewRecentAcquisitionSchema),
});

export type OverviewSummaryResponse = z.infer<typeof overviewSummaryResponseSchema>;

export const healthResponseSchema = z.object({
  service: z.string(),
  status: z.string(),
  slice: z.string(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const systemAboutResponseSchema = z.object({
  productName: z.string(),
  version: z.string().nullable(),
  homepage: z.string().nullable(),
  repository: z.string().nullable(),
  build: z.object({
    mode: z.string(),
    server: z.string().nullable(),
    web: z.string().nullable(),
    node: z.string(),
    platform: z.string(),
    arch: z.string(),
  }),
});

export type SystemAboutResponse = z.infer<typeof systemAboutResponseSchema>;

export const automationWebhookEventSchema = z.object({
  taskId: z.string(),
  kind: taskKindSchema,
  status: taskStatusSchema,
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  summary: z.string(),
  errors: z.array(z.string()),
});

export type AutomationWebhookEventDto = z.infer<typeof automationWebhookEventSchema>;

export const activityEntrySchema = z.object({
  id: z.string(),
  kind: z.enum(["scan", "scrape", "maintenance"]),
  status: taskStatusSchema,
  target: z.string(),
  updatedAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  /** Time the server spent working; a maintenance session sums its phases and leaves out the time spent reviewing. */
  durationMs: z.number().nullable(),
  /** Item outcomes of a scrape run; other kinds report none. */
  counts: z.object({ success: z.number(), failed: z.number(), skipped: z.number() }).nullable(),
  error: z.string().nullable(),
});
export type ActivityEntryDto = z.infer<typeof activityEntrySchema>;

export const activityListInputSchema = z.object({ limit: z.number().int().min(1).max(100).optional() }).optional();
export type ActivityListInput = z.infer<typeof activityListInputSchema>;

export const activityListResponseSchema = z.object({ entries: z.array(activityEntrySchema) });
export type ActivityListResponse = z.infer<typeof activityListResponseSchema>;

export const automationRecentInputSchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .optional();

export const automationRecentResponseSchema = z.object({
  tasks: z.array(automationWebhookEventSchema),
});

export type AutomationRecentResponse = z.infer<typeof automationRecentResponseSchema>;

export const automationWebhookDeliveryStatusSchema = z.object({
  configured: z.boolean(),
  delivered: z.number(),
  failed: z.number(),
  lastAttemptAt: z.string().nullable(),
  lastSuccessAt: z.string().nullable(),
  lastError: z.string().nullable(),
});

export type AutomationWebhookDeliveryStatusDto = z.infer<typeof automationWebhookDeliveryStatusSchema>;

export const automationWebhookDeliveryStatusResponseSchema = z.object({
  webhook: automationWebhookDeliveryStatusSchema,
});

export type AutomationWebhookDeliveryStatusResponse = z.infer<typeof automationWebhookDeliveryStatusResponseSchema>;

export const apiKeyCreateInputSchema = z.object({ name: z.string().trim().min(1).max(80) });
export type ApiKeyCreateInput = z.infer<typeof apiKeyCreateInputSchema>;

export const apiKeySchema = z.object({
  id: z.string(),
  name: z.string(),
  prefix: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
});
export type ApiKeyDto = z.infer<typeof apiKeySchema>;

export const apiKeyListResponseSchema = z.object({ keys: z.array(apiKeySchema) });
export type ApiKeyListResponse = z.infer<typeof apiKeyListResponseSchema>;

/** The key itself is shown only here; the server keeps a hash. */
export const apiKeyCreateResponseSchema = z.object({ key: apiKeySchema, secret: z.string() });
export type ApiKeyCreateResponse = z.infer<typeof apiKeyCreateResponseSchema>;

/** Liveness of the downloader and cloud drive integrations, so a misconfigured one is visible instead of silent. */
export const integrationStatusResponseSchema = z.object({
  /** Times are kept in memory: null means no webhook arrived since the server started. */
  cloudDrive: z.object({
    lastEventAt: z.string().nullable(),
    /** Per library id, the last webhook that touched its cloud path. */
    libraries: z.record(z.string(), z.string()),
  }),
  qbittorrent: z.object({
    configured: z.boolean(),
    lastPollAt: z.string().nullable(),
    error: z.string().nullable(),
    /** The library whose source holds the category's save path. */
    library: z.object({ id: z.string(), name: z.string() }).nullable(),
    failures: z.array(z.object({ name: z.string(), error: z.string() })),
  }),
});

export type IntegrationStatusResponse = z.infer<typeof integrationStatusResponseSchema>;

/** CloudDrive2's file_system_watcher payload; unknown fields are ignored and booleans may arrive as strings. */
export const cloudDriveNotifySchema = z.object({
  data: z
    .array(
      z
        .object({
          action: z
            .string()
            .transform((value) => value.trim().toLowerCase())
            .pipe(z.enum(["create", "delete", "rename"])),
          is_dir: z
            .union([z.boolean(), z.string()])
            .transform((value) =>
              typeof value === "boolean" ? value : ["true", "1", "yes"].includes(value.trim().toLowerCase()),
            ),
          source_file: z.string().default(""),
          destination_file: z.string().nullish(),
        })
        .transform((change) => ({
          action: change.action,
          isDir: change.is_dir,
          sourceFile: change.source_file,
          destinationFile: change.destination_file ?? "",
        })),
    )
    .default([]),
});

/** A downloader callback: an absolute path as the downloader sees it, a file or a directory. */
export const automationScrapeStartInputSchema = z.object({
  path: z.string().trim().min(1),
  /** Scrape into this library instead of the one whose source directory holds the path. */
  libraryId: z.string().trim().min(1).optional(),
});

export type AutomationScrapeStartInput = z.infer<typeof automationScrapeStartInputSchema>;

export const automationScrapeStartResponseSchema = z.object({
  task: z.union([scanTaskSchema, scrapeRunTaskSchema]).nullable(),
  webhook: automationWebhookEventSchema.nullable(),
  /** True when the callback named a file the watcher or library already accepted; nothing was queued. */
  duplicate: z.boolean(),
});

export type AutomationScrapeStartResponse = z.infer<typeof automationScrapeStartResponseSchema>;

export const appEnsureWatermarkDirectoryResponseSchema = z.object({
  path: z.string(),
});

export type AppEnsureWatermarkDirectoryResponse = z.infer<typeof appEnsureWatermarkDirectoryResponseSchema>;

export const appPreviewPosterBadgesInputSchema = downloadSchema.pick({
  downloadPoster: true,
  tagBadges: true,
  landscapeBadges: true,
  tagBadgeLook: true,
  tagBadgeItems: true,
  tagBadgeSizePercent: true,
  tagBadgeOpacity: true,
  tagBadgeInsetPercent: true,
});

export type AppPreviewPosterBadgesInput = z.input<typeof appPreviewPosterBadgesInputSchema>;

/** Each image that gets badges, as a data URL of a sample. */
export const appPreviewPosterBadgesResponseSchema = z.object({
  poster: z.string().optional(),
  landscape: z.string().optional(),
});

export type AppPreviewPosterBadgesResponse = z.infer<typeof appPreviewPosterBadgesResponseSchema>;

export const crawlerSiteInfoSchema = z.object({
  site: z.nativeEnum(Website),
  name: z.string(),
  enabled: z.boolean(),
  native: z.boolean(),
  health: siteHealthSchema.optional(),
});

export type CrawlerSiteInfoDto = z.infer<typeof crawlerSiteInfoSchema>;

export const crawlerListSitesResponseSchema = z.object({
  sites: z.array(crawlerSiteInfoSchema),
});

export type CrawlerListSitesResponse = z.infer<typeof crawlerListSitesResponseSchema>;

export const crawlerProbeSiteConnectivityInputSchema = z.object({
  site: z.nativeEnum(Website),
});

export type CrawlerProbeSiteConnectivityInput = z.infer<typeof crawlerProbeSiteConnectivityInputSchema>;

export const siteConnectivityProbeResponseSchema = z.object({
  ok: z.boolean(),
  latencyMs: z.number(),
  status: z.number().optional(),
  resolvedUrl: z.string().optional(),
  /** Host a configured mirror redirected to instead of serving the site itself. */
  redirectedHost: z.string().optional(),
  /** Raw request error when the probe could not get an HTTP response. */
  error: z.string().optional(),
  reason: z.enum(FAILURE_REASONS).optional(),
});

export type SiteConnectivityProbeResponse = z.infer<typeof siteConnectivityProbeResponseSchema>;

export const networkCookieCheckStatusSchema = z.enum([
  "not_configured",
  "ready_without_cookie",
  "ready_with_cookie",
  "invalid_or_expired",
  "verification_required",
  "login_wall",
  "unexpected_page",
  "request_failed",
]);

export type NetworkCookieCheckStatus = z.infer<typeof networkCookieCheckStatusSchema>;

export const networkCheckCookiesInputSchema = z
  .object({
    javdbUrl: mirrorUrlSchema.optional(),
    javbusUrl: mirrorUrlSchema.optional(),
    javdbCookie: z.string().optional(),
    javbusCookie: z.string().optional(),
    fantiaCookie: z.string().optional(),
  })
  .optional();

export type NetworkCheckCookiesInput = z.input<typeof networkCheckCookiesInputSchema>;

export const networkCheckCookiesResponseSchema = z.object({
  results: z.array(
    z.object({
      site: z.string(),
      valid: z.boolean(),
      status: networkCookieCheckStatusSchema,
      error: z.string().optional(),
    }),
  ),
});

export type NetworkCheckCookiesResponse = z.infer<typeof networkCheckCookiesResponseSchema>;

export const llmTestInputSchema = llmConnectionSchema;
export type LlmTestInputDto = z.input<typeof llmTestInputSchema>;

export const llmTestResponseSchema = z.object({
  status: z.enum(["ok", "missing_model", "missing_credentials", "failed"]),
  error: z.string().optional(),
});
export type LlmTestResponse = z.infer<typeof llmTestResponseSchema>;

export const mediaServerTestInputSchema = z.object({
  server: z.enum(["jellyfin", "emby"]),
  url: z.url().or(z.literal("")),
  apiKey: z.string(),
  userId: z.string().optional(),
  useProxy: z.boolean().optional(),
});
export type MediaServerTestInputDto = z.input<typeof mediaServerTestInputSchema>;

export const mediaServerTestResponseSchema = z.object({
  ok: z.boolean(),
  serverName: z.string().optional(),
  version: z.string().optional(),
  personCount: z.number().int().optional(),
  error: z.string().optional(),
});
export type MediaServerTestResponse = z.infer<typeof mediaServerTestResponseSchema>;

export const translateTestInputSchema = z.object({
  engine: z.enum(TranslateEngine).optional(),
  targetLanguage: z.enum(TRANSLATION_TARGET_OPTIONS).optional(),
  deeplApiKey: z.string().optional(),
  baiduService: z.enum(BAIDU_SERVICE_OPTIONS).optional(),
  baiduAppId: z.string().optional(),
  baiduSecretKey: z.string().optional(),
  baiduApiKey: z.string().optional(),
  llmInstructions: z.string().optional(),
  /** The AI model connection as edited, in place of the saved one. */
  llm: llmConnectionSchema.optional(),
});

export type TranslateTestInputDto = z.input<typeof translateTestInputSchema>;

export type NotificationTestInputDto = z.input<typeof notificationsSchema>;

export const translateTestResponseSchema = z.object({
  status: z.enum(["ok", "missing_model", "missing_credentials", "failed"]),
  sample: z.string().optional(),
  error: z.string().optional(),
});

export type TranslateTestResponse = z.infer<typeof translateTestResponseSchema>;

// No password policy beyond non-empty: an empty password would leave the WebUI open to anyone.
const adminPasswordSchema = z.string().min(1);

export const authLoginInputSchema = z.object({
  password: adminPasswordSchema,
});

export type AuthLoginInput = z.infer<typeof authLoginInputSchema>;

export const authChangePasswordInputSchema = z.object({
  currentPassword: adminPasswordSchema,
  newPassword: adminPasswordSchema,
});

export type AuthChangePasswordInput = z.infer<typeof authChangePasswordInputSchema>;

export const setupCompleteInputSchema = z.object({
  password: adminPasswordSchema,
});

export type SetupCompleteInput = z.infer<typeof setupCompleteInputSchema>;

export const authSessionSchema = z.object({
  authenticated: z.boolean(),
  token: z.string().optional(),
  setupRequired: z.boolean().optional(),
  environmentPasswordConfigured: z.boolean().optional(),
});

export type AuthSessionDto = z.infer<typeof authSessionSchema>;

export const persistenceStatusSchema = z.object({
  ok: z.boolean(),
  path: z.string(),
});

export type PersistenceStatusDto = z.infer<typeof persistenceStatusSchema>;

export const configPathInputSchema = z
  .object({
    path: z.string().trim().min(1).optional(),
  })
  .optional();

export type ConfigPathInput = z.infer<typeof configPathInputSchema>;

export const configUpdateInputSchema = z.record(z.string(), z.any());

export type ConfigUpdateInput = DeepPartial<Configuration>;

export const configImportInputSchema = z.object({
  content: z.string().min(1),
});

export type ConfigImportInput = z.infer<typeof configImportInputSchema>;

const profileNameSchema = z
  .string()
  .trim()
  .min(1)
  .regex(/^[\p{L}\p{N}_-]+$/u, 'Profile name only supports letters, numbers, "_" and "-"')
  .refine((name) => name !== "auth-state", 'Profile name "auth-state" is reserved');

export const configProfileNameInputSchema = z.object({
  name: profileNameSchema,
});

export type ConfigProfileNameInput = z.infer<typeof configProfileNameInputSchema>;

export const configProfileCreateInputSchema = configProfileNameInputSchema.extend({
  copyFromActive: z.boolean().optional(),
});

export type ConfigProfileCreateInput = z.infer<typeof configProfileCreateInputSchema>;

export const configProfileImportInputSchema = z.object({
  name: profileNameSchema,
  content: z.string().min(1),
  fileName: z.string().trim().min(1).optional(),
  overwrite: z.boolean().optional(),
});

export type ConfigProfileImportInput = z.infer<typeof configProfileImportInputSchema>;

export const configProfileListResponseSchema = z.object({
  profiles: z.array(z.string()),
  active: z.string(),
});

export type ConfigProfileListResponse = z.infer<typeof configProfileListResponseSchema>;

export const configProfileExportResponseSchema = z.object({
  profileName: z.string(),
  fileName: z.string(),
  content: z.string(),
});

export type ConfigProfileExportResponse = z.infer<typeof configProfileExportResponseSchema>;

export const configProfileImportResponseSchema = z.object({
  profileName: z.string(),
  overwritten: z.boolean(),
  active: z.boolean(),
});

export type ConfigProfileImportResponse = z.infer<typeof configProfileImportResponseSchema>;

export const configProfileNameResponseSchema = z.object({
  profileName: z.string(),
});

export type ConfigProfileNameResponse = z.infer<typeof configProfileNameResponseSchema>;

export const toolCatalogResponseSchema = z.object({
  tools: z.array(
    z.object({
      id: z.string(),
    }),
  ),
});

export type ToolCatalogResponse = z.infer<typeof toolCatalogResponseSchema>;

export const toolExecuteInputSchema = z.discriminatedUnion("toolId", [
  z.object({
    toolId: z.literal("single-file-scraper"),
    libraryId: z.string().trim().min(1),
    rootId: z.string().trim().min(1),
    relativePath: z.string().trim().min(1),
    manualUrl: z.string().trim().min(1).optional(),
    unpin: z.boolean().optional(),
  }),
  z.object({
    toolId: z.literal("crawler-tester"),
    number: z.string().trim().min(1),
    site: z.nativeEnum(Website).optional(),
    manualUrl: z.string().trim().min(1).optional(),
  }),
  z.object({
    toolId: z.literal("media-library-tools"),
    server: z.enum(["emby", "jellyfin"]).default("jellyfin"),
    /** `stopPersonNameMatching` applies to Jellyfin only; both actions answer with the connection check. */
    action: z.enum(["check", "stopPersonNameMatching"]).default("check"),
  }),
  z.object({
    toolId: z.literal("symlink-manager"),
    sourceDir: z.string().trim().min(1),
    destDir: z.string().trim().min(1),
    copyFiles: z.boolean().optional(),
    dryRun: z.boolean().optional(),
  }),
  z.object({
    toolId: z.literal("subtitle-matcher"),
    directory: z.string().trim().min(1),
    dryRun: z.boolean(),
  }),
  z.object({
    toolId: z.literal("batch-nfo-translator"),
    action: z.enum(["translate-text", "scan", "apply"]).optional().default("translate-text"),
    mode: z.enum(["untranslated", "all", "restore"]).optional(),
    text: z.string().trim().min(1).optional(),
    directory: z.string().trim().min(1).optional(),
    batchSize: z.number().int().min(1).max(20).optional(),
    items: z
      .array(
        z.object({
          filePath: z.string().trim().min(1),
          nfoPath: z.string().trim().min(1),
          directory: z.string().trim().min(1),
          number: z.string(),
          title: z.string(),
          pendingFields: z.array(z.enum(["title", "plot"])),
        }),
      )
      .optional(),
  }),
  z.object({
    toolId: z.literal("amazon-poster"),
    action: z.enum(["scan", "lookup", "apply"]).optional().default("scan"),
    rootDir: z.string().trim().min(1).optional(),
    nfoPath: z.string().trim().min(1).optional(),
    title: z.string().trim().min(1).optional(),
    items: z
      .array(
        z.object({
          filePath: z.string().trim().min(1),
          amazonPosterUrl: z.string().trim().min(1),
          crop: normalizedCropRegionSchema,
        }),
      )
      .optional(),
  }),
]);

export type ToolExecuteInput = z.input<typeof toolExecuteInputSchema>;

export const toolExecuteResponseSchema = z.object({
  toolId: z.string(),
  ok: z.boolean(),
  data: z.any().optional(),
});

export type ToolExecuteResponse = z.infer<typeof toolExecuteResponseSchema>;

export const setupStatusSchema = z.object({
  configured: z.boolean(),
  setupRequired: z.boolean(),
  mediaRootCount: z.number(),
  environmentPasswordConfigured: z.boolean(),
});

export type SetupStatusDto = z.infer<typeof setupStatusSchema>;
