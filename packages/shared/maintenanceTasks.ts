import type { DirectoryTaskScope, DiscoveryProgress } from "./directoryTasks";
import type { RootFileRef } from "./mediaRef";
import type {
  CrawlerData,
  FieldDiff,
  LocalScanEntry,
  MaintenanceFileOutcome,
  MaintenanceImageAlternatives,
  MaintenancePresetId,
} from "./types";

export type MaintenanceFieldSelectionSide = "old" | "new";

export const hasMaintenanceFieldValue = (value: unknown): boolean => {
  if (value == null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
};

export const hasMaintenanceDiffSideValue = (diff: FieldDiff, side: MaintenanceFieldSelectionSide): boolean => {
  if (diff.kind === "image") {
    const preview = side === "old" ? diff.oldPreview : diff.newPreview;
    return preview.src.length > 0 || preview.fallbackSrcs.length > 0;
  }

  if (diff.kind === "imageCollection") {
    const preview = side === "old" ? diff.oldPreview : diff.newPreview;
    return preview.items.length > 0;
  }

  return hasMaintenanceFieldValue(side === "old" ? diff.oldValue : diff.newValue);
};

/** The comparison view preselects this side and apply uses it when the user picked none, so both must share it. */
export const getDefaultMaintenanceFieldSelection = (diff: FieldDiff): MaintenanceFieldSelectionSide => {
  // Covers the empty translation beside an edited title or plot: filling it would replace the edited text.
  if (diff.userEdited) return "old";
  // An emptied translation is the publish step choosing the source text, not a site dropping the field.
  if (diff.field === "title_zh" || diff.field === "plot_zh") return "new";
  return hasMaintenanceDiffSideValue(diff, "old") && !hasMaintenanceDiffSideValue(diff, "new") ? "old" : "new";
};

export type MaintenanceSessionStatus =
  | "queued"
  | "discovering"
  | "running"
  | "paused"
  | "stopping"
  | "completed"
  | "failed"
  | "stopped"
  | "interrupted";
export type MaintenanceSessionPhase = "preview" | "apply";

export type MaintenanceSessionRef = RootFileRef;

export interface MaintenanceSessionProgress {
  totalEntries: number | null;
  completedEntries: number;
  successCount: number;
  failedCount: number;
}

export interface MaintenanceSessionSnapshot extends MaintenanceSessionProgress {
  id: string;
  rootId: string;
  phase: MaintenanceSessionPhase;
  /** The apply batch the session is on; one session can apply several. */
  batchId: string | null;
  status: MaintenanceSessionStatus;
  createdAt: Date;
  updatedAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  /** Running time of the phases before the current one; started and completed describe only the current phase. */
  earlierPhasesMs: number;
  error: string | null;
}

export type MaintenanceSessionPreviewStatus = "pending" | "processing" | "ready" | "blocked" | "applied" | "failed";

export interface MaintenanceMovieGroup {
  movieId: string;
  files: Array<RootFileRef & { fileId: string }>;
  assets: Array<RootFileRef & { fileId: string | null; kind: string; published: boolean }>;
}

export interface MaintenanceSessionPreview extends MaintenanceFileOutcome {
  /** The scanned members, absent until the preview reads them. */
  files?: LocalScanEntry[];
  movieGroup: MaintenanceMovieGroup;
  id: string;
  sessionId: string;
  rootId: string;
  relativePath: string;
  presetId: MaintenancePresetId;
  status: MaintenanceSessionPreviewStatus;
  error: string | null;
  translationError: string | null;
  fieldDiffs: FieldDiff[];
  unchangedFieldDiffs: FieldDiff[];
  proposedCrawlerData: CrawlerData | null;
  imageAlternatives?: MaintenanceImageAlternatives;
  entry: LocalScanEntry;
  createdAt: Date;
  updatedAt: Date;
}

export type MaintenanceSessionApplyItemStatus = "pending" | "processing" | "success" | "failed" | "skipped";

export interface MaintenanceApplySelection {
  previewId: string;
  fieldSelections?: Record<string, MaintenanceFieldSelectionSide>;
}

export interface MaintenanceSessionApplyLog {
  id: string;
  sessionId: string;
  batchId: string;
  previewId: string;
  rootId: string;
  relativePath: string;
  presetId: MaintenancePresetId;
  status: "success" | "failed" | "skipped";
  error: string | null;
  appliedAt: Date;
}

export interface MaintenanceSessionEvent {
  id: string;
  sessionId: string;
  type: string;
  message: string;
  createdAt: Date;
}

export interface MaintenanceApplyItemResult {
  status: "success" | "failed" | "skipped";
  error?: string | null;
}

export interface MaintenancePreviewBatch {
  session: MaintenanceSessionSnapshot;
  items: MaintenanceSessionPreview[];
}

export interface MaintenanceApplyBatch {
  session: MaintenanceSessionSnapshot;
  batchId: string;
  items: MaintenanceSessionPreview[];
  applied: MaintenanceSessionApplyLog[];
}

export interface MaintenanceSessionDraft {
  fieldSelections: Record<string, Record<string, MaintenanceFieldSelectionSide>>;
}

export interface MaintenanceActiveSessionSnapshot extends MaintenanceSessionProgress {
  directoryScope?: DirectoryTaskScope;
  discovery?: DiscoveryProgress;
  manifestFixed?: boolean;
  id: string;
  rootId: string;
  outputRootId: string;
  outputRelativeDirectory: string;
  /** The library that moving presets organize into. */
  libraryId: string | null;
  presetId: MaintenancePresetId;
  phase: MaintenanceSessionPhase;
  status: MaintenanceSessionStatus;
  timestamps: {
    createdAt: Date;
    updatedAt: Date;
    startedAt: Date | null;
    completedAt: Date | null;
    /** Running time of the phases before the current one; started and completed describe only the current phase. */
    earlierPhasesMs: number;
  };
  error: string | null;
  /** Without the scanned members and their registered assets, which only applying needs. */
  previews: Array<
    Omit<MaintenanceSessionPreview, "files" | "movieGroup"> & {
      /** Every file of the movie, which previewing it again has to name. */
      refs: MaintenanceSessionRef[];
    }
  >;
  currentBatch: {
    id: string;
    items: Array<{
      id: string;
      selection: MaintenanceApplySelection;
      status: MaintenanceSessionApplyItemStatus;
      error: string | null;
      result?: MaintenanceApplyItemResult;
      createdAt: Date;
      updatedAt: Date;
    }>;
  } | null;
  draft: MaintenanceSessionDraft;
}
