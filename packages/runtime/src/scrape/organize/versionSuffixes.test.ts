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
      name: "replaces separators media servers don't group by and brackets",
      candidates: [
        candidate("ABC-123.strm"),
        candidate("ABC-123_4k.strm", { filenameResolution: "4K" }),
        candidate("ABC-123 [FHD] (LTX).strm"),
      ],
      expected: [undefined, " - 4k", " - FHD LTX"],
    },
    {
      name: "reads a suffix back without the words of the name it is placed under",
      candidates: [
        candidate("ABC-123-C.mp4", { inPlace: true, playedPath: join(target, "ABC-123-C.mp4") }),
        candidate("ABC-123-C-LTX.mp4", { playedPath: join(target, "ABC-123-C.mp4") }),
        candidate("ABC-123-C - 800p.mp4", { height: 800, playedPath: join(target, "ABC-123-C.mp4") }),
      ],
      expected: [undefined, "-LTX", " - 800p"],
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
