import { basename } from "node:path";
import type { DiscoveryProgress } from "@mdcz/shared/directoryTasks";
import { toErrorMessage } from "@mdcz/shared/error";
import type { ScrapeRunStage } from "@mdcz/shared/serverDtos";
import type { ScrapeResult, ScrapeResultStatus } from "@mdcz/shared/types";
import { runWithScrapeItem } from "../../network/networkExecution";
import { PublicationConflictError } from "../../publication/conflicts";
import type { PreparedMovieOutput } from "../../publication/movieArtifacts";
import type { MovieGroup } from "../../scrape/movieGroups";
import { runtimeLoggerService } from "../../shared";

/** How many movies may wait for a download; stopping a run throws their lookups and paid translations away. */
const MAX_READY_MOVIES = 10;

export type ScrapeRunLiveStatus =
  | "queued"
  | "discovering"
  | "running"
  | "paused"
  | "stopping"
  | "completed"
  | "failed"
  | "stopped"
  | "interrupted";
export type ScrapeRunItemStatus = "pending" | "processing" | "success" | "failed" | "skipped";

export interface ScrapeRunItem {
  id: string;
  existingVersions?: number;
  rootId: string;
  relativePath: string;
  sourcePath: string;
  caseId?: string;
}

export type ScrapeRunItemSnapshot<TItem extends ScrapeRunItem = ScrapeRunItem> = TItem & {
  status: ScrapeRunItemStatus;
  error: string | null;
  result?: ScrapeResult;
  /** The run's revision at which the item last changed, so a reader can be sent only what it lacks. */
  revision: number;
};

export interface ScrapeRunProgress {
  percent: number | null;
  completedItems: number;
  totalItems: number | null;
}

export interface ScrapeRunStageSnapshot {
  stage: ScrapeRunStage;
  itemId: string | null;
  relativePath: string | null;
}

export interface ScrapeRunSnapshot<TItem extends ScrapeRunItem = ScrapeRunItem> {
  runId: string;
  revision: number;
  status: ScrapeRunLiveStatus;
  progress: ScrapeRunProgress;
  discovery?: DiscoveryProgress;
  items: ScrapeRunItemSnapshot<TItem>[];
  latestStage: ScrapeRunStageSnapshot | null;
  error: string | null;
}

export type ScrapePreparationResult<TPrepared> =
  | { status: "prepared"; prepared: TPrepared }
  | { status: "failed" | "skipped"; result: ScrapeResult };

export interface PreparedMovie<TItem extends ScrapeRunItem, TPrepared> {
  group: MovieGroup<TItem>;
  prepared: TPrepared;
}

export interface ScrapeRunExecution<TItem extends ScrapeRunItem = ScrapeRunItem, TPrepared = unknown> {
  concurrency: number;
  movieGroups: readonly MovieGroup<TItem>[];
  prepareGroup: (group: MovieGroup<TItem>, signal: AbortSignal) => Promise<ScrapePreparationResult<TPrepared>>;
  /** Reserves the movie's file names for the rest of the run; rejects when they are taken. */
  claimTargets: (movie: PreparedMovie<TItem, TPrepared>) => Promise<void>;
  executePreparedGroup: (
    movie: PreparedMovie<TItem, TPrepared>,
    signal: AbortSignal,
  ) => Promise<{
    results: readonly { itemId: string; result: ScrapeResult }[];
    output?: PreparedMovieOutput;
    release?: () => Promise<void>;
  }>;
  commitItems: (
    items: readonly { item: TItem; result?: ScrapeResult }[],
    output?: PreparedMovieOutput,
  ) => Promise<readonly { itemId: string; result: ScrapeResult }[]>;
}

export interface ScrapeRunSessionOptions<TItem extends ScrapeRunItem = ScrapeRunItem, TPrepared = unknown> {
  runId: string;
  totalItems: number | null;
  discover?: (signal: AbortSignal, report: (progress: DiscoveryProgress) => void) => Promise<void>;
  prepare: (signal: AbortSignal) => Promise<ScrapeRunExecution<TItem, TPrepared> | null>;
  onSnapshot: (snapshot: ScrapeRunSnapshot<TItem>) => void;
}

type MutableScrapeRunItem<TItem extends ScrapeRunItem> = ScrapeRunItemSnapshot<TItem> & {
  progress: number;
};
type RuntimeMovieGroup<TItem extends ScrapeRunItem> = MovieGroup<MutableScrapeRunItem<TItem>>;

const isTerminalItemStatus = (status: ScrapeRunItemStatus): boolean =>
  status === "success" || status === "failed" || status === "skipped";

const toTerminalItemStatus = (status: ScrapeResultStatus): ScrapeRunItemStatus => {
  if (status === "success" || status === "failed" || status === "skipped") return status;
  throw new Error(`Scrape commit returned non-terminal status: ${status}`);
};

const createSkippedResult = <TItem extends ScrapeRunItem>(
  item: MutableScrapeRunItem<TItem>,
  error: string,
): ScrapeResult => ({
  fileId: item.id,
  rootId: item.rootId,
  relativePath: item.relativePath,
  fileName: basename(item.sourcePath),
  status: "skipped",
  error,
  assets: [],
});

const createFailedResult = <TItem extends ScrapeRunItem>(
  item: MutableScrapeRunItem<TItem>,
  error: string,
): ScrapeResult => ({
  fileId: item.id,
  rootId: item.rootId,
  relativePath: item.relativePath,
  fileName: basename(item.sourcePath),
  status: "failed",
  error,
  assets: [],
});

/**
 * A failed or skipped preparation carries the pending outcome (kind and candidates) the pending list needs; rebuilding
 * it from the message alone would drop that and file every failure as a generic one.
 */
const retargetPreparedResult = <TItem extends ScrapeRunItem>(
  result: ScrapeResult,
  item: MutableScrapeRunItem<TItem>,
): ScrapeResult => ({
  ...result,
  fileId: item.id,
  rootId: item.rootId,
  relativePath: item.relativePath,
  fileName: basename(item.sourcePath),
});

export class ScrapeRunSession<TItem extends ScrapeRunItem = ScrapeRunItem, TPrepared = unknown> {
  private movieGroups: RuntimeMovieGroup<TItem>[] = [];
  /** Movies still to look up, and those looked up and waiting to be downloaded. */
  private waiting: RuntimeMovieGroup<TItem>[] = [];
  private ready: Array<{ group: RuntimeMovieGroup<TItem>; prepared: TPrepared }> = [];
  private itemsById = new Map<string, MutableScrapeRunItem<TItem>>();
  private executionConfig: ScrapeRunExecution<TItem, TPrepared> | null = null;
  private totalItems: number | null;
  private discovery?: DiscoveryProgress;
  private started = false;
  private readonly discoveryController = new AbortController();
  private revision = 0;
  private status: ScrapeRunLiveStatus = "queued";
  private latestStage: ScrapeRunStageSnapshot | null = null;
  private error: string | null = null;
  private readonly shutdownController = new AbortController();
  private workers: { pause(): void; stop(): void } | null = null;
  private runPromise: Promise<void> | null = null;
  private stopPromise: Promise<ScrapeRunSnapshot<TItem>> | null = null;

  constructor(private readonly options: ScrapeRunSessionOptions<TItem, TPrepared>) {
    if (!options.runId.trim()) throw new Error("Scrape run ID must not be empty");
    this.totalItems = options.totalItems;
  }

  private get execution(): ScrapeRunExecution<TItem, TPrepared> {
    if (!this.executionConfig) throw new Error("Scrape execution is not prepared");
    return this.executionConfig;
  }

  private get items(): MutableScrapeRunItem<TItem>[] {
    return this.movieGroups.flatMap((group) => group.members);
  }

  private mountExecution(options: ScrapeRunExecution<TItem, TPrepared>): void {
    if (!Number.isSafeInteger(options.concurrency) || options.concurrency < 1) {
      throw new Error("Scrape run concurrency must be a positive integer");
    }

    const ids = new Set<string>();
    const paths = new Set<string>();
    this.movieGroups = options.movieGroups.map(
      (group): RuntimeMovieGroup<TItem> => ({
        movieId: group.movieId,
        error: group.error,
        assets: group.assets ?? [],
        members: group.members.map((member): MutableScrapeRunItem<TItem> => {
          if (!member.id.trim()) throw new Error("Scrape item ID must not be empty");
          if (!member.rootId.trim()) throw new Error(`Scrape item root ID must not be empty: ${member.id}`);
          if (!member.relativePath.trim()) throw new Error(`Scrape item relative path must not be empty: ${member.id}`);
          if (!member.sourcePath.trim()) throw new Error(`Scrape item source path must not be empty: ${member.id}`);
          if (ids.has(member.id)) throw new Error(`Duplicate scrape item ID: ${member.id}`);
          ids.add(member.id);
          const pathKey = `${member.rootId}\u0000${member.relativePath}`;
          if (paths.has(pathKey))
            throw new Error(`Duplicate scrape item path: ${member.rootId}:${member.relativePath}`);
          paths.add(pathKey);
          return {
            ...member,
            status: "pending",
            error: null,
            progress: 0,
            revision: this.revision + 1,
          };
        }),
      }),
    );
    this.waiting = [...this.movieGroups];
    this.itemsById = new Map(this.items.map((item) => [item.id, item]));
    this.totalItems = this.items.length;
    this.executionConfig = options;
    this.emitSnapshot();
  }

  async start(): Promise<void> {
    if (this.status !== "queued") throw new Error(`Cannot start scrape run in ${this.status} state`);
    this.setStatus("running");
    this.startRun();
  }

  async pause(): Promise<ScrapeRunSnapshot<TItem>> {
    if (this.status === "paused") return this.snapshot();
    if (this.status === "discovering")
      throw new Error("Pausing is not supported during scanning; please stop the task directly");
    if (this.status !== "queued" && this.status !== "running")
      throw new Error(`Cannot pause scrape run in ${this.status} state`);
    this.workers?.pause();
    this.setStatus("paused");
    return this.snapshot();
  }

  async resume(): Promise<void> {
    if (this.status === "queued" || this.status === "running") return;
    if (this.status !== "paused") throw new Error(`Cannot resume scrape run in ${this.status} state`);
    this.setStatus(this.runPromise ? "running" : "queued");
  }

  stop(): Promise<ScrapeRunSnapshot<TItem>> {
    this.stopPromise ??= this.finishStop();
    return this.stopPromise;
  }

  private async finishStop(): Promise<ScrapeRunSnapshot<TItem>> {
    if (this.isTerminalStatus()) return this.snapshot();
    this.setStatus("stopping");
    this.discoveryController.abort();
    this.workers?.stop();
    await this.waitForIdle();
    if (!this.started || !this.executionConfig) {
      this.setStatus("stopped");
      return this.snapshot();
    }
    try {
      await this.skipOutstandingItems("Scrape stopped");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const terminalError = new AggregateError(
        [error],
        `Scrape interrupted because terminal outcome persistence failed: ${message}`,
      );
      this.error = terminalError.message;
      this.setStatus("interrupted");
      return this.snapshot();
    }
    this.setStatus("stopped");
    return this.snapshot();
  }

  async waitForIdle(): Promise<void> {
    while (this.runPromise) await this.runPromise;
  }
  async abortForShutdown(): Promise<void> {
    if (this.stopPromise) {
      await this.stopPromise;
      return;
    }
    if (this.isTerminalStatus()) return;
    this.setStatus("stopping");
    this.shutdownController.abort(new Error("Scrape run interrupted by shutdown"));
    this.discoveryController.abort(this.shutdownController.signal.reason);
    this.workers?.stop();
    await this.waitForIdle();
    this.setStatus("interrupted");
  }

  snapshot(): ScrapeRunSnapshot<TItem> {
    const completedItems = this.items.filter((item) => isTerminalItemStatus(item.status)).length;
    const totalItems = this.totalItems;
    const reportedPercent = Math.round(
      ((completedItems + this.items.reduce((total, item) => total + item.progress / 100, 0)) / (totalItems || 1)) * 100,
    );
    return {
      runId: this.options.runId,
      revision: this.revision,
      status: this.status,
      progress: {
        percent: totalItems === null ? null : completedItems === totalItems ? 100 : Math.min(99, reportedPercent),
        completedItems,
        totalItems,
      },
      ...(this.discovery ? { discovery: structuredClone(this.discovery) } : {}),
      items: this.items.map(({ progress: _progress, ...item }) => item as ScrapeRunItemSnapshot<TItem>),
      latestStage: this.latestStage ? { ...this.latestStage } : null,
      error: this.error,
    };
  }

  recordDiscovery(progress: DiscoveryProgress): void {
    if (this.status !== "discovering") return;
    this.discovery = structuredClone(progress);
    this.emitSnapshot();
  }

  /**
   * The session is the sole progress authority; hosts must not maintain a
   * second counter with different units.
   */
  recordProgress(itemId: string, percent: number): void {
    const item = this.itemsById.get(itemId);
    if (!item || isTerminalItemStatus(item.status)) return;
    const nextPercent = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0));
    if (nextPercent <= item.progress) return;
    item.progress = nextPercent;
    this.emitSnapshot();
  }

  recordStage(stage: Omit<ScrapeRunStageSnapshot, "itemId" | "relativePath"> & { itemId?: string | null }): void {
    const item = stage.itemId ? this.itemsById.get(stage.itemId) : undefined;
    this.latestStage = {
      stage: stage.stage,
      itemId: stage.itemId ?? null,
      relativePath: item?.relativePath ?? null,
    };
    this.emitSnapshot();
  }

  private startRun(): void {
    this.runPromise = Promise.resolve()
      .then(() => this.run())
      .catch((error: unknown) => this.handleFatalError(error))
      .finally(() => {
        this.runPromise = null;
        // Resumed while the movies in progress at the pause were still finishing.
        if (this.status === "running") this.startRun();
      });
  }

  private async run(): Promise<void> {
    if (this.status !== "running") return;
    if (!this.started) {
      this.started = true;
      const { signal } = this.discoveryController;
      if (this.options.discover) {
        this.setStatus("discovering");
        this.recordStage({ stage: "discovering" });
        await this.options.discover(signal, (progress) => this.recordDiscovery(progress));
        signal.throwIfAborted();
        this.setStatus("running");
      }
      const execution = await this.options.prepare(signal);
      // Stop still needs the prepared execution to commit outstanding items.
      if (execution) this.mountExecution(execution);
      signal.throwIfAborted();
      if (this.items.length === 0) {
        this.totalItems = 0;
        this.recordStage({ stage: "completed" });
        this.setStatus("completed");
        return;
      }
      this.recordStage({ stage: "prepare" });
    }
    await this.processMovies();
    this.completeRunIfSettled();
  }

  /** Movies are looked up and published side by side, so neither the sites nor the downloads wait for a whole batch. */
  private async processMovies(): Promise<void> {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, this.shutdownController.signal]);
    let paused = this.status !== "running";
    let lookingUp = 0;
    const waiters: Array<() => void> = [];
    const changed = () => new Promise<void>((resolve) => waiters.push(resolve));
    const wake = () => {
      for (const resolve of waiters.splice(0)) resolve();
    };
    const admitting = () => !paused && !signal.aborted;

    const lookUpMovies = async () => {
      while (admitting()) {
        if (this.ready.length >= MAX_READY_MOVIES) {
          await changed();
          continue;
        }
        const group = this.waiting.shift();
        if (!group) return;
        lookingUp += 1;
        await this.lookUpMovie(group, signal);
        lookingUp -= 1;
        wake();
      }
    };
    const publishMovies = async () => {
      while (admitting()) {
        const movie = this.ready.shift();
        if (movie) {
          wake();
          await this.publishMovie(movie, signal);
        } else if (lookingUp > 0 || this.waiting.length > 0) {
          await changed();
        } else {
          return;
        }
      }
    };

    this.workers = {
      pause: () => {
        paused = true;
        wake();
      },
      stop: () => {
        controller.abort();
        wake();
      },
    };
    const workers = Array.from({ length: this.execution.concurrency }, () => [lookUpMovies, publishMovies])
      .flat()
      .map((work) =>
        work().catch((error: unknown) => {
          controller.abort(error);
          wake();
          throw error;
        }),
      );
    await Promise.allSettled(workers);
    this.workers = null;
    await Promise.all(workers);
  }

  private async lookUpMovie(group: RuntimeMovieGroup<TItem>, signal: AbortSignal): Promise<void> {
    this.markMembers(group, "processing");
    let preparation: ScrapePreparationResult<TPrepared>;
    try {
      preparation = group.error
        ? { status: "failed", result: createFailedResult(group.members[0], group.error) }
        : await runWithScrapeItem(
            { caseId: group.members[0].caseId, execution: group },
            async () => await this.execution.prepareGroup(group, signal),
          );
      if (preparation.status === "prepared")
        await this.execution.claimTargets({ group, prepared: preparation.prepared });
    } catch (error) {
      if (!signal.aborted) this.applyCommittedResults(group.members, await this.commitFailure(group, error));
      return;
    }
    if (signal.aborted) return;
    if (preparation.status === "prepared") {
      this.markMembers(group, "pending");
      this.ready.push({ group, prepared: preparation.prepared });
      return;
    }
    const { result } = preparation;
    this.applyCommittedResults(
      group.members,
      await this.execution.commitItems(
        group.members.map((item) => ({ item, result: retargetPreparedResult(result, item) })),
      ),
    );
  }

  private async publishMovie(
    movie: { group: RuntimeMovieGroup<TItem>; prepared: TPrepared },
    signal: AbortSignal,
  ): Promise<void> {
    const { group } = movie;
    this.markMembers(group, "processing");
    const execution = await runWithScrapeItem(
      { caseId: group.members[0].caseId, execution: group },
      async () => await this.execution.executePreparedGroup(movie, signal),
    );
    try {
      if (signal.aborted) return;
      this.recordStage({ stage: "execute", itemId: group.members[0].id });
      const results = new Map(execution.results.map(({ itemId, result }) => [itemId, result]));
      const committed = await this.execution
        .commitItems(
          group.members.map((item) => ({ item, result: results.get(item.id) })),
          execution.output,
        )
        .catch(async (error: unknown) => {
          if (this.shutdownController.signal.aborted) throw error;
          return await this.commitFailure(group, error);
        });
      this.applyCommittedResults(group.members, committed);
    } finally {
      await execution
        .release?.()
        .catch((error: unknown) =>
          runtimeLoggerService
            .getLogger("Scrape")
            .warn(`Staging cleanup failed for ${group.members[0].relativePath}: ${toErrorMessage(error)}`),
        );
    }
  }

  /**
   * A name clash or a publish failure belongs to its movie: filed as failed items, so the pending list can explain and
   * repair them, instead of aborting the run and leaving the files only as skipped.
   */
  private async commitFailure(
    group: RuntimeMovieGroup<TItem>,
    error: unknown,
  ): Promise<readonly { itemId: string; result: ScrapeResult }[]> {
    // A clash lists its paths on lines of their own, which the general formatting would run together.
    const message = error instanceof PublicationConflictError ? error.message : toErrorMessage(error);
    this.error = [this.error, message].filter(Boolean).join("\n\n");
    return await this.execution.commitItems(
      group.members.map((item) => ({ item, result: createFailedResult(item, message) })),
    );
  }

  private markMembers(group: RuntimeMovieGroup<TItem>, status: "pending" | "processing"): void {
    for (const item of group.members) {
      item.status = status;
      item.revision = this.revision + 1;
    }
    this.emitSnapshot();
  }

  private applyCommittedResult(item: MutableScrapeRunItem<TItem>, result: ScrapeResult): void {
    item.status = toTerminalItemStatus(result.status);
    item.progress = 0;
    item.error = result.error?.trim() || null;
    item.result = result;
    item.revision = this.revision + 1;
    this.emitSnapshot();
  }

  private applyCommittedResults(
    items: readonly MutableScrapeRunItem<TItem>[],
    committed: readonly { itemId: string; result: ScrapeResult }[],
  ): void {
    const results = new Map(committed.map(({ itemId, result }) => [itemId, result]));
    if (committed.length !== items.length || results.size !== items.length)
      throw new Error("Scrape commit returned an incomplete result set");
    for (const item of items) {
      const result = results.get(item.id);
      if (!result) throw new Error(`Scrape commit omitted item: ${item.id}`);
      this.applyCommittedResult(item, result);
    }
  }

  private async skipOutstandingItems(message: string): Promise<void> {
    const terminalInputs = [];
    for (const item of this.items) {
      if (isTerminalItemStatus(item.status)) continue;
      terminalInputs.push({ item, result: createSkippedResult(item, message) });
    }
    const committed = terminalInputs.length ? await this.execution.commitItems(terminalInputs) : [];
    this.applyCommittedResults(
      terminalInputs.map(({ item }) => item),
      committed,
    );
  }

  private completeRunIfSettled(): void {
    if (this.status !== "running" || this.items.some((item) => !isTerminalItemStatus(item.status))) return;
    const hasSuccess = this.items.some((item) => item.status === "success");
    if (!hasSuccess && this.items.some((item) => item.status === "skipped")) {
      this.error ??= "Failed to scrape any files";
    }
    this.setStatus(this.items.every((item) => item.status === "success") ? "completed" : "failed");
  }

  private async handleFatalError(error: unknown): Promise<void> {
    if (this.status === "stopping" || this.isTerminalStatus()) return;
    this.error = error instanceof Error ? error.message : String(error);
    if (!this.executionConfig) {
      this.setStatus("failed");
      return;
    }
    try {
      await this.skipOutstandingItems("Task aborted due to an error");
    } catch (commitError) {
      const commitMessage = commitError instanceof Error ? commitError.message : String(commitError);
      const originalMessage = error instanceof Error ? error.message : String(error);
      const terminalError = new AggregateError(
        [error, commitError],
        `${originalMessage}; terminal outcome persistence failed: ${commitMessage}`,
      );
      this.error = terminalError.message;
      this.setStatus("interrupted");
      return;
    }
    this.setStatus("failed");
  }

  private setStatus(status: ScrapeRunLiveStatus): void {
    if (this.status === status) return;
    this.status = status;
    if (this.isTerminalStatus()) {
      this.waiting = [];
      this.ready = [];
    }
    this.emitSnapshot();
  }

  private isTerminalStatus(): boolean {
    return (
      this.status === "completed" ||
      this.status === "failed" ||
      this.status === "stopped" ||
      this.status === "interrupted"
    );
  }

  private emitSnapshot(): void {
    this.revision += 1;
    this.options.onSnapshot(this.snapshot());
  }
}
