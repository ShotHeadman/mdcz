import { existsSync } from "node:fs";
import * as fs from "node:fs/promises";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MoveOutput } from "./MoveOutput";
import { outputFileSystem } from "./outputFileSystem";
import { publicationPolicy } from "./publicationPolicy";

vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs/promises")>()),
  readlink: vi.fn(),
}));

const directories: string[] = [];

afterEach(async () => {
  publicationPolicy.reset();
  vi.restoreAllMocks();
  vi.mocked(fs.readlink).mockReset();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const fixture = async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "mdcz-move-output-"));
  directories.push(directory);
  const sourcePath = path.join(directory, "source.mp4");
  const targetPath = path.join(directory, "library", "target.mp4");
  await writeFile(sourcePath, "video");
  const observed = await fs.stat(sourcePath);
  return {
    directory,
    sourcePath,
    targetPath,
    move: {
      transfer: "move" as "move" | "hardlink" | "copy",
      source: { rootId: "root", relativePath: "source.mp4" },
      target: { rootId: "root", relativePath: "library/target.mp4" },
      sourcePath,
      targetPath,
      dev: observed.dev,
      ino: observed.ino,
      size: observed.size,
      mtimeMs: observed.mtimeMs,
    },
  };
};

describe("MoveOutput", () => {
  it("restores uncommitted media and metadata when the database commit fails", async () => {
    const test = await fixture();
    const nfoPath = path.join(path.dirname(test.targetPath), "movie.nfo");
    const posterPath = path.join(path.dirname(test.targetPath), "poster.jpg");
    await fs.mkdir(path.dirname(posterPath), { recursive: true });
    await writeFile(posterPath, "old poster");
    await expect(
      new MoveOutput().install({
        moves: [test.move],
        artifacts: [
          { targetPath: nfoPath, data: "nfo" },
          { targetPath: posterPath, data: "new poster" },
        ],
        commit: () => {
          expect(existsSync(test.targetPath)).toBe(true);
          throw new Error("commit failed");
        },
      }),
    ).rejects.toThrow("commit failed");
    await expect(readFile(test.sourcePath, "utf8")).resolves.toBe("video");
    await expect(readFile(test.targetPath)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(nfoPath)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(posterPath, "utf8")).resolves.toBe("old poster");
    expect(await fs.readdir(path.dirname(test.targetPath))).toEqual(["poster.jpg"]);

    const rewritten = await fixture();
    await expect(
      new MoveOutput().install({
        moves: [{ ...rewritten.move, rewrittenContent: "rewritten" }],
        artifacts: [],
        commit: () => {
          throw new Error("commit failed");
        },
      }),
    ).rejects.toThrow("commit failed");
    await expect(readFile(rewritten.sourcePath, "utf8")).resolves.toBe("video");
    await expect(readFile(rewritten.targetPath)).rejects.toMatchObject({ code: "ENOENT" });
    expect(existsSync(path.dirname(rewritten.targetPath))).toBe(false);

    const crossDevice = await fixture();
    await expect(
      new MoveOutput({
        ...outputFileSystem,
        rename: async (source, target) => {
          if (source === crossDevice.sourcePath) throw Object.assign(new Error("cross device"), { code: "EXDEV" });
          await fs.rename(source, target);
        },
      }).install({
        moves: [crossDevice.move],
        artifacts: [],
        commit: () => {
          throw new Error("commit failed");
        },
      }),
    ).rejects.toThrow("commit failed");
    await expect(readFile(crossDevice.sourcePath, "utf8")).resolves.toBe("video");
    await expect(readFile(crossDevice.targetPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("keeps the cross-device source through commit and deletes it afterward", async () => {
    const test = await fixture();
    const rename = vi.fn(async (source: string, target: string) => {
      if (source === test.sourcePath) throw Object.assign(new Error("cross device"), { code: "EXDEV" });
      await fs.rename(source, target);
    });
    const commit = vi.fn(() => {
      expect(existsSync(test.sourcePath)).toBe(true);
      return "committed";
    });
    const result = await new MoveOutput({ ...outputFileSystem, rename }).install({
      moves: [test.move],
      artifacts: [],
      commit,
    });
    expect(result).toBe("committed");
    expect(commit).toHaveBeenCalledOnce();
    await expect(readFile(test.targetPath, "utf8")).resolves.toBe("video");
    await expect(readFile(test.sourcePath)).rejects.toMatchObject({ code: "ENOENT" });

    // A direct publication copies the video straight to its final name, renaming nothing it has created.
    const direct = await fixture();
    const directRename = vi.fn(outputFileSystem.rename);
    const directCopyFile = vi.fn(async () => {
      throw Object.assign(new Error("copyfile refused"), { code: "EIO" });
    });
    await new MoveOutput({ ...outputFileSystem, rename: directRename, copyFile: directCopyFile }).install({
      moves: [{ ...direct.move, transfer: "copy" }],
      artifacts: [{ targetPath: path.join(path.dirname(direct.targetPath), "movie.nfo"), data: "<movie/>" }],
      direct: true,
      commit: () => undefined,
    });
    expect(directRename).not.toHaveBeenCalled();
    expect(directCopyFile).not.toHaveBeenCalled();
    await expect(readFile(direct.targetPath, "utf8")).resolves.toBe("video");
    await expect(readFile(direct.sourcePath, "utf8")).resolves.toBe("video");
    expect(await fs.readdir(path.dirname(direct.targetPath))).toEqual(["movie.nfo", "target.mp4"]);

    // An undetected mount that returns EIO on the copied video's rename falls back to direct write for video and artifacts.
    const fallback = await fixture();
    const fallbackLogger = { warn: vi.fn() };
    await new MoveOutput(
      {
        ...outputFileSystem,
        rename: async (source, target) => {
          if (source.endsWith(".part")) throw Object.assign(new Error("i/o error"), { code: "EIO" });
          await fs.rename(source, target);
        },
      },
      fallbackLogger,
    ).install({
      moves: [{ ...fallback.move, transfer: "copy" }],
      artifacts: [{ targetPath: path.join(path.dirname(fallback.targetPath), "movie.nfo"), data: "<movie/>" }],
      commit: () => undefined,
    });
    await expect(readFile(fallback.targetPath, "utf8")).resolves.toBe("video");
    await expect(readFile(path.join(path.dirname(fallback.targetPath), "movie.nfo"), "utf8")).resolves.toBe("<movie/>");
    expect((await fs.readdir(path.dirname(fallback.targetPath))).sort()).toEqual(["movie.nfo", "target.mp4"]);
    expect(fallbackLogger.warn).toHaveBeenCalledOnce();
    publicationPolicy.reset();

    const failedCleanup = await fixture();
    const logger = { warn: vi.fn() };
    const failedRename = vi.fn(async (source: string, target: string) => {
      if (source === failedCleanup.sourcePath) throw Object.assign(new Error("cross device"), { code: "EXDEV" });
      await fs.rename(source, target);
    });
    const remove: typeof outputFileSystem.rm = async (target, options) => {
      if (target === failedCleanup.sourcePath) throw new Error("source is locked");
      await fs.rm(target, options);
    };
    await new MoveOutput({ ...outputFileSystem, rename: failedRename, rm: remove }, logger).install({
      moves: [failedCleanup.move],
      artifacts: [],
      commit: () => "committed",
    });
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("source is locked"));
    await expect(readFile(failedCleanup.sourcePath, "utf8")).resolves.toBe("video");
    await expect(readFile(failedCleanup.targetPath, "utf8")).resolves.toBe("video");

    const multipart = await fixture();
    const secondSource = path.join(multipart.directory, "second.mp4");
    const secondTarget = path.join(path.dirname(multipart.targetPath), "second.mp4");
    await writeFile(secondSource, "second");
    const secondFacts = await fs.stat(secondSource);
    const readdir = vi.fn(outputFileSystem.readdir);
    await new MoveOutput({
      ...outputFileSystem,
      readdir,
      rename: async (source, target) => {
        if (source === multipart.sourcePath || source === secondSource)
          throw Object.assign(new Error("cross device"), { code: "EXDEV" });
        await fs.rename(source, target);
      },
    }).install({
      moves: [
        multipart.move,
        {
          ...multipart.move,
          sourcePath: secondSource,
          targetPath: secondTarget,
          source: { rootId: "root", relativePath: "second.mp4" },
          target: { rootId: "root", relativePath: "library/second.mp4" },
          dev: secondFacts.dev,
          ino: secondFacts.ino,
          size: secondFacts.size,
          mtimeMs: secondFacts.mtimeMs,
        },
      ],
      artifacts: [],
      commit: () => undefined,
    });
    expect(readdir).toHaveBeenCalledOnce();
    await expect(readFile(secondTarget, "utf8")).resolves.toBe("second");

    // On a disk that ignores case, a name that differs only in case already answers to the file being renamed.
    const respelled = await fixture();
    const respelledTarget = path.join(respelled.directory, "SOURCE.mp4");
    const onDisk = async (target: string) => {
      const name = path.basename(target).toLowerCase();
      const entry = (await fs.readdir(path.dirname(target))).find((candidate) => candidate.toLowerCase() === name);
      return entry ? path.join(path.dirname(target), entry) : target;
    };
    await new MoveOutput({
      ...outputFileSystem,
      lstat: async (target) => await outputFileSystem.lstat(await onDisk(target)),
      stat: async (target) => await outputFileSystem.stat(await onDisk(target)),
    }).install({
      moves: [
        { ...respelled.move, targetPath: respelledTarget, target: { rootId: "root", relativePath: "SOURCE.mp4" } },
      ],
      artifacts: [],
      commit: () => undefined,
    });
    expect(await fs.readdir(respelled.directory)).toEqual(["SOURCE.mp4"]);

    // A scrape removes the download folders it emptied, but never the media root they sit in.
    const downloaded = await fixture();
    const downloadFolder = path.join(downloaded.directory, "a", "SNOS-301");
    await fs.mkdir(downloadFolder, { recursive: true });
    const downloadedVideo = path.join(downloadFolder, "SNOS-301.mp4");
    const subtitle = path.join(downloadFolder, "SNOS-301.srt");
    await fs.rename(downloaded.sourcePath, downloadedVideo);
    await writeFile(subtitle, "srt");
    await new MoveOutput().install({
      moves: [
        {
          ...downloaded.move,
          sourcePath: downloadedVideo,
          source: { rootId: "root", relativePath: "a/SNOS-301/SNOS-301.mp4" },
        },
      ],
      artifacts: [
        {
          targetPath: path.join(path.dirname(downloaded.targetPath), "SNOS-301.srt"),
          sourcePath: subtitle,
          size: 3,
          removeSourcesAfterCommit: [subtitle],
        },
      ],
      commit: () => undefined,
    });
    expect(existsSync(path.join(downloaded.directory, "a"))).toBe(false);
    expect(existsSync(downloaded.directory)).toBe(true);

    // Reorganizing renames the movie's own folder, carrying files the publication does not know about along and
    // removing the parent it emptied.
    const renamed = await fixture();
    const oldFolder = path.join(renamed.directory, "Actor", "ABC-123");
    const newFolder = path.join(renamed.directory, "Studio", "ABC-123-破解");
    await fs.mkdir(path.join(oldFolder, "extrafanart"), { recursive: true });
    const oldVideo = path.join(oldFolder, "ABC-123.mp4");
    const oldNfo = path.join(oldFolder, "ABC-123.nfo");
    const fanart = path.join(oldFolder, "extrafanart", "fanart1.jpg");
    await fs.rename(renamed.sourcePath, oldVideo);
    await writeFile(oldNfo, "old nfo");
    await writeFile(fanart, "fanart");
    await writeFile(path.join(oldFolder, "notes.txt"), "mine");
    const reorganize = (commit: () => void) =>
      new MoveOutput().install({
        reorganize: true,
        moves: [
          {
            ...renamed.move,
            source: { rootId: "root", relativePath: "Actor/ABC-123/ABC-123.mp4" },
            target: { rootId: "root", relativePath: "Studio/ABC-123-破解/ABC-123-破解.mp4" },
            sourcePath: oldVideo,
            targetPath: path.join(newFolder, "ABC-123-破解.mp4"),
          },
        ],
        artifacts: [
          { targetPath: path.join(newFolder, "ABC-123-破解.nfo"), data: "nfo", removeSourcesAfterCommit: [oldNfo] },
          {
            targetPath: path.join(newFolder, "extrafanart", "fanart1.jpg"),
            sourcePath: fanart,
            size: 6,
            removeSourcesAfterCommit: [fanart],
          },
        ],
        commit,
      });
    const oldTree = (await fs.readdir(renamed.directory, { recursive: true })).sort();
    await expect(
      reorganize(() => {
        throw new Error("commit failed");
      }),
    ).rejects.toThrow("commit failed");
    expect((await fs.readdir(renamed.directory, { recursive: true })).sort()).toEqual(oldTree);
    await reorganize(() => undefined);
    expect((await fs.readdir(renamed.directory, { recursive: true })).sort()).toEqual(
      [
        "Studio",
        "Studio/ABC-123-破解",
        "Studio/ABC-123-破解/ABC-123-破解.mp4",
        "Studio/ABC-123-破解/ABC-123-破解.nfo",
        "Studio/ABC-123-破解/extrafanart",
        "Studio/ABC-123-破解/extrafanart/fanart1.jpg",
        "Studio/ABC-123-破解/notes.txt",
      ].map((name) => name.replaceAll("/", path.sep)),
    );
  });

  it("rejects occupied destinations and changes after initial observation before mutation", async () => {
    // "copy" is a cross-device move; "duplicate" and "hardlink" are library placements that keep the source.
    for (const transfer of ["rename", "copy", "rewrite", "duplicate", "hardlink"] as const) {
      const local = await fixture();
      const targetPath = path.join(local.directory, "source.mkv");
      const conflictPath = path.join(local.directory, "source.avi");
      const move = {
        ...local.move,
        target: { rootId: "root", relativePath: "source.mkv" },
        targetPath,
        transfer: transfer === "hardlink" ? "hardlink" : transfer === "duplicate" ? "copy" : "move",
        rewrittenContent: transfer === "rewrite" ? "rewritten" : undefined,
      } as const;
      const flush = vi.fn(async (path: string) => await outputFileSystem.flush?.(path));
      const output = new MoveOutput({
        ...outputFileSystem,
        flush,
        rename: async (source, target) => {
          if (transfer === "copy" && source === local.sourcePath)
            throw Object.assign(new Error("cross device"), { code: "EXDEV" });
          await fs.rename(source, target);
        },
      });
      const commit = vi.fn(() => "committed");
      for (const occupied of [targetPath, conflictPath]) {
        await writeFile(occupied, "existing");
        await expect(output.install({ moves: [move], artifacts: [], reorganize: true, commit })).rejects.toThrow(
          "already exists",
        );
        expect(commit).not.toHaveBeenCalled();
        await expect(readFile(local.sourcePath, "utf8")).resolves.toBe("video");
        await expect(readFile(occupied, "utf8")).resolves.toBe("existing");
        await rm(occupied);
      }
      await expect(output.install({ moves: [move], artifacts: [], reorganize: true, commit })).resolves.toBe(
        "committed",
      );
      expect(commit).toHaveBeenCalledOnce();
      expect(flush).toHaveBeenCalledTimes(transfer === "copy" || transfer === "duplicate" ? 1 : 0);
      await expect(readFile(targetPath, "utf8")).resolves.toBe(transfer === "rewrite" ? "rewritten" : "video");
      if (transfer === "duplicate" || transfer === "hardlink") {
        await expect(readFile(local.sourcePath, "utf8")).resolves.toBe("video");
        expect((await fs.stat(targetPath)).ino === (await fs.stat(local.sourcePath)).ino).toBe(transfer === "hardlink");
        if (transfer === "hardlink") {
          // Publishing the same physical file again only refreshes the entry.
          await expect(output.install({ moves: [move], artifacts: [], reorganize: true, commit })).resolves.toBe(
            "committed",
          );
          await expect(readFile(targetPath, "utf8")).resolves.toBe("video");
        }
      } else {
        await expect(readFile(local.sourcePath)).rejects.toMatchObject({ code: "ENOENT" });
      }
    }
    const crossVolume = await fixture();
    await expect(
      new MoveOutput({
        ...outputFileSystem,
        link: async () => {
          throw Object.assign(new Error("cross device"), { code: "EXDEV" });
        },
      }).install({ moves: [{ ...crossVolume.move, transfer: "hardlink" }], artifacts: [], commit: () => undefined }),
    ).rejects.toThrow("same volume");
    await expect(readFile(crossVolume.sourcePath, "utf8")).resolves.toBe("video");
    await expect(readFile(crossVolume.targetPath)).rejects.toMatchObject({ code: "ENOENT" });
    const test = await fixture();
    await fs.mkdir(path.dirname(test.targetPath), { recursive: true });
    await writeFile(test.targetPath, "existing");
    await expect(
      new MoveOutput().install({
        moves: [test.move],
        artifacts: [],
        commit: () => undefined,
      }),
    ).rejects.toThrow("already exists");
    await expect(readFile(test.sourcePath, "utf8")).resolves.toBe("video");
    await expect(readFile(test.targetPath, "utf8")).resolves.toBe("existing");
    const overlapping = await fixture();
    await expect(
      new MoveOutput().install({
        moves: [overlapping.move],
        artifacts: [{ targetPath: overlapping.targetPath, data: "metadata" }],
        commit: () => undefined,
      }),
    ).rejects.toThrow("cannot overwrite a source media file");
    await expect(readFile(overlapping.sourcePath, "utf8")).resolves.toBe("video");
    await expect(readFile(overlapping.targetPath)).rejects.toMatchObject({ code: "ENOENT" });
    const linked = await fixture();
    const linkedStats = await fs.lstat(linked.sourcePath);
    vi.spyOn(linkedStats, "isSymbolicLink").mockReturnValue(true);
    vi.mocked(fs.readlink).mockResolvedValueOnce("raw.mp4");
    const rename = vi.fn(outputFileSystem.rename);
    const copyFile = vi.fn(outputFileSystem.copyFile);
    const commit = vi.fn();
    await expect(
      new MoveOutput({
        ...outputFileSystem,
        lstat: async (source) => (source === linked.sourcePath ? linkedStats : await outputFileSystem.lstat(source)),
        rename,
        copyFile,
      }).install({
        moves: [linked.move],
        artifacts: [],
        commit,
      }),
    ).rejects.toThrow("Cannot move a relative file symlink to another directory");
    expect(fs.readlink).toHaveBeenCalledExactlyOnceWith(linked.sourcePath);
    expect(rename).not.toHaveBeenCalled();
    expect(copyFile).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
    await expect(readFile(linked.sourcePath, "utf8")).resolves.toBe("video");
    await expect(readFile(linked.targetPath)).rejects.toMatchObject({ code: "ENOENT" });
    for (const changed of ["source", "target"] as const) {
      const pending = await fixture();
      const commit = vi.fn();
      await expect(
        new MoveOutput().install({
          moves: [pending.move],
          artifacts: [{ targetPath: path.join(path.dirname(pending.targetPath), "movie.nfo"), data: "nfo" }],
          validate: async () => {
            await fs.mkdir(path.dirname(pending.targetPath), { recursive: true });
            await writeFile(
              changed === "source" ? pending.sourcePath : pending.targetPath,
              "changed after observation",
            );
          },
          commit,
        }),
      ).rejects.toThrow(changed === "source" ? "source changed before mutation" : "already exists");
      expect(commit).not.toHaveBeenCalled();
      await expect(readFile(pending.sourcePath, "utf8")).resolves.toBe(
        changed === "source" ? "changed after observation" : "video",
      );
      await expect(readFile(path.join(path.dirname(pending.targetPath), "movie.nfo"))).rejects.toMatchObject({
        code: "ENOENT",
      });
    }
  });
});
