import { defaultConfiguration } from "@mdcz/shared/config";
import type { ScanTaskDto } from "@mdcz/shared/serverDtos";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { TaskEventBus, type TaskLifecycleEvent } from "../taskEvents";
import { AutomationService, applyPathMappings } from "./automationService";

const makeTask = (id: string, status: ScanTaskDto["status"]): ScanTaskDto => ({
  id,
  kind: "scrape",
  rootId: "root-1",
  rootDisplayName: "Media",
  status,
  createdAt: "2026-08-24T00:00:00.000Z",
  updatedAt: "2026-08-24T00:01:00.000Z",
  startedAt: status === "queued" ? null : "2026-08-24T00:00:01.000Z",
  completedAt: status === "completed" || status === "failed" ? "2026-08-24T00:01:00.000Z" : null,
  videoCount: 1,
  directoryCount: 0,
  error: status === "failed" ? "failed" : null,
});

const WEBHOOK_URL = "http://webhook.test/events";

const createAutomationService = (taskEvents: TaskEventBus, channels: Array<"ntfy"> = []): AutomationService => {
  const configuration = {
    ...defaultConfiguration,
    notifications: {
      ...defaultConfiguration.notifications,
      webhookUrl: WEBHOOK_URL,
      webhookSecret: "test-secret",
      channels,
      ntfyUrl: "http://ntfy.test/mdcz",
    },
  };
  const service = new AutomationService({
    config: { get: async () => configuration },
    taskEvents,
    logger: { warn: vi.fn() },
  } as unknown as ConstructorParameters<typeof AutomationService>[0]);
  service.start();
  onTestFinished(() => service.close());
  return service;
};

const publishTask = (taskEvents: TaskEventBus, task: TaskLifecycleEvent): void => {
  taskEvents.lifecycle(task);
};

const delivered = async (service: AutomationService) => (await service.deliveryStatus()).webhook.delivered;

const requestBodies = (fetchMock: ReturnType<typeof vi.fn>): Array<Record<string, unknown>> =>
  fetchMock.mock.calls
    .filter(([url]) => url === WEBHOOK_URL)
    .map(([, init]) => JSON.parse(String((init as RequestInit | undefined)?.body)));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AutomationService webhook delivery", () => {
  it("delivers only the first running and terminal transitions of each run, and notifies channels once", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const taskEvents = new TaskEventBus();
    const service = createAutomationService(taskEvents, ["ntfy"]);
    service.notePending(2);

    publishTask(taskEvents, makeTask("task-1", "queued"));
    publishTask(taskEvents, makeTask("task-1", "running"));
    publishTask(taskEvents, makeTask("task-1", "paused"));
    publishTask(taskEvents, makeTask("task-1", "running"));
    publishTask(taskEvents, makeTask("task-1", "stopping"));
    const completed = { ...makeTask("task-1", "completed"), counts: { success: 3, failed: 1, skipped: 0 } };
    publishTask(taskEvents, completed);
    publishTask(taskEvents, completed);
    // A maintenance session applies its batches under one task ID, and each batch is a run of its own.
    for (const runId of ["batch-1", "batch-2"])
      publishTask(taskEvents, { ...makeTask("session", "completed"), kind: "maintenance", runId });

    await expect.poll(() => delivered(service)).toBe(4);
    await expect.poll(() => fetchMock.mock.calls.filter(([url]) => url !== WEBHOOK_URL).length).toBe(2);
    expect(fetchMock.mock.calls.find(([url]) => url === "http://ntfy.test/mdcz")?.[1]).toMatchObject({
      body: "Scrape finished: 3 succeeded, 1 failed; 2 new in the pending list",
    });

    expect(requestBodies(fetchMock)).toEqual([
      expect.objectContaining({ taskId: "task-1", kind: "scrape", status: "running" }),
      expect.objectContaining({ taskId: "task-1", kind: "scrape", status: "completed" }),
      expect.objectContaining({ taskId: "session", kind: "maintenance", status: "completed" }),
      expect.objectContaining({ taskId: "session", kind: "maintenance", status: "completed" }),
    ]);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      headers: expect.objectContaining({ "x-mdcz-webhook-secret": "test-secret" }),
    });
    expect((await service.deliveryStatus()).webhook).toMatchObject({ delivered: 4, failed: 0, lastError: null });
  });

  it("keeps deliveries FIFO and continues after an earlier HTTP failure", async () => {
    let resolveFirst: ((response: Response) => void) | undefined;
    const firstResponse = new Promise<Response>((resolve) => {
      resolveFirst = resolve;
    });
    let requestCount = 0;
    const fetchMock = vi.fn<typeof fetch>(() => {
      requestCount += 1;
      return requestCount === 1 ? firstResponse : Promise.resolve(new Response(null, { status: 204 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const taskEvents = new TaskEventBus();
    const service = createAutomationService(taskEvents);

    publishTask(taskEvents, makeTask("task-1", "running"));
    publishTask(taskEvents, makeTask("task-1", "completed"));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(requestBodies(fetchMock)).toEqual([expect.objectContaining({ taskId: "task-1", status: "running" })]);

    resolveFirst?.(new Response(null, { status: 503 }));
    await expect.poll(() => fetchMock.mock.calls.length).toBe(2);
    await expect.poll(() => delivered(service)).toBe(1);

    expect(requestBodies(fetchMock)).toEqual([
      expect.objectContaining({ taskId: "task-1", status: "running" }),
      expect.objectContaining({ taskId: "task-1", status: "completed" }),
    ]);
    expect((await service.deliveryStatus()).webhook).toMatchObject({ delivered: 1, failed: 1, lastError: null });
  });

  it("uses a ten-second timeout and lets the next queued delivery proceed", async () => {
    const timeoutController = new AbortController();
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeoutController.signal);
    let requestCount = 0;
    const fetchMock = vi.fn<typeof fetch>((_input, init) => {
      requestCount += 1;
      if (requestCount > 1) {
        return Promise.resolve(new Response(null, { status: 204 }));
      }

      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          "abort",
          () => reject(init.signal?.reason ?? new Error("Webhook request aborted")),
          { once: true },
        );
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const taskEvents = new TaskEventBus();
    const service = createAutomationService(taskEvents);

    publishTask(taskEvents, makeTask("task-1", "running"));
    publishTask(taskEvents, makeTask("task-2", "running"));

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(timeoutSpy).toHaveBeenCalledWith(10_000);

    timeoutController.abort(new Error("Webhook delivery timed out"));
    await expect.poll(() => fetchMock.mock.calls.length).toBe(2);
    await expect.poll(() => delivered(service)).toBe(1);

    expect(requestBodies(fetchMock).map((body) => body.taskId)).toEqual(["task-1", "task-2"]);
    expect((await service.deliveryStatus()).webhook).toMatchObject({ delivered: 1, failed: 1, lastError: null });
  });
  it("rejects new deliveries when the one-thousand-entry queue is full", async () => {
    const fetchMock = vi.fn<typeof fetch>(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    const taskEvents = new TaskEventBus();
    const service = createAutomationService(taskEvents);

    publishTask(taskEvents, makeTask("active", "running"));
    for (let index = 0; index <= 1_000; index += 1) {
      publishTask(taskEvents, makeTask(`queued-${index}`, "running"));
    }

    await expect.poll(() => fetchMock.mock.calls.length).toBe(1);
    expect((await service.deliveryStatus()).webhook).toMatchObject({ lastError: "Notification queue is full" });
  });
});

describe("applyPathMappings", () => {
  it("rewrites a downloader path by its longest matching prefix", () => {
    const mappings = [
      { from: "/downloads", to: "/data" },
      { from: "/downloads/complete", to: "D:\\Media" },
    ];
    expect(applyPathMappings("/downloads/complete/ABC-123.mp4", mappings, "win32")).toBe("D:\\Media\\ABC-123.mp4");
    expect(applyPathMappings("/downloads/other/x.mkv", mappings, "linux")).toBe("/data/other/x.mkv");
    expect(applyPathMappings("/downloadsX/x.mkv", mappings, "linux")).toBe("/downloadsX/x.mkv");
  });
});
