import { basename, dirname, extname, join, parse, resolve } from "node:path";
import { deterministicMediaRootId, type MediaRoot, toRootRelativePath } from "@mdcz/media-store";
import { buildMovieAssetFileNames, isMovieNfoBaseName } from "@mdcz/shared/assetNaming";
import { toErrorMessage } from "@mdcz/shared/error";
import { buildFileId } from "@mdcz/shared/mediaIdentity";
import type { CrawlerData, DiscoveredAssets, LocalScanEntry } from "@mdcz/shared/types";
import type { RegisteredMediaLocation } from "../library/registeredMedia";
import { excludeGeneratedStrmPaths, isGeneratedSidecarVideo, resolveFileInfoWithSubtitles } from "../scrape";
import { DirectoryInventory } from "../scrape/DirectoryInventory";
import { newestNfosFirst, preferredLocalNfoBaseNames, selectLocalNfoNames } from "../scrape/selectLocalNfo";
import { throwIfAborted } from "../scrape/utils/abort";
import { DEFAULT_VIDEO_EXTENSIONS, listVideoFiles } from "../scrape/utils/filesystem";
import type { FilenameRules } from "../scrape/utils/number";
import { runtimeLoggerService } from "../shared";
import { resolveLocalAssetReference, uniqueDefinedPaths } from "./localAssetReferences";

const DEFAULT_FILENAME_RULES: FilenameRules = {};
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
type MetadataLocation = {
  registeredOutputs?: Map<string, { nfoPaths: string[]; assets?: DiscoveredAssets }>;
  inventory?: DirectoryInventory;
  /** The scrape settings that read numbers and markers out of file names; without them a name parses differently than it was scraped. */
  filenameRules?: FilenameRules;
};

const fileExists = async (path: string, inventory: DirectoryInventory): Promise<boolean> => {
  try {
    const s = await inventory.stats(path);
    return s.isFile();
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return false;
    throw error;
  }
};

const buildMovieBaseNameCandidates = (input: {
  fileName: string;
  part?: { suffix: string };
  nfoPath?: string;
}): string[] => {
  const outputs: string[] = [];
  const seen = new Set<string>();
  const push = (value: string | undefined) => {
    const trimmed = value?.trim();
    if (!trimmed || seen.has(trimmed)) {
      return;
    }

    seen.add(trimmed);
    outputs.push(trimmed);
  };

  const nfoBaseName = input.nfoPath ? parse(input.nfoPath).name : undefined;
  if (nfoBaseName && !isMovieNfoBaseName(nfoBaseName)) {
    push(nfoBaseName);
  }

  if (input.part?.suffix && input.fileName.endsWith(input.part.suffix)) {
    push(input.fileName.slice(0, -input.part.suffix.length));
  }

  push(input.fileName);
  return outputs;
};

const buildFollowVideoAssetCandidates = (
  dir: string,
  movieBaseNames: string[],
): Record<"thumb" | "poster" | "fanart" | "trailer", string[]> => {
  const outputs = {
    thumb: [] as string[],
    poster: [] as string[],
    fanart: [] as string[],
    trailer: [] as string[],
  };

  for (const movieBaseName of movieBaseNames) {
    const fileNames = buildMovieAssetFileNames(movieBaseName, "followVideo");
    outputs.thumb.push(join(dir, fileNames.thumb));
    outputs.poster.push(join(dir, fileNames.poster));
    outputs.fanart.push(join(dir, fileNames.fanart));
    outputs.trailer.push(join(dir, fileNames.trailer));
  }

  return outputs;
};

const findFirstExistingPath = async (paths: string[], inventory: DirectoryInventory): Promise<string | undefined> => {
  for (const path of paths) {
    if (await fileExists(path, inventory)) {
      return path;
    }
  }

  return undefined;
};

const listExistingPaths = async (paths: string[], inventory: DirectoryInventory): Promise<string[]> => {
  const outputs: string[] = [];
  for (const path of paths) {
    if (await fileExists(path, inventory)) {
      outputs.push(path);
    }
  }

  return outputs;
};

/** List files in a subdirectory matching the given extensions. */
const listSubdirFiles = async (
  parentDir: string,
  subDirName: string,
  extensions: Set<string>,
  inventory: DirectoryInventory,
): Promise<string[]> => {
  const subDir = join(parentDir, subDirName);
  return (await inventory.files(subDir, (name) => extensions.has(extname(name).toLowerCase()))).map((entry) =>
    join(subDir, entry.name),
  );
};

export class LocalScanService {
  constructor(
    private readonly registeredOutputs?: (paths: readonly string[]) => Promise<Map<string, RegisteredMediaLocation>>,
  ) {}

  private readonly logger = runtimeLoggerService.getLogger("LocalScanService");

  /**
   * Scan a directory for video files and discover their local NFO and assets.
   * This is a pure read-only operation — no files are modified.
   */
  async scan(
    root: MediaRoot,
    sceneImagesFolder: string,
    signal?: AbortSignal,
    metadata?: MetadataLocation,
  ): Promise<LocalScanEntry[]>;
  async scan(dirPath: string, sceneImagesFolder: string, signal?: AbortSignal): Promise<LocalScanEntry[]>;
  async scan(
    rootOrPath: MediaRoot | string,
    sceneImagesFolder: string,
    signal?: AbortSignal,
    metadata?: MetadataLocation,
  ): Promise<LocalScanEntry[]> {
    const root: MediaRoot =
      typeof rootOrPath === "string"
        ? {
            id: deterministicMediaRootId(rootOrPath),
            displayName: rootOrPath,
            hostPath: rootOrPath,
            realPath: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          }
        : rootOrPath;
    const dirPath = root.hostPath;
    throwIfAborted(signal);
    this.logger.info(`Scanning directory: ${dirPath}`);

    const candidates = await listVideoFiles(dirPath, true, undefined, signal);
    metadata ??= this.registeredOutputs ? { registeredOutputs: await this.registeredOutputs(candidates) } : undefined;
    const videoFiles = excludeGeneratedStrmPaths(
      candidates.filter((videoPath) => !isGeneratedSidecarVideo(videoPath)),
      (videoPath) => videoPath,
    );
    this.logger.info(`Found ${videoFiles.length} video file(s)`);

    const entries: LocalScanEntry[] = [];
    const inventory = metadata?.inventory ?? new DirectoryInventory();

    for (const videoPath of videoFiles) {
      throwIfAborted(signal);
      try {
        const entry = await this.scanVideo(root, videoPath, sceneImagesFolder, inventory, signal, metadata);
        entries.push(entry);
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          throw error;
        }
        const message = toErrorMessage(error);
        this.logger.warn(`Failed to scan ${videoPath}: ${message}`);
      }
    }

    this.logger.info(`Scan complete: ${entries.length} entries`);
    return entries;
  }

  async scanFiles(
    root: MediaRoot,
    filePaths: string[],
    sceneImagesFolder: string,
    signal?: AbortSignal,
    metadata?: MetadataLocation,
  ): Promise<LocalScanEntry[]>;
  async scanFiles(filePaths: string[], sceneImagesFolder: string, signal?: AbortSignal): Promise<LocalScanEntry[]>;
  async scanFiles(
    rootOrPaths: MediaRoot | string[],
    pathsOrSceneImagesFolder: string[] | string,
    sceneImagesFolderOrSignal?: string | AbortSignal,
    maybeSignal?: AbortSignal,
    metadata?: MetadataLocation,
  ): Promise<LocalScanEntry[]> {
    const filePaths = Array.isArray(rootOrPaths) ? rootOrPaths : (pathsOrSceneImagesFolder as string[]);
    const sceneImagesFolder = Array.isArray(rootOrPaths)
      ? (pathsOrSceneImagesFolder as string)
      : (sceneImagesFolderOrSignal as string);
    const signal = Array.isArray(rootOrPaths) ? (sceneImagesFolderOrSignal as AbortSignal | undefined) : maybeSignal;
    const root: MediaRoot = Array.isArray(rootOrPaths)
      ? {
          id: deterministicMediaRootId(filePaths[0] ? dirname(filePaths[0]) : "."),
          displayName: "Scanned files",
          hostPath: dirname(filePaths[0] ?? "."),
          realPath: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }
      : rootOrPaths;
    throwIfAborted(signal);
    const uniqueFilePaths = [...new Set(filePaths.map((filePath) => filePath.trim()).filter(Boolean))];
    metadata ??= this.registeredOutputs
      ? { registeredOutputs: await this.registeredOutputs(uniqueFilePaths) }
      : undefined;
    const entries: LocalScanEntry[] = [];
    const inventory = metadata?.inventory ?? new DirectoryInventory();

    for (const videoPath of uniqueFilePaths) {
      throwIfAborted(signal);
      if (!DEFAULT_VIDEO_EXTENSIONS.has(extname(videoPath).toLowerCase())) {
        throw new Error(`Unsupported maintenance video file: ${videoPath}`);
      }

      if (
        isGeneratedSidecarVideo(videoPath) ||
        (extname(videoPath).toLowerCase() === ".strm" &&
          !(await inventory.mediaEntries(dirname(videoPath))).some((entry) => entry.name === basename(videoPath)))
      ) {
        throw new Error(`Cannot maintain generated sidecar video file alone: ${videoPath}`);
      }

      try {
        const fileStats = await inventory.stats(videoPath);
        if (!fileStats.isFile()) {
          throw new Error("Path is not a file");
        }

        const entry = await this.scanVideo(root, videoPath, sceneImagesFolder, inventory, signal, metadata);
        entries.push(entry);
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          throw error;
        }
        const message = toErrorMessage(error);
        throw new Error(`Maintenance scan failed: ${videoPath}: ${message}`, { cause: error });
      }
    }

    this.logger.info(`Selected-file scan complete: ${entries.length} entries`);
    return entries;
  }

  async scanVideo(
    root: MediaRoot,
    videoPath: string,
    sceneImagesFolder: string,
    inventory = new DirectoryInventory(),
    signal?: AbortSignal,
    metadata?: MetadataLocation,
  ): Promise<LocalScanEntry> {
    metadata ??= this.registeredOutputs ? { registeredOutputs: await this.registeredOutputs([videoPath]) } : undefined;
    throwIfAborted(signal);
    const rules = metadata?.filenameRules ?? DEFAULT_FILENAME_RULES;
    const { fileInfo } = await resolveFileInfoWithSubtitles(await inventory.fileInfo(videoPath, rules), inventory);
    const dir = dirname(videoPath);

    const registered = metadata?.registeredOutputs?.get(videoPath);
    const registeredNfos = registered?.nfoPaths ?? [];
    const metadataDir = registeredNfos[0] ? dirname(registeredNfos[0]) : dir;
    // Registered NFOs may have been deleted since; the files on disk decide, then name preference.
    let nfoPaths = await newestNfosFirst(registeredNfos, (path) => inventory.stats(path));
    if (!nfoPaths.length && (registeredNfos.length || !registered))
      nfoPaths = await this.findNfos(metadataDir, fileInfo, inventory, rules, signal);
    const nfoPath = nfoPaths[0];
    let crawlerData: CrawlerData | undefined;
    let nfoLocalState: LocalScanEntry["nfoLocalState"];
    let scanError: string | undefined =
      !nfoPath && registeredNfos.length ? `NFO recorded in library does not exist: ${registeredNfos[0]}` : undefined;

    if (nfoPath) {
      try {
        await inventory.stats(nfoPath);
        const snapshot = await inventory.loadNfo(nfoPath);
        if (!snapshot)
          scanError = [scanError, `NFO recorded in library does not exist: ${nfoPath}`].filter(Boolean).join("; ");
        else {
          crawlerData = { ...snapshot.crawlerData, number: snapshot.crawlerData.number || fileInfo.number };
          nfoLocalState = snapshot.localState;
        }
      } catch (error) {
        const message = toErrorMessage(error);
        scanError = `Failed to parse NFO: ${message}`;
        this.logger.warn(`Failed to parse NFO at ${nfoPath}: ${message}`);
      }
    }

    const listed =
      registered?.assets ??
      (registered && !registeredNfos.length
        ? { sceneImages: [], actorPhotos: [] }
        : await this.discoverAssets({
            dir: nfoPath ? dirname(nfoPath) : metadataDir,
            videoDir: dir,
            fileInfo,
            nfoPath,
            crawlerData,
            sceneImagesFolder,
            inventory,
            filenameRules: rules,
            signal,
          }));
    const missing = new Set<string>();
    for (const path of [
      listed.thumb,
      listed.poster,
      listed.fanart,
      listed.trailer,
      ...listed.sceneImages,
      ...listed.actorPhotos,
    ]) {
      if (!path || (await fileExists(path, inventory))) continue;
      missing.add(path);
      scanError = [scanError, `File recorded in library does not exist: ${path}`].filter(Boolean).join("; ");
    }
    // The library keeps recording files deleted since; the entry lists what is on disk, so a refresh fetches the rest.
    const onDisk = (path: string | undefined) => (path && missing.has(path) ? undefined : path);
    const assets: DiscoveredAssets = {
      thumb: onDisk(listed.thumb),
      poster: onDisk(listed.poster),
      fanart: onDisk(listed.fanart),
      trailer: onDisk(listed.trailer),
      sceneImages: listed.sceneImages.filter((path) => !missing.has(path)),
      actorPhotos: listed.actorPhotos.filter((path) => !missing.has(path)),
    };

    return {
      fileId: buildFileId(videoPath),
      ref: { rootId: root.id, relativePath: toRootRelativePath(root, videoPath) },
      fileInfo,
      nfoPath,
      nfoPaths,
      crawlerData,
      nfoLocalState,
      scanError,
      assets,
      currentDir: dir,
      groupingDirectory: dir,
    };
  }

  /** Discover assets (NFO, images, trailer, actor photos) in a video directory. */
  private async discoverAssets(input: {
    dir: string;
    videoDir: string;
    fileInfo: LocalScanEntry["fileInfo"];
    nfoPath?: string;
    crawlerData?: CrawlerData;
    sceneImagesFolder: string;
    inventory: DirectoryInventory;
    filenameRules: FilenameRules;
    signal?: AbortSignal;
  }): Promise<DiscoveredAssets> {
    throwIfAborted(input.signal);

    const allowDirectoryWideAssets =
      resolve(input.dir) !== resolve(input.videoDir) ||
      !(await input.inventory.holdsOtherMovies(input.videoDir, input.fileInfo.filePath, input.filenameRules));
    const movieBaseNames = buildMovieBaseNameCandidates({
      fileName: input.fileInfo.fileName,
      part: input.fileInfo.part,
      nfoPath: input.nfoPath,
    });
    const followVideoAssetCandidates = buildFollowVideoAssetCandidates(input.dir, movieBaseNames);
    const fixedAssetNames = buildMovieAssetFileNames("", "fixed");

    const [thumb, poster, fanart, trailer, sceneImages, actorPhotos] = await Promise.all([
      findFirstExistingPath(
        uniqueDefinedPaths([
          resolveLocalAssetReference(input.dir, input.crawlerData?.thumb_url),
          ...followVideoAssetCandidates.thumb,
          ...(allowDirectoryWideAssets ? [join(input.dir, fixedAssetNames.thumb)] : []),
        ]),
        input.inventory,
      ),
      findFirstExistingPath(
        uniqueDefinedPaths([
          resolveLocalAssetReference(input.dir, input.crawlerData?.poster_url),
          ...followVideoAssetCandidates.poster,
          ...(allowDirectoryWideAssets ? [join(input.dir, fixedAssetNames.poster)] : []),
        ]),
        input.inventory,
      ),
      findFirstExistingPath(
        uniqueDefinedPaths([
          resolveLocalAssetReference(input.dir, input.crawlerData?.fanart_url),
          ...followVideoAssetCandidates.fanart,
          ...(allowDirectoryWideAssets ? [join(input.dir, fixedAssetNames.fanart)] : []),
        ]),
        input.inventory,
      ),
      findFirstExistingPath(
        uniqueDefinedPaths([
          resolveLocalAssetReference(input.dir, input.crawlerData?.trailer_url),
          ...followVideoAssetCandidates.trailer,
          ...(allowDirectoryWideAssets ? [join(input.dir, fixedAssetNames.trailer)] : []),
        ]),
        input.inventory,
      ),
      this.resolveSceneImages(
        input.dir,
        input.sceneImagesFolder,
        input.crawlerData,
        allowDirectoryWideAssets,
        input.inventory,
      ),
      this.resolveActorPhotos(input.dir, input.crawlerData, input.inventory),
    ]);

    return {
      thumb,
      poster,
      fanart,
      sceneImages,
      trailer,
      actorPhotos,
    };
  }

  private async resolveSceneImages(
    dir: string,
    sceneImagesFolder: string,
    crawlerData: CrawlerData | undefined,
    allowDirectoryWideAssets: boolean,
    inventory: DirectoryInventory,
  ): Promise<string[]> {
    const explicitSceneImages = await listExistingPaths(
      uniqueDefinedPaths((crawlerData?.scene_images ?? []).map((value) => resolveLocalAssetReference(dir, value))),
      inventory,
    );
    if (explicitSceneImages.length > 0) {
      return explicitSceneImages;
    }

    return allowDirectoryWideAssets ? await listSubdirFiles(dir, sceneImagesFolder, IMAGE_EXTENSIONS, inventory) : [];
  }

  private async resolveActorPhotos(
    dir: string,
    crawlerData: CrawlerData | undefined,
    inventory: DirectoryInventory,
  ): Promise<string[]> {
    const explicitActorPhotos = await listExistingPaths(
      uniqueDefinedPaths(
        (crawlerData?.actor_profiles ?? []).map((profile) => resolveLocalAssetReference(dir, profile.photo_url)),
      ),
      inventory,
    );
    if (explicitActorPhotos.length > 0) {
      return explicitActorPhotos;
    }

    return await listSubdirFiles(dir, ".actors", IMAGE_EXTENSIONS, inventory);
  }

  /** Find the NFO file in a directory, preferring one that matches the video filename. */
  private async findNfos(
    dir: string,
    fileInfo: LocalScanEntry["fileInfo"],
    inventory: DirectoryInventory,
    filenameRules: FilenameRules,
    signal?: AbortSignal,
  ): Promise<string[]> {
    try {
      throwIfAborted(signal);
      const nfoEntries = await inventory.files(dir, (name) => extname(name).toLowerCase() === ".nfo");

      if (nfoEntries.length === 0) return [];

      const singleMovieDirectory = !(await inventory.holdsOtherMovies(
        dirname(fileInfo.filePath),
        fileInfo.filePath,
        filenameRules,
      ));
      return selectLocalNfoNames(
        nfoEntries.map((entry) => entry.name),
        preferredLocalNfoBaseNames(fileInfo.fileName, fileInfo.part?.suffix, singleMovieDirectory),
        singleMovieDirectory,
      ).map((name) => join(dir, name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }
}
