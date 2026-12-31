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

interface MediaServerItem {
  Id: string;
  Path?: string;
  IsFolder?: boolean;
}

const toComparablePath = (path: string): string => {
  // A Mac spells the same name composed or decomposed depending on the disk it reads.
  const normalized = path.replaceAll("\\", "/").replace(/\/+$/u, "").normalize("NFC");
  // Windows paths ignore case, and a server may report a library location in another case than MDCz's.
  return /^(?:[a-z]:|\/\/)/iu.test(normalized) ? normalized.toLowerCase() : normalized;
};

const parentPath = (path: string): string => path.replace(/\/[^/]+$/u, "");

const FOLDER_REFRESH = { Recursive: "false", MetadataRefreshMode: "Default", ImageRefreshMode: "Default" };
const MOVIE_REFRESH = {
  Recursive: "false",
  MetadataRefreshMode: "FullRefresh",
  ImageRefreshMode: "Default",
  ReplaceAllMetadata: "false",
};

/**
 * Asks a server to read published folders now instead of waiting for its library monitor delay (60–90s). A folder
 * refresh finds new files but never rereads the NFO of a movie the server already has, so such a movie gets a full
 * refresh of its own, which keeps locked fields and leaves the other movies in its folder alone.
 */
export const refreshPublishedFolders = async (
  networkClient: Pick<RuntimeNetworkClient, "getJson" | "postText">,
  configuration: Configuration,
  server: MediaServerKey,
  published: { directories: readonly string[]; videos: readonly string[] },
): Promise<number> => {
  const requestInit = buildMediaServerRequestInit(configuration, server, { accept: "application/json" });
  const libraries = await networkClient.getJson<Array<{ ItemId?: string; Locations?: string[] }>>(
    buildMediaServerUrl(configuration, server, "/Library/VirtualFolders"),
    requestInit,
  );
  const publishedVideos = published.videos.map(toComparablePath);
  const listings = new Map<string, Promise<{ Items?: MediaServerItem[] }>>();
  const refreshes = new Map<string, Record<string, string>>();
  for (const directory of new Set(published.directories.map(toComparablePath))) {
    const contains = (folder: string) => `${directory}/`.startsWith(`${toComparablePath(folder)}/`);
    let folderId = libraries.find((library) => library.Locations?.some(contains))?.ItemId;
    while (folderId) {
      let listing = listings.get(folderId);
      if (!listing) {
        listing = networkClient.getJson(
          buildMediaServerUrl(configuration, server, "/Items", { ParentId: folderId, Fields: "Path" }),
          requestInit,
        );
        listings.set(folderId, listing);
      }
      const children = (await listing)?.Items ?? [];
      const next = children.find((item) => item.IsFolder !== false && item.Path && contains(item.Path));
      if (next) {
        folderId = next.Id;
        continue;
      }
      // Jellyfin lists the movie of a single-movie folder in place of the folder; Emby lists it inside.
      const movies = children.flatMap((item) => {
        const path = item.IsFolder === false && item.Path ? toComparablePath(item.Path) : "";
        return parentPath(path) === directory ? [{ id: item.Id, path }] : [];
      });
      const videos = publishedVideos.filter((video) => parentPath(video) === directory);
      const known = movies.filter(({ path }) => videos.includes(path));
      // Versions and parts are listed under one of their files, which may not be the published one.
      for (const { id } of known.length || movies.length > 1 ? known : movies) refreshes.set(id, MOVIE_REFRESH);
      if (!known.length || known.length < videos.length) refreshes.set(folderId, FOLDER_REFRESH);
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
