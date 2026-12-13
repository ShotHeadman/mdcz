import { normalizeActorName, toUniqueActorNames } from "./actorNames";
import type { ActorProfile, CrawlerData } from "./types";

export const ACTOR_PROFILE_METADATA_FIELDS = [
  "description",
  "photo_url",
  "birth_date",
  "birth_place",
  "blood_type",
  "height_cm",
  "bust_cm",
  "waist_cm",
  "hip_cm",
  "cup_size",
] as const;

export type ActorProfileMetadataField = (typeof ACTOR_PROFILE_METADATA_FIELDS)[number];

const cleanName = (value: string | undefined) => value?.trim().replace(/\s+/gu, " ") || undefined;

export const hasActorProfileFieldValue = (value: unknown): boolean => {
  if (typeof value === "number") {
    return Number.isFinite(value);
  }

  if (typeof value === "string") {
    return value.trim().length > 0;
  }

  return false;
};

export const mergeActorProfiles = (profiles: readonly ActorProfile[]): ActorProfile | null => {
  const valid = profiles.filter((profile) => profile.name.trim());
  const name = cleanName(valid[0]?.name);
  if (!name) return null;
  const key = normalizeActorName(name);
  const aliases = toUniqueActorNames(
    valid.flatMap((profile) => profile.aliases ?? []),
    cleanName,
  ).filter((alias) => normalizeActorName(alias) !== key);
  const merged: ActorProfile = { name, aliases: aliases.length ? aliases : undefined };
  for (const field of ACTOR_PROFILE_METADATA_FIELDS) {
    const value = valid.find((profile) => hasActorProfileFieldValue(profile[field]))?.[field];
    if (value !== undefined) Object.assign(merged, { [field]: typeof value === "string" ? value.trim() : value });
  }
  return merged;
};

export const renameActors = (
  data: CrawlerData,
  rename: (name: string) => string,
): Pick<CrawlerData, "actors" | "actor_profiles"> => {
  const profilesByName = new Map<string, ActorProfile[]>();
  const addProfile = (profile: ActorProfile) => {
    const key = normalizeActorName(profile.name);
    const group = profilesByName.get(key);
    if (group) group.push(profile);
    else profilesByName.set(key, [profile]);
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
    .map(mergeActorProfiles)
    .filter((profile): profile is ActorProfile => Boolean(profile));
  return {
    actors: actors.length > 0 ? actors : data.actors,
    actor_profiles: actor_profiles.length > 0 ? actor_profiles : data.actor_profiles,
  };
};
