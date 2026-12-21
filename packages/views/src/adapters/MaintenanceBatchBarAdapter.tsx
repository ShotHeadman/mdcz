import { toErrorMessage } from "@mdcz/shared/error";
import type { MaintenancePreviewItem } from "@mdcz/shared/types";
import { buildMaintenanceEntryViewModel } from "@mdcz/shared/viewModels/maintenanceGrouping";
import {
  resetMaintenanceSession,
  selectMaintenanceEntries,
  selectMaintenanceExecutionStatus,
  selectMaintenanceFieldSelections,
  selectMaintenanceItemResults,
  selectMaintenancePreviewResults,
  selectMaintenanceProgress,
  useMaintenanceStore,
} from "@mdcz/views/state/maintenanceStore";
import { selectIsScraping, useScrapeStore } from "@mdcz/views/state/scrapeStore";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useShallow } from "zustand/react/shallow";
import { useT } from "../i18n";
import { type MaintenanceBatchBarPreviewGroup, MaintenanceBatchBarView } from "../maintenance";
import type { MaintenanceActionPort } from "./ports";

export function MaintenanceBatchBarAdapter({ port }: { port: MaintenanceActionPort }) {
  const rerunning = useRef(false);
  const directorySessionId = useMaintenanceStore((state) =>
    state.snapshot?.directoryScope ? state.snapshot.id : null,
  );
  const totalUnknown = useMaintenanceStore((state) => state.snapshot?.totalEntries === null);
  const isScraping = useScrapeStore(selectIsScraping);
  const { entries, selectedIds, presetId, currentPath, setCurrentPath } = useMaintenanceStore(
    useShallow((state) => ({
      entries: selectMaintenanceEntries(state),
      selectedIds: state.selectedIds,
      presetId: state.presetId,
      currentPath: state.currentPath,
      setCurrentPath: state.setCurrentPath,
    })),
  );
  const { executionStatus, progressValue, itemResults, previewPending, previewResults, fieldSelections } =
    useMaintenanceStore(
      useShallow((state) => ({
        executionStatus: selectMaintenanceExecutionStatus(state),
        progressValue: selectMaintenanceProgress(state),
        itemResults: selectMaintenanceItemResults(state),
        previewPending: state.pending,
        previewResults: selectMaintenancePreviewResults(state),
        fieldSelections: selectMaintenanceFieldSelections(state),
      })),
    );
  const [executeDialogOpen, setExecuteDialogOpen] = useState(false);

  const t = useT();
  const activeExecution = executionStatus !== "idle";
  const paused = executionStatus === "paused";
  const stopping = executionStatus === "stopping";
  const scanning = executionStatus === "scanning";
  const canPauseMaintenance =
    executionStatus === "previewing" || executionStatus === "executing" || executionStatus === "paused";
  const hasPreviewResults = Object.values(previewResults).some(
    (preview) => preview.status === "ready" || preview.status === "blocked",
  );
  const selectedEntries = useMemo(
    () => entries.filter((entry) => selectedIds.includes(entry.fileId)),
    [entries, selectedIds],
  );
  const allEntriesViewModel = useMemo(
    () => buildMaintenanceEntryViewModel(entries, { itemResults, previewResults }),
    [entries, itemResults, previewResults],
  );
  const selectedEntriesViewModel = useMemo(
    () => buildMaintenanceEntryViewModel(selectedEntries, { itemResults, previewResults }),
    [itemResults, previewResults, selectedEntries],
  );
  const entriesCount = allEntriesViewModel.displayCount;
  const selectedCount = selectedEntriesViewModel.displayCount;
  const previewSummary = selectedEntriesViewModel.previewSummary;
  const canReturnToSetup = !scanning && !previewPending;
  const groupedSelectedEntries = useMemo<MaintenanceBatchBarPreviewGroup[]>(
    () =>
      selectedEntriesViewModel.groups.map((group) => ({
        id: group.id,
        title: group.representative.fileInfo.number,
        subtitle:
          group.representative.crawlerData?.title_zh ??
          group.representative.crawlerData?.title ??
          group.representative.fileInfo.fileName,
        ready: group.previewState.ready,
        blockedError: group.previewState.blockedPreview?.error,
        diffCount: group.previewState.diffCount,
        hasPathChange: group.previewState.hasPathChange,
        poster: group.previewState.poster,
        landscape: group.previewState.landscape,
        changedPathItems: group.previewState.changedPathItems.map(({ entry, pathDiff }) => ({
          fileId: entry.fileId,
          fileName: entry.fileInfo.fileName,
          pathDiff,
        })),
      })),
    [selectedEntriesViewModel.groups],
  );

  const handlePreview = async (): Promise<void> => {
    useMaintenanceStore.getState().setPending(true);
    try {
      await port.preview(
        selectedEntries.map((entry) => entry.ref),
        presetId,
      );
    } catch (error) {
      useMaintenanceStore.getState().setPending(false);
      if (toErrorMessage(error) === "Operation aborted") {
        return;
      }
      useMaintenanceStore.getState().setError(toErrorMessage(error));
      toast.error(t.maintenance.previewFailed(toErrorMessage(error)), { id: "maintenance" });
    }
  };

  const handleExecute = async (previewMapOverride?: Record<string, MaintenancePreviewItem>) => {
    const liveEntryState = useMaintenanceStore.getState();
    const effectivePreviewResults = previewMapOverride ?? previewResults;
    const latestSelectedEntries = selectMaintenanceEntries(liveEntryState).filter((entry) =>
      liveEntryState.selectedIds.includes(entry.fileId),
    );
    const executionViewModel = buildMaintenanceEntryViewModel(latestSelectedEntries, {
      previewResults: effectivePreviewResults,
    });
    const executableEntries = executionViewModel.executableEntries;
    const selections = executableEntries.map((entry) => {
      const preview = effectivePreviewResults[entry.fileId];
      if (!preview?.previewId) throw new Error(`Maintenance preview is missing an ID: ${entry.fileInfo.filePath}`);
      return { previewId: preview.previewId, fieldSelections: fieldSelections[entry.fileId] };
    });

    useMaintenanceStore.getState().setPending(true);
    setCurrentPath(executableEntries[0]?.fileInfo.filePath ?? currentPath);

    try {
      await port.execute(selections);
    } catch (error) {
      useMaintenanceStore.getState().setError(toErrorMessage(error));
      toast.error(t.maintenance.startFailed(toErrorMessage(error)), { id: "maintenance" });
    }
  };

  const handlePauseToggle = async () => {
    if (!canPauseMaintenance) {
      return;
    }

    try {
      if (paused) await port.resume();
      else await port.pause();
    } catch (error) {
      toast.error(
        paused ? t.maintenance.resumeFailed(toErrorMessage(error)) : t.maintenance.pauseFailed(toErrorMessage(error)),
        { id: "maintenance" },
      );
    }
  };

  const handleStop = async () => {
    try {
      await port.stop();
    } catch (error) {
      toast.error(t.maintenance.stopFailed(toErrorMessage(error)), { id: "maintenance" });
    }
  };

  const handleReturnToSetup = async () => {
    try {
      await port.discardSession();
      setExecuteDialogOpen(false);
      resetMaintenanceSession();
    } catch (error) {
      toast.error(t.maintenance.discardSessionFailed(toErrorMessage(error)), { id: "maintenance" });
    }
  };

  return (
    <MaintenanceBatchBarView
      activeExecution={activeExecution}
      blockedReason={isScraping ? t.workbench.taskConflict.scrape : undefined}
      canPauseMaintenance={canPauseMaintenance}
      canReturnToSetup={canReturnToSetup}
      canRunPrimaryAction={!isScraping && !scanning && !previewPending && entriesCount > 0 && selectedCount > 0}
      canRunReplacement={
        !isScraping && !scanning && !previewPending && hasPreviewResults && previewSummary.readyCount > 0
      }
      entriesCount={entriesCount}
      executeDialogOpen={executeDialogOpen}
      groupedSelectedEntries={groupedSelectedEntries}
      hasPreviewResults={hasPreviewResults}
      onExecute={() => void handleExecute()}
      onExecuteDialogOpenChange={setExecuteDialogOpen}
      onPauseToggle={() => void handlePauseToggle()}
      onPreview={handlePreview}
      onReturnToSetup={() => void handleReturnToSetup()}
      onRerunDirectory={
        directorySessionId && port.rerunDirectory
          ? () => {
              if (rerunning.current) return;
              rerunning.current = true;
              void port
                .rerunDirectory?.(directorySessionId)
                .catch((error) => toast.error(toErrorMessage(error), { id: "maintenance" }))
                .finally(() => {
                  rerunning.current = false;
                });
            }
          : undefined
      }
      onStop={() => void handleStop()}
      paused={paused}
      presetLabel={t.domain.maintenancePresets[presetId].label}
      previewPending={previewPending}
      progressValue={totalUnknown ? null : progressValue}
      readyCount={previewSummary.readyCount}
      recentResults={Object.values(itemResults)}
      selectedCount={selectedCount}
      stopping={stopping}
      presetId={presetId}
    />
  );
}

export default MaintenanceBatchBarAdapter;
