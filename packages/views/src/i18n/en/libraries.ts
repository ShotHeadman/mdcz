import type { AssetNamingMode, NfoNamingMode } from "@mdcz/shared/assetNaming";
import type { AutomationLevel, DiscoveryMode, MediaLibraryIssueCode, PlacementMode } from "@mdcz/shared/mediaLibrary";

export const libraries = {
  title: "Libraries",
  description:
    "A library defines where incoming videos arrive, where organized movies go with naming templates, and placement rules. Scrapes publish into a library.",
  add: "Add library",
  createFirst: "Create your first library",
  createFirstDescription: "Set up source and output directories where finished movies are organized.",
  importExisting: "I already have a library",
  importExistingDescription:
    "Point MDCz at a directory that already holds videos and NFOs; nothing in it is moved or rewritten.",
  importTitle: "Add an existing library",
  importSave: "Save and scan",
  health: {
    title: "Health",
    movies: (count: number) => `${count} movies indexed`,
    notScanned: "No movies yet. A scan adds the ones in the folder that already have an NFO and changes no files.",
    scan: "Scan",
    scanning: (percent: number | undefined) => (percent === undefined ? "Scanning" : `Scanning ${percent}%`),
    added: (count: number) => `${count} added`,
    unscraped: (count: number) => `${count} without an NFO, not added`,
    scrape: "Scrape",
    rejected: "Not added",
    skipped: (count: number) => `${count} skipped`,
    rejectedCount: (count: number) => `${count} could not be added`,
    pending: (count: number) => `${count} files pending`,
    unchecked: "Not scanned",
    viewFile: "View details",
    rebuildLink: "Rebuild link",
    lastScan: "Last scanned",
    cancelled: "Scan cancelled",
    healthy: "Files OK",
    incomplete: "Scan incomplete",
    affected: (count: number) => `Movies with file issues · ${count}`,
    reasons: {
      missingFile: "Video missing",
      missingLink: "Link missing",
      wrongTarget: "Wrong link target",
      conflict: "Link path conflict",
      unregistered: "Unregistered link",
      inaccessible: "Inaccessible",
      customTarget: "Custom link, unverified",
    },
  },
  edit: "Edit",
  delete: "Delete",
  deleteTitle: (name: string) => `Delete library "${name}"?`,
  deleteDescription: "Only removes library settings and watch state; files and NFOs stay untouched.",
  loadFailed: (error: string) => `Could not load libraries: ${error}`,
  editorCreateTitle: "New library",
  editorEditTitle: "Edit library",
  save: "Save",
  fields: {
    name: "Name",
    sourcePath: "Source directory",
    sourcePathHint: "Where new videos arrive, for example the download directory or a cloud drive mount.",
    importSourcePathHint: "The directory that already holds your videos and NFOs.",
    outputPath: "Output directory",
    outputPathHint: "Where finished movies and their metadata go. Point your media server at this directory.",
    placement: "Placement",
    folderTemplate: "Folder template",
    fileTemplate: "File name template",
    assetNaming: "Asset file naming",
    nfoNaming: "NFO file naming",
    namingHint: "Applies to posters, thumbnails, fanart, trailers, and NFOs; takes effect on next scrape or save.",
    sharedFolderNaming:
      "Multiple movies share this folder: files follow video name, only <filename>.nfo is written, no scene images (prevents overwrite).",
    inPlaceNaming:
      "When a source folder holds multiple movies, files follow video name and scene images are skipped (prevents overwrite). For a folder and scene images per movie, choose Move and set the output directory to the source directory.",
    automation: "Automation",
    discovery: "Discovery",
    cloudPath: "CloudDrive2 path",
    cloudPathHint: "This library's root as CloudDrive2 names it, for example /115/Downloads.",
    scanIntervalMinutes: "Full rescan interval (minutes)",
    scanIntervalHint:
      "Periodic fallback scan to catch new files when filesystem events don't fire (e.g. some network or cloud mounts).",
    directWrite: "Direct write (cloud mount)",
    directWriteHint:
      "Stages files locally and writes directly to the final name, avoiding temporary file renames that fail on cloud mounts (e.g. EIO errors).",
  },
  assetNamings: { fixed: "Fixed names", followVideo: "Follow the video file name" } satisfies Record<
    AssetNamingMode,
    string
  >,
  nfoNamings: {
    both: "Both (movie.nfo & <filename>.nfo)",
    movie: "movie.nfo only",
    filename: "<file name>.nfo only",
  } satisfies Record<NfoNamingMode, string>,
  placements: {
    move: {
      label: "Move",
      description:
        "Move videos into the output directory and rename by template. Videos from the polled qBittorrent category are automatically hardlinked instead so they keep seeding.",
    },
    hardlink: {
      label: "Hardlink",
      description:
        "Add a hardlink in the output directory and keep the source, so torrents keep seeding. Both directories must be on the same volume.",
    },
    copy: { label: "Copy", description: "Copy videos into the output directory and keep the source." },
    symlink: {
      label: "Symlink",
      description: "Keep videos where they are; put a symbolic link next to the metadata in the output directory.",
    },
    strm: {
      label: "STRM stub (.strm)",
      description:
        "Keep videos in place (local or cloud) and create a .strm file pointing to each video next to the metadata in the output directory. Your media server must access videos at the same path as MDCz.",
    },
    metadataOnly: {
      label: "Metadata only",
      description:
        "Keep videos in place and export only NFOs and images to the output directory for archiving; media servers can't play from the output directory.",
    },
    inPlace: {
      label: "In-place",
      description:
        "Keep videos in place with original names and write metadata alongside them. No output directory needed.",
    },
  } satisfies Record<PlacementMode, { label: string; description: string }>,
  automationLevels: {
    off: { label: "Off", description: "Only scrapes you start." },
    register: {
      label: "Manual review",
      description: "New files are added to the pending queue for manual review and scraping.",
    },
    scrape: {
      label: "Auto-scrape",
      description: "Automatically scrape new files as soon as downloading or transfer finishes.",
    },
  } satisfies Record<AutomationLevel, { label: string; description: string }>,
  discoveryModes: {
    events: { label: "Local change events", description: "Watch the source directory for file system events." },
    clouddrive: {
      label: "CloudDrive2 webhook",
      description: "CloudDrive2 reports changes to MDCz; set its file system watcher to POST to the webhook below.",
    },
  } satisfies Record<DiscoveryMode, { label: string; description: string }>,
  baselineNotice:
    "When automation is first enabled, files already in the source directory are not scraped automatically; scrape them from the workbench.",
  issues: {
    libraryPathNotAbsolute: "Enter an absolute path",
    libraryOutputRequired: "This placement needs an output directory",
    libraryOutputOverlapsSource: "The output directory cannot overlap with or be inside the source directory",
    libraryCloudPathInvalid: "Enter the library root as a CloudDrive2 path starting with /",
    optionalSegmentPathSeparator: "Optional segments [] cannot contain path separators",
  } satisfies Record<MediaLibraryIssueCode, string> as Record<string, string | undefined>,
  card: {
    source: "Source",
    output: "Output",
    noOutput: "Alongside videos",
    automationOff: "Manual",
    cloudDriveLastEvent: (time: string | null) =>
      time
        ? `Last CloudDrive2 event for this library: ${time}`
        : "No CloudDrive2 event for this library since MDCz started. Check the webhook and the cloud path.",
  },
  stubSourceHint:
    "This source holds .strm stubs. Choose In-place: metadata is written beside each stub and stubs stay where a STRM helper expects them.",
};
