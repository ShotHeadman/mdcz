import { getVisibleEntries, parseSettingsQuery } from "./settingsFilter";
import { FIELD_REGISTRY, type FieldAnchor, type FieldEntry } from "./settingsRegistry";

export interface SettingsBrowseStateInput {
  query: string;
  onlyModified?: boolean;
  showAdvanced: boolean;
  modifiedKeys: ReadonlySet<string>;
  target?: "desktop" | "server";
}

export interface SettingsBrowseState {
  visibleEntries: FieldEntry[];
  visibleKeySet: ReadonlySet<string>;
  visiblePublicAnchorSet: ReadonlySet<FieldAnchor>;
  hasActiveFilters: boolean;
  isAdvancedVisible: boolean;
  hasVisibleAdvancedEntries: boolean;
}

export function buildSettingsBrowseState({
  query,
  onlyModified = false,
  showAdvanced,
  modifiedKeys,
  target,
}: SettingsBrowseStateInput): SettingsBrowseState {
  const parsedQuery = parseSettingsQuery(query, onlyModified);
  const visibleEntries = getVisibleEntries(FIELD_REGISTRY, {
    parsedQuery,
    showAdvanced,
    modifiedKeys,
    target,
  });
  const visibleKeySet = new Set(visibleEntries.map((entry) => entry.key));
  const visiblePublicAnchorSet = new Set(
    visibleEntries.filter((entry) => entry.visibility === "public").map((entry) => entry.anchor),
  );
  const hasVisibleAdvancedEntries = visibleEntries.some((entry) => entry.visibility === "advanced");

  return {
    visibleEntries,
    visibleKeySet,
    visiblePublicAnchorSet,
    hasActiveFilters: parsedQuery.hasFilters,
    isAdvancedVisible: showAdvanced,
    hasVisibleAdvancedEntries,
  };
}
