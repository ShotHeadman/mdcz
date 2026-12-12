import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { UnrecoverableNetworkError } from "@mdcz/runtime/network";
import { noopRuntimeLogger } from "@mdcz/runtime/shared";
import { describe, expect, it, vi } from "vitest";
import { StageNameChecker } from "./stageNameChecker";

const PERFORMERS: Record<string, string[] | Error> = {
  橋本ありな: ["橋本ありな", "新ありな"],
  浅野こころ: ["浅野こころ", "歌野こころ"],
  Nobody: ["Nobody"],
  Flaky: new Error("avbase unavailable"),
  Replay: new UnrecoverableNetworkError("refused"),
};

const createChecker = (filePath: string, calls: string[]) =>
  new StageNameChecker({
    filePath,
    actorSources: {
      lookupStageNames: async (_configuration, name) => {
        calls.push(name);
        const answer = PERFORMERS[name];
        if (answer instanceof Error) throw answer;
        return answer;
      },
    },
    configuration: async () => ({}) as never,
    logger: noopRuntimeLogger,
    onChange: () => undefined,
  });

const settled = async (checker: StageNameChecker) =>
  await vi.waitFor(async () => {
    const summary = await checker.summary([]);
    expect(summary.run.running).toBe(false);
    return summary.run;
  });

describe("StageNameChecker", () => {
  it("checks each performer once from the first library check on, keeps the result, and lists the ones the library splits", async () => {
    const filePath = path.join(await mkdtemp(path.join(tmpdir(), "stage-names-")), "actor-stage-names.json");
    const calls: string[] = [];
    const checker = createChecker(filePath, calls);
    const library = ["新ありな", "橋本ありな", "浅野こころ", "Nobody", "Flaky"].map((name) => ({ name }));

    // Scrapes check nothing until the user has had the library checked.
    await checker.checkPublished(["橋本ありな"]);
    await checker.checkLibrary(library.map(({ name }) => name).toReversed());
    // 新ありな is covered by 橋本ありな's check; a failed name stays unchecked.
    expect(await settled(checker)).toEqual({ running: false, pending: 0, checked: 3, failed: 1, error: null });
    expect(calls).toEqual(["Flaky", "Nobody", "浅野こころ", "橋本ありな"]);
    await expect(checker.summary(library)).resolves.toMatchObject({
      checked: 4,
      total: 5,
      splits: [["新ありな", "橋本ありな"]],
    });

    // Saved checks and the opt-in survive a restart; only what failed is asked again, and a refusal stops the rest.
    calls.length = 0;
    const restarted = createChecker(filePath, calls);
    await restarted.checkPublished(["橋本ありな", "新ありな", "Replay", "Flaky"]);
    expect(await settled(restarted)).toMatchObject({ checked: 0, failed: 0, error: "refused" });
    expect(calls).toEqual(["Replay"]);
  });
});
