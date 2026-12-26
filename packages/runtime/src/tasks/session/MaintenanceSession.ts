import { randomUUID } from "node:crypto";
import type { DirectoryTaskScope, DiscoveryProgress } from "@mdcz/shared/directoryTasks";
import type {
  MaintenanceActiveSessionSnapshot,
  MaintenanceApplyItemResult,
  MaintenanceApplySelection,
  MaintenanceMovieGroup,
  MaintenanceSessionApplyItemStatus,
  MaintenanceSessionApplyLog,
  MaintenanceSessionDraft,
  MaintenanceSessionPreview,
  MaintenanceSessionProgress,
  MaintenanceSessionSnapshot,
  MaintenanceSessionStatus,
} from "@mdcz/shared/maintenanceTasks";
import type { LocalScanEntry, MaintenanceFileOutcome, MaintenancePresetId } from "@mdcz/shared/types";

export const ACTIVE_MAINTENANCE_STATUSES: readonly MaintenanceSessionStatus[] = [
  "queued",
  "discovering",
  "running",
  "paused",
  "stopping",
];

const TERMINAL_ITEM_STATUSES = new Set<MaintenanceSessionApplyItemStatus>(["success", "failed", "skipped"]);

const EMPTY_FILE_OUTCOME: MaintenanceFileOutcome = {
  pathDiff: null,
  affectedFiles: [],
  poster: undefined,
  landscape: undefined,
  nfoTitle: undefined,
  additions: [],
};

/** A movie to maintain; its entry holds only what the path tells until its preview scans the files. */
export interface MaintenanceSessionMovie {
  entry: LocalScanEntry;
  movieGroup: MaintenanceMovieGroup;
  /** Why the movie can't be maintained; it is blocked from the start and never scanned. */
  error?: string;
}

export type MaintenancePreviewResult = Omit<
  MaintenanceSessionPreview,
  "id" | "sessionId" | "rootId" | "relativePath" | "presetId" | "movieGroup" | "createdAt" | "updatedAt"
>;

const isEditable = (preview: MaintenanceSessionPreview): boolean =>
  preview.status === "ready" || preview.status === "blocked";

const { compare } = new Intl.Collator("zh-CN");

const byPath = (left: MaintenanceSessionPreview, right: MaintenanceSessionPreview): number =>
  compare(`${left.rootId}\0${left.relativePath}`, `${right.rootId}\0${right.relativePath}`);

export interface MaintenanceBatchItem {
  id: string;
  selection: MaintenanceApplySelection;
  status: MaintenanceSessionApplyItemStatus;
  error: string | null;
  result?: MaintenanceApplyItemResult;
  createdAt: Date;
  updatedAt: Date;
}

export class InactiveMaintenanceSessionError extends Error {}

export class MaintenanceSession {
  readonly id: string;
  readonly directoryScope?: DirectoryTaskScope;
  private discoveryValue?: DiscoveryProgress;
  private manifestFixedValue = false;
  readonly rootId: string;
  readonly presetId: MaintenancePresetId;
  readonly outputRootId: string;
  readonly outputRelativeDirectory: string;
  readonly libraryId: string | null;
  private phaseValue: "preview" | "apply" = "preview";
  private statusValue: MaintenanceSessionStatus = "queued";
  private timestamps: {
    createdAt: Date;
    updatedAt: Date;
    startedAt: Date | null;
    completedAt: Date | null;
    earlierPhasesMs: number;
  };
  private errorValue: string | null = null;
  private readonly previews = new Map<string, MaintenanceSessionPreview>();
  private currentBatch: { id: string; items: Map<string, MaintenanceBatchItem> } | null = null;
  private readonly draft: MaintenanceSessionDraft = { fieldSelections: {} };

  constructor(input: {
    id: string;
    directoryScope?: DirectoryTaskScope;
    rootId: string;
    presetId: MaintenancePresetId;
    /** Left out when a directory scan is still to find them. */
    movies?: readonly MaintenanceSessionMovie[];
    now?: Date;
    outputRootId?: string;
    outputRelativeDirectory?: string;
    libraryId?: string | null;
  }) {
    const now = input.now ?? new Date();
    this.id = input.id;
    this.directoryScope = input.directoryScope;
    this.rootId = input.rootId;
    this.presetId = input.presetId;
    this.outputRootId = input.outputRootId ?? input.rootId;
    this.outputRelativeDirectory = input.outputRelativeDirectory ?? "";
    this.libraryId = input.libraryId ?? null;
    this.timestamps = { createdAt: now, updatedAt: now, startedAt: null, completedAt: null, earlierPhasesMs: 0 };
    if (input.movies) this.fixManifest(input.movies);
  }

  get phase(): "preview" | "apply" {
    return this.phaseValue;
  }

  get status(): MaintenanceSessionStatus {
    return this.statusValue;
  }

  get manifestFixed(): boolean {
    return this.manifestFixedValue;
  }

  get batchId(): string | null {
    return this.currentBatch?.id ?? null;
  }

  isActive(): boolean {
    return ACTIVE_MAINTENANCE_STATUSES.includes(this.statusValue);
  }

  assertActive(statuses?: readonly MaintenanceSessionStatus[]): void {
    if (statuses && !statuses.includes(this.statusValue)) {
      throw new InactiveMaintenanceSessionError(`Inactive maintenance result for ${this.id}`);
    }
  }

  startRunning(): void {
    this.assertActive(["queued", "paused"]);
    const now = new Date();
    this.statusValue = "running";
    this.errorValue = null;
    this.timestamps = {
      ...this.timestamps,
      startedAt: this.timestamps.startedAt ?? now,
      completedAt: null,
      updatedAt: now,
    };
  }

  startDiscovery(): void {
    this.assertActive(["running"]);
    this.statusValue = "discovering";
    this.touch();
  }

  recordDiscovery(progress: DiscoveryProgress): void {
    this.assertActive(["discovering", "stopping"]);
    this.discoveryValue = structuredClone(progress);
    this.touch();
  }

  fixDiscoveredMovies(movies: readonly MaintenanceSessionMovie[]): void {
    this.assertActive(["discovering"]);
    this.fixManifest(movies);
    this.statusValue = "running";
    this.touch();
  }

  private fixManifest(movies: readonly MaintenanceSessionMovie[]): void {
    if (this.manifestFixedValue) throw new Error("Maintenance file manifest is already fixed");
    this.manifestFixedValue = true;
    const now = new Date();
    for (const { entry, movieGroup, error } of movies) {
      const id = randomUUID();
      this.previews.set(id, {
        id,
        sessionId: this.id,
        rootId: entry.ref.rootId,
        relativePath: entry.ref.relativePath,
        presetId: this.presetId,
        status: error ? "blocked" : "pending",
        error: error ?? null,
        translationError: null,
        fieldDiffs: [],
        unchangedFieldDiffs: [],
        proposedCrawlerData: null,
        ...EMPTY_FILE_OUTCOME,
        entry,
        movieGroup,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  pause(): boolean {
    if (this.statusValue !== "queued" && this.statusValue !== "running") return false;
    this.statusValue = "paused";
    this.errorValue = null;
    this.touch();
    return true;
  }

  beginApply(selections: readonly MaintenanceApplySelection[]): { batchId: string } {
    if (this.statusValue !== "completed" && this.statusValue !== "failed") {
      throw new Error("Maintenance previews must be generated before applying");
    }
    const previewIds = selections.map((selection) => selection.previewId);
    if (new Set(previewIds).size !== previewIds.length) throw new Error("Duplicate maintenance preview IDs");
    for (const previewId of previewIds) {
      const preview = this.previews.get(previewId);
      if (!preview || !isEditable(preview)) {
        throw new Error(
          "Some maintenance previews do not exist, are already submitted, or do not belong to the current session",
        );
      }
    }

    const now = new Date();
    const items = new Map<string, MaintenanceBatchItem>();
    for (const original of selections) {
      const selection = {
        previewId: original.previewId,
        ...((original.fieldSelections ?? this.draft.fieldSelections[original.previewId])
          ? {
              fieldSelections: {
                ...(original.fieldSelections ?? this.draft.fieldSelections[original.previewId]),
              },
            }
          : {}),
      };
      items.set(selection.previewId, {
        id: randomUUID(),
        selection,
        status: "pending",
        error: null,
        createdAt: now,
        updatedAt: now,
      });
      if (selection.fieldSelections) this.draft.fieldSelections[selection.previewId] = { ...selection.fieldSelections };
    }
    this.phaseValue = "apply";
    this.statusValue = "queued";
    this.currentBatch = { id: randomUUID(), items };
    this.errorValue = null;
    const { startedAt, completedAt, earlierPhasesMs } = this.timestamps;
    this.timestamps = {
      ...this.timestamps,
      updatedAt: now,
      startedAt: null,
      completedAt: null,
      earlierPhasesMs: earlierPhasesMs + (startedAt && completedAt ? completedAt.getTime() - startedAt.getTime() : 0),
    };
    return { batchId: this.currentBatch.id };
  }

  beginStopping(error: string): void {
    if (["completed", "failed", "stopped", "interrupted", "stopping"].includes(this.statusValue)) {
      return;
    }
    this.statusValue = "stopping";
    this.errorValue = error;
    this.touch();
  }

  finish(status: "completed" | "failed" | "stopped" | "interrupted", error: string | null): void {
    this.assertActive(["running", "discovering", "stopping"]);
    const now = new Date();
    this.statusValue = status;
    this.errorValue = error;
    this.timestamps = { ...this.timestamps, completedAt: now, updatedAt: now };
  }

  pendingPreviews(): MaintenanceSessionPreview[] {
    return [...this.previews.values()].filter((preview) => preview.status === "pending");
  }

  markPreviewProcessing(previewId: string): void {
    // An item the executor had already picked may start just after a pause.
    this.assertActive(["running", "paused"]);
    const preview = this.previews.get(previewId);
    if (preview?.status !== "pending") throw new Error("Maintenance preview is not waiting to run");
    preview.status = "processing";
    preview.updatedAt = new Date();
    this.touch(preview.updatedAt);
  }

  commitPreview(previewId: string, result: Partial<MaintenancePreviewResult>): void {
    this.assertActive(["running", "paused", "stopping"]);
    const preview = this.previews.get(previewId);
    if (!preview) throw new Error("Maintenance preview does not exist");
    const now = new Date();
    Object.assign(preview, result, { updatedAt: now });
    this.touch(now);
  }

  preview(previewId: string): MaintenanceSessionPreview | undefined {
    const preview = this.previews.get(previewId);
    return preview && { ...preview };
  }

  draftSelections(previewId: string): MaintenanceApplySelection["fieldSelections"] {
    return this.draft.fieldSelections[previewId];
  }

  updateDraft(
    previewId: string,
    fieldSelections: Record<string, "old" | "new">,
    outcome: MaintenanceFileOutcome,
  ): void {
    const preview = this.previews.get(previewId);
    if (!preview || !isEditable(preview)) {
      throw new Error("Maintenance preview does not exist or is already submitted");
    }
    this.draft.fieldSelections[previewId] = { ...fieldSelections };
    Object.assign(preview, outcome, { updatedAt: new Date() });
    this.touch();
  }

  markApplyProcessing(item: MaintenanceBatchItem): MaintenanceSessionPreview {
    this.assertActive(["running", "paused"]);
    const current = this.currentBatch?.items.get(item.selection.previewId);
    const preview = this.preview(item.selection.previewId);
    if (!preview || current?.id !== item.id || current.status !== "pending") {
      throw new InactiveMaintenanceSessionError(`Inactive maintenance item for ${this.id}`);
    }
    current.status = "processing";
    current.error = null;
    current.updatedAt = new Date();
    this.touch();
    return preview;
  }

  commitItem(item: MaintenanceBatchItem, result: MaintenanceApplyItemResult): boolean {
    this.assertActive(["running", "paused", "stopping"]);
    const current = this.currentBatch?.items.get(item.selection.previewId);
    if (!current || current.id !== item.id || TERMINAL_ITEM_STATUSES.has(current.status)) return false;
    const preview = this.previews.get(item.selection.previewId);
    if (!preview) return false;
    const now = new Date();
    current.status = result.status;
    current.error = result.error ?? null;
    current.result = result;
    current.updatedAt = now;
    preview.status = result.status === "success" ? "applied" : "failed";
    preview.error = result.error ?? null;
    preview.updatedAt = now;
    delete this.draft.fieldSelections[preview.id];
    this.touch(now);
    return true;
  }

  skipOutstanding(error: string): boolean {
    this.assertActive(["running", "paused", "stopping"]);
    let changed = false;
    for (const item of this.currentBatch?.items.values() ?? []) {
      if (TERMINAL_ITEM_STATUSES.has(item.status)) continue;
      changed = this.commitItem(item, { status: "skipped", error }) || changed;
    }
    return changed;
  }

  pendingBatchItems(): MaintenanceBatchItem[] {
    return this.currentBatch
      ? [...this.currentBatch.items.values()]
          .filter((item) => item.status === "pending")
          .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime())
          .map((item) => ({ ...item }))
      : [];
  }

  editablePreviews(): MaintenanceSessionPreview[] {
    return [...this.previews.values()]
      .filter(isEditable)
      .sort(byPath)
      .map((preview) => ({ ...preview }));
  }

  applyLogs(): MaintenanceSessionApplyLog[] {
    if (!this.currentBatch) return [];
    return [...this.currentBatch.items.values()]
      .filter((item) => TERMINAL_ITEM_STATUSES.has(item.status))
      .sort((left, right) => left.updatedAt.getTime() - right.updatedAt.getTime())
      .flatMap((item) => {
        const preview = this.previews.get(item.selection.previewId);
        return preview
          ? [
              {
                id: item.id,
                sessionId: this.id,
                batchId: this.currentBatch?.id ?? "",
                previewId: preview.id,
                rootId: preview.rootId,
                relativePath: preview.relativePath,
                presetId: preview.presetId,
                status: item.status as "success" | "failed" | "skipped",
                error: item.error,
                appliedAt: new Date(item.updatedAt),
              },
            ]
          : [];
      });
  }

  progress(): MaintenanceSessionProgress {
    if (this.phaseValue === "preview") {
      const previews = [...this.previews.values()];
      const completed = previews.filter(isEditable);
      return {
        totalEntries: this.manifestFixedValue ? previews.length : null,
        completedEntries: completed.length,
        successCount: previews.filter((preview) => preview.status === "ready").length,
        failedCount: previews.filter((preview) => preview.status === "blocked").length,
      };
    }
    const items = this.currentBatch ? [...this.currentBatch.items.values()] : [];
    const terminal = items.filter((item) => TERMINAL_ITEM_STATUSES.has(item.status));
    return {
      totalEntries: items.length,
      completedEntries: terminal.length,
      successCount: terminal.filter((item) => item.status === "success").length,
      failedCount: terminal.filter((item) => item.status !== "success").length,
    };
  }

  statusSnapshot(): MaintenanceSessionSnapshot {
    return {
      id: this.id,
      rootId: this.rootId,
      phase: this.phaseValue,
      batchId: this.batchId,
      status: this.statusValue,
      ...this.progress(),
      ...this.timestamps,
      error: this.errorValue,
    };
  }

  snapshot(): MaintenanceActiveSessionSnapshot {
    return {
      directoryScope: this.directoryScope,
      discovery: this.discoveryValue ? structuredClone(this.discoveryValue) : undefined,
      manifestFixed: this.manifestFixedValue,
      id: this.id,
      rootId: this.rootId,
      outputRootId: this.outputRootId,
      outputRelativeDirectory: this.outputRelativeDirectory,
      libraryId: this.libraryId,
      presetId: this.presetId,
      phase: this.phaseValue,
      status: this.statusValue,
      refs: [...this.previews.values()].map(({ rootId, relativePath }) => ({ rootId, relativePath })),
      ...this.progress(),
      timestamps: { ...this.timestamps },
      error: this.errorValue,
      previews: [...this.previews.values()]
        .filter((preview) => preview.status !== "applied")
        .sort(byPath)
        .map(({ files: _files, movieGroup: _movieGroup, ...preview }) => ({
          ...preview,
          entry: { ...preview.entry, nfoLocalState: undefined },
        })),
      currentBatch: this.currentBatch
        ? {
            id: this.currentBatch.id,
            items: [...this.currentBatch.items.values()].map((item) => ({ ...item })),
          }
        : null,
      draft: {
        fieldSelections: Object.fromEntries(
          Object.entries(this.draft.fieldSelections).map(([id, value]) => [id, { ...value }]),
        ),
      },
    };
  }

  private touch(now = new Date()): void {
    this.timestamps.updatedAt = now;
  }
}
