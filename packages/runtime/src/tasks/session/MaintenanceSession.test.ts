import { afterEach, describe, expect, it, vi } from "vitest";
import { InactiveMaintenanceSessionError, MaintenanceSession } from "./MaintenanceSession";

const createSession = () =>
  new MaintenanceSession({
    id: "maintenance-1",
    rootId: "root-1",
    presetId: "local_organize",
    movies: ["one", "two", "conflicting"].map((name) => ({
      entry: {
        fileId: `${name}.mp4`,
        ref: { rootId: "root-1", relativePath: `${name}.mp4` },
        fileInfo: {
          filePath: `/media/${name}.mp4`,
          fileName: `${name}.mp4`,
          extension: ".mp4",
          number: name.toUpperCase(),
          isSubtitled: false,
        },
        nfoPaths: [],
        assets: { sceneImages: [], actorPhotos: [] },
        currentDir: "/media",
      },
      movieGroup: {
        movieId: name,
        files: [{ rootId: "root-1", relativePath: `${name}.mp4`, fileId: `${name}.mp4` }],
        assets: [],
      },
      error: name === "conflicting" ? "duplicate part numbers" : undefined,
    })),
    now: new Date("2026-01-01T00:00:00.000Z"),
  });

describe("MaintenanceSession", () => {
  afterEach(() => vi.useRealTimers());

  it("owns transitions, monotonic progress, and immutable snapshots", () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00.000Z") });
    const session = createSession();
    session.startRunning();
    expect(session.snapshot().previews.map((preview) => [preview.relativePath, preview.status, preview.error])).toEqual(
      [
        ["conflicting.mp4", "blocked", "duplicate part numbers"],
        ["one.mp4", "pending", null],
        ["two.mp4", "pending", null],
      ],
    );
    expect(session.progress()).toEqual({ totalEntries: 3, completedEntries: 1, successCount: 0, failedCount: 1 });

    const [one] = session.pendingPreviews();
    if (!one) throw new Error("Expected a pending preview");
    session.markPreviewProcessing(one.id);
    expect(session.preview(one.id)?.status).toBe("processing");
    expect(session.pendingPreviews().map((preview) => preview.relativePath)).toEqual(["two.mp4"]);

    session.commitPreview(one.id, { status: "ready" });
    const first = session.snapshot();
    expect(first).toMatchObject({ status: "running", completedEntries: 2, successCount: 1 });
    const [firstPreview] = first.previews;
    const [firstRef] = firstPreview?.refs ?? [];
    if (!firstRef || !firstPreview) throw new Error("Expected preview snapshot");
    firstRef.relativePath = "mutated.mp4";
    firstPreview.status = "failed";
    expect(session.snapshot().previews[0]?.refs).toEqual([{ rootId: "root-1", relativePath: "conflicting.mp4" }]);
    expect(session.snapshot().successCount).toBe(1);

    vi.advanceTimersByTime(5_000);
    session.finish("completed", null);
    session.beginApply([{ previewId: one.id }]);
    expect(session.progress()).toEqual({ totalEntries: 1, completedEntries: 0, successCount: 0, failedCount: 0 });
    vi.advanceTimersByTime(60_000);
    session.startRunning();
    vi.advanceTimersByTime(1_000);
    const [item] = session.pendingBatchItems();
    if (!item) throw new Error("Expected apply item");
    session.markApplyProcessing(item);
    session.commitItem(item, { status: "success" });
    expect(session.progress()).toEqual({ totalEntries: 1, completedEntries: 1, successCount: 1, failedCount: 0 });
    session.finish("completed", null);
    // The phase timestamps describe the apply alone; the preview's running time carries over, the review does not.
    const { startedAt, completedAt, earlierPhasesMs } = session.snapshot().timestamps;
    expect(earlierPhasesMs + (completedAt?.getTime() ?? 0) - (startedAt?.getTime() ?? 0)).toBe(6_000);
    expect(() => session.startRunning()).toThrow(InactiveMaintenanceSessionError);
  });
});
