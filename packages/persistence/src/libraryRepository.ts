import { randomUUID } from "node:crypto";
import path from "node:path";
import { filesystemPathKey } from "@mdcz/media-store";
import { NotFoundError } from "@mdcz/shared/error";
import { and, asc, desc, eq, inArray, isNotNull, or, type SQL, sql } from "drizzle-orm";
import type { PersistenceDatabase } from "./database";
import { removeLibraryFile, writeLibraryRows } from "./libraryWrite";
import {
  type LibraryItemAssetRow,
  type LibraryItemFileRow,
  type LibraryItemRow,
  libraryItemAssets,
  libraryItemFiles,
  libraryItems,
  mediaRoots,
} from "./schema";

export interface LibraryEntryRecord {
  id: string;
  mediaIdentity: string | null;
  displayFileId: string;
  size: number;
  title: string | null;
  number: string | null;
  actors: string[];
  crawlerDataJson: string | null;
  thumbnailPath: string | null;
  thumbnailRootId: string | null;
  createdAt: Date;
  lastRefreshedAt: Date | null;
  hiddenFromRecentAt: Date | null;
  files: LibraryItemFileRecord[];
  assets: LibraryItemAssetRecord[];
}

export interface LibraryMovieInput {
  id?: string;
  mediaIdentity?: string | null;
  title?: string | null;
  number?: string | null;
  actors?: string[];
  crawlerDataJson?: string | null;
  createdAt?: Date;
  lastRefreshedAt?: Date | null;
  assets?: LibraryAssetInput[];
}

export interface LibraryAssetInput {
  kind: string;
  uri: string;
  rootId?: string | null;
  relativePath?: string | null;
  published?: boolean;
}

export interface LibraryFileInput {
  fileId?: string;
  entryIdentity?: string;
  sourceEntryIdentity?: string;
  /** A hardlinked or copied file's source, which stays on disk. */
  retainedSourceIdentity?: string | null;
  rootId: string;
  rootRelativePath: string;
  size?: number;
  modifiedAt?: Date | null;
  partNumber?: number | null;
  partSuffix?: string | null;
  resolution?: string | null;
  assets?: LibraryAssetInput[];
  lastKnownPath?: string | null;
}

export interface UpsertLibraryEntryInput {
  movie: LibraryMovieInput;
  files: LibraryFileInput[];
}

export type LibrarySortField = "createdAt" | "number" | "title";
export type LibrarySortOrder = "asc" | "desc";

export type LibraryEntriesCursor =
  | { sortBy: "createdAt"; sortOrder: LibrarySortOrder; createdAt: number; id: string }
  | { sortBy: "number" | "title"; sortOrder: LibrarySortOrder; value: string; id: string };

export const LIBRARY_HEALTH_ISSUES = [
  "missingPoster",
  "missingBackdrop",
  "missingSynopsis",
  "noNfo",
  "duplicate",
] as const;
export type LibraryHealthIssue = (typeof LIBRARY_HEALTH_ISSUES)[number];

/** What narrows a listing or a summary; a movie matches when every given field matches. */
export interface LibraryEntryFilter {
  query?: string;
  rootId?: string;
  /** Host directories; a movie matches when one of its files is inside one of them. */
  pathPrefixes?: readonly string[];
  health?: LibraryHealthIssue;
  multiVersion?: boolean;
  /** Movies with an issue that still applies but was ignored; ignored issues never match `health`. */
  healthIgnored?: boolean;
  disabledResources?: readonly Exclude<LibraryHealthIssue, "duplicate">[];
  actor?: string;
  studio?: string;
  tag?: string;
}

export interface ListLibraryEntriesInput extends LibraryEntryFilter {
  cursor?: LibraryEntriesCursor;
  limit: number;
  sortBy?: LibrarySortField;
  sortOrder?: LibrarySortOrder;
}

export interface LibraryFacetCount {
  name: string;
  count: number;
}

export interface LibrarySummary {
  total: number;
  resourceTotal: number;
  multiVersion: number;
  missing: Partial<Record<Exclude<LibraryHealthIssue, "duplicate">, number>>;
  issues: Record<LibraryHealthIssue, number>;
  ignored: number;
  facets: { actors: LibraryFacetCount[]; studios: LibraryFacetCount[]; tags: LibraryFacetCount[] };
}

export interface LibraryEntriesPage {
  fileCount: number;
  totalBytes: number;
  entries: LibraryEntryRecord[];
  hasMore: boolean;
  nextCursor: LibraryEntriesCursor | null;
  total: number;
}

export interface LibraryAvailabilityEntryRecord {
  id: string;
  files: LibraryItemFileRecord[];
}

export interface LibraryOverviewEntryRecord {
  id: string;
  rootId: string;
  rootRelativePath: string;
  fileName: string;
  size: number;
  number: string | null;
  title: string | null;
  actors: string[];
  thumbnailPath: string | null;
  thumbnailRootId: string | null;
  lastKnownPath: string | null;
  createdAt: Date;
  lastRefreshedAt: Date | null;
  hiddenFromRecentAt: Date | null;
}

export interface LibraryOverviewSummary {
  fileCount: number;
  totalBytes: number;
  latestEntryTimestamp: Date | null;
  recentEntries: LibraryOverviewEntryRecord[];
}

export interface LibraryItemFileRecord {
  id: string;
  itemId: string;
  rootId: string;
  rootRelativePath: string;
  fileName: string;
  directory: string;
  size: number;
  modifiedAt: Date | null;
  lastKnownPath: string | null;
  partNumber: number | null;
  partSuffix: string | null;
  resolution: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface LibraryItemAssetRecord {
  id: string;
  itemId: string;
  fileId: string | null;
  kind: string;
  uri: string;
  rootId: string | null;
  relativePath: string | null;
  published: boolean;
  createdAt: Date;
}

type RootPathCandidate = {
  hostPath: string;
  rootId: string;
  rootRelativePath: string;
};

const safeActors = (value: string): string[] => {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
};

const toLibraryItemFileRecord = (row: LibraryItemFileRow): LibraryItemFileRecord => ({
  id: row.id,
  itemId: row.itemId,
  rootId: row.rootId,
  rootRelativePath: row.rootRelativePath,
  fileName: row.fileName,
  directory: row.directory,
  size: row.size,
  modifiedAt: row.modifiedAt,
  lastKnownPath: row.lastKnownPath,
  partNumber: row.partNumber,
  partSuffix: row.partSuffix,
  resolution: row.resolution,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const toLibraryItemAssetRecord = (row: LibraryItemAssetRow): LibraryItemAssetRecord => ({
  id: row.id,
  itemId: row.itemId,
  fileId: row.fileId,
  kind: row.kind,
  uri: row.uri,
  rootId: row.rootId,
  relativePath: row.relativePath,
  published: row.published,
  createdAt: row.createdAt,
});

const resolutionRank = (resolution: string | null): number => {
  const value = resolution?.trim().toLowerCase();
  if (!value) return 0;
  if (value === "4k" || value.includes("2160")) return 2160;
  const vertical = value.match(/(?:^|\D)(\d{3,4})p?(?:\D|$)/u)?.[1];
  return vertical ? Number(vertical) : 0;
};

export const selectRepresentativeFile = <TFile extends Pick<LibraryItemFileRecord, "id" | "partNumber" | "resolution">>(
  files: readonly TFile[],
): TFile | undefined => {
  const parts = files.filter((file) => file.partNumber !== null && file.partNumber >= 1);
  const candidates = parts.length > 0 ? parts : files;
  return [...candidates].sort((left, right) => {
    if (parts.length > 0) {
      const partOrder = (left.partNumber ?? Number.MAX_SAFE_INTEGER) - (right.partNumber ?? Number.MAX_SAFE_INTEGER);
      if (partOrder !== 0) return partOrder;
    } else {
      const resolutionOrder = resolutionRank(right.resolution) - resolutionRank(left.resolution);
      if (resolutionOrder !== 0) return resolutionOrder;
    }
    return left.id.localeCompare(right.id);
  })[0];
};

const toLibraryEntryRecord = (
  item: LibraryItemRow,
  files: LibraryItemFileRecord[],
  assets: LibraryItemAssetRecord[],
): LibraryEntryRecord => {
  const primaryFile = selectRepresentativeFile(files);
  if (!primaryFile) {
    throw new Error(`Library item has no file refs: ${item.id}`);
  }
  const thumbnail =
    assets.find((asset) => asset.kind === "poster" && !isRemoteAssetUri(asset.uri)) ??
    assets.find((asset) => asset.kind === "thumb" && !isRemoteAssetUri(asset.uri)) ??
    assets.find((asset) => asset.kind === "poster" || asset.kind === "thumb");

  return {
    id: item.id,
    mediaIdentity: item.mediaIdentity,
    displayFileId: primaryFile.id,
    size: files.reduce((total, file) => total + Math.max(0, file.size), 0),
    title: item.title,
    number: item.number,
    actors: safeActors(item.actorsJson),
    crawlerDataJson: item.crawlerDataJson,
    thumbnailPath: thumbnail?.uri ?? null,
    thumbnailRootId: thumbnail?.rootId ?? null,
    createdAt: item.createdAt,
    lastRefreshedAt: item.lastRefreshedAt,
    hiddenFromRecentAt: item.hiddenFromRecentAt,
    files,
    assets,
  };
};

const NAME_COLLATOR = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

const compareNameKey = (
  left: { value: string; id: string },
  right: { value: string; id: string },
  direction: 1 | -1,
): number => {
  const primary = NAME_COLLATOR.compare(left.value, right.value);
  if (primary !== 0) return primary * direction;
  if (left.id === right.id) return 0;
  return (left.id < right.id ? -1 : 1) * direction;
};

const NUMBER_SORT_KEY = sql<string>`coalesce(
  nullif(trim(${libraryItems.number}), ''),
  nullif(trim(${libraryItems.mediaIdentity}), ''),
  ''
)`;

const TITLE_SORT_KEY = sql<string>`coalesce(
  nullif(trim(CASE WHEN json_valid(${libraryItems.crawlerDataJson}) THEN json_extract(${libraryItems.crawlerDataJson}, '$.title_zh') END), ''),
  nullif(trim(${libraryItems.title}), ''),
  nullif(trim(${libraryItems.number}), ''),
  ''
)`;

const isRemoteAssetUri = (value: string): boolean => /^https?:\/\//iu.test(value.trim());

export class LibraryRepository {
  /** Number and title order needs the zh-CN collator, so the whole filtered list is sorted once and paged from here. */
  private sortedNames: { view: string; changes: number; keys: Array<{ id: string; value: string }> } | null = null;

  constructor(private readonly database: PersistenceDatabase) {}

  get revision(): number {
    return this.database.libraryRevision();
  }

  entryRevision(id: string): number {
    return this.database.libraryRevision(id);
  }

  publicationRoots() {
    return this.database.db.select({ id: mediaRoots.id, hostPath: mediaRoots.hostPath }).from(mediaRoots).all();
  }

  publicationSnapshot(query: { paths?: readonly string[]; kind?: string; includeOwners?: boolean }) {
    const roots = this.database.db.select().from(mediaRoots).all();
    const candidates = [...new Set(query.paths ?? [])].flatMap((value) => this.pathCandidates(value, roots));
    const locations = sql`SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]')
      FROM json_each(${JSON.stringify(candidates.map((ref) => [ref.rootId, ref.rootRelativePath]))})`;
    const fileWhere = sql`(${libraryItemFiles.rootId}, ${libraryItemFiles.rootRelativePath}) IN (${locations})`;
    const assetWhere =
      or(
        query.kind ? and(eq(libraryItemAssets.kind, query.kind), eq(libraryItemAssets.published, true)) : undefined,
        sql`(${libraryItemAssets.rootId}, ${libraryItemAssets.relativePath}) IN (${locations})`,
      ) ?? sql`0`;
    const owners = query.includeOwners
      ? [
          ...new Set(
            [
              ...this.database.db.select({ id: libraryItemFiles.itemId }).from(libraryItemFiles).where(fileWhere).all(),
              ...this.database.db
                .select({ id: libraryItemAssets.itemId })
                .from(libraryItemAssets)
                .where(assetWhere)
                .all(),
            ].map((row) => row.id),
          ),
        ]
      : [];
    return {
      files: this.database.db
        .select({
          fileId: libraryItemFiles.id,
          itemId: libraryItemFiles.itemId,
          mediaIdentity: libraryItems.mediaIdentity,
          size: libraryItemFiles.size,
          rootId: libraryItemFiles.rootId,
          relativePath: libraryItemFiles.rootRelativePath,
        })
        .from(libraryItemFiles)
        .innerJoin(libraryItems, eq(libraryItems.id, libraryItemFiles.itemId))
        .where(owners.length ? or(fileWhere, inArray(libraryItemFiles.itemId, owners)) : fileWhere)
        .all(),
      assets: this.database.db
        .select()
        .from(libraryItemAssets)
        .where(owners.length ? or(assetWhere, inArray(libraryItemAssets.itemId, owners)) : assetWhere)
        .all()
        .flatMap((asset) =>
          asset.rootId && asset.relativePath
            ? [
                {
                  id: asset.id,
                  itemId: asset.itemId,
                  fileId: asset.fileId,
                  kind: asset.kind,
                  rootId: asset.rootId,
                  relativePath: asset.relativePath,
                  published: asset.published,
                },
              ]
            : [],
        ),
    };
  }

  countCreatedSince(since: Date): number {
    return (
      this.database.db
        .select({ count: sql<number>`count(*)` })
        .from(libraryItems)
        .where(sql`${libraryItems.createdAt} >= ${since.getTime()}`)
        .get()?.count ?? 0
    );
  }

  /** The identity of the library file each placed link plays, by the link's own identity. */
  linkedIdentities(): Map<string, string> {
    return new Map(
      this.database.db
        .select({
          hostPath: mediaRoots.hostPath,
          realPath: mediaRoots.realPath,
          relativePath: libraryItemAssets.relativePath,
          identity: libraryItemFiles.entryIdentity,
        })
        .from(libraryItemAssets)
        .innerJoin(libraryItemFiles, eq(libraryItemFiles.id, libraryItemAssets.fileId))
        .innerJoin(mediaRoots, eq(mediaRoots.id, libraryItemAssets.rootId))
        .where(eq(libraryItemAssets.kind, "link"))
        .all()
        .flatMap(({ hostPath, realPath, relativePath, identity }) =>
          relativePath && identity
            ? [[filesystemPathKey(path.resolve(realPath ?? hostPath, relativePath)), identity] as const]
            : [],
        ),
    );
  }

  /** Entry identities among `identities` that a library file is, or was hardlinked or copied from. */
  knownMediaIdentities(identities: readonly string[]): Set<string> {
    if (!identities.length) return new Set();
    const values = JSON.stringify(identities);
    return new Set(
      this.database.sqlite
        .prepare<[string, string], { identity: string }>(`
          SELECT entry_identity AS identity FROM library_item_files WHERE entry_identity IN (SELECT value FROM json_each(?))
          UNION
          SELECT retained_source_identity AS identity FROM library_item_files
          WHERE retained_source_identity IN (SELECT value FROM json_each(?))
        `)
        .all(values, values)
        .map((row) => row.identity),
    );
  }

  existingVersionCounts(library: { sourcePath: string; outputPath: string }, numbers: readonly string[]) {
    const wanted = [...new Set(numbers.map((number) => number.trim().toUpperCase()).filter(Boolean))];
    const counts = new Map<string, number>();
    if (!wanted.length) return counts;
    const scope = pathPrefixCondition(
      [library.sourcePath, library.outputPath].filter(Boolean),
      sql`${libraryItems.id}`,
    );
    const rows = this.database.db.all<{ number: string; versions: number }>(sql`
      SELECT upper(trim(${libraryItems.number})) AS number, count(*) AS versions
      FROM ${libraryItems} JOIN ${libraryItemFiles} ON ${libraryItemFiles.itemId} = ${libraryItems.id}
      WHERE upper(trim(${libraryItems.number})) IN (SELECT value FROM json_each(${JSON.stringify(wanted)}))
        AND ${scope}
      GROUP BY ${libraryItems.id} HAVING count(${libraryItemFiles.partNumber}) = 0
    `);
    for (const row of rows) counts.set(row.number, (counts.get(row.number) ?? 0) + row.versions);
    return counts;
  }

  /** Every file and asset of the movies owning any of `entryIdentities`, or of all movies without them. */
  inventoryOwnership(entryIdentities?: readonly string[]) {
    if (entryIdentities?.length === 0) return [];
    const identities = entryIdentities ? JSON.stringify(entryIdentities) : null;
    return this.database.sqlite
      .prepare<
        [string | null, string | null],
        {
          rootId: string;
          relativePath: string;
          movieId: string;
          fileId: string | null;
          kind: string;
          published: number;
        }
      >(`
      WITH selected AS (SELECT DISTINCT item_id FROM library_item_files
        WHERE ? IS NULL OR entry_identity IN (SELECT value FROM json_each(?)))
      SELECT root_id AS rootId, root_relative_path AS relativePath, item_id AS movieId, id AS fileId, 'video' AS kind, 1 AS published
      FROM library_item_files WHERE item_id IN (SELECT item_id FROM selected)
      UNION ALL
      SELECT root_id AS rootId, relative_path AS relativePath, item_id AS movieId, file_id AS fileId, kind, published
      FROM library_item_assets WHERE item_id IN (SELECT item_id FROM selected) AND root_id IS NOT NULL AND relative_path IS NOT NULL
    `)
      .all(identities, identities);
  }

  writeEntry(movie: LibraryMovieInput, files: readonly LibraryFileInput[]): string {
    return this.database.sqlite.transaction(() => writeLibraryRows(this.database, movie, files))();
  }

  async upsertEntry(input: UpsertLibraryEntryInput): Promise<LibraryEntryRecord> {
    const movie = { ...input.movie, id: input.movie.id ?? randomUUID() };
    const files = input.files.map((file) => ({ ...file, fileId: file.fileId ?? randomUUID() }));
    const transaction = this.database.sqlite.transaction(() => writeLibraryRows(this.database, movie, files));
    const id = transaction();
    return await this.getEntryById(id);
  }

  async touchEntry(id: string, refreshedAt = new Date()): Promise<LibraryEntryRecord> {
    this.database.db.update(libraryItems).set({ lastRefreshedAt: refreshedAt }).where(eq(libraryItems.id, id)).run();
    this.database.libraryChanged(id);
    return await this.getEntryById(id);
  }

  async hideFromRecent(id: string, hiddenAt = new Date()): Promise<LibraryEntryRecord> {
    await this.getLibraryItem(id);
    this.database.db.update(libraryItems).set({ hiddenFromRecentAt: hiddenAt }).where(eq(libraryItems.id, id)).run();
    this.database.libraryChanged(id);
    return await this.getEntryById(id);
  }

  relinkFile(input: {
    fileId: string;
    entryIdentity?: string;
    rootId: string;
    rootRelativePath: string;
    size?: number;
    modifiedAt?: Date | null;
    resolution: string | null;
  }): void {
    const file = this.database.db.select().from(libraryItemFiles).where(eq(libraryItemFiles.id, input.fileId)).get();
    if (!file) throw new NotFoundError(`Library file not found: ${input.fileId}`);
    const root = this.database.db.select().from(mediaRoots).where(eq(mediaRoots.id, input.rootId)).get();
    if (!root) throw new Error(`Media root not found: ${input.rootId}`);
    const targetPaths = [root.hostPath, root.realPath]
      .filter((value): value is string => Boolean(value))
      .map((base) => path.resolve(base, input.rootRelativePath));
    if (this.publicationSnapshot({ paths: targetPaths }).files.some((match) => match.fileId !== file.id)) {
      throw new Error(`Library path already belongs to another file: ${input.rootId}:${input.rootRelativePath}`);
    }
    const directory = path.posix.dirname(input.rootRelativePath);
    const now = new Date();
    this.database.db
      .update(libraryItemFiles)
      .set({
        rootId: input.rootId,
        rootRelativePath: input.rootRelativePath,
        entryIdentity:
          input.entryIdentity ??
          filesystemPathKey(path.resolve(root.realPath ?? root.hostPath, input.rootRelativePath)),
        fileName: path.posix.basename(input.rootRelativePath),
        directory: directory === "." ? "" : directory,
        size: input.size ?? 0,
        modifiedAt: input.modifiedAt ?? null,
        resolution: input.resolution,
        lastKnownPath: input.rootRelativePath,
        updatedAt: now,
      })
      .where(eq(libraryItemFiles.id, file.id))
      .run();
    this.database.libraryChanged(file.itemId);
  }

  async getEntryByFileId(fileId: string): Promise<LibraryEntryRecord> {
    const file = this.database.db.select().from(libraryItemFiles).where(eq(libraryItemFiles.id, fileId)).get();
    if (!file) throw new NotFoundError(`Library file not found: ${fileId}`);
    return this.getEntryById(file.itemId);
  }

  removeFile(fileId: string): void {
    const file = this.database.db.select().from(libraryItemFiles).where(eq(libraryItemFiles.id, fileId)).get();
    if (!file) throw new NotFoundError(`Library file not found: ${fileId}`);
    this.database.sqlite.transaction(() => removeLibraryFile(this.database, file))();
  }

  /** An id already gone is the state the caller asked for, so a stale selection still removes the rest. */
  deleteEntries(ids: readonly string[]): void {
    this.database.sqlite.transaction(() => {
      for (const id of ids) {
        this.database.db.delete(libraryItemAssets).where(eq(libraryItemAssets.itemId, id)).run();
        this.database.db.delete(libraryItemFiles).where(eq(libraryItemFiles.itemId, id)).run();
        this.database.db.delete(libraryItems).where(eq(libraryItems.id, id)).run();
      }
    })();
    this.database.libraryChanged(...ids);
  }

  async getEntry(rootId: string, rootRelativePath: string): Promise<LibraryEntryRecord> {
    const row = this.database.db
      .select()
      .from(libraryItemFiles)
      .where(
        and(
          eq(libraryItemFiles.rootId, rootId),
          or(
            eq(libraryItemFiles.rootRelativePath, rootRelativePath),
            eq(libraryItemFiles.lastKnownPath, rootRelativePath),
          ),
        ),
      )
      .limit(1)
      .get();
    if (!row) {
      throw new NotFoundError(`Library entry not found: ${rootId}:${rootRelativePath}`);
    }
    return await this.getEntryById(row.itemId);
  }

  async getEntryById(id: string): Promise<LibraryEntryRecord> {
    const item = this.database.db.select().from(libraryItems).where(eq(libraryItems.id, id)).get();
    if (!item) {
      const file = this.database.db.select().from(libraryItemFiles).where(eq(libraryItemFiles.id, id)).get();
      if (file) {
        const entry = await this.getEntryById(file.itemId);
        return {
          ...entry,
          files: [...entry.files.filter((f) => f.id === file.id), ...entry.files.filter((f) => f.id !== file.id)],
        };
      }
      throw new NotFoundError(`Library entry not found: ${id}`);
    }
    const [files, assets] = await Promise.all([this.listFilesForItems([id]), this.listAssetsForItems([id])]);
    return toLibraryEntryRecord(item, files.get(id) ?? [], assets.get(id) ?? []);
  }

  async getEntriesByIds(ids: string[]): Promise<LibraryEntryRecord[]> {
    const normalizedIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
    if (normalizedIds.length === 0) {
      return [];
    }
    const items = this.database.db.select().from(libraryItems).where(inArray(libraryItems.id, normalizedIds)).all();
    const [filesByItem, assetsByItem] = await Promise.all([
      this.listFilesForItems(normalizedIds),
      this.listAssetsForItems(normalizedIds),
    ]);
    const itemMap = new Map(items.map((item) => [item.id, item]));
    return normalizedIds.flatMap((id) => {
      const item = itemMap.get(id);
      return item ? [toLibraryEntryRecord(item, filesByItem.get(id) ?? [], assetsByItem.get(id) ?? [])] : [];
    });
  }

  /** Keyed by the asked file ids; files no longer in the library are left out. */
  async getEntriesByFileIds(fileIds: readonly string[]): Promise<Map<string, LibraryEntryRecord>> {
    const files = this.database.db
      .select({ id: libraryItemFiles.id, itemId: libraryItemFiles.itemId })
      .from(libraryItemFiles)
      .where(inArray(libraryItemFiles.id, [...fileIds]))
      .all();
    const entries = new Map(
      (await this.getEntriesByIds(files.map((file) => file.itemId))).map((entry) => [entry.id, entry]),
    );
    return new Map(
      files.flatMap((file) => {
        const entry = entries.get(file.itemId);
        return entry ? [[file.id, entry] as const] : [];
      }),
    );
  }

  async getAvailabilityEntriesByIds(ids: string[]): Promise<LibraryAvailabilityEntryRecord[]> {
    const normalizedIds = [...new Set(ids.map((id) => id.trim()).filter(Boolean))];
    if (normalizedIds.length === 0) {
      return [];
    }
    const rows = this.database.db
      .select({ id: libraryItems.id })
      .from(libraryItems)
      .where(inArray(libraryItems.id, normalizedIds))
      .all();
    const filesByItem = await this.listFilesForItems(normalizedIds);
    const rowById = new Map(rows.map((row) => [row.id, row]));
    return normalizedIds.flatMap((id) => {
      const row = rowById.get(id);
      if (!row) return [];
      const files = filesByItem.get(row.id) ?? [];
      return files.length ? [{ id: row.id, files }] : [];
    });
  }

  async listEntries(): Promise<LibraryEntryRecord[]> {
    const items = this.database.db.select().from(libraryItems).orderBy(desc(libraryItems.createdAt)).all();
    const ids = items.map((item) => item.id);
    const [filesByItem, assetsByItem] = await Promise.all([this.listFilesForItems(ids), this.listAssetsForItems(ids)]);
    return items.map((item) =>
      toLibraryEntryRecord(item, filesByItem.get(item.id) ?? [], assetsByItem.get(item.id) ?? []),
    );
  }

  listFilesForCheck(library: { sourcePath: string; outputPath: string }) {
    return this.database.db
      .select({
        movieId: libraryItemFiles.itemId,
        fileId: libraryItemFiles.id,
        linkId: libraryItemAssets.id,
        published: libraryItemAssets.published,
        rootId: libraryItemFiles.rootId,
        relativePath: libraryItemFiles.rootRelativePath,
        linkRootId: libraryItemAssets.rootId,
        linkPath: libraryItemAssets.relativePath,
      })
      .from(libraryItemFiles)
      .leftJoin(
        libraryItemAssets,
        and(eq(libraryItemAssets.fileId, libraryItemFiles.id), eq(libraryItemAssets.kind, "link")),
      )
      .where(
        pathPrefixCondition([library.sourcePath, library.outputPath].filter(Boolean), sql`${libraryItemFiles.itemId}`),
      )
      .all();
  }

  /** Every numbered video at the path a media server plays it through: its link where it has one, else the file. */
  listPlayedFiles() {
    return this.database.db
      .select({
        movieId: libraryItemFiles.itemId,
        number: sql<string>`${libraryItems.number}`,
        partNumber: libraryItemFiles.partNumber,
        rootId: sql<string>`coalesce(${libraryItemAssets.rootId}, ${libraryItemFiles.rootId})`,
        relativePath: sql<string>`coalesce(${libraryItemAssets.relativePath}, ${libraryItemFiles.rootRelativePath})`,
      })
      .from(libraryItemFiles)
      .innerJoin(libraryItems, eq(libraryItems.id, libraryItemFiles.itemId))
      .leftJoin(
        libraryItemAssets,
        and(eq(libraryItemAssets.fileId, libraryItemFiles.id), eq(libraryItemAssets.kind, "link")),
      )
      .where(isNotNull(libraryItems.number))
      .all();
  }

  /**
   * Raw crawler payloads only — no file/asset joins and no record mapping. For callers that need a
   * single field out of every entry, this avoids the per-entry work a full listing would do.
   */
  async listCrawlerDataJson(): Promise<string[]> {
    return this.database.db
      .select({ crawlerDataJson: libraryItems.crawlerDataJson })
      .from(libraryItems)
      .where(isNotNull(libraryItems.crawlerDataJson))
      .all()
      .map((row) => row.crawlerDataJson)
      .filter((value): value is string => value !== null);
  }

  async listEntriesPage(input: ListLibraryEntriesInput): Promise<LibraryEntriesPage> {
    const limit = Math.max(1, Math.trunc(input.limit));
    const sortBy = input.sortBy ?? "createdAt";
    const sortOrder = input.sortOrder ?? "desc";
    if (input.cursor && (input.cursor.sortBy !== sortBy || input.cursor.sortOrder !== sortOrder)) {
      throw new Error("Invalid library page cursor");
    }
    const baseWhere = buildLibraryListWhere(input);
    let pageItems: LibraryItemRow[];
    let hasMore: boolean;
    let nextCursor: LibraryEntriesCursor | null = null;

    if (sortBy === "createdAt") {
      const cursor = input.cursor?.sortBy === "createdAt" ? input.cursor : undefined;
      const cursorWhere = cursor
        ? sortOrder === "asc"
          ? sql`(${libraryItems.createdAt} > ${cursor.createdAt} OR (${libraryItems.createdAt} = ${cursor.createdAt} AND ${libraryItems.id} > ${cursor.id}))`
          : sql`(${libraryItems.createdAt} < ${cursor.createdAt} OR (${libraryItems.createdAt} = ${cursor.createdAt} AND ${libraryItems.id} < ${cursor.id}))`
        : undefined;
      const items = this.database.db
        .select()
        .from(libraryItems)
        .where(and(baseWhere, cursorWhere))
        .orderBy(
          ...(sortOrder === "asc"
            ? [asc(libraryItems.createdAt), asc(libraryItems.id)]
            : [desc(libraryItems.createdAt), desc(libraryItems.id)]),
        )
        .limit(limit + 1)
        .all();
      hasMore = items.length > limit;
      pageItems = hasMore ? items.slice(0, limit) : items;
      const lastItem = pageItems.at(-1);
      if (hasMore && lastItem) {
        nextCursor = { sortBy: "createdAt", sortOrder, createdAt: lastItem.createdAt.getTime(), id: lastItem.id };
      }
    } else {
      const direction: 1 | -1 = sortOrder === "asc" ? 1 : -1;
      const cursor = input.cursor && input.cursor.sortBy !== "createdAt" ? input.cursor : undefined;
      const view = JSON.stringify({ ...input, cursor: undefined, limit: undefined, sortBy, sortOrder });
      // Filters reach into files and roots, so any write on this connection, the only one the database lease
      // allows, invalidates the order.
      const changes = this.database.sqlite.prepare("SELECT total_changes()").pluck().get() as number;
      if (this.sortedNames?.view !== view || this.sortedNames.changes !== changes) {
        const keys = this.database.db
          .select({ id: libraryItems.id, value: sortBy === "number" ? NUMBER_SORT_KEY : TITLE_SORT_KEY })
          .from(libraryItems)
          .where(baseWhere)
          .all()
          .sort((left, right) => compareNameKey(left, right, direction));
        this.sortedNames = { view, changes, keys };
      }
      const { keys } = this.sortedNames;
      let start = 0;
      if (cursor) {
        let end = keys.length;
        while (start < end) {
          const middle = (start + end) >>> 1;
          if (compareNameKey(keys[middle], cursor, direction) > 0) end = middle;
          else start = middle + 1;
        }
      }
      hasMore = keys.length - start > limit;
      const pageKeys = keys.slice(start, start + limit);
      const pageIds = pageKeys.map((row) => row.id);
      const itemMap = new Map(
        (pageIds.length
          ? this.database.db.select().from(libraryItems).where(inArray(libraryItems.id, pageIds)).all()
          : []
        ).map((item) => [item.id, item]),
      );
      pageItems = pageIds.flatMap((id) => {
        const item = itemMap.get(id);
        return item ? [item] : [];
      });
      const lastKey = pageKeys.at(-1);
      if (hasMore && lastKey) {
        nextCursor = { sortBy, sortOrder, value: lastKey.value, id: lastKey.id };
      }
    }

    const ids = pageItems.map((item) => item.id);
    const [filesByItem, assetsByItem] = await Promise.all([this.listFilesForItems(ids), this.listAssetsForItems(ids)]);
    const entries = pageItems.map((item) =>
      toLibraryEntryRecord(item, filesByItem.get(item.id) ?? [], assetsByItem.get(item.id) ?? []),
    );
    const totals = this.database.db
      .select({
        fileCount: sql<number>`count(${libraryItemFiles.id})`,
        totalBytes: sql<number>`coalesce(sum(${libraryItemFiles.size}), 0)`,
      })
      .from(libraryItems)
      .innerJoin(libraryItemFiles, eq(libraryItemFiles.itemId, libraryItems.id))
      .where(baseWhere)
      .get();
    if (!totals) throw new Error("Library aggregate query returned no row");

    return {
      entries,
      hasMore,
      nextCursor,
      ...totals,
      total: this.getListCount(baseWhere),
    };
  }

  /** Health counts and the most common actors, studios and tags among the movies a filter selects. */
  summary(filter: Pick<LibraryEntryFilter, "pathPrefixes" | "disabledResources">, facetLimit = 30): LibrarySummary {
    const scope = buildLibraryListWhere(filter) ?? sql`1`;
    const resources = LIBRARY_HEALTH_ISSUES.filter(
      (issue): issue is Exclude<LibraryHealthIssue, "duplicate"> =>
        issue !== "duplicate" && !filter.disabledResources?.includes(issue),
    );
    const issueColumns = sql.join(
      [
        ...LIBRARY_HEALTH_ISSUES.map(
          (issue) => sql`count(*) FILTER (WHERE ${healthCondition(issue, filter)}) AS ${sql.identifier(issue)}`,
        ),
        ...resources.map(
          (issue) =>
            sql`count(${libraryItems.crawlerDataJson}) FILTER (WHERE ${HEALTH_CONDITIONS[issue]}) AS ${sql.identifier(`raw_${issue}`)}`,
        ),
      ],
      sql`, `,
    );
    const counts = this.database.db.get<Record<string, number>>(
      sql`SELECT count(*) AS total, count(${libraryItems.crawlerDataJson}) AS resourceTotal, ${issueColumns},
        count(*) FILTER (WHERE ${MULTI_VERSION}) AS multiVersion,
        count(*) FILTER (WHERE ${healthIgnoredCondition(filter)}) AS ignored
        FROM library_items WHERE ${scope}`,
    );
    const jsonFacet = (values: SQL): LibraryFacetCount[] =>
      this.database.db.all<LibraryFacetCount>(
        sql`SELECT facet.value AS name, count(*) AS count FROM library_items, json_each(${values}) AS facet
          WHERE ${scope} AND facet.value <> '' GROUP BY facet.value ORDER BY count(*) DESC, facet.value LIMIT ${facetLimit}`,
      );
    return {
      total: counts.total,
      multiVersion: counts.multiVersion,
      resourceTotal: counts.resourceTotal,
      missing: Object.fromEntries(resources.map((issue) => [issue, counts[`raw_${issue}`]])),
      issues: Object.fromEntries(
        LIBRARY_HEALTH_ISSUES.map((issue) => [issue, counts[issue]]),
      ) as LibrarySummary["issues"],
      ignored: counts.ignored,
      facets: {
        actors: jsonFacet(sql`${libraryItems.actorsJson}`),
        studios: this.database.db.all<LibraryFacetCount>(
          sql`SELECT ${STUDIO} AS name, count(*) AS count FROM library_items
            WHERE ${scope} AND ${STUDIO} <> '' GROUP BY ${STUDIO} ORDER BY count(*) DESC, ${STUDIO} LIMIT ${facetLimit}`,
        ),
        tags: jsonFacet(sql`json_extract(${libraryItems.crawlerDataJson}, '$.genres')`),
      },
    };
  }

  /**
   * Every text value a crawler field holds across the movies the filter lists, each entry of a list field on its own,
   * with how many movies hold it, most common first.
   */
  crawlerFieldValueCounts(filter: LibraryEntryFilter, field: string): LibraryFacetCount[] {
    return this.database.db.all<LibraryFacetCount>(
      sql`SELECT field.value AS name, count(DISTINCT ${libraryItems.id}) AS count
        FROM library_items, json_each(${libraryItems.crawlerDataJson}, ${`$.${field}`}) AS field
        WHERE ${buildLibraryListWhere(filter) ?? sql`1`} AND field.type = 'text' AND field.value <> ''
        GROUP BY field.value ORDER BY 2 DESC, 1`,
    );
  }

  /** The movies a crawler field of which holds any of `values` exactly. */
  idsWithCrawlerFieldValues(field: string, values: readonly string[]): string[] {
    if (!values.length) return [];
    return this.database.db
      .all<{ id: string }>(
        sql`SELECT DISTINCT ${libraryItems.id} AS id
          FROM library_items, json_each(${libraryItems.crawlerDataJson}, ${`$.${field}`}) AS field
          WHERE ${buildLibraryListWhere({}) ?? sql`1`} AND field.type = 'text'
          AND field.value IN (${sql.join(
            values.map((value) => sql`${value}`),
            sql`, `,
          )})`,
      )
      .map((row) => row.id);
  }

  actorNames(): string[] {
    return this.database.db
      .all<{ name: string }>(
        sql`SELECT DISTINCT actor.value AS name FROM library_items, json_each(${libraryItems.actorsJson}) AS actor`,
      )
      .map((actor) => actor.name);
  }

  /** Where the movies listing any of `names` come from, and the actor photos kept beside them, newest movie first. */
  actorRecord(names: readonly string[]) {
    const appearsIn = sql`EXISTS (SELECT 1 FROM json_each(${libraryItems.actorsJson})
      WHERE value IN (SELECT value FROM json_each(${JSON.stringify(names)})))`;
    return {
      origins: this.database.db.all<{ website: string | null; studio: string | null; publisher: string | null }>(
        sql`SELECT DISTINCT json_extract(${libraryItems.crawlerDataJson}, '$.website') AS website, ${STUDIO} AS studio,
          json_extract(${libraryItems.crawlerDataJson}, '$.publisher') AS publisher
          FROM library_items WHERE ${appearsIn}`,
      ),
      photoPaths: this.database.db
        .select({ hostPath: mediaRoots.hostPath, relativePath: sql<string>`${libraryItemAssets.relativePath}` })
        .from(libraryItemAssets)
        .innerJoin(libraryItems, eq(libraryItems.id, libraryItemAssets.itemId))
        .innerJoin(mediaRoots, eq(mediaRoots.id, libraryItemAssets.rootId))
        .where(and(eq(libraryItemAssets.kind, "actor"), appearsIn))
        .orderBy(desc(libraryItems.createdAt))
        .all()
        .map((photo) => path.join(photo.hostPath, photo.relativePath)),
    };
  }

  /** One file of every movie the filter lists, which is enough to name the movie. */
  refsMatching(filter: LibraryEntryFilter): Array<{ rootId: string; relativePath: string }> {
    return this.database.db.all(
      sql`SELECT root_id AS rootId, root_relative_path AS relativePath, min(id) FROM library_item_files
        WHERE item_id IN (SELECT ${libraryItems.id} FROM library_items WHERE ${buildLibraryListWhere(filter) ?? sql`1`})
        GROUP BY item_id`,
    );
  }

  /** Stops counting `filter.health` for every movie the filter lists. */
  ignoreHealth(filter: LibraryEntryFilter & { health: LibraryHealthIssue }): void {
    this.database.db.run(
      sql`INSERT OR IGNORE INTO library_health_ignores (item_id, issue)
        SELECT ${libraryItems.id}, ${filter.health} FROM library_items WHERE ${buildLibraryListWhere(filter)}`,
    );
    this.database.libraryChanged();
  }

  /** Counts every issue again for the ignored movies the filter lists. */
  restoreIgnored(filter: Omit<LibraryEntryFilter, "health" | "healthIgnored">): void {
    this.database.db.run(
      sql`DELETE FROM library_health_ignores WHERE item_id IN (
        SELECT ${libraryItems.id} FROM library_items WHERE ${buildLibraryListWhere({ ...filter, healthIgnored: true })}
      )`,
    );
    this.database.libraryChanged();
  }

  async getOverviewSummary(recentLimit: number): Promise<LibraryOverviewSummary> {
    const baseWhere = buildLibraryListWhere({});
    const aggregate = this.database.db
      .select({
        fileCount: sql<number>`count(${libraryItemFiles.id})`,
        totalBytes: sql<number>`coalesce(sum(${libraryItemFiles.size}), 0)`,
        latestEntryTimestamp: sql<Date | null>`max(${libraryItems.createdAt})`,
      })
      .from(libraryItems)
      .innerJoin(libraryItemFiles, eq(libraryItemFiles.itemId, libraryItems.id))
      .where(baseWhere)
      .get();
    const items = this.database.db
      .select()
      .from(libraryItems)
      .where(and(baseWhere, sql`${libraryItems.hiddenFromRecentAt} IS NULL`))
      .orderBy(desc(libraryItems.createdAt), desc(libraryItems.id))
      .limit(Math.max(1, Math.trunc(recentLimit)))
      .all();
    const itemIds = items.map((item) => item.id);
    const [filesByItem, assetsByItem] = await Promise.all([
      this.listFilesForItems(itemIds),
      this.listAssetsForItems(itemIds),
    ]);
    return {
      fileCount: Number(aggregate?.fileCount ?? 0),
      totalBytes: Number(aggregate?.totalBytes ?? 0),
      latestEntryTimestamp: aggregate?.latestEntryTimestamp ?? null,
      recentEntries: items.flatMap((item) => {
        const files = filesByItem.get(item.id) ?? [];
        const representativeFile = selectRepresentativeFile(files);
        const assets = assetsByItem.get(item.id) ?? [];
        const thumbnail =
          assets.find((asset) => asset.kind === "poster" && !isRemoteAssetUri(asset.uri)) ??
          assets.find((asset) => asset.kind === "thumb" && !isRemoteAssetUri(asset.uri)) ??
          assets.find((asset) => asset.kind === "poster" || asset.kind === "thumb");
        return representativeFile
          ? [
              {
                id: item.id,
                rootId: representativeFile.rootId,
                rootRelativePath: representativeFile.rootRelativePath,
                fileName: representativeFile.fileName,
                size: files.reduce((total, file) => total + Math.max(0, file.size), 0),
                number: item.number,
                title: item.title,
                actors: safeActors(item.actorsJson),
                thumbnailPath: thumbnail?.uri ?? null,
                thumbnailRootId: thumbnail?.rootId ?? null,
                lastKnownPath: representativeFile.lastKnownPath,
                createdAt: item.createdAt,
                lastRefreshedAt: item.lastRefreshedAt,
                hiddenFromRecentAt: item.hiddenFromRecentAt,
              },
            ]
          : [];
      }),
    };
  }

  private pathCandidates(
    absolutePath: string,
    roots = this.database.db.select().from(mediaRoots).all(),
  ): RootPathCandidate[] {
    const resolvedPath = path.resolve(absolutePath);
    const seen = new Set<string>();
    return roots
      .flatMap((root): RootPathCandidate[] =>
        [...new Set([root.hostPath, root.realPath].filter((value): value is string => Boolean(value)))].flatMap(
          (base): RootPathCandidate[] => {
            const resolvedRootPath = path.resolve(base);
            const relative = path.relative(resolvedRootPath, resolvedPath);
            if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
              return [];
            }
            const rootRelativePath = relative.replace(/\\/gu, "/");
            const key = `${root.id}\0${rootRelativePath}`;
            if (seen.has(key)) return [];
            seen.add(key);
            return [{ hostPath: resolvedRootPath, rootId: root.id, rootRelativePath }];
          },
        ),
      )
      .sort((left, right) => right.hostPath.length - left.hostPath.length || left.rootId.localeCompare(right.rootId));
  }

  private async getLibraryItem(id: string): Promise<LibraryItemRow> {
    const row = this.database.db.select().from(libraryItems).where(eq(libraryItems.id, id)).limit(1).get();
    if (!row) {
      throw new NotFoundError(`Library entry not found: ${id}`);
    }
    return row;
  }

  private async listFilesForItems(ids: string[]): Promise<Map<string, LibraryItemFileRecord[]>> {
    const rows =
      ids.length > 0
        ? this.database.db
            .select()
            .from(libraryItemFiles)
            .where(inArray(libraryItemFiles.itemId, ids))
            .orderBy(asc(libraryItemFiles.partNumber), asc(libraryItemFiles.createdAt), asc(libraryItemFiles.id))
            .all()
        : [];
    return groupByItem(rows.map(toLibraryItemFileRecord));
  }

  private async listAssetsForItems(ids: string[]): Promise<Map<string, LibraryItemAssetRecord[]>> {
    const rows =
      ids.length > 0
        ? this.database.db
            .select()
            .from(libraryItemAssets)
            .where(inArray(libraryItemAssets.itemId, ids))
            .orderBy(libraryItemAssets.kind)
            .all()
        : [];
    return groupByItem(rows.map(toLibraryItemAssetRecord));
  }

  private getListCount(baseWhere: SQL | undefined): number {
    return Number(
      this.database.db.select({ count: sql<number>`count(*)` }).from(libraryItems).where(baseWhere).get()?.count ?? 0,
    );
  }
}

const STUDIO = sql`json_extract(${libraryItems.crawlerDataJson}, '$.studio')`;

const hasLocalAsset = (kind: string): SQL =>
  sql`EXISTS (SELECT 1 FROM library_item_assets AS asset WHERE asset.item_id = ${libraryItems.id} AND asset.kind = ${kind} AND asset.root_id IS NOT NULL)`;

// One definition per issue serves the listing filter and the summary counts, so they cannot disagree.
const HEALTH_CONDITIONS: Record<Exclude<LibraryHealthIssue, "duplicate">, SQL> = {
  missingPoster: sql`NOT ${hasLocalAsset("poster")}`,
  missingBackdrop: sql`NOT ${hasLocalAsset("fanart")}`,
  noNfo: sql`NOT ${hasLocalAsset("nfo")}`,
  missingSynopsis: sql`coalesce(
    nullif(trim(json_extract(${libraryItems.crawlerDataJson}, '$.plot_zh')), ''),
    nullif(trim(json_extract(${libraryItems.crawlerDataJson}, '$.plot')), '')
  ) IS NULL`,
};

const pathPrefixCondition = (prefixes: readonly string[], itemId: SQL): SQL => {
  const matches = prefixes.map((prefix) => {
    const pattern = `${escapeLikePattern(prefix.replaceAll("\\", "/").replace(/\/+$/u, "").toLowerCase())}/%`;
    return sql`lower(rtrim(replace(prefix_root.host_path, '\\', '/'), '/') || '/' || prefix_file.root_relative_path) LIKE ${pattern} ESCAPE '\\'`;
  });
  return sql`EXISTS (
    SELECT 1
    FROM library_item_files AS prefix_file
    INNER JOIN media_roots AS prefix_root ON prefix_root.id = prefix_file.root_id
    WHERE prefix_file.item_id = ${itemId}
      AND (${sql.join(matches.length ? matches : [sql`0`], sql` OR `)})
  )`;
};

const unresolvedCondition = (
  issue: LibraryHealthIssue,
  filter: Pick<LibraryEntryFilter, "disabledResources" | "pathPrefixes">,
): SQL => {
  if (issue !== "duplicate" && filter.disabledResources?.includes(issue)) return sql`0`;
  // A video copied as-is has no metadata because no site has it, so nothing it lacks is a problem to fix.
  if (issue !== "duplicate") return sql`${libraryItems.crawlerDataJson} IS NOT NULL AND ${HEALTH_CONDITIONS[issue]}`;
  // The same number in another library is a different copy, not a duplicate. The filter keeps this row in scope too.
  const sameScope = filter.pathPrefixes ? sql`AND ${pathPrefixCondition(filter.pathPrefixes, sql`other.id`)}` : sql``;
  return sql`lower(${libraryItems.number}) IN (
    SELECT lower(other.number) FROM library_items AS other WHERE trim(other.number) <> '' ${sameScope}
    GROUP BY 1 HAVING count(*) > 1
  )`;
};

const ignoredCondition = (issue: LibraryHealthIssue): SQL =>
  sql`EXISTS (SELECT 1 FROM library_health_ignores AS health_ignore
    WHERE health_ignore.item_id = ${libraryItems.id} AND health_ignore.issue = ${issue})`;

const healthCondition = (
  issue: LibraryHealthIssue,
  filter: Pick<LibraryEntryFilter, "disabledResources" | "pathPrefixes">,
): SQL => sql`((${unresolvedCondition(issue, filter)}) AND NOT ${ignoredCondition(issue)})`;

// An ignore only shows while its issue still applies, so a movie fixed since then leaves the ignored view.
const healthIgnoredCondition = (filter: Pick<LibraryEntryFilter, "disabledResources" | "pathPrefixes">): SQL =>
  sql`(${sql.join(
    LIBRARY_HEALTH_ISSUES.map((issue) => sql`(${ignoredCondition(issue)} AND (${unresolvedCondition(issue, filter)}))`),
    sql` OR `,
  )})`;

const MULTI_VERSION = sql`${libraryItems.id} IN (
  SELECT item_id FROM library_item_files GROUP BY item_id HAVING count(*) > 1 AND count(part_number) = 0
)`;

const buildLibraryListWhere = (input: LibraryEntryFilter): SQL | undefined => {
  const filters: SQL[] = [];
  if (input.multiVersion) filters.push(MULTI_VERSION);
  if (input.pathPrefixes) filters.push(pathPrefixCondition(input.pathPrefixes, sql`${libraryItems.id}`));
  if (input.health) filters.push(healthCondition(input.health, input));
  if (input.healthIgnored) filters.push(healthIgnoredCondition(input));
  if (input.actor)
    filters.push(sql`EXISTS (SELECT 1 FROM json_each(${libraryItems.actorsJson}) WHERE value = ${input.actor})`);
  if (input.studio) filters.push(sql`${STUDIO} = ${input.studio}`);
  if (input.tag)
    filters.push(
      sql`EXISTS (SELECT 1 FROM json_each(json_extract(${libraryItems.crawlerDataJson}, '$.genres')) WHERE value = ${input.tag})`,
    );
  const rootId = input.rootId?.trim();
  if (rootId) {
    filters.push(
      sql`EXISTS (
        SELECT 1
        FROM library_item_files AS root_file
        LEFT JOIN media_roots AS root ON root.id = root_file.root_id
        WHERE root_file.item_id = ${libraryItems.id}
          AND root_file.root_id = ${rootId}
      )`,
    );
  }

  const query = input.query?.trim().toLowerCase();
  if (query) {
    const pattern = `%${escapeLikePattern(query)}%`;
    // Numbers are typed without their separators as often as with them: start608 finds START-608.
    const compactQuery = query.replace(/[-_\s]/gu, "");
    const numberPattern = compactQuery ? `%${escapeLikePattern(compactQuery)}%` : pattern;
    const escapeClause = sql`ESCAPE '\\'`;
    filters.push(
      sql`(
        lower(coalesce(${libraryItems.title}, '')) LIKE ${pattern} ${escapeClause}
        OR replace(replace(replace(lower(coalesce(${libraryItems.number}, '')), '-', ''), '_', ''), ' ', '')
          LIKE ${numberPattern} ${escapeClause}
        OR lower(coalesce(${libraryItems.mediaIdentity}, '')) LIKE ${pattern} ${escapeClause}
        OR lower(coalesce(${libraryItems.actorsJson}, '')) LIKE ${pattern} ${escapeClause}
        OR EXISTS (
          SELECT 1
          FROM library_item_files AS search_file
          WHERE search_file.item_id = ${libraryItems.id}
            AND (
              lower(search_file.file_name) LIKE ${pattern} ${escapeClause}
              OR lower(search_file.root_relative_path) LIKE ${pattern} ${escapeClause}
            )
        )
        OR EXISTS (
          SELECT 1
          FROM library_item_files AS display_file
          INNER JOIN media_roots AS display_root ON display_root.id = display_file.root_id
          WHERE display_file.item_id = ${libraryItems.id}
            AND lower(display_root.display_name) LIKE ${pattern} ${escapeClause}
        )
      )`,
    );
  }

  return filters.length > 0 ? and(...filters) : undefined;
};

const escapeLikePattern = (value: string): string => value.replaceAll(/[\\%_]/gu, (character) => `\\${character}`);

const groupByItem = <TRecord extends { itemId: string }>(records: TRecord[]): Map<string, TRecord[]> => {
  const grouped = new Map<string, TRecord[]>();
  for (const record of records) {
    const group = grouped.get(record.itemId) ?? [];
    group.push(record);
    grouped.set(record.itemId, group);
  }
  return grouped;
};
