import type { FileTranslationMappingStore } from "@mdcz/runtime/translate";
import type { LibraryEditJobDto } from "@mdcz/shared/libraryEdit";
import {
  NAME_MAPPING_FIELDS,
  type NameMappingApplyInput,
  type NameMappingSourcesResponse,
  nameMappingKey,
  type StageNamesResponse,
} from "@mdcz/shared/nameMappings";
import type { LibraryEditService } from "./libraryEditService";
import type { ServerPersistenceService } from "./persistenceService";
import type { StageNameChecker } from "./stageNameChecker";

export class NameMappingService {
  constructor(
    private readonly persistence: ServerPersistenceService,
    private readonly mappingStore: Pick<FileTranslationMappingStore, "tables">,
    private readonly libraryEdit: Pick<LibraryEditService, "start">,
    private readonly checker: Pick<StageNameChecker, "checkLibrary" | "cancel" | "summary">,
  ) {}

  async sources(): Promise<NameMappingSourcesResponse> {
    const { library } = (await this.persistence.getState()).repositories;
    return {
      library: Object.fromEntries(
        NAME_MAPPING_FIELDS.map((field) => [field, library.crawlerFieldValueCounts({}, field)]),
      ) as NameMappingSourcesResponse["library"],
      builtIn: await this.mappingStore.tables(),
    };
  }

  async stageNames(): Promise<StageNamesResponse> {
    return await this.checker.summary(await this.libraryActors());
  }

  /** Checks the library's actors not checked recently, in the background, and the new ones scrapes meet from then on. */
  async checkStageNames(): Promise<StageNamesResponse> {
    const actors = await this.libraryActors();
    await this.checker.checkLibrary(actors.map((value) => value.name));
    return await this.checker.summary(actors);
  }

  async cancelStageNameCheck(): Promise<StageNamesResponse> {
    this.checker.cancel();
    return await this.stageNames();
  }

  /** Writes a mapping into the movies that hold one of its spellings; null when none does. */
  async applyToLibrary(input: NameMappingApplyInput): Promise<LibraryEditJobDto | null> {
    const { library } = (await this.persistence.getState()).repositories;
    const keys = new Set([input.name, ...input.aliases].map(nameMappingKey));
    const spellings = library
      .crawlerFieldValueCounts({}, input.field)
      .map((value) => value.name)
      .filter((name) => name !== input.name && keys.has(nameMappingKey(name)));
    const ids = library.idsWithCrawlerFieldValues(input.field, spellings);
    if (!ids.length) return null;
    return await this.libraryEdit.start({
      ids,
      edit: { field: input.field, operation: "map", from: input.aliases, to: input.name },
    });
  }

  private async libraryActors() {
    return (await this.persistence.getState()).repositories.library.crawlerFieldValueCounts({}, "actors");
  }
}
