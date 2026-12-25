import { stat } from "node:fs/promises";
import { resolveRootRelativePath } from "@mdcz/media-store";
import type { LibraryEntryRecord } from "@mdcz/persistence";
import {
  checkLibraryFiles,
  createRecentAcquisitionsFromEntries,
  LibraryAvailabilityChecker,
  type MediaLibraryService,
  parseLibraryCrawlerData,
  RECENT_ACQUISITION_LIMIT,
  rebuildLibraryLink,
  relinkLibraryFile,
  removeLibraryFile,
  toLibraryEntryDto,
  toLibraryEntryFilter,
} from "@mdcz/runtime/library";
import type { createVideoProbe } from "@mdcz/runtime/scrape";
import type { Configuration } from "@mdcz/shared/config";
import { toErrorMessage } from "@mdcz/shared/error";
import { libraryAvailability } from "@mdcz/shared/libraryAvailability";
import type { LibraryEdit } from "@mdcz/shared/libraryEdit";
import { decodeLibraryPageCursor, encodeLibraryPageCursor } from "@mdcz/shared/libraryPagination";
import type { RootFileRef } from "@mdcz/shared/mediaRef";
import type {
  LibraryAvailabilityInput,
  LibraryAvailabilityResponse,
  LibraryDetailResponse,
  LibraryEntryDto,
  LibraryFileCheck,
  LibraryFileDetails,
  LibraryIgnoreHealthInput,
  LibraryListInput,
  LibraryListResponse,
  LibraryRelinkInput,
  LibraryRestoreIgnoredInput,
  LibrarySummaryInput,
  LibrarySummaryResponse,
  MediaRootDto,
  OverviewSummaryResponse,
  RebuildLinkInput,
} from "@mdcz/shared/serverDtos";
import type { ActorProfile, VideoDetails } from "@mdcz/shared/types";
import type { MediaRootService } from "./mediaRootService";
import type { ServerPersistenceService } from "./persistenceService";

export class LibraryService {
  private readonly availabilityChecker = new LibraryAvailabilityChecker();
  private readonly checks = new Map<string, LibraryFileCheck>();
  private readonly comparisons = new Map<string, Promise<VideoDetails | undefined>>();

  constructor(
    private readonly persistence: ServerPersistenceService,
    private readonly mediaRoots: MediaRootService,
    private readonly libraries: MediaLibraryService,
    private readonly getConfiguration: () => Promise<Configuration>,
    private readonly probeVideo: ReturnType<typeof createVideoProbe>,
  ) {}

  async list(input: LibraryListInput = {}): Promise<LibraryListResponse> {
    const state = await this.persistence.getState();
    const [rootMap, filter] = await Promise.all([
      this.loadRootMap(),
      toLibraryEntryFilter(input, this.libraries, await this.getConfiguration()),
    ]);
    const page = await state.repositories.library.listEntriesPage({
      ...filter,
      cursor: decodeLibraryPageCursor(input?.cursor),
      limit: input?.limit ?? 100,
      sortBy: input?.sortBy,
      sortOrder: input?.sortOrder,
    });

    return {
      entries: await Promise.all(
        page.entries
          .filter((entry) => entry.files.some((file) => file.id === entry.displayFileId && rootMap.has(file.rootId)))
          .map((entry) => this.toDto(entry, rootMap, false)),
      ),
      hasMore: page.hasMore,
      nextCursor: page.nextCursor ? encodeLibraryPageCursor(page.nextCursor) : null,
      total: page.total,
      fileCount: page.fileCount,
      totalBytes: page.totalBytes,
    };
  }

  async summary(input: LibrarySummaryInput): Promise<LibrarySummaryResponse> {
    const state = await this.persistence.getState();
    return state.repositories.library.summary(
      await toLibraryEntryFilter(input, this.libraries, await this.getConfiguration()),
    );
  }

  /** Every value `field` holds across the movies the filter lists. */
  async fieldValues(input: LibraryListInput, field: LibraryEdit["field"]): Promise<string[]> {
    const filter = await toLibraryEntryFilter(input, this.libraries, await this.getConfiguration());
    return (await this.persistence.getState()).repositories.library
      .crawlerFieldValueCounts(filter, field)
      .map((value) => value.name);
  }

  async refsMatching({ health, ...input }: LibraryIgnoreHealthInput): Promise<RootFileRef[]> {
    const filter = await toLibraryEntryFilter(input, this.libraries, await this.getConfiguration());
    return (await this.persistence.getState()).repositories.library
      .refsMatching({ ...filter, health })
      .map(({ rootId, relativePath }) => ({ rootId, relativePath }));
  }

  async ignoreHealth(input: LibraryIgnoreHealthInput): Promise<{ success: true }> {
    const filter = await toLibraryEntryFilter(input, this.libraries, await this.getConfiguration());
    (await this.persistence.getState()).repositories.library.ignoreHealth({ ...filter, health: input.health });
    return { success: true };
  }

  async restoreIgnored(input: LibraryRestoreIgnoredInput): Promise<{ success: true }> {
    const filter = await toLibraryEntryFilter(input, this.libraries, await this.getConfiguration());
    (await this.persistence.getState()).repositories.library.restoreIgnored(filter);
    return { success: true };
  }

  async removeFile(input: { fileId: string }): Promise<{ success: true }> {
    const { library } = (await this.persistence.getState()).repositories;
    await removeLibraryFile({
      fileId: input.fileId,
      entry: await library.getEntryByFileId(input.fileId),
      resolveRoot: (id) => this.mediaRoots.get(id),
      remove: (fileId) => library.removeFile(fileId),
    });
    return { success: true };
  }

  /**
   * Every distinct actor profile in the library, keyed by case-insensitive name — first occurrence wins.
   * Reads only the crawler payload column: the file/asset joins a full listing does are pure overhead here.
   * Parsing lives in this layer because `@mdcz/persistence` cannot depend on the shared domain types.
   */
  async listActorProfiles(): Promise<ActorProfile[]> {
    const state = await this.persistence.getState();
    const payloads = await state.repositories.library.listCrawlerDataJson();
    const profiles = new Map<string, ActorProfile>();
    for (const payload of payloads) {
      for (const profile of parseLibraryCrawlerData(payload)?.actor_profiles ?? []) {
        const key = profile.name?.trim().toLowerCase();
        if (key && !profiles.has(key)) {
          profiles.set(key, profile);
        }
      }
    }
    return [...profiles.values()];
  }

  async detail(id: string): Promise<LibraryDetailResponse> {
    const state = await this.persistence.getState();
    const [entry, rootMap] = await Promise.all([state.repositories.library.getEntryById(id), this.loadRootMap()]);
    return { entry: await this.toDto(entry, rootMap, true) };
  }

  async refresh(id: string): Promise<LibraryDetailResponse> {
    const state = await this.persistence.getState();
    const [entry, rootMap] = await Promise.all([state.repositories.library.touchEntry(id), this.loadRootMap()]);
    return { entry: await this.toDto(entry, rootMap, true) };
  }

  async relink(input: LibraryRelinkInput) {
    const { library } = (await this.persistence.getState()).repositories;
    const roots = await this.loadRootMap();
    const { skippedLinks } = await relinkLibraryFile({
      ...input,
      library,
      roots,
      configuration: await this.getConfiguration(),
      probeVideo: this.probeVideo,
    });
    const entry = await library.getEntryByFileId(input.fileId);
    return { entry: await this.toDto(entry, roots, true, input.fileId), skippedLinks };
  }

  async compare(id: string): Promise<LibraryFileDetails[]> {
    const { library } = (await this.persistence.getState()).repositories;
    const [entry, roots] = await Promise.all([library.getEntryById(id), this.loadRootMap()]);
    const results: LibraryFileDetails[] = [];
    for (const file of entry.files) {
      const fileId = file.id;
      try {
        const root = roots.get(file.rootId);
        if (!root) throw new Error(`Media root not found: ${file.rootId}`);
        const path = resolveRootRelativePath(root, file.rootRelativePath);
        const stats = await stat(path);
        if (!stats.isFile()) throw new Error(`Not a video file: ${path}`);
        const key = `${path}\0${stats.size}\0${stats.mtimeMs}`;
        let pending = this.comparisons.get(key);
        if (!pending) {
          pending = this.probeVideo(path);
          this.comparisons.set(key, pending);
          if (this.comparisons.size > 256) {
            const oldest = this.comparisons.keys().next().value;
            if (oldest) this.comparisons.delete(oldest);
          }
          pending.catch(() => {
            if (this.comparisons.get(key) === pending) this.comparisons.delete(key);
          });
        }
        results.push({ fileId, size: stats.size, video: await pending });
      } catch (error) {
        results.push({ fileId, error: toErrorMessage(error) });
      }
    }
    return results;
  }

  async fileCheck(id: string): Promise<LibraryFileCheck | null> {
    const { mediaLibraries } = (await this.persistence.getState()).repositories;
    const check = this.checks.get(id);
    if (check?.status === "running") return check;
    const json = mediaLibraries.loadFileCheck(id);
    if (!json) return check ?? null;
    const report = JSON.parse(json) as LibraryFileCheck;
    return check ? { ...report, status: check.status, error: check.error } : report;
  }

  close() {
    for (const id of this.checks.keys()) this.clearFileCheck(id);
  }

  clearFileCheck(id: string) {
    const check = this.checks.get(id);
    if (check) check.status = "cancelled";
    this.checks.delete(id);
  }

  cancelFileCheck(id: string) {
    const check = this.checks.get(id);
    if (check?.status === "running") check.status = "cancelled";
    return this.fileCheck(id);
  }

  async checkFiles(id: string): Promise<LibraryFileCheck> {
    const { repositories } = await this.persistence.getState();
    const roots = await this.loadRootMap();
    const library = await this.libraries.get(id);
    const active = this.checks.get(id);
    if (active?.status === "running") return active;
    const files = repositories.library.listFilesForCheck(library);
    const check: LibraryFileCheck = { status: "running", current: 0, total: files.length, problems: [] };
    this.checks.set(id, check);
    void checkLibraryFiles(files, roots, library, check)
      .then(() => {
        if (check.status !== "completed" || this.checks.get(id) !== check) return;
        repositories.mediaLibraries.saveFileCheck(id, JSON.stringify(check));
        this.checks.delete(id);
      })
      .catch((error) => {
        if (this.checks.get(id) !== check || check.status === "cancelled") return;
        check.status = "failed";
        check.error = toErrorMessage(error);
        check.problems = [];
        check.checkedAt = undefined;
      });
    return { ...check };
  }

  async rebuildLink(input: RebuildLinkInput): Promise<{ success: true }> {
    const { library, mediaLibraries } = (await this.persistence.getState()).repositories;
    await rebuildLibraryLink(input, library, await this.loadRootMap(), await this.libraries.get(input.libraryId));
    const json = mediaLibraries.loadFileCheck(input.libraryId);
    if (json) {
      const report = JSON.parse(json) as LibraryFileCheck;
      report.problems = report.problems.filter((problem) => problem.repairableLinkId !== input.linkId);
      mediaLibraries.saveFileCheck(input.libraryId, JSON.stringify(report));
    }
    return { success: true };
  }

  async availability(input: LibraryAvailabilityInput): Promise<LibraryAvailabilityResponse> {
    const state = await this.persistence.getState();
    const [records, rootMap] = await Promise.all([
      state.repositories.library.getAvailabilityEntriesByIds(input.ids),
      this.loadRootMap(),
    ]);
    return await this.availabilityChecker.entries(records, rootMap, input.fresh);
  }

  async removeRecentAcquisition(id: string): Promise<{ success: true }> {
    const normalizedId = id.trim();
    if (!normalizedId) {
      throw new Error("Library entry id is required");
    }
    const state = await this.persistence.getState();
    await state.repositories.library.hideFromRecent(normalizedId);
    return { success: true };
  }

  async deleteEntries(ids: readonly string[]): Promise<{ success: true }> {
    (await this.persistence.getState()).repositories.library.deleteEntries(ids);
    return { success: true };
  }

  async overview(): Promise<OverviewSummaryResponse> {
    const state = await this.persistence.getState();
    const [roots, summary] = await Promise.all([
      this.mediaRoots.list(),
      state.repositories.library.getOverviewSummary(RECENT_ACQUISITION_LIMIT),
    ]);
    const rootMap = new Map(roots.roots.map((root) => [root.id, root]));
    const entries = summary.recentEntries.filter((entry) => rootMap.has(entry.rootId));
    const recent = createRecentAcquisitionsFromEntries(entries);
    const recentAcquisitions = await Promise.all(
      recent.map(async (entry) => {
        const record = entries.find((candidate) => candidate.id === entry.id);
        const root = record ? rootMap.get(record.rootId) : undefined;
        return {
          id: entry.id ?? "",
          rootId: record?.rootId ?? "",
          number: entry.number,
          title: entry.title,
          actors: entry.actors,
          thumbnailPath: entry.thumbnailPath ?? null,
          thumbnailRootId: record?.thumbnailRootId ?? null,
          relativePath: record?.rootRelativePath ?? "",
          completedAt: new Date(entry.completedAt).toISOString(),
          lastRefreshedAt: record?.lastRefreshedAt?.toISOString() ?? null,
          available: record && root ? await this.availabilityChecker.check(root, record.rootRelativePath) : null,
        };
      }),
    );

    return {
      output: { fileCount: summary.fileCount, totalBytes: summary.totalBytes },
      recentAcquisitions,
    };
  }

  private async toDto(
    entry: LibraryEntryRecord,
    rootMap: ReadonlyMap<string, MediaRootDto>,
    includeAvailability: boolean,
    freshFileId?: string,
  ): Promise<LibraryEntryDto> {
    const displayFile = entry.files.find((file) => file.id === entry.displayFileId);
    const root = displayFile && rootMap.get(displayFile.rootId);
    if (!root) {
      throw new Error(`Media root not found for library item: ${entry.id}`);
    }
    const dto = toLibraryEntryDto(entry, rootMap);
    if (!includeAvailability) return dto;
    await Promise.all(
      dto.fileRefs.map(async (file) => {
        const fileRoot = rootMap.get(file.rootId);
        if (!fileRoot) return;
        file.available = await this.availabilityChecker.check(fileRoot, file.relativePath, file.id === freshFileId);
        file.availabilityError = this.availabilityChecker.error(fileRoot, file.relativePath);
      }),
    );
    dto.available = libraryAvailability(dto.fileRefs);
    return dto;
  }

  private async loadRootMap(): Promise<Map<string, MediaRootDto>> {
    const roots = await this.mediaRoots.list();
    return new Map(roots.roots.map((root) => [root.id, root]));
  }
}
