import { toUniqueActorNames } from "@mdcz/shared/actorNames";
import { renameActors } from "@mdcz/shared/actorProfile";
import { BRAND_MAPPINGS, createNameResolver, NAME_MAPPING_FIELDS, type NameMappings } from "@mdcz/shared/nameMappings";
import type { CrawlerData } from "@mdcz/shared/types";

const resolveBrand = createNameResolver(BRAND_MAPPINGS);

/**
 * Writes every value a name mapping lists as the mapping's name. An actor's other spellings stay on its profile as
 * aliases, which photo and biography lookups search by. Fields in `kept` hold the NFO's values and are left alone.
 */
export const applyNameMappings = (
  data: CrawlerData,
  mappings: NameMappings,
  kept: ReadonlySet<keyof CrawlerData> = new Set(),
): CrawlerData => {
  const result = { ...data };
  for (const field of NAME_MAPPING_FIELDS) {
    if (kept.has(field)) continue;
    const resolve = createNameResolver(mappings[field]);
    const rename = (value: string) => resolve(value)?.name ?? value.trim();
    // Actors always pass, so profiles that several sites sent under one name merge into one.
    if (field === "actors") Object.assign(result, renameActors(result, rename));
    else if (field === "studio" || field === "publisher") {
      const value = result[field];
      if (!value) continue;
      const brand = resolveBrand(value);
      result[field] = resolve(value)?.name ?? (brand ? rename(brand.name) : value);
    } else if (mappings[field].length === 0) continue;
    else if (field === "genres") result.genres = toUniqueActorNames(result.genres.map(rename));
    else if (result[field]) result[field] = rename(result[field]);
  }
  return result;
};
