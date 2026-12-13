import { dirname, join, parse } from "node:path";
import { filesystemPathKey } from "@mdcz/media-store";

export interface VersionCandidate {
  sourcePath: string;
  /** Where a media server plays the version from before it is suffixed: the placed video or its link. */
  playedPath: string;
  /** The version already plays from `playedPath`, as the file itself or through a link to it. */
  inPlace: boolean;
  multipart: boolean;
  /** The movie number read from the source's name. */
  number: string;
  height?: number;
  filenameResolution?: string;
  size: number;
}

const FILENAME_K_HEIGHTS: Readonly<Record<string, number>> = { "8K": 4320, "4K": 2160 };
const NAME_WORD = /[^-_.\s[\](){}【】（）]+/gu;
const TRAILING_DELIMITERS = /[-_.\s[\](){}【】（）]*$/u;
const BRACKETED_DELIMITERS = /[-_.\s]*[[\](){}【】（）][-_.\s[\](){}【】（）]*/gu;
const HYPHEN_SEPARATOR = /^\s*-\s*$/u;

export const versionKey = (videoPath: string): string =>
  filesystemPathKey(join(dirname(videoPath), parse(videoPath).name));

// Only heights that parseFileInfo reads back as a `<height>p` token may become suffixes, or the next organize
// run could not tell the suffixed file apart from its siblings.
export const versionHeight = (
  candidate: Pick<VersionCandidate, "height" | "filenameResolution">,
): number | undefined => {
  const token = candidate.filenameResolution?.toUpperCase() ?? "";
  const height = candidate.height || FILENAME_K_HEIGHTS[token] || Number.parseInt(token, 10);
  return height >= 100 && height <= 9999 ? height : undefined;
};

/**
 * What a version's source name adds after the number, as written: `-4K` in `ABC-123-4K`, `-LTX` in `ABC-123-C-LTX`
 * placed as `ABC-123-C`. Words of the placed name don't count, so a suffixed file reads back the same suffix, and
 * neither do one-character words at its ends, which may be parts (`-2`, `-B`) or markers (`-C`, `-U`). Emby and
 * Jellyfin group `Name-4K` and `Name - 4K` as versions but `Name_4K` and `Name 4K` as separate movies, so any other
 * separator becomes ` - `, and brackets inside the suffix become spaces.
 */
const nameSuffix = (candidate: Pick<VersionCandidate, "sourcePath" | "playedPath" | "number">): string | undefined => {
  const digits = candidate.number
    .match(/\d+/gu)
    ?.at(-1)
    ?.replace(/^0+(?=\d)/u, "");
  const stem = parse(candidate.sourcePath).name.normalize("NFC");
  const number = digits ? new RegExp(`(?<!\\d)0*${digits}(?!\\d)`, "u").exec(stem) : null;
  if (!number) return undefined;
  const rest = stem.slice(number.index + number[0].length);
  const placedWords = new Set(parse(candidate.playedPath).name.normalize("NFC").toUpperCase().match(NAME_WORD));
  const words = [...rest.matchAll(NAME_WORD)].filter(
    ([word]) => [...word].length > 1 && !placedWords.has(word.toUpperCase()),
  );
  const [first, last] = [words.at(0), words.at(-1)];
  if (!first || !last) return undefined;
  const separator = rest.slice(0, first.index).match(TRAILING_DELIMITERS)?.[0] ?? "";
  const text = rest.slice(first.index, last.index + last[0].length).replace(BRACKETED_DELIMITERS, " ");
  return `${HYPHEN_SEPARATOR.test(separator) ? separator : " - "}${text}`;
};

/**
 * Versions of one movie sharing a played name are told apart by suffixes: each keeps what its own name adds after
 * the number, and one whose name adds nothing is suffixed ` - <height>p` when its resolution is known. The version
 * already in place, or else the only one whose name adds nothing, keeps the plain name; otherwise the best does,
 * because Jellyfin plays the plain one by default.
 */
export const assignVersionSuffixes = (
  candidates: readonly VersionCandidate[],
  occupiedKeys: ReadonlySet<string> = new Set(),
): Array<string | undefined> => {
  const suffixes: Array<string | undefined> = candidates.map(() => undefined);
  const collisions = new Map<string, number[]>();
  for (const [index, candidate] of candidates.entries()) {
    const key = versionKey(candidate.playedPath);
    collisions.set(key, [...(collisions.get(key) ?? []), index]);
  }
  for (const [key, indices] of collisions) {
    const occupied = occupiedKeys.has(key);
    if ((indices.length < 2 && !occupied) || indices.some((index) => candidates[index].multipart)) continue;
    const named = new Map(indices.map((index) => [index, nameSuffix(candidates[index])]));
    const unnamed = indices.filter((index) => !named.get(index));
    const inPlace = indices.find((index) => candidates[index].inPlace);
    const [best] = indices.toSorted((left, right) => {
      const a = candidates[left];
      const b = candidates[right];
      return (
        (versionHeight(b) ?? 0) - (versionHeight(a) ?? 0) || b.size - a.size || a.sourcePath.localeCompare(b.sourcePath)
      );
    });
    const plain = occupied ? undefined : (inPlace ?? (unnamed.length === 1 ? unnamed[0] : best));
    for (const index of indices) {
      if (index === plain) continue;
      const height = versionHeight(candidates[index]);
      suffixes[index] = named.get(index) ?? (height ? ` - ${height}p` : undefined);
    }
  }
  return suffixes;
};
