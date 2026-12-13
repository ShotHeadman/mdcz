import { lstat, readlink, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { filesystemPathKey, resolveRootRelativePath } from "@mdcz/media-store";
import { inspectStrmTarget } from "../scrape/utils/strm";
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
  try {
    for (const link of links) {
      const stats = await lstat(link).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      if (!stats) continue;
      // The source may already be deleted, so the link's own target is compared, not what it resolves to.
      const target = stats.isSymbolicLink()
        ? resolve(dirname(link), await readlink(link))
        : (await inspectStrmTarget(link))?.resolvedPath;
      if (target && filesystemPathKey(target) === filesystemPathKey(source)) await rm(link);
    }
    input.remove(file.id);
  } finally {
    release();
  }
};
