import type { CrawlerData, FileInfo, NfoLocalState } from "@mdcz/shared/types";

/** What kind of catalog a number belongs to; crawlers declare which kinds they serve. */
export type ContentType = "censored" | "uncensored" | "fc2" | "dlgetchu";

const FC2_NUMBER_PATTERN = /^FC2[-_\s]*(?:PPV[-_\s]*)?\d+/iu;
const DLGETCHU_NUMBER_PATTERN = /^(?:(?:DL[-_.\s]?)?GETCHU[-_.\s]*(?:ITEM[-_.\s]*)?(\d{4,})|ITEM(\d{6,8}))$/iu;
const UNCENSORED_NUMBER_PATTERNS = [
  /^HEYZO-\d+/iu,
  /^(?:1PON(?:DO)?|10MU(?:SUME)?|CARIB(?:BEANCOM)?(?:PR)?|PACO|MURA|KIN8)[-_]?\d+/iu,
  /^(?:C0930|NYOSHIN|HGMO|PIKKUR|AV9898)-[A-Z]*\d+/iu,
  /^\d{6}[-_]\d{2,4}$/u,
  // Uncensored studio labels whose numbers are shaped like censored ones (S Model, Sky High, Catwalk, Laforet…);
  // Kirari numbers carry an S before the digits (MKBD-S120).
  /^(?:(?:BT|CT|EMP|CCDV|CWP|CWPBD|DSAM|DRC|DRG|DRGBD|GACHIG?|LAF|LAFBD|KTG|KP|KG|LLDV|MCDV|MKBD|MKD|MMDV|NIP|PT|QE|RHJ|S2M|SKY|SKYHD|SMBD|SMD|SMDV|SSDV|SSKP|TRG|YKB|XXX-AV|HEYDOUGA)[-_]|MKB?D[-_]S)\d/iu,
];

export const extractDlGetchuItemId = (number: string): string | undefined => {
  const match = number.trim().match(DLGETCHU_NUMBER_PATTERN);
  return match?.[1] ?? match?.[2];
};

export const classifyNumber = (number: string): ContentType => {
  const normalized = number.trim();
  if (FC2_NUMBER_PATTERN.test(normalized)) return "fc2";
  if (extractDlGetchuItemId(normalized)) return "dlgetchu";
  return UNCENSORED_NUMBER_PATTERNS.some((pattern) => pattern.test(normalized)) ? "uncensored" : "censored";
};

export const UMR_HINTS = ["umr", "破解", "universal media record"];
export const LEAK_HINTS = ["流出", "leak"];

export interface MovieClassification {
  subtitled: boolean;
  uncensored: boolean;
  umr: boolean;
  leak: boolean;
}

export const includesHint = (source: string, hints: string[]): boolean => {
  const text = source.toLowerCase();
  return hints.some((hint) => text.includes(hint));
};

export const isLikelyUncensoredNumber = (number: string): boolean => {
  const contentType = classifyNumber(number);
  return contentType === "uncensored" || contentType === "fc2";
};

export const classifyMovie = (
  fileInfo: FileInfo,
  data: CrawlerData,
  localState?: NfoLocalState,
): MovieClassification => {
  const textProbe = [data.title, data.title_zh, ...(data.genres ?? [])]
    .filter((value): value is string => typeof value === "string")
    .join(" ");
  let umr = includesHint(textProbe, UMR_HINTS);
  let leak = includesHint(textProbe, LEAK_HINTS);
  let uncensored =
    isLikelyUncensoredNumber(data.number || fileInfo.number) || Boolean(fileInfo.isUncensored) || umr || leak;

  if (fileInfo.filenameUncensoredChoice) {
    uncensored = true;
    umr = fileInfo.filenameUncensoredChoice === "umr";
    leak = fileInfo.filenameUncensoredChoice === "leak";
  }

  if (localState?.uncensoredChoice) {
    uncensored = true;
    umr = localState.uncensoredChoice === "umr";
    leak = localState.uncensoredChoice === "leak";
  }

  return {
    subtitled: fileInfo.isSubtitled,
    uncensored,
    umr,
    leak,
  };
};
