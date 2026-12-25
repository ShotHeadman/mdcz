import type { Configuration } from "@mdcz/shared/config";
import type { RuntimeNetworkClient } from "../network";
import { toErrorMessage } from "../shared";
import { buildMediaServerRequestInit, buildMediaServerUrl, type MediaServerKey } from "./client";

/** Servers told of published folders; post-scrape actor syncs run on the same ones, since only they create the people. */
export const notifiedMediaServers = (configuration: Configuration): MediaServerKey[] =>
  (["jellyfin", "emby"] as const).filter((key) => {
    const server = configuration[key];
    return server.notifyAfterPublish && server.url.trim() && server.apiKey.trim();
  });

/**
 * Tells Emby and Jellyfin that directories received movies, so each scans just those paths instead of waiting for a
 * scheduled library scan. Both servers accept this endpoint; a path outside their libraries is ignored.
 */
export const notifyMediaServersOfPublish = async (
  networkClient: Pick<RuntimeNetworkClient, "postText">,
  configuration: Configuration,
  directories: readonly string[],
  logger: { warn(message: string): void },
): Promise<void> => {
  if (!directories.length) return;
  const body = JSON.stringify({ Updates: directories.map((path) => ({ Path: path, UpdateType: "Created" })) });
  await Promise.all(
    notifiedMediaServers(configuration).map(async (key) => {
      try {
        await networkClient.postText(
          buildMediaServerUrl(configuration, key, "/Library/Media/Updated"),
          body,
          buildMediaServerRequestInit(configuration, key, { "content-type": "application/json" }),
        );
      } catch (error) {
        logger.warn(`Could not ask ${key} to scan ${directories.join(", ")}: ${toErrorMessage(error)}`);
      }
    }),
  );
};

interface MediaServerFolder {
  Id: string;
  Path?: string;
  IsFolder?: boolean;
}

const toComparablePath = (path: string): string => {
  const normalized = path.replaceAll("\\", "/").replace(/\/+$/u, "");
  // Windows paths ignore case, and a server may report a library location in another case than MDCz's.
  return /^(?:[a-z]:|\/\/)/iu.test(normalized) ? normalized.toLowerCase() : normalized;
};

const DEFAULT_REFRESH = { Recursive: "false", MetadataRefreshMode: "Default", ImageRefreshMode: "Default" };
const FULL_REFRESH = { MetadataRefreshMode: "FullRefresh", ImageRefreshMode: "Default", ReplaceAllMetadata: "false" };

/**
 * Asks a server to scan published directories now instead of waiting for its library monitor delay (60–90s).
 * New movie folders refresh only their nearest known parent without recursion; already-indexed movies (collapsed
 * movie items in Jellyfin, leaf folders in Emby) use a non-replacing full refresh so updated NFOs and new actors
 * appear immediately without overwriting locked fields.
 */
export const refreshPublishedFolders = async (
  networkClient: Pick<RuntimeNetworkClient, "getJson" | "postText">,
  configuration: Configuration,
  server: MediaServerKey,
  directories: readonly string[],
): Promise<number> => {
  const requestInit = buildMediaServerRequestInit(configuration, server, { accept: "application/json" });
  const libraries = await networkClient.getJson<Array<{ ItemId?: string; Locations?: string[] }>>(
    buildMediaServerUrl(configuration, server, "/Library/VirtualFolders"),
    requestInit,
  );
  const subfolders = new Map<string, Promise<{ Items?: MediaServerFolder[] }>>();
  const refreshes = new Map<string, Record<string, string>>();
  for (const directory of new Set(directories.map(toComparablePath))) {
    const contains = (folder: string) => {
      const path = toComparablePath(folder);
      return directory === path || directory.startsWith(`${path}/`);
    };
    const library = libraries.find((candidate) => candidate.Locations?.some(contains));
    let folderId = library?.ItemId;
    let folderPath = toComparablePath(library?.Locations?.find(contains) ?? "");
    const libraryRoot = folderPath;
    while (folderId) {
      const parentId = folderId;
      const parentPath = folderPath;
      let request = subfolders.get(parentId);
      if (!request) {
        const url = buildMediaServerUrl(configuration, server, "/Items", {
          ParentId: parentId,
          IsFolder: "true",
          Fields: "Path",
        });
        request = networkClient.getJson(url, requestInit);
        subfolders.set(parentId, request);
      }
      const children = (await request)?.Items ?? [];
      const next = children.find((item) => item.IsFolder !== false && item.Path && contains(item.Path));
      if (next?.Path) {
        folderId = next.Id;
        folderPath = toComparablePath(next.Path);
        continue;
      }
      // Jellyfin collapses single-movie folders into Movie items; Emby keeps leaf Folder nodes.
      const collapsed =
        directory !== parentPath
          ? children.filter(
              (item) =>
                item.IsFolder === false &&
                item.Path &&
                toComparablePath(item.Path).replace(/\/[^/]+$/u, "") === directory,
            )
          : [];
      if (collapsed.length) {
        for (const movie of collapsed) refreshes.set(movie.Id, { Recursive: "false", ...FULL_REFRESH });
      } else if (
        parentPath === directory &&
        parentPath !== libraryRoot &&
        !children.some((item) => item.IsFolder !== false)
      ) {
        refreshes.set(parentId, { Recursive: "true", ...FULL_REFRESH });
      } else {
        refreshes.set(parentId, DEFAULT_REFRESH);
      }
      break;
    }
  }
  for (const [id, query] of refreshes) {
    await networkClient.postText(
      buildMediaServerUrl(configuration, server, `/Items/${id}/Refresh`, query),
      "",
      requestInit,
    );
  }
  return refreshes.size;
};
