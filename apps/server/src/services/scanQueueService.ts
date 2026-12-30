import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  listRootFiles,
  type MediaRoot,
  normalizeHostPath,
  resolveRootFile,
  toRootRelativePath,
} from "@mdcz/media-store";
import type { ScanTask } from "@mdcz/persistence";
import { resolveLibraryIdentities } from "@mdcz/runtime/library";
import {
  createMediaWalkFilters,
  DirectoryInventory,
  excludeGeneratedStrmPaths,
  isPrimaryVideoFile,
} from "@mdcz/runtime/scrape";
import { parseFileInfo, withPartFromRun } from "@mdcz/runtime/scrape/utils/number";
import { CandidatePreview } from "@mdcz/runtime/tasks";
import type {
  LogListResponse,
  ScanCandidatesInput,
  ScanCandidatesResponse,
  ScanTaskDetailResponse,
  ScanTaskDto,
  ScanTaskListResponse,
  TaskEventDto,
  TaskEventListResponse,
} from "@mdcz/shared/serverDtos";
import { toTaskEventDto } from "../taskDto";
import type { TaskEventBus } from "../taskEvents";
import type { ServerConfigService } from "./configService";
import type { MediaRootService } from "./mediaRootService";
import type { ServerPersistenceService } from "./persistenceService";
import { decorateTaskLog } from "./runtimeLogService";

interface ScanFileResult {
  relativePath: string;
  size: number;
  modifiedAt: Date | null;
}

interface ScanDirectoryResult {
  videos: ScanFileResult[];
  directoryCount: number;
}

const SCAN_BACKEND_INTERRUPTED_MESSAGE = "Scan backend restarted and the task was interrupted; please retry the scan";
const SCAN_SERVICE_CLOSED_MESSAGE = "Scan service shut down and the task was interrupted; please retry the scan";

const toIso = (value: Date | null): string | null => value?.toISOString() ?? null;
export class ScanQueueService {
  private readonly previews = new CandidatePreview();
  private readonly queuedTaskIds: string[] = [];
  private drainPromise: Promise<void> | null = null;
  private drainRequested = false;
  private activeScan: { taskId: string; controller: AbortController } | null = null;
  private closing = false;
  private fault: string | null = null;
  private failedExecution: { taskId: string; error: unknown } | null = null;

  constructor(
    private readonly persistence: ServerPersistenceService,
    private readonly mediaRoots: MediaRootService,
    private readonly taskEvents: TaskEventBus,
    private readonly config: ServerConfigService,
  ) {}

  get busy(): boolean {
    return this.activeScan !== null || this.queuedTaskIds.length > 0;
  }

  async start(rootId: string): Promise<ScanTaskDto> {
    this.assertAdmittable();
    await this.mediaRoots.get(rootId);
    const state = await this.persistence.getState();
    const task = await state.repositories.scanTasks.create({ rootId });
    try {
      await this.addEvent(task.id, "queued", "Scan task queued");
      const queuedTask = await this.toDto(task.id);
      this.publishTask(queuedTask);
      return queuedTask;
    } finally {
      this.enqueue(task.id);
    }
  }

  async list(): Promise<ScanTaskListResponse> {
    const state = await this.persistence.getState();
    const tasks = await state.repositories.scanTasks.list();
    return { tasks: await Promise.all(tasks.map((task) => this.toDto(task.id))) };
  }

  async detail(taskId: string): Promise<ScanTaskDetailResponse> {
    return {
      task: await this.toDto(taskId),
      events: (await this.events(taskId)).events,
    };
  }

  async events(taskId: string): Promise<TaskEventListResponse> {
    const state = await this.persistence.getState();
    const events = await state.repositories.scanTasks.listEvents(taskId);
    return { events: events.map(toTaskEventDto) };
  }

  async logs(): Promise<LogListResponse> {
    const state = await this.persistence.getState();
    const tasks = await state.repositories.scanTasks.list();
    const events = await Promise.all(tasks.map((task) => state.repositories.scanTasks.listEvents(task.id)));
    const logs = events
      .flat()
      .map((event) => ({ ...toTaskEventDto(event), source: "task" as const }))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    return { logs };
  }

  async retry(taskId: string): Promise<ScanTaskDto> {
    if (this.closing) throw new Error("Scan queue is closing");
    const state = await this.persistence.getState();
    let task = await state.repositories.scanTasks.get(taskId);
    if (this.fault) {
      const wasQueued = task.status === "queued";
      await this.recover();
      if (wasQueued) return await this.toDto(taskId);
      task = await state.repositories.scanTasks.get(taskId);
    }
    if (task.status === "running" || task.status === "queued") {
      throw new Error("Only completed or failed scan tasks can be retried");
    }
    await this.mediaRoots.get(task.rootId);
    const queued = await state.repositories.scanTasks.requeue(taskId);
    if (!queued) throw new Error(`Failed to requeue scan task: ${taskId}`);
    try {
      await this.addEvent(taskId, "queued", "Scan retry queued");
      const queuedTask = await this.toDto(taskId);
      this.publishTask(queuedTask);
      return queuedTask;
    } finally {
      this.enqueue(taskId);
    }
  }

  async cancelCandidates(scanId: string): Promise<void> {
    await this.previews.cancel(scanId);
  }

  async candidates(input: ScanCandidatesInput): Promise<ScanCandidatesResponse> {
    return await this.previews.run(
      input.scanId ?? randomUUID(),
      async (signal) => await this.scanCandidates(input, signal),
    );
  }

  private async scanCandidates(input: ScanCandidatesInput, signal: AbortSignal): Promise<ScanCandidatesResponse> {
    if (this.closing) throw new Error("Scan queue is closing");
    const configuration = await this.config.get();
    const excludeDirPaths = input.excludeDirPaths?.map((path) => normalizeHostPath(path)) ?? [];
    const admitted = await this.mediaRoots.admitDirectory({ hostPath: input.scanDir });
    const root = admitted.root;
    const hostPath = admitted.hostPath;
    const roots = await this.mediaRoots.listRoots();
    const supported = new Set(
      (input.supportedExtensions ?? []).map((extension) => `.${extension.replace(/^\./u, "").toLowerCase()}`),
    );
    const warnings = { count: 0, paths: [] as string[] };
    const inventory = new DirectoryInventory();
    const files = await listRootFiles(root, toRootRelativePath(root, hostPath), input.recursive, signal, {
      warnings,
      excludeDirectoryPaths: excludeDirPaths,
      excludeFileSymlinks: true,
      deduplicateDirectories: true,
      ...createMediaWalkFilters(configuration, supported.size ? supported : undefined, inventory),
    });
    const { repositories } = await this.persistence.getState();
    const media = await resolveLibraryIdentities(
      repositories.library,
      inventory,
      files.map((file) => file.absolutePath),
    );
    const hints = new Map<string, number>();
    if (input.libraryId) {
      const unownedIndices = media.flatMap(({ inLibrary }, index) => (inLibrary ? [] : [index]));
      if (unownedIndices.length > 0) {
        const library = repositories.mediaLibraries.get(input.libraryId);
        const parsed = files.map((file) => parseFileInfo(file.absolutePath, configuration.scrape));
        const versions = repositories.library.existingVersionCounts(
          library,
          unownedIndices.map((index) => parsed[index].number),
        );
        const groups = new Map<string, { count: number; files: typeof parsed }>();
        for (const file of parsed) {
          const count = versions.get(file.number.trim().toUpperCase());
          if (!count) continue;
          const key = `${path.dirname(file.filePath)}\0${file.number.trim().toUpperCase()}`;
          const group = groups.get(key) ?? { count, files: [] };
          group.files.push(file);
          groups.set(key, group);
        }
        for (const { count, files: group } of groups.values()) {
          const names = group.map((file) => file.fileName);
          for (const file of group) {
            if (!withPartFromRun(file, names, configuration.scrape).part) hints.set(file.filePath, count);
          }
        }
      }
    }
    return {
      warnings,
      candidates: files.map((file, index) => {
        const resolved = resolveRootFile(roots, file.absolutePath);
        const { inLibrary } = media[index];
        return {
          path: file.absolutePath,
          name: path.basename(file.relativePath),
          size: file.size,
          lastModified: file.modifiedAt?.toISOString() ?? null,
          extension: path.extname(file.relativePath).replace(/^\./u, "").toLowerCase(),
          ref: { rootId: resolved.root.id, relativePath: resolved.relativePath },
          inLibrary,
          existingVersions: inLibrary ? undefined : hints.get(file.absolutePath),
        };
      }),
    };
  }

  private async runTask(task: ScanTask): Promise<void> {
    const { id: taskId, rootId } = task;
    const controller = new AbortController();

    try {
      const state = await this.persistence.getState();
      this.activeScan = { taskId, controller };
      await this.addEvent(taskId, "running", "Scanning media directory");
      this.publishTask(await this.toDto(taskId));
      const root = await this.mediaRoots.get(rootId);
      const result = await this.scanDirectory(root, controller.signal);
      controller.signal.throwIfAborted();
      const committed = await state.repositories.scanTasks.complete({
        taskId,
        rootId,
        results: result.videos,
        directoryCount: result.directoryCount,
      });
      if (!committed) return;
      await this.addEvent(
        taskId,
        "completed",
        `Scan complete: ${result.videos.length} videos, ${result.directoryCount} directories`,
      );
      this.publishTask(await this.toDto(taskId));
    } catch (error) {
      if (this.closing && controller.signal.aborted) throw new Error(SCAN_SERVICE_CLOSED_MESSAGE, { cause: error });
      throw error;
    } finally {
      if (this.activeScan?.taskId === taskId) this.activeScan = null;
    }
  }

  private async scanDirectory(root: MediaRoot, signal?: AbortSignal): Promise<ScanDirectoryResult> {
    const files = excludeGeneratedStrmPaths(
      await listRootFiles(root, "", true, signal, {
        filterFile: isPrimaryVideoFile,
      }),
      (file) => file.absolutePath,
    );
    const videos = files.map((file) => ({
      relativePath: file.relativePath,
      size: file.size,
      modifiedAt: file.modifiedAt,
    }));
    const directoryCount = new Set(videos.map((video) => path.posix.dirname(video.relativePath))).size;

    videos.sort((left, right) => left.relativePath.localeCompare(right.relativePath, "zh-CN"));
    return { videos, directoryCount };
  }

  private async toDto(taskId: string): Promise<ScanTaskDto> {
    const state = await this.persistence.getState();
    const task = await state.repositories.scanTasks.get(taskId);
    const root = await state.repositories.mediaRoots.get(task.rootId).catch(() => null);
    const videos = await state.repositories.scanTasks.listScanResults(taskId);
    return {
      id: task.id,
      kind: "scan",
      rootId: task.rootId,
      rootDisplayName: root?.displayName ?? "Unknown media directory",
      status: task.status,
      createdAt: task.createdAt.toISOString(),
      updatedAt: task.updatedAt.toISOString(),
      startedAt: toIso(task.startedAt),
      completedAt: toIso(task.completedAt),
      videoCount: task.videoCount,
      directoryCount: task.directoryCount,
      error: task.error,
      videos: videos.map((result) => result.relativePath),
    };
  }

  private async addEvent(taskId: string, type: string, message: string): Promise<TaskEventDto> {
    const state = await this.persistence.getState();
    const event = await state.repositories.scanTasks.addEvent({ taskId, type, message });
    const dto = toTaskEventDto(event);
    this.taskEvents.log(decorateTaskLog(dto));
    return dto;
  }

  private publishTask(task: ScanTaskDto): void {
    this.taskEvents.lifecycle(task);
    this.taskEvents.invalidate("activity");
  }

  private enqueue(taskId: string): void {
    this.queuedTaskIds.push(taskId);
    this.requestDrain();
  }

  private requestDrain(): void {
    if (this.closing || this.fault) return;
    this.drainRequested = true;
    if (!this.drainPromise) {
      this.drainPromise = this.runDrain();
      void this.drainPromise.catch(() => undefined);
    }
  }

  private async waitForDrain(): Promise<void> {
    while (this.drainPromise) await this.drainPromise;
  }

  private async runDrain(): Promise<void> {
    try {
      do {
        this.drainRequested = false;
        while (!this.closing && !this.fault) {
          const task = await this.claimNext();
          if (!task || this.closing) break;
          try {
            await this.runTask(task);
          } catch (error) {
            this.failedExecution = { taskId: task.id, error };
            await this.failTask(task.id, error);
            this.failedExecution = null;
          }
        }
      } while (!this.closing && !this.fault && this.drainRequested);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.fault = message;
      this.drainRequested = false;
      this.taskEvents.log({
        id: `scan-queue:${Date.now()}`,
        taskId: "scan-queue",
        type: "failed",
        message: `Scan queue stopped draining: ${message}`,
        createdAt: new Date().toISOString(),
        source: "task",
      });
    } finally {
      this.drainPromise = null;
      if (!this.closing && !this.fault && this.drainRequested) this.requestDrain();
    }
  }

  private assertAdmittable(): void {
    if (this.closing) throw new Error("Scan queue is closing");
    if (this.fault) throw new Error(`Scan queue requires repair: ${this.fault}`);
  }

  private async claimNext(): Promise<ScanTask | null> {
    const state = await this.persistence.getState();
    while (true) {
      const taskId = this.queuedTaskIds[0];
      if (!taskId) return null;
      const task = await state.repositories.scanTasks.claim(taskId);
      this.queuedTaskIds.shift();
      if (task) return task;
    }
  }

  private async failTask(taskId: string, error: unknown): Promise<void> {
    const message = error instanceof Error ? error.message : String(error);
    const state = await this.persistence.getState();
    const committed = await state.repositories.scanTasks.fail(taskId, message);
    if (!committed) return;
    await this.addEvent(taskId, "failed", message);
    this.publishTask(await this.toDto(taskId));
  }

  async recoverInterrupted(): Promise<void> {
    await this.interruptUnfinished(SCAN_BACKEND_INTERRUPTED_MESSAGE);
  }

  async recover(): Promise<void> {
    if (this.closing) throw new Error("Scan queue is closing");
    await this.waitForDrain();
    if (this.failedExecution) {
      await this.failTask(this.failedExecution.taskId, this.failedExecution.error);
      this.failedExecution = null;
    }
    this.fault = null;
    if (this.queuedTaskIds.length > 0) this.requestDrain();
  }

  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    this.queuedTaskIds.length = 0;
    this.drainRequested = false;
    this.activeScan?.controller.abort();
    await this.waitForDrain();
    await this.interruptUnfinished(SCAN_SERVICE_CLOSED_MESSAGE);
  }

  private async interruptUnfinished(message: string): Promise<void> {
    const state = await this.persistence.getState();
    const interrupted = await state.repositories.scanTasks.interruptUnfinished(message);
    for (const task of interrupted) {
      await this.addEvent(task.id, "failed", message);
      this.publishTask(await this.toDto(task.id));
    }
  }
}
