import { readFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, parse, resolve } from "node:path";
import { spellingInsensitivePathKey } from "@mdcz/media-store";
import { resolveActorPhotoFolderPath } from "@mdcz/runtime/scrape/actorImage/actorPhotoPath";
import { listFiles, pathExists } from "@mdcz/runtime/scrape/utils/filesystem";
import { sanitizePathSegment } from "@mdcz/runtime/scrape/utils/path";
import { CachedAsyncResolver, toErrorMessage } from "@mdcz/runtime/shared";
import { normalizeActorName } from "@mdcz/shared/actorNames";
import type { Configuration } from "@mdcz/shared/config";
import type { ActorProfile, CrawlerData } from "@mdcz/shared/types";
import { parseNfoSnapshot } from "../../maintenance/nfoSnapshot";
import { mergeActorSourceHints } from "../sourceHints";
import type { ActorLookupQuery, ActorSourceHint, ActorSourceResult, BaseActorSource } from "../types";

/** The slice of the actor image service this source needs — hosts own where the image cache lives. */
export interface LocalActorImageResolver {
  resolveLocalImage(configuration: Configuration, actorNames: string[]): Promise<string | undefined>;
}

export interface LocalActorSourceDependencies {
  actorImageService?: LocalActorImageResolver;
  /** Library source and output directories, whose NFOs name the actors already in the collection. */
  listLibraryDirectories?: () => Promise<string[]>;
}

const INDEX_CACHE_TTL_MS = 5 * 60 * 1000;

type IndexedActorProfile = ActorProfile & {
  aliases: string[];
};

interface IndexedActorRecord {
  profile: IndexedActorProfile;
  sourceHints: ActorSourceHint[];
}

const isRemoteUrl = (value: string): boolean => /^https?:\/\//iu.test(value);

const mergeProfiles = (
  existing: IndexedActorProfile | undefined,
  incoming: IndexedActorProfile,
): IndexedActorProfile => {
  const existingPhoto = existing?.photo_url;
  const incomingPhoto = incoming.photo_url;

  const nextPhoto = (() => {
    if (!existingPhoto) {
      return incomingPhoto;
    }
    if (!incomingPhoto) {
      return existingPhoto;
    }
    if (isRemoteUrl(existingPhoto) && !isRemoteUrl(incomingPhoto)) {
      return incomingPhoto;
    }
    return existingPhoto;
  })();

  const merged: IndexedActorProfile = {
    name: existing?.name ?? incoming.name,
    aliases: [],
    photo_url: nextPhoto,
  };

  return merged;
};

const mergeRecords = (existing: IndexedActorRecord | undefined, incoming: IndexedActorRecord): IndexedActorRecord => {
  return {
    profile: mergeProfiles(existing?.profile, incoming.profile),
    sourceHints: mergeActorSourceHints(existing?.sourceHints, incoming.sourceHints),
  };
};

const createSourceHints = (parsed: CrawlerData): ActorSourceHint[] => {
  return mergeActorSourceHints([
    {
      website: parsed.website,
      studio: parsed.studio,
      publisher: parsed.publisher,
    },
  ]);
};

const isPathInside = (rootPath: string, candidatePath: string): boolean => {
  const normalizedRoot = resolve(rootPath)
    .replace(/[\\/]+$/u, "")
    .toLowerCase();
  const normalizedCandidate = resolve(candidatePath).toLowerCase();
  return (
    normalizedCandidate === normalizedRoot ||
    normalizedCandidate.startsWith(`${normalizedRoot}\\`) ||
    normalizedCandidate.startsWith(`${normalizedRoot}/`)
  );
};

const resolveActorPhotoUrl = async (
  configuration: Configuration,
  nfoPath: string,
  profile: ActorProfile,
): Promise<string | undefined> => {
  if (!profile.photo_url || isRemoteUrl(profile.photo_url)) {
    return undefined;
  }

  const absolutePath = isAbsolute(profile.photo_url) ? profile.photo_url : join(dirname(nfoPath), profile.photo_url);
  if (!(await pathExists(absolutePath))) {
    return undefined;
  }

  const actorPhotoRoot = resolveActorPhotoFolderPath(configuration);
  const movieActorRoot = join(dirname(nfoPath), ".actors");
  if (!isPathInside(movieActorRoot, absolutePath) && (!actorPhotoRoot || !isPathInside(actorPhotoRoot, absolutePath))) {
    return undefined;
  }

  return absolutePath;
};

const buildLocalActorRecordIndex = async (
  configuration: Configuration,
  directories: readonly string[],
): Promise<Map<string, IndexedActorRecord>> => {
  const roots: string[] = [];
  for (const directory of directories.map((value) => resolve(value))) {
    if (!roots.some((root) => isPathInside(root, directory))) roots.push(directory);
  }

  const files: string[] = [];
  for (const root of roots) {
    if (await pathExists(root)) files.push(...(await listFiles(root, true)));
  }

  const nfoFiles = files.filter((filePath) => extname(filePath).toLowerCase() === ".nfo");
  // NFOs don't name movie-local actor photos, so they are found by the file name ActorPhotoMaterializer gives them.
  const movieActorPhotos = new Map(
    files
      .filter((filePath) => basename(dirname(filePath)) === ".actors")
      .map((filePath) => [spellingInsensitivePathKey(join(dirname(filePath), parse(filePath).name)), filePath]),
  );
  const index = new Map<string, IndexedActorRecord>();

  for (const nfoPath of nfoFiles) {
    try {
      const xml = await readFile(nfoPath, "utf8");
      const parsed = parseNfoSnapshot(xml).crawlerData;
      const sourceHints = createSourceHints(parsed);
      const profilesByName = new Map<string, IndexedActorProfile>();

      for (const actorName of parsed.actors) {
        const name = actorName.trim();
        if (!name) {
          continue;
        }

        profilesByName.set(normalizeActorName(name), {
          name,
          aliases: [],
          photo_url: movieActorPhotos.get(
            spellingInsensitivePathKey(join(dirname(nfoPath), ".actors", sanitizePathSegment(name) || "actor")),
          ),
        });
      }

      for (const profile of parsed.actor_profiles ?? []) {
        const name = profile.name.trim();
        if (!name) {
          continue;
        }

        const key = normalizeActorName(name);
        const nextProfile = mergeProfiles(profilesByName.get(key), {
          name,
          aliases: [],
          photo_url: await resolveActorPhotoUrl(configuration, nfoPath, profile),
        });
        profilesByName.set(key, nextProfile);
      }

      for (const nextProfile of profilesByName.values()) {
        const merged = mergeRecords(index.get(normalizeActorName(nextProfile.name)), {
          profile: nextProfile,
          sourceHints,
        });

        const normalized = normalizeActorName(merged.profile.name);
        if (normalized) {
          index.set(normalized, merged);
        }
      }
    } catch {
      // Ignore unrelated or invalid NFO files when building local actor sources.
    }
  }

  return index;
};

export const buildLocalActorIndex = async (
  configuration: Configuration,
  directories: readonly string[],
): Promise<Map<string, IndexedActorProfile>> => {
  const recordIndex = await buildLocalActorRecordIndex(configuration, directories);
  return new Map(Array.from(recordIndex.entries(), ([key, value]) => [key, value.profile]));
};

export class LocalActorSource implements BaseActorSource {
  readonly name = "local" as const;

  private readonly indexResolver = new CachedAsyncResolver<string, Map<string, IndexedActorRecord>>();

  private readonly actorImageService?: LocalActorImageResolver;

  private readonly listLibraryDirectories: () => Promise<string[]>;

  private indexBucket = "";

  constructor(deps: LocalActorSourceDependencies = {}) {
    this.actorImageService = deps.actorImageService;
    this.listLibraryDirectories = deps.listLibraryDirectories ?? (async () => []);
  }

  async lookup(configuration: Configuration, query: ActorLookupQuery): Promise<ActorSourceResult> {
    try {
      const directPhotoPath =
        query.requiredField === "photo_url"
          ? await this.actorImageService?.resolveLocalImage(configuration, [query.name, ...(query.aliases ?? [])])
          : undefined;
      if (directPhotoPath) {
        return {
          source: this.name,
          success: true,
          profile: {
            name: query.name.trim(),
            photo_url: directPhotoPath,
          },
          warnings: [],
          sourceHints: [],
        };
      }

      const index = await this.loadIndex(configuration);
      const indexed = index.get(normalizeActorName(query.name));
      const profile = indexed?.profile;
      const aliases = profile?.aliases ?? [];
      const localPhotoPath =
        directPhotoPath ??
        (query.requiredField === "photo_url" && aliases.length === 0
          ? undefined
          : await this.actorImageService?.resolveLocalImage(configuration, [
              query.name,
              ...(query.aliases ?? []),
              ...aliases,
            ]));

      return {
        source: this.name,
        success: true,
        profile: {
          name: profile?.name ?? query.name.trim(),
          photo_url: localPhotoPath ?? profile?.photo_url,
        },
        warnings: [],
        sourceHints: indexed?.sourceHints ?? [],
      };
    } catch (error) {
      const message = toErrorMessage(error);
      return {
        source: this.name,
        success: false,
        warnings: [`Failed to load local actor data: ${message}`],
      };
    }
  }

  private async loadIndex(configuration: Configuration): Promise<Map<string, IndexedActorRecord>> {
    const bucket = String(Math.floor(Date.now() / INDEX_CACHE_TTL_MS));
    if (bucket !== this.indexBucket) {
      this.indexResolver.clear();
      this.indexBucket = bucket;
    }

    const directories = await this.listLibraryDirectories();
    const cacheKey = JSON.stringify({
      directories,
      actorPhotoFolder: (configuration.paths.actorPhotoFolder ?? "").trim(),
    });

    return this.indexResolver.resolve(cacheKey, async () => buildLocalActorRecordIndex(configuration, directories));
  }
}
