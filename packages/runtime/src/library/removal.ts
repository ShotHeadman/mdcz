import { rm } from "node:fs/promises";
import { filesystemPathKey, resolveRootRelativePath } from "@mdcz/media-store";
import { acquireOutputDirectories } from "../publication/outputMutex";
import { allowMissing, readLibraryLink } from "./link";
import { mediaPathOwnership } from "./mediaPathOwnership";

/**
 * Removes a file from the library with the `.strm` or symlink MDCz made for it, so a media server stops listing a
 * version whose source is gone. A link no longer pointing at the file's source was changed by someone else and stays.
 */
export const removeLibraryFile = async (input: {
  fileId: string;
  entry: {
    files: readonly { id: string; rootId: string; rootRelativePath: string }[];
    assets: readonly { fileId: string | null; kind: string; rootId: string | null; relativePath: string | null }[];
  };
  resolveRoot(id: string): Promise<{ hostPath: string }>;
  remove(fileId: string): void;
}): Promise<void> => {
  const file = input.entry.files.find((candidate) => candidate.id === input.fileId);
  if (!file) throw new Error(`Library file not found: ${input.fileId}`);
  const source = resolveRootRelativePath(await input.resolveRoot(file.rootId), file.rootRelativePath);
  const links = await Promise.all(
    input.entry.assets.flatMap(({ fileId, kind, rootId, relativePath }) =>
      kind === "link" && fileId === file.id && rootId && relativePath
        ? [input.resolveRoot(rootId).then((root) => resolveRootRelativePath(root, relativePath))]
        : [],
    ),
  );
  const release = mediaPathOwnership.acquireAll([source, ...links].map(filesystemPathKey));
  let unlock: (() => void) | undefined;
  try {
    unlock = await acquireOutputDirectories(links);
    for (const link of links) {
      const target = (await readLibraryLink(link).catch(allowMissing))?.resolvedPath;
      if (target && filesystemPathKey(target) === filesystemPathKey(source)) await rm(link);
    }
    input.remove(file.id);
  } finally {
    unlock?.();
    release();
  }
};
