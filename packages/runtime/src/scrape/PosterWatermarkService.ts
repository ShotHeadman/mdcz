import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join, parse } from "node:path";
import {
  POSTER_TAG_BADGE_ASPECT_RATIO,
  POSTER_TAG_BADGE_CORNERS,
  POSTER_TAG_BADGE_IMAGE_EXTENSIONS,
  POSTER_TAG_BADGE_IMAGE_FILENAMES,
  type PosterTagBadgeCorner,
  type PosterTagBadgePlacement,
  type PosterTagBadgeType,
} from "@mdcz/shared/posterBadges";
import sharp from "sharp";
import { listPosterBadgeDefinitions, type PosterBadgeDefinition } from "./posterBadges";
import { resolveWatermarkDirectory } from "./watermarkDirectory";

const BADGE_GAP_RATIO = 0.1;
const BADGE_HEIGHT_RATIO = 0.08;
const MIN_BADGE_HEIGHT = 28;
const FONT_STACK = [
  "'Microsoft YaHei'",
  "'PingFang SC'",
  "'Noto Sans CJK SC'",
  "'Noto Sans SC'",
  "'Source Han Sans SC'",
  "'WenQuanYi Zen Hei'",
  "sans-serif",
].join(", ");

export interface BadgeOverlayLayout {
  badgeWidth: number;
  badgeHeight: number;
  badgeGap: number;
}

export interface BadgeOverlayRenderResult {
  svg: string;
  width: number;
  height: number;
}

interface BadgeOverlayInput {
  input: Buffer;
  left: number;
  top: number;
}

export interface PosterWatermarkOptions {
  corners?: Partial<Record<PosterTagBadgeType, PosterTagBadgePlacement>>;
  imageOverrides?: boolean;
  insetPercent?: number;
  onWarn?: (message: string) => void;
  opacity?: number;
  sizePercent?: number;
  watermarkDirectory?: string;
}

type ResolvedPosterWatermarkOptions = PosterWatermarkOptions & {
  watermarkDirectory: string;
};

export const inferOutputExtension = (filePath: string, format: string | undefined): string => {
  const currentExtension = extname(filePath);
  if (currentExtension) {
    return currentExtension;
  }

  switch (format) {
    case "png":
      return ".png";
    case "webp":
      return ".webp";
    default:
      return ".jpg";
  }
};

export const buildBadgeMarkup = (
  badge: PosterBadgeDefinition,
  index: number,
  badgeWidth: number,
  badgeHeight: number,
  badgeGap: number,
): string => {
  const tailWidth = Math.max(14, Math.round(badgeWidth * 0.15));
  const bodyWidth = badgeWidth - tailWidth;
  const halfHeight = Math.round(badgeHeight / 2);
  const fontSize = Math.max(18, Math.round(badgeHeight * 0.46));
  const highlightWidth = Math.max(12, Math.round(bodyWidth * 0.18));
  const baselineY = Math.round(badgeHeight * 0.68);
  const groupY = index * (badgeHeight + badgeGap);

  return `
    <g transform="translate(0 ${groupY})">
      <defs>
        <linearGradient id="badge-fill-${badge.id}" x1="0" y1="0" x2="${badgeWidth}" y2="${badgeHeight}" gradientUnits="userSpaceOnUse">
          <stop stop-color="${badge.colorStart}" />
          <stop offset="1" stop-color="${badge.colorEnd}" />
        </linearGradient>
      </defs>
      <path d="M0 0H${bodyWidth}L${badgeWidth} ${halfHeight}L${bodyWidth} ${badgeHeight}H0V0Z" fill="url(#badge-fill-${badge.id})" />
      <path d="M${bodyWidth} 0L${badgeWidth} ${halfHeight}L${bodyWidth} ${badgeHeight}" stroke="${badge.accentColor}" stroke-opacity="0.5" stroke-width="2" />
      <path d="M0 0H${bodyWidth}L${badgeWidth} ${halfHeight}H${highlightWidth}L0 0Z" fill="white" fill-opacity="0.12" />
      <text
        x="${Math.round(bodyWidth / 2)}"
        y="${baselineY}"
        text-anchor="middle"
        font-size="${fontSize}"
        font-weight="800"
        fill="white"
        font-family="${FONT_STACK}"
        letter-spacing="${Math.max(0, Math.round(fontSize * 0.06))}"
      >
        ${badge.label}
      </text>
    </g>
  `;
};

export const resolveBadgeOverlayLayout = (
  posterWidth: number,
  posterHeight: number,
  badgeCount: number,
  sizePercent = 100,
): BadgeOverlayLayout => {
  const maxPosterWidth = Math.max(1, Math.round(posterWidth));
  const maxPosterHeight = Math.max(1, Math.round(posterHeight));
  const referenceSize = Math.min(maxPosterWidth, maxPosterHeight);
  let badgeHeight = Math.max(MIN_BADGE_HEIGHT, Math.round((referenceSize * BADGE_HEIGHT_RATIO * sizePercent) / 100));
  let badgeWidth = Math.min(Math.round(badgeHeight * POSTER_TAG_BADGE_ASPECT_RATIO), maxPosterWidth);
  let badgeGap = badgeCount > 1 ? Math.max(1, Math.round(badgeHeight * BADGE_GAP_RATIO)) : 0;
  let overlayHeight = badgeHeight * badgeCount + badgeGap * Math.max(0, badgeCount - 1);

  while (overlayHeight > maxPosterHeight && badgeWidth > 1) {
    badgeWidth -= 1;
    badgeHeight = Math.max(1, Math.round(badgeWidth / POSTER_TAG_BADGE_ASPECT_RATIO));
    badgeGap = badgeCount > 1 ? Math.max(0, Math.round(badgeHeight * BADGE_GAP_RATIO)) : 0;
    overlayHeight = badgeHeight * badgeCount + badgeGap * Math.max(0, badgeCount - 1);
  }

  return { badgeWidth, badgeHeight, badgeGap };
};

export const buildGeneratedBadgeOverlaySvg = (
  badge: PosterBadgeDefinition,
  badgeWidth: number,
  badgeHeight: number,
): BadgeOverlayRenderResult => ({
  svg: `
      <svg width="${badgeWidth}" height="${badgeHeight}" viewBox="0 0 ${badgeWidth} ${badgeHeight}" fill="none" xmlns="http://www.w3.org/2000/svg">
        ${buildBadgeMarkup(badge, 0, badgeWidth, badgeHeight, 0)}
      </svg>
    `,
  width: badgeWidth,
  height: badgeHeight,
});

export const resolveBadgeOverlayPlacement = (
  posterWidth: number,
  posterHeight: number,
  overlayWidth: number,
  overlayHeight: number,
  corner: PosterTagBadgeCorner,
  inset = 0,
): { left: number; top: number } => {
  const maxLeft = Math.max(0, posterWidth - overlayWidth);
  const maxTop = Math.max(0, posterHeight - overlayHeight);
  const left = corner.endsWith("Right") ? Math.max(0, maxLeft - inset) : Math.min(inset, maxLeft);
  const top = corner.startsWith("bottom") ? Math.max(0, maxTop - inset) : Math.min(inset, maxTop);

  return { left, top };
};

const isExistingFile = async (filePath: string): Promise<boolean> => {
  try {
    return (await stat(filePath)).isFile();
  } catch {
    return false;
  }
};

const resolveCustomBadgeImagePath = async (
  badge: PosterBadgeDefinition,
  watermarkDirectory: string,
): Promise<string | null> => {
  const basenames = POSTER_TAG_BADGE_IMAGE_FILENAMES[badge.id] ?? [badge.id, badge.label];

  for (const basename of basenames) {
    for (const extension of POSTER_TAG_BADGE_IMAGE_EXTENSIONS) {
      const candidate = join(watermarkDirectory, `${basename}.${extension}`);
      if (await isExistingFile(candidate)) {
        return candidate;
      }
    }
  }

  return null;
};

const renderCustomBadgeImage = async (imagePath: string, badgeWidth: number, badgeHeight: number): Promise<Buffer> =>
  await sharp(imagePath, { animated: false })
    .rotate()
    .resize({
      width: badgeWidth,
      height: badgeHeight,
      fit: "contain",
      position: "left",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();

const renderGeneratedBadgeImage = (badge: PosterBadgeDefinition, badgeWidth: number, badgeHeight: number): Buffer => {
  const overlay = buildGeneratedBadgeOverlaySvg(badge, badgeWidth, badgeHeight);
  return Buffer.from(overlay.svg);
};

const renderBadgeSource = async (
  badge: PosterBadgeDefinition,
  badgeWidth: number,
  badgeHeight: number,
  options: ResolvedPosterWatermarkOptions,
): Promise<Buffer> => {
  if (!options.imageOverrides) {
    return renderGeneratedBadgeImage(badge, badgeWidth, badgeHeight);
  }

  const imagePath = await resolveCustomBadgeImagePath(badge, options.watermarkDirectory);
  if (!imagePath) {
    return renderGeneratedBadgeImage(badge, badgeWidth, badgeHeight);
  }

  try {
    return await renderCustomBadgeImage(imagePath, badgeWidth, badgeHeight);
  } catch (error) {
    options.onWarn?.(
      `Failed to apply custom poster badge image for ${badge.id} from ${imagePath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return renderGeneratedBadgeImage(badge, badgeWidth, badgeHeight);
  }
};

const renderBadgeImage = async (
  badge: PosterBadgeDefinition,
  badgeWidth: number,
  badgeHeight: number,
  options: ResolvedPosterWatermarkOptions,
): Promise<Buffer> => {
  const source = await renderBadgeSource(badge, badgeWidth, badgeHeight, options);
  const opacity = options.opacity ?? 100;
  if (opacity >= 100) {
    return source;
  }

  return await sharp(source)
    .ensureAlpha()
    .linear([1, 1, 1, opacity / 100], [0, 0, 0, 0])
    .png()
    .toBuffer();
};

const buildBadgeOverlayInputs = async (
  posterWidth: number,
  posterHeight: number,
  badges: readonly PosterBadgeDefinition[],
  options: ResolvedPosterWatermarkOptions,
): Promise<BadgeOverlayInput[]> => {
  const cornerOf = ({ id }: PosterBadgeDefinition) => options.corners?.[id] ?? "topLeft";
  const leftCount = badges.filter((badge) => cornerOf(badge).endsWith("Left")).length;
  // All badges share one size, at which the fuller side of the poster holds the stacks of both its corners.
  const { badgeWidth, badgeHeight, badgeGap } = resolveBadgeOverlayLayout(
    posterWidth,
    posterHeight,
    Math.max(leftCount, badges.length - leftCount),
    options.sizePercent,
  );
  const insetPixels = Math.round((Math.min(posterWidth, posterHeight) * (options.insetPercent ?? 0)) / 100);

  const overlays = await Promise.all(
    POSTER_TAG_BADGE_CORNERS.flatMap((corner) => {
      const stack = badges.filter((badge) => cornerOf(badge) === corner);
      const placement = resolveBadgeOverlayPlacement(
        posterWidth,
        posterHeight,
        badgeWidth,
        stack.length * (badgeHeight + badgeGap) - badgeGap,
        corner,
        insetPixels,
      );
      return stack.map(async (badge, index) => ({
        input: await renderBadgeImage(badge, badgeWidth, badgeHeight, options),
        left: placement.left,
        top: placement.top + index * (badgeHeight + badgeGap),
      }));
    }),
  );

  return overlays.filter((overlay) => overlay.top < posterHeight && overlay.left < posterWidth);
};

// Light and dark blocks at every corner make the badge's opacity and the poster edge visible.
const PREVIEW_POSTER_SVG = `
  <svg width="800" height="1200" viewBox="0 0 800 1200" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="800" y2="1200" gradientUnits="userSpaceOnUse">
        <stop stop-color="#e9d8c4" />
        <stop offset="1" stop-color="#3b4a63" />
      </linearGradient>
    </defs>
    <rect width="800" height="1200" fill="url(#sky)" />
    <rect x="0" y="0" width="260" height="170" fill="#ffffff" fill-opacity="0.85" />
    <rect x="540" y="0" width="260" height="170" fill="#1f2937" fill-opacity="0.85" />
    <rect x="0" y="1030" width="260" height="170" fill="#1f2937" fill-opacity="0.85" />
    <rect x="540" y="1030" width="260" height="170" fill="#ffffff" fill-opacity="0.85" />
    <circle cx="400" cy="600" r="190" fill="#c2543f" fill-opacity="0.7" />
  </svg>
`;

export class PosterWatermarkService {
  constructor(private readonly options: { dataDir: string }) {}

  async renderPreview(types: readonly PosterTagBadgeType[], options: PosterWatermarkOptions): Promise<Buffer> {
    const previewDirectory = await mkdtemp(join(tmpdir(), "mdcz-badge-preview-"));
    try {
      const posterPath = join(previewDirectory, "poster.png");
      await sharp(Buffer.from(PREVIEW_POSTER_SVG)).png().toFile(posterPath);
      await this.applyTagBadges(posterPath, listPosterBadgeDefinitions(types), options);
      return await readFile(posterPath);
    } finally {
      await rm(previewDirectory, { recursive: true, force: true });
    }
  }

  async applyTagBadges(
    posterPath: string,
    badges: readonly PosterBadgeDefinition[],
    options: PosterWatermarkOptions = {},
  ): Promise<void> {
    if (badges.length === 0) {
      return;
    }

    let pipeline = sharp(posterPath, { animated: false });
    const metadata = await pipeline.metadata();
    const width = metadata.width ?? 0;
    const height = metadata.height ?? 0;
    if (width <= 0 || height <= 0) {
      throw new Error(`Unable to read poster dimensions for ${posterPath}`);
    }

    const parsedPath = parse(posterPath);
    const outputExtension = inferOutputExtension(posterPath, metadata.format);
    const tempPath = join(parsedPath.dir, `${parsedPath.name}.tag-badges.${randomUUID()}${outputExtension}`);
    await mkdir(dirname(tempPath), { recursive: true });

    try {
      pipeline = pipeline
        .composite(
          await buildBadgeOverlayInputs(width, height, badges, {
            ...options,
            watermarkDirectory: options.watermarkDirectory ?? resolveWatermarkDirectory(this.options.dataDir),
          }),
        )
        .keepMetadata();

      switch (metadata.format) {
        case "png":
          pipeline = pipeline.png();
          break;
        case "webp":
          pipeline = pipeline.webp({ quality: 95 });
          break;
        default:
          pipeline = pipeline.jpeg({ quality: 95, chromaSubsampling: "4:4:4" });
          break;
      }

      await pipeline.toFile(tempPath);
      await rm(posterPath, { force: true });
      await rename(tempPath, posterPath);
    } finally {
      await rm(tempPath, { force: true });
    }
  }
}
