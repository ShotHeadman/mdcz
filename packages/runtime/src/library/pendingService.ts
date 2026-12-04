import path from "node:path";
import { filesystemPathKey, isPathInside, resolveRootRelativePath } from "@mdcz/media-store";
import type {
  LibraryRepository,
  MediaLibraryRepository,
  PendingItemRecord,
  PendingRepository,
  SiteResultRepository,
} from "@mdcz/persistence";
import type { Configuration, DeepPartial } from "@mdcz/shared/config";
import { toErrorMessage } from "@mdcz/shared/error";
import type { RootFileRef } from "@mdcz/shared/mediaRef";
import {
  type AmbiguousCandidate,
  ambiguousCandidateSchema,
  type PendingConfirmUncensoredInput,
  type PendingCopyAsIsResponse,
  type PendingDetailResponse,
  type PendingItemDto,
  type PendingListResponse,
  type PendingRetryInput,
  type PendingRetryManyInput,
  type PendingRetryManyResponse,
  type PendingRetryResponse,
  pendingSiteResultSchema,
} from "@mdcz/shared/pending";
import type { ScrapeStartInput } from "@mdcz/shared/serverDtos";
import { z } from "zod";
import type { MaintenanceRuntime } from "../maintenance/MaintenanceRuntime";
import { committedMovieRows } from "../publication/committedMovie";
import { outputFileSystem } from "../publication/outputFileSystem";
import { acquireOutputDirectories } from "../publication/outputMutex";
import { type WriteArtifact, WriteOutput } from "../publication/WriteOutput";
import { isGeneratedSidecarVideo } from "../scrape/media/generatedSidecarVideos";
import { isStrmFile, prepareMovedStrmContent } from "../scrape/utils/strm";
import { runtimeLoggerService } from "../shared";
import { toMediaLibrary, toPublicationTarget } from "./mediaLibraryService";
import type { ConfiguredMediaRootService } from "./mediaRootService";

export interface PendingServiceRepositories {
  pending: PendingRepository;
  mediaLibraries: MediaLibraryRepository;
  siteResults: SiteResultRepository;
  library: LibraryRepository;
}

export interface PendingServiceDependencies {
  repositories: () => Promise<PendingServiceRepositories>;
  mediaRoots: ConfiguredMediaRootService;
  startScrape: (input: ScrapeStartInput) => Promise<{ taskId: string }>;
  getConfiguration: () => Promise<Configuration>;
  updateConfiguration: (patch: DeepPartial<Configuration>) => Promise<unknown>;
  maintenanceRuntime: Pick<MaintenanceRuntime, "applyLibraryEntry">;
  onChanged?: () => void;
}

const logger = runtimeLoggerService.getLogger("PendingService");

export class PendingService {
  constructor(private readonly deps: PendingServiceDependencies) {}

  async list(): Promise<PendingListResponse> {
    const repositories = await this.deps.repositories();
    const roots = new Map((await this.deps.mediaRoots.listRoots()).map((root) => [root.id, root]));
    const libraries = new Map(repositories.mediaLibraries.list().map((library) => [library.id, library.name]));
    return {
      items: repositories.pending.list().map((item) => {
        const root = roots.get(item.rootId);
        return this.toDto(item, root ? resolveRootRelativePath(root, item.relativePath) : item.relativePath, libraries);
      }),
    };
  }

  async detail(id: string): Promise<PendingDetailResponse> {
    const repositories = await this.deps.repositories();
    const item = repositories.pending.get(id);
    const root = await this.deps.mediaRoots.get(item.rootId);
    const libraries = new Map(repositories.mediaLibraries.list().map((library) => [library.id, library.name]));
    return {
      item: this.toDto(item, resolveRootRelativePath(root, item.relativePath), libraries),
      siteResults: item.number
        ? repositories.siteResults
            .list(item.number)
            .map(({ data: _data, number: _number, updatedAt, ...result }) =>
              pendingSiteResultSchema.parse({ ...result, updatedAt: updatedAt.toISOString() }),
            )
        : [],
    };
  }

  /** Scrapes the file again; the entry stays until that outcome replaces or clears it. */
  async retry(input: PendingRetryInput): Promise<PendingRetryResponse> {
    const repositories = await this.deps.repositories();
    const item = repositories.pending.get(input.id);
    if (item.kind === "uncensored") throw new Error("This movie is published; confirm its type instead");
    const libraryId = input.libraryId ?? item.libraryId;
    if (!libraryId) throw new Error("Choose a library to scrape this file into");
    const candidate = input.candidate === undefined ? undefined : this.candidates(item)[input.candidate];
    if (input.candidate !== undefined && !candidate) throw new Error("The chosen work is not in this entry");
    const manualUrl = candidate?.detailUrl ?? input.manualUrl;
    if (input.rule) await this.saveRule(input.rule, input.number);
    const { taskId } = await this.deps.startScrape({
      executionMode: "single",
      libraryId,
      refs: [{ rootId: item.rootId, relativePath: item.relativePath }],
      ...(manualUrl ? { manualUrl } : {}),
      ...(input.number ? { number: input.number } : {}),
    });
    return { taskId };
  }

  /** Scrapes the files again as they are, in one task per library they go into. */
  async retryMany(input: PendingRetryManyInput): Promise<PendingRetryManyResponse> {
    const repositories = await this.deps.repositories();
    const refsByLibrary = new Map<string, RootFileRef[]>();
    for (const id of input.ids) {
      const item = repositories.pending.get(id);
      if (item.kind === "uncensored") throw new Error(`${item.relativePath} is published; confirm its type instead`);
      const libraryId = input.libraryId ?? item.libraryId;
      if (!libraryId) throw new Error(`Choose a library to scrape ${item.relativePath} into`);
      refsByLibrary.set(libraryId, [
        ...(refsByLibrary.get(libraryId) ?? []),
        { rootId: item.rootId, relativePath: item.relativePath },
      ]);
    }
    const taskIds: string[] = [];
    for (const [libraryId, refs] of refsByLibrary)
      taskIds.push((await this.deps.startScrape({ executionMode: "batch", libraryId, refs })).taskId);
    return { taskIds };
  }

  /** Confirms every entry it can; one movie that fails to reorganize does not hold back the others. */
  async confirmUncensored(input: PendingConfirmUncensoredInput): Promise<void> {
    const configuration = await this.deps.getConfiguration();
    if (!configuration.download.generateNfo)
      throw new Error("NFO generation is disabled; cannot confirm uncensored type");
    const repositories = await this.deps.repositories();
    const failures: unknown[] = [];
    for (const id of input.ids) {
      try {
        const item = repositories.pending.get(id);
        if (item.kind !== "uncensored" || !item.movieId)
          throw new Error("This entry has no uncensored type to confirm");
        const entry = await repositories.library.getEntryById(item.movieId);
        const record = item.libraryId ? repositories.mediaLibraries.get(item.libraryId) : undefined;
        // A library that placed the files reorganizes them under the new name; others only rewrite the NFO in place.
        const reorganize = record && ["move", "hardlink", "copy"].includes(toMediaLibrary(record).placement);
        const roots = await this.deps.mediaRoots.listRoots();
        const root = roots.find((candidate) => candidate.id === entry.files[0]?.rootId);
        if (!root) throw new Error("Movie is missing valid media files");
        await this.deps.mediaRoots.assertRootIntegrity(
          new Set([...entry.files.map((file) => file.rootId), ...entry.assets.flatMap((asset) => asset.rootId ?? [])]),
        );
        const result = await this.deps.maintenanceRuntime.applyLibraryEntry({
          root,
          presetId: reorganize ? "local_organize" : "remerge",
          target: record && toPublicationTarget(record),
          entry,
          localState: { uncensoredChoice: input.choice },
          publication: {
            library: repositories.library,
            roots,
            identity: {
              movieId: entry.id,
              assets: entry.assets.flatMap((asset) =>
                asset.rootId && asset.relativePath
                  ? [
                      {
                        rootId: asset.rootId,
                        relativePath: asset.relativePath,
                        fileId: asset.fileId,
                        kind: asset.kind,
                        published: asset.published,
                      },
                    ]
                  : [],
              ),
            },
            commit: (movie) => {
              const rows = committedMovieRows(movie);
              repositories.pending.confirmUncensored(item.id, rows.movie, rows.files);
            },
          },
        });
        if (result.status === "failed") throw new Error(result.error);
      } catch (error) {
        logger.warn(`Failed to confirm the uncensored type of pending entry ${id}: ${toErrorMessage(error)}`);
        failures.push(error);
      }
    }
    if (failures.length < input.ids.length) this.deps.onChanged?.();
    if (input.ids.length === 1 && failures.length === 1) throw failures[0];
    if (failures.length)
      throw new Error(
        `${failures.length} of ${input.ids.length} entries were not confirmed: ${toErrorMessage(failures[0])}`,
        { cause: failures[0] },
      );
  }

  async ignore(ids: readonly string[]): Promise<void> {
    (await this.deps.repositories()).pending.delete(ids);
    this.deps.onChanged?.();
  }

  /** Copies eligible original .strm entries directly to their library output path without NFO metadata. */
  async copyAsIs(ids: readonly string[]): Promise<PendingCopyAsIsResponse> {
    const uniqueIds = [...new Set(ids)];
    if (uniqueIds.length === 0) return { copied: 0, alreadyExists: 0 };
    const repositories = await this.deps.repositories();
    const roots = new Map((await this.deps.mediaRoots.listRoots()).map((root) => [root.id, root]));
    const plans: Array<{ item: PendingItemRecord; sourcePath: string; targetPath: string }> = [];
    const seenTargets = new Set<string>();
    const rootIds = new Set<string>();

    for (const id of uniqueIds) {
      const item = repositories.pending.get(id);
      if (item.kind === "uncensored") throw new Error("This movie is published; confirm its type instead");
      if (!item.libraryId) throw new Error(`${item.relativePath} has no associated library`);

      const library = toMediaLibrary(repositories.mediaLibraries.get(item.libraryId));
      if (library.placement !== "copy" || !library.outputPath) {
        throw new Error(`Library "${library.name}" is not configured for copy placement`);
      }

      const root = roots.get(item.rootId);
      if (!root) throw new Error(`Media root is unavailable for ${item.relativePath}`);
      rootIds.add(root.id);

      const sourcePath = path.resolve(resolveRootRelativePath(root, item.relativePath));
      if (!isStrmFile(sourcePath) || isGeneratedSidecarVideo(sourcePath)) {
        throw new Error(`Only original .strm files can be copied as-is: ${item.relativePath}`);
      }

      const sourceRoot = path.resolve(library.sourcePath);
      if (!isPathInside(sourceRoot, sourcePath)) {
        throw new Error(`Source .strm is outside library source directory: ${sourcePath}`);
      }

      const relativePath = path.relative(sourceRoot, sourcePath);
      const outputRoot = path.resolve(library.outputPath);
      const targetPath = path.resolve(outputRoot, relativePath);
      if (
        !relativePath ||
        !isPathInside(outputRoot, targetPath) ||
        targetPath === outputRoot ||
        filesystemPathKey(targetPath) === filesystemPathKey(sourcePath)
      ) {
        throw new Error(`Invalid copy destination for ${item.relativePath}`);
      }

      const targetKey = filesystemPathKey(targetPath);
      if (seenTargets.has(targetKey)) throw new Error(`Duplicate copy destination: ${targetPath}`);
      seenTargets.add(targetKey);

      plans.push({ item, sourcePath, targetPath });
    }

    await this.deps.mediaRoots.assertRootIntegrity(rootIds);

    let copied = 0;
    let alreadyExists = 0;
    const release = await acquireOutputDirectories(plans.map((plan) => plan.targetPath));
    try {
      const toCopy: Array<{ item: PendingItemRecord; sourcePath: string; targetPath: string }> = [];
      const artifacts: WriteArtifact[] = [];

      for (const plan of plans) {
        const exists = await outputFileSystem.lstat(plan.targetPath).then(
          () => true,
          (error: NodeJS.ErrnoException) => {
            if (error.code === "ENOENT") return false;
            throw error;
          },
        );
        if (exists) {
          alreadyExists += 1;
          continue;
        }

        const sourceStats = await outputFileSystem.stat(plan.sourcePath);
        if (!sourceStats.isFile()) {
          throw new Error(`Source .strm is not a regular file: ${plan.sourcePath}`);
        }

        const rewrittenContent = await prepareMovedStrmContent(plan.sourcePath, plan.targetPath);
        artifacts.push(
          rewrittenContent !== undefined
            ? { targetPath: plan.targetPath, data: rewrittenContent }
            : { targetPath: plan.targetPath, sourcePath: plan.sourcePath, size: sourceStats.size },
        );
        toCopy.push(plan);
      }

      if (artifacts.length > 0) {
        await new WriteOutput(undefined, logger).install(artifacts, {
          protectedMediaFiles: toCopy.map((plan) => plan.sourcePath),
          commit: () => {
            repositories.pending.delete(toCopy.map((plan) => plan.item.id));
          },
        });
        copied = toCopy.length;
      }
    } finally {
      release();
    }

    if (copied > 0) this.deps.onChanged?.();
    return { copied, alreadyExists };
  }

  private async saveRule(rule: NonNullable<PendingRetryInput["rule"]>, number: string | undefined): Promise<void> {
    const configuration = await this.deps.getConfiguration();
    if (rule.kind === "ignoreToken") {
      const tokens = configuration.scrape.filenameIgnoreTokens;
      if (!tokens.includes(rule.token))
        await this.deps.updateConfiguration({ scrape: { filenameIgnoreTokens: [...tokens, rule.token] } });
      return;
    }
    if (!number) throw new Error("A number mapping needs the corrected number");
    await this.deps.updateConfiguration({
      scrape: { numberMappings: { ...configuration.scrape.numberMappings, [rule.match]: number } },
    });
  }

  private candidates(item: PendingItemRecord): AmbiguousCandidate[] {
    if (!item.candidatesJson) return [];
    // Stored candidates outlive the schema (a site may be removed later); one unreadable entry must not fail the list.
    return z
      .array(z.unknown())
      .parse(JSON.parse(item.candidatesJson))
      .flatMap((candidate) => {
        const parsed = ambiguousCandidateSchema.safeParse(candidate);
        if (parsed.success) return [parsed.data];
        logger.warn(`Dropped an unreadable candidate of pending entry ${item.id}: ${parsed.error.message}`);
        return [];
      });
  }

  private toDto(item: PendingItemRecord, absolutePath: string, libraries: ReadonlyMap<string, string>): PendingItemDto {
    return {
      id: item.id,
      kind: item.kind,
      ref: { rootId: item.rootId, relativePath: item.relativePath },
      path: absolutePath,
      fileName: path.basename(item.relativePath),
      libraryId: item.libraryId,
      libraryName: item.libraryId ? (libraries.get(item.libraryId) ?? null) : null,
      movieId: item.movieId,
      number: item.number,
      detail: item.detail,
      candidates: this.candidates(item),
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
    };
  }
}
