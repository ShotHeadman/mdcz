import { normalizeDmmNumberVariants } from "../../shared";

const DMM_IMAGE_HOST = "pics.dmm.co.jp";
const DMM_AWS_IMAGE_HOST = "awsimgsrc.dmm.co.jp";
/** Most images of a run come from these two, so one download at a time would hold every movie up on a slow line. */
export const DMM_IMAGE_HOSTS: readonly string[] = [DMM_IMAGE_HOST, DMM_AWS_IMAGE_HOST];
export const DMM_IMAGE_CONCURRENCY = 4;
const DMM_PRIMARY_IMAGE_SUFFIX_PATTERN = /p[sl]\.jpg$/iu;

/** The awsimgsrc URLs that may hold a full-resolution copy of a DMM cover or poster; empty for non-DMM URLs. */
export const buildDmmAwsImageCandidates = (value: string, rawNumber: string): string[] => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return [];
  }

  const host = url.hostname.toLowerCase();
  if (host !== DMM_IMAGE_HOST && host !== DMM_AWS_IMAGE_HOST) {
    return [];
  }

  const candidates: string[] = [];
  if (host === DMM_IMAGE_HOST) {
    url.protocol = "https:";
    url.hostname = DMM_AWS_IMAGE_HOST;
    url.pathname = `/pics_dig${url.pathname.replace("/adult/", "/")}`;
    url.search = "";
    url.hash = "";
    candidates.push(url.toString());
  }

  // A digital video mirror is already the full-resolution image; only DVD (mono) images point at a guessable digital one.
  const suffix = url.pathname.match(DMM_PRIMARY_IMAGE_SUFFIX_PATTERN)?.[0].toLowerCase();
  if (url.pathname.includes("/digital/video/") || !suffix) {
    return candidates;
  }

  const { number00, numberNo00 } = normalizeDmmNumberVariants(rawNumber);
  for (const cid of new Set([number00, numberNo00])) {
    candidates.push(`https://${DMM_AWS_IMAGE_HOST}/pics_dig/digital/video/${cid}/${cid}${suffix}`);
  }

  return candidates;
};
