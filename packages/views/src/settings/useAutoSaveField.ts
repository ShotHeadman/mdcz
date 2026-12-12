import type { Configuration } from "@mdcz/shared/config";
import {
  createContext,
  createElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FieldValues } from "react-hook-form";
import { useFormContext, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { getT } from "../i18n";
import {
  buildAutoSaveFlatPayload,
  extractServerValidation,
  formatFieldLabel,
  isLatestRevision,
  nextRevision,
  runLatestRevisionTask,
  toConfigErrorMessage,
  valuesEqual,
} from "./autoSaveUtils";
import { useSettingsServices } from "./SettingsServices";
import { unflattenConfig } from "./settingsRegistry";

export {
  buildAutoSaveFlatPayload,
  mergeConfigWithFlatPayload,
  runLatestRevisionTask,
  valuesEqual,
} from "./autoSaveUtils";

export type AutoSaveStatus = "idle" | "saving" | "saved" | "error";

export interface UseAutoSaveFieldOptions {
  mode?: "debounce" | "immediate";
  debounceMs?: number;
}

export interface UseAutoSaveFieldResult {
  status: AutoSaveStatus;
  resetToDefault: () => void;
}

interface RegisteredAutoSaveField {
  mode: "debounce" | "immediate";
  debounceMs: number;
}

interface SettingsEditorAutosaveContextValue {
  registerField: (path: string, options: UseAutoSaveFieldOptions) => () => void;
  getFieldStatus: (path: string) => AutoSaveStatus;
  resetToDefault: (paths: readonly string[], label: string) => void;
}

interface SettingsEditorAutosaveProviderProps {
  children?: ReactNode;
  savedValues: Record<string, unknown>;
  defaultValues?: Record<string, unknown>;
  defaultValuesReady?: boolean;
}

const DEFAULT_DEBOUNCE_MS = 500;
const SAVED_FADE_MS = 1500;

const SettingsEditorAutosaveContext = createContext<SettingsEditorAutosaveContextValue | null>(null);

export function SettingsEditorAutosaveProvider({
  children,
  savedValues,
  defaultValues = {},
  defaultValuesReady = false,
}: SettingsEditorAutosaveProviderProps) {
  const form = useFormContext<FieldValues>();
  const services = useSettingsServices();
  const [registeredFields, setRegisteredFields] = useState<Record<string, RegisteredAutoSaveField>>({});
  const [fieldStatuses, setFieldStatuses] = useState<Record<string, AutoSaveStatus>>({});
  const watchedPaths = useMemo(() => Object.keys(registeredFields), [registeredFields]);
  const watchedValues = useWatch({
    control: form.control,
    name: watchedPaths,
  }) as unknown[];

  const formRef = useRef(form);
  formRef.current = form;

  const servicesRef = useRef(services);
  servicesRef.current = services;

  const fieldStatusesRef = useRef(fieldStatuses);
  fieldStatusesRef.current = fieldStatuses;

  const registeredFieldsRef = useRef(registeredFields);
  registeredFieldsRef.current = registeredFields;

  const savedValuesRef = useRef(savedValues);
  const defaultValuesRef = useRef(defaultValues);
  defaultValuesRef.current = defaultValues;

  const committedValuesRef = useRef<Map<string, unknown>>(new Map(Object.entries(savedValues)));
  const pendingProgrammaticValuesRef = useRef<Map<string, unknown>>(new Map());
  const pendingSaveValuesRef = useRef<Map<string, unknown>>(new Map());
  const saveRevisionsRef = useRef<Map<string, number>>(new Map());
  const debounceTimersRef = useRef<Map<string, number>>(new Map());
  const pendingFlushesRef = useRef<Map<string, () => void>>(new Map());
  const fadeTimersRef = useRef<Map<string, number>>(new Map());
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());

  const setFieldStatus = useCallback((path: string, status: AutoSaveStatus) => {
    setFieldStatuses((previous) => {
      if (previous[path] === status) {
        return previous;
      }

      return {
        ...previous,
        [path]: status,
      };
    });
  }, []);

  const clearFieldTimers = useCallback((path: string) => {
    pendingFlushesRef.current.delete(path);
    const debounceTimer = debounceTimersRef.current.get(path);
    if (debounceTimer !== undefined) {
      window.clearTimeout(debounceTimer);
      debounceTimersRef.current.delete(path);
    }

    const fadeTimer = fadeTimersRef.current.get(path);
    if (fadeTimer !== undefined) {
      window.clearTimeout(fadeTimer);
      fadeTimersRef.current.delete(path);
    }
  }, []);

  const markFieldSaved = useCallback(
    (path: string) => {
      clearFieldTimers(path);
      setFieldStatus(path, "saved");

      const fadeTimer = window.setTimeout(() => {
        fadeTimersRef.current.delete(path);
        setFieldStatuses((previous) => {
          if (previous[path] !== "saved") {
            return previous;
          }

          return {
            ...previous,
            [path]: "idle",
          };
        });
      }, SAVED_FADE_MS);

      fadeTimersRef.current.set(path, fadeTimer);
    },
    [clearFieldTimers, setFieldStatus],
  );

  const enqueueSave = useCallback(
    (path: string, value: unknown, revision: number) => {
      servicesRef.current.incrementInFlightSaves();
      pendingSaveValuesRef.current.set(path, value);
      clearFieldTimers(path);
      setFieldStatus(path, "saving");

      saveChainRef.current = saveChainRef.current
        .catch(() => {})
        .then(() => {
          return runLatestRevisionTask({
            revisions: saveRevisionsRef.current,
            path,
            revision,
            finalize: () => servicesRef.current.decrementInFlightSaves(),
            run: async () => {
              const flatPayload = buildAutoSaveFlatPayload(path, value, formRef.current.formState.errors, (fieldPath) =>
                formRef.current.getValues(fieldPath),
              );
              const payloadPaths = Object.keys(flatPayload);

              try {
                await servicesRef.current.saveConfig(unflattenConfig(flatPayload) as Partial<Configuration>);

                if (!isLatestRevision(saveRevisionsRef.current, path, revision)) {
                  return;
                }

                for (const [payloadPath, payloadValue] of Object.entries(flatPayload)) {
                  committedValuesRef.current.set(payloadPath, payloadValue);
                  if (valuesEqual(pendingSaveValuesRef.current.get(payloadPath), payloadValue)) {
                    pendingSaveValuesRef.current.delete(payloadPath);
                  }
                }

                formRef.current.clearErrors(payloadPaths);
                servicesRef.current.updateCurrentConfigCache?.(flatPayload);
                markFieldSaved(path);
              } catch (error) {
                if (!isLatestRevision(saveRevisionsRef.current, path, revision)) {
                  return;
                }

                const serverError = extractServerValidation(error);
                if (serverError) {
                  const ownError = serverError.fieldErrors[path];
                  if (ownError) {
                    formRef.current.setError(path, { type: "server", message: ownError });
                  } else {
                    formRef.current.clearErrors(path);
                  }

                  for (const otherField of serverError.fields) {
                    if (otherField === path) {
                      continue;
                    }

                    const message = serverError.fieldErrors[otherField] ?? getT().settings.autoSave.validationFailed;
                    formRef.current.setError(otherField, { type: "server", message });
                  }
                } else {
                  const message = toConfigErrorMessage(error, getT().settings.autoSave.saveFailed);
                  formRef.current.setError(path, {
                    type: "server",
                    message,
                  });
                  toast.error(getT().settings.autoSave.fieldSaveFailed(formatFieldLabel(path), message), {
                    id: `settings-field-${path}`,
                  });
                }

                setFieldStatus(path, "error");
              }
            },
          });
        });
    },
    [clearFieldTimers, markFieldSaved, setFieldStatus],
  );

  const programmaticSave = useCallback(
    (path: string, value: unknown) => {
      clearFieldTimers(path);
      const revision = nextRevision(saveRevisionsRef.current, path);
      pendingProgrammaticValuesRef.current.set(path, value);
      formRef.current.setValue(path, value, {
        shouldDirty: true,
        shouldTouch: true,
      });
      enqueueSave(path, value, revision);
    },
    [clearFieldTimers, enqueueSave],
  );

  const resetToDefault = useCallback(
    (paths: readonly string[], label: string) => {
      if (!defaultValuesReady) {
        return;
      }

      const resets = paths
        .filter((path) => Object.hasOwn(defaultValuesRef.current, path))
        .map((path) => {
          const value = defaultValuesRef.current[path];
          const previousValue = formRef.current.getValues(path);
          clearFieldTimers(path);
          const revision = nextRevision(saveRevisionsRef.current, path);
          pendingProgrammaticValuesRef.current.set(path, value);
          pendingSaveValuesRef.current.set(path, value);
          formRef.current.setValue(path, value, {
            shouldDirty: true,
            shouldTouch: true,
          });
          servicesRef.current.incrementInFlightSaves();
          setFieldStatus(path, "saving");
          return { path, value, previousValue, revision };
        });

      saveChainRef.current = saveChainRef.current
        .catch(() => {})
        .then(async () => {
          const done: typeof resets = [];
          for (const reset of resets) {
            const { path, value, previousValue, revision } = reset;
            await runLatestRevisionTask({
              revisions: saveRevisionsRef.current,
              path,
              revision,
              finalize: () => servicesRef.current.decrementInFlightSaves(),
              run: async () => {
                try {
                  await servicesRef.current.resetConfig(path);

                  if (!isLatestRevision(saveRevisionsRef.current, path, revision)) {
                    return;
                  }

                  committedValuesRef.current.set(path, value);
                  pendingSaveValuesRef.current.delete(path);
                  formRef.current.clearErrors(path);
                  servicesRef.current.updateCurrentConfigCache?.({ [path]: value });
                  markFieldSaved(path);
                  done.push(reset);
                } catch (error) {
                  if (!isLatestRevision(saveRevisionsRef.current, path, revision)) {
                    return;
                  }

                  pendingSaveValuesRef.current.delete(path);
                  pendingProgrammaticValuesRef.current.set(path, previousValue);
                  formRef.current.setValue(path, previousValue, {
                    shouldDirty: true,
                    shouldTouch: true,
                  });
                  formRef.current.setError(path, {
                    type: "server",
                    message: toConfigErrorMessage(error, getT().settings.autoSave.resetFailed),
                  });
                  setFieldStatus(path, "error");
                  toast.error(
                    getT().settings.autoSave.fieldResetFailed(
                      formatFieldLabel(path),
                      toConfigErrorMessage(error, getT().common.unknownError),
                    ),
                    { id: `settings-field-${path}` },
                  );
                }
              },
            });
          }

          if (done.length === 0) {
            return;
          }
          toast.success(getT().settings.autoSave.fieldReset(label), {
            id: `settings-field-${done[0].path}`,
            action: {
              label: getT().settings.autoSave.undo,
              onClick: () => {
                for (const { path, previousValue } of done) programmaticSave(path, previousValue);
              },
            },
          });
        });
    },
    [clearFieldTimers, defaultValuesReady, markFieldSaved, programmaticSave, setFieldStatus],
  );

  const registerField = useCallback(
    (path: string, options: UseAutoSaveFieldOptions) => {
      setRegisteredFields((previous) => {
        const nextField: RegisteredAutoSaveField = {
          mode: options.mode ?? "immediate",
          debounceMs: options.debounceMs ?? DEFAULT_DEBOUNCE_MS,
        };

        const current = previous[path];
        if (current?.mode === nextField.mode && current?.debounceMs === nextField.debounceMs) {
          return previous;
        }

        return {
          ...previous,
          [path]: nextField,
        };
      });

      if (!committedValuesRef.current.has(path)) {
        committedValuesRef.current.set(path, formRef.current.getValues(path));
      }

      return () => {
        // Leaving the page must not discard an edit still waiting on its debounce.
        pendingFlushesRef.current.get(path)?.();
        clearFieldTimers(path);
        pendingProgrammaticValuesRef.current.delete(path);

        setRegisteredFields((previous) => {
          if (!(path in previous)) {
            return previous;
          }

          const next = { ...previous };
          delete next[path];
          return next;
        });
      };
    },
    [clearFieldTimers],
  );

  useEffect(() => {
    if (savedValuesRef.current === savedValues) {
      return;
    }

    savedValuesRef.current = savedValues;
    // Each save writes back into the config cache, and refetches return the same values. Only a change the
    // editor did not commit (profile switch, import, reset) may discard edits still waiting on their debounce.
    if (
      Object.entries(savedValues).every(([path, value]) => valuesEqual(value, committedValuesRef.current.get(path)))
    ) {
      return;
    }

    committedValuesRef.current = new Map(Object.entries(savedValues));
    pendingProgrammaticValuesRef.current.clear();
    pendingSaveValuesRef.current.clear();
    saveRevisionsRef.current.clear();

    const pendingPaths = new Set([...debounceTimersRef.current.keys(), ...fadeTimersRef.current.keys()]);
    for (const path of pendingPaths) {
      clearFieldTimers(path);
    }

    formRef.current.reset(savedValues);
    setFieldStatuses({});
  }, [clearFieldTimers, savedValues]);

  useEffect(() => {
    for (const [index, path] of watchedPaths.entries()) {
      const value = watchedValues[index];

      if (pendingProgrammaticValuesRef.current.has(path)) {
        const pendingProgrammaticValue = pendingProgrammaticValuesRef.current.get(path);
        if (valuesEqual(value, pendingProgrammaticValue)) {
          pendingProgrammaticValuesRef.current.delete(path);
          continue;
        }

        pendingProgrammaticValuesRef.current.delete(path);
      }

      const committedValue = committedValuesRef.current.get(path);
      if (valuesEqual(value, committedValue)) {
        pendingSaveValuesRef.current.delete(path);
        if (fieldStatusesRef.current[path] === "error" && !formRef.current.getFieldState(path).error) {
          setFieldStatus(path, "idle");
        }
        continue;
      }

      if (valuesEqual(value, pendingSaveValuesRef.current.get(path))) {
        continue;
      }

      const field = registeredFieldsRef.current[path];
      if (!field) {
        continue;
      }

      clearFieldTimers(path);
      const revision = nextRevision(saveRevisionsRef.current, path);

      if (field.mode === "immediate") {
        enqueueSave(path, value, revision);
        continue;
      }

      pendingSaveValuesRef.current.set(path, value);
      const flush = () => enqueueSave(path, value, revision);
      pendingFlushesRef.current.set(path, flush);
      debounceTimersRef.current.set(path, window.setTimeout(flush, field.debounceMs));
    }
  }, [clearFieldTimers, enqueueSave, setFieldStatus, watchedPaths, watchedValues]);

  useEffect(() => {
    const flushPendingSaves = () => {
      for (const flush of [...pendingFlushesRef.current.values()]) flush();
    };
    window.addEventListener("pagehide", flushPendingSaves);
    return () => {
      window.removeEventListener("pagehide", flushPendingSaves);
      for (const timer of debounceTimersRef.current.values()) {
        window.clearTimeout(timer);
      }

      for (const timer of fadeTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
    };
  }, []);

  const contextValue = useMemo<SettingsEditorAutosaveContextValue>(
    () => ({
      registerField,
      getFieldStatus: (path) => fieldStatuses[path] ?? "idle",
      resetToDefault,
    }),
    [fieldStatuses, registerField, resetToDefault],
  );

  return createElement(SettingsEditorAutosaveContext.Provider, { value: contextValue }, children);
}

function useSettingsAutosave(): SettingsEditorAutosaveContextValue {
  const autosave = useContext(SettingsEditorAutosaveContext);
  if (!autosave) {
    throw new Error("Settings fields must be used within <SettingsEditorAutosaveProvider>");
  }
  return autosave;
}

/** Puts several settings back at once, with one undo for all of them. */
export const useResetToDefault = () => useSettingsAutosave().resetToDefault;

export function useAutoSaveField(path: string, options: UseAutoSaveFieldOptions = {}): UseAutoSaveFieldResult {
  const { getFieldStatus, registerField, resetToDefault } = useSettingsAutosave();

  const registrationOptions = useMemo(
    () => ({
      mode: options.mode,
      debounceMs: options.debounceMs,
    }),
    [options.debounceMs, options.mode],
  );

  useEffect(() => registerField(path, registrationOptions), [path, registerField, registrationOptions]);

  return {
    status: getFieldStatus(path),
    resetToDefault: () => resetToDefault([path], formatFieldLabel(path)),
  };
}
