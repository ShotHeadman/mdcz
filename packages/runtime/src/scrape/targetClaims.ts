import { basename, dirname, join } from "node:path";
import { filesystemPathKey } from "@mdcz/media-store";
import { PublicationConflictError } from "../publication/conflicts";
import type { DirectoryInventory } from "./DirectoryInventory";
import { versionKey } from "./organize/versionSuffixes";

export interface ScrapeTargetMember {
  sourcePath: string;
  /** What a media server will play: the placed video, or the link to a video that stays at its source. */
  targetPath: string;
  link?: "symlink" | "strm";
}

/** The file names a run has given out. The first movie to claim a name gets it; a later one that needs it fails. */
export class ScrapeTargetClaims {
  private readonly names = new Set<string>();
  private readonly artifacts = new Set<string>();

  /** `videos` maps every video the run reads to its movie, so no movie writes a file over another one's source. */
  constructor(
    private readonly inventory: DirectoryInventory,
    private readonly videos: Map<string, string>,
  ) {}

  async claim(
    movieId: string,
    members: readonly ScrapeTargetMember[],
    artifactPaths: readonly string[],
  ): Promise<void> {
    const targets = await Promise.all(
      members.map(async (member) => {
        const path = await this.inventory.entryPath(member.targetPath);
        return { ...member, path, name: versionKey(path) };
      }),
    );
    for (const { sourcePath, path, name, link } of targets) {
      const source = filesystemPathKey(await this.inventory.entryPath(sourcePath));
      for (const entry of await this.inventory.mediaEntries(dirname(path))) {
        const existing = join(dirname(path), entry.name);
        if (versionKey(existing) !== name) continue;
        const occupant = link ? await this.inventory.linkedIdentity(link, existing) : filesystemPathKey(existing);
        if (occupant !== source)
          throw new PublicationConflictError(
            sourcePath,
            existing,
            "Target directory already contains a movie with the same name",
          );
      }
    }
    const artifacts = await Promise.all(
      artifactPaths
        // Movies of one actor share the photos in their folder's .actors; each writes the same photo.
        .filter((artifact) => basename(dirname(artifact)) !== ".actors")
        .map(async (path) => ({ path, key: filesystemPathKey(await this.inventory.entryPath(path)) })),
    );

    // No awaits from here on: movies become ready side by side, and two must not pass the checks for one name.
    for (const [index, { sourcePath, targetPath, path, name }] of targets.entries()) {
      if (targets.findIndex((target) => target.name === name) !== index)
        throw new PublicationConflictError(
          sourcePath,
          targetPath,
          "Multiple videos of the same movie get the same target name and neither their names nor their resolution tells them apart; please adjust naming rules",
        );
      if (this.names.has(name))
        throw new PublicationConflictError(sourcePath, targetPath, "Multiple movies have identical target filenames");
      if (this.artifacts.has(filesystemPathKey(path)))
        throw new PublicationConflictError(sourcePath, targetPath, "Generated file conflicts with video filename");
    }
    for (const { path, key } of artifacts) {
      if (this.artifacts.has(key))
        throw new PublicationConflictError(
          members[0].sourcePath,
          path,
          "Generated file paths for multiple movies conflict",
        );
      if ((this.videos.get(key) ?? movieId) !== movieId)
        throw new PublicationConflictError(members[0].sourcePath, path, "Generated file conflicts with video filename");
    }
    for (const { path, name } of targets) {
      this.names.add(name);
      this.videos.set(filesystemPathKey(path), movieId);
    }
    for (const { key } of artifacts) this.artifacts.add(key);
  }
}
