import path from "node:path";
import type { LibraryRepository } from "@mdcz/persistence";
import {
  ActorSourceProvider,
  ActorSourceRegistry,
  AvbaseActorSource,
  AvjohoActorSource,
  GfriendsActorSource,
  LocalActorSource,
  MinnanoActorSource,
  OfficialActorSource,
} from "@mdcz/runtime/actorSource";
import type { CookieResolver, NetworkClient } from "@mdcz/runtime/network";
import type { ActorImageService } from "@mdcz/runtime/scrape";
import { runtimeLoggerService } from "@mdcz/runtime/shared";
import { normalizeActorName } from "@mdcz/shared/actorNames";
import type { Website } from "@mdcz/shared/enums";
import type { ServerConfigService } from "./services/configService";

export const serverActorImageCacheRoot = (config: ServerConfigService): string =>
  path.join(config.runtimePaths.dataDir, "actor-image-cache");

export const createServerActorSourceProvider = (
  networkClient: NetworkClient,
  actorImageService: ActorImageService,
  getLibrary: () => Promise<LibraryRepository>,
  avjohoCookieResolver?: CookieResolver,
): ActorSourceProvider =>
  new ActorSourceProvider({
    logger: runtimeLoggerService.getLogger("ActorSource"),
    registry: new ActorSourceRegistry([
      new LocalActorSource({
        actorImageService,
        // Sites and media servers space the same name differently.
        findLibraryActor: async (name) => {
          const library = await getLibrary();
          const key = normalizeActorName(name);
          const record = library.actorRecord(library.actorNames().filter((each) => normalizeActorName(each) === key));
          return {
            photoPaths: record.photoPaths,
            sourceHints: record.origins.map(({ website, studio, publisher }) => ({
              website: (website as Website | null) ?? undefined,
              studio: studio ?? undefined,
              publisher: publisher ?? undefined,
            })),
          };
        },
      }),
      new OfficialActorSource({ networkClient }),
      new GfriendsActorSource({ networkClient }),
      // Only desktop can pass Avjoho's browser check in a hidden window; elsewhere its session challenge path runs.
      new AvjohoActorSource({ networkClient, cookieResolver: avjohoCookieResolver }),
      new AvbaseActorSource({ networkClient }),
      new MinnanoActorSource({ networkClient }),
    ]),
  });
