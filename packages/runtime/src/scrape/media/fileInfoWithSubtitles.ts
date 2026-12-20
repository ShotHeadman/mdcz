import type { FileInfo } from "@mdcz/shared/types";
import type { DirectoryInventory } from "../DirectoryInventory";
import { preferSubtitleTag } from "../utils/subtitles";
import {
  findSubtitleSidecars,
  getPreferredSubtitleTagFromSidecars,
  type SubtitleSidecarMatch,
} from "./subtitleSidecars";

export interface FileInfoWithSubtitles {
  fileInfo: FileInfo;
  subtitleSidecars: SubtitleSidecarMatch[];
}

export const resolveFileInfoWithSubtitles = async (
  parsedFileInfo: FileInfo,
  inventory: DirectoryInventory,
): Promise<FileInfoWithSubtitles> => {
  const subtitleSidecars = await findSubtitleSidecars(parsedFileInfo.filePath, inventory);
  const subtitleTag = preferSubtitleTag(
    parsedFileInfo.subtitleTag,
    getPreferredSubtitleTagFromSidecars(subtitleSidecars),
  );

  return {
    fileInfo: {
      ...parsedFileInfo,
      isSubtitled: parsedFileInfo.isSubtitled || subtitleSidecars.some((sidecar) => sidecar.subtitleTag),
      subtitleTag,
    },
    subtitleSidecars,
  };
};
