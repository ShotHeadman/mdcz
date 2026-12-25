import { afterEach, describe, expect, it, vi } from "vitest";
import { InactiveMaintenanceSessionError, MaintenanceSession } from "./MaintenanceSession";

const createSession = () =>
  new MaintenanceSession({
    id: "maintenance-1",
    rootId: "root-1",
    presetId: "local_organize",
    movies: ["one", "two"].map((name) => ({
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
    })),
    now: new Date("2026-01-01T00:00:00.000Z"),
  });

describe("MaintenanceSession", () => {
  afterEach(() => vi.useRealTimers());

  it("owns transitions, monotonic progress, and immutable snapshots", () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00.000Z") });
    const session = createSession();
    session.startRunning();
    expect(session.snapshot().previews.map((preview) => [preview.relativePath, preview.status])).toEqual([
      ["one.mp4", "pending"],
      ["two.mp4", "pending"],
    ]);
    expect(session.progress()).toMatchObject({ totalEntries: 2, completedEntries: 0, successCount: 0 });

    const [one] = session.pendingPreviews();
    if (!one) throw new Error("Expected a pending preview");
    session.markPreviewProcessing(one.id);
    expect(session.snapshot().previews[0]?.status).toBe("processing");
    expect(session.pendingPreviews().map((preview) => preview.relativePath)).toEqual(["two.mp4"]);

    session.commitPreview(one.id, { status: "ready" });
    const first = session.snapshot();
    expect(first).toMatchObject({ status: "running", completedEntries: 1, successCount: 1 });
    const [firstRef] = first.refs;
    const [firstPreview] = first.previews;
    if (!firstRef || !firstPreview) throw new Error("Expected preview snapshot");
    firstRef.relativePath = "mutated.mp4";
    firstPreview.status = "failed";
    expect(session.snapshot().refs[0]).toEqual({ rootId: "root-1", relativePath: "one.mp4" });
    expect(session.snapshot().successCount).toBe(1);

    vi.advanceTimersByTime(5_000);
    session.finish("completed", null);
    const previewId = session.snapshot().previews[0]?.id;
    if (!previewId) throw new Error("Expected preview ID");
    session.beginApply([{ previewId }]);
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
