import type { Website } from "./enums";
import type { AssetRef, RootFileRef } from "./mediaRef";
import type { NormalizedCropRegion } from "./posterCrop";

export type FileId = string;

export interface ActorProfile {
  name: string;
  aliases?: string[];
  gender?: string;
  birth_date?: string;
  birth_place?: string;
  blood_type?: string;
  description?: string;
  photo_url?: string;
  height_cm?: number;
  bust_cm?: number;
  waist_cm?: number;
  hip_cm?: number;
  cup_size?: string;
}

/** What reading the video file found; a value the file does not reveal stays unknown. */
export interface VideoMeta {
  durationSeconds?: number;
  width?: number;
  height?: number;
  bitrate?: number;
}

export interface VideoDetails extends VideoMeta {
  codec?: string;
  bitDepth?: number;
  frameRate?: number;
  audio: { codec?: string; language?: string; channels?: number }[];
  subtitles: { codec?: string; language?: string }[];
}

export interface CrawlerData {
  title: string;
  /** Original crawler title retained when a configured title repair changes `title`. */
  original_title?: string;
  /** Published translation of `title`; never produced by crawlers or the merge. */
  title_zh?: string;
  number: string;
  actors: string[];
  // Prepared actor metadata for NFO/output flows; crawlers do not aggregate this field.
  actor_profiles?: ActorProfile[];
  genres: string[];
  content_type?: string;
  studio?: string;
  director?: string;
  publisher?: string;
  series?: string;
  plot?: string;
  /** Published translation of `plot`; never produced by crawlers or the merge. */
  plot_zh?: string;
  release_date?: string;
  durationSeconds?: number;
  /** Five-point community average. Unrated titles have no value. */
  rating?: number;
  thumb_url?: string;
  poster_url?: string;
  fanart_url?: string;
  thumb_source_url?: string;
  poster_source_url?: string;
  fanart_source_url?: string;
  trailer_source_url?: string;
  scene_images: string[];
  trailer_url?: string;
  /**
   * The originating crawler site. Local NFO snapshots from external tools may
   * not retain this provenance; freshly aggregated crawler data always has it.
   */
  website?: Website;
}

export type NfoEditorField = Exclude<keyof CrawlerData, "original_title">;

export interface FileInfo {
  filePath: string;
  fileName: string;
  extension: string;
  number: string;
  isSubtitled: boolean;
  subtitleTag?: SubtitleTag;
  isUncensored?: boolean;
  /** Classification marker parsed from the filename; user/NFO choices remain authoritative. */
  filenameUncensoredChoice?: UncensoredChoice;
  resolution?: string;
  part?: {
    number: number;
    suffix: string;
  };
}

export type ScrapeResultStatus = "pending" | "processing" | "success" | "failed" | "skipped";
export type SubtitleTag = "字幕" | "中文字幕";

/** Structured record of all files produced by DownloadManager. */
export interface DownloadedAssets {
  rootId?: string;
  thumb?: string;
  poster?: string;
  /** Set when this run drew it. */
  landscape?: string;
  fanart?: string;
  sceneImages: string[];
  trailer?: string;
  /** Flat list of every asset path created during the current scrape. */
  downloaded: string[];
  /** Set when this run produced `poster`. */
  posterRecord?: PosterRecord;
  /** The record of the landscape image this run drew or kept. */
  landscapeRecord?: ImageRecord;
  /** The landscape image MDCz made earlier that this run replaces or drops. */
  staleLandscape?: string;
}

/**
 * An image as MDCz wrote it. A file that no longer matches the hash was changed since and is not MDCz's to redraw or
 * remove.
 */
export interface ImageRecord {
  /** Everything that decided how the image looks, or empty when no badge was drawn. */
  stamp: string;
  sha256: string;
}

/** How MDCz made a poster, so every rebuild repeats it. */
export interface PosterRecord extends ImageRecord {
  /** Absent when scraping made the poster, whose rebuild then follows the scrape's rule. */
  cut?: PosterCut;
}

export interface PosterCut {
  /** An image URL, or `cover` for the movie's cover. */
  source: string;
  /** Always 2:3. */
  crop: NormalizedCropRegion;
}

export interface ScrapeResult {
  existingVersions?: number;
  /** The published file has since been removed from the library. */
  removed?: boolean;
  size?: number;
  resultId?: string;
  artworkRevision?: string;
  fileId: FileId;
  rootId: string;
  relativePath: string;
  fileName: string;
  status: ScrapeResultStatus;
  crawlerData?: CrawlerData;
  videoMeta?: VideoMeta;
  error?: string;
  output?: RootFileRef;
  nfo?: RootFileRef;
  assets: AssetRef[];
  /** Maps each CrawlerData field to the Website that provided the value. */
  sources?: Partial<Record<keyof CrawlerData, Website>>;
  /** Set when the file needs a person: a failure that the pending list explains, or an uncensored type to confirm. */
  pending?: ScrapePendingOutcome;
  part?: FileInfo["part"];
}

export interface ScrapePendingOutcome {
  kind: import("./pending").PendingKindDto;
  number?: string;
  candidates?: import("./pending").AmbiguousCandidate[];
}

export type UncensoredChoice = "umr" | "leak" | "uncensored";

/** NFO elements people edit by hand or in a media server, which MDCz fingerprints to recognize those edits. */
export type NfoEditableField =
  | "title"
  | "originaltitle"
  | "plot"
  | "actor"
  | "genre"
  | "studio"
  | "director"
  | "publisher"
  | "set"
  | "premiered"
  | "rating";

export interface NfoLocalState {
  uncensoredChoice?: UncensoredChoice;
  tags?: string[];
  /** `<lockedfields>` names set in Emby/Jellyfin; MDCz honors the ones it knows and writes them all back. */
  lockedFields?: string[];
  /** Fingerprints of the values MDCz last published in this NFO. */
  published?: Partial<Record<NfoEditableField, string>>;
  /** Fingerprints of the values someone changed since then; those values outrank site data. */
  edits?: Partial<Record<NfoEditableField, string>>;
  /** `<fileinfo>` as MDCz or the media server measured it; maintenance never reads the video, so it writes this back. */
  fileinfo?: Record<string, unknown>;
  /** The detail page someone chose for this movie; scrapes and refreshes use it instead of searching by number. */
  sourcePin?: { site: Website; url: string };
  /** `<dateadded>` as first written; a rewrite keeps it. */
  dateAdded?: string;
  posterRecord?: PosterRecord;
  landscapeRecord?: ImageRecord;
  /** `<movie>` children (and root attributes) MDCz doesn't write, as parsed; a rewrite carries them over. */
  foreignElements?: Record<string, unknown>;
}

export type NamingPreviewSampleId = "standard" | "subtitled" | "multiActor" | "noActor";

export interface NamingPreviewItem {
  sample: NamingPreviewSampleId;
  /** Output folder relative to the target root; empty when files stay in place. */
  folder: string;
  file: string;
  sourcePath: string;
  mediaPath: string;
  metadataDir: string;
  outputs: string[];
}

export interface MediaCandidate {
  path: string;
  name: string;
  size: number;
  lastModified: string | null;
  extension: string;
  ref: RootFileRef;
  /** Already in the library, or the source of a hardlinked or copied library file. */
  inLibrary: boolean;
  existingVersions?: number;
}

// ── Maintenance Mode ──────────────────────────────────────────────

export type MaintenancePresetId = "import_local" | "refresh_metadata" | "remerge" | "local_organize" | "rebuild_all";
/** Assets discovered on disk for an existing video. */
export interface DiscoveredAssets {
  thumb?: string;
  poster?: string;
  landscape?: string;
  fanart?: string;
  sceneImages: string[];
  trailer?: string;
  actorPhotos: string[];
}

/** A single video entry produced by local directory scanning. */
export interface LocalScanEntry {
  fileId: FileId;
  ref: RootFileRef;
  fileInfo: FileInfo;
  /** The NFO metadata is read from; always the first of `nfoPaths`. */
  nfoPath?: string;
  /** Every NFO sidecar belonging to the video, e.g. both `<movie>.nfo` and `movie.nfo`. */
  nfoPaths: string[];
  crawlerData?: CrawlerData;
  /** The NFO's `<title>` as written, template included. */
  nfoTitle?: string;
  nfoLocalState?: NfoLocalState;
  scanError?: string;
  assets: DiscoveredAssets;
  currentDir: string;
  groupingDirectory?: string;
}

/** A single field-level difference between old and new CrawlerData. */
export interface FieldDiffImagePreview {
  src: string;
  fallbackSrcs: string[];
}

export interface FieldDiffImageCollectionPreview {
  items: string[];
}

/** Fields compared in maintenance previews; display labels live in the UI locale dictionaries. */
export type MaintenanceDiffField =
  | "title"
  | "title_zh"
  | "plot"
  | "plot_zh"
  | "studio"
  | "director"
  | "publisher"
  | "series"
  | "release_date"
  | "rating"
  | "durationSeconds"
  | "content_type"
  | "trailer_url"
  | "thumb_url"
  | "poster_url"
  | "actors"
  | "genres"
  | "scene_images";

interface BaseFieldDiff {
  field: MaintenanceDiffField;
  oldValue: unknown;
  newValue: unknown;
  changed: boolean;
  /** Someone changed the field's NFO element after MDCz published it, so its old side is the default choice. */
  userEdited?: boolean;
}

export interface ValueFieldDiff extends BaseFieldDiff {
  kind: "value";
}

export interface ImageFieldDiff extends BaseFieldDiff {
  kind: "image";
  oldPreview: FieldDiffImagePreview;
  newPreview: FieldDiffImagePreview;
}

export interface ImageCollectionFieldDiff extends BaseFieldDiff {
  kind: "imageCollection";
  oldPreview: FieldDiffImageCollectionPreview;
  newPreview: FieldDiffImageCollectionPreview;
}

export type FieldDiff = ValueFieldDiff | ImageFieldDiff | ImageCollectionFieldDiff;

/** Path migration plan for a single video. */
export interface PathDiff {
  fileId: FileId;
  currentVideoPath: string;
  targetVideoPath: string;
  currentDir: string;
  targetDir: string;
  changed: boolean;
}

export type MaintenancePreviewStatus = "pending" | "processing" | "ready" | "blocked";

export interface MaintenancePreviewItem extends Partial<MaintenanceFileOutcome> {
  fileId: FileId;
  previewId?: string;
  status: MaintenancePreviewStatus;
  error?: string;
  /** Why the new title, plot or genres are not translated; the movie can still be applied. */
  translationError?: string;
  fieldDiffs?: FieldDiff[];
  unchangedFieldDiffs?: FieldDiff[];
  proposedCrawlerData?: CrawlerData;
  imageAlternatives?: MaintenanceImageAlternatives;
}

/** What applying a movie's current field selections does to its files. */
export interface MaintenanceFileOutcome {
  pathDiff: PathDiff | null;
  affectedFiles: Array<{ fileId: string; currentPath: string; targetPath: string }>;
  /**
   * Set when the poster's badges no longer match the movie or the badge settings: `redraw` when applying rebuilds it,
   * `kept` when MDCz can't tell the poster is its own and leaves it as it is.
   */
  poster: PosterRebuild | undefined;
  /** Set when applying draws the landscape image with badges, or removes the one MDCz made. */
  landscape: LandscapeUpdate | undefined;
  /**
   * Set when applying changes the NFO's `<title>` in a way the title fields' own differences don't show, such as a new
   * template, or when a title someone edited keeps its text although it doesn't follow the template.
   */
  nfoTitle: NfoTitleUpdate | undefined;
  /** Files the movie lacks and applying creates, which no field difference shows. */
  additions: MaintenanceAddition[];
}

export type MaintenanceAddition = "nfo" | "poster" | "fanart";

export type PosterRebuild = "redraw" | "kept";
export type LandscapeUpdate = "draw" | "remove";
export type NfoTitleUpdate = { status: "update"; current: string; next: string } | { status: "kept" };

export interface MaintenanceImageAlternatives {
  thumb_url?: string[];
  poster_url?: string[];
  scene_images?: string[][];
}

export interface MaintenanceAssetDecisions {
  thumb?: "preserve" | "replace";
  poster?: "preserve" | "replace";
  fanart?: "preserve" | "replace";
  sceneImages?: "preserve" | "replace";
  trailer?: "preserve" | "replace";
}

export type MaintenanceItemStatus = "pending" | "processing" | "success" | "failed" | "skipped";

/** Per-item execution result pushed via IPC events. */
export interface MaintenanceItemResult {
  fileId: FileId;
  batchId?: string;
  status: MaintenanceItemStatus;
  error?: string;
  crawlerData?: CrawlerData;
  updatedEntry?: LocalScanEntry;
  fieldDiffs?: FieldDiff[];
  unchangedFieldDiffs?: FieldDiff[];
  pathDiff?: PathDiff;
}

/** Overall maintenance execution status. */
export interface MaintenanceStatus {
  state: "idle" | "scanning" | "previewing" | "executing" | "paused" | "stopping";
  totalEntries: number | null;
  completedEntries: number;
  successCount: number;
  failedCount: number;
}
