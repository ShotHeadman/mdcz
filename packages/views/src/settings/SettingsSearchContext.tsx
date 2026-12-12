import { createContext, type ReactNode, useCallback, useContext, useDeferredValue, useMemo, useState } from "react";
import type { FieldValues } from "react-hook-form";
import { useFormContext, useWatch } from "react-hook-form";
import { focusSettingField } from "./focusSettingField";
import { useSettingsServices } from "./SettingsServices";
import { buildSettingsBrowseState } from "./settingsBrowseState";
import { getSettingsSuggestions, replaceLastToken, type SettingsSuggestion, valuesEqual } from "./settingsFilter";
import { FIELD_KEYS, type FieldAnchor, flattenConfig } from "./settingsRegistry";

interface SettingsSearchContextValue {
  query: string;
  setQuery: (value: string) => void;
  hasActiveFilters: boolean;
  resultCount: number;
  suggestions: SettingsSuggestion[];
  isAdvancedVisible: boolean;
  hasVisibleAdvancedEntries: boolean;
  toggleShowAdvanced: () => void;
  applySuggestion: (suggestion: SettingsSuggestion) => void;
  isFieldVisible: (key: string) => boolean;
  isFieldModified: (key: string) => boolean;
  isAnchorVisible: (anchor: FieldAnchor) => boolean;
  focusFirstMatch: () => void;
}

const SettingsSearchContext = createContext<SettingsSearchContextValue | null>(null);

interface SettingsSearchProviderProps {
  children: ReactNode;
  defaultConfig: Record<string, unknown>;
  defaultConfigReady?: boolean;
}

export function SettingsSearchProvider({
  children,
  defaultConfig,
  defaultConfigReady = false,
}: SettingsSearchProviderProps) {
  const form = useFormContext<FieldValues>();
  const services = useSettingsServices();
  const target = services.settingsTarget;
  const [query, setQuery] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const deferredQuery = useDeferredValue(query);
  const watchedValues = useWatch({
    control: form.control,
    name: FIELD_KEYS,
  }) as unknown[];

  const defaultValues = useMemo(() => flattenConfig(defaultConfig), [defaultConfig]);
  const suggestions = useMemo(() => getSettingsSuggestions(query), [query]);

  const modifiedKeys = useMemo(() => {
    if (!defaultConfigReady) {
      return new Set<string>();
    }

    const next = new Set<string>();
    for (const [index, key] of FIELD_KEYS.entries()) {
      if (!valuesEqual(watchedValues[index], defaultValues[key])) {
        next.add(key);
      }
    }
    return next;
  }, [defaultConfigReady, defaultValues, watchedValues]);

  const browseState = useMemo(
    () =>
      buildSettingsBrowseState({
        query: deferredQuery,
        showAdvanced,
        modifiedKeys,
        target,
      }),
    [deferredQuery, modifiedKeys, showAdvanced, target],
  );
  const {
    visibleEntries,
    visibleKeySet,
    visiblePublicAnchorSet,
    hasActiveFilters,
    isAdvancedVisible,
    hasVisibleAdvancedEntries,
  } = browseState;

  const applySuggestion = useCallback((suggestion: SettingsSuggestion) => {
    setQuery((previous) => replaceLastToken(previous, suggestion.insertValue));
  }, []);

  const focusFirstMatch = useCallback(() => {
    visibleEntries.some((entry) => focusSettingField(entry.key));
  }, [visibleEntries]);

  const isFieldVisible = useCallback((key: string) => visibleKeySet.has(key), [visibleKeySet]);
  const isFieldModified = useCallback((key: string) => modifiedKeys.has(key), [modifiedKeys]);
  const isAnchorVisible = useCallback(
    (anchor: FieldAnchor) => visiblePublicAnchorSet.has(anchor),
    [visiblePublicAnchorSet],
  );
  const value = useMemo<SettingsSearchContextValue>(
    () => ({
      query,
      setQuery,
      hasActiveFilters,
      resultCount: visibleEntries.length,
      suggestions,
      isAdvancedVisible,
      hasVisibleAdvancedEntries,
      toggleShowAdvanced: () => setShowAdvanced((current) => !current),
      applySuggestion,
      isFieldVisible,
      isFieldModified,
      isAnchorVisible,
      focusFirstMatch,
    }),
    [
      applySuggestion,
      focusFirstMatch,
      hasActiveFilters,
      hasVisibleAdvancedEntries,
      isAdvancedVisible,
      isAnchorVisible,
      isFieldModified,
      isFieldVisible,
      query,
      suggestions,
      visibleEntries.length,
    ],
  );

  return <SettingsSearchContext.Provider value={value}>{children}</SettingsSearchContext.Provider>;
}

export function useSettingsSearch(): SettingsSearchContextValue {
  const context = useContext(SettingsSearchContext);
  if (!context) {
    throw new Error("useSettingsSearch must be used within <SettingsSearchProvider>");
  }
  return context;
}

export function useOptionalSettingsSearch(): SettingsSearchContextValue | null {
  return useContext(SettingsSearchContext);
}
