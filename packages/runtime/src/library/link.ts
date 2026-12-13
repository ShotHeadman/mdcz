import { lstat, mkdir, readFile, readlink, stat, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import {
  canonicalPath,
  filesystemPathKey,
  isPathInside,
  resolveEntryPath,
  resolveRootRelativePath,
} from "@mdcz/media-store";
import type { LibraryRepository } from "@mdcz/persistence";
import type { RebuildLinkInput } from "@mdcz/shared/serverDtos";
import { isVideoFileName } from "@mdcz/shared/videoClassification";
import { acquireOutputDirectories, resolveCanonicalOutputDirectory } from "../publication/outputMutex";
import { classifyStrmTarget, isStrmFile, normalizeStrmContent } from "../scrape/utils/strm";
import type { MediaLibrary } from "./mediaLibraryService";
import { mediaPathOwnership } from "./mediaPathOwnership";

// Inspect the link itself so the source can already be gone.
export async function readLibraryLink(path: string) {
  const stats = await lstat(path);
  if (stats.isSymbolicLink()) {
    const target = await readlink(path);
    return { kind: "symlink" as const, content: target, resolvedPath: resolve(dirname(path), target) };
  }
  if (!stats.isFile() || !isStrmFile(path)) return undefined;
  const content = await readFile(path, "utf8");
  const target = normalizeStrmContent(content);
  if (!target) return undefined;
  return { kind: "strm" as const, content, resolvedPath: classifyStrmTarget(path, target).resolvedPath };
}

export function allowMissing(error: NodeJS.ErrnoException): undefined {
  if (error.code !== "ENOENT") throw error;
  return undefined;
}

export function canRebuildLink(library: MediaLibrary, source: string, path: string) {
  return (
    !!library.outputPath &&
    isPathInside(library.outputPath, path) &&
    isPathInside(library.sourcePath, source) &&
    !isStrmFile(source) &&
    (library.placement === "strm"
      ? isStrmFile(path)
      : library.placement === "symlink" && isVideoFileName(path) && !isStrmFile(path))
  );
}

export async function rebuildLibraryLink(
  { fileId, linkId }: RebuildLinkInput,
  repository: Pick<LibraryRepository, "getEntryByFileId" | "publicationSnapshot">,
  roots: ReadonlyMap<string, { hostPath: string }>,
  library: MediaLibrary,
) {
  const entry = await repository.getEntryByFileId(fileId);
  const file = entry.files.find((f) => f.id === fileId);
  const asset = entry.assets.find((a) => a.id === linkId && a.kind === "link" && a.fileId === fileId && a.published);
  const root = file && roots.get(file.rootId);
  const output = asset?.rootId && roots.get(asset.rootId);
  if (!file || !root || !output || !asset?.relativePath) throw new Error("No registered link for this file");
  const source = resolveRootRelativePath(root, file.rootRelativePath);
  const path = resolveRootRelativePath(output, asset.relativePath);
  if (!canRebuildLink(library, source, path)) throw new Error("Link does not match the current library settings");
  const release = mediaPathOwnership.acquireAll([source, path].map(filesystemPathKey));
  let unlock: (() => void) | undefined;
  try {
    unlock = await acquireOutputDirectories([path]);
    const parent = dirname(path);
    const target = resolve(await resolveCanonicalOutputDirectory(parent), basename(path));
    if (!isPathInside(await canonicalPath(library.outputPath), target) || !(await stat(source)).isFile())
      throw new Error("Source or output directory is unavailable");
    const { assets, files } = repository.publicationSnapshot({ paths: [path, target] });
    const owner = assets[0];
    if (files.length || assets.length !== 1 || owner.id !== linkId || !owner.published)
      throw new Error(`Conflicting link ownership: ${path}`);
    await mkdir(parent, { recursive: true });
    if ((await resolveEntryPath(path)) !== target) throw new Error(`Output directory changed: ${parent}`);
    // A user may have restored a custom target since the check. Both operations must fail on an occupied name.
    if (library.placement === "strm") await writeFile(path, `${source}\n`, { flag: "wx" });
    else await symlink(source, path);
  } finally {
    unlock?.();
    release();
  }
}
