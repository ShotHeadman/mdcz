import { MaintenanceSession } from "@mdcz/runtime/maintenance";
import { openNewWorkbenchTask, resetScrapeWorkbenchToSetup } from "@mdcz/views/adapters/workbenchSession";
import {
  changeMaintenancePreset,
  selectMaintenanceEntries,
  selectMaintenanceHasWork,
  selectMaintenanceProgress,
  useMaintenanceStore,
} from "@mdcz/views/state/maintenanceStore";
import { selectScrapeHasWork, selectScrapeResults, useScrapeStore } from "@mdcz/views/state/scrapeStore";
import { useUIStore } from "@mdcz/views/state/uiStore";
import { useWorkbenchTaskStore } from "@mdcz/views/state/workbenchTaskStore";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildFailedScrapeSnapshot, buildScrapeSnapshot } from "./scrapeTestSupport";

describe("workbench session scrape setup", () => {
  beforeEach(() => {
    useScrapeStore.getState().reset();
    useMaintenanceStore.getState().reset();
    useScrapeStore.setState({ retiredTaskIds: [] });
    useMaintenanceStore.setState({ retiredSessionIds: [] });
    useWorkbenchTaskStore.getState().reset();
    useUIStore.getState().setSelectedResultId(null);
    useUIStore.getState().setWorkbenchMode("scrape");
  });

  it("keeps the processing queue after a scrape completes in this window", () => {
    useScrapeStore.getState().setSnapshot(buildScrapeSnapshot());
    expect(selectScrapeHasWork(useScrapeStore.getState())).toBe(true);
    expect(selectScrapeResults(useScrapeStore.getState())).toHaveLength(1);
  });

  it("stays on setup after return even if live status is refreshed with null", () => {
    const snapshot = buildFailedScrapeSnapshot();
    useScrapeStore.getState().setSnapshot(snapshot);
    useUIStore.getState().setSelectedResultId("root-1:ABC-001.mp4");

    resetScrapeWorkbenchToSetup();
    expect(selectScrapeHasWork(useScrapeStore.getState())).toBe(false);
    expect(useUIStore.getState().selectedResultId).toBeNull();

    useScrapeStore.getState().setSnapshot(null);
    expect(selectScrapeHasWork(useScrapeStore.getState())).toBe(false);
    expect(selectScrapeResults(useScrapeStore.getState())).toEqual([]);
  });

  it("hydrates incremental import_local previews, holds the workbench until every change is applied, and rejects retired sessions", () => {
    const refs = ["one.mp4", "two.mp4"].map((relativePath) => ({ rootId: "root-1", relativePath }));
    const session = new MaintenanceSession({
      id: "maintenance-1",
      rootId: "root-1",
      presetId: "import_local",
      refs,
    });
    session.startRunning();
    useMaintenanceStore.getState().setSnapshot(session.snapshot());
    expect(selectMaintenanceEntries(useMaintenanceStore.getState())).toEqual([]);

    for (const ref of refs) {
      session.commitPreview({
        ...ref,
        status: "ready",
        error: null,
        fieldDiffs: [],
        unchangedFieldDiffs: [],
        pathDiff: null,
        proposedCrawlerData: null,
        entry: {
          ref,
          fileId: `${ref.rootId}:${ref.relativePath}`,
          fileInfo: {
            filePath: `/media/${ref.relativePath}`,
            fileName: ref.relativePath,
            extension: ".mp4",
            number: ref.relativePath,
            isSubtitled: false,
          },
          nfoPaths: [],
          assets: { sceneImages: [], actorPhotos: [] },
          crawlerData: { title: ref.relativePath, number: ref.relativePath, actors: [], genres: [], scene_images: [] },
          currentDir: "/media",
        },
      });
      useMaintenanceStore.getState().setSnapshot(session.snapshot());
      if (ref.relativePath === "one.mp4") {
        expect(selectMaintenanceProgress(useMaintenanceStore.getState())).toBe(50);
        useMaintenanceStore.getState().toggleSelectedIds(["root-1:one.mp4"]);
      }
    }
    session.finish("completed", null);
    const completed = session.snapshot();
    useMaintenanceStore.getState().setSnapshot(completed);
    expect(selectMaintenanceEntries(useMaintenanceStore.getState())).toHaveLength(2);
    expect(selectMaintenanceProgress(useMaintenanceStore.getState())).toBe(100);
    expect(useMaintenanceStore.getState().selectedIds).toEqual(["root-1:two.mp4"]);

    // Applied previews leave the list; a failed one stays for a retry and keeps the run on the workbench.
    const applied = { ...completed, phase: "apply" as const };
    useMaintenanceStore
      .getState()
      .setSnapshot({ ...applied, previews: [{ ...completed.previews[0], status: "failed" }] });
    expect(selectMaintenanceHasWork(useMaintenanceStore.getState())).toBe(true);
    useMaintenanceStore.getState().setSnapshot({ ...applied, previews: [] });
    expect(selectMaintenanceHasWork(useMaintenanceStore.getState())).toBe(false);

    changeMaintenancePreset("local_organize");
    useMaintenanceStore.getState().setSnapshot(completed);
    expect(useMaintenanceStore.getState().snapshot).toBeNull();
    expect(useMaintenanceStore.getState().presetId).toBe("local_organize");
  });

  it("opens a new task from Overview over a finished result but never over a preview awaiting review", async () => {
    const discard = vi.fn(async () => undefined);
    useScrapeStore.getState().setSnapshot(buildScrapeSnapshot());
    await openNewWorkbenchTask("maintenance", discard);
    expect(selectScrapeHasWork(useScrapeStore.getState())).toBe(false);
    expect(useUIStore.getState().workbenchMode).toBe("maintenance");
    expect(discard).not.toHaveBeenCalled();

    const session = new MaintenanceSession({
      id: "maintenance-2",
      rootId: "root-1",
      presetId: "import_local",
      refs: [{ rootId: "root-1", relativePath: "one.mp4" }],
    });
    session.startRunning();
    session.finish("completed", null);
    useMaintenanceStore.getState().setSnapshot(session.snapshot());
    await openNewWorkbenchTask("scrape", discard);
    expect(useMaintenanceStore.getState().snapshot).not.toBeNull();
    expect(discard).not.toHaveBeenCalled();
  });
});
