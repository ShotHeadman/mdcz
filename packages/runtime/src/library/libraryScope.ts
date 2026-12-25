import type { LibraryEntryFilter } from "@mdcz/persistence";
import type { Configuration } from "@mdcz/shared/config";
import type { LibraryListInput } from "@mdcz/shared/serverDtos";
import type { MediaLibraryService } from "./mediaLibraryService";

/** A library owns the movies that live under its source or output directory. */
export const toLibraryEntryFilter = async (
  input: NonNullable<LibraryListInput> | undefined,
  libraries: Pick<MediaLibraryService, "get">,
  configuration: Pick<Configuration, "download">,
): Promise<LibraryEntryFilter> => {
  const { query, rootId, libraryId, health, ignored, actor, studio, tag } = input ?? {};
  const library = libraryId ? await libraries.get(libraryId) : undefined;
  const disabledResources: NonNullable<LibraryEntryFilter["disabledResources"]>[number][] = [];
  if (!configuration.download.downloadFanart) disabledResources.push("missingBackdrop");
  if (!configuration.download.downloadPoster) disabledResources.push("missingPoster");
  if (!configuration.download.generateNfo) disabledResources.push("noNfo");
  if (configuration.download.nfoIgnoreFields.includes("plot")) disabledResources.push("missingSynopsis");
  return {
    query,
    multiVersion: input?.multiVersion,
    rootId,
    health,
    healthIgnored: ignored,
    disabledResources,
    actor,
    studio,
    tag,
    pathPrefixes: library ? [library.sourcePath, library.outputPath].filter(Boolean) : undefined,
  };
};
