import { randomUUID } from "node:crypto";
import { dirname, relative } from "node:path";
import { filesystemPathKey, type MediaRoot, resolveRootRelativePath, toRootRelativePath } from "@mdcz/media-store";
import type { Configuration } from "@mdcz/shared/config";
import type { RootFileRef } from "@mdcz/shared/mediaRef";
import type { FileInfo, UncensoredChoice } from "@mdcz/shared/types";
import type { ManualScrapeOptions } from "./aggregation";
import type { DirectoryInventory } from "./DirectoryInventory";
import { normalizeTypedNumber } from "./utils/number";

export type MovieOwnership = RootFileRef & { movieId: string; fileId: string | null; kind: string; published: number };
export interface MovieMember {
  source: RootFileRef;
  fileId: string;
  fileInfo: FileInfo;
  entryIdentity: string;
  canonicalDirectory: string;
  /** The library movie it is recorded in or joins. */
  ownerId?: string;
  manualScrape?: ManualScrapeOptions;
  uncensoredChoice?: UncensoredChoice;
  missing: boolean;
  error?: string;
}
export interface MovieGroup<TMember = MovieMember> {
  movieId: string;
  members: TMember[];
  assets: Array<RootFileRef & { fileId: string | null; kind: string; published: boolean }>;
  error?: string;
}

type ResolveRoot = (id: string) => Promise<MediaRoot>;
type MovieMemberInput = RootFileRef & {
  fileId?: string;
  manualScrape?: ManualScrapeOptions;
  uncensoredChoice?: UncensoredChoice;
  /** Replaces the number parsed from the file name. */
  number?: string;
};

const cacheResolveRoot = (resolveRoot: ResolveRoot): ResolveRoot => {
  const roots = new Map<string, Promise<MediaRoot>>();
  return (id) => {
    const pending = roots.get(id) ?? resolveRoot(id);
    roots.set(id, pending);
    return pending;
  };
};

const MAX_LISTED = 5;

const listed = (items: readonly string[], separator: string): string =>
  [...items.slice(0, MAX_LISTED), ...(items.length > MAX_LISTED ? [`+${items.length - MAX_LISTED} more`] : [])].join(
    separator,
  );

/** Why the movie can't be processed. A conflict names its files, so they can be found in a large library. */
const findError = (members: readonly MovieMember[]): string | undefined => {
  const failed = members.find((member) => member.error);
  if (failed) return failed.error;
  const [first] = members;
  const directory = dirname(first.source.relativePath);
  const movie = directory === "." ? first.fileInfo.number : `${first.fileInfo.number} in ${directory}`;
  const files = members
    .map(({ fileInfo }) => ({
      // A library movie may keep its files in several folders; the others are named relative to the first.
      name: relative(dirname(first.fileInfo.filePath), fileInfo.filePath),
      part: fileInfo.part,
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
  const names = (selected: typeof files) =>
    listed(
      selected.map(({ name, part }) => (part ? `${name} [${part.suffix}]` : name)),
      ", ",
    );

  const parts = files.filter((file) => file.part);
  const standalone = files.filter((file) => !file.part);
  if (!first.ownerId && parts.length && standalone.length)
    return `The same movie contains both multi-part and standalone files; rename the standalone files as parts, or move them to another folder. ${movie}: multi-part ${names(parts)}; standalone ${names(standalone)}`;

  const duplicates = [...new Set(parts.map((file) => file.part?.number))].flatMap((number) => {
    const sharing = parts.filter((file) => file.part?.number === number);
    return sharing.length > 1 ? [`part #${number}: ${names(sharing)}`] : [];
  });
  if (duplicates.length)
    return `The same movie contains duplicate part numbers; renumber the extra files, or move them to another folder. ${movie}: ${listed(duplicates, "; ")}`;
};

export const groupMovieMembers = (members: readonly MovieMember[]): MovieGroup[] => {
  const groups = new Map<string, MovieGroup>();
  for (const member of members) {
    const key =
      member.ownerId ??
      JSON.stringify([
        member.canonicalDirectory,
        member.fileInfo.number.trim().toUpperCase() || member.entryIdentity,
        member.manualScrape?.site,
        member.manualScrape?.detailUrl,
      ]);
    const group = groups.get(key) ?? { movieId: member.ownerId ?? randomUUID(), members: [], assets: [] };
    if (!group.members.some((candidate) => candidate.entryIdentity === member.entryIdentity))
      group.members.push(member);
    groups.set(key, group);
  }
  for (const group of groups.values()) group.error = findError(group.members);
  return [...groups.values()];
};

const inspectMember = async (
  ref: MovieMemberInput,
  inventory: DirectoryInventory,
  resolveRoot: ResolveRoot,
  configuration: Configuration,
): Promise<MovieMember> => {
  const root = await resolveRoot(ref.rootId);
  const filePath = resolveRootRelativePath(root, ref.relativePath);
  const entryPath = await inventory.entryPath(filePath);
  const entryIdentity = filesystemPathKey(entryPath);
  const parsed = await inventory.fileInfo(filePath, configuration.scrape);
  const fileInfo = ref.number ? { ...parsed, number: normalizeTypedNumber(ref.number) } : parsed;
  const member: MovieMember = {
    source: { rootId: ref.rootId, relativePath: ref.relativePath },
    fileId: ref.fileId ?? randomUUID(),
    fileInfo,
    entryIdentity,
    canonicalDirectory: filesystemPathKey(dirname(entryPath)),
    manualScrape: ref.manualScrape,
    uncensoredChoice: ref.uncensoredChoice,
    missing: false,
  };
  try {
    await inventory.admitRefs([ref], resolveRoot);
    member.missing = !(await inventory.isFile(filePath));
  } catch (error) {
    member.error = error instanceof Error ? error.message : String(error);
  }
  const primary = await inventory.mediaEntries(dirname(filePath));
  if (
    fileInfo.extension.toLowerCase() === ".strm" &&
    !primary.some((entry) => entry.name === `${fileInfo.fileName}${fileInfo.extension}`)
  ) {
    member.error = `Cannot process generated sidecar video file alone: ${filePath}`;
  }
  return member;
};

const expandLocalParts = async (
  member: MovieMember,
  inventory: DirectoryInventory,
  resolveRoot: ResolveRoot,
  configuration: Configuration,
  owned: ReadonlySet<string>,
  pending: MovieMemberInput[],
): Promise<void> => {
  if (member.ownerId || !member.fileInfo.part || !member.fileInfo.number.trim()) return;
  const root = await resolveRoot(member.source.rootId);
  const filePath = resolveRootRelativePath(root, member.source.relativePath);
  for (const video of await inventory.videosOfMovie(filePath, member.fileInfo.number, configuration.scrape)) {
    if (owned.has(filesystemPathKey(await inventory.entryPath(video.filePath)))) continue;
    pending.push({
      rootId: root.id,
      relativePath: toRootRelativePath(root, video.filePath),
      manualScrape: member.manualScrape,
      uncensoredChoice: member.uncensoredChoice,
    });
  }
};

const collectMembers = async (input: {
  refs: readonly MovieMemberInput[];
  inventory: DirectoryInventory;
  resolveRoot: ResolveRoot;
  configuration: Configuration;
  owned?: ReadonlySet<string>;
  attach?: (member: MovieMember) => Promise<void>;
  expandParts?: boolean;
}): Promise<MovieMember[]> => {
  const members: MovieMember[] = [];
  const seen = new Set<string>();
  const pending = [...input.refs];
  const owned = input.owned ?? new Set<string>();
  for (let index = 0; index < pending.length; index++) {
    const ref = pending[index];
    const root = await input.resolveRoot(ref.rootId);
    const filePath = resolveRootRelativePath(root, ref.relativePath);
    const key = `${filesystemPathKey(await input.inventory.entryPath(filePath))}\0${JSON.stringify(ref.manualScrape ?? null)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const member = await inspectMember(ref, input.inventory, input.resolveRoot, input.configuration);
    await input.attach?.(member);
    members.push(member);
    if (input.expandParts ?? true) {
      await expandLocalParts(member, input.inventory, input.resolveRoot, input.configuration, owned, pending);
    }
  }
  return members;
};

export const admitScrapeGroups = async (input: {
  refs: readonly MovieMemberInput[];
  resolveRoot: ResolveRoot;
  inventory: DirectoryInventory;
  configuration: Configuration;
  expandParts?: boolean;
}): Promise<MovieGroup[]> =>
  groupMovieMembers(
    await collectMembers({
      refs: input.refs,
      inventory: input.inventory,
      resolveRoot: cacheResolveRoot(input.resolveRoot),
      configuration: input.configuration,
      expandParts: input.expandParts ?? true,
    }),
  );

export const admitMaintenanceGroups = async (input: {
  refs: readonly MovieMemberInput[];
  ownership: readonly MovieOwnership[];
  /** The library movie each unrecorded file joins, by its entry identity. */
  joining: ReadonlyMap<string, string>;
  resolveRoot: ResolveRoot;
  inventory: DirectoryInventory;
  configuration: Configuration;
}): Promise<MovieGroup[]> => {
  const { inventory, configuration } = input;
  const resolveRoot = cacheResolveRoot(input.resolveRoot);
  const locations = await Promise.all(
    input.ownership.map(async (entry) => ({
      ...entry,
      identity: filesystemPathKey(
        await inventory.entryPath(resolveRootRelativePath(await resolveRoot(entry.rootId), entry.relativePath)),
      ),
    })),
  );
  const owners = new Map<string, (typeof locations)[number]>();
  for (const entry of locations) {
    if (entry.kind !== "video") continue;
    const previous = owners.get(entry.identity);
    if (previous && previous.movieId !== entry.movieId)
      throw new Error(`Media entry belongs to multiple movies: ${entry.identity}`);
    owners.set(entry.identity, entry);
  }
  const members = await collectMembers({
    refs: input.refs,
    inventory,
    resolveRoot,
    configuration,
    owned: new Set(owners.keys()),
    attach: async (member) => {
      const owner = owners.get(member.entryIdentity);
      member.ownerId = owner?.movieId ?? input.joining.get(member.entryIdentity);
      if (!owner) return;
      member.fileId = owner.fileId ?? member.fileId;
      const nfos = locations.filter(
        (entry) =>
          entry.movieId === owner.movieId &&
          entry.kind === "nfo" &&
          (entry.fileId === null || entry.fileId === owner.fileId),
      );
      inventory.registeredNfos.set(
        member.entryIdentity,
        await Promise.all(
          nfos.map(async (entry) => resolveRootRelativePath(await resolveRoot(entry.rootId), entry.relativePath)),
        ),
      );
    },
  });
  const groups = groupMovieMembers(members);
  for (const group of groups) {
    // Previewing again names every file the movie had, and renaming one to end a conflict leaves its old name behind.
    const present = group.members.filter((member) => member.ownerId || !member.missing);
    if (present.length > 0 && present.length < group.members.length) {
      group.members = present;
      group.error = findError(present);
    }
    group.assets = locations
      .filter((entry) => entry.movieId === group.movieId && entry.kind !== "video")
      .map((entry) => ({
        rootId: entry.rootId,
        relativePath: entry.relativePath,
        fileId: entry.fileId,
        kind: entry.kind,
        published: Boolean(entry.published),
      }));
  }
  return groups;
};
