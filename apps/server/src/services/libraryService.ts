import type { LibraryEntryRecord } from "@mdcz/persistence";
import {
  createRecentAcquisitionsFromEntries,
  LibraryAvailabilityChecker,
  type MediaLibraryService,
  parseLibraryCrawlerData,
  RECENT_ACQUISITION_LIMIT,
  relinkLibraryFile,
  removeLibraryFile,
  toLibraryEntryDto,
  toLibraryEntryFilter,
} from "@mdcz/runtime/library";
import type { Configuration } from "@mdcz/shared/config";
import { libraryAvailability } from "@mdcz/shared/libraryAvailability";
import type { LibraryEdit } from "@mdcz/shared/libraryEdit";
import { decodeLibraryPageCursor, encodeLibraryPageCursor } from "@mdcz/shared/libraryPagination";
import type {
  LibraryAvailabilityInput,
  LibraryAvailabilityResponse,
  LibraryDetailResponse,
  LibraryEntryDto,
  LibraryIgnoreHealthInput,
  LibraryListInput,
  LibraryListResponse,
  LibraryRestoreIgnoredInput,
  LibrarySummaryInput,
  LibrarySummaryResponse,
  MediaRootDto,
  OverviewSummaryResponse,
} from "@mdcz/shared/serverDtos";
import type { ActorProfile } from "@mdcz/shared/types";
import type { MediaRootService } from "./mediaRootService";
import type { ServerPersistenceService } from "./persistenceService";

export class LibraryService {
  private readonly availabilityChecker = new LibraryAvailabilityChecker();

  constructor(
    private readonly persistence: ServerPersistenceService,
    private readonly mediaRoots: MediaRootService,
    private readonly libraries: MediaLibraryService,
    private readonly getConfiguration: () => Promise<Configuration>,
  ) {}

  async list(input: LibraryListInput = {}): Promise<LibraryListResponse> {
    return await this.listDtos(input);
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

  async relink(input: { fileId: string; rootId: string; relativePath: string }): Promise<LibraryDetailResponse> {
    const root = await this.mediaRoots.get(input.rootId);
    const state = await this.persistence.getState();
    const current = await state.repositories.library.getEntryByFileId(input.fileId);
    const entry = await relinkLibraryFile({
      ...input,
      root,
      files: current.files,
      resolveRoot: (id) => this.mediaRoots.get(id),
      relink: (file) => state.repositories.library.relinkFile(file),
    });
    return { entry: await this.toDto(entry, await this.loadRootMap(), true) };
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
          available: record && root ? await this.availabilityChecker.check(root, record.rootRelativePath) : null,
        };
      }),
    );

    return {
      output: { fileCount: summary.fileCount, totalBytes: summary.totalBytes },
      recentAcquisitions,
    };
  }

  private async listDtos(input: LibraryListInput = {}): Promise<LibraryListResponse> {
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

  private async toDto(
    entry: LibraryEntryRecord,
    rootMap: ReadonlyMap<string, MediaRootDto>,
    includeAvailability: boolean,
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
        file.available = await this.availabilityChecker.check(fileRoot, file.relativePath);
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
