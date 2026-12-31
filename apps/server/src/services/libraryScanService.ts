import { type MediaRoot, resolveRootRelativePath } from "@mdcz/media-store";
import {
  checkLibraryFiles,
  type MediaLibrary,
  type MediaLibraryService,
  resolveLibraryIdentities,
} from "@mdcz/runtime/library";
import { type MaintenanceRuntime, MaintenanceSessionCoordinator } from "@mdcz/runtime/maintenance";
import { createDirectoryScope } from "@mdcz/runtime/scrape";
import { LibraryTaskGate } from "@mdcz/runtime/tasks";
import { toErrorMessage } from "@mdcz/shared/error";
import { libraryFolder } from "@mdcz/shared/mediaLibrary";
import type { LibraryScan } from "@mdcz/shared/serverDtos";
import type { TaskEventBus } from "../taskEvents";
import { createMaintenancePorts } from "./maintenanceService";
import type { MediaRootService } from "./mediaRootService";
import type { ServerPersistenceService } from "./persistenceService";

interface ActiveScan {
  report: LibraryScan;
  controller: AbortController;
}

export class LibraryScanService {
  private readonly scans = new Map<string, ActiveScan>();
  private readonly running = new Set<Promise<void>>();
  /** Libraries may share an output directory, and adding from two scans at once would record its movies twice. */
  private queue: Promise<unknown> = Promise.resolve();
  private adding = 0;

  constructor(
    private readonly persistence: ServerPersistenceService,
    private readonly mediaRoots: MediaRootService,
    private readonly libraries: MediaLibraryService,
    private readonly runtime: MaintenanceRuntime,
    private readonly taskGate: LibraryTaskGate,
    private readonly taskEvents: TaskEventBus,
  ) {
    // Checking the recorded files only reads, so it holds nothing up. A cancelled scan still finishes the movie it is
    // adding.
    taskGate.track("scan", () => this.adding > 0);
  }

  async start(id: string): Promise<LibraryScan> {
    const library = await this.libraries.get(id);
    const active = this.scans.get(id);
    if (active?.report.status === "running") return { ...active.report };
    this.taskGate.assertAvailable("scan");
    const scan: ActiveScan = {
      report: { status: "running", current: 0, total: 0, problems: [] },
      controller: new AbortController(),
    };
    this.scans.set(id, scan);
    this.adding += 1;
    const added = this.queue
      .then(() => this.addNewMovies(library, scan))
      .finally(() => {
        this.adding -= 1;
      });
    this.queue = added.catch(() => undefined);
    const run = this.run(library, scan, added).finally(() => this.running.delete(run));
    this.running.add(run);
    return { ...scan.report };
  }

  /** The scan in progress, or the last that checked the files; one stopped before that keeps the findings before it. */
  async report(id: string): Promise<LibraryScan | null> {
    const { mediaLibraries } = (await this.persistence.getState()).repositories;
    const report = this.scans.get(id)?.report;
    if (report?.status === "running") return { ...report };
    const json = mediaLibraries.loadScanReport(id);
    if (!json) return report ? { ...report } : null;
    const saved = JSON.parse(json) as LibraryScan;
    return report ? { ...saved, status: report.status, error: report.error } : saved;
  }

  async cancel(id: string): Promise<LibraryScan | null> {
    const scan = this.scans.get(id);
    if (scan?.report.status === "running") {
      scan.report.status = "cancelled";
      scan.controller.abort();
    }
    return await this.report(id);
  }

  clear(id: string): void {
    this.scans.get(id)?.controller.abort();
    this.scans.delete(id);
  }

  async close(): Promise<void> {
    for (const id of this.scans.keys()) this.clear(id);
    await Promise.all(this.running);
  }

  private async run(
    library: MediaLibrary,
    { report, controller: { signal } }: ActiveScan,
    adding: ReturnType<LibraryScanService["addNewMovies"]>,
  ): Promise<void> {
    try {
      // A folder that can't be scanned, such as one on an unmounted disk, still leaves the recorded files to check.
      const added = await adding.catch((error) => ({ error: toErrorMessage(error) }));
      signal.throwIfAborted();
      const { repositories } = await this.persistence.getState();
      const files = repositories.library.listFilesForCheck(library);
      report.total = report.current + files.length;
      const roots = new Map((await this.mediaRoots.listRoots()).map((root) => [root.id, root]));
      const problems = await checkLibraryFiles(files, roots, library, {
        signal,
        onChecked: () => {
          report.current += 1;
        },
      });
      signal.throwIfAborted();
      Object.assign(report, added, {
        problems,
        status: "error" in added ? "failed" : "completed",
        checkedAt: Date.now(),
      });
      repositories.mediaLibraries.saveScanReport(library.id, JSON.stringify(report));
    } catch (error) {
      if (signal.aborted) return;
      report.status = "failed";
      report.error = toErrorMessage(error);
    }
  }

  /** Records the movies only the library's folder knows of. Their files are read and never changed. */
  private async addNewMovies(
    library: MediaLibrary,
    { report, controller: { signal } }: ActiveScan,
  ): Promise<Pick<LibraryScan, "added" | "unscraped" | "rejected" | "inaccessible">> {
    signal.throwIfAborted();
    const scanDir = libraryFolder(library);
    const configuration = await this.runtime.getConfiguration();
    const { root } = await this.mediaRoots.admitDirectory({ hostPath: scanDir });
    const { repositories } = await this.persistence.getState();
    const recorded = repositories.library.listFilesForCheck(library).length;
    const ports = createMaintenancePorts(this.persistence, this.mediaRoots);
    let read = 0;
    let inaccessible: LibraryScan["inaccessible"];
    const coordinator = new MaintenanceSessionCoordinator({
      ...ports,
      runtime: this.runtime,
      // This service already holds the library.
      taskGate: new LibraryTaskGate(),
      discoverDirectory: async (scope, configuration, signal, onProgress, inventory) => {
        const refs = await ports.discoverDirectory(
          scope,
          configuration,
          signal,
          (progress) => {
            if (progress.skipped) inaccessible = { count: progress.skipped, paths: progress.warnings };
            onProgress(progress);
          },
          inventory,
        );
        const roots = new Map<string, MediaRoot>((await this.mediaRoots.listRoots()).map((root) => [root.id, root]));
        const media = await resolveLibraryIdentities(
          repositories.library,
          inventory,
          refs.map((ref) => {
            const root = roots.get(ref.rootId);
            if (!root) throw new Error(`Media root not found: ${ref.rootId}`);
            return resolveRootRelativePath(root, ref.relativePath);
          }),
        );
        return refs.filter((_, index) => !media[index].inLibrary);
      },
      events: {
        publish: (event) => {
          if (event.kind !== "session-changed" || event.session.totalEntries === null) return;
          const { phase, completedEntries, totalEntries } = event.session;
          if (phase === "preview") read = totalEntries;
          report.current = phase === "preview" ? completedEntries : read + completedEntries;
          // Each new movie is read, added and then checked with the recorded ones.
          report.total = read * 3 + recorded;
        },
      },
    });
    const stop = () => void coordinator.close();
    signal.addEventListener("abort", stop, { once: true });
    try {
      signal.throwIfAborted();
      const preview = await coordinator.startPreview({
        rootId: root.id,
        presetId: "import_local",
        refs: [],
        libraryId: library.id,
        directoryScope: createDirectoryScope({ scanDir, recursive: true }, scanDir, configuration),
        configuration,
      });
      const { items } = await preview.completion;
      const rejected = items.flatMap(({ status, entry, error }) =>
        status === "blocked" ? [{ path: entry.fileInfo.filePath, error: error ?? "" }] : [],
      );
      const ready = new Map(
        items
          .filter(({ status, files }) => status === "ready" && files?.some((file) => file.nfoPath))
          .map((item) => [item.id, item]),
      );
      const unscraped = items.length - rejected.length - ready.size;
      if (!ready.size) return { added: 0, unscraped, rejected, inaccessible };
      const apply = await coordinator.beginApply({
        sessionId: preview.session.id,
        selections: [...ready.keys()].map((previewId) => ({ previewId })),
      });
      const { applied } = await apply.completion;
      let added = 0;
      for (const { previewId, status, error } of applied) {
        const item = ready.get(previewId);
        if (!item) continue;
        if (status === "success") {
          added += 1;
          repositories.pending.deleteFiles(item.movieGroup.files);
        } else rejected.push({ path: item.entry.fileInfo.filePath, error: error ?? "" });
      }
      // Announced at once, so the counts are current when the scan reports that it is done.
      if (added) this.taskEvents.invalidate("library", "pending");
      return { added, unscraped, rejected, inaccessible };
    } finally {
      signal.removeEventListener("abort", stop);
      await coordinator.close();
    }
  }
}
