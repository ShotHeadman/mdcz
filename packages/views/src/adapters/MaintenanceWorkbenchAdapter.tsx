import { toErrorMessage } from "@mdcz/shared/error";
import type { MaintenanceFieldSelectionSide, MaintenanceSessionStatus } from "@mdcz/shared/maintenanceTasks";
import type { FieldDiff } from "@mdcz/shared/types";
import { findMaintenanceEntryGroup } from "@mdcz/shared/viewModels/maintenanceGrouping";
import {
  selectMaintenanceEntries,
  selectMaintenanceFieldSelections,
  selectMaintenanceItemResults,
  selectMaintenancePreviewResults,
  useMaintenanceStore,
} from "@mdcz/views/state/maintenanceStore";
import { CircleStop, Loader2, SearchX, TriangleAlert } from "lucide-react";
import { useMemo, useRef } from "react";
import { toast } from "sonner";
import { useShallow } from "zustand/react/shallow";
import { toDetailViewItemFromMaintenanceEntry } from "../detail";
import { useT } from "../i18n";
import { PreviewOutcomeView } from "../maintenance";
import { MaintenanceWorkbenchFrame, type WorkbenchTaskStateContent, WorkbenchTaskStatePanel } from "../workbench";
import { DetailPanelAdapter } from "./DetailPanelAdapter";
import { MaintenanceBatchBarAdapter } from "./MaintenanceBatchBarAdapter";
import { MaintenanceEntryListAdapter } from "./MaintenanceEntryListAdapter";
import type { SharedWorkbenchPorts } from "./ports";

export function MaintenanceWorkbenchAdapter({ ports }: { ports: SharedWorkbenchPorts }) {
  const t = useT();
  const snapshot = useMaintenanceStore((state) => state.snapshot);
  const { entries, activeId, presetId } = useMaintenanceStore(
    useShallow((state) => ({
      entries: selectMaintenanceEntries(state),
      activeId: state.activeId,
      presetId: state.presetId,
    })),
  );
  const itemResults = useMaintenanceStore(selectMaintenanceItemResults);
  const { previewResults, fieldSelections } = useMaintenanceStore(
    useShallow((state) => ({
      previewResults: selectMaintenancePreviewResults(state),
      fieldSelections: selectMaintenanceFieldSelections(state),
    })),
  );

  const activeGroup = useMemo(
    () => findMaintenanceEntryGroup(entries, activeId, { itemResults, previewResults }) ?? null,
    [activeId, entries, itemResults, previewResults],
  );
  const compareResult = activeGroup?.compareResult;
  const detailEntry = useMemo(() => {
    if (!activeGroup) {
      return null;
    }

    const comparedFileId = compareResult && "fileId" in compareResult ? compareResult.fileId : undefined;
    return (
      activeGroup.items.find((entry) => entry.fileId === comparedFileId) ??
      activeGroup.items.find((entry) => entry.fileId === activeId) ??
      activeGroup.representative
    );
  }, [activeGroup, activeId, compareResult]);
  const detailPreview = useMemo(() => {
    if (!activeGroup || !detailEntry) {
      return undefined;
    }

    return (
      activeGroup.previewItems.find((item) => item.fileId === detailEntry.fileId) ??
      activeGroup.previewItems.find((item) => item.fileId === activeId)
    );
  }, [activeGroup, activeId, detailEntry]);
  const draftSave = useRef(Promise.resolve());
  const usesDiffView = presetId === "refresh_metadata" || presetId === "remerge" || presetId === "rebuild_all";
  const handleFieldSelectionChange = (
    fileId: string,
    field: FieldDiff["field"],
    side: MaintenanceFieldSelectionSide,
  ) => {
    const previewId = previewResults[fileId]?.previewId;
    if (!previewId) return;
    useMaintenanceStore.getState().selectFieldSide(previewId, field, side);
    const selections = selectMaintenanceFieldSelections(useMaintenanceStore.getState())[fileId];
    // One at a time, because the server keeps whichever draft it finishes last.
    draftSave.current = draftSave.current
      .then(() => ports.maintenance.updateDraft(previewId, selections))
      .catch(async (error) => {
        toast.error(t.maintenance.saveSelectionsFailed(toErrorMessage(error)), { id: "maintenance" });
        useMaintenanceStore.getState().discardDraftEdits(previewId);
        await ports.maintenance.refresh();
      });
  };
  const movedFiles = (detailPreview?.affectedFiles ?? []).filter((file) => file.targetPath !== file.currentPath);
  const detailItem = useMemo(() => {
    if (!activeGroup || !detailEntry) {
      return null;
    }

    const baseItem = toDetailViewItemFromMaintenanceEntry(detailEntry, compareResult);
    return {
      ...baseItem,
      status:
        activeGroup.status === "failed"
          ? "failed"
          : activeGroup.status === "success"
            ? "success"
            : activeGroup.status === "processing"
              ? "processing"
              : baseItem.status,
      errorMessage: activeGroup.errorText ?? baseItem.errorMessage,
    };
  }, [activeGroup, compareResult, detailEntry]);

  const maintenanceEmptyStates: Partial<Record<MaintenanceSessionStatus, WorkbenchTaskStateContent>> = {
    queued: { icon: Loader2, tone: "active", title: t.maintenance.queued },
    discovering: { icon: Loader2, tone: "active", title: t.maintenance.scanningFiles },
    stopping: { icon: Loader2, tone: "active", title: t.maintenance.stoppingWaitingCurrent },
    stopped: { icon: CircleStop, tone: "muted", title: t.maintenance.taskStopped },
    completed: { icon: SearchX, tone: "muted", title: t.maintenance.noVideosToProcess },
  };

  return (
    <MaintenanceWorkbenchFrame
      list={<MaintenanceEntryListAdapter port={ports.maintenance} />}
      detail={
        entries.length === 0 && snapshot ? (
          <WorkbenchTaskStatePanel
            {...(maintenanceEmptyStates[snapshot.status] ??
              (snapshot.error
                ? { icon: TriangleAlert, tone: "error", title: snapshot.error }
                : { icon: Loader2, tone: "active", title: t.maintenance.readingLocalFiles }))}
            path={snapshot.directoryScope?.scanDir}
            discovery={snapshot.discovery}
          />
        ) : (
          <div className="flex h-full flex-col overflow-auto">
            {/* The comparison shows the path of a single file itself. */}
            {movedFiles.length > (usesDiffView ? 1 : 0) ? (
              <section className="space-y-2 border-b p-4 text-sm">
                <h3 className="font-semibold">{t.maintenance.fileChanges}</h3>
                {movedFiles.map((file) => (
                  <p className="wrap-anywhere" key={file.fileId}>
                    {file.currentPath} → {file.targetPath}
                  </p>
                ))}
              </section>
            ) : null}
            {/* The comparison lists these itself. */}
            {usesDiffView ? null : (
              <div className="space-y-4 p-4 empty:hidden">
                <PreviewOutcomeView preview={detailPreview} />
              </div>
            )}
            <DetailPanelAdapter
              port={ports.detail}
              item={detailItem}
              compare={
                usesDiffView
                  ? {
                      result: compareResult,
                      badgeLabel: t.maintenance.dataCompare,
                      entry: detailEntry ?? undefined,
                      preview: detailPreview,
                      fieldSelections: detailEntry ? fieldSelections[detailEntry.fileId] : undefined,
                      onFieldSelectionChange: handleFieldSelectionChange,
                    }
                  : undefined
              }
            />
          </div>
        )
      }
      batchBar={<MaintenanceBatchBarAdapter port={ports.maintenance} />}
    />
  );
}
