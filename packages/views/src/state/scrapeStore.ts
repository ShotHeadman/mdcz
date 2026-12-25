import type { ActorSyncJobDto, ScrapeLiveItemDto, ScrapeRunSnapshotDto } from "@mdcz/shared/serverDtos";
import type { ScrapeResult } from "@mdcz/shared/types";
import { create } from "zustand";

export type ScrapeStatus = "idle" | "running" | "stopping" | "paused";

interface ScrapeState {
  snapshot: ScrapeRunSnapshotDto | null;
  /** Earlier runs of the current retry chain, oldest first. */
  ancestors: ScrapeRunSnapshotDto[];
  retiredTaskIds: string[];
  pending: boolean;
  error: string | null;
  /** Actor syncs after runs, by run; they outlive a workbench reset because the host keeps running them. */
  actorSyncs: Record<string, ActorSyncJobDto>;
  setSnapshot(snapshot: ScrapeRunSnapshotDto | null): void;
  setActorSync(job: ActorSyncJobDto): void;
  setPending(pending: boolean): void;
  setError(error: string | null): void;
  reset(): void;
}

const initialState = () => ({
  snapshot: null as ScrapeRunSnapshotDto | null,
  ancestors: [] as ScrapeRunSnapshotDto[],
  retiredTaskIds: [] as string[],
  pending: false,
  error: null as string | null,
});

export const useScrapeStore = create<ScrapeState>()((set) => ({
  ...initialState(),
  actorSyncs: {},
  setActorSync: (job) => set((state) => ({ actorSyncs: { ...state.actorSyncs, [job.runId]: job } })),
  setSnapshot: (snapshot) => {
    if (!snapshot) return;
    set((state) => {
      const ancestorIndex = state.ancestors.findIndex((run) => run.task.id === snapshot.task.id);
      if (ancestorIndex >= 0) {
        return snapshot.task.revision < state.ancestors[ancestorIndex].task.revision
          ? state
          : { ancestors: state.ancestors.with(ancestorIndex, snapshot) };
      }
      if (state.retiredTaskIds.includes(snapshot.task.id)) return state;
      const previous = state.snapshot;
      if (!previous || previous.task.id !== snapshot.task.id) {
        return {
          snapshot,
          // A directory rerun lists everything it found itself; only a retry run needs its chain beneath it.
          ancestors:
            previous && snapshot.task.previousTaskId === previous.task.id && !snapshot.directorySource
              ? [...state.ancestors, previous]
              : [],
          retiredTaskIds: previous ? [...state.retiredTaskIds, previous.task.id] : state.retiredTaskIds,
          error: null,
        };
      }

      if (snapshot.task.revision < previous.task.revision) {
        return state;
      }

      return { snapshot, error: null };
    });
  },
  setPending: (pending) => set({ pending }),
  setError: (error) => set({ error, pending: false }),
  reset: () =>
    set((state) => ({
      ...initialState(),
      retiredTaskIds: state.snapshot ? [...state.retiredTaskIds, state.snapshot.task.id] : state.retiredTaskIds,
    })),
}));

export const beginScrapeTask = (retryTaskId?: string): void =>
  useScrapeStore.setState((state) => ({
    pending: true,
    error: null,
    retiredTaskIds: retryTaskId ? state.retiredTaskIds.filter((id) => id !== retryTaskId) : state.retiredTaskIds,
  }));

export const runScrapeRequest = async <T>(request: () => Promise<T>, retryTaskId?: string): Promise<T> => {
  beginScrapeTask(retryTaskId);
  try {
    return await request();
  } catch (error) {
    useScrapeStore.getState().setError(error instanceof Error ? error.message : String(error));
    throw error;
  } finally {
    useScrapeStore.getState().setPending(false);
  }
};

const liveItemToScrapeResult = (item: ScrapeLiveItemDto, runId: string): ScrapeResult => ({
  ...(item.resultId ? { resultId: item.resultId } : {}),
  artworkRevision: runId,
  fileId: item.id,
  existingVersions: item.existingVersions,
  removed: item.removed,
  rootId: item.rootId,
  relativePath: item.relativePath,
  fileName: item.fileName,
  status: item.status,
  ...(item.crawlerData ? { crawlerData: item.crawlerData } : {}),
  ...(item.error ? { error: item.error } : {}),
  ...(item.outputRootId && item.outputRelativePath
    ? { output: { rootId: item.outputRootId, relativePath: item.outputRelativePath } }
    : {}),
  ...(item.nfoRootId && item.nfoRelativePath
    ? { nfo: { rootId: item.nfoRootId, relativePath: item.nfoRelativePath } }
    : {}),
  assets: item.assets,
});

const EMPTY_SCRAPE_RESULTS: ScrapeResult[] = [];
let lastResults: Pick<ScrapeState, "snapshot" | "ancestors"> & { results: ScrapeResult[] } = {
  snapshot: null,
  ancestors: [],
  results: EMPTY_SCRAPE_RESULTS,
};

export const selectScrapeSnapshot = (state: ScrapeState): ScrapeRunSnapshotDto | null => state.snapshot;
export const selectScrapeTaskId = (state: ScrapeState): string => state.snapshot?.task.id ?? "";

/** A retry run only holds the retried items, so the batch view overlays it on the earlier runs of its chain. */
export const selectScrapeResults = ({ snapshot, ancestors }: ScrapeState): ScrapeResult[] => {
  if (!snapshot) return EMPTY_SCRAPE_RESULTS;
  if (lastResults.snapshot === snapshot && lastResults.ancestors === ancestors) return lastResults.results;

  const items = new Map<string, { item: ScrapeLiveItemDto; runId: string }>();
  for (const run of [...ancestors, snapshot]) {
    for (const item of run.items) items.set(`${item.rootId}\0${item.relativePath}`, { item, runId: run.task.id });
  }
  const results = [...items.values()].map(({ item, runId }) => liveItemToScrapeResult(item, runId));
  lastResults = { snapshot, ancestors, results };
  return results;
};

export const selectScrapeStatus = (state: ScrapeState): ScrapeStatus => {
  const status = selectScrapeSnapshot(state)?.task.status;
  if (status === "paused" || status === "stopping") return status;
  return status === "queued" || status === "discovering" || status === "running" ? "running" : "idle";
};

export const selectIsScraping = (state: ScrapeState): boolean => selectScrapeStatus(state) !== "idle";
export const selectScrapeHasWork = (state: ScrapeState): boolean => selectIsScraping(state) || state.snapshot !== null;
export const selectScrapeProgress = (state: ScrapeState): number => selectScrapeSnapshot(state)?.progress.percent ?? 0;
