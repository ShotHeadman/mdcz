import { SiteError } from "@mdcz/runtime/network";
import { extractDlGetchuItemId } from "../../scrape/utils/movieClassification";
import { readTaggedDateSequence } from "../../scrape/utils/number";

// Aggregators list date-sequence titles without the studio. The separator and sequence width tell 10musume (100524_01),
// Caribbeancom (100524-001) and four-digit Muramura titles apart, so both must survive matching; 1pondo, Caribbeancompr,
// Pacopacomama and Muramura share the 100524_001 form.
const readDateSequence = (number: string): { studio?: string; label: string } | undefined => {
  const normalized = number.normalize("NFKC").trim();
  if (!/^\d{6}[_-]\d{2,4}$/u.test(normalized)) return readTaggedDateSequence(normalized);
  // Only Muramura has four-digit sequences and it writes "_", so a "-" there names no other studio.
  return { label: normalized.replace(/-(?=\d{4}$)/u, "_") };
};

/** The studio-free label aggregators use for a date-sequence number, e.g. `1PON-100524_001` → `100524_001`. */
export const toDateSequenceLabel = (number: string): string | undefined => readDateSequence(number)?.label;

const normalizeMovieNumber = (number: string): string => {
  const trimmed = number.normalize("NFKC").toUpperCase().trim();
  const getchuId = extractDlGetchuItemId(trimmed);
  if (getchuId) return `GETCHU${BigInt(getchuId)}`;
  const normalized = trimmed.replace(/^FC2[\s_-]*(?:PPV[\s_-]*)?/u, "FC2-").replace(/^FANTIA[\s_-]*(?=\d)/u, "");
  const code = normalized.match(/^(\d*[A-Z]+)[\s_-]*0*(\d+)$/u);
  return code ? `${code[1]}${BigInt(code[2])}` : normalized.replace(/[\s_-]+/gu, "");
};

export const movieNumbersMatch = (actual: string, expected: string): boolean => {
  if (!actual.trim() || !expected.trim()) return false;
  const [page, request] = [readDateSequence(actual), readDateSequence(expected)];
  if (page?.studio && request?.studio && page.studio !== request.studio) return false;
  return (page?.label ?? normalizeMovieNumber(actual)) === (request?.label ?? normalizeMovieNumber(expected));
};

export const verifyMovieNumber = (actual: string, expected: string): void => {
  if (!movieNumbersMatch(actual, expected)) {
    throw new SiteError("not_found", `Movie number mismatch: requested ${expected}, received ${actual || "no number"}`);
  }
};
