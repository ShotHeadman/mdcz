import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { LibraryRepository, MediaRootRepository } from "@mdcz/persistence";
import { createTestPersistenceDatabase } from "@mdcz/persistence/test";
import { expect, it } from "vitest";
import { createTempDirectory } from "../../../../tests/harness/tempDirectory";
import { matchSubtitles } from "./subtitleMatcher";

it("copies each subtitle beside the library videos of its number and part, and never over an existing file", async () => {
  const directory = await createTempDirectory("subtitle-matcher");
  const database = createTestPersistenceDatabase();
  const write = async (relativePath: string, content = relativePath) => {
    const target = path.join(directory.path, relativePath);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  };
  const libraryFiles = async () =>
    (await readdir(path.join(directory.path, "library"), { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile() && /\.(?:srt|ass)$/u.test(entry.name))
      .map((entry) => entry.name)
      .sort();
  try {
    const root = await new MediaRootRepository(database).ensurePath(directory.path);
    const library = new LibraryRepository(database);
    const addMovie = async (
      number: string,
      videos: { path: string; partNumber?: number; link?: string; missing?: boolean }[],
    ) => {
      for (const video of videos) if (!video.missing) await write(video.link ?? video.path);
      library.writeEntry(
        { id: number, number },
        videos.map((video) => ({
          fileId: video.path,
          rootId: root.id,
          rootRelativePath: video.path,
          size: 1,
          partNumber: video.partNumber,
          assets: video.link
            ? [{ kind: "link", uri: video.link, rootId: root.id, relativePath: video.link, published: true }]
            : [],
        })),
      );
    };
    await addMovie("SSIS-001", [{ path: "library/SSIS-001/SSIS-001 Title.mp4" }]);
    await addMovie("SSIS-004", [{ path: "library/SSIS-004/SSIS-004.mp4" }]);
    await addMovie("ABP-010", [
      { path: "library/ABP-010/ABP-010-CD1.mp4", partNumber: 1 },
      { path: "library/ABP-010/ABP-010-CD2.mp4", partNumber: 2 },
    ]);
    await addMovie("IPZZ-100", [
      { path: "library/IPZZ-100/IPZZ-100 - 1080p.mp4" },
      { path: "library/IPZZ-100/IPZZ-100 - 2160p.mp4" },
    ]);
    await addMovie("FC2-PPV-1234567", [{ path: "library/FC2/FC2-1234567.mp4" }]);
    await addMovie("T28-567", [{ path: "cloud/T28-567.mp4", link: "library/T28-567/T28-567.strm" }]);
    await addMovie("MIDV-002", [{ path: "library/MIDV-002/MIDV-002.mp4", missing: true }]);
    await addMovie("MNGS-087", [
      { path: "library/MNGS-087/MNGS-087-1.mp4", partNumber: 1 },
      { path: "library/MNGS-087/MNGS-087-2.mp4", partNumber: 2 },
    ]);
    await write("library/SSIS-004/SSIS-004.srt", "already here");

    const matched = [
      "ssis001.srt",
      "pack/deep/SSIS-001-C.ass",
      "SSIS-001.cht.srt",
      "ABP-010-CD1.srt",
      "pack/ABP-010-cd2.srt",
      "[字幕组]IPZZ-100.srt",
      "fc2ppv_1234567.srt",
      "hhd800.com@T28-567.srt",
      "MNGS-087-1.srt",
      "MNGS-087-2.srt",
    ];
    const existing = ["SSIS-004.srt", "zz/SSIS-001.srt"];
    // A lone bare `-2` names no part, so it waits for the whole movie that MNGS-087 does not have.
    const unmatched = ["ABP-010.srt", "MIDV-002.srt", "XYZ-999.srt", "chs.srt", "lone/MNGS-087-2.srt"];
    for (const name of [...matched, ...existing, ...unmatched, "._SSIS-001.srt", "SSIS-001.txt"])
      await write(`subtitles/${name}`);

    const match = async (dryRun: boolean) =>
      await matchSubtitles(
        { directory: path.join(directory.path, "subtitles"), dryRun },
        { videos: library.listPlayedFiles(), roots: [root] },
      );
    const expected = { copied: 10, movies: 6, existing: 2, unmatched: 5, failed: 0 };

    await expect(match(true)).resolves.toEqual(expected);
    await expect(libraryFiles()).resolves.toEqual(["SSIS-004.srt"]);

    await expect(match(false)).resolves.toEqual(expected);
    await expect(libraryFiles()).resolves.toEqual([
      "ABP-010-CD1.srt",
      "ABP-010-CD2.srt",
      "FC2-1234567.srt",
      "IPZZ-100 - 1080p.srt",
      "IPZZ-100 - 2160p.srt",
      "MNGS-087-1.srt",
      "MNGS-087-2.srt",
      "SSIS-001 Title.cht.srt",
      "SSIS-001 Title.srt",
      "SSIS-001 Title.zh.ass",
      "SSIS-004.srt",
      "T28-567.srt",
    ]);
    const read = async (file: string) => await readFile(path.join(directory.path, "library", file), "utf8");
    await expect(read("ABP-010/ABP-010-CD2.srt")).resolves.toBe("subtitles/pack/ABP-010-cd2.srt");
    await expect(read("SSIS-004/SSIS-004.srt")).resolves.toBe("already here");

    await expect(match(false)).resolves.toEqual({ ...expected, copied: 0, movies: 0, existing: 12 });
  } finally {
    database.close();
    await directory.cleanup();
  }
});
