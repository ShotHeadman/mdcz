import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  canonicalizeRootFileRefs,
  filesystemPathKey,
  type MediaRoot,
  resolveRootRelativePath,
} from "@mdcz/media-store";
import type { LibraryRepository } from "@mdcz/persistence";
import { isMovieAssetKind } from "@mdcz/shared/assetNaming";
import type { Configuration } from "@mdcz/shared/config";
import type { DirectoryTaskScope, DiscoveryProgress } from "@mdcz/shared/directoryTasks";
import { NotFoundError, toErrorMessage } from "@mdcz/shared/error";
import type {
  MaintenanceActiveSessionSnapshot,
  MaintenanceApplyBatch,
  MaintenanceApplyItemResult,
  MaintenanceApplySelection,
  MaintenanceMovieGroup,
  MaintenancePreviewBatch,
  MaintenanceSessionEvent,
  MaintenanceSessionRef,
  MaintenanceSessionSnapshot,
  MaintenanceSessionStatus,
} from "@mdcz/shared/maintenanceTasks";
import type { PublicationTarget } from "@mdcz/shared/mediaLibrary";
import type { RootFileRef } from "@mdcz/shared/mediaRef";
import type { LocalScanEntry, MaintenancePresetId } from "@mdcz/shared/types";
import { resolveLibraryIdentities } from "../library/libraryIdentity";
import { writeCommittedMovie } from "../publication/committedMovie";
import { PublicationConflictError } from "../publication/conflicts";
import { DirectoryInventory } from "../scrape/DirectoryInventory";
import { getScrapeConcurrency } from "../scrape/executionPolicy";
import { admitMaintenanceGroups } from "../scrape/movieGroups";
import { isAbortError } from "../scrape/utils/abort";
import { parseFileInfo } from "../scrape/utils/number";
import { type LibraryTaskGate, TaskExecutor, type TaskExecutorContext } from "../tasks";
import {
  InactiveMaintenanceSessionError,
  type MaintenancePreviewResult,
  MaintenanceSession,
  type MaintenanceSessionMovie,
} from "../tasks/session/MaintenanceSession";
import { buildMaintenanceApplyData } from "./applyData";
import type { MaintenancePublication, MaintenanceRuntime } from "./MaintenanceRuntime";
import { getMaintenancePreset } from "./presets";

export interface MaintenanceRootPort {
  get(rootId: string): Promise<MediaRoot>;
  list(): Promise<MediaRoot[]>;
  assertRootIntegrity(rootIds: Iterable<string>): Promise<void>;
}

interface MaintenanceDirectoryDefinition {
  directoryScope: DirectoryTaskScope;
  configuration: Configuration;
  rootId: string;
  outputRootId: string;
  outputRelativeDirectory: string;
  libraryId?: string | null;
  target?: PublicationTarget;
  presetId: MaintenancePresetId;
}

export interface MaintenancePersistencePort {
  get(): Promise<{
    library: LibraryRepository;
  }>;
}

export type MaintenanceCoordinatorEvent =
  | { kind: "session-changed"; session: MaintenanceSessionSnapshot }
  | { kind: "published"; batchId: string; publication: MaintenancePublication }
  | { kind: "log"; sessionId: string; event: MaintenanceSessionEvent };

export interface MaintenanceRunHandle<TResult> {
  session: MaintenanceActiveSessionSnapshot;
  completion: Promise<TResult>;
}

const PREVIEW_ALL_FAILED = "Maintenance preview failed for all items";
const APPLY_FAILED = "Maintenance apply failed";
const STOPPED = "Maintenance stopped";
const STOPPED_ITEM = "Maintenance stopped; item not processed";
const INTERRUPTED = "Maintenance interrupted due to service shutdown; please preview and apply again";
const OWNERSHIP_CHANGED = "Maintenance execution ownership changed";

const refKey = (ref: RootFileRef): string => `${ref.rootId}\0${ref.relativePath}`;

export class MaintenanceSessionCoordinator {
  private runtime: MaintenanceRuntime;
  private inventory = new DirectoryInventory();
  private session: MaintenanceSession | null = null;
  private executor: { pause(): void; stop(): void } | null = null;
  private concurrency = 1;
  private executionPromise: Promise<void> | null = null;
  private stopOperation?: { sessionId: string; promise: Promise<MaintenanceSessionSnapshot> };
  private readonly changeWaiters = new Map<string, Set<() => void>>();
  private revision = 0;
  private closing = false;
  private closePromise: Promise<void> | null = null;
  private previewStarting = false;
  private sessionController = new AbortController();
  private pendingPreviewSetup: {
    target?: PublicationTarget;
    configuration: Configuration;
    inventory: DirectoryInventory;
  } | null = null;
  private directoryDefinition: MaintenanceDirectoryDefinition | null = null;

  constructor(
    private readonly deps: {
      roots: MaintenanceRootPort;
      runtime: MaintenanceRuntime;
      discoverDirectory?: (
        scope: DirectoryTaskScope,
        configuration: Configuration,
        signal: AbortSignal,
        onProgress: (progress: DiscoveryProgress) => void,
        inventory: DirectoryInventory,
      ) => Promise<MaintenanceSessionRef[]>;
      persistence: MaintenancePersistencePort;
      taskGate: LibraryTaskGate;
      events?: { publish(event: MaintenanceCoordinatorEvent): void | Promise<void> };
    },
  ) {
    this.runtime = deps.runtime;
    deps.taskGate.track("maintenance", () => this.previewStarting || Boolean(this.session?.isActive()));
  }

  async startPreview(input: {
    directoryScope?: DirectoryTaskScope;
    configuration?: Configuration;
    rootId: string;
    presetId: MaintenancePresetId;
    refs: readonly MaintenanceSessionRef[];
    outputRootId?: string;
    outputRelativeDirectory?: string;
    /** The library that moving presets organize into, and the output it resolves to. */
    libraryId?: string | null;
    target?: PublicationTarget;
  }): Promise<MaintenanceRunHandle<MaintenancePreviewBatch>> {
    this.assertOpen();
    if (input.refs.length === 0 && !input.directoryScope) throw new Error("Maintenance files cannot be empty");
    if (this.previewStarting || this.session?.isActive()) {
      throw new Error(
        "An active maintenance session already exists; please complete or stop the current session first",
      );
    }
    this.deps.taskGate.assertAvailable("maintenance");
    this.previewStarting = true;
    try {
      const currentConfiguration = await this.deps.runtime.getConfiguration();
      const configuration = input.configuration ?? currentConfiguration;
      this.inventory = new DirectoryInventory();
      this.sessionController.abort();
      this.sessionController = new AbortController();
      const movies = input.directoryScope
        ? undefined
        : await this.resolveMovies(input.refs, input.presetId, configuration);
      if (movies)
        await this.deps.roots.assertRootIntegrity([
          input.rootId,
          ...movies.flatMap(({ movieGroup }) => movieGroup.files.map((file) => file.rootId)),
          ...(input.outputRootId ? [input.outputRootId] : []),
        ]);
      const root = await this.deps.roots.get(input.rootId);
      const outputRoot = input.outputRootId ? await this.deps.roots.get(input.outputRootId) : root;
      const outputRelativeDirectory = input.outputRelativeDirectory ?? "";
      this.pendingPreviewSetup = {
        target: input.target,
        configuration,
        inventory: this.inventory,
      };
      this.concurrency = getScrapeConcurrency(configuration);
      this.assertOpen();
      const sessionId = randomUUID();
      this.directoryDefinition = input.directoryScope
        ? {
            directoryScope: input.directoryScope,
            configuration,
            rootId: input.rootId,
            outputRootId: outputRoot.id,
            outputRelativeDirectory,
            libraryId: input.libraryId,
            target: input.target,
            presetId: input.presetId,
          }
        : null;
      this.session = new MaintenanceSession({
        directoryScope: input.directoryScope,
        id: sessionId,
        rootId: input.rootId,
        presetId: input.presetId,
        movies,
        outputRootId: outputRoot.id,
        outputRelativeDirectory,
        libraryId: input.libraryId,
      });
      await this.publishStatus(this.session, "queued", `Maintenance session queued. Preset: ${input.presetId}`);
      await this.publishLog(this.session, "preset", `Maintenance preset: ${input.presetId}`);
      await this.startCurrentPhase(this.session.id);
      return { session: this.session.snapshot(), completion: this.waitForPreview(this.session.id) };
    } finally {
      this.previewStarting = false;
    }
  }

  async readPreview(sessionId: string): Promise<MaintenancePreviewBatch> {
    const session = this.require(sessionId);
    return { session: session.statusSnapshot(), items: session.editablePreviews() };
  }

  async waitForPreview(sessionId: string): Promise<MaintenancePreviewBatch> {
    for (;;) {
      const revision = this.revision;
      const batch = await this.readPreview(sessionId);
      if (batch.session.status === "completed") return batch;
      if (
        batch.session.status === "failed" ||
        batch.session.status === "stopped" ||
        batch.session.status === "interrupted"
      ) {
        if (batch.session.error === PREVIEW_ALL_FAILED) return batch;
        throw new Error(batch.session.error ?? "Maintenance preview failed");
      }
      await this.waitForChange(sessionId, revision);
    }
  }

  async beginApply(input: {
    sessionId: string;
    selections: readonly MaintenanceApplySelection[];
  }): Promise<MaintenanceRunHandle<MaintenanceApplyBatch>> {
    this.assertOpen();
    await this.deps.runtime.getConfiguration();
    if (this.previewStarting) throw new Error("Maintenance preview is starting, please try again shortly");
    if (input.selections.length === 0) throw new Error("Please select maintenance previews to apply");
    const previewIds = input.selections.map((selection) => selection.previewId);
    const session = this.require(input.sessionId);
    const previews = previewIds
      .map((previewId) => session.preview(previewId))
      .filter((preview) => preview !== undefined);
    if (previews.length !== previewIds.length)
      throw new Error(
        "Some maintenance previews do not exist, were already committed, or do not belong to the current session",
      );
    for (const { previewId, fieldSelections } of input.selections) {
      const preview = previews.find((item) => item.id === previewId);
      // Recording a draft already moved the previewed paths along with it.
      if (!fieldSelections || isDeepStrictEqual(fieldSelections, session.draftSelections(previewId))) continue;
      if (preview?.status !== "ready" || !preview.files) continue;
      const { entry, files, pathDiff, affectedFiles } = preview;
      const paths = await this.runtime.previewPaths({ entry, files, preview, fieldSelections });
      if (
        paths.pathDiff?.targetVideoPath !== pathDiff?.targetVideoPath ||
        !isDeepStrictEqual(paths.affectedFiles, affectedFiles)
      ) {
        throw new Error(
          "Field selections have changed the target path; please refresh the maintenance preview before executing",
        );
      }
    }
    await this.deps.roots.assertRootIntegrity([
      session.outputRootId,
      ...previews.flatMap((preview) => preview.movieGroup.files.map((file) => file.rootId)),
    ]);
    this.assertOpen();
    if (this.previewStarting) throw new Error("Maintenance preview is starting, please try again shortly");
    if (this.session !== session) throw new Error("Current maintenance task is no longer valid; please start over");
    this.deps.taskGate.assertAvailable("maintenance");
    const apply = session.beginApply(input.selections);
    try {
      await this.publishStatus(session, "queued", `Maintenance apply queued. Items: ${input.selections.length}`);
      await this.startCurrentPhase(session.id);
    } catch (error) {
      const message = toErrorMessage(error);
      session.beginStopping(message);
      session.finish("failed", message);
      throw error;
    }
    return {
      session: session.snapshot(),
      completion: this.waitForApply(session.id, apply.batchId, new Set(previewIds)),
    };
  }

  async pause(sessionId: string): Promise<MaintenanceSessionSnapshot> {
    const session = this.require(sessionId);
    if (session.status === "discovering")
      throw new Error("Pausing is not supported during scanning; please stop the task directly");
    if (!session.pause()) return session.statusSnapshot();
    // Before anything is awaited, so no further movie starts.
    this.executor?.pause();
    await this.publishStatus(session, "paused", "Maintenance session paused");
    await this.awaitCurrentExecution();
    return this.require(sessionId).statusSnapshot();
  }

  async resume(sessionId: string): Promise<MaintenanceSessionSnapshot> {
    const session = this.require(sessionId);
    if (session.status !== "paused") return session.statusSnapshot();
    await this.awaitCurrentExecution();
    const current = this.require(sessionId);
    if (current.status !== "paused") return current.statusSnapshot();
    await this.startCurrentPhase(current.id, "Maintenance session resumed");
    return current.statusSnapshot();
  }

  stop(sessionId: string): Promise<MaintenanceSessionSnapshot> {
    return this.requestTermination(sessionId, STOPPED, STOPPED_ITEM);
  }

  private requestTermination(
    sessionId: string,
    reason: string,
    itemReason: string,
  ): Promise<MaintenanceSessionSnapshot> {
    this.require(sessionId);
    if (this.stopOperation?.sessionId === sessionId) return this.stopOperation.promise;
    const promise = this.terminate(sessionId, reason, itemReason);
    this.stopOperation = { sessionId, promise };
    return promise;
  }

  private async terminate(sessionId: string, reason: string, itemReason: string): Promise<MaintenanceSessionSnapshot> {
    const current = this.require(sessionId);
    if (!current.isActive()) return current.statusSnapshot();
    current.beginStopping(reason);
    this.sessionController.abort();
    const errors: unknown[] = [];
    this.executor?.stop();
    try {
      await this.publishStatus(current, "stopping", "Stopping maintenance session");
    } catch (error) {
      errors.push(error);
    }
    await this.awaitCurrentExecution();
    const latest = this.require(sessionId);
    if (this.session !== latest) return latest.statusSnapshot();
    try {
      if (latest.phase === "apply") await this.skipOutstanding(latest.id, itemReason);
    } catch (error) {
      errors.push(error);
    }
    try {
      await this.finishSession(latest.id, reason === INTERRUPTED ? "interrupted" : "stopped", reason);
    } catch (error) {
      errors.push(error);
    } finally {
      this.notify(sessionId);
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, "Maintenance stopped with notification errors");
    return latest.statusSnapshot();
  }

  getStatus(): MaintenanceSessionSnapshot | null {
    return this.session?.statusSnapshot() ?? null;
  }

  async getActiveSession(): Promise<MaintenanceActiveSessionSnapshot | null> {
    return this.session?.snapshot() ?? null;
  }

  async rerunDirectory(sessionId: string): Promise<MaintenanceRunHandle<MaintenancePreviewBatch>> {
    if (this.session?.id !== sessionId || !this.directoryDefinition) {
      throw new NotFoundError(`Maintenance directory session not found: ${sessionId}`);
    }
    const definition = this.directoryDefinition;
    return await this.startPreview({
      ...definition,
      refs: [],
    });
  }

  async updateDraft(input: {
    sessionId: string;
    previewId: string;
    fieldSelections: Record<string, "old" | "new">;
  }): Promise<void> {
    const session = this.require(input.sessionId);
    const preview = session.preview(input.previewId);
    if (!preview?.files) throw new Error("Maintenance preview does not exist or is missing movie files");
    const { previewId, fieldSelections } = input;
    const { entry, files } = preview;
    const outcome = await this.runtime.previewOutcome({ entry, files, preview, fieldSelections });
    this.require(input.sessionId).updateDraft(previewId, fieldSelections, outcome);
    await this.publishChanged(session);
  }

  async discardSession(sessionId?: string): Promise<void> {
    if (!this.session) return;
    if (sessionId && this.session.id !== sessionId)
      throw new Error("Current maintenance task is no longer valid; please start over");
    if (this.session.isActive()) throw new Error("Maintenance task is still running; please stop before returning");
    const id = this.session.id;
    this.sessionController.abort();
    this.session = null;
    this.notify(id);
  }

  async waitForIdle(): Promise<void> {
    await this.awaitCurrentExecution();
  }

  close(): Promise<void> {
    this.closePromise ??= this.finishClose();
    return this.closePromise;
  }

  private async finishClose(): Promise<void> {
    this.closing = true;
    const session = this.session;
    if (session) await this.requestTermination(session.id, INTERRUPTED, INTERRUPTED);
  }

  private async startCurrentPhase(sessionId: string, message?: string): Promise<void> {
    const session = this.assertCurrent(sessionId, ["queued", "paused"]);
    const expectedStatus = session.status;
    if (this.executionPromise) throw new Error("Maintenance coordinator already has an active executor");
    if (!this.isCurrent(sessionId) || this.require(sessionId).status !== expectedStatus) return;
    session.startRunning();
    await this.publishStatus(session, "running", message ?? `Starting maintenance ${session.phase}`);
    if (!this.isCurrent(sessionId) || this.require(sessionId).status !== "running") return;
    const run = session.batchId === null ? this.runPreview(sessionId) : this.runApply(sessionId, session.batchId);
    const tracked = run.finally(() => {
      if (this.executionPromise === tracked) this.executionPromise = null;
      this.notify(sessionId);
    });
    this.executionPromise = tracked;
    void tracked.catch(() => undefined);
  }

  /** The movies the selected files belong to, known before any of them is read. */
  private async resolveMovies(
    selected: readonly MaintenanceSessionRef[],
    presetId: MaintenancePresetId,
    configuration: Configuration,
  ): Promise<MaintenanceSessionMovie[]> {
    const { roots, persistence } = this.deps;
    const pathOf = async (ref: RootFileRef) => resolveRootRelativePath(await roots.get(ref.rootId), ref.relativePath);
    const identityOf = async (ref: RootFileRef) => filesystemPathKey(await this.inventory.entryPath(await pathOf(ref)));
    const refs = await canonicalizeRootFileRefs(await roots.list(), selected);
    if (!refs.length) return [];
    const { library } = await persistence.get();
    const files = await Promise.all(
      refs.map(async (ref) => {
        const path = await pathOf(ref);
        const { number } = parseFileInfo(path, configuration.scrape);
        const beside = await this.inventory.videosOfMovie(path, number, configuration.scrape);
        return { ref, path, beside: beside.map((video) => video.filePath) };
      }),
    );
    const paths = [...new Set(files.flatMap(({ path, beside }) => [path, ...beside]))];
    const identities = await resolveLibraryIdentities(library, this.inventory, paths);
    const ownership = library.inventoryOwnership([...new Set(identities.map(({ identity }) => identity))]);
    const videos = await Promise.all(
      ownership
        .filter((entry) => entry.kind === "video")
        .map(async (entry) => ({ ...entry, path: await identityOf(entry) })),
    );
    const owners = new Map(videos.map((video) => [video.path, video.movieId]));
    const media = new Map(
      paths.map((path, index) => {
        const { identity, playsLibraryFile } = identities[index];
        return [path, { identity, playsLibraryFile, movieId: owners.get(identity) }];
      }),
    );
    const recorded = (path: string) => {
      const file = media.get(path);
      return file?.movieId ? [file] : [];
    };
    const selectedMovies = new Set<string>();
    const onlyLinked = new Set<string>();
    const joining = new Map<string, string>();
    for (const { ref, path, beside } of files) {
      const own = recorded(path);
      const found = own.length ? own : beside.flatMap(recorded);
      // A new version or part joins the library movie that has its number in the same folder, unless two have it.
      const [movieId, ...others] = new Set(found.map((file) => file.movieId));
      if (!movieId || others.length) continue;
      selectedMovies.add(movieId);
      if (!own.length) joining.set(await identityOf(ref), movieId);
      for (const file of found) if (file.playsLibraryFile) onlyLinked.add(file.identity);
    }
    // A selected link stands for the video it plays, which takes its place.
    const unlinked = files.filter(({ path }) => !recorded(path)[0]?.playsLibraryFile);
    for (const { path } of unlinked) for (const { identity } of recorded(path)) onlyLinked.delete(identity);
    const groups = await admitMaintenanceGroups({
      refs: [...unlinked.map(({ ref }) => ref), ...videos.filter((entry) => selectedMovies.has(entry.movieId))],
      ownership,
      joining,
      resolveRoot: (id) => roots.get(id),
      inventory: this.inventory,
      configuration,
    });
    return await Promise.all(
      groups.map(async (group) => {
        // The first file speaks for the movie, and a file that joins it must not replace what the library knows.
        const members = group.members.toSorted(
          (left, right) =>
            Number(joining.has(left.entryIdentity)) - Number(joining.has(right.entryIdentity)) ||
            refKey(left.source).localeCompare(refKey(right.source)),
        );
        const original =
          getMaintenancePreset(presetId).output === "move" &&
          members.find(({ entryIdentity }) => onlyLinked.has(entryIdentity));
        const { source: ref, fileId } = members[0];
        const filePath = await pathOf(ref);
        const currentDir = dirname(filePath);
        return {
          entry: {
            fileId,
            ref,
            fileInfo: parseFileInfo(filePath, configuration.scrape),
            nfoPaths: [],
            assets: { sceneImages: [], actorPhotos: [] },
            currentDir,
            groupingDirectory: currentDir,
          },
          movieGroup: {
            movieId: group.movieId,
            files: members.map((member) => ({ ...member.source, fileId: member.fileId })),
            assets: group.assets,
          },
          error:
            group.error ??
            (original
              ? `Only a link to this video was selected, and organizing would move the video itself; select it where it lies to organize it: ${original.fileInfo.filePath}`
              : undefined),
        };
      }),
    );
  }

  private async scanMovie(movie: MaintenanceMovieGroup, signal: AbortSignal): Promise<LocalScanEntry[]> {
    const { roots } = this.deps;
    const pathOf = async (ref: RootFileRef) => resolveRootRelativePath(await roots.get(ref.rootId), ref.relativePath);
    const assets = await Promise.all(movie.assets.map(async (asset) => ({ ...asset, path: await pathOf(asset) })));
    const registeredOutputs = new Map<string, { nfoPaths: string[]; assets: LocalScanEntry["assets"] }>();
    for (const member of assets.length ? movie.files : []) {
      const location: { nfoPaths: string[]; assets: LocalScanEntry["assets"] } = {
        nfoPaths: [],
        assets: { sceneImages: [], actorPhotos: [] },
      };
      for (const asset of assets.filter((asset) => asset.fileId === null || asset.fileId === member.fileId)) {
        if (asset.kind === "nfo") location.nfoPaths.push(asset.path);
        else if (asset.kind === "scene") location.assets.sceneImages.push(asset.path);
        else if (asset.kind === "actor") location.assets.actorPhotos.push(asset.path);
        else if (isMovieAssetKind(asset.kind)) location.assets[asset.kind] = asset.path;
      }
      registeredOutputs.set(await pathOf(member), location);
    }
    return await Promise.all(
      movie.files.map(async ({ fileId, rootId, relativePath }) => {
        const root = await roots.get(rootId);
        const [entry] = await this.runtime.scanRefs({ root, registeredOutputs, refs: [{ relativePath }], signal });
        return { ...entry, fileId, ref: { rootId, relativePath } };
      }),
    );
  }

  private async runPreview(sessionId: string): Promise<void> {
    const { signal } = this.sessionController;
    try {
      const session = this.assertCurrent(sessionId, ["running"]);
      const setup = this.pendingPreviewSetup;
      if (!session.manifestFixed) {
        session.startDiscovery();
        await this.publishChanged(session);
      }
      if (setup) {
        this.runtime = await this.deps.runtime.createSession({ ...setup, signal });
        this.pendingPreviewSetup = null;
      }
      signal.throwIfAborted();
      if (!session.manifestFixed) {
        if (!this.deps.discoverDirectory || !session.directoryScope || !setup)
          throw new Error("Directory scan is missing required configuration");
        let progressNotification = Promise.resolve();
        let progressError: unknown;
        const refs = await this.deps.discoverDirectory(
          session.directoryScope,
          setup.configuration,
          signal,
          (progress) => {
            session.recordDiscovery(progress);
            progressNotification = progressNotification
              .then(async () => {
                if (!signal.aborted) await this.publishChanged(session);
              })
              .catch((error) => {
                progressError = error;
              });
          },
          this.inventory,
        );
        await progressNotification;
        if (progressError) throw progressError;
        const movies = await this.resolveMovies(refs, session.presetId, setup.configuration);
        signal.throwIfAborted();
        session.fixDiscoveredMovies(movies);
        await this.publishChanged(session);
      }
      this.assertCurrent(sessionId, ["running", "paused"]);
      if (session.status === "paused") return;
      await this.executeItems(session.pendingPreviews(), async (preview, context) => {
        session.markPreviewProcessing(preview.id);
        await this.publishChanged(session);
        let result: Partial<MaintenancePreviewResult> = {};
        try {
          // The first file speaks for the movie, and a version without an NFO in a shared folder knows nothing of it.
          const files = (await this.scanMovie(preview.movieGroup, context.signal)).toSorted(
            (left, right) => Number(Boolean(right.nfoPath)) - Number(Boolean(left.nfoPath)),
          );
          const [entry] = files;
          result = { entry, files };
          result = await this.runtime.previewMovie({
            presetId: session.presetId,
            entry,
            files,
            signal: context.signal,
          });
        } catch (error) {
          if (isAbortError(error) || context.signal.aborted) throw error;
          result = { ...result, status: "blocked", error: toErrorMessage(error) };
        }
        session.commitPreview(preview.id, result);
        await this.publishChanged(session);
      });
      if (!this.isCurrent(sessionId) || session.status !== "running") return;
      const { totalEntries, successCount } = session.progress();
      const allBlocked = Boolean(totalEntries) && successCount === 0;
      await this.finishSession(sessionId, allBlocked ? "failed" : "completed", allBlocked ? PREVIEW_ALL_FAILED : null);
    } catch (error) {
      if (this.abandonedPhase(sessionId, error)) return;
      await this.failSession(sessionId, toErrorMessage(error));
    } finally {
      this.endPhase(sessionId);
    }
  }

  private async runApply(sessionId: string, batchId: string): Promise<void> {
    try {
      const session = this.assertCurrent(sessionId, ["running"]);
      await this.executeItems(session.pendingBatchItems(), async (item, { signal }) => {
        const { entry, files, movieGroup, ...preview } = session.markApplyProcessing(item);
        let result: MaintenanceApplyItemResult;
        let publication: MaintenancePublication | undefined;
        if (preview.status === "blocked" || !files) {
          result = { status: "skipped", error: preview.error ?? "Maintenance preview is not applicable" };
        } else {
          try {
            const roots = await this.deps.roots.list();
            const { library } = await this.deps.persistence.get();
            const applied = await this.runtime.applyEntry({
              presetId: session.presetId,
              entry,
              committed: buildMaintenanceApplyData(entry, preview, item.selection.fieldSelections),
              files,
              signal,
              publication: {
                library,
                roots,
                commit: (movie) => writeCommittedMovie(library, movie),
                identity: { movieId: movieGroup.movieId, assets: movieGroup.assets },
              },
            });
            result = { status: applied.status, error: applied.error };
            if (applied.status === "success") publication = applied.publication;
          } catch (error) {
            const stopped = isAbortError(error) || signal.aborted;
            result = {
              status: stopped || error instanceof PublicationConflictError ? "skipped" : "failed",
              error: stopped ? STOPPED_ITEM : toErrorMessage(error),
            };
          }
        }
        if (session.commitItem(item, result)) await this.publishChanged(session);
        if (publication) await this.deps.events?.publish({ kind: "published", batchId, publication });
        if (result.status === "failed" && result.error)
          await this.publishLog(session, "failed", `${preview.relativePath}: ${result.error}`);
      });
      if (!this.isCurrent(sessionId) || session.status !== "running") return;
      const failedAll = session.progress().successCount === 0;
      await this.finishSession(sessionId, failedAll ? "failed" : "completed", failedAll ? APPLY_FAILED : null);
    } catch (error) {
      if (this.abandonedPhase(sessionId, error)) return;
      const message = toErrorMessage(error);
      await this.skipOutstanding(sessionId, message);
      await this.failSession(sessionId, message);
    } finally {
      this.endPhase(sessionId);
    }
  }

  private async executeItems<TItem>(
    items: readonly TItem[],
    runItem: (item: TItem, context: TaskExecutorContext) => Promise<void>,
  ): Promise<void> {
    const executor = new TaskExecutor<TItem>({ concurrency: this.concurrency, runItem });
    this.executor = executor;
    await executor.execute(items, this.sessionController.signal);
  }

  private async skipOutstanding(sessionId: string, error: string): Promise<void> {
    const session = this.assertCurrent(sessionId, ["running", "paused", "stopping"]);
    if (session.skipOutstanding(error)) await this.publishChanged(session);
  }

  private async waitForApply(
    sessionId: string,
    batchId: string,
    selectedIds: ReadonlySet<string>,
  ): Promise<MaintenanceApplyBatch> {
    for (;;) {
      const revision = this.revision;
      const session = this.require(sessionId);
      if (["completed", "failed", "stopped", "interrupted"].includes(session.status)) {
        if (session.batchId !== batchId)
          throw new Error("Maintenance execution status has changed; please review task progress again");
        return {
          session: session.statusSnapshot(),
          batchId,
          items: session.editablePreviews(),
          applied: session.applyLogs().filter((log) => selectedIds.has(log.previewId)),
        };
      }
      await this.waitForChange(sessionId, revision);
    }
  }

  private async finishSession(
    sessionId: string,
    status: "completed" | "failed" | "stopped" | "interrupted",
    error: string | null,
  ): Promise<void> {
    const session = this.assertCurrent(sessionId, ["running", "discovering", "stopping"]);
    session.finish(status, error);
    const progress = session.progress();
    const message =
      session.phase === "preview"
        ? status === "failed"
          ? (error ?? "Maintenance preview failed")
          : `Maintenance preview completed. Ready: ${progress.successCount}, Blocked: ${progress.failedCount}`
        : status === "failed"
          ? (error ?? APPLY_FAILED)
          : `Maintenance completed. Succeeded: ${progress.successCount}, Failed: ${progress.failedCount}`;
    await this.publishStatus(session, status, message);
  }

  private async failSession(sessionId: string, error: string): Promise<void> {
    if (!this.isCurrent(sessionId)) return;
    const session = this.require(sessionId);
    if (session.status !== "running" && session.status !== "discovering" && session.status !== "stopping") return;
    await this.finishSession(sessionId, "failed", error);
  }

  private require(sessionId: string): MaintenanceSession {
    if (!this.session || this.session.id !== sessionId)
      throw new NotFoundError(`Maintenance session not found: ${sessionId}`);
    return this.session;
  }

  private isCurrent(sessionId: string): boolean {
    return Boolean(this.session && this.session.id === sessionId);
  }

  private assertCurrent(sessionId: string, statuses?: readonly MaintenanceSessionStatus[]): MaintenanceSession {
    const session = this.session;
    if (!session || session.id !== sessionId) throw new InactiveMaintenanceSessionError(OWNERSHIP_CHANGED);
    session.assertActive(statuses);
    return session;
  }

  private abandonedPhase(sessionId: string, error: unknown): boolean {
    if (!this.isCurrent(sessionId) || this.closing) return true;
    const current = this.require(sessionId);
    return (
      current.status === "paused" ||
      isAbortError(error) ||
      current.status === "stopping" ||
      error instanceof InactiveMaintenanceSessionError
    );
  }

  private endPhase(sessionId: string): void {
    this.executor = null;
    this.notify(sessionId);
  }

  private async publishStatus(session: MaintenanceSession, type: string, message: string): Promise<void> {
    await this.publishChanged(session);
    await this.publishLog(session, type, message);
  }

  private async publishChanged(session: MaintenanceSession): Promise<void> {
    await this.deps.events?.publish({ kind: "session-changed", session: session.statusSnapshot() });
    this.notify(session.id);
  }

  private async publishLog(session: MaintenanceSession, type: string, message: string): Promise<void> {
    await this.deps.events?.publish({
      kind: "log",
      sessionId: session.id,
      event: { id: randomUUID(), sessionId: session.id, type, message, createdAt: new Date() },
    });
    this.notify(session.id);
  }

  private notify(sessionId: string): void {
    this.revision += 1;
    const waiters = this.changeWaiters.get(sessionId);
    if (!waiters) return;
    this.changeWaiters.delete(sessionId);
    for (const waiter of waiters) waiter();
  }

  private waitForChange(sessionId: string, since: number): Promise<void> {
    if (this.revision !== since) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const waiters = this.changeWaiters.get(sessionId) ?? new Set<() => void>();
      waiters.add(resolve);
      this.changeWaiters.set(sessionId, waiters);
    });
  }

  private async awaitCurrentExecution(): Promise<void> {
    for (;;) {
      const current = this.executionPromise;
      if (!current) return;
      await current.catch(() => undefined);
      if (this.executionPromise === current) return;
    }
  }

  private assertOpen(): void {
    if (this.closing) throw new Error("Maintenance coordinator is closed");
  }
}
