import type { MaintenanceApplySelection, MaintenanceFieldSelectionSide } from "@mdcz/shared/maintenanceTasks";
import type { RootFileRef } from "@mdcz/shared/mediaRef";
import type { NormalizedCropRegion } from "@mdcz/shared/posterCrop";
import type { MaintenanceStartInput, ScrapeFileRefDto } from "@mdcz/shared/serverDtos";
import type { CrawlerData, NfoEditorField } from "@mdcz/shared/types";
import type { PosterCropEditSession } from "../common";
import type { DetailViewItem, ImageCandidateVariant } from "../detail";

export interface DetailNfoReadResponse {
  path: string;
  crawlerData: CrawlerData | null;
}

/** Desktop only: hands a file to the system's player or file manager. */
export interface FileActions {
  play(file: RootFileRef): Promise<void>;
  openFolder(file: RootFileRef): Promise<void>;
}

export interface DetailActionPort extends Partial<FileActions> {
  showFilePath: boolean;
  resolveImageCandidates(
    candidates: string[],
    baseDir?: string,
    item?: DetailViewItem | null,
    variant?: ImageCandidateVariant,
  ): Promise<string[]>;
  readNfo(item: DetailViewItem, path: string): Promise<DetailNfoReadResponse>;
  writeNfo(item: DetailViewItem, path: string, data: CrawlerData, changedFields: NfoEditorField[]): Promise<void>;
  /** Null when the item has no saved cover to crop. */
  preparePosterCrop(item: DetailViewItem): Promise<PosterCropEditSession | null>;
  savePosterCrop(item: DetailViewItem, crop: NormalizedCropRegion): Promise<{ posterUrl: string }>;
}

export interface ScrapeActionTarget {
  filePath: string;
  ref: ScrapeFileRefDto;
}

export interface ScrapeActionPort extends Partial<FileActions> {
  rerunDirectory(runId: string): Promise<void>;
  cancelActorSync(runId: string): Promise<void>;
  /** Re-scrapes library files, from one detail page (pinning it), or by number with `unpin` (dropping a pinned page). */
  rescrape(targets: ScrapeActionTarget[], source?: { manualUrl: string } | { unpin: true }): Promise<void>;
  retryFailed(itemIds?: readonly string[]): Promise<void>;
  removeRecord?(targets: ScrapeActionTarget[]): Promise<void>;
  openNfo(path: string): Promise<void> | void;
}

export interface MaintenanceActionPort extends Partial<FileActions> {
  openNfo(path: string): Promise<void> | void;
  /** Reads the session again; the answer goes to the maintenance store. */
  refresh(): Promise<void>;
  updateDraft(previewId: string, fieldSelections: Record<string, MaintenanceFieldSelectionSide>): Promise<void>;
  discardSession(): Promise<void>;
  start(input: MaintenanceStartInput): Promise<void>;
  execute(selections: MaintenanceApplySelection[]): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
}

export interface SharedWorkbenchPorts {
  detail: DetailActionPort;
  scrape: ScrapeActionPort;
  maintenance: MaintenanceActionPort;
}
