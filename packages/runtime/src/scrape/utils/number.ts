import { basename, extname } from "node:path";
import { type Configuration, PART_STYLE_OPTIONS } from "@mdcz/shared/config";
import type { FileInfo } from "@mdcz/shared/types";
import {
  CHINESE_SUBTITLE_FILENAME_TOKEN_HINTS,
  CHINESE_SUBTITLE_STRONG_HINTS,
  detectChineseSubtitleTagInFileName,
} from "./subtitles";

const FILENAME_DELIMITER_SOURCE = String.raw`[-_.\s\[\](){}【】（）]`;

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const joinRegexAlternation = (values: readonly string[]): string => values.map(escapeRegex).join("|");

const SUBTITLE_TOKEN_SOURCE = joinRegexAlternation([
  ...CHINESE_SUBTITLE_FILENAME_TOKEN_HINTS,
  ...CHINESE_SUBTITLE_STRONG_HINTS,
]);
const UNCENSORED_PATTERN = new RegExp(
  `(?:^|${FILENAME_DELIMITER_SOURCE})(?:UC|U)(?:$|${FILENAME_DELIMITER_SOURCE})`,
  "iu",
);
const CRACKED_CU_TOKEN_SOURCE = `C${FILENAME_DELIMITER_SOURCE}U`;
const CRACKED_CU_PATTERN = new RegExp(
  `(?:^|${FILENAME_DELIMITER_SOURCE})${CRACKED_CU_TOKEN_SOURCE}(?:$|${FILENAME_DELIMITER_SOURCE})`,
  "iu",
);
const UMR_PATTERN = new RegExp(
  `(?:^|${FILENAME_DELIMITER_SOURCE})(?:${CRACKED_CU_TOKEN_SOURCE}|UMR|破解)(?:$|${FILENAME_DELIMITER_SOURCE})`,
  "iu",
);
// `\d{3,4}P` also reads back the ` - <height>p` version suffixes, whose heights come from probing (e.g. 800p).
const RESOLUTION_PATTERNS = [/\b8K\b/iu, /\b4K\b/iu, /\b\d{3,4}P\b/iu];
const PART_WORDS = joinRegexAlternation([...PART_STYLE_OPTIONS.filter((style) => style !== "RAW"), "EP"]);
const PART_SOURCE = String.raw`[-_.\s](?:${PART_WORDS})[-_\s]?(\d{1,2})`;
const PART_PATTERN = new RegExp(String.raw`(${PART_SOURCE})(?=$|[-_.\s])`, "giu");
const FC2_JP_PART_PATTERN = /([-_.\s](前番|前編|後番|後編))(?=$|[-_.\s])/gu;
const FC2_CIRCLED_PART_DIGITS = "①②③④⑤⑥⑦⑧⑨";
const FC2_CIRCLED_PART_PATTERN = new RegExp(
  String.raw`FC2(?:[-_.\s]?PPV)?[-_.\s]?\d{5,}([-_.\s](?:.+?[-_.\s])?([${FC2_CIRCLED_PART_DIGITS}]))(?:${FILENAME_DELIMITER_SOURCE}(?:U|${SUBTITLE_TOKEN_SOURCE}))*$`,
  "iu",
);
const TRAILING_SUBTITLE_PATTERN = new RegExp(`${FILENAME_DELIMITER_SOURCE}(?:${SUBTITLE_TOKEN_SOURCE})$`, "iu");
const TRAILING_ATTACHED_CHINESE_SUBTITLE_PATTERN = /(?<=\d)(?:CHS|CH)$/iu;
const TRAILING_UMR_PATTERN = new RegExp(`${FILENAME_DELIMITER_SOURCE}(?:${CRACKED_CU_TOKEN_SOURCE}|UMR|破解)$`, "iu");
const TRAILING_UNCENSORED_PATTERN = /[-_.\s]U$/iu;
const TRAILING_PART_PATTERN = new RegExp(`${PART_SOURCE}$`, "iu");
const TRAILING_FC2_JP_PART_PATTERN = /[-_.\s](?:前番|前編|後番|後編)$/u;
const TRAILING_BARE_PART_PATTERN = /[-_.\s][1-9]$/u;

const SHORT_TOKEN_PATTERNS = [
  "4K",
  "4KS",
  "8K",
  "2160P",
  "1080P",
  "720P",
  "FHD",
  "HD",
  "SD",
  "HEVC",
  "H264",
  "H265",
  "X264",
  "X265",
  "AAC",
  "DVD",
  "FULL",
] as const;

const COMMON_DOMAIN_PATTERN =
  /(?:^|[-_.\s[])(?:WWW\.)?[A-Z0-9_-]+\.(?:COM|NET|ORG|LA|CC|ME|XYZ|TOP|VIP|TV)[@_\-\s]*/giu;

const KIN8_TAG = /KIN8(?:TENGOKU)?[-_\s]?(?=\d)/giu;

const stripTrailingTokens = (value: string): string => {
  let current = value;

  while (true) {
    const stripped = current
      .replace(TRAILING_SUBTITLE_PATTERN, "")
      .replace(TRAILING_ATTACHED_CHINESE_SUBTITLE_PATTERN, "")
      .replace(TRAILING_UMR_PATTERN, "")
      .replace(TRAILING_UNCENSORED_PATTERN, "")
      .replace(TRAILING_PART_PATTERN, "")
      .replace(TRAILING_FC2_JP_PART_PATTERN, "")
      .replace(TRAILING_BARE_PART_PATTERN, "");

    if (stripped === current) {
      return stripped;
    }

    current = stripped;
  }
};

const normalizeName = (rawName: string, escapeStrings: string[]): string => {
  let normalized = rawName.normalize("NFC").toUpperCase();

  for (const token of escapeStrings) {
    if (!token.trim()) {
      continue;
    }
    normalized = normalized.replaceAll(token.toUpperCase(), "");
  }

  normalized = normalized.replace(COMMON_DOMAIN_PATTERN, "-");

  for (const token of SHORT_TOKEN_PATTERNS) {
    normalized = normalized.replace(new RegExp(`[-_.\\s\\[]${token}[-_.\\s\\]]`, "giu"), "-");
  }

  normalized = normalized
    .replace(/FC2[-_ ]?PPV/giu, "FC2-")
    .replace(/GACHIPPV/giu, "GACHI")
    .replace(KIN8_TAG, "KIN8-")
    .replace(/--+/gu, "-")
    .replace(/\d{4}[-_.]\d{1,2}[-_.]\d{1,2}/gu, "")
    .replace(/[-[]\d{2}[-_.]\d{2}[-_.]\d{2}\]?/gu, "")
    .replace(/[-_.\s][A-Z0-9]\.$/gu, "");

  normalized = stripTrailingTokens(normalized)
    .replace(/[-_.\s]+/gu, "-")
    .replace(/^[-_.\s]+|[-_.\s]+$/gu, "");

  return normalized;
};

const normalizeNumber = (value: string): string => {
  return value
    .replace(/^FC-/u, "FC2-")
    .replace(/--+/gu, "-")
    .replace(/^[-_.\s]+|[-_.\s]+$/gu, "");
};

type NumberExtractionRule = {
  pattern: RegExp;
  format?: (match: RegExpMatchArray) => string;
};

const joinFirstTwoCaptures = (match: RegExpMatchArray): string => `${match[1]}-${match[2]}`;
const formatFirstCapture = (prefix: string): NonNullable<NumberExtractionRule["format"]> => {
  return (match) => `${prefix}-${match[1]}`;
};

// Caribbeancompr is a separate studio that shares Caribbeancom's prefix. Surnames end or start with "mura"
// (`Nakamura`, `Murakami`), so that tag alone must not touch other letters.
const DATE_SEQUENCE_STUDIO =
  "(?<studio>1PON(?:DO)?|10MU(?:SUME)?|CARIB(?:BEANCOM)?(?:PR)?|PACO(?:PACOMAMA)?|MURAMURA|(?<![A-Z])MURA(?![A-Z]))";
const DATE_SEQUENCE = String.raw`(?<date>\d{6})[-_](?<sequence>\d{2,4})`;
// Canonical prefix, separator and sequence length of each date-sequence studio.
const DATE_SEQUENCE_FORMATS: Record<string, { separator: string; sequence: RegExp }> = {
  "1PON": { separator: "_", sequence: /^\d{3}$/u },
  "10MU": { separator: "_", sequence: /^\d{2}$/u },
  CARIB: { separator: "-", sequence: /^\d{3}$/u },
  CARIBPR: { separator: "_", sequence: /^\d{3}$/u },
  PACO: { separator: "_", sequence: /^\d{3}$/u },
  MURA: { separator: "_", sequence: /^\d{3,4}$/u },
};
// Studio tags lead (`1pon-100524_001`) or trail (`100524_001-1pon`) the number.
const TAGGED_DATE_SEQUENCE_PATTERNS = [
  new RegExp(String.raw`${DATE_SEQUENCE_STUDIO}[-_.\s]*${DATE_SEQUENCE}(?!\d)`, "giu"),
  new RegExp(String.raw`(?<!\d)${DATE_SEQUENCE}[-_.\s]*${DATE_SEQUENCE_STUDIO}`, "giu"),
];

/** The studio and its own label of a date-sequence number that names its studio, e.g. `1PON` and `100524_001`. */
export const readTaggedDateSequence = (text: string): { studio: string; label: string } | undefined => {
  for (const pattern of TAGGED_DATE_SEQUENCE_PATTERNS) {
    for (const { groups } of text.matchAll(pattern)) {
      if (!groups) continue;
      const tag = groups.studio.toUpperCase();
      const studio = tag.startsWith("CARIB") ? (tag.endsWith("PR") ? "CARIBPR" : "CARIB") : tag.slice(0, 4);
      const format = DATE_SEQUENCE_FORMATS[studio];
      if (!format?.sequence.test(groups.sequence)) continue;
      return { studio, label: `${groups.date}${format.separator}${groups.sequence}` };
    }
  }
  return undefined;
};

/** A number the user typed, with its studio spelled the way file names are read (`PACOPACOMAMA-…` → `PACO-…`). */
export const normalizeTypedNumber = (number: string): string => {
  const typed = number.trim().toUpperCase();
  const tagged = readTaggedDateSequence(typed);
  return tagged ? `${tagged.studio}-${tagged.label}` : typed.replace(KIN8_TAG, "KIN8-");
};

const ORDERED_NUMBER_EXTRACTION_RULES: NumberExtractionRule[] = [
  { pattern: /(FC2-\d{5,})/iu },
  { pattern: /(FC2\d{5,})/iu },
  { pattern: /(HEYZO-\d{3,})/iu },
  { pattern: /(HEYZO\d{3,})/iu },
  { pattern: /(TH101-\d{3,}-\d{5,})/iu },
  { pattern: /H0930-?([A-Z]{2,}\d{2,}[A-Z]?)/iu, format: formatFirstCapture("H0930") },
  { pattern: /H4610-?([A-Z]{2,}\d{2,}[A-Z]?)/iu, format: formatFirstCapture("H4610") },
  { pattern: /(?<![A-Z\d])C0930-?([A-Z]{2,}\d{3,})/iu, format: formatFirstCapture("C0930") },
  // Nyoshin's n#### codes collide with Tokyo-Hot's, so only a name that says "nyoshin" keeps the studio.
  { pattern: /(?<![A-Z\d])NYOSHIN-?((?:N|LES)\d{3,4})(?!\d)/iu, format: formatFirstCapture("NYOSHIN") },
  { pattern: /(T28-?\d{3,})/iu },
  { pattern: /(S2M[BD]*-\d{3,})/iu },
  { pattern: /(MCB3D[BD]*-\d{2,})/iu },
  { pattern: /(KIN8-\d{3,})/iu },
  { pattern: /(CW3D2D?BD-?\d{2,})/iu },
  { pattern: /(MMR-?[A-Z]{2,}-?\d+[A-Z]*)/iu },
  { pattern: /(XXX-AV-\d{4,})/iu },
  { pattern: /(MKY-[A-Z]+-\d{3,})/iu },
  { pattern: /([A-Z]{2,})00(\d{3})/iu, format: joinFirstTwoCaptures },
  { pattern: /(\d{2,}[A-Z]{2,}-\d{2,}[A-Z]?)/iu },
  { pattern: /((?=[A-Z0-9]*[A-Z])[A-Z0-9]{2,}-\d{2,}[A-Z]?)/iu },
  { pattern: /(?:^|[^A-Z])(N\d{4})(?:[^A-Z]|$)/iu },
  { pattern: /([A-Z]+-[A-Z]\d+)/iu },
  { pattern: /(\d{2,}[-_]\d{2,})/iu },
  { pattern: /(\d{3,}-[A-Z]{3,})/iu },
  { pattern: /H_\d{3,}([A-Z]{2,})(\d{2,})/iu, format: joinFirstTwoCaptures },
  { pattern: /([A-Z]{3,}).*?(\d{2,})/iu, format: joinFirstTwoCaptures },
  { pattern: /([A-Z]{2,}).*?(\d{3,})/iu, format: joinFirstTwoCaptures },
];

export const extractNumber = (fileName: string, escapeStrings: string[] = []): string => {
  const tagged = readTaggedDateSequence(fileName);
  if (tagged) {
    return `${tagged.studio}-${tagged.label}`;
  }

  const normalized = normalizeName(fileName, escapeStrings);
  const rule = ORDERED_NUMBER_EXTRACTION_RULES.find(({ pattern }) => pattern.test(normalized));
  const match = rule ? normalized.match(rule.pattern) : null;
  // A name no rule matches has no number; returning the whole name would become a pseudo-number that queries every
  // site instead of parking the file as `no_number`.
  if (!rule || !match) return "";
  const number = normalizeNumber(rule.format?.(match) ?? match[1] ?? match[0]);

  // Name normalization turns every separator into "-", but in a bare date-sequence number "_" and "-" name
  // different studios, so the separator is read back from the original name.
  const dateSequence = number.match(/^(\d{6})-(\d{2,3})$/u);
  return dateSequence
    ? (fileName.match(new RegExp(String.raw`(?<!\d)${dateSequence[1]}[-_]${dateSequence[2]}(?!\d)`, "u"))?.[0] ??
        number)
    : number;
};

/**
 * The number an AI read from a file name, or `undefined` when it cannot be trusted: the name must spell the answer
 * out (separators and zero padding aside), so the AI picks among the name's own characters instead of recalling a
 * work, and the parser must read a number other than the one that already missed.
 */
export const acceptAiNumber = (fileName: string, missedNumber: string, answer: string): string | undefined => {
  const tokens = answer
    .normalize("NFKC")
    .toUpperCase()
    .match(/[A-Z]+|\d+/gu);
  if (!tokens) return undefined;
  const spelledOut = new RegExp(
    tokens
      .map((token, index) => `${index ? "[^A-Z0-9]*" : ""}${/\d/u.test(token) ? `0*${token}(?!\\d)` : token}`)
      .join(""),
    "u",
  );
  if (!spelledOut.test(fileName.normalize("NFKC").toUpperCase())) return undefined;
  const number = extractNumber(answer.normalize("NFKC"));
  return number && number !== missedNumber ? number : undefined;
};

const detectNamedPart = (stem: string, number: string): FileInfo["part"] | undefined => {
  const keywordMatches = Array.from(stem.matchAll(PART_PATTERN));
  const keywordMatch = keywordMatches.at(-1);
  if (keywordMatch) {
    return {
      number: Number.parseInt(keywordMatch[2], 10),
      suffix: keywordMatch[1],
    };
  }

  if (!number.toUpperCase().startsWith("FC2-")) {
    return undefined;
  }

  const jpMatches = Array.from(stem.matchAll(FC2_JP_PART_PATTERN));
  const jpMatch = jpMatches.at(-1);
  if (!jpMatch) {
    return undefined;
  }

  const token = jpMatch[2];
  return {
    number: token === "前番" || token === "前編" ? 1 : 2,
    suffix: jpMatch[1],
  };
};

const detectCircledPart = (stem: string, number: string): FileInfo["part"] | undefined => {
  if (!number.toUpperCase().startsWith("FC2-")) return undefined;
  const match = stem.match(FC2_CIRCLED_PART_PATTERN);
  return match ? { number: FC2_CIRCLED_PART_DIGITS.indexOf(match[2]) + 1, suffix: match[1] } : undefined;
};

/** Cuts whole delimited words, matched case-insensitively; delimiters typed around a word (`-LTX`) are not part of it. */
const cutMarkerWords = (stem: string, words: readonly string[] = []): string => {
  const alternation = joinRegexAlternation(
    words.map((word) => word.normalize("NFC").replace(/^[-_.\s]+|[-_.\s]+$/gu, "")).filter(Boolean),
  );
  return alternation
    ? stem.replace(
        new RegExp(`(?:^|${FILENAME_DELIMITER_SOURCE})(?:${alternation})(?=$|${FILENAME_DELIMITER_SOURCE})`, "giu"),
        "",
      )
    : stem;
};

export type FilenameRules = Partial<
  Pick<
    Configuration["scrape"],
    | "filenameIgnoreTokens"
    | "numberMappings"
    | "filenameSubtitleTokens"
    | "filenameUmrTokens"
    | "filenameLeakTokens"
    | "filenameUncensoredTokens"
  >
>;

/** `numberMappings` (file name keyword -> number) wins over parsing, for names no rule can read. */
export const parseFileInfo = (filePath: string, rules: FilenameRules = {}): FileInfo => {
  const extension = extname(filePath);
  const stem = basename(filePath, extension);
  const normalizedStem = stem.normalize("NFC");
  const normalizedUpper = normalizedStem.toUpperCase();
  const mapped = Object.entries(rules.numberMappings ?? {}).find(([match]) =>
    normalizedUpper.includes(match.normalize("NFC").toUpperCase()),
  )?.[1];

  // Configured marker words are cut out before the number and part are read, so `ABC-123-A-LTX` still has part A.
  const withoutSubtitleWords = cutMarkerWords(normalizedStem, rules.filenameSubtitleTokens);
  const withoutUmrWords = cutMarkerWords(withoutSubtitleWords, rules.filenameUmrTokens);
  const withoutLeakWords = cutMarkerWords(withoutUmrWords, rules.filenameLeakTokens);
  const markerFreeStem = cutMarkerWords(withoutLeakWords, rules.filenameUncensoredTokens);

  const crackedCuMatch = markerFreeStem.toUpperCase().match(CRACKED_CU_PATTERN);
  const subtitleTag =
    withoutSubtitleWords !== normalizedStem
      ? "中文字幕"
      : detectChineseSubtitleTagInFileName(
          crackedCuMatch ? markerFreeStem.replace(CRACKED_CU_PATTERN, "") : markerFreeStem,
        );
  const umr = withoutUmrWords !== withoutSubtitleWords || UMR_PATTERN.test(normalizedStem);
  const leak = withoutLeakWords !== withoutUmrWords;
  const uncensored = markerFreeStem !== withoutLeakWords || UNCENSORED_PATTERN.test(normalizedUpper);
  const uncensoredChoice = umr ? "umr" : leak ? "leak" : uncensored ? "uncensored" : undefined;
  const resolutionMatch = RESOLUTION_PATTERNS.map((pattern) => normalizedUpper.match(pattern)).find(Boolean);
  const tokens = rules.filenameIgnoreTokens ?? [];
  const number = mapped ? normalizeTypedNumber(mapped) : extractNumber(markerFreeStem, tokens);
  const part = detectNamedPart(markerFreeStem, number) ?? detectCircledPart(markerFreeStem, number);

  return {
    filePath,
    fileName: normalizedStem,
    extension,
    number,
    isSubtitled: Boolean(subtitleTag),
    subtitleTag,
    isUncensored: Boolean(uncensoredChoice),
    filenameUncensoredChoice: uncensoredChoice,
    resolution: resolutionMatch?.[0],
    part,
  };
};

/**
 * Adds the part a bare `-2` or `-B` stands for, given the names of all the movie's videos in the folder. Such a suffix
 * may mean anything on its own, so it counts only when nothing else tells the names apart and they run from 1 or A
 * without a gap.
 */
export const withPartFromRun = (
  fileInfo: FileInfo,
  movieFileNames: readonly string[],
  rules: FilenameRules = {},
): FileInfo => {
  const position = movieFileNames.indexOf(fileInfo.fileName);
  if (fileInfo.part || position < 0 || movieFileNames.length < 2) return fileInfo;

  const names = movieFileNames.map((name) => name.toUpperCase().split(/[-_.\s]+/u));
  const [first] = names;
  const index = first.findIndex((word, at) => names.some((words) => words[at] !== word));
  const sharedWords = (words: string[]) => words.toSpliced(index, 1).join(" ");
  if (index < 1 || names.some((words) => sharedWords(words) !== sharedWords(first))) return fileInfo;

  const suffixes = names.map((words) => words[index]);
  const numbers = suffixes.every((suffix) => /^\d{1,2}$/u.test(suffix))
    ? suffixes.map(Number)
    : suffixes.map((suffix) => (/^[A-Z]$/u.test(suffix) ? suffix.charCodeAt(0) - "A".charCodeAt(0) + 1 : 0));
  if (numbers.toSorted((left, right) => left - right).some((number, at) => number !== at + 1)) return fileInfo;

  // `-C` marks Chinese subtitles in any other name, but is only the third part here.
  const words = fileInfo.fileName.split(/([-_.\s]+)/u);
  const suffix = words.splice(index * 2 - 1, 2).join("");
  const { isSubtitled, subtitleTag } = parseFileInfo(`${words.join("")}${fileInfo.extension}`, rules);
  return { ...fileInfo, isSubtitled, subtitleTag, part: { number: numbers[position], suffix } };
};

const relativeRetryDirectory = (item: { rootId: string; relativePath: string }): string => {
  const slash = item.relativePath.lastIndexOf("/");
  const directory = slash === -1 ? "" : item.relativePath.slice(0, slash);
  return JSON.stringify([item.rootId, directory]);
};

export const scrapeRetryMovieKey = (
  item: { relativePath: string; manualUrl?: string | null },
  directoryIdentity: string,
  rules: FilenameRules = {},
): string => {
  const parsed = parseFileInfo(item.relativePath, rules);
  const movieIdentity = parsed.number.trim().toUpperCase() || item.relativePath;
  return JSON.stringify([directoryIdentity, movieIdentity, item.manualUrl ?? ""]);
};

export const expandScrapeRetryItems = <
  T extends { id: string; rootId: string; relativePath: string; manualUrl?: string | null },
>(
  items: readonly T[],
  itemIds: readonly string[],
  rules: FilenameRules = {},
  directoryOf: (item: T) => string = relativeRetryDirectory,
): string[] => {
  const keyOf = (item: T) => scrapeRetryMovieKey(item, directoryOf(item), rules);
  const keys = new Set(items.filter((item) => itemIds.includes(item.id)).map(keyOf));
  return items.filter((item) => keys.has(keyOf(item))).map((item) => item.id);
};
