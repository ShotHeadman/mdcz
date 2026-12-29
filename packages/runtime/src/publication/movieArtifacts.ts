import { basename, isAbsolute, relative, resolve } from "node:path";
import {
  filesystemPathKey,
  type MediaRoot,
  resolveRootRelativePath,
  spellingInsensitivePathKey,
} from "@mdcz/media-store";
import type { MovieNaming } from "@mdcz/shared/mediaLibrary";
import type { AssetRef, RootFileRef } from "@mdcz/shared/mediaRef";
import type { CrawlerData, DiscoveredAssets, DownloadedAssets, MaintenanceAssetDecisions } from "@mdcz/shared/types";
import { XMLBuilder, XMLParser } from "fast-xml-parser";
import type { DirectoryInventory } from "../scrape/DirectoryInventory";
import type { ResolvedPublicationLayout } from "../scrape/FileOrganizer";
import { getNfoWritePaths } from "../scrape/nfo";
import type { PublicationAssetLayout } from "./assetLayout";
import type { SourceMove } from "./MoveOutput";
import { toRootFileRef } from "./outputRefs";
import type { WriteArtifact } from "./WriteOutput";

export interface PreparedMovieFile {
  entryIdentity: string;
  sourceEntryIdentity: string;
  /** The source of a hardlink or copy, which stays on disk. */
  retainedSourceIdentity?: string;
  fileId: string;
  source: RootFileRef;
  target: RootFileRef;
  size: number;
  modifiedAt: Date;
  assets: AssetRef[];
  fileInfo?: Pick<import("@mdcz/shared/types").FileInfo, "part" | "resolution">;
  scrape?: {
    itemId: string;
    identity: Pick<import("@mdcz/shared/types").ScrapeResult, "rootId" | "relativePath" | "fileName" | "part">;
    fileInfo: import("@mdcz/shared/types").FileInfo;
    videoMeta?: import("@mdcz/shared/types").VideoMeta;
    error?: string;
    uncensoredAmbiguous: boolean;
  };
}

export interface MovieArtifacts {
  /** The folders that hold the movie's metadata. */
  folders: string[];
  files: PreparedMovieFile[];
  /** Where media servers find each file: its link when it has one, else the video itself. */
  playedPaths: string[];
  movieAssets: AssetRef[];
  artifacts: WriteArtifact[];
  moves: SourceMove[];
  publishedTargets: RootFileRef[];
  protectedMediaFiles: string[];
}

export interface PreparedMovieOutput extends MovieArtifacts {
  movieId: string;
  scrape?: {
    crawlerData: CrawlerData;
    sources: import("@mdcz/shared/types").ScrapeResult["sources"];
    nfo?: RootFileRef;
  };
}

interface MovieOutputMember {
  source: RootFileRef;
  fileId?: string;
  fileInfo?: PreparedMovieFile["fileInfo"];
  layout: Omit<ResolvedPublicationLayout, "sourceVideoPath">;
  assetLayout: PublicationAssetLayout;
  existingAssets?: DiscoveredAssets;
  existingNfoPath?: string;
  /** Registered assets of this file that stay valid though this publication does not produce them. */
  retainedAssets?: AssetRef[];
  scrape?: PreparedMovieFile["scrape"];
}

export const MANAGED_MOVIE_ASSET_KINDS = new Set([
  "nfo",
  "poster",
  "fanart",
  "thumb",
  "landscape",
  "trailer",
  "scene",
  "actor",
  "link",
]);

export const retainedRegisteredFeatures = (
  members: readonly { layout: { sidecars: readonly { kind: string }[] } }[],
  registered: readonly (RootFileRef & { fileId: string | null; kind: string })[],
): AssetRef[] => {
  const hasFeatureSidecar = members.some((member) =>
    member.layout.sidecars.some((sidecar) => sidecar.kind === "feature"),
  );
  return registered.flatMap((asset) => {
    if (asset.fileId !== null) return [];
    if (asset.kind === "feature") {
      return hasFeatureSidecar
        ? []
        : [
            {
              type: "local" as const,
              kind: asset.kind,
              file: { rootId: asset.rootId, relativePath: asset.relativePath },
            },
          ];
    }
    if (!MANAGED_MOVIE_ASSET_KINDS.has(asset.kind)) {
      return [
        {
          type: "local" as const,
          kind: asset.kind,
          file: { rootId: asset.rootId, relativePath: asset.relativePath },
        },
      ];
    }
    return [];
  });
};

export const prepareMovieArtifacts = async (input: {
  inventory: DirectoryInventory;
  roots: readonly Pick<MediaRoot, "id" | "hostPath">[];
  members: Array<MovieOutputMember & { fileId: string }>;
  retainedMovieAssets?: AssetRef[];
  stagingDir?: string;
  downloadedAssets: DownloadedAssets;
  actorPhotoPaths: string[];
  assetDecisions?: MaintenanceAssetDecisions;
  relocateExistingArtifacts?: boolean;
  ownedAssetPaths?: readonly string[];
  naming: Pick<MovieNaming, "nfoNaming" | "sceneImages">;
  remoteData?: CrawlerData;
  writeNfo(
    assets: DownloadedAssets,
    writeFile: (path: string, content: string) => Promise<void>,
  ): Promise<string | undefined>;
}): Promise<
  MovieArtifacts & {
    assets: DiscoveredAssets;
    nfoPath?: string;
  }
> => {
  if (!input.members.length) throw new Error("Publication requires at least one media file");
  const toRef = (absolutePath: string) => toRootFileRef(absolutePath, input.roots);
  const artifacts: WriteArtifact[] = [];
  const moves: SourceMove[] = [];
  const publishedTargets: RootFileRef[] = [];
  const files: PreparedMovieFile[] = [];
  const playedPaths: string[] = [];
  const featureAssets = new Map<string, AssetRef>();
  const downloadedTargets = new Set<string>();
  const mapped = new Map<string, string>();
  const assetTargets = new Map<string, string>();
  const downloaded = input.downloadedAssets;
  const toPath = (ref: RootFileRef) => {
    const root = input.roots.find((root) => root.id === ref.rootId);
    if (!root) throw new Error(`Publication root not found: ${ref.rootId}`);
    return resolveRootRelativePath(root, ref.relativePath);
  };
  const mediaSources = new Set(input.members.map((file) => resolve(toPath(file.source))));
  const linkPaths = new Set<string>();

  for (const file of input.members) {
    const { layout } = file;
    const transfer = layout.transfer ?? "move";
    const sourcePath = toPath(file.source);
    const source = await input.inventory.stats(sourcePath);
    if (!source.isFile()) throw new Error("Publication source is not a file");
    const fileAssets: AssetRef[] = [...(file.retainedAssets ?? [])];
    let size = source.size;
    let modifiedAt = source.mtime;
    const placed = layout.mode === "move" && resolve(sourcePath) !== resolve(layout.targetVideoPath);
    if (placed) {
      const target = toRef(layout.targetVideoPath);
      const mediaContent = layout.mediaContent;
      const move: SourceMove = {
        transfer,
        source: file.source,
        target,
        sourcePath,
        targetPath: layout.targetVideoPath,
        size: source.size,
        mtimeMs: source.mtimeMs,
        dev: source.dev,
        ino: source.ino,
      };
      if (mediaContent !== undefined) {
        move.rewrittenContent = mediaContent;
        size = Buffer.byteLength(mediaContent);
        modifiedAt = new Date();
      }
      moves.push(move);
      publishedTargets.push(target);
    }
    if (layout.link) {
      if (linkPaths.has(resolve(layout.link.path)))
        throw new Error(`Two videos of one movie would be published as the same link: ${layout.link.path}`);
      linkPaths.add(resolve(layout.link.path));
      const target = toRef(layout.link.path);
      artifacts.push(
        layout.link.kind === "symlink"
          ? { targetPath: layout.link.path, symlinkTo: sourcePath }
          : { targetPath: layout.link.path, data: `${sourcePath}\n` },
      );
      publishedTargets.push(target);
      fileAssets.push({ type: "local", kind: "link", file: target });
    }
    const keepsSource = layout.link !== undefined || transfer !== "move";
    for (const sidecar of layout.sidecars) {
      const sidecarSource = await input.inventory.stats(sidecar.sourcePath);
      if (!sidecarSource.isFile()) throw new Error("Publication sidecar source is not a file");
      const moving = resolve(sidecar.targetPath) !== resolve(sidecar.sourcePath);
      if (sidecar.kind === "subtitle") {
        fileAssets.push({ type: "local", kind: "subtitle", file: toRef(sidecar.targetPath) });
        if (moving) {
          const target = toRef(sidecar.targetPath);
          artifacts.push({
            sourcePath: sidecar.sourcePath,
            targetPath: sidecar.targetPath,
            size: sidecarSource.size,
            removeSourcesAfterCommit: layout.mode === "move" && !keepsSource ? [sidecar.sourcePath] : undefined,
          });
          publishedTargets.push(target);
        }
      } else {
        if (mediaSources.has(resolve(sidecar.sourcePath)) || featureAssets.has(sidecar.targetPath)) continue;
        featureAssets.set(sidecar.targetPath, {
          type: "local",
          kind: "feature",
          file: toRef(sidecar.targetPath),
        });
        if (moving) {
          const target = toRef(sidecar.targetPath);
          moves.push({
            transfer,
            source: toRef(sidecar.sourcePath),
            target,
            sourcePath: sidecar.sourcePath,
            targetPath: sidecar.targetPath,
            size: sidecarSource.size,
            mtimeMs: sidecarSource.mtimeMs,
            dev: sidecarSource.dev,
            ino: sidecarSource.ino,
          });
          publishedTargets.push(target);
        }
      }
    }
    const link = fileAssets.find((asset) => asset.type === "local" && asset.kind === "link");
    playedPaths.push(link?.type === "local" ? toPath(link.file) : layout.targetVideoPath);
    files.push({
      fileId: file.fileId,
      source: file.source,
      target: toRef(layout.targetVideoPath),
      entryIdentity: filesystemPathKey(await input.inventory.entryPath(layout.targetVideoPath)),
      sourceEntryIdentity: filesystemPathKey(await input.inventory.entryPath(sourcePath)),
      ...(placed && transfer !== "move"
        ? { retainedSourceIdentity: filesystemPathKey(await input.inventory.entryPath(sourcePath)) }
        : {}),
      size,
      modifiedAt,
      assets: fileAssets,
      fileInfo: file.fileInfo ?? file.scrape?.fileInfo,
      scrape: file.scrape,
    });
  }

  const first = input.members[0];
  const assets: DiscoveredAssets = { sceneImages: [], actorPhotos: [] };
  const within = (directory: string, filePath: string): string | undefined => {
    const name = relative(directory, filePath);
    return name &&
      name !== ".." &&
      !name.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) &&
      !isAbsolute(name)
      ? name
      : undefined;
  };
  const locationAssets = new Map<string, AssetRef>();
  const locations = new Map<string, (typeof input.members)[number]>();
  for (const file of input.members) {
    if (!locations.has(file.layout.metadataDir)) locations.set(file.layout.metadataDir, file);
  }
  for (const [metadataOutputDir, file] of locations) {
    const existing = file.existingAssets;
    const groups = [
      {
        key: "thumb" as const,
        paths: [input.assetDecisions?.thumb === "replace" ? downloaded.thumb : (downloaded.thumb ?? existing?.thumb)],
      },
      {
        key: "poster" as const,
        paths: [
          input.assetDecisions?.poster === "replace" ? downloaded.poster : (downloaded.poster ?? existing?.poster),
        ],
      },
      {
        key: "landscape" as const,
        paths: [downloaded.landscape ?? (downloaded.staleLandscape ? undefined : existing?.landscape)],
      },
      {
        key: "fanart" as const,
        paths: [
          input.assetDecisions?.fanart === "replace" ? downloaded.fanart : (downloaded.fanart ?? existing?.fanart),
        ],
      },
      {
        key: "trailer" as const,
        paths: [
          input.assetDecisions?.trailer === "replace" ? downloaded.trailer : (downloaded.trailer ?? existing?.trailer),
        ],
      },
      {
        key: "sceneImages" as const,
        paths: !input.naming.sceneImages
          ? []
          : downloaded.sceneImages.length
            ? downloaded.sceneImages
            : (existing?.sceneImages ?? []),
      },
      {
        key: "actorPhotos" as const,
        paths: input.actorPhotoPaths.length ? input.actorPhotoPaths : (existing?.actorPhotos ?? []),
      },
    ];
    for (const group of groups) {
      const targets: string[] = [];
      for (const sourcePath of group.paths) {
        if (!sourcePath) continue;
        const mappingKey = `${sourcePath}\0${metadataOutputDir}`;
        let targetPath = assetTargets.get(mappingKey);
        if (!targetPath) {
          const stagedName = input.stagingDir ? within(input.stagingDir, sourcePath) : undefined;
          targetPath = stagedName
            ? file.assetLayout.staged.get(stagedName.normalize("NFC"))
            : file.assetLayout.retained.get(sourcePath);
          if (!targetPath) throw new Error(`Publication asset has no declared destination: ${sourcePath}`);
          if (stagedName || sourcePath !== targetPath) {
            const target = toRef(targetPath);
            artifacts.push({
              sourcePath,
              targetPath,
              size: (await input.inventory.stats(sourcePath)).size,
              consume: Boolean(stagedName),
              // Kept files are moved or renamed in place, never left behind under their old names.
              removeSourcesAfterCommit:
                !stagedName && (input.relocateExistingArtifacts || file.layout.mode === "preserve")
                  ? [sourcePath]
                  : undefined,
            });
            publishedTargets.push(target);
            if (stagedName) downloadedTargets.add(targetPath);
          }
          assetTargets.set(mappingKey, targetPath);
          if (metadataOutputDir === first.layout.metadataDir) mapped.set(sourcePath, targetPath);
        }
        targets.push(targetPath);
      }
      const kind = group.key === "sceneImages" ? "scene" : group.key === "actorPhotos" ? "actor" : group.key;
      for (const targetPath of targets)
        locationAssets.set(`${kind}\0${targetPath}`, { type: "local", kind, file: toRef(targetPath) });
      if (metadataOutputDir !== first.layout.metadataDir) continue;
      if (group.key === "sceneImages" || group.key === "actorPhotos") assets[group.key] = [...new Set(targets)];
      else assets[group.key] = targets[0];
    }
  }

  const allowedNfoPaths = new Set(
    input.members.flatMap((file) =>
      getNfoWritePaths(file.layout.nfoPath, input.naming.nfoNaming).requiredPaths.map((path) => resolve(path)),
    ),
  );
  const existingNfoPath = first.existingNfoPath;
  const writtenAssets = {
    ...assets,
    downloaded: [...downloadedTargets],
    posterRecord: downloaded.posterRecord,
    landscapeRecord: downloaded.landscapeRecord,
  };
  let nfoPath = await input.writeNfo(writtenAssets, async (targetPath, data) => {
    if (!allowedNfoPaths.has(resolve(targetPath)))
      throw new Error(`NFO writer selected an undeclared layout destination: ${targetPath}`);
    const target = toRef(targetPath);
    artifacts.push({ targetPath, data });
    publishedTargets.push(target);
  });
  const writtenNfos = artifacts.filter(
    (a): a is Extract<WriteArtifact, { data: unknown }> =>
      a.targetPath.toLowerCase().endsWith(".nfo") && "data" in a && a.data !== undefined,
  );
  if (writtenNfos.length > 0) {
    for (const file of input.members) {
      const required = getNfoWritePaths(file.layout.nfoPath, input.naming.nfoNaming).requiredPaths;
      for (const reqPath of required) {
        if (!artifacts.some((a) => resolve(a.targetPath) === resolve(reqPath))) {
          const baseName = basename(reqPath);
          const match = writtenNfos.find((n) => basename(n.targetPath) === baseName) ?? writtenNfos[0];
          const target = toRef(reqPath);
          artifacts.push({ targetPath: reqPath, data: match.data });
          publishedTargets.push(target);
        }
      }
    }
  }
  if (!nfoPath && existingNfoPath) {
    const paths = getNfoWritePaths(first.layout.nfoPath, input.naming.nfoNaming);
    nfoPath = paths.canonicalPath;
    let content = await input.inventory.readNfo(existingNfoPath);
    if (content === undefined) throw new Error(`NFO source is missing: ${existingNfoPath}`);
    const relativeLayoutChanged =
      resolve(first.layout.existingMetadataDir) !== resolve(first.layout.metadataDir) ||
      [...mapped].some(([source, target]) => source !== target);
    if (relativeLayoutChanged) {
      const xmlOptions = { preserveOrder: true, ignoreAttributes: false, parseTagValue: false, trimValues: false };
      const document = new XMLParser(xmlOptions).parse(content);
      let referencesChanged = false;
      const rewriteReferences = (nodes: Record<string, unknown>[], asset = false): void => {
        for (const node of nodes) {
          for (const [key, value] of Object.entries(node)) {
            if (key === "#text" && asset && typeof value === "string") {
              const target = mapped.get(resolve(first.layout.existingMetadataDir, value));
              if (target) {
                const reference = relative(first.layout.metadataDir, target).replaceAll("\\", "/");
                if (reference !== value) {
                  node[key] = reference;
                  referencesChanged = true;
                }
              }
            } else if (Array.isArray(value)) {
              rewriteReferences(value, asset || ["thumb", "poster", "fanart", "trailer"].includes(key));
            }
          }
        }
      };
      rewriteReferences(document);
      if (referencesChanged) content = new XMLBuilder(xmlOptions).build(document);
    }
    for (const targetPath of paths.requiredPaths) {
      const target = toRef(targetPath);
      artifacts.push({ targetPath, data: content });
      publishedTargets.push(target);
    }
  }
  const kept = new Set(
    [...assetTargets.values(), ...artifacts.map((artifact) => artifact.targetPath)].map(spellingInsensitivePathKey),
  );
  // The new layout holds one NFO and image set per movie; owned files it does not carry (replaced NFOs, extra
  // per-part artwork) would otherwise stay behind unregistered.
  const obsolete = [
    ...new Set([
      ...(downloaded.staleLandscape ? [downloaded.staleLandscape] : []),
      ...(input.relocateExistingArtifacts
        ? [...input.members.flatMap((member) => member.existingNfoPath ?? []), ...(input.ownedAssetPaths ?? [])]
        : []),
    ]),
  ].filter((path) => !kept.has(spellingInsensitivePathKey(path)));
  if (obsolete.length > 0)
    for (const artifact of artifacts)
      artifact.removeSourcesAfterCommit = [...(artifact.removeSourcesAfterCommit ?? []), ...obsolete];

  const movieAssets: AssetRef[] = [...locationAssets.values(), ...featureAssets.values()];
  for (const kind of ["thumb", "poster", "fanart", "trailer"] as const) {
    const targetPath = assets[kind];
    const url = input.remoteData?.[`${kind}_source_url`] ?? input.remoteData?.[`${kind}_url`];
    if (!targetPath && url?.trim()) movieAssets.push({ type: "remote", kind, url });
  }
  if (!assets.sceneImages.length)
    movieAssets.push(
      ...(input.remoteData?.scene_images ?? []).map((url) => ({ type: "remote" as const, kind: "scene", url })),
    );
  if (nfoPath) {
    const nfoFiles = new Map<string, RootFileRef>();
    const canonical = toRef(nfoPath);
    nfoFiles.set(`${canonical.rootId}\0${canonical.relativePath}`, canonical);
    for (const target of publishedTargets)
      if (target.relativePath.toLowerCase().endsWith(".nfo"))
        nfoFiles.set(`${target.rootId}\0${target.relativePath}`, target);
    movieAssets.push(...[...nfoFiles.values()].map((file) => ({ type: "local" as const, kind: "nfo", file })));
  }
  for (const asset of input.retainedMovieAssets ?? []) {
    const key =
      asset.type === "local"
        ? `${asset.kind}\0${asset.file.rootId}\0${asset.file.relativePath}`
        : `${asset.kind}\0${asset.url}`;
    if (
      !movieAssets.some((candidate) =>
        candidate.type === "local"
          ? `${candidate.kind}\0${candidate.file.rootId}\0${candidate.file.relativePath}` === key
          : `${candidate.kind}\0${candidate.url}` === key,
      )
    )
      movieAssets.push(asset);
  }
  for (const artifact of artifacts) {
    if (mediaSources.has(resolve(artifact.targetPath)))
      throw new Error(`Artifact target cannot overwrite a source media file: ${artifact.targetPath}`);
  }
  return {
    folders: [...new Set(input.members.map((member) => member.layout.metadataDir))],
    assets,
    nfoPath,
    files,
    playedPaths,
    movieAssets,
    artifacts,
    moves,
    publishedTargets,
    protectedMediaFiles: [...mediaSources],
  };
};
