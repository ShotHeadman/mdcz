import { toErrorMessage } from "@mdcz/shared/error";
import type { MaintenanceStartInput } from "@mdcz/shared/serverDtos";
import type { MaintenancePresetId } from "@mdcz/shared/types";
import {
  changeMaintenancePreset,
  resetMaintenanceSession,
  selectMaintenanceHasWork,
  useMaintenanceStore,
} from "@mdcz/views/state/maintenanceStore";
import {
  selectIsScraping,
  selectScrapeHasWork,
  selectScrapeSnapshot,
  useScrapeStore,
} from "@mdcz/views/state/scrapeStore";
import { useUIStore } from "@mdcz/views/state/uiStore";
import { useWorkbenchSetupStore } from "@mdcz/views/state/workbenchSetupStore";
import { useWorkbenchTaskStore } from "@mdcz/views/state/workbenchTaskStore";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { getT } from "../i18n";
import type { MaintenanceActionPort } from "./ports";

export type WorkbenchMode = "scrape" | "maintenance";
export type WorkbenchRouteIntent = "maintenance" | undefined;

export interface WorkbenchSessionSnapshot {
  workbenchMode: WorkbenchMode;
  scrapeHasWork: boolean;
  maintenanceHasWork: boolean;
  showSetup: boolean;
}

export const resolveWorkbenchMode = (input: {
  currentMode: WorkbenchMode;
  routeIntent?: WorkbenchRouteIntent;
  isScraping: boolean;
  scrapeHasWork: boolean;
  maintenanceHasWork: boolean;
}): WorkbenchMode => {
  if (input.routeIntent === "maintenance" && !input.isScraping) {
    return "maintenance";
  }

  if (input.maintenanceHasWork && !input.scrapeHasWork) {
    return "maintenance";
  }

  if (!input.maintenanceHasWork && (!input.scrapeHasWork || input.currentMode === "maintenance")) {
    return "scrape";
  }

  return input.currentMode;
};

export const useWorkbenchSessionSnapshot = (
  currentMode: WorkbenchMode,
  routeIntent?: WorkbenchRouteIntent,
): WorkbenchSessionSnapshot => {
  const scrapeHasWork = useScrapeStore(selectScrapeHasWork);
  const isScraping = useScrapeStore(selectIsScraping);
  const maintenanceHasWork = useMaintenanceStore(selectMaintenanceHasWork);
  const workbenchMode = resolveWorkbenchMode({
    currentMode,
    routeIntent,
    isScraping,
    scrapeHasWork,
    maintenanceHasWork,
  });

  return {
    workbenchMode,
    scrapeHasWork,
    maintenanceHasWork,
    showSetup: workbenchMode === "maintenance" ? !maintenanceHasWork : !scrapeHasWork,
  };
};

export const useScrapeTerminalError = (showError: (error: string) => void): void => {
  const scrapeSnapshot = useScrapeStore(selectScrapeSnapshot);
  const shownErrors = useRef(new Set<string>());

  useEffect(() => {
    const task = scrapeSnapshot?.task;
    if (task?.status !== "failed" || !task.error) return;
    const key = `${task.id}:${task.updatedAt}`;
    if (shownErrors.current.has(key)) return;
    shownErrors.current.add(key);
    showError(task.error);
  }, [scrapeSnapshot, showError]);
};

export const activateNewScrapeTask = (): void => {
  useUIStore.getState().setSelectedResultId(null);
};

export const resetScrapeWorkbenchToSetup = (): void => {
  useUIStore.getState().setSelectedResultId(null);
  useWorkbenchTaskStore.getState().reset();
  useScrapeStore.getState().reset();
};

/**
 * Starting a task from Overview is a deliberate new start: a finished or stopped result makes way for the setup,
 * while running work and a preview still waiting for review stay open.
 */
export const openNewWorkbenchTask = async (
  mode: WorkbenchMode,
  discardMaintenanceSession: () => Promise<void>,
): Promise<void> => {
  if (selectIsScraping(useScrapeStore.getState())) return;
  const { snapshot, pending } = useMaintenanceStore.getState();
  const finished =
    snapshot !== null &&
    (["failed", "stopped", "interrupted"].includes(snapshot.status) ||
      (snapshot.status === "completed" && snapshot.phase === "apply"));
  if (pending || (snapshot && !finished)) return;
  if (snapshot) {
    await discardMaintenanceSession();
    resetMaintenanceSession();
  }
  if (useScrapeStore.getState().snapshot) resetScrapeWorkbenchToSetup();
  useUIStore.getState().setWorkbenchMode(mode);
};

/** Points the workbench setup at a directory and preset; the setup then scans the directory by itself. */
export const prepareMaintenanceSetup = (input: {
  scanDir: string;
  libraryId: string;
  presetId: MaintenancePresetId;
}): void => {
  useWorkbenchSetupStore.getState().setScanDir(input.scanDir);
  useWorkbenchSetupStore.getState().setLibraryId(input.libraryId);
  changeMaintenancePreset(input.presetId);
  useUIStore.getState().setWorkbenchMode("maintenance");
};

type MaintenancePreviewInput = Exclude<MaintenanceStartInput, { rerunSessionId: string }>;

/** Starts a preview and shows why one could not start. */
export const startMaintenancePreview = async (
  port: Pick<MaintenanceActionPort, "start">,
  input: MaintenancePreviewInput,
): Promise<void> => {
  const { setPending, setError } = useMaintenanceStore.getState();
  setPending(true);
  try {
    await port.start(input);
  } catch (error) {
    const message = toErrorMessage(error);
    if (message === "Operation aborted") {
      setPending(false);
      return;
    }
    setError(message);
    toast.error(getT().maintenance.startFailed(message), { id: "maintenance" });
  }
};

/** Opens the workbench on a new preview, which the user then reviews and applies there. */
export const startMaintenanceFlow = async (
  port: Pick<MaintenanceActionPort, "start">,
  input: MaintenancePreviewInput,
): Promise<void> => {
  useUIStore.getState().setWorkbenchMode("maintenance");
  changeMaintenancePreset(input.presetId);
  await startMaintenancePreview(port, input);
};
