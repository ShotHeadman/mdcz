export const maintenance = {
  // PathPlanView
  pathChange: "Path change",
  currentPath: "Current path",
  targetPath: "Target path",
  pathAlreadyCompliant: "Current path already conforms to organization rules.",

  // ChangeDiffView
  empty: "(Empty)",
  oldCurrent: "Old (Current)",
  oldEdited: "Old (Edited by hand)",
  oldValueEmpty: "Old value is empty",
  imageSource: "Image source",
  newPreview: "New (Preview)",
  newValueEmpty: "New value is empty",
  noLocalStills: "No local stills currently",
  noTrailer: "No trailer currently",
  newTrailerEmpty: "New trailer is empty",
  currentValue: "Current value",
  currentValueEmpty: "Current value is empty",
  noStills: "No stills currently",
  fetchingDataAndDiff: "Fetching data and generating comparison…",
  waitingInQueue: "Waiting in queue…",
  noFieldDiffs: "Current preview generated no field diffs",
  diffsWillShowHere: "Field diffs will be shown here after preview",
  unchangedFields: "Unchanged fields",
  landscapeDrawNotice:
    "The landscape image with badges (landscape.jpg) will be drawn from the current cover, tags and badge settings.",
  landscapeRemoveNotice:
    "Landscape image badges are off, or the movie no longer matches any badge, so the landscape.jpg MDCz made will be removed.",
  posterRedrawNotice:
    "The poster badges no longer match the current tags or badge settings, and will be redrawn with the current settings.",
  posterKeptNotice:
    "The poster badges no longer match the current tags or badge settings, but MDCz didn't make this poster, so it is kept as it is. To update its badges, run Amazon poster enhancement again for an Amazon poster, or crop the poster again from the detail panel.",
  nfoTitle: "NFO title",
  nfoTitleKeptNotice:
    "The NFO title was edited by hand, so it is kept as it is and the current title template is not applied. To apply it, change the title again with Edit NFO.",

  // MaintenanceBatchBarView
  refreshDiff: "Refresh comparison",
  generateDiff: "Generate comparison",
  executeOrganize: "Execute organize",
  generateOrganizePreview: "Generate organize preview",
  executeImport: "Import to library",
  generateImportPreview: "Generate import preview",
  reexecuteMaintenance: "Re-execute maintenance",
  returnDescription:
    "Returning will clear the current maintenance list, preview results, and execution records. Are you sure you want to continue?",
  dataReplace: "Data Replace",
  analyzingFiles: "Analyzing files…",
  resumeMaintenance: "Resume maintenance",
  pauseMaintenance: "Pause maintenance",
  stopMaintenance: "Stop maintenance",
  recentBatchResults: "Recent batch results",
  successCount: (count: number) => `Success ${count}`,
  failedCount: (count: number) => `Failed ${count}`,
  skippedCount: (count: number) => `Skipped ${count}`,
  confirmReplaceTitle: "Confirm Data Replacement",
  confirmReplaceDesc:
    "This will batch write metadata, images, and file adjustments to selected items based on current preview.",
  analyzingPendingChanges: "Analyzing changes to be applied in this maintenance…",
  preset: "Preset",
  selected: "Selected",
  selectedOfTotal: (selected: number, total: number) => `${selected} / ${total} item(s)`,
  executable: "Executable",
  executableCount: (count: number) => `${count} item(s)`,
  blocked: "Blocked",
  blockedDefaultReason: "Some disc parts could not complete preview",
  fieldsWillChange: (count: number) => `${count} field(s) will change`,
  willAdd: (names: string[]) => `Will add ${names.join(", ")}`,
  additions: { nfo: "NFO", poster: "poster", fanart: "backdrop" },
  translationFailed: (error: string) =>
    `Translation failed; the existing translation or the original text is kept: ${error}`,
  pathWillChange: "Path will be adjusted",
  landscapeWillDraw: "Landscape image will be drawn",
  landscapeWillRemove: "Landscape image will be removed",
  nfoTitleWillUpdate: "NFO title will be updated",
  nfoTitleKept: "NFO title edited by hand, kept as it is",
  posterWillRedraw: "Poster badges will be redrawn",
  posterKept: "Poster kept, badges not updated",
  noChanges: "No changes",
  noExecutableItems: "No executable items",
  startBatchExecution: (count: number) => `Start batch execution (${count} items)`,
  stopMaintenanceTitle: "Stop Maintenance",
  stopMaintenanceDesc:
    "Are you sure you want to stop the current maintenance process? Completed items will not be affected.",
  confirmStop: "Stop",

  // MaintenanceEntryListView
  preparingItems: "Preparing maintenance items…",
  noItems: "No maintenance items",
  selectAll: (selected: number, total: number) => `Select All (${selected}/${total})`,

  // MaintenanceBatchBarAdapter
  startFailed: (error: string) => `Failed to start: ${error}`,
  resumeFailed: (error: string) => `Failed to resume: ${error}`,
  pauseFailed: (error: string) => `Failed to pause: ${error}`,
  stopFailed: (error: string) => `Failed to stop: ${error}`,
  discardSessionFailed: (error: string) => `Failed to discard maintenance session: ${error}`,

  // MaintenanceEntryListAdapter
  multiPartTitle: (title: string, count: number) => `${title} · ${count} disc parts`,
  openFolder: "Open directory",
  play: "Play",
  editNfo: "Edit NFO",
  metrics: {
    total: "Total",
    selected: "Selected",
    processing: "Processing",
    blocked: "Blocked",
  },

  // MaintenanceWorkbenchAdapter
  saveSelectionsFailed: (error: string) => `Failed to save maintenance selections: ${error}`,
  scanningFiles: "Scanning files",
  queued: "Maintenance task queued",
  stoppingWaitingCurrent: "Stopping, waiting for current file to complete",
  noVideosToProcess: "No processable videos found",
  taskCompleted: (count: number) => `Maintenance finished for ${count} movie(s)`,
  viewLibrary: "View library",
  taskStopped: "Maintenance task stopped",
  readingLocalFiles: "Reading local files",
  fileChanges: "File changes",
  dataCompare: "Data comparison",
};
