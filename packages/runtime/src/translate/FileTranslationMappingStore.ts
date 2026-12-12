import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { BuiltInNameMappings } from "@mdcz/shared/nameMappings";
import { normalizeTermKey } from "../scrape/translate/shared";
import type { TranslationMappingStore } from "../scrape/translate/types";

interface GenreTable {
  /** Terms that are dropped instead of published. */
  remove: string[];
  entries: { canonical: string; aliases: string[] }[];
}

const GENRE_FILE = "mapping_info.json";

export class FileTranslationMappingStore implements TranslationMappingStore {
  private data?: Promise<{ table: GenreTable; index: Map<string, string> }>;

  constructor(private readonly directory: string) {}

  async findMappedGenreName(value: string): Promise<string | null> {
    return (await this.load()).index.get(normalizeTermKey(value)) ?? null;
  }

  async tables(): Promise<BuiltInNameMappings> {
    const { table } = await this.load();
    return {
      genres: table.entries.map(({ canonical, aliases }) => ({ name: canonical, aliases })),
      removedGenres: table.remove,
    };
  }

  private load() {
    this.data ??= (async () => {
      const table: GenreTable = JSON.parse(await readFile(join(this.directory, GENRE_FILE), "utf8"));
      const index = new Map<string, string>();
      const owners = new Map<string, string>();
      const terms = [
        ...table.remove.map((term) => ({ term, mapped: "", owner: "remove" })),
        ...table.entries.flatMap(({ canonical, aliases }) =>
          [canonical, ...aliases].map((term) => ({ term, mapped: canonical.trim(), owner: canonical })),
        ),
      ];
      for (const { term, mapped, owner } of terms) {
        const key = normalizeTermKey(term);
        if (!key) throw new Error(`Empty mapping term in ${GENRE_FILE} (${owner})`);
        const existing = owners.get(key);
        if (existing !== undefined) {
          throw new Error(`Duplicate mapping term "${term}" in ${GENRE_FILE}: "${existing}" vs "${owner}"`);
        }
        owners.set(key, owner);
        index.set(key, mapped);
      }
      return { table, index };
    })();
    return this.data;
  }
}
