import { randomUUID } from "node:crypto";
import { readdir, rename, rm } from "node:fs/promises";
import { join, parse } from "node:path";
import type { Configuration } from "@mdcz/shared/config";
import { toErrorMessage } from "@mdcz/shared/error";
import {
  POSTER_BADGE_CORNERS,
  type PosterBadgeItem,
  type PosterBadgeLook,
  posterBadgeColor,
  posterBadgeImageNames,
  posterBadgeLabel,
} from "@mdcz/shared/posterBadges";
import sharp, { type OverlayOptions, type Sharp } from "sharp";
import type { BadgedImage } from "./posterBadges";
import { resolveWatermarkDirectory } from "./watermarkDirectory";

/** Every setting but the rows that decides how badges look. */
export type PosterBadgeSettings = Pick<
  Configuration["download"],
  "tagBadgeLook" | "tagBadgeSizePercent" | "tagBadgeOpacity" | "tagBadgeInsetPercent"
>;

export type PosterBadgePreviewInput = PosterBadgeSettings & Pick<Configuration["download"], "tagBadgeItems">;

const BADGE_HEIGHT_RATIO = 0.08;
const MIN_BADGE_HEIGHT = 28;
const BADGE_GAP_RATIO = 0.1;
const MIN_ARROW_ASPECT = 2;
const LANDSCAPE_ASPECT = 16 / 9;
const LANDSCAPE_MAX_WIDTH = 1280;
const FONT_STACK = [
  "'Microsoft YaHei'",
  "'PingFang SC'",
  "'Noto Sans CJK SC'",
  "'Noto Sans SC'",
  "'Source Han Sans SC'",
  "'WenQuanYi Zen Hei'",
  "sans-serif",
].join(", ");

// 0.24's badge colours keep their exact gradients; any other colour darkens toward its end.
const BUILT_IN_GRADIENTS: Record<string, { end: string; accent: string }> = {
  "#F04A3A": { end: "#B91C1C", accent: "#FFD5D0" },
  "#0F766E": { end: "#115E59", accent: "#CCFBF1" },
  "#E77A0C": { end: "#B45309", accent: "#FDE5C2" },
  "#2B6CB0": { end: "#1E3A5F", accent: "#D6E8FF" },
  "#505B67": { end: "#1F2937", accent: "#E5E7EB" },
  "#6D28D9": { end: "#5B21B6", accent: "#E9D5FF" },
  "#166534": { end: "#14532D", accent: "#DCFCE7" },
  "#7C2D12": { end: "#9A3412", accent: "#FFEDD5" },
};

const channels = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
const mix = (hex: string, toward: number, amount: number) =>
  `#${channels(hex)
    .map((value) =>
      Math.round(value + (toward - value) * amount)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const escapeXml = (text: string) => text.replace(/[&<>"']/gu, (char) => `&#${char.codePointAt(0)};`);

interface DrawnText {
  label: string;
  fontSize: number;
  letterSpacing: number;
  /** The ink width librsvg gives the text, the engine that draws it. */
  width: number;
}

const textElement = ({ label, fontSize, letterSpacing }: DrawnText, x: number, y: number, fill: string, fit = "") =>
  `<text x="${x}" y="${y}" text-anchor="middle" font-size="${fontSize}" font-weight="800" fill="${fill}" font-family="${FONT_STACK}" letter-spacing="${letterSpacing}"${fit}>${escapeXml(label)}</text>`;

const measureText = async (label: string, fontSize: number, letterSpacing: number): Promise<DrawnText> => {
  const text = { label, fontSize, letterSpacing, width: 0 };
  const canvasWidth = Math.ceil(fontSize * (label.length + 2) * 1.2);
  const svg = `<svg width="${canvasWidth}" height="${fontSize * 2}" xmlns="http://www.w3.org/2000/svg">${textElement(text, canvasWidth / 2, Math.round(fontSize * 1.4), "white")}</svg>`;
  try {
    const { info } = await sharp(Buffer.from(svg)).trim({ threshold: 0 }).toBuffer({ resolveWithObject: true });
    return { ...text, width: info.width };
  } catch {
    return { ...text, width: Math.round(fontSize * label.length) };
  }
};

/** A drawn badge at the given height, as wide as its text needs and never wider than `maxWidth`. */
const drawnBadgeSvg = async (
  badge: PosterBadgeItem,
  look: Exclude<PosterBadgeLook, "image">,
  height: number,
  maxWidth: number,
) => {
  const color = posterBadgeColor(badge);
  const { end, accent } = BUILT_IN_GRADIENTS[color] ?? { end: mix(color, 0, 0.22), accent: mix(color, 255, 0.75) };
  const ink = luminance(color) > 0.45 ? "#111827" : "white";
  const arrow = look === "arrow";
  const fontSize = Math.max(
    1,
    arrow ? Math.min(Math.round(height * 0.65), Math.max(18, Math.round(height * 0.46))) : Math.round(height * 0.5),
  );
  const text = await measureText(posterBadgeLabel(badge), fontSize, arrow ? Math.round(fontSize * 0.06) : 0);
  // An arrow widens only past 0.24's fixed 2:1 shape, so its two-character badges keep their size.
  const padding = Math.round(height * (arrow ? 0.15 : look === "pill" ? 0.5 : 0.35));
  const tail = arrow
    ? Math.min(Math.floor(maxWidth / 3), Math.round(height * 0.5), Math.max(14, Math.round(height * 0.3)))
    : 0;
  const width = Math.min(
    maxWidth,
    Math.max(arrow ? height * MIN_ARROW_ASPECT : height, text.width + 2 * padding + tail),
  );
  const body = Math.max(1, width - tail);
  const textWidth = Math.max(1, body - 2 * padding);
  const squeeze = text.width > textWidth ? ` textLength="${textWidth}" lengthAdjust="spacingAndGlyphs"` : "";
  const halfHeight = Math.round(height / 2);
  const shape = arrow
    ? `<path d="M0 0H${body}L${width} ${halfHeight}L${body} ${height}H0V0Z" fill="url(#fill)" />
    <path d="M${body} 0L${width} ${halfHeight}L${body} ${height}" stroke="${accent}" stroke-opacity="0.5" stroke-width="2" />
    <path d="M0 0H${body}L${width} ${halfHeight}H${Math.min(body, Math.max(12, Math.round(body * 0.18)))}L0 0Z" fill="white" fill-opacity="0.12" />`
    : `<rect width="${width}" height="${height}" rx="${look === "pill" ? halfHeight : Math.round(height * 0.16)}" fill="url(#fill)" />`;
  return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="fill" x1="0" y1="0" x2="${width}" y2="${height}" gradientUnits="userSpaceOnUse">
        <stop stop-color="${color}" />
        <stop offset="1" stop-color="${end}" />
      </linearGradient>
    </defs>
    ${shape}
    ${textElement(text, Math.round(body / 2), Math.round(height * 0.68), ink, squeeze)}
  </svg>`;
};

interface WatermarkFiles {
  exact: Set<string>;
  lower: Map<string, string>;
}

const listWatermarkFiles = async (directory: string): Promise<WatermarkFiles> => {
  try {
    const exact = new Set<string>();
    const lower = new Map<string, string>();
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (!entry.isFile() && !entry.isSymbolicLink()) continue;
      exact.add(entry.name);
      const key = entry.name.toLowerCase();
      if (!lower.has(key)) lower.set(key, entry.name);
    }
    return { exact, lower };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { exact: new Set(), lower: new Map() };
    throw error;
  }
};

const findWatermarkFile = (files: WatermarkFiles, candidates: readonly string[]): string | undefined => {
  for (const name of candidates) {
    if (files.exact.has(name)) return name;
    const matched = files.lower.get(name.toLowerCase());
    if (matched) return matched;
  }
  return undefined;
};

const PREVIEW_SIZES: Record<BadgedImage, readonly [width: number, height: number]> = {
  poster: [800, 1200],
  landscape: [1280, 720],
};

// Light and dark blocks at every corner make the badge's opacity and the image's edge visible.
const previewSvg = (width: number, height: number) => `
  <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="${width}" y2="${height}" gradientUnits="userSpaceOnUse">
        <stop stop-color="#e9d8c4" />
        <stop offset="1" stop-color="#3b4a63" />
      </linearGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#sky)" />
    <rect x="0" y="0" width="260" height="170" fill="#ffffff" fill-opacity="0.85" />
    <rect x="${width - 260}" y="0" width="260" height="170" fill="#1f2937" fill-opacity="0.85" />
    <rect x="0" y="${height - 170}" width="260" height="170" fill="#1f2937" fill-opacity="0.85" />
    <rect x="${width - 260}" y="${height - 170}" width="260" height="170" fill="#ffffff" fill-opacity="0.85" />
    <circle cx="${width / 2}" cy="${height / 2}" r="190" fill="#c2543f" fill-opacity="0.7" />
  </svg>
`;

export class PosterWatermarkService {
  constructor(private readonly options: { dataDir: string }) {}

  /** Every row with text, on a sample image. */
  async renderPreview(image: BadgedImage, settings: PosterBadgePreviewInput): Promise<Buffer> {
    const [width, height] = PREVIEW_SIZES[image];
    const badges = settings.tagBadgeItems.filter((item) => posterBadgeLabel(item));
    const overlays = await this.renderOverlays(width, height, badges, settings);
    return await sharp(Buffer.from(previewSvg(width, height)))
      .composite(overlays)
      .png()
      .toBuffer();
  }

  async applyTagBadges(
    posterPath: string,
    badges: readonly PosterBadgeItem[],
    settings: PosterBadgeSettings,
    onWarn?: (message: string) => void,
  ): Promise<void> {
    const poster = sharp(posterPath, { animated: false }).autoOrient();
    const {
      autoOrient: { width, height },
      format,
    } = await poster.metadata();
    const overlays = await this.renderOverlays(width, height, badges, settings, onWarn);
    if (overlays.length === 0) return;

    const { dir, name, ext } = parse(posterPath);
    const tempPath = join(dir, `${name}.tag-badges.${randomUUID()}${ext}`);
    try {
      poster.composite(overlays).keepMetadata();
      if (format === "png") poster.png();
      else if (format === "webp") poster.webp({ quality: 95 });
      else poster.jpeg({ quality: 95, chromaSubsampling: "4:4:4" });
      await poster.toFile(tempPath);
      await rm(posterPath, { force: true });
      await rename(tempPath, posterPath);
    } finally {
      await rm(tempPath, { force: true });
    }
  }

  /** The centre 16:9 of a cover, all that a media server's landscape card shows of it, with badges in its corners. */
  async drawLandscape(
    coverPath: string,
    targetPath: string,
    badges: readonly PosterBadgeItem[],
    settings: PosterBadgeSettings,
    onWarn?: (message: string) => void,
  ): Promise<void> {
    const cover = sharp(coverPath, { animated: false }).autoOrient();
    const { width: coverWidth, height: coverHeight } = (await cover.metadata()).autoOrient;
    const width = Math.round(Math.min(LANDSCAPE_MAX_WIDTH, coverWidth, coverHeight * LANDSCAPE_ASPECT));
    const height = Math.round(width / LANDSCAPE_ASPECT);
    await cover
      .resize({ width, height, fit: "cover" })
      .composite(await this.renderOverlays(width, height, badges, settings, onWarn))
      .jpeg({ quality: 90, chromaSubsampling: "4:4:4" })
      .toFile(targetPath);
  }

  private async renderOverlays(
    imageWidth: number,
    imageHeight: number,
    badges: readonly PosterBadgeItem[],
    settings: PosterBadgeSettings,
    onWarn?: (message: string) => void,
  ): Promise<OverlayOptions[]> {
    if (badges.length === 0) return [];

    const shortSide = Math.min(imageWidth, imageHeight);
    const inset = Math.round((shortSide * settings.tagBadgeInsetPercent) / 100);
    const maxWidth = Math.max(1, imageWidth - 2 * inset);
    const leftCount = badges.filter(({ corner }) => corner.endsWith("Left")).length;
    const sideCount = Math.max(leftCount, badges.length - leftCount);
    // All badges share one height, at which the fuller side of the image holds the stacks of both its corners.
    const badgeHeight = Math.max(
      1,
      Math.min(
        Math.max(MIN_BADGE_HEIGHT, Math.round((shortSide * BADGE_HEIGHT_RATIO * settings.tagBadgeSizePercent) / 100)),
        Math.floor((imageHeight - 2 * inset) / (sideCount * (1 + BADGE_GAP_RATIO))),
        Math.floor(maxWidth / MIN_ARROW_ASPECT),
      ),
    );
    const gap = Math.round(badgeHeight * BADGE_GAP_RATIO);
    const directory = resolveWatermarkDirectory(this.options.dataDir);
    const files = settings.tagBadgeLook === "image" ? await listWatermarkFiles(directory) : undefined;
    const finish = async (image: Sharp) =>
      await image
        .ensureAlpha()
        .linear([1, 1, 1, settings.tagBadgeOpacity / 100], [0, 0, 0, 0])
        .png()
        .toBuffer({ resolveWithObject: true });

    const rendered = await Promise.all(
      badges.map(async (badge) => {
        const file = files ? findWatermarkFile(files, posterBadgeImageNames(badge)) : undefined;
        if (file) {
          const path = join(directory, file);
          // A custom image keeps its own shape, so its visible edge, not a fixed box, meets the image's inset.
          const image = sharp(path, { animated: false })
            .rotate()
            .resize({ width: maxWidth, height: badgeHeight, fit: "inside" });
          try {
            return { corner: badge.corner, ...(await finish(image)) };
          } catch (error) {
            onWarn?.(
              `Failed to apply custom poster badge image for ${posterBadgeLabel(badge)} from ${path}: ${toErrorMessage(error)}`,
            );
          }
        }
        // A badge without an image is drawn as an arrow.
        const look = settings.tagBadgeLook === "image" ? "arrow" : settings.tagBadgeLook;
        const svg = await drawnBadgeSvg(badge, look, badgeHeight, maxWidth);
        return { corner: badge.corner, ...(await finish(sharp(Buffer.from(svg)))) };
      }),
    );

    return POSTER_BADGE_CORNERS.flatMap((corner) => {
      const stack = rendered.filter((badge) => badge.corner === corner);
      const stackHeight = stack.reduce((sum, { info }) => sum + info.height + gap, -gap);
      let top = corner.startsWith("bottom") ? imageHeight - inset - stackHeight : inset;
      return stack.map(({ data, info }) => {
        const left = corner.endsWith("Right") ? imageWidth - inset - info.width : inset;
        const overlay = { input: data, left: Math.max(0, left), top: Math.max(0, top) };
        top += info.height + gap;
        return overlay;
      });
    });
  }
}
