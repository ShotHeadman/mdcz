import { selectIsScraping, selectScrapeTaskId, useScrapeStore } from "@mdcz/views/state/scrapeStore";
import { useUIStore } from "@mdcz/views/state/uiStore";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildFailedScrapeSnapshot,
  buildScrapeLiveItem,
  buildScrapeSnapshot,
} from "../../../tests/unit/renderer/scrapeTestSupport";
import { api } from "./client";
import { applyScrapeLiveRunsSnapshot, readScrapeRunsSnapshot, selectActiveLiveScrapeRun } from "./taskHydration";

describe("applyScrapeLiveRunsSnapshot", () => {
  afterEach(() => vi.restoreAllMocks());
  beforeEach(() => {
    useScrapeStore.getState().reset();
    useScrapeStore.setState({ retiredTaskIds: [] });
    useUIStore.getState().setSelectedResultId(null);
  });

  it("does not clear this session's finished results when liveRuns is empty", () => {
    const finished = buildScrapeSnapshot();
    useScrapeStore.getState().setSnapshot(finished);
    useUIStore.getState().setSelectedResultId("root-1:ABC-001.mp4");

    applyScrapeLiveRunsSnapshot([]);

    expect(useScrapeStore.getState().snapshot).toBe(finished);
    expect(selectScrapeTaskId(useScrapeStore.getState())).toBe("task-1");
    expect(useUIStore.getState().selectedResultId).toBe("root-1:ABC-001.mp4");
  });

  it("adds the changed items to a live run, then retains its terminal snapshot when the run leaves liveRuns", async () => {
    const task = { ...buildScrapeSnapshot().task, id: "live-1", status: "running" as const, completedAt: null };
    const first = buildScrapeLiveItem({ id: "first", status: "success", revision: 1 });
    const running = buildScrapeSnapshot({
      task: { ...task, revision: 2 },
      items: [first, buildScrapeLiveItem({ id: "second", status: "processing", revision: 2 })],
      libraryRevision: 5,
    });
    applyScrapeLiveRunsSnapshot([running]);
    expect(selectScrapeTaskId(useScrapeStore.getState())).toBe("live-1");

    const second = buildScrapeLiveItem({ id: "second", status: "failed", revision: 3 });
    const readLive = vi
      .spyOn(api.scrape, "liveRuns")
      .mockResolvedValueOnce({
        runs: [buildScrapeSnapshot({ task: { ...task, revision: 3 }, items: [second], libraryRevision: 6 })],
      })
      .mockResolvedValue({ runs: [] });
    applyScrapeLiveRunsSnapshot((await readScrapeRunsSnapshot()).runs);
    expect(readLive).toHaveBeenLastCalledWith({
      held: { taskId: "live-1", known: { revision: 2, libraryRevision: 5 } },
    });
    expect(useScrapeStore.getState().snapshot).toMatchObject({ items: [first, second], libraryRevision: 6 });

    const readTerminal = vi
      .spyOn(api.scrape, "snapshot")
      .mockResolvedValue(buildFailedScrapeSnapshot({ task: { ...task, status: "failed", revision: 4 }, items: [] }));
    applyScrapeLiveRunsSnapshot((await readScrapeRunsSnapshot()).runs);
    expect(readTerminal).toHaveBeenCalledWith({ taskId: "live-1", known: { revision: 3, libraryRevision: 6 } });
    expect(selectIsScraping(useScrapeStore.getState())).toBe(false);
    expect(useScrapeStore.getState().snapshot?.items).toEqual([first, second]);
    await readScrapeRunsSnapshot();
    expect(readTerminal).toHaveBeenCalledOnce();
    applyScrapeLiveRunsSnapshot([]);
    expect(useScrapeStore.getState().snapshot?.task).toMatchObject({ id: "live-1", status: "failed" });
  });
});

describe("selectActiveLiveScrapeRun", () => {
  it("prefers the run already shown, then a running one, then the newest unfinished one", () => {
    const run = (status: "paused" | "running" | "discovering" | "stopping", createdAt: string) =>
      buildScrapeSnapshot({
        task: { ...buildScrapeSnapshot().task, id: status, status, createdAt, completedAt: null },
      });
    const paused = run("paused", "2026-01-01T00:00:00.000Z");
    const stopping = run("stopping", "2026-01-02T00:00:00.000Z");
    const discovering = run("discovering", "2026-01-03T00:00:00.000Z");
    const running = run("running", "2026-01-01T00:00:00.000Z");
    expect(selectActiveLiveScrapeRun([running, paused], "paused")).toBe(paused);
    expect(selectActiveLiveScrapeRun([discovering, running], "")).toBe(running);
    expect(selectActiveLiveScrapeRun([paused, discovering, stopping], "")).toBe(discovering);
    expect(selectActiveLiveScrapeRun([stopping], "")).toBe(stopping);
  });
});
