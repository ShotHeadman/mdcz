import { z } from "zod";
import { normalizeActorName, toUniqueActorNames } from "./actorNames";
import { createNameResolver, nameMappingKey } from "./nameMappings";
import type { ActorProfile, CrawlerData } from "./types";

export const LIBRARY_EDIT_FIELDS = ["studio", "publisher", "director", "series", "genres", "actors"] as const;
const scalarField = z.enum(["studio", "publisher", "director", "series"]);
const listField = z.enum(["genres", "actors"]);
const value = z.string().trim().min(1);

export const libraryEditSchema = z.discriminatedUnion("operation", [
  z.object({ field: scalarField, operation: z.literal("set"), value }),
  z.object({ field: scalarField, operation: z.literal("clear") }),
  z.object({ field: listField, operation: z.literal("add"), value }),
  z.object({ field: listField, operation: z.literal("remove"), value }),
  z.object({ field: listField, operation: z.literal("rename"), from: value, to: value }),
  // A name mapping applied to movies already published: what a scrape would now write, not someone's edit.
  z.object({ field: z.enum(LIBRARY_EDIT_FIELDS), operation: z.literal("map"), from: z.array(value).min(1), to: value }),
]);
export type LibraryEdit = z.infer<typeof libraryEditSchema>;

export const libraryEditStartInputSchema = z.object({
  ids: z
    .array(value)
    .min(1)
    .transform((ids) => [...new Set(ids)]),
  edit: libraryEditSchema,
});
export type LibraryEditStartInput = z.infer<typeof libraryEditStartInputSchema>;

export const libraryEditJobSchema = z.object({
  id: z.string(),
  edit: libraryEditSchema,
  status: z.enum(["running", "completed", "failed"]),
  current: z.number(),
  total: z.number(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  changed: z.number(),
  unchanged: z.number(),
  skipped: z.number(),
  failures: z.array(z.object({ id: z.string(), reason: z.string() })),
  error: z.string().nullable(),
});
export type LibraryEditJobDto = z.infer<typeof libraryEditJobSchema>;

/** Null means the operation leaves this movie alone. Inputs are never mutated. */
export const applyLibraryEdit = (data: CrawlerData, edit: LibraryEdit): CrawlerData | null => {
  if (edit.operation === "map") return applyNameMap(data, edit);
  if (edit.operation === "set" || edit.operation === "clear") {
    const next = edit.operation === "set" ? edit.value : undefined;
    if ((data[edit.field] ?? "") === (next ?? "")) return null;
    return { ...data, [edit.field]: next };
  }

  const key = edit.field === "actors" ? normalizeActorName : (name: string) => name;
  const names = data[edit.field];
  const source = key(edit.operation === "rename" ? edit.from : edit.value);
  const hasSource = names.some((name) => key(name) === source);
  if (edit.operation === "add") {
    return hasSource ? null : { ...data, [edit.field]: [...names, edit.value] };
  }
  if (!hasSource) return null;
  const destination = edit.operation === "rename" ? key(edit.to) : undefined;
  const hasDestination = names.some((name) => key(name) === destination && key(name) !== source);
  const next = names.flatMap((name) => {
    if (key(name) !== source) return [name];
    return edit.operation === "rename" && !hasDestination ? [edit.to] : [];
  });
  if (next.length === names.length && next.every((name, index) => name === names[index])) return null;
  const result = { ...data, [edit.field]: next };
  if (edit.field === "actors") {
    result.actor_profiles = data.actor_profiles?.flatMap((profile) => {
      if (key(profile.name) !== source) return [profile];
      return edit.operation === "rename" && !hasDestination ? [{ ...profile, name: edit.to }] : [];
    });
  }
  return result;
};

const applyNameMap = (data: CrawlerData, edit: Extract<LibraryEdit, { operation: "map" }>): CrawlerData | null => {
  const resolve = createNameResolver([{ name: edit.to, aliases: edit.from }]);
  const rename = (name: string) => resolve(name)?.name ?? name;
  if (edit.field !== "genres" && edit.field !== "actors") {
    const current = data[edit.field];
    return current && rename(current) !== current ? { ...data, [edit.field]: edit.to } : null;
  }
  const names = data[edit.field];
  const next = toUniqueActorNames(names.map(rename));
  if (next.length === names.length && next.every((name, index) => name === names[index])) return null;
  if (edit.field === "genres" || !data.actor_profiles) return { ...data, [edit.field]: next };

  // Profiles that now share a name become one; the spellings it replaced stay as aliases for photo lookups.
  const profiles = new Map<string, ActorProfile>();
  for (const profile of data.actor_profiles) {
    const name = rename(profile.name);
    const key = nameMappingKey(name);
    const kept = profiles.get(key) ?? { ...profile, name };
    const aliases = toUniqueActorNames([...(kept.aliases ?? []), ...(profile.aliases ?? []), profile.name]).filter(
      (alias) => nameMappingKey(alias) !== key,
    );
    profiles.set(key, aliases.length ? { ...kept, aliases } : kept);
  }
  return { ...data, actors: next, actor_profiles: [...profiles.values()] };
};
