import path from "node:path";
import { type DiscoveryProgress, directoryTaskScopeSchema } from "@mdcz/shared/directoryTasks";
import type { ScrapeLiveItemDto, ScrapeRunSnapshotDto } from "@mdcz/shared/serverDtos";
import type { ScrapeRunItemSnapshot, ScrapeRunSnapshot } from "./ScrapeRunSession";

export interface ScrapeSnapshotManifest {
  directoryScopeJson?: string | null;
  discoveryJson?: string | null;
  manifestFixedAt?: Date | null;
  id: string;
  rootId: string;
  previousRunId: string | null;
  libraryId: string | null;
  createdAt: Date;
  items: Array<{ id: string; rootId: string; relativePath: string; manualUrl?: string | null }>;
}

const isTerminalStatus = (status: ScrapeRunSnapshot["status"]): boolean =>
  status === "completed" || status === "failed" || status === "stopped" || status === "interrupted";

const liveItemToDto = (item: ScrapeRunItemSnapshot, manualUrl: string | null): ScrapeLiveItemDto => {
  const result = item.result;
  return {
    id: item.id,
    existingVersions: item.existingVersions,
    resultId: result?.resultId ?? null,
    rootId: item.rootId,
    relativePath: item.relativePath,
    fileName: path.posix.basename(item.relativePath),
    status: item.status,
    error: item.error,
    crawlerData: result?.crawlerData ?? null,
    nfoRootId: result?.nfo?.rootId ?? null,
    nfoRelativePath: result?.nfo?.relativePath ?? null,
    outputRootId: result?.output?.rootId ?? null,
    outputRelativePath: result?.output?.relativePath ?? null,
    assets: result?.assets ?? [],
    manualUrl,
    revision: item.revision,
  };
};

export const toScrapeRunSnapshotDto = (input: {
  manifest: ScrapeSnapshotManifest;
  snapshot: ScrapeRunSnapshot;
  startedAt: Date | null;
  rootDisplayName: string;
  completedAt?: Date | null;
}): Omit<ScrapeRunSnapshotDto, "libraryRevision"> => {
  const terminal = isTerminalStatus(input.snapshot.status);
  const completedAt = terminal ? (input.completedAt ?? new Date()) : null;
  const updatedAt = completedAt ?? new Date();
  const manualUrls = new Map(input.manifest.items.map((item) => [item.id, item.manualUrl ?? null]));
  return {
    task: {
      id: input.snapshot.runId,
      kind: "scrape",
      rootId: input.manifest.rootId,
      rootDisplayName: input.rootDisplayName,
      revision: input.snapshot.revision,
      status: input.snapshot.status,
      createdAt: input.manifest.createdAt.toISOString(),
      updatedAt: updatedAt.toISOString(),
      startedAt: input.startedAt?.toISOString() ?? null,
      completedAt: completedAt?.toISOString() ?? null,
      totalItems:
        input.manifest.directoryScopeJson && !input.manifest.manifestFixedAt
          ? null
          : input.snapshot.progress.totalItems,
      successCount: input.snapshot.items.filter((item) => item.status === "success").length,
      failedCount: input.snapshot.items.filter((item) => item.status === "failed").length,
      skippedCount: input.snapshot.items.filter((item) => item.status === "skipped").length,
      error: input.snapshot.error,
      continuity: input.snapshot.status === "interrupted" ? "interrupted" : terminal ? "final" : "live",
      previousTaskId: input.manifest.previousRunId,
      libraryId: input.manifest.libraryId,
    },
    directorySource: input.manifest.directoryScopeJson
      ? directoryTaskScopeSchema.parse(JSON.parse(input.manifest.directoryScopeJson))
      : null,
    discovery:
      input.snapshot.discovery ??
      (input.manifest.discoveryJson ? (JSON.parse(input.manifest.discoveryJson) as DiscoveryProgress) : null),
    progress:
      input.manifest.directoryScopeJson && !input.manifest.manifestFixedAt
        ? { ...input.snapshot.progress, percent: null, totalItems: null }
        : { ...input.snapshot.progress },
    items: input.snapshot.items.map((item) => liveItemToDto(item, manualUrls.get(item.id) ?? null)),
    latestStage: input.snapshot.latestStage
      ? {
          stage: input.snapshot.latestStage.stage,
          relativePath: input.snapshot.latestStage.relativePath,
        }
      : null,
  };
};
