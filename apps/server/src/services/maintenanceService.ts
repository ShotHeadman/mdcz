import {
  type MaintenanceCoordinatorEvent,
  type MaintenanceRuntime,
  MaintenanceSessionCoordinator,
  resolveMaintenanceTarget,
} from "@mdcz/runtime/maintenance";
import { createDirectoryScope, discoverDirectoryFiles } from "@mdcz/runtime/scrape";
import type { LibraryTaskGate } from "@mdcz/runtime/tasks";
import type { MaintenanceActiveSessionSnapshot, MaintenanceSessionSnapshot } from "@mdcz/shared/maintenanceTasks";
import type {
  MaintenanceApplyInput,
  MaintenanceMutationAckDto,
  MaintenanceSessionInput,
  MaintenanceStartInput,
  MaintenanceUpdateDraftInput,
} from "@mdcz/shared/serverDtos";
import { toTaskEventDto } from "../taskDto";
import type { TaskEventBus, TaskLifecycleEvent } from "../taskEvents";
import type { LibraryService } from "./libraryService";
import type { MediaRootService } from "./mediaRootService";
import type { ServerPersistenceService } from "./persistenceService";
import type { PublicationFollowUp } from "./publicationFollowUp";
import { decorateTaskLog } from "./runtimeLogService";

const MAINTENANCE_FINISHED: ReadonlySet<string> = new Set(["completed", "failed", "stopped", "interrupted"]);

/** What a maintenance session reads from the server: its roots, its library, and the videos a directory holds. */
export const createMaintenancePorts = (persistence: ServerPersistenceService, mediaRoots: MediaRootService) =>
  ({
    roots: {
      assertRootIntegrity: (ids) => mediaRoots.assertRootIntegrity(ids),
      get: async (rootId) => await mediaRoots.get(rootId),
      list: async () => await mediaRoots.listRoots(),
    },
    discoverDirectory: async (scope, configuration, signal, onProgress, inventory) =>
      (
        await discoverDirectoryFiles({
          scope,
          configuration,
          signal,
          onProgress,
          inventory,
          mediaRoots,
          platform: "server",
        })
      ).refs,
    persistence: {
      get: async () => ({ library: (await persistence.getState()).repositories.library }),
    },
  }) satisfies Partial<ConstructorParameters<typeof MaintenanceSessionCoordinator>[0]>;

export class MaintenanceService {
  private readonly runtime: MaintenanceRuntime;
  private readonly coordinator: MaintenanceSessionCoordinator;
  private announcedStage = "";

  constructor(
    private readonly persistence: ServerPersistenceService,
    private readonly mediaRoots: MediaRootService,
    private readonly taskEvents: TaskEventBus,
    runtime: MaintenanceRuntime,
    taskGate: LibraryTaskGate,
    private readonly followUp: PublicationFollowUp,
    private readonly library: Pick<LibraryService, "refsMatching">,
  ) {
    this.runtime = runtime;
    this.coordinator = new MaintenanceSessionCoordinator({
      ...createMaintenancePorts(persistence, mediaRoots),
      runtime: this.runtime,
      taskGate,
      events: { publish: async (event) => await this.publishCoordinatorEvent(event) },
    });
  }

  async start(input: MaintenanceStartInput): Promise<MaintenanceMutationAckDto> {
    if ("rerunSessionId" in input) {
      const handle = await this.coordinator.rerunDirectory(input.rerunSessionId);
      void handle.completion.catch(() => undefined);
      return { sessionId: handle.session.id };
    }
    const libraryId = "libraryFilter" in input ? input.libraryFilter.libraryId : input.libraryId;
    const configuration = await this.runtime.getConfiguration();
    const { repositories } = await this.persistence.getState();
    const output = await resolveMaintenanceTarget(
      input.presetId,
      libraryId ? repositories.mediaLibraries.get(libraryId) : undefined,
      this.mediaRoots,
    );
    if ("source" in input) {
      const directoryScope = createDirectoryScope(
        input.source,
        output?.target.outputPath ?? input.source.scanDir,
        configuration,
        "maintenance",
      );
      const scan = await this.mediaRoots.admitDirectory({ hostPath: directoryScope.scanDir });
      const handle = await this.coordinator.startPreview({
        rootId: scan.root.id,
        presetId: input.presetId,
        refs: [],
        outputRootId: output?.outputRootId ?? scan.root.id,
        outputRelativeDirectory: output?.outputRelativeDirectory ?? scan.relativeDirectory,
        libraryId,
        target: output?.target,
        directoryScope,
        configuration,
      });
      void handle.completion.catch(() => undefined);
      return { sessionId: handle.session.id };
    }
    const refs = "refs" in input ? input.refs : await this.library.refsMatching(input.libraryFilter);
    const [firstRef] = refs;
    if (!firstRef) throw new Error("No movie in the library has this issue any more");
    const handle = await this.coordinator.startPreview({
      rootId: firstRef.rootId,
      presetId: input.presetId,
      refs,
      libraryId,
      outputRootId: output?.outputRootId,
      outputRelativeDirectory: output?.outputRelativeDirectory,
      target: output?.target,
      configuration,
    });
    void handle.completion.catch(() => undefined);
    return { sessionId: handle.session.id };
  }

  async execute(input: MaintenanceApplyInput): Promise<MaintenanceMutationAckDto> {
    const { items } = await this.coordinator.readPreview(input.sessionId);
    if (items.length === 0) throw new Error("No maintenance previews to apply");
    const fieldsByPreview = new Map((input.selections ?? []).map((item) => [item.previewId, item.fieldSelections]));
    const handle = await this.coordinator.beginApply({
      sessionId: input.sessionId,
      selections: (input.previewIds ?? items.map((item) => item.id)).map((previewId) => ({
        previewId,
        fieldSelections: fieldsByPreview.get(previewId),
      })),
    });
    void handle.completion.catch(() => undefined);
    return { sessionId: input.sessionId };
  }

  async pause(input: MaintenanceSessionInput): Promise<MaintenanceMutationAckDto> {
    const snapshot = await this.coordinator.pause(input.sessionId);
    return { sessionId: snapshot.id };
  }

  async resume(input: MaintenanceSessionInput): Promise<MaintenanceMutationAckDto> {
    const snapshot = await this.coordinator.resume(input.sessionId);
    return { sessionId: snapshot.id };
  }

  async stop(input: MaintenanceSessionInput): Promise<MaintenanceMutationAckDto> {
    const snapshot = await this.coordinator.stop(input.sessionId);
    return { sessionId: snapshot.id };
  }

  async getActiveSession(): Promise<MaintenanceActiveSessionSnapshot | null> {
    return await this.coordinator.getActiveSession();
  }

  /** The session's state without its movies, cheap enough to read often. */
  getStatus(): MaintenanceSessionSnapshot | null {
    return this.coordinator.getStatus();
  }

  async automationTask(): Promise<(TaskLifecycleEvent & { updatedAt: string; durationMs: number | null }) | null> {
    const session = this.getStatus();
    if (!session) return null;
    const { startedAt, completedAt } = session;
    return {
      ...(await this.toLifecycleEvent(session)),
      updatedAt: session.updatedAt.toISOString(),
      durationMs:
        startedAt && completedAt ? session.earlierPhasesMs + completedAt.getTime() - startedAt.getTime() : null,
    };
  }

  async updateDraft(input: MaintenanceUpdateDraftInput): Promise<MaintenanceMutationAckDto> {
    await this.coordinator.updateDraft(input);
    return { sessionId: input.sessionId };
  }

  async discardSession(input?: { sessionId?: string }): Promise<MaintenanceMutationAckDto> {
    const sessionId = input?.sessionId ?? this.getStatus()?.id ?? "";
    await this.coordinator.discardSession(input?.sessionId);
    return { sessionId };
  }

  async close(): Promise<void> {
    await this.coordinator.close();
  }

  private async publishCoordinatorEvent(event: MaintenanceCoordinatorEvent): Promise<void> {
    switch (event.kind) {
      case "session-changed": {
        const { batchId, status, id } = event.session;
        const stage = [id, batchId, status].join(":");
        if (stage === this.announcedStage) {
          this.taskEvents.invalidateSoon("maintenance");
          return;
        }
        this.announcedStage = stage;
        this.taskEvents.invalidate("maintenance", "activity");
        if (!batchId) return;
        // Only applying changes anything; each batch of the session is a run of its own to a webhook.
        this.taskEvents.lifecycle({ ...(await this.toLifecycleEvent(event.session)), runId: batchId });
        if (MAINTENANCE_FINISHED.has(status)) this.followUp.finished(batchId);
        return;
      }
      case "published": {
        const { directories, videos, newActors } = event.publication;
        const configuration = await this.runtime.getConfiguration();
        void this.followUp.published({ runId: event.batchId, directories, videos, actors: newActors, configuration });
        return;
      }
      case "log": {
        const dto = toTaskEventDto({ ...event.event, taskId: event.sessionId });
        this.taskEvents.log(decorateTaskLog(dto));
        return;
      }
    }
  }

  private async toLifecycleEvent(session: MaintenanceSessionSnapshot): Promise<TaskLifecycleEvent> {
    const root = await this.mediaRoots.get(session.rootId).catch(() => null);
    return {
      id: session.id,
      kind: "maintenance",
      rootId: session.rootId,
      rootDisplayName: root?.displayName ?? "Unknown media directory",
      status: session.status,
      startedAt: session.startedAt?.toISOString() ?? null,
      completedAt: session.completedAt?.toISOString() ?? null,
      error: session.error,
    };
  }
}
