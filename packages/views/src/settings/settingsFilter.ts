import { allTranslations } from "../i18n";
import type { FieldEntry } from "./settingsRegistry";

export { valuesEqual } from "./autoSaveUtils";

export interface ParsedSettingsQuery {
  raw: string;
  textTerms: string[];
  modified: boolean;
  hasFilters: boolean;
}

export interface SettingsFilterState {
  parsedQuery: ParsedSettingsQuery;
  showAdvanced: boolean;
  modifiedKeys: ReadonlySet<string>;
  target?: "desktop" | "server";
}

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

function entrySearchText(entry: FieldEntry): string {
  const texts = allTranslations((messages) => messages.settingsFields.fields[entry.key]);
  return normalize(
    texts
      .flatMap((text) => [text.label, text.description, ...(text.aliases ?? [])])
      .filter(Boolean)
      .join(" "),
  );
}

export function parseSettingsQuery(query: string, onlyModified = false): ParsedSettingsQuery {
  const textTerms = query.trim().split(/\s+/u).map(normalize).filter(Boolean);
  return {
    raw: query,
    textTerms,
    modified: onlyModified,
    hasFilters: textTerms.length > 0 || onlyModified,
  };
}

export function isFieldVisible(entry: FieldEntry, state: SettingsFilterState): boolean {
  const { parsedQuery, showAdvanced, modifiedKeys } = state;

  if (entry.visibility === "hidden") {
    return false;
  }
  if (state.target === "server" && (entry.key.startsWith("shortcuts.") || entry.key.startsWith("ui."))) {
    return false;
  }
  if (state.target === "desktop" && (entry.key.startsWith("automation.") || entry.key.startsWith("notifications."))) {
    return false;
  }

  if (entry.visibility === "advanced" && !showAdvanced) {
    return false;
  }

  if (parsedQuery.modified && !modifiedKeys.has(entry.key)) {
    return false;
  }

  if (parsedQuery.textTerms.length > 0) {
    const haystack = entrySearchText(entry);
    if (!parsedQuery.textTerms.every((term) => haystack.includes(term))) {
      return false;
    }
  }

  return true;
}

export function getVisibleEntries(entries: FieldEntry[], state: SettingsFilterState): FieldEntry[] {
  return entries.filter((entry) => isFieldVisible(entry, state));
}
