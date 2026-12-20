import { CHINESE_SUBTITLE_STRONG_HINTS, normalizeSubtitleText } from "@mdcz/shared/subtitleFilename";
import type { FileInfo, SubtitleTag } from "@mdcz/shared/types";

export {
  CHINESE_SUBTITLE_FILENAME_TOKEN_HINTS,
  CHINESE_SUBTITLE_STRONG_HINTS,
  detectChineseSubtitleTagInFileName,
  normalizeSubtitleText,
} from "@mdcz/shared/subtitleFilename";

export const SUBTITLE_EXTENSIONS = new Set([
  ".smi",
  ".srt",
  ".idx",
  ".sub",
  ".sup",
  ".psb",
  ".ssa",
  ".ass",
  ".usf",
  ".xss",
  ".ssf",
  ".rt",
  ".lrc",
  ".sbv",
  ".vtt",
  ".ttml",
]);

const CHINESE_SUBTITLE_SIDECAR_TOKEN_HINTS = new Set(["zh", "cn", "chs", "cht", "sc", "tc", "chi", "zho", "uc", "c"]);
const CHINESE_SUBTITLE_SUFFIX_TEXT_HINTS = [...CHINESE_SUBTITLE_STRONG_HINTS, "中文", "繁中", "繁体", "繁體"] as const;
const OTHER_LANGUAGE_SIDECAR_TOKENS = new Set([
  ...["en", "eng", "english", "ja", "jp", "jpn", "japanese", "ko", "kor", "korean"],
  ...["fr", "fra", "fre", "de", "deu", "ger", "es", "spa", "it", "ita", "ru", "rus", "pt", "por"],
  ...["th", "tha", "vi", "vie"],
]);

/** A sidecar with no language counts as Chinese subtitles here; one labelled with another language does not count. */
export const detectSubtitleTagFromSidecarSuffix = (suffix: string): SubtitleTag | undefined => {
  if (!suffix.trim()) {
    return "字幕";
  }

  const normalized = normalizeSubtitleText(suffix);
  const tokens = normalized
    .toLowerCase()
    .split(/[-_.\s()[\]{}【】（）]+/u)
    .filter((token) => token.length > 0);
  if (tokens.some((token) => CHINESE_SUBTITLE_SIDECAR_TOKEN_HINTS.has(token))) {
    return "中文字幕";
  }

  if (CHINESE_SUBTITLE_SUFFIX_TEXT_HINTS.some((hint) => normalized.includes(hint))) {
    return "中文字幕";
  }

  return tokens.some((token) => OTHER_LANGUAGE_SIDECAR_TOKENS.has(token)) ? undefined : "字幕";
};

export const preferSubtitleTag = (...tags: Array<SubtitleTag | undefined>): SubtitleTag | undefined => {
  if (tags.includes("中文字幕")) {
    return "中文字幕";
  }

  if (tags.includes("字幕")) {
    return "字幕";
  }

  return undefined;
};

export const resolveFileInfoSubtitleTag = (
  fileInfo: Pick<FileInfo, "isSubtitled" | "subtitleTag"> | undefined,
): SubtitleTag | undefined => {
  if (!fileInfo) {
    return undefined;
  }

  if (fileInfo.subtitleTag) {
    return fileInfo.subtitleTag;
  }

  return fileInfo.isSubtitled ? "字幕" : undefined;
};
