import { stat } from "node:fs/promises";
import { filesystemPathKey, isPathInside, resolveRootRelativePath } from "@mdcz/media-store";
import type { LibraryRepository } from "@mdcz/persistence";
import { libraryAvailability } from "@mdcz/shared/libraryAvailability";
import type { LibraryAvailabilityResponse, LibraryScan } from "@mdcz/shared/serverDtos";
import { canRebuildLink, readLibraryLink } from "./link";
import type { MediaLibrary } from "./mediaLibraryService";

type Root = { hostPath: string };
type AvailabilityEntry = { id: string; files: Array<{ id: string; rootId: string; rootRelativePath: string }> };

const keyFor = (root: Root, relativePath: string): string => `${root.hostPath}\0${relativePath}`;

export async function checkLibraryFiles(
  files: ReturnType<LibraryRepository["listFilesForCheck"]>,
  roots: ReadonlyMap<string, Root>,
  library: MediaLibrary,
  { signal, onChecked }: { signal: AbortSignal; onChecked: () => void },
): Promise<LibraryScan["problems"]> {
  const problems: LibraryScan["problems"] = [];
  const links = new Map<string, number>();
  const paths = files.map((file) => {
    const root = roots.get(file.rootId);
    const source = root && resolveRootRelativePath(root, file.relativePath);
    const output = file.linkRootId && roots.get(file.linkRootId);
    const link = output && file.linkPath && resolveRootRelativePath(output, file.linkPath);
    const key = link && filesystemPathKey(link);
    if (key) links.set(key, (links.get(key) ?? 0) + 1);
    return { ...file, root, source, output, link, key };
  });
  // A missing mount must not turn every indexed video into a missing file.
  const accessible = new Map<string, boolean>();
  for (const { root, output } of paths) {
    for (const dir of [root, output]) {
      signal.throwIfAborted();
      if (!dir || accessible.has(dir.hostPath)) continue;
      accessible.set(
        dir.hostPath,
        await stat(dir.hostPath).then(
          (s) => s.isDirectory(),
          () => false,
        ),
      );
    }
  }
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(2, paths.length) }, async () => {
      while (next < paths.length) {
        signal.throwIfAborted();
        try {
          const { movieId, fileId, linkId, published, root, source, relativePath, output, link, linkPath, key } =
            paths[next++];
          if (!root || !source || !accessible.get(root.hostPath)) {
            problems.push({ movieId, fileId, path: source ?? relativePath, reason: "inaccessible" });
            continue;
          }
          let available = false;
          try {
            available = (await stat(source)).isFile();
            if (!available) problems.push({ movieId, fileId, path: source, reason: "missingFile" });
          } catch (error) {
            problems.push({
              movieId,
              fileId,
              path: source,
              reason: (error as NodeJS.ErrnoException).code === "ENOENT" ? "missingFile" : "inaccessible",
            });
          }
          if (!linkPath) {
            // A file kept in the output itself is played directly and needs no link.
            if (
              (library.placement === "strm" || library.placement === "symlink") &&
              !isPathInside(library.outputPath, source)
            )
              problems.push({ movieId, fileId, path: source, reason: "unregistered" });
            continue;
          }
          if (!output || !link || !key || !accessible.get(output.hostPath)) {
            problems.push({ movieId, fileId, path: link || linkPath, reason: "inaccessible" });
            continue;
          }
          if (links.get(key) !== 1) {
            problems.push({ movieId, fileId, path: link, reason: "conflict" });
            continue;
          }
          try {
            const target = await readLibraryLink(link);
            if (target && !target.resolvedPath) problems.push({ movieId, fileId, path: link, reason: "customTarget" });
            else if (!target?.resolvedPath || filesystemPathKey(target.resolvedPath) !== filesystemPathKey(source))
              problems.push({ movieId, fileId, path: link, reason: "wrongTarget" });
          } catch (error) {
            const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
            problems.push({
              movieId,
              fileId,
              path: link,
              reason: missing ? "missingLink" : "inaccessible",
              repairableLinkId:
                missing && available && published && linkId && canRebuildLink(library, source, link)
                  ? linkId
                  : undefined,
            });
          }
        } finally {
          onChecked();
        }
      }
    }),
  );
  return problems;
}

export class LibraryAvailabilityChecker {
  private readonly cache = new Map<string, { available: boolean; error: string | null; expiresAt: number }>();

  async check(root: Root, relativePath: string, fresh = false): Promise<boolean> {
    const key = keyFor(root, relativePath);
    const cached = this.cache.get(key);
    if (!fresh && cached && cached.expiresAt > Date.now()) return cached.available;
    let available = false;
    let error: string | null = null;
    try {
      const stats = await stat(resolveRootRelativePath(root, relativePath));
      available = stats.isFile();
      if (!available) error = "Path is not a file";
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      try {
        await stat(root.hostPath);
        error =
          (cause as NodeJS.ErrnoException).code === "ENOENT"
            ? `File missing; media library record retained only: ${resolveRootRelativePath(root, relativePath)}`
            : `Failed to inspect file: ${message}`;
      } catch (rootError) {
        error = `Media root directory inaccessible: ${root.hostPath} (${rootError instanceof Error ? rootError.message : String(rootError)})`;
      }
    }
    this.cache.set(key, { available, error, expiresAt: Date.now() + 30_000 });
    return available;
  }

  error(root: Root, relativePath: string): string | null {
    return this.cache.get(keyFor(root, relativePath))?.error ?? null;
  }

  async entries(
    records: readonly AvailabilityEntry[],
    roots: ReadonlyMap<string, Root>,
    fresh = false,
  ): Promise<LibraryAvailabilityResponse> {
    const paths = new Map<string, { root: Root; relativePath: string }>();
    for (const entry of records) {
      for (const file of entry.files) {
        const root = roots.get(file.rootId);
        if (root) paths.set(keyFor(root, file.rootRelativePath), { root, relativePath: file.rootRelativePath });
      }
    }
    const pending = [...paths];
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(8, pending.length) }, async () => {
        while (next < pending.length) {
          const path = pending[next++];
          if (path) await this.check(path[1].root, path[1].relativePath, fresh);
        }
      }),
    );
    return {
      entries: records.map((entry) => {
        const fileRefs = entry.files.map((file) => {
          const root = roots.get(file.rootId);
          return {
            id: file.id,
            available: root ? (this.cache.get(keyFor(root, file.rootRelativePath))?.available ?? false) : null,
            availabilityError: root
              ? this.error(root, file.rootRelativePath)
              : "Corresponding media directory no longer exists",
          };
        });
        return { id: entry.id, available: libraryAvailability(fileRefs), fileRefs };
      }),
    };
  }
}
