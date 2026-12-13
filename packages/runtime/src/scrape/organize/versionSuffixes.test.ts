import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assignVersionSuffixes, type VersionCandidate } from "./versionSuffixes";

const source = join("/downloads");
const target = join("/library", "ABC-123");
const candidate = (name: string, overrides: Partial<VersionCandidate> = {}): VersionCandidate => ({
  sourcePath: join(source, name),
  playedPath: join(target, "ABC-123.mp4"),
  inPlace: false,
  multipart: false,
  number: "ABC-123",
  size: 1,
  ...overrides,
});

describe("assignVersionSuffixes", () => {
  it("normalizes separators and excludes words already in the placed name", () => {
    for (const [file, expected, number = "ABC-123", base = number] of [
      ["ABC-123_4k.strm", " - 4k"],
      ["ABC-123 [FHD] (LTX).strm", " - FHD LTX"],
      ["ABC-123 -4K.mp4", " - 4K"],
      ["2024-01-123 [site] ABC-123-4K.mp4", "-4K"],
      ["2024.01.01_010124_001-4K.mp4", "-4K", "010124_001"],
      ["FC2-PPV-123456-4K.mp4", "-4K", "FC2-123456"],
      ["ABC-123-C-LTX.mp4", "-LTX", "ABC-123", "ABC-123-C"],
      ["ABC-123-C - 800p.mp4", " - 800p", "ABC-123", "ABC-123-C"],
      ["ABC-123-4K-C-LTX.mp4", "-4K-LTX", "ABC-123", "ABC-123-C"],
    ]) {
      const playedPath = join(target, `${base}.mp4`);
      const versions = [
        candidate(`${base}.mp4`, { number, playedPath, inPlace: true }),
        candidate(file, { number, playedPath }),
      ];
      expect(assignVersionSuffixes(versions), file).toEqual([undefined, expected]);
    }
  });

  it.each([
    {
      name: "keeps what each name adds after the number as written, and the plain name plain",
      candidates: [
        candidate("[site.com] ABC-123.strm"),
        candidate("ABC-123-4K.strm", { filenameResolution: "4K" }),
        candidate("abc-123 - LTX-restored.strm"),
        candidate("ABC-123-4K-修复版.strm", { filenameResolution: "4K" }),
      ],
      expected: [undefined, "-4K", " - LTX-restored", "-4K-修复版"],
    },
    {
      name: "suffixes probed resolution where names add nothing, keeping the highest plain",
      candidates: [candidate("a.mp4", { height: 1080 }), candidate("b.mp4", { height: 2160 })],
      expected: [" - 1080p", undefined],
    },
    {
      name: "keeps the highest probed resolution plain where every name adds something",
      candidates: [
        candidate("ABC-123-4K.mp4", { height: 1080, filenameResolution: "4K" }),
        candidate("ABC-123-LTX.mp4", { height: 2160 }),
      ],
      expected: ["-4K", undefined],
    },
    {
      name: "never renames the version already in place",
      candidates: [candidate("in-place", { inPlace: true, height: 1080 }), candidate("b.mp4", { height: 2160 })],
      expected: [undefined, " - 2160p"],
    },
    {
      name: "leaves versions nothing tells apart for the pre-run refusal",
      candidates: [candidate("ABC-123.mp4"), candidate("ABC-123-B.mkv", { playedPath: join(target, "ABC-123.mkv") })],
      expected: [undefined, undefined],
    },
    {
      name: "does not suffix multipart files",
      candidates: [
        candidate("a-cd1.mp4", { multipart: true, height: 1080 }),
        candidate("b-cd1.mp4", { multipart: true, height: 2160 }),
      ],
      expected: [undefined, undefined],
    },
  ])("$name", ({ candidates, expected }) => {
    expect(assignVersionSuffixes(candidates)).toEqual(expected);
  });
});
