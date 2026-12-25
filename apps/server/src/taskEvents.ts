import type { LibraryEditJobDto } from "@mdcz/shared/libraryEdit";
import type {
  ActorSyncJobDto,
  LogEntryDto,
  PersonSyncJobDto,
  TaskNotificationDto,
  TaskStatus,
} from "@mdcz/shared/serverDtos";

export interface TaskLifecycleEvent {
  id: string;
  /** One of several runs under the same task, each reported as its own start and finish. */
  runId?: string;
  kind: "scan" | "scrape" | "maintenance";
  rootId: string;
  rootDisplayName: string;
  status: TaskStatus;
  startedAt: string | null;
  completedAt: string | null;
  error: string | null;
  /** Item outcomes of a finished scrape. */
  counts?: { success: number; failed: number; skipped: number };
}

export type TaskResource = Extract<TaskNotificationDto, { kind: "invalidate" }>["resources"][number];

/** The first change is announced after the delay, which gathers a burst; a long run is then announced per interval. */
const COALESCED_RESOURCES = {
  library: { delayMs: 250, intervalMs: 3_000 },
  maintenance: { delayMs: 0, intervalMs: 500 },
  pending: { delayMs: 250, intervalMs: 3_000 },
} as const;

export class TaskEventBus {
  readonly #listeners = new Set<(notification: TaskNotificationDto) => void>();
  readonly #lifecycleListeners = new Set<(task: TaskLifecycleEvent) => void>();
  readonly #coalesced = new Map<TaskResource, { sentAt: number; timer?: NodeJS.Timeout }>();

  subscribe(listener: (notification: TaskNotificationDto) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  subscribeLifecycle(listener: (task: TaskLifecycleEvent) => void): () => void {
    this.#lifecycleListeners.add(listener);
    return () => this.#lifecycleListeners.delete(listener);
  }

  lifecycle(task: TaskLifecycleEvent): void {
    for (const listener of this.#lifecycleListeners) listener(task);
  }

  invalidate(...resources: TaskResource[]): void {
    for (const resource of resources) {
      clearTimeout(this.#coalesced.get(resource)?.timer);
      this.#coalesced.set(resource, { sentAt: Date.now() });
    }
    this.emit({ kind: "invalidate", resources: [...new Set(resources)] });
  }

  /** For changes that come many at a time. */
  invalidateSoon(resource: keyof typeof COALESCED_RESOURCES): void {
    const { sentAt = 0, timer } = this.#coalesced.get(resource) ?? {};
    if (timer) return;
    const { delayMs, intervalMs } = COALESCED_RESOURCES[resource];
    const waitMs = Math.max(delayMs, sentAt + intervalMs - Date.now());
    this.#coalesced.set(resource, { sentAt, timer: setTimeout(() => this.invalidate(resource), waitMs).unref() });
  }

  log(log: LogEntryDto): void {
    this.emit({ kind: "log", log });
  }

  libraryEdit(job: LibraryEditJobDto): void {
    this.emit({ kind: "library-edit", job });
  }

  personSync(job: PersonSyncJobDto): void {
    this.emit({ kind: "person-sync", job });
  }

  actorSync(job: ActorSyncJobDto): void {
    this.emit({ kind: "actor-sync", job });
  }

  private emit(notification: TaskNotificationDto): void {
    for (const listener of this.#listeners) listener(notification);
  }

  listenerCount(): number {
    return this.#listeners.size;
  }
}

export const createTaskEventBus = (): TaskEventBus => new TaskEventBus();
export const formatSseEvent = (notification: TaskNotificationDto): string =>
  `event: notification\ndata: ${JSON.stringify(notification)}\n\n`;
