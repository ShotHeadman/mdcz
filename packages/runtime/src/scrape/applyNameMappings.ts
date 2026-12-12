import { normalizeActorName, toUniqueActorNames } from "@mdcz/shared/actorNames";
import { BRAND_MAPPINGS, createNameResolver, NAME_MAPPING_FIELDS, type NameMappings } from "@mdcz/shared/nameMappings";
import type { ActorProfile, CrawlerData } from "@mdcz/shared/types";
import { mergeActorProfiles } from "./actorImage/utils";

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

const renameActors = (
  data: CrawlerData,
  rename: (name: string) => string,
): Pick<CrawlerData, "actors" | "actor_profiles"> => {
  const profilesByName = new Map<string, ActorProfile[]>();
  const addProfile = (profile: ActorProfile) => {
    const key = normalizeActorName(profile.name);
    profilesByName.set(key, [...(profilesByName.get(key) ?? []), profile]);
  };

  for (const profile of data.actor_profiles ?? []) {
    const name = rename(profile.name);
    if (!name) continue;
    addProfile({ ...profile, name, aliases: toUniqueActorNames([...(profile.aliases ?? []), profile.name]) });
  }
  for (const original of data.actors) {
    const name = rename(original);
    if (name && normalizeActorName(original) !== normalizeActorName(name))
      addProfile({ name, aliases: [original.trim()] });
  }

  const actors = toUniqueActorNames(data.actors.map(rename));
  const actor_profiles = Array.from(profilesByName.values())
    .map((profiles) => mergeActorProfiles(profiles))
    .filter((profile): profile is ActorProfile => Boolean(profile));
  return {
    actors: actors.length > 0 ? actors : data.actors,
    actor_profiles: actor_profiles.length > 0 ? actor_profiles : data.actor_profiles,
  };
};
