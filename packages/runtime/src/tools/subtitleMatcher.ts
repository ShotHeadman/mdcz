import { constants } from "node:fs";
import { copyFile, lstat, readdir, stat } from "node:fs/promises";
import { dirname, extname, join, parse } from "node:path";
import { filesystemPathKey, type MediaRoot, resolveRootRelativePath } from "@mdcz/media-store";
import type { LibraryRepository } from "@mdcz/persistence";
import type { SubtitleMatchResult } from "@mdcz/shared/toolTypes";
import { extractNumber, type FilenameRules, parseFileInfo, withPartFromRun } from "../scrape/utils/number";
import { SUBTITLE_EXTENSIONS } from "../scrape/utils/subtitles";
import { runtimeLoggerService, toErrorMessage } from "../shared";

const LANGUAGE_SUFFIX = /\.(?:zh|zho|chi|chs|cht|cn|sc|tc|ja|jp|jpn|en|eng|ko|kor)(?:[-_][a-z]+)?$/iu;

const exists = async (path: string): Promise<boolean> => {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
};

/** Copies each subtitle under `directory` next to the library videos of its number and part, named after them. */
export const matchSubtitles = async (
  input: { directory: string; dryRun: boolean },
  library: {
    videos: ReturnType<LibraryRepository["listPlayedFiles"]>;
    roots: readonly Pick<MediaRoot, "id" | "hostPath">[];
    filenameRules?: FilenameRules;
  },
): Promise<SubtitleMatchResult> => {
  const directory = await stat(input.directory).catch(() => null);
  if (!directory?.isDirectory())
    throw new Error(`Subtitle folder does not exist or cannot be opened: ${input.directory}`);

  const roots = new Map(library.roots.map((root) => [root.id, root]));
  // A number imported from another scraper's NFO may be spelled its own way, such as `FC2-PPV-1234567`.
  const videosByNumber = new Map<string, typeof library.videos>();
  for (const video of library.videos)
    for (const number of new Set([video.number.trim().toUpperCase(), extractNumber(video.number)]))
      videosByNumber.set(number, [...(videosByNumber.get(number) ?? []), video]);

  const subtitles = (await readdir(input.directory, { recursive: true, withFileTypes: true }))
    .filter(
      (entry) =>
        !entry.isDirectory() &&
        !entry.name.startsWith(".") &&
        SUBTITLE_EXTENSIONS.has(extname(entry.name).toLowerCase()),
    )
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();

  // A bare `-2` or `-B` is a part only beside the rest of its run, read the way video names are read in a folder.
  const parsed = subtitles.map((subtitle) => {
    const fileInfo = parseFileInfo(subtitle, library.filenameRules);
    const namedLanguage = LANGUAGE_SUFFIX.exec(parse(subtitle).name)?.[0] ?? "";
    const run = JSON.stringify([dirname(subtitle), fileInfo.number.toUpperCase(), namedLanguage.toLowerCase()]);
    return { subtitle, fileInfo, namedLanguage, run };
  });
  const runNames = new Map<string, Set<string>>();
  for (const { fileInfo, run } of parsed) runNames.set(run, (runNames.get(run) ?? new Set()).add(fileInfo.fileName));

  const result: SubtitleMatchResult = { copied: 0, movies: 0, existing: 0, unmatched: 0, failed: 0 };
  const movieIds = new Set<string>();
  const claimedTargets = new Set<string>();
  for (const { subtitle, fileInfo, namedLanguage, run } of parsed) {
    const { number, part, subtitleTag } = withPartFromRun(
      fileInfo,
      [...(runNames.get(run) ?? [])],
      library.filenameRules,
    );
    const language = namedLanguage || (subtitleTag === "中文字幕" ? ".zh" : "");
    const matches: { movieId: string; target: string }[] = [];
    for (const video of (number && videosByNumber.get(number)) || []) {
      if (video.partNumber !== (part?.number ?? null)) continue;
      const root = roots.get(video.rootId);
      if (!root) throw new Error(`Media root not found: ${video.rootId}`);
      const videoPath = resolveRootRelativePath(root, video.relativePath);
      if (!(await exists(videoPath))) continue;
      matches.push({
        movieId: video.movieId,
        target: join(dirname(videoPath), `${parse(videoPath).name}${language}${extname(subtitle)}`),
      });
    }
    if (!matches.length) {
      result.unmatched += 1;
      continue;
    }

    const missing: typeof matches = [];
    for (const match of matches) {
      const key = filesystemPathKey(match.target);
      if (claimedTargets.has(key) || (await exists(match.target))) continue;
      claimedTargets.add(key);
      missing.push(match);
    }
    if (!missing.length) {
      result.existing += 1;
      continue;
    }

    try {
      if (!input.dryRun) for (const { target } of missing) await copyFile(subtitle, target, constants.COPYFILE_EXCL);
      for (const { movieId } of missing) movieIds.add(movieId);
      result.copied += 1;
    } catch (error) {
      result.failed += 1;
      runtimeLoggerService
        .getLogger("SubtitleMatcher")
        .warn(`Failed to copy subtitle ${subtitle}: ${toErrorMessage(error)}`);
    }
  }
  return { ...result, movies: movieIds.size };
};
