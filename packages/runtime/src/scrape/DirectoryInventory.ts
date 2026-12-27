import type { Dirent, Stats } from "node:fs";
import fs from "node:fs/promises";
import { basename, dirname, join, parse } from "node:path";
import { canonicalPath, filesystemPathKey, type MediaRoot, resolveRootRelativePath } from "@mdcz/media-store";
import type { RootFileRef } from "@mdcz/shared/mediaRef";
import type { FileInfo } from "@mdcz/shared/types";
import { type ParsedNfoSnapshot, parseNfoSnapshot } from "../maintenance/nfoSnapshot";
import { isPrimaryVideoFile } from "./media/generatedSidecarVideos";
import { type FilenameRules, parseFileInfo, withPartFromRun } from "./utils/number";
import { inspectStrmTarget } from "./utils/strm";

/** Equal numbers are one movie; a video whose name yields no number is a movie of its own. */
const movieIdentity = (fileInfo: Pick<FileInfo, "number" | "filePath">): string => {
  const number = fileInfo.number.trim().toUpperCase();
  return number ? `number:${number}` : `path:${filesystemPathKey(fileInfo.filePath)}`;
};

type MoviesByDirectory = Map<string, Promise<ReadonlyMap<string, readonly FileInfo[]>>>;

export class DirectoryInventory {
  readonly registeredNfos = new Map<string, readonly string[]>();
  private readonly directoryPaths = new Map<string, Promise<string>>();
  private readonly directories = new Map<string, Promise<readonly Dirent[]>>();
  private readonly fileObservations = new Map<string, Promise<{ entryPath: string; stats: Stats }>>();
  private readonly nfos = new Map<string, Promise<ParsedNfoSnapshot | undefined>>();
  private readonly nfoContents = new Map<string, Promise<string | undefined>>();
  private readonly videos = new Map<string, Promise<readonly Dirent[]>>();
  private readonly moviesByRules = new WeakMap<FilenameRules, MoviesByDirectory>();

  observeDirectory(path: string, canonicalPath: string, entries: readonly Dirent[]): void {
    this.directoryPaths.set(filesystemPathKey(path), Promise.resolve(canonicalPath));
    const key = filesystemPathKey(canonicalPath);
    this.directoryPaths.set(key, Promise.resolve(canonicalPath));
    if (!this.directories.has(key)) this.directories.set(key, Promise.resolve(entries));
  }

  listedEntries(path: string): Promise<readonly Dirent[]> | undefined {
    return this.directories.get(filesystemPathKey(path));
  }

  canonicalDirectory(path: string): Promise<string> {
    const key = filesystemPathKey(path);
    let pending = this.directoryPaths.get(key);
    if (!pending) {
      pending = canonicalPath(path)
        .then((canonical) => {
          this.directoryPaths.set(filesystemPathKey(canonical), Promise.resolve(canonical));
          return canonical;
        })
        .catch(async (error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT" || dirname(path) === path) throw error;
          return join(await this.canonicalDirectory(dirname(path)), basename(path));
        });
      this.directoryPaths.set(key, pending);
    }
    return pending;
  }

  async entries(path: string): Promise<readonly Dirent[]> {
    try {
      const canonical = await this.canonicalDirectory(path);
      const key = filesystemPathKey(canonical);
      let pending = this.directories.get(key);
      if (!pending) {
        pending = fs.readdir(canonical, { withFileTypes: true });
        this.directories.set(key, pending);
      }
      return await pending;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }

  observeFile(path: string, facts: Stats, canonicalEntryPath: string): void {
    const observation = Promise.resolve({ entryPath: canonicalEntryPath, stats: facts });
    for (const key of new Set([filesystemPathKey(path), filesystemPathKey(canonicalEntryPath)])) {
      if (!this.fileObservations.has(key)) this.fileObservations.set(key, observation);
    }
  }

  observeFileError(path: string, error: unknown): void {
    const observation = Promise.reject<{ entryPath: string; stats: Stats }>(error);
    void observation.catch(() => undefined);
    this.fileObservations.set(filesystemPathKey(path), observation);
  }

  private observeFileEntry(path: string): Promise<{ entryPath: string; stats: Stats }> {
    const requested = filesystemPathKey(path);
    const existing = this.fileObservations.get(requested);
    if (existing) return existing;
    let pending!: Promise<{ entryPath: string; stats: Stats }>;
    pending = (async () => {
      const entryPath = await this.entryPath(path);
      const identity = filesystemPathKey(entryPath);
      if (identity !== requested) {
        const cached = this.fileObservations.get(identity);
        if (cached && cached !== pending) return await cached;
        this.fileObservations.set(identity, pending);
      }
      return { entryPath, stats: await fs.stat(entryPath) };
    })();
    this.fileObservations.set(requested, pending);
    return pending;
  }

  async stats(path: string): Promise<Stats> {
    return (await this.observeFileEntry(path)).stats;
  }

  /** False for a missing file and for anything that isn't a file. */
  async isFile(path: string): Promise<boolean> {
    try {
      return (await this.stats(path)).isFile();
    } catch (error) {
      if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return false;
      throw error;
    }
  }

  async entryPath(path: string): Promise<string> {
    return join(await this.canonicalDirectory(dirname(path)), basename(path));
  }

  /** The identity of the video a placed link plays; a missing link or a .strm naming a URL plays none. */
  async linkedIdentity(kind: "symlink" | "strm", path: string): Promise<string | undefined> {
    try {
      const target = kind === "symlink" ? await fs.realpath(path) : (await inspectStrmTarget(path))?.resolvedPath;
      return target === undefined ? undefined : filesystemPathKey(await this.entryPath(target));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  async assertUnchanged(paths: readonly string[]): Promise<void> {
    for (const path of new Set(paths)) {
      const observed = await this.stats(path);
      const current = await fs.stat(path);
      if (
        observed.dev !== current.dev ||
        observed.ino !== current.ino ||
        observed.size !== current.size ||
        observed.mtimeMs !== current.mtimeMs
      ) {
        throw new Error(`Local metadata changed; preview again: ${path}`);
      }
    }
  }

  async loadNfo(path: string): Promise<ParsedNfoSnapshot | undefined> {
    const entryPath = await this.entryPath(path);
    const key = filesystemPathKey(entryPath);
    let pending = this.nfos.get(key);
    if (!pending) {
      pending = this.readNfo(entryPath).then((content) =>
        content === undefined ? undefined : parseNfoSnapshot(content),
      );
      this.nfos.set(key, pending);
    }
    return await pending;
  }

  async readNfo(path: string): Promise<string | undefined> {
    const entryPath = await this.entryPath(path);
    const key = filesystemPathKey(entryPath);
    let pending = this.nfoContents.get(key);
    if (!pending) {
      pending = fs.readFile(entryPath, "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      this.nfoContents.set(key, pending);
    }
    return await pending;
  }

  async admitRefs(
    refs: readonly RootFileRef[],
    resolveRoot: (id: string) => Promise<Pick<MediaRoot, "id" | "hostPath">>,
  ): Promise<RootFileRef[]> {
    const admitted = new Map<string, RootFileRef>();
    for (const ref of refs) {
      const filePath = resolveRootRelativePath(await resolveRoot(ref.rootId), ref.relativePath);
      let identity: string;
      try {
        const observed = await this.observeFileEntry(filePath);
        if (!observed.stats.isFile()) throw new Error(`Media entry is not a file: ${filePath}`);
        identity = filesystemPathKey(observed.entryPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        identity = filesystemPathKey(await this.entryPath(filePath));
      }
      if (!admitted.has(identity)) admitted.set(identity, ref);
    }
    return [...admitted.values()];
  }

  /**
   * Regular files and symlinks to files whose names pass `include`; dangling links are as invisible as missing
   * files. Names are filtered before any stat because each stat is a round trip on network mounts.
   */
  async files(directory: string, include: (name: string) => boolean = () => true): Promise<readonly Dirent[]> {
    const entries = await Promise.all(
      (await this.entries(directory)).map(async (entry) => {
        if (!include(entry.name)) return undefined;
        if (entry.isFile()) return entry;
        if (!entry.isSymbolicLink()) return undefined;
        try {
          return (await this.stats(join(directory, entry.name))).isFile() ? entry : undefined;
        } catch (error) {
          if (["ENOENT", "ENOTDIR", "ELOOP"].includes((error as NodeJS.ErrnoException).code ?? "")) return undefined;
          throw error;
        }
      }),
    );
    return entries.filter((entry) => entry !== undefined);
  }

  // A batch may scan with default rules and name new assets with the configured rules.
  private movies(directory: string, rules: FilenameRules): Promise<ReadonlyMap<string, readonly FileInfo[]>> {
    const key = filesystemPathKey(directory);
    let directories = this.moviesByRules.get(rules);
    if (!directories) {
      directories = new Map();
      this.moviesByRules.set(rules, directories);
    }
    let pending = directories.get(key);
    if (!pending) {
      pending = this.mediaEntries(directory).then((entries) => {
        const movies = new Map<string, FileInfo[]>();
        for (const entry of entries) {
          const fileInfo = parseFileInfo(join(directory, entry.name), rules);
          const identity = movieIdentity(fileInfo);
          movies.set(identity, [...(movies.get(identity) ?? []), fileInfo]);
        }
        return movies;
      });
      directories.set(key, pending);
    }
    return pending;
  }

  /** Whether `directory` holds a movie other than the one `videoPath` belongs to; the video need not be in it. */
  async holdsOtherMovies(directory: string, videoPath: string, rules: FilenameRules): Promise<boolean> {
    const movies = await this.movies(directory, rules);
    return movies.size > (movies.has(movieIdentity(parseFileInfo(videoPath, rules))) ? 1 : 0);
  }

  /** What the video's name says, read next to the other names in its folder. */
  async fileInfo(videoPath: string, rules: FilenameRules): Promise<FileInfo> {
    const fileInfo = parseFileInfo(videoPath, rules);
    const videos = await this.videosOfMovie(videoPath, fileInfo.number, rules);
    return withPartFromRun(
      fileInfo,
      videos.map((video) => video.fileName),
      rules,
    );
  }

  /** The videos next to `videoPath` whose names carry `number`. */
  async videosOfMovie(videoPath: string, number: string, rules: FilenameRules): Promise<readonly FileInfo[]> {
    const movies = await this.movies(dirname(videoPath), rules);
    return movies.get(movieIdentity({ number, filePath: videoPath })) ?? [];
  }

  mediaEntries(directory: string): Promise<readonly Dirent[]> {
    const key = filesystemPathKey(directory);
    let pending = this.videos.get(key);
    if (!pending) {
      pending = this.files(directory, isPrimaryVideoFile).then((videos) => {
        const baseKey = (entry: Dirent) => filesystemPathKey(join(directory, parse(entry.name).name));
        const isStrm = (entry: Dirent) => parse(entry.name).ext.toLowerCase() === ".strm";
        const localVideos = new Set(videos.filter((entry) => !isStrm(entry)).map(baseKey));
        return videos.filter((entry) => !isStrm(entry) || !localVideos.has(baseKey(entry)));
      });
      this.videos.set(key, pending);
    }
    return pending;
  }
}
