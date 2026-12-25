import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicationConflictError } from "../publication/conflicts";
import { DirectoryInventory } from "./DirectoryInventory";
import { ScrapeTargetClaims, type ScrapeTargetMember } from "./targetClaims";

let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), "mdcz-targets-"));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});
const target = (sourcePath: string, targetPath: string, link?: "symlink" | "strm"): ScrapeTargetMember => ({
  sourcePath,
  targetPath,
  link,
});

describe("scrape target claims", () => {
  it("rejects names held by the folder, by an earlier movie or by a sibling video, without inspecting unrelated entries", async () => {
    await fs.writeFile(join(root, "ABC-123.mkv"), "existing");
    await fs.mkdir(join(root, "links"));
    await fs.writeFile(join(root, "links", "GHI-789.strm"), `${join(root, "other version.mp4")}\n`);
    const missing = join(root, "missing");
    await fs.mkdir(missing);
    await fs.symlink(missing, join(root, "unrelated.link"), process.platform === "win32" ? "junction" : "dir");
    await fs.rm(missing, { recursive: true });
    const inventory = new DirectoryInventory();
    const stats = vi.spyOn(fs, "stat");
    const output = join(root, "output");
    const claims = new ScrapeTargetClaims(inventory, new Map([[join(root, "waiting.jpg"), "waiting"]]));
    const occupied = "Target directory already contains a movie with the same name";
    for (const member of [
      target(join(root, "source.mp4"), join(root, "ABC-123.mp4")),
      target(join(root, "GHI-789.mp4"), join(root, "links", "GHI-789.strm"), "strm"),
    ])
      await expect(claims.claim("one", [member], [])).rejects.toMatchObject({ reason: occupied });

    const contenders = await Promise.allSettled([
      claims.claim("one", [target(join(root, "one.mp4"), join(output, "DEF-456.mp4"))], [join(output, "poster.jpg")]),
      claims.claim("two", [target(join(root, "two.mp4"), join(output, "DEF-456.mkv"))], [join(output, "poster.jpg")]),
    ]);
    expect(contenders.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(contenders.find((result) => result.status === "rejected")?.reason).toMatchObject({
      reason: "Multiple movies have identical target filenames",
    });

    for (const [members, artifacts, reason] of [
      [
        [
          target(join(root, "IPX-123.mp4"), join(output, "IPX-123.mp4")),
          target(join(root, "IPX-123-影片日文名称.mp4"), join(output, "IPX-123.mp4")),
        ],
        [],
        "Multiple videos of the same movie get the same target name and neither their names nor their resolution tells them apart; please adjust naming rules",
      ],
      [
        [target(join(root, "left.mp4"), join(output, "left.mp4"))],
        [join(root, "waiting.jpg")],
        "Generated file conflicts with video filename",
      ],
      [
        [target(join(root, "right.mp4"), join(output, "right.mp4"))],
        [join(output, "poster.jpg")],
        "Generated file paths for multiple movies conflict",
      ],
    ] as const) {
      const rejection = expect(claims.claim("three", members, artifacts)).rejects;
      await rejection.toBeInstanceOf(PublicationConflictError);
      await rejection.toMatchObject({ reason });
    }
    expect(stats).not.toHaveBeenCalled();
  });

  it("allows in-place alias rescrapes, links to their own source, multipart targets, separate directories, generated sidecars and shared actor photos", async () => {
    const source = join(root, "media");
    const alias = join(root, "alias");
    await fs.mkdir(source);
    await fs.symlink(source, alias, process.platform === "win32" ? "junction" : "dir");
    await fs.writeFile(join(source, "ABC-123-CD1.mp4"), "video");
    await fs.writeFile(join(source, "ABC-123-CD1-trailer.mp4"), "feature");
    const inventory = new DirectoryInventory();
    await inventory.entries(source);
    const listing = vi.spyOn(fs, "readdir");
    const stats = vi.spyOn(fs, "stat");
    const refs = [{ rootId: "source", relativePath: "ABC-123-CD1.mp4" }];
    const resolveRoot = async (id: string) => ({ id, hostPath: alias });
    await Promise.all([
      inventory.admitRefs(refs, resolveRoot),
      inventory.admitRefs(refs, resolveRoot),
      inventory.stats(join(source, "ABC-123-CD1.mp4")),
    ]);
    expect(stats).toHaveBeenCalledTimes(1);
    await inventory.admitRefs(refs, resolveRoot);
    expect(stats).toHaveBeenCalledTimes(1);
    await fs.link(join(source, "ABC-123-CD1.mp4"), join(source, "hardlink.mp4"));
    const distinct = [...refs, { rootId: "source", relativePath: "hardlink.mp4" }];
    if (process.platform !== "win32") {
      await fs.symlink(join(source, "ABC-123-CD1.mp4"), join(source, "symlink.mp4"));
      distinct.push({ rootId: "source", relativePath: "symlink.mp4" });
    }
    await expect(inventory.admitRefs(distinct, resolveRoot)).resolves.toEqual(distinct);
    await fs.writeFile(join(source, "ABC-123-CD1.nfo"), "<movie><num>ABC-123</num><title>Title</title></movie>");
    const reads = vi.spyOn(fs, "readFile");
    expect(reads).not.toHaveBeenCalled();
    await Promise.all([
      inventory.loadNfo(join(source, "ABC-123-CD1.nfo")),
      inventory.loadNfo(join(alias, "ABC-123-CD1.nfo")),
      inventory.readNfo(join(alias, "ABC-123-CD1.nfo")),
    ]);
    expect(reads).toHaveBeenCalledTimes(1);
    await fs.mkdir(join(root, "links"));
    await fs.writeFile(join(root, "links", "GHI-1.strm"), `${join(alias, "GHI-1.mp4")}\n`);
    const claims = new ScrapeTargetClaims(inventory, new Map());
    const actorPhoto = join(root, "actor", ".actors", "Actor A.jpg");
    for (const [movieId, members, artifacts] of [
      [
        "one",
        [
          target(join(alias, "ABC-123-CD1.mp4"), join(source, "ABC-123-CD1.mp4")),
          target(join(source, "ABC-123-CD2.mp4"), join(source, "ABC-123-CD2.mp4")),
        ],
        [],
      ],
      ["two", [target(join(source, "other.mp4"), join(root, "other", "ABC-123-CD1.mkv"))], []],
      ["three", [target(join(source, "GHI-1.mp4"), join(root, "links", "GHI-1.strm"), "strm")], []],
      ["four", [target(join(source, "DEF-1.mp4"), join(root, "actor", "DEF-1.mp4"))], [actorPhoto]],
      ["five", [target(join(source, "DEF-2.mp4"), join(root, "actor", "DEF-2.mp4"))], [actorPhoto]],
    ] as const)
      await expect(claims.claim(movieId, members, artifacts)).resolves.toBeUndefined();
    expect(listing.mock.calls.filter(([path]) => path === source)).toHaveLength(0);
  });
});
