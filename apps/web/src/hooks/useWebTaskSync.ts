import type { MaintenanceActiveSessionSnapshot } from "@mdcz/shared/maintenanceTasks";
import type { ScrapeLiveRunsResponse, ScrapeRunSnapshotDto } from "@mdcz/shared/serverDtos";
import { applyActorSyncJob } from "@mdcz/views/adapters";
import { applyMaintenanceSessionSnapshot } from "@mdcz/views/state/maintenanceStore";
import { createRefreshCoordinator } from "@mdcz/views/state/refreshCoordinator";
import { useScrapeStore } from "@mdcz/views/state/scrapeStore";
import { useWorkbenchTaskStore } from "@mdcz/views/state/workbenchTaskStore";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api, subscribeTaskNotifications } from "../client";
import { refreshPendingQueries } from "../lib/pendingQueries";
import { queryKeys } from "../lib/queryKeys";
import { applyScrapeLiveRunsSnapshot, readFinishedScrapeRuns, readScrapeRunsSnapshot } from "../taskHydration";

const FAST_POLL_INTERVAL_MS = 2_000;

let requestLiveRunsFromUi: (() => void) | null = null;
let requestMaintenanceFromUi: (() => Promise<void>) | null = null;

/** Used by Web scrape mutations after their acknowledgement; it never applies mutation state. */
export const requestScrapeLiveRunsRefresh = (): void => {
  requestLiveRunsFromUi?.();
};

/**
 * Reads the maintenance session after a change made here. Every read goes through the one coordinator, so an older
 * answer can't replace a newer one.
 */
export const refreshMaintenanceSession = async (): Promise<void> => {
  await requestMaintenanceFromUi?.();
};

export const useWebTaskSync = (): void => {
  const queryClient = useQueryClient();
  useEffect(() => {
    let closed = false;
    // A proxy can accept the connection and pass nothing on, so only a received event proves the stream works.
    let streamAlive = false;
    let fastPollingTimer: ReturnType<typeof setInterval> | null = null;
    const refreshErrors: Record<"actorSync" | "finishedScrape" | "maintenance" | "scrape", string | null> = {
      actorSync: null,
      finishedScrape: null,
      maintenance: null,
      scrape: null,
    };
    let actorSyncPushes = 0;
    const lastActorSyncPush = new Map<string, number>();
    const updateRefreshError = (source: keyof typeof refreshErrors, error: unknown | null): void => {
      refreshErrors[source] = error === null ? null : error instanceof Error ? error.message : String(error);
      useWorkbenchTaskStore.getState().setRefreshError(
        Object.values(refreshErrors)
          .filter((message): message is string => Boolean(message))
          .join("；") || null,
      );
    };

    const stopFastPolling = (): void => {
      if (!fastPollingTimer) return;
      clearInterval(fastPollingTimer);
      fastPollingTimer = null;
    };

    const coordinator = createRefreshCoordinator<ScrapeLiveRunsResponse>({
      read: readScrapeRunsSnapshot,
      apply: (response) => {
        if (closed) return;
        applyScrapeLiveRunsSnapshot(response.runs);
      },
      onError: (error) => updateRefreshError("scrape", error),
      onSuccess: () => {
        updateRefreshError("scrape", null);
        if (streamAlive) stopFastPolling();
      },
    });
    const finishedRunsCoordinator = createRefreshCoordinator<ScrapeRunSnapshotDto[]>({
      read: readFinishedScrapeRuns,
      apply: (runs) => {
        if (!closed) runs.forEach(useScrapeStore.getState().setSnapshot);
      },
      onError: (error) => updateRefreshError("finishedScrape", error),
      onSuccess: () => updateRefreshError("finishedScrape", null),
    });
    const maintenanceCoordinator = createRefreshCoordinator<MaintenanceActiveSessionSnapshot | null>({
      read: async () => await api.maintenance.getActiveSession(),
      apply: (session) => {
        if (closed) return;
        applyMaintenanceSessionSnapshot(session);
      },
      onError: (error) => updateRefreshError("maintenance", error),
      onSuccess: () => updateRefreshError("maintenance", null),
    });
    const refreshLiveRuns = (): void => {
      void coordinator.request();
    };
    const refreshFinishedRuns = (): void => {
      void finishedRunsCoordinator.request();
    };
    const refreshPending = (): void => {
      void refreshPendingQueries(queryClient);
    };
    // Actor sync events have no replay, so every (re)connect rereads the jobs the server still holds.
    const refreshActorSync = (): void => {
      const readAfterPush = actorSyncPushes;
      void api.scrape.actorSyncStatus().then(
        (jobs) => {
          if (closed) return;
          updateRefreshError("actorSync", null);
          // A job pushed while the read was under way is newer than what the read returned.
          for (const job of jobs) if ((lastActorSyncPush.get(job.runId) ?? 0) <= readAfterPush) applyActorSyncJob(job);
        },
        (error) => {
          if (!closed) updateRefreshError("actorSync", error);
        },
      );
    };
    const startFastPolling = (): void => {
      refreshLiveRuns();
      void refreshMaintenanceSession();
      if (fastPollingTimer) return;
      fastPollingTimer = setInterval(() => {
        refreshLiveRuns();
        void refreshMaintenanceSession();
      }, FAST_POLL_INTERVAL_MS);
    };

    requestLiveRunsFromUi = refreshLiveRuns;
    const requestMaintenance = (): Promise<void> => maintenanceCoordinator.request();
    requestMaintenanceFromUi = requestMaintenance;

    refreshLiveRuns();
    void refreshMaintenanceSession();

    const unsubscribe = subscribeTaskNotifications({
      onError: () => {
        streamAlive = false;
        startFastPolling();
      },
      onHeartbeat: () => {
        streamAlive = true;
        // The stream announces every change, so only a read that failed is worth repeating.
        if (refreshErrors.scrape) refreshLiveRuns();
        if (refreshErrors.finishedScrape) refreshFinishedRuns();
        if (refreshErrors.maintenance) void refreshMaintenanceSession();
      },
      onNotification: (payload) => {
        streamAlive = true;
        if (payload.kind === "actor-sync") {
          actorSyncPushes += 1;
          lastActorSyncPush.set(payload.job.runId, actorSyncPushes);
          applyActorSyncJob(payload.job);
        }
        if (payload.kind === "library-edit") {
          queryClient.setQueryData(queryKeys.libraryEdit, payload.job);
        }
        if (payload.kind !== "invalidate") return;
        const reconnected = payload.resources.includes("ready");
        if (reconnected) void queryClient.invalidateQueries({ queryKey: queryKeys.libraryEdit });
        if (reconnected || payload.resources.includes("library")) {
          void queryClient.invalidateQueries({ queryKey: queryKeys.library.all });
          void queryClient.invalidateQueries({ queryKey: queryKeys.overview.all });
          void queryClient.invalidateQueries({ queryKey: queryKeys.scrape.results });
          refreshLiveRuns();
          refreshFinishedRuns();
        }
        if (reconnected || payload.resources.includes("activity"))
          void queryClient.invalidateQueries({ queryKey: queryKeys.activity.list });
        if (reconnected) {
          void refreshMaintenanceSession();
          refreshPending();
          refreshActorSync();
          return;
        }
        if (payload.resources.includes("scrape-live")) refreshLiveRuns();
        if (payload.resources.includes("maintenance")) void refreshMaintenanceSession();
        if (payload.resources.includes("pending")) refreshPending();
        if (payload.resources.includes("stage-names"))
          void queryClient.invalidateQueries({ queryKey: queryKeys.library.stageNames });
      },
    });

    return () => {
      closed = true;
      coordinator.dispose();
      finishedRunsCoordinator.dispose();
      maintenanceCoordinator.dispose();
      if (requestLiveRunsFromUi === refreshLiveRuns) requestLiveRunsFromUi = null;
      if (requestMaintenanceFromUi === requestMaintenance) requestMaintenanceFromUi = null;
      stopFastPolling();
      unsubscribe();
    };
  }, [queryClient]);
};
