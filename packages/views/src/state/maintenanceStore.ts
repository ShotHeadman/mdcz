import type {
  MaintenanceActiveSessionSnapshot,
  MaintenanceFieldSelectionSide,
  MaintenanceSessionDraft,
} from "@mdcz/shared/maintenanceTasks";
import type {
  LocalScanEntry,
  MaintenanceItemResult,
  MaintenancePresetId,
  MaintenancePreviewItem,
  MaintenanceStatus,
} from "@mdcz/shared/types";
import { create } from "zustand";

export type MaintenanceFilter = "all" | "success" | "failed";
export type MaintenanceExecutionStatus = MaintenanceStatus["state"];

interface MaintenanceSnapshotView {
  entries: LocalScanEntry[];
  previewResults: Record<string, MaintenancePreviewItem>;
  itemResults: Record<string, MaintenanceItemResult>;
  fieldSelections: Record<string, Record<string, MaintenanceFieldSelectionSide>>;
}

interface MaintenanceState {
  snapshot: MaintenanceActiveSessionSnapshot | null;
  retiredSessionIds: string[];
  /** Sides picked here, by preview. They win over any snapshot, which may have been read before the server saved them. */
  draftEdits: MaintenanceSessionDraft["fieldSelections"];
  selectedIds: string[];
  activeId: string | null;
  presetId: MaintenancePresetId;
  filter: MaintenanceFilter;
  pending: boolean;
  error: string | null;
  setSnapshot(snapshot: MaintenanceActiveSessionSnapshot | null): void;
  selectFieldSide(previewId: string, field: string, side: MaintenanceFieldSelectionSide): void;
  discardDraftEdits(previewId: string): void;
  setPresetId(presetId: MaintenancePresetId): void;
  setActiveId(id: string | null): void;
  toggleSelectedIds(ids: string[]): void;
  setFilter(filter: MaintenanceFilter): void;
  setPending(pending: boolean): void;
  setError(error: string | null): void;
  reset(): void;
}

export const previewFileId = (preview: MaintenanceActiveSessionSnapshot["previews"][number]): string =>
  preview.entry ? `${preview.rootId}:${preview.relativePath}` : preview.relativePath;

const withDraftEdits = (
  snapshot: MaintenanceActiveSessionSnapshot,
  edits: MaintenanceState["draftEdits"],
): MaintenanceActiveSessionSnapshot => {
  const fieldSelections = { ...snapshot.draft.fieldSelections };
  for (const [previewId, selections] of Object.entries(edits))
    fieldSelections[previewId] = { ...fieldSelections[previewId], ...selections };
  return { ...snapshot, draft: { fieldSelections } };
};

const EMPTY_MAINTENANCE_SNAPSHOT_VIEW: MaintenanceSnapshotView = {
  entries: [],
  previewResults: {},
  itemResults: {},
  fieldSelections: {},
};
const maintenanceSnapshotViews = new WeakMap<MaintenanceActiveSessionSnapshot, MaintenanceSnapshotView>();

const buildMaintenanceSnapshotView = (snapshot: MaintenanceActiveSessionSnapshot): MaintenanceSnapshotView => {
  const fileIdByPreviewId = new Map(snapshot.previews.map((preview) => [preview.id, previewFileId(preview)]));
  return {
    entries: snapshot.previews.flatMap((preview) =>
      preview.entry
        ? [
            {
              ...preview.entry,
              fileId: previewFileId(preview),
              ref: { rootId: preview.rootId, relativePath: preview.relativePath },
            },
          ]
        : [],
    ),
    previewResults: Object.fromEntries(
      snapshot.previews.map((preview) => {
        const item: MaintenancePreviewItem = {
          fileId: previewFileId(preview),
          previewId: preview.id,
          status:
            preview.status === "ready" || preview.status === "processing" || preview.status === "pending"
              ? preview.status
              : "blocked",
          ...(preview.error ? { error: preview.error } : {}),
          ...(preview.fieldDiffs.length ? { fieldDiffs: preview.fieldDiffs } : {}),
          ...(preview.unchangedFieldDiffs.length ? { unchangedFieldDiffs: preview.unchangedFieldDiffs } : {}),
          ...(preview.pathDiff ? { pathDiff: preview.pathDiff } : {}),
          ...(preview.proposedCrawlerData ? { proposedCrawlerData: preview.proposedCrawlerData } : {}),
          ...(preview.imageAlternatives ? { imageAlternatives: preview.imageAlternatives } : {}),
          ...(preview.poster ? { poster: preview.poster } : {}),
          ...(preview.landscape ? { landscape: preview.landscape } : {}),
          ...(preview.nfoTitle ? { nfoTitle: preview.nfoTitle } : {}),
          ...(preview.translationError ? { translationError: preview.translationError } : {}),
          affectedFiles: preview.affectedFiles,
          additions: preview.additions,
        };
        return [item.fileId, item];
      }),
    ),
    itemResults: snapshot.currentBatch
      ? Object.fromEntries(
          snapshot.currentBatch.items.flatMap((item): Array<[string, MaintenanceItemResult]> => {
            const fileId = fileIdByPreviewId.get(item.selection.previewId);
            if (!fileId) return [];
            const result = item.result;
            return [
              [
                fileId,
                {
                  fileId,
                  batchId: snapshot.currentBatch?.id,
                  status: result?.status ?? item.status,
                  ...(result?.error ? { error: result.error } : {}),
                },
              ],
            ];
          }),
        )
      : {},
    fieldSelections: Object.fromEntries(
      Object.entries(snapshot.draft.fieldSelections).flatMap(([previewId, selection]) => {
        const fileId = fileIdByPreviewId.get(previewId);
        return fileId ? [[fileId, selection]] : [];
      }),
    ),
  };
};

const selectMaintenanceSnapshotView = (state: MaintenanceState): MaintenanceSnapshotView => {
  const snapshot = state.snapshot;
  if (!snapshot) return EMPTY_MAINTENANCE_SNAPSHOT_VIEW;

  const cached = maintenanceSnapshotViews.get(snapshot);
  if (cached) return cached;

  const view = buildMaintenanceSnapshotView(snapshot);
  maintenanceSnapshotViews.set(snapshot, view);
  return view;
};

const initialState = () => ({
  snapshot: null as MaintenanceActiveSessionSnapshot | null,
  retiredSessionIds: [] as string[],
  draftEdits: {} as MaintenanceState["draftEdits"],
  selectedIds: [] as string[],
  activeId: null as string | null,
  presetId: "import_local" as MaintenancePresetId,
  filter: "all" as MaintenanceFilter,
  pending: false,
  error: null as string | null,
});

export const selectMaintenanceEntries = (state: MaintenanceState): LocalScanEntry[] =>
  selectMaintenanceSnapshotView(state).entries;

export const selectMaintenancePreviewResults = (state: MaintenanceState): Record<string, MaintenancePreviewItem> =>
  selectMaintenanceSnapshotView(state).previewResults;

export const selectMaintenanceItemResults = (state: MaintenanceState): Record<string, MaintenanceItemResult> =>
  selectMaintenanceSnapshotView(state).itemResults;

export const selectMaintenanceExecutionStatus = (state: MaintenanceState): MaintenanceExecutionStatus => {
  const session = state.snapshot;
  if (!session) return state.pending ? "previewing" : "idle";
  if (session.status === "paused" || session.status === "stopping") return session.status;
  if (session.status === "discovering") return "scanning";
  if (session.status === "queued" || session.status === "running") {
    return session.phase === "preview" ? "previewing" : "executing";
  }
  return "idle";
};

export const selectMaintenanceProgress = (state: MaintenanceState): number =>
  state.snapshot?.totalEntries ? Math.round((state.snapshot.completedEntries / state.snapshot.totalEntries) * 100) : 0;

export const selectMaintenanceFieldSelections = (state: MaintenanceState) =>
  selectMaintenanceSnapshotView(state).fieldSelections;

// Applied previews leave the list, so a run whose every change went in has nothing left to show and frees the workbench.
export const selectMaintenanceHasWork = (state: MaintenanceState): boolean =>
  state.pending ||
  Boolean(
    state.snapshot &&
      !(state.snapshot.phase === "apply" && state.snapshot.status === "completed" && !state.snapshot.previews.length),
  );
export const selectMaintenanceSessionId = (state: MaintenanceState): string => state.snapshot?.id ?? "";

export const useMaintenanceStore = create<MaintenanceState>()((set) => ({
  ...initialState(),
  setSnapshot: (snapshot) =>
    set((state) => {
      if (snapshot && state.retiredSessionIds.includes(snapshot.id)) return state;
      const sameSession = state.snapshot?.id === snapshot?.id;
      const entries = new Set(snapshot?.previews.map(previewFileId));
      const previousEntries = new Set(state.snapshot?.previews.map(previewFileId));
      const draftEdits = sameSession ? state.draftEdits : {};
      return {
        snapshot: snapshot && withDraftEdits(snapshot, draftEdits),
        draftEdits,
        retiredSessionIds:
          state.snapshot && !sameSession ? [...state.retiredSessionIds, state.snapshot.id] : state.retiredSessionIds,
        presetId: snapshot?.presetId ?? state.presetId,
        selectedIds: sameSession
          ? [
              ...state.selectedIds.filter((id) => entries.has(id)),
              ...[...entries].filter((id) => !previousEntries.has(id)),
            ]
          : [...entries],
        activeId: state.activeId && entries.has(state.activeId) ? state.activeId : ([...entries][0] ?? null),
        pending: false,
        error: null,
      };
    }),
  selectFieldSide: (previewId, field, side) =>
    set(({ snapshot, draftEdits }) => {
      if (!snapshot) return {};
      const next = { ...draftEdits, [previewId]: { ...draftEdits[previewId], [field]: side } };
      return { draftEdits: next, snapshot: withDraftEdits(snapshot, next) };
    }),
  discardDraftEdits: (previewId) => set(({ draftEdits: { [previewId]: _, ...draftEdits } }) => ({ draftEdits })),
  setPresetId: (presetId) => set({ presetId }),
  setActiveId: (activeId) => set({ activeId }),
  toggleSelectedIds: (ids) =>
    set((state) => {
      const selected = new Set(state.selectedIds);
      const deselect = ids.every((id) => selected.has(id));
      for (const id of ids) {
        if (deselect) selected.delete(id);
        else selected.add(id);
      }
      return { selectedIds: [...selected] };
    }),
  setFilter: (filter) => set({ filter }),
  setPending: (pending) => set({ pending }),
  setError: (error) => set({ error, pending: false }),
  reset: () =>
    set((state) => ({
      ...initialState(),
      retiredSessionIds: state.snapshot ? [...state.retiredSessionIds, state.snapshot.id] : state.retiredSessionIds,
    })),
}));

export const applyMaintenanceSessionSnapshot = (snapshot: MaintenanceActiveSessionSnapshot | null): void =>
  useMaintenanceStore.getState().setSnapshot(snapshot);
export const changeMaintenancePreset = (presetId: MaintenancePresetId): void =>
  useMaintenanceStore.setState((state) => ({
    presetId,
    retiredSessionIds: state.snapshot ? [...state.retiredSessionIds, state.snapshot.id] : state.retiredSessionIds,
    snapshot: null,
    draftEdits: {},
    selectedIds: [],
    activeId: null,
    error: null,
  }));
export const toggleMaintenanceSelectedIds = (ids: string[]): void =>
  useMaintenanceStore.getState().toggleSelectedIds(ids);
export const resetMaintenanceSession = (): void => useMaintenanceStore.getState().reset();
