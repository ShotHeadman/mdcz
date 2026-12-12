import type { MovieAssetFileNames } from "@mdcz/shared/assetNaming";
import type { Configuration } from "@mdcz/shared/config";
import type { CrawlerData, DiscoveredAssets, DownloadedAssets, MaintenanceAssetDecisions } from "@mdcz/shared/types";
import type { ImageAlternatives } from "../../aggregation";
import type { DirectoryInventory } from "../../DirectoryInventory";
import type { ImageDownloadService } from "../ImageDownloadService";
import type { SceneImageDownloader } from "../SceneImageDownloader";

export type RefreshableAssetKey = keyof Pick<DownloadedAssets, "thumb" | "poster" | "fanart">;
export type PrimaryImageKey = keyof Pick<DownloadedAssets, "thumb" | "poster">;
export type AssetDecision = MaintenanceAssetDecisions[keyof MaintenanceAssetDecisions];

/** Optional callbacks for download progress reporting. */
export interface DownloadCallbacks {
  /** Called after each scene image completes (success or fail). */
  onSceneProgress?: (downloaded: number, total: number) => void;
  /** Reports the exact remote URLs that produced the finalized local scene image set for this scrape. */
  onResolvedSceneImageUrls?: (urls: string[] | undefined) => void;
  onDerivedPosterSource?: (url: string) => void;
  /** Reports a cover or poster saved from another site's image because the scraped one could not be fetched. */
  onFallbackImageSource?: (key: PrimaryImageKey, url: string) => void;
  /** Force a primary image to refresh even when its keep flag is enabled. */
  forceReplace?: Partial<Record<RefreshableAssetKey, boolean>>;
  /** Preserve or replace selected maintenance-managed assets regardless of preset keep flags. */
  assetDecisions?: MaintenanceAssetDecisions;
  /** Cancels in-flight work when the current scrape is stopped. */
  signal?: AbortSignal;
}

export interface DownloadExecutionPlan {
  outputDir: string;
  existingAssetDir: string;
  existingAssets?: DiscoveredAssets;
  inventory: DirectoryInventory;
  movieBaseName: string;
  assetFileNames: MovieAssetFileNames;
  /** Off when the global setting is off, and for movies that share a folder. */
  sceneImages: boolean;
  data: CrawlerData;
  config: Configuration;
  imageAlternatives: Partial<ImageAlternatives>;
  callbacks?: DownloadCallbacks;
  forceReplace: Partial<Record<RefreshableAssetKey, boolean>>;
  assetDecisions: MaintenanceAssetDecisions;
  signal?: AbortSignal;
}

export interface DownloadExecutionContext {
  plan: DownloadExecutionPlan;
  assets: DownloadedAssets;
  imageDownloader: ImageDownloadService;
  sceneImageDownloader: SceneImageDownloader;
  /** The landscape cover that fanart and small-poster crops come from: the thumb, or with thumbs off a one-time download. */
  resolveCover(): Promise<string | undefined>;
  logger: {
    info(message: string): void;
    warn(message: string): void;
  };
}

export interface AssetDownloader {
  shouldDownload(plan: DownloadExecutionPlan): boolean;
  download(context: DownloadExecutionContext): Promise<void>;
}
