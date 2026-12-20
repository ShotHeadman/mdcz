import { allTranslations } from "../i18n";
import type { FieldEntry } from "./settingsRegistry";

export { valuesEqual } from "./autoSaveUtils";

export interface ParsedSettingsQuery {
  raw: string;
  textTerms: string[];
  hasFilters: boolean;
}

export interface SettingsFilterState {
  parsedQuery: ParsedSettingsQuery;
  showAdvanced: boolean;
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

export function parseSettingsQuery(query: string): ParsedSettingsQuery {
  const textTerms = query.trim().split(/\s+/u).map(normalize).filter(Boolean);
  return {
    raw: query,
    textTerms,
    hasFilters: textTerms.length > 0,
  };
}

export function isFieldVisible(entry: FieldEntry, state: SettingsFilterState): boolean {
  const { parsedQuery, showAdvanced } = state;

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
