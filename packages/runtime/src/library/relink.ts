import { lstat, readFile, stat } from "node:fs/promises";
import {
  filesystemPathKey,
  normalizeRootRelativePath,
  resolveEntryPath,
  resolveRootRelativePath,
} from "@mdcz/media-store";
import { type LibraryRepository, selectRepresentativeFile } from "@mdcz/persistence";
import type { Configuration } from "@mdcz/shared/config";
import type { LibraryRelinkInput } from "@mdcz/shared/serverDtos";
import type { VideoMeta } from "@mdcz/shared/types";
import { isVideoFileName } from "@mdcz/shared/videoClassification";
import { acquireOutputDirectories } from "../publication/outputMutex";
import { type WriteArtifact, WriteOutput } from "../publication/WriteOutput";
import { mergeVideoMetadataXml } from "../scrape/nfo";
import { parseFileInfo } from "../scrape/utils/number";
import { isStrmFile, replaceStrmTarget } from "../scrape/utils/strm";
import { allowMissing, readLibraryLink } from "./link";
import { mediaPathOwnership } from "./mediaPathOwnership";

export async function relinkLibraryFile(
  input: LibraryRelinkInput & {
    library: Pick<LibraryRepository, "getEntryByFileId" | "publicationSnapshot" | "relinkFile">;
    roots: ReadonlyMap<string, { hostPath: string }>;
    configuration: Configuration;
    probeVideo(path: string): Promise<VideoMeta | undefined>;
  },
) {
  const { library, fileId, rootId, configuration } = input;
  const entry = await library.getEntryByFileId(fileId);
  const absolute = (id: string, path: string) => {
    const root = input.roots.get(id);
    if (!root) throw new Error(`Media root not found: ${id}`);
    return resolveRootRelativePath(root, path);
  };
  const relativePath = normalizeRootRelativePath(input.relativePath);
  const destination = absolute(rootId, relativePath);
  if (!isVideoFileName(destination)) throw new Error("Target path is not a supported video");
  const sources = entry.files.map((file) => absolute(file.rootId, file.rootRelativePath));
  const source = sources[entry.files.findIndex((file) => file.id === fileId)];
  if (!source) throw new Error(`Library file not found: ${fileId}`);
  const outputs = entry.assets.flatMap((asset) => {
    if (!asset.rootId || !asset.relativePath) return [];
    const link = asset.kind === "link" && asset.fileId === fileId;
    const nfo =
      asset.kind === "nfo" &&
      asset.published &&
      configuration.download.generateNfo &&
      (asset.fileId === null || asset.fileId === fileId);
    return link || nfo ? [{ asset, path: absolute(asset.rootId, asset.relativePath) }] : [];
  });
  const paths = outputs.map((output) => output.path);
  const release = mediaPathOwnership.acquireAll([...sources, destination, ...paths].map(filesystemPathKey));
  let unlock: (() => void) | undefined;
  try {
    unlock = await acquireOutputDirectories(paths);
    const file = await stat(destination);
    if (!file.isFile()) throw new Error("Target path is not a file");
    const resolved = await resolveEntryPath(destination);
    const targets = library.publicationSnapshot({ paths: [destination, resolved] });
    if (targets.assets.length || targets.files.some((other) => other.fileId !== fileId))
      throw new Error("Target path already belongs to another file or asset");
    if (isStrmFile(destination) && outputs.some(({ asset }) => asset.kind === "link"))
      throw new Error("A .strm source is already a link");

    const meta = await input.probeVideo(destination);
    const resolution = meta?.height
      ? `${meta.height}p`
      : (parseFileInfo(destination, configuration.scrape).resolution ?? null);
    const representative = selectRepresentativeFile(
      entry.files.map((f) => (f.id === fileId ? { ...f, resolution } : f)),
    );
    const artifacts: Array<WriteArtifact & { asset: (typeof entry.assets)[number]; unchanged(): Promise<boolean> }> =
      [];
    const skippedLinks: string[] = [];
    for (const { asset, path } of outputs) {
      if (asset.kind === "link") {
        const link = await readLibraryLink(path).catch(allowMissing);
        const target = link?.resolvedPath && filesystemPathKey(link.resolvedPath);
        if (target === filesystemPathKey(destination)) continue;
        if (!link || target !== filesystemPathKey(source)) {
          skippedLinks.push(path);
          continue;
        }
        artifacts.push({
          asset,
          targetPath: path,
          ...(link.kind === "symlink"
            ? { symlinkTo: destination }
            : { data: replaceStrmTarget(link.content, destination) }),
          async unchanged() {
            const current = await readLibraryLink(path);
            return current?.kind === link.kind && current.content === link.content;
          },
        });
      } else {
        // The movie's NFO holds its whole length, which one part can't tell.
        if (!meta || (asset.fileId === null && (representative?.id !== fileId || representative.partNumber !== null)))
          continue;
        if (!(await lstat(path).catch(allowMissing))?.isFile()) continue;
        const xml = await readFile(path, "utf8");
        const data = mergeVideoMetadataXml(xml, meta, configuration.download.nfoIgnoreFields);
        if (data === xml) continue;
        artifacts.push({
          asset,
          targetPath: path,
          data,
          unchanged: async () => (await lstat(path)).isFile() && (await readFile(path, "utf8")) === xml,
        });
      }
    }

    await new WriteOutput().install(artifacts, {
      protectedMediaFiles: [...sources, destination],
      validate: async () => {
        const current = await stat(destination);
        if (current.size !== file.size || current.mtimeMs !== file.mtimeMs)
          throw new Error(`Video changed: ${destination}`);
        for (const { asset, targetPath, unchanged } of artifacts) {
          const owners = library.publicationSnapshot({ paths: [targetPath, await resolveEntryPath(targetPath)] });
          const owner = owners.assets[0];
          if (owners.files.length || owners.assets.length !== 1 || owner.id !== asset.id || !(await unchanged()))
            throw new Error(`Output changed or has conflicting owners: ${targetPath}`);
        }
      },
      commit: () =>
        library.relinkFile({
          fileId,
          entryIdentity: filesystemPathKey(resolved),
          rootId,
          rootRelativePath: relativePath,
          size: file.size,
          modifiedAt: file.mtime,
          resolution,
        }),
    });
    return { skippedLinks };
  } finally {
    unlock?.();
    release();
  }
}
