import { filesystemPathKey } from "@mdcz/media-store";
import type { LibraryRepository } from "@mdcz/persistence";
import type { DirectoryInventory } from "../scrape/DirectoryInventory";
import { isStrmFile } from "../scrape/utils/strm";
import { TaskExecutor } from "../tasks/executor";

export interface LibraryIdentity {
  /** The path itself or, for a link that plays a library file, that file. */
  identity: string;
  playsLibraryFile: boolean;
  inLibrary: boolean;
}

/**
 * What the library knows each path as. A link MDCz placed, or a .strm naming a library file, is that file's movie;
 * read as a video of its own it would list the movie twice.
 */
export const resolveLibraryIdentities = async (
  library: Pick<LibraryRepository, "knownMediaIdentities" | "linkedIdentities">,
  inventory: DirectoryInventory,
  paths: readonly string[],
): Promise<LibraryIdentity[]> => {
  const own = await Promise.all(paths.map(async (path) => filesystemPathKey(await inventory.entryPath(path))));
  const known = library.knownMediaIdentities(own);
  const played = library.linkedIdentities();
  await new TaskExecutor<number>({
    concurrency: 4,
    runItem: async (index) => {
      // A file that can't be read here is reported when it is processed.
      const target = await inventory.linkedIdentity("strm", paths[index]).catch(() => undefined);
      if (target !== undefined) played.set(own[index], target);
    },
  }).execute(
    [...paths.keys()].filter((index) => isStrmFile(paths[index]) && !known.has(own[index]) && !played.has(own[index])),
  );
  const playable = library.knownMediaIdentities(own.flatMap((identity) => played.get(identity) ?? []));
  return own.map((identity) => {
    const target = played.get(identity);
    return target !== undefined && playable.has(target)
      ? { identity: target, playsLibraryFile: true, inLibrary: true }
      : { identity, playsLibraryFile: false, inLibrary: known.has(identity) };
  });
};
