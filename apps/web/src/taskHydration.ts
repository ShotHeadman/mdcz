import type { ScrapeLiveRunsResponse, ScrapeRunSnapshotDto, ScrapeSnapshotInput } from "@mdcz/shared/serverDtos";
import {
  selectIsScraping,
  selectScrapeResults,
  selectScrapeTaskId,
  useScrapeStore,
} from "@mdcz/views/state/scrapeStore";
import { useUIStore } from "@mdcz/views/state/uiStore";
import { api } from "./client";

export const selectActiveLiveScrapeRun = (
  runs: ScrapeRunSnapshotDto[],
  previousActiveRunId: string,
): ScrapeRunSnapshotDto | null =>
  runs.find((run) => run.task.id === previousActiveRunId) ??
  runs.find((run) => run.task.status === "running") ??
  runs.toSorted((left, right) => right.task.createdAt.localeCompare(left.task.createdAt))[0] ??
  null;

/** Live runs omit finished ones, so a run that ends at once, such as a folder with nothing left, is shown by its id. */
export const showScrapeRun = async ({ runId }: { runId: string }): Promise<void> => {
  useScrapeStore.getState().setSnapshot(await api.scrape.snapshot({ taskId: runId }));
};

/** Only what changed since the page last read a run is asked for, so a long run isn't sent again with every update. */
const heldRun = ({ task, libraryRevision }: ScrapeRunSnapshotDto): ScrapeSnapshotInput => ({
  taskId: task.id,
  known: { revision: task.revision, libraryRevision },
});

const applyChanges = (held: ScrapeRunSnapshotDto, changed: ScrapeRunSnapshotDto): ScrapeRunSnapshotDto => {
  const items = new Map([...held.items, ...changed.items].map((item) => [item.id, item]));
  return { ...changed, items: [...items.values()] };
};

export const readScrapeRunsSnapshot = async (): Promise<ScrapeLiveRunsResponse> => {
  const { snapshot: held } = useScrapeStore.getState();
  const { runs } = await api.scrape.liveRuns({ held: held ? heldRun(held) : undefined });
  if (held && selectIsScraping(useScrapeStore.getState()) && !runs.some((run) => run.task.id === held.task.id)) {
    runs.push(await api.scrape.snapshot(heldRun(held)));
  }
  return { runs: runs.map((run) => (held?.task.id === run.task.id ? applyChanges(held, run) : run)) };
};

/** Finished runs are no longer live, but the movies they published keep changing with the library. */
export const readFinishedScrapeRuns = async (): Promise<ScrapeRunSnapshotDto[]> => {
  const state = useScrapeStore.getState();
  const finished = [...state.ancestors, ...(state.snapshot && !selectIsScraping(state) ? [state.snapshot] : [])];
  return await Promise.all(finished.map(async (run) => applyChanges(run, await api.scrape.snapshot(heldRun(run)))));
};

export const applyScrapeLiveRunsSnapshot = (runs: ScrapeRunSnapshotDto[]): void => {
  const selected = selectActiveLiveScrapeRun(runs, selectScrapeTaskId(useScrapeStore.getState()));
  if (!selected) return;

  const scrapeStore = useScrapeStore.getState();
  scrapeStore.setSnapshot(selected);
  const results = selectScrapeResults(useScrapeStore.getState());
  const uiStore = useUIStore.getState();
  if (uiStore.selectedResultId && !results.some((result) => result.fileId === uiStore.selectedResultId)) {
    uiStore.setSelectedResultId(null);
  }
};
