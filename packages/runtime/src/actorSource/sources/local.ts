import { parse } from "node:path";
import { pathExists } from "@mdcz/runtime/scrape/utils/filesystem";
import { sanitizePathSegment } from "@mdcz/runtime/scrape/utils/path";
import { toErrorMessage } from "@mdcz/runtime/shared";
import { normalizeActorName } from "@mdcz/shared/actorNames";
import type { Configuration } from "@mdcz/shared/config";
import { mergeActorSourceHints } from "../sourceHints";
import type { ActorLookupQuery, ActorSourceHint, ActorSourceResult, BaseActorSource } from "../types";

/** The slice of the actor image service this source needs — hosts own where the image cache lives. */
export interface LocalActorImageResolver {
  resolveLocalImage(configuration: Configuration, actorNames: string[]): Promise<string | undefined>;
}

/** What the library recorded about the movies an actor appears in. */
export interface LibraryActorRecord {
  /** Actor photos kept beside those movies, co-stars' included. */
  photoPaths: string[];
  sourceHints: ActorSourceHint[];
}

export interface LocalActorSourceDependencies {
  actorImageService?: LocalActorImageResolver;
  findLibraryActor?: (name: string) => Promise<LibraryActorRecord>;
}

export class LocalActorSource implements BaseActorSource {
  readonly name = "local" as const;

  constructor(private readonly deps: LocalActorSourceDependencies = {}) {}

  async lookup(configuration: Configuration, query: ActorLookupQuery): Promise<ActorSourceResult> {
    try {
      const name = query.name.trim();
      const library = await this.deps.findLibraryActor?.(name);
      let photoPath = await this.deps.actorImageService?.resolveLocalImage(configuration, [
        name,
        ...(query.aliases ?? []),
      ]);
      if (!photoPath) {
        // Movie-local photos are found by the file name ActorPhotoMaterializer gives them.
        const photoName = normalizeActorName(sanitizePathSegment(name));
        for (const path of library?.photoPaths ?? []) {
          if (normalizeActorName(parse(path).name) !== photoName || !(await pathExists(path))) continue;
          photoPath = path;
          break;
        }
      }

      return {
        source: this.name,
        success: true,
        profile: { name, photo_url: photoPath },
        warnings: [],
        sourceHints: mergeActorSourceHints(library?.sourceHints),
      };
    } catch (error) {
      return {
        source: this.name,
        success: false,
        warnings: [`Failed to load local actor data: ${toErrorMessage(error)}`],
      };
    }
  }
}
