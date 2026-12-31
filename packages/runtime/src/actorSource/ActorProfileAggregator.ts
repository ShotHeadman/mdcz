import { normalizeActorName, toUniqueActorNames } from "@mdcz/shared/actorNames";
import { ACTOR_PROFILE_METADATA_FIELDS, hasActorProfileFieldValue } from "@mdcz/shared/actorProfile";
import type { Configuration } from "@mdcz/shared/config";
import type { ActorProfile } from "@mdcz/shared/types";
import type { ActorLookupQuery, ActorLookupResult, ActorSourceName, ActorSourceResult } from "./types";

type OverviewProfileField = Exclude<(typeof ACTOR_PROFILE_METADATA_FIELDS)[number], "photo_url">;

const OVERVIEW_PROFILE_FIELDS = ACTOR_PROFILE_METADATA_FIELDS.filter(
  (field): field is OverviewProfileField => field !== "photo_url",
);
const STRUCTURED_OVERVIEW_FIELDS = OVERVIEW_PROFILE_FIELDS.filter((field) => field !== "description");
const PRIMARY_OVERVIEW_MIN_SCORE = 2;

const pickProfileField = (
  results: ActorSourceResult[],
  order: readonly ActorSourceName[],
  field: (typeof ACTOR_PROFILE_METADATA_FIELDS)[number],
): { source?: ActorSourceName; value?: ActorProfile[typeof field] } => {
  for (const sourceName of order) {
    const result = results.find((entry) => entry.source === sourceName && entry.success);
    const value = result?.profile?.[field];
    if (hasActorProfileFieldValue(value)) {
      return { source: sourceName, value };
    }
  }

  return {};
};

const normalizeName = (value: string | undefined): string | undefined => {
  const normalized = value?.trim();
  return normalized ? normalized : undefined;
};

const countStructuredOverviewFields = (profile: ActorProfile): number => {
  return STRUCTURED_OVERVIEW_FIELDS.reduce(
    (count, field) => count + (hasActorProfileFieldValue(profile[field]) ? 1 : 0),
    0,
  );
};

const describeOverviewQuality = (profile: ActorProfile): number => {
  const structuredFieldCount = countStructuredOverviewFields(profile);
  const description = normalizeName(profile.description);
  const descriptionScore = !description ? 0 : description.length >= 160 ? 2 : description.length >= 80 ? 1.5 : 1;

  return structuredFieldCount + descriptionScore;
};

const hasOverviewContent = (profile: ActorProfile): boolean => {
  return OVERVIEW_PROFILE_FIELDS.some((field) => hasActorProfileFieldValue(profile[field]));
};

// Sources search by name, so one that lists another birth date or height found another actress of that name. Other facts
// differ between sources for the same actress: agencies revise measurements, and birthplaces vary in detail.
const agreesWith = (primary: ActorProfile, other: ActorProfile): boolean =>
  (["birth_date", "height_cm"] as const).every(
    (field) =>
      !hasActorProfileFieldValue(primary[field]) ||
      !hasActorProfileFieldValue(other[field]) ||
      primary[field] === other[field],
  );

const pickPrimaryOverviewResult = (
  results: ActorSourceResult[],
  order: readonly ActorSourceName[],
): ActorSourceResult | undefined => {
  const prioritized = order.flatMap((sourceName) => {
    const result = results.find((entry) => entry.source === sourceName && entry.success && entry.profile);
    return result?.profile && hasOverviewContent(result.profile) ? [result] : [];
  });

  return (
    prioritized.find(
      (result) => result.profile && describeOverviewQuality(result.profile) >= PRIMARY_OVERVIEW_MIN_SCORE,
    ) ?? prioritized[0]
  );
};

export class ActorProfileAggregator {
  aggregate(configuration: Configuration, query: ActorLookupQuery, results: ActorSourceResult[]): ActorLookupResult {
    const profiles = results.flatMap((result) => (result.success && result.profile ? [result.profile] : []));
    const primaryOverviewResult = pickPrimaryOverviewResult(results, configuration.personSync.personOverviewSources);
    const photoSource = pickProfileField(results, configuration.personSync.personImageSources, "photo_url");
    const primaryProfile = primaryOverviewResult?.profile;
    const mergedName =
      normalizeName(primaryProfile?.name) ??
      normalizeName(profiles.find((profile) => normalizeName(profile.name))?.name) ??
      query.name.trim();
    const aliases = toUniqueActorNames([
      ...(query.aliases ?? []),
      ...(primaryProfile?.aliases ?? []),
      ...(!primaryProfile ? profiles.flatMap((profile) => profile.aliases ?? []) : []),
    ]).filter((alias) => normalizeActorName(alias) !== normalizeActorName(mergedName));

    const profile: ActorProfile = {
      name: mergedName,
      aliases: aliases.length > 0 ? aliases : undefined,
    };

    const profileSources: Partial<Record<(typeof ACTOR_PROFILE_METADATA_FIELDS)[number], ActorSourceName>> = {};

    // A field the primary source lacks comes from the next agreeing source that has it: an agency profile without a
    // birthplace still gets avjoho's, and one that lists only facts still gets a bio text.
    const fillResults = results.filter(
      (result) => !primaryProfile || !result.profile || agreesWith(primaryProfile, result.profile),
    );
    for (const field of OVERVIEW_PROFILE_FIELDS) {
      const primaryValue = primaryProfile?.[field];
      const { source, value } =
        primaryOverviewResult && hasActorProfileFieldValue(primaryValue)
          ? { source: primaryOverviewResult.source, value: primaryValue }
          : pickProfileField(fillResults, configuration.personSync.personOverviewSources, field);
      if (!source || !hasActorProfileFieldValue(value)) {
        continue;
      }

      Object.assign(profile, { [field]: value });
      profileSources[field] = source;
    }

    if (typeof photoSource.value === "string" && photoSource.value.trim().length > 0) {
      profile.photo_url = photoSource.value;
      if (photoSource.source) {
        profileSources.photo_url = photoSource.source;
      }
    }

    return {
      profile,
      profileSources,
      sourceResults: results,
      warnings: results.flatMap((result) => result.warnings),
    };
  }
}
