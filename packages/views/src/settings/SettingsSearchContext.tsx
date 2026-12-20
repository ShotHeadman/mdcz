import { createContext, type ReactNode, useCallback, useContext, useDeferredValue, useMemo, useState } from "react";
import type { FieldValues } from "react-hook-form";
import { useFormContext, useWatch } from "react-hook-form";
import { focusSettingField } from "./focusSettingField";
import { useSettingsServices } from "./SettingsServices";
import { buildSettingsBrowseState } from "./settingsBrowseState";
import { valuesEqual } from "./settingsFilter";
import { FIELD_KEYS, type FieldAnchor, flattenConfig } from "./settingsRegistry";

interface SettingsSearchContextValue {
  query: string;
  setQuery: (value: string) => void;
  onlyModified: boolean;
  toggleOnlyModified: () => void;
  modifiedCount: number;
  hasActiveFilters: boolean;
  resultCount: number;
  isAdvancedVisible: boolean;
  hasVisibleAdvancedEntries: boolean;
  toggleShowAdvanced: () => void;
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
  const [onlyModified, setOnlyModified] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const deferredQuery = useDeferredValue(query);
  const watchedValues = useWatch({
    control: form.control,
    name: FIELD_KEYS,
  }) as unknown[];

  const defaultValues = useMemo(() => flattenConfig(defaultConfig), [defaultConfig]);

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
        onlyModified,
        showAdvanced,
        modifiedKeys,
        target,
      }),
    [deferredQuery, modifiedKeys, onlyModified, showAdvanced, target],
  );
  const {
    visibleEntries,
    visibleKeySet,
    visiblePublicAnchorSet,
    hasActiveFilters,
    isAdvancedVisible,
    hasVisibleAdvancedEntries,
  } = browseState;

  const focusFirstMatch = useCallback(() => {
    visibleEntries.some((entry) => focusSettingField(entry.key));
  }, [visibleEntries]);

  const isFieldVisible = useCallback((key: string) => visibleKeySet.has(key), [visibleKeySet]);
  const isFieldModified = useCallback((key: string) => modifiedKeys.has(key), [modifiedKeys]);
  const isAnchorVisible = useCallback(
    (anchor: FieldAnchor) => visiblePublicAnchorSet.has(anchor),
    [visiblePublicAnchorSet],
  );
  const toggleOnlyModified = useCallback(() => setOnlyModified((current) => !current), []);
  const toggleShowAdvanced = useCallback(() => setShowAdvanced((current) => !current), []);

  const value = useMemo<SettingsSearchContextValue>(
    () => ({
      query,
      setQuery,
      onlyModified,
      toggleOnlyModified,
      modifiedCount: modifiedKeys.size,
      hasActiveFilters,
      resultCount: visibleEntries.length,
      isAdvancedVisible,
      hasVisibleAdvancedEntries,
      toggleShowAdvanced,
      isFieldVisible,
      isFieldModified,
      isAnchorVisible,
      focusFirstMatch,
    }),
    [
      focusFirstMatch,
      hasActiveFilters,
      hasVisibleAdvancedEntries,
      isAdvancedVisible,
      isAnchorVisible,
      isFieldModified,
      isFieldVisible,
      modifiedKeys.size,
      onlyModified,
      query,
      toggleOnlyModified,
      toggleShowAdvanced,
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
