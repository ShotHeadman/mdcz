import { defaultConfiguration } from "@mdcz/shared/config";
import { Website } from "@mdcz/shared/enums";
import type { ScrapeResult } from "@mdcz/shared/types";
import { describe, expect, it, vi } from "vitest";
import { getNetworkRequestExecutionContext, runWithNetworkChannel } from "./network/networkExecution";
import { applyScrapeNetworkPolicy, createScrapeExecutionPolicy } from "./scrape";
import { type ScrapeRunExecution, type ScrapeRunItem, ScrapeRunSession, TaskExecutor } from "./tasks";

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

describe("task executor", () => {
  it.each(["pause", "stop"] as const)("settles active work and stops queue admission on %s", async (action) => {
    const started = deferred();
    const release = deferred();
    const invoked: number[] = [];
    const applied: number[] = [];
    const executor = new TaskExecutor<number, number>({
      concurrency: 1,
      runItem: async (item, { signal }) => {
        invoked.push(item);
        started.resolve();
        if (action === "stop")
          await new Promise<void>((done) => signal.addEventListener("abort", () => done(), { once: true }));
        else await release.promise;
        return item;
      },
      applyResult: async (_item, result) => {
        applied.push(result);
      },
    });
    const run = executor.execute([1, 2, 3]);
    await started.promise;
    executor[action]();
    release.resolve();
    await run;
    expect(invoked).toEqual([1]);
    expect(applied).toEqual(action === "pause" ? [1] : []);
  });

  it("applies sibling results concurrently and finalizes both when one fails", async () => {
    const siblingApplied = deferred();
    const release = deferred();
    const finalized: number[] = [];
    let settled = false;
    const executor = new TaskExecutor<number, number>({
      concurrency: 2,
      runItem: async (item) => item,
      applyResult: async (item) => {
        if (item === 1) await release.promise;
        else {
          siblingApplied.resolve();
          throw new Error("publication failed");
        }
      },
      finalizeResult: async (_item, result) => {
        finalized.push(result);
      },
    });
    const run = executor.execute([1, 2, 3]).finally(() => {
      settled = true;
    });
    await siblingApplied.promise;
    expect(settled).toBe(false);
    release.resolve();
    await expect(run).rejects.toThrow("publication failed");
    expect(finalized.sort()).toEqual([1, 2]);
  });
});

const resultFor = (item: ScrapeRunItem, status: "success" | "failed" | "skipped" = "success"): ScrapeResult => ({
  fileId: item.id,
  rootId: item.rootId,
  relativePath: item.relativePath,
  fileName: item.relativePath,
  status,
  assets: [],
  ...(status === "failed" ? { error: "member failed" } : {}),
});

const executionFor = (): ScrapeRunExecution<ScrapeRunItem, string> => {
  const items = ["one", "two", "independent"].map((id) => ({
    id,
    rootId: "root",
    relativePath: `${id}.mp4`,
    sourcePath: `/media/${id}.mp4`,
    caseId: id,
  }));
  return {
    movieGroups: [
      { movieId: "m1", members: [items[0], items[1]], assets: [] },
      { movieId: "m2", members: [items[2]], assets: [] },
    ],
    concurrency: 1,
    prepareGroup: async (group) => ({ status: "prepared", prepared: group.members.map((item) => item.id).join(",") }),
    checkTargets: async () => undefined,
    executePreparedGroup: async ({ group }) => ({
      results: group.members.map((item) => ({ itemId: item.id, result: resultFor(item) })),
    }),
    commitItems: async (entries) =>
      entries.map(({ item, result }) => {
        if (!result) throw new Error("Missing movie result");
        return { itemId: item.id, result };
      }),
  };
};

describe("scrape movie groups", () => {
  it("retains whole-group preparation and its network scrape across pause and resume", async () => {
    const networkScrape = async () =>
      await runWithNetworkChannel("media", async () => getNetworkRequestExecutionContext()?.execution);
    const execution = executionFor();
    const started = deferred();
    const release = deferred();
    const prepared: string[][] = [];
    const networkScrapes: Array<object | undefined> = [];
    execution.prepareGroup = async (group) => {
      prepared.push(group.members.map((item) => item.id));
      if (group.members[0].id === "one") {
        networkScrapes.push(await networkScrape());
        started.resolve();
        await release.promise;
      }
      return { status: "prepared", prepared: group.members.map((item) => item.id).join(",") };
    };
    const executePreparedGroup = execution.executePreparedGroup;
    const execute = vi.fn<typeof executePreparedGroup>(async (entry, signal) => {
      if (entry.group.members[0].id === "one") networkScrapes.push(await networkScrape());
      return await executePreparedGroup(entry, signal);
    });
    execution.executePreparedGroup = execute;
    const session = new ScrapeRunSession({
      runId: "group-pause",
      totalItems: 3,
      prepare: async () => execution,
      onSnapshot: () => undefined,
    });
    await session.start();
    await started.promise;
    await session.pause();
    release.resolve();
    await session.waitForIdle();
    expect(session.snapshot().status).toBe("paused");
    expect(prepared).toEqual([["one", "two"]]);
    expect(execute).not.toHaveBeenCalled();
    await session.resume();
    await session.start();
    await session.waitForIdle();
    expect(prepared).toEqual([["one", "two"], ["independent"]]);
    expect(execute.mock.calls.map(([entry]) => entry.group.members.map((item) => item.id))).toEqual([
      ["one", "two"],
      ["independent"],
    ]);
    expect(session.snapshot()).toMatchObject({ status: "completed", progress: { completedItems: 3 } });
    // A recording keeps one network scrape per movie, so publishing must stay in the scrape that crawled.
    const [preparedIn, executedIn] = networkScrapes;
    expect(preparedIn).toBeDefined();
    expect(executedIn).toBe(preparedIn);
  });

  it("keeps a failed preparation's structured pending outcome while publishing independent movies", async () => {
    const execution = executionFor();
    const pendingOutcome = {
      kind: "ambiguous" as const,
      candidates: [
        { site: Website.AVBASE, detailUrl: "https://avbase.test/SW-130", title: "SWITCH SW-130" },
        { site: Website.AVBASE, detailUrl: "https://avbase.test/SW-130-plum", title: "Plum SW-130" },
      ],
    };
    const committed: ScrapeResult[] = [];
    const commit = execution.commitItems;
    execution.commitItems = async (entries) => {
      for (const entry of entries) if (entry.result) committed.push(entry.result);
      return await commit(entries);
    };
    execution.prepareGroup = async (group) =>
      group.members.some((item) => item.id === "one")
        ? { status: "failed", result: { ...resultFor(group.members[0], "failed"), pending: pendingOutcome } }
        : { status: "prepared", prepared: group.members.map((item) => item.id).join(",") };
    const execute = vi.fn(execution.executePreparedGroup);
    execution.executePreparedGroup = execute;
    const session = new ScrapeRunSession({
      runId: "preparation-failure-run",
      totalItems: 3,
      prepare: async () => execution,
      onSnapshot: () => undefined,
    });
    await session.start();
    await session.waitForIdle();
    expect(execute.mock.calls.map(([entry]) => entry.group.members.map((item) => item.id))).toEqual([["independent"]]);
    expect(session.snapshot().items.map((item) => item.status)).toEqual(["failed", "failed", "success"]);
    // The pending list needs the kind and candidates to offer a repair instead of a generic failure.
    expect(committed.find((result) => result.fileId === "one")?.pending).toEqual(pendingOutcome);
    expect(committed.find((result) => result.fileId === "two")?.pending).toEqual(pendingOutcome);
  });

  it("files a publish failure as failed items and keeps publishing sibling movies", async () => {
    const execution = executionFor();
    let publishAttempts = 0;
    const commit = execution.commitItems;
    execution.commitItems = async (entries) => {
      const movie = entries.filter((entry) => entry.item.id === "one" || entry.item.id === "two");
      if (movie.length > 0 && movie.every((entry) => entry.result?.status === "success") && publishAttempts++ === 0)
        throw new Error("Hardlinks need the library output on the same volume as the source");
      return await commit(entries);
    };
    const session = new ScrapeRunSession({
      runId: "publish-failure-run",
      totalItems: 3,
      prepare: async () => execution,
      onSnapshot: () => undefined,
    });
    await session.start();
    await session.waitForIdle();
    // The failing movie's files end failed, never skipped, so the pending list can still offer a repair.
    expect(session.snapshot().items.map((item) => item.status)).toEqual(["failed", "failed", "success"]);
    expect(session.snapshot().error).toContain("same volume");
  });

  it.each(["stop", "interrupt"] as const)("settles every member when a preparing movie is %s", async (action) => {
    const execution = executionFor();
    const started = deferred();
    execution.prepareGroup = async (group, signal) => {
      started.resolve();
      await new Promise<void>((done) => signal.addEventListener("abort", () => done(), { once: true }));
      return { status: "skipped", result: resultFor(group.members[0], "skipped") };
    };
    const session = new ScrapeRunSession({
      runId: `group-${action}`,
      totalItems: 3,
      prepare: async () => execution,
      onSnapshot: () => undefined,
    });
    await session.start();
    await started.promise;
    if (action === "stop") await session.stop();
    else await session.abortForShutdown();
    await session.waitForIdle();
    expect(session.snapshot().status).toBe(action === "stop" ? "stopped" : "interrupted");
    if (action === "stop") expect(session.snapshot().items.every((item) => item.status === "skipped")).toBe(true);
  });
});

describe("scrape execution policy", () => {
  it("uses configured concurrency and the shared rest gate", () => {
    const policy = createScrapeExecutionPolicy({
      ...defaultConfiguration,
      scrape: { ...defaultConfiguration.scrape, threadNumber: 4, restAfterCount: 2, restDuration: 30 },
    });
    expect(policy.concurrency).toBe(4);
    expect(policy.restGate).not.toBeNull();
  });

  it("updates media server limits and JavDB delays with the active configuration", () => {
    const calls: string[] = [];
    const client = {
      setDomainInterval: (domain: string, intervalMs: number, intervalCap?: number, concurrency?: number) => {
        calls.push(`interval:${domain}:${intervalMs}:${intervalCap}:${concurrency}`);
      },
      setDomainLimit: (host: string, rate: number, concurrency?: number) =>
        calls.push(`limit:${host}:${rate}:${concurrency}`),
      clearDomainLimit: (domain: string) => {
        calls.push(`clear:${domain}`);
      },
    };
    const configured = applyScrapeNetworkPolicy(client, {
      ...defaultConfiguration,
      emby: { ...defaultConfiguration.emby, url: "https://media.test:8096/emby" },
      jellyfin: { ...defaultConfiguration.jellyfin, url: "https://media.test:8920" },
    });
    expect(calls).toEqual(expect.arrayContaining(["limit:media.test:8096:5:3", "limit:media.test:8920:5:3"]));
    calls.length = 0;
    applyScrapeNetworkPolicy(client, defaultConfiguration, configured);
    expect(calls).toEqual(expect.arrayContaining(["clear:media.test:8096", "clear:media.test:8920"]));
    for (const [javdbUrl, hosts] of [
      ["", ["javdb.com", "www.javdb.com"]],
      ["https://www.javdb.com/", ["javdb.com", "www.javdb.com"]],
      ["https://javdb571.com/", ["javdb.com", "www.javdb.com", "javdb571.com"]],
    ] as const) {
      for (const javdbDelaySeconds of [2, 0]) {
        calls.length = 0;
        applyScrapeNetworkPolicy(client, {
          ...defaultConfiguration,
          network: { ...defaultConfiguration.network, javdbUrl },
          scrape: { ...defaultConfiguration.scrape, javdbDelaySeconds },
        });
        expect(calls).toEqual([
          "limit:127.0.0.1:8096:5:3",
          ...hosts.map((host) => (javdbDelaySeconds ? `interval:${host}:2000:1:1` : `clear:${host}`)),
        ]);
      }
    }
  });
});
