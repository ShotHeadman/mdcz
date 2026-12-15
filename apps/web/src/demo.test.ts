import { describe, expect, it } from "vitest";
import { type DemoRecording, demoAssetPath, demoCallKey, findDemoAnswer } from "./demo";

describe("demo recording", () => {
  const recording: DemoRecording = {
    [demoCallKey("library.list", { q: "" })]: { total: 5 },
    [demoCallKey("auth.status", undefined)]: { authenticated: true },
    [demoCallKey("app.ensureWatermarkDirectory", undefined)]: { path: "/watermarks" },
  };

  it.each([
    ["a recorded query", "library.list", { q: "" }, "query", { value: { total: 5 } }],
    ["a recorded query without input", "auth.status", undefined, "query", { value: { authenticated: true } }],
    [
      "a query with unrecorded input falls back to the recorded one",
      "library.list",
      { q: "x" },
      "query",
      { value: { total: 5 } },
    ],
    ["a query never recorded", "logs.list", {}, "query", undefined],
    [
      "a mutation the pages run on their own",
      "app.ensureWatermarkDirectory",
      undefined,
      "mutation",
      { value: { path: "/watermarks" } },
    ],
    ["a mutation never recorded is refused", "library.delete", { id: "1" }, "mutation", undefined],
  ] as const)("answers %s", (_case, path, input, kind, expected) => {
    expect(findDemoAnswer(recording, path, input, kind)).toEqual(expected);
  });

  it.each([
    [{ rootId: "r", path: "INCEPTION/poster.jpg" }, "assets/r/INCEPTION/poster.jpg"],
    [
      { rootId: "r", path: "INCEPTION\\poster.jpg", width: 160, format: "webp" },
      "assets/r/INCEPTION/poster.jpg@160.webp",
    ],
    [
      { rootId: "r", path: "/INCEPTION/extrafanart/fanart1.jpg", width: 640, format: "source" },
      "assets/r/INCEPTION/extrafanart/fanart1.jpg@640.jpg",
    ],
  ] as const)("stores asset %o at %s", (input, expected) => {
    expect(demoAssetPath(input)).toBe(expected);
  });
});
