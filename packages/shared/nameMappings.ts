import { z } from "zod";
import { normalizeActorName, toTrimmedActorName, toUniqueActorNames } from "./actorNames";
import type { ConfigIssueCode } from "./config";

/** The fields whose values name mappings unify, in the order the mapping tool lists them. */
export const NAME_MAPPING_FIELDS = ["actors", "genres", "studio", "publisher", "director", "series"] as const;
export type NameMappingField = (typeof NAME_MAPPING_FIELDS)[number];

/**
 * The name MDCz writes, and the spellings that become it. A name a mapping lists, as its name or an alias, is never
 * looked up in the built-in tables, so a mapping without aliases keeps a name as written.
 */
export interface NameMapping {
  name: string;
  aliases: string[];
}

export type NameMappings = Record<NameMappingField, NameMapping[]>;

/** Spellings that differ only in width, spacing or case are one name. */
export const nameMappingKey = normalizeActorName;

export const nameMappingListSchema = z
  .array(z.object({ name: z.string(), aliases: z.array(z.string()) }))
  .default([])
  .superRefine((mappings, ctx) => {
    const owners = new Map<string, number>();
    for (const [index, mapping] of mappings.entries()) {
      for (const [at, raw] of [mapping.name, ...mapping.aliases].entries()) {
        const path = at === 0 ? [index, "name"] : [index, "aliases", at - 1];
        const name = toTrimmedActorName(raw);
        if (!name) {
          const message: ConfigIssueCode = at === 0 ? "mappingNameEmpty" : "mappingAliasEmpty";
          ctx.addIssue({ code: "custom", path, message });
          continue;
        }
        const owner = owners.get(nameMappingKey(name));
        if (owner !== undefined && owner !== index) {
          ctx.addIssue({ code: "custom", path, message: "mappingAliasConflict" satisfies ConfigIssueCode });
          continue;
        }
        owners.set(nameMappingKey(name), index);
      }
    }
  })
  .transform((mappings) =>
    mappings.map((mapping): NameMapping => {
      const name = mapping.name.trim();
      return {
        name,
        aliases: toUniqueActorNames(mapping.aliases).filter((alias) => nameMappingKey(alias) !== nameMappingKey(name)),
      };
    }),
  );

export const BRAND_MAPPINGS = nameMappingListSchema.parse([
  { name: "SOD", aliases: ["SOFT ON DEMAND", "ソフト・オン・デマンド", "ソフトオンデマンド"] },
  { name: "SODクリエイト", aliases: ["SOD CREATE"] },
  { name: "SOD STAR", aliases: ["SODスター"] },
  { name: "SOD女子社員", aliases: [] },
  { name: "S1 NO.1 STYLE", aliases: ["エスワン ナンバーワンスタイル", "エスワン", "S1 STYLE"] },
  { name: "PRESTIGE", aliases: ["プレステージ", "蚊香社"] },
  { name: "FALENO", aliases: ["ファレノ"] },
  { name: "DAHLIA", aliases: ["ダリア"] },
  { name: "KMP", aliases: ["K.M.P", "KM Produce", "KM-Produce", "ケイ・エム・プロデュース", "ケイエムプロデュース"] },
  { name: "Madonna", aliases: ["マドンナ", "玛丹娜", "瑪丹娜", "麦当娜", "麥當娜"] },
  { name: "IDEA POCKET", aliases: ["アイデアポケット", "IP社"] },
  { name: "ATTACKERS", aliases: ["アタッカーズ"] },
  { name: "Natural High", aliases: ["ナチュラルハイ"] },
  { name: "Tokyo-Hot", aliases: ["Tokyo Hot", "东京热", "東京熱", "东热", "東熱"] },
  { name: "溜池ゴロー", aliases: ["溜池五郎", "Tameike Goro"] },
  { name: "kira☆kira", aliases: ["kirakira", "キラキラ"] },
  { name: "E-BODY", aliases: ["E BODY"] },
  { name: "本中", aliases: ["Honnaka"] },
  { name: "無垢", aliases: ["无垢", "Muku"] },
  { name: "ナンパJAPAN", aliases: ["Nanpa Japan"] },
  { name: "MOODYZ", aliases: ["ムーディーズ"] },
  { name: "MAXING", aliases: ["マキシング"] },
  { name: "アリスJAPAN", aliases: ["ALICE JAPAN", "アリスジャパン"] },
  { name: "PREMIUM", aliases: ["プレミアム"] },
  { name: "WANZ FACTORY", aliases: ["ワンズファクトリー"] },
]);

export const nameMappingsSchema = z.object({
  actors: nameMappingListSchema,
  genres: nameMappingListSchema,
  studio: nameMappingListSchema,
  publisher: nameMappingListSchema,
  director: nameMappingListSchema,
  series: nameMappingListSchema,
});

type NameResolver = (value: string) => NameMapping | undefined;

// Rule edits replace the list, so its identity also identifies the index.
const resolvers = new WeakMap<readonly NameMapping[], NameResolver>();

export const createNameResolver = (mappings: readonly NameMapping[]): NameResolver => {
  const cached = resolvers.get(mappings);
  if (cached) return cached;
  const index = new Map<string, NameMapping>();
  for (const mapping of mappings) {
    for (const name of [mapping.name, ...mapping.aliases]) index.set(nameMappingKey(name), mapping);
  }
  const resolve: NameResolver = (value) => index.get(nameMappingKey(value.trim()));
  resolvers.set(mappings, resolve);
  return resolve;
};

/**
 * Puts `names` under the mapping called `name`, which takes the place of any mapping that listed `name` or had one of
 * `names` as its name, and keeps all their spellings. Other mappings give up the spellings it takes.
 */
export const mergeNameMappings = (
  mappings: readonly NameMapping[],
  names: readonly string[],
  name: string,
): NameMapping[] => {
  const target = createNameResolver(mappings)(name);
  const keys = new Set(names.map(nameMappingKey));
  const absorbed = mappings.filter((mapping) => mapping === target || keys.has(nameMappingKey(mapping.name)));
  const spellings = toUniqueActorNames([
    ...absorbed.flatMap((mapping) => [mapping.name, ...mapping.aliases]),
    ...names,
  ]);
  const taken = new Set([name, ...spellings].map(nameMappingKey));
  const merged = {
    name: name.trim(),
    aliases: spellings.filter((spelling) => nameMappingKey(spelling) !== nameMappingKey(name)),
  };
  const others = mappings
    .filter((mapping) => !absorbed.includes(mapping))
    .map((mapping) => ({
      ...mapping,
      aliases: mapping.aliases.filter((alias) => !taken.has(nameMappingKey(alias))),
    }));
  const at = mappings.findIndex((mapping) => absorbed.includes(mapping));
  others.splice(at < 0 ? others.length : at, 0, merged);
  return others;
};

/** The name to look an actor up by, and every spelling to try: a mapping that lists any of them, else the first. */
export const resolveNameCandidates = (
  mappings: readonly NameMapping[],
  values: ReadonlyArray<string | undefined | null>,
): { canonicalName: string; aliases: string[] } => {
  const names = toUniqueActorNames(values);
  const resolve = createNameResolver(mappings);
  const mapping = names.map(resolve).find(Boolean);
  const canonicalName = mapping?.name ?? names[0] ?? "";
  return {
    canonicalName,
    aliases: canonicalName ? toUniqueActorNames([canonicalName, ...(mapping?.aliases ?? []), ...names]) : [],
  };
};

/** The bundled genre table, which translation applies to the genres no mapping of the user's lists. */
export interface BuiltInNameMappings {
  genres: NameMapping[];
  /** Genres translation drops instead of publishing. */
  removedGenres: string[];
}

export interface NameMappingSourcesResponse {
  /** Every value each field holds across the library, with how many movies hold it, most common first. */
  library: Record<NameMappingField, { name: string; count: number }[]>;
  builtIn: BuiltInNameMappings;
}

export interface StageNamesResponse {
  /** The library's actors whose stage names were checked recently, of all its actors. */
  checked: number;
  total: number;
  /** Each group holds every name known for one performer whose movies the library files under two or more of them. */
  splits: string[][];
  /** The check under way, or the last one. */
  run: { running: boolean; pending: number; checked: number; failed: number; error: string | null };
}

export const nameMappingApplyInputSchema = z.object({
  field: z.enum(NAME_MAPPING_FIELDS),
  name: z.string().trim().min(1),
  aliases: z.array(z.string().trim().min(1)).min(1),
});
export type NameMappingApplyInput = z.infer<typeof nameMappingApplyInputSchema>;
