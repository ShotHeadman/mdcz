import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultConfiguration } from "@mdcz/shared/config";
import {
  POSTER_BADGE_TYPES_0_24,
  type PosterBadgeCorner,
  type PosterBadgeItem,
  type PosterBadgeLook,
} from "@mdcz/shared/posterBadges";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { type PosterBadgeSettings, PosterWatermarkService } from "./PosterWatermarkService";

const BACKGROUND = 240;

const settings = (overrides: Partial<PosterBadgeSettings> = {}): PosterBadgeSettings => ({
  ...defaultConfiguration.download,
  ...overrides,
});

const badge = (
  condition: (typeof POSTER_BADGE_TYPES_0_24)[number],
  corner: PosterBadgeCorner = "topLeft",
  look: Pick<PosterBadgeItem, "text" | "color"> = {},
): PosterBadgeItem => ({ condition, corner, ...look });

const setup = async (width = 400, height = 600, extension = "png") => {
  const dataDir = await mkdtemp(join(tmpdir(), "mdcz-watermark-"));
  const posterPath = join(dataDir, `poster.${extension}`);
  await sharp({ create: { width, height, channels: 3, background: { r: BACKGROUND, g: BACKGROUND, b: BACKGROUND } } })
    .toFormat(extension === "png" ? "png" : "jpeg")
    .toFile(posterPath);
  return { dataDir, posterPath, service: new PosterWatermarkService({ dataDir }) };
};

const writeCustomImage = async (dataDir: string, name: string, width: number, height: number) => {
  await mkdir(join(dataDir, "watermark"), { recursive: true });
  await sharp({ create: { width, height, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } } })
    .png()
    .toFile(join(dataDir, "watermark", name));
};

/** The box around every drawn pixel in a region of the poster, as inclusive edges. */
const drawnBounds = async (
  posterPath: string,
  region: { left: number; top: number; right: number; bottom: number },
) => {
  const { data, info } = await sharp(posterPath).raw().toBuffer({ resolveWithObject: true });
  let bounds: { left: number; top: number; right: number; bottom: number } | undefined;
  for (let y = region.top; y <= region.bottom; y += 1)
    for (let x = region.left; x <= region.right; x += 1) {
      if (data[(y * info.width + x) * info.channels + 2] === BACKGROUND) continue;
      bounds = bounds
        ? {
            left: Math.min(bounds.left, x),
            top: Math.min(bounds.top, y),
            right: Math.max(bounds.right, x),
            bottom: Math.max(bounds.bottom, y),
          }
        : { left: x, top: y, right: x, bottom: y };
    }
  return bounds;
};

const drawnRowsAt = async (posterPath: string, x: number) => {
  const { data, info } = await sharp(posterPath).raw().toBuffer({ resolveWithObject: true });
  const rows: number[] = [];
  for (let y = 0; y < info.height; y += 1)
    if (data[(y * info.width + x) * info.channels + 2] !== BACKGROUND) rows.push(y);
  return rows;
};

describe("PosterWatermarkService", () => {
  it("draws badges in the poster's own format and size, and leaves a poster with nothing to draw untouched", async () => {
    const { posterPath, service } = await setup(400, 600, "jpg");
    const original = await readFile(posterPath);

    await service.applyTagBadges(posterPath, [], settings());
    expect(await readFile(posterPath)).toEqual(original);

    await service.applyTagBadges(posterPath, [badge("subtitle")], settings());
    expect((await readFile(posterPath)).equals(original)).toBe(false);
    expect(await sharp(posterPath).metadata()).toMatchObject({ format: "jpeg", width: 400, height: 600 });
  });

  it("cuts a landscape image from the centre of the cover and draws the badges in its own corners", async () => {
    const { dataDir, service } = await setup();
    const coverPath = join(dataDir, "thumb.jpg");
    const targetPath = join(dataDir, "landscape.jpg");
    const band = async (height: number) =>
      await sharp({ create: { width: 2184, height, channels: 3, background: "#000000" } })
        .png()
        .toBuffer();
    // 16:9 of a 2184 px wide cover is 1229 px high, so the black bands above and below it are cut off.
    await sharp({ create: { width: 2184, height: 1468, channels: 3, background: "#f0f0f0" } })
      .composite([
        { input: await band(110), left: 0, top: 0 },
        { input: await band(110), left: 0, top: 1358 },
      ])
      .jpeg({ quality: 100 })
      .toFile(coverPath);

    await service.drawLandscape(coverPath, targetPath, [badge("subtitle", "bottomRight")], settings());

    const { data, info } = await sharp(targetPath).raw().toBuffer({ resolveWithObject: true });
    const luma = (x: number, y: number) => data[(y * info.width + x) * info.channels + 1];
    expect(info).toMatchObject({ width: 1280, height: 720 });
    expect(Math.min(luma(0, 0), luma(1279, 0), luma(0, 719), luma(1279, 719))).toBeGreaterThan(200);
    // The inset is 3% of 720 px, so the badge ends at 22 px from both edges.
    expect(luma(1279 - 100, 719 - 26)).toBeLessThan(150);
  });

  it("moves badges off the corner by the inset and blends them by the opacity", async () => {
    const greenAt = async (overrides: Partial<PosterBadgeSettings>, x: number, y: number) => {
      const { posterPath, service } = await setup();
      await service.applyTagBadges(posterPath, [badge("subtitle")], settings(overrides));
      const { data, info } = await sharp(posterPath).raw().toBuffer({ resolveWithObject: true });
      return data[(y * info.width + x) * info.channels + 1];
    };

    const opaque = await greenAt({ tagBadgeInsetPercent: 0 }, 3, 26);
    const translucent = await greenAt({ tagBadgeInsetPercent: 0, tagBadgeOpacity: 50 }, 3, 26);
    expect(opaque).toBeLessThan(100);
    expect(translucent).toBeGreaterThan(130);
    expect(translucent).toBeLessThan(BACKGROUND);
    expect(await greenAt({ tagBadgeInsetPercent: 10 }, 3, 26)).toBe(BACKGROUND);
    expect(await greenAt({ tagBadgeInsetPercent: 10 }, 43, 66)).toBeLessThan(100);
  });

  it("keeps every badge's outer edges at the inset, whatever its shape, and stacks badges that share a corner", async () => {
    const { dataDir, posterPath, service } = await setup();
    // 3:2 images are narrower than drawn badges, which are 64x32 here; the inset is 12 and the gap 3. A badge with
    // its default text also takes its 0.24 image name.
    await writeCustomImage(dataDir, "subtitle.png", 90, 60);
    await writeCustomImage(dataDir, "破解.png", 90, 60);

    await service.applyTagBadges(
      posterPath,
      [badge("subtitle"), badge("umr", "topRight"), badge("leak", "topRight"), badge("fourK", "bottomRight")],
      settings({ tagBadgeLook: "image" }),
    );

    const quadrant = (left: number, top: number) => ({ left, top, right: left + 199, bottom: top + 299 });
    expect({
      topLeft: await drawnBounds(posterPath, quadrant(0, 0)),
      topRight: await drawnBounds(posterPath, quadrant(200, 0)),
      bottomLeft: await drawnBounds(posterPath, quadrant(0, 300)),
      bottomRight: await drawnBounds(posterPath, quadrant(200, 300)),
    }).toEqual({
      topLeft: { left: 12, top: 12, right: 59, bottom: 43 },
      topRight: { left: 324, top: 12, right: 387, bottom: 78 },
      bottomLeft: undefined,
      bottomRight: { left: 324, top: 556, right: 387, bottom: 587 },
    });
  });

  it.each([
    ["sized by the poster's short side", 400, 600, 100, 1, { first: 12, count: 32, last: 43 }],
    ["never smaller than legible", 200, 300, 100, 1, { first: 6, count: 28, last: 33 }],
    ["shrunk until the fuller side holds both its stacks", 400, 600, 300, 8, { first: 12, count: 8 * 65, last: 587 }],
  ] as const)("draws badges %s", async (_case, width, height, sizePercent, count, rows) => {
    const { posterPath, service } = await setup(width, height);
    const badges = POSTER_BADGE_TYPES_0_24.slice(0, count).map((condition, index) =>
      badge(condition, index < count / 2 ? "topLeft" : "bottomLeft"),
    );

    await service.applyTagBadges(posterPath, badges, settings({ tagBadgeSizePercent: sizePercent }));

    const drawn = await drawnRowsAt(posterPath, Math.round((Math.min(width, height) * 3) / 100));
    expect({ first: drawn[0], count: drawn.length, last: drawn.at(-1) }).toEqual(rows);
  });

  it("draws each look as wide as its text needs, in white or, on a light colour, dark text", async () => {
    const drawn = async (look: PosterBadgeLook, item: PosterBadgeItem) => {
      const { posterPath, service } = await setup();
      await service.applyTagBadges(posterPath, [item], settings({ tagBadgeLook: look }));
      const bounds = await drawnBounds(posterPath, { left: 0, top: 0, right: 399, bottom: 99 });
      const { data, info } = await sharp(posterPath).raw().toBuffer({ resolveWithObject: true });
      let darkPixels = 0;
      for (let y = bounds?.top ?? 0; y <= (bounds?.bottom ?? -1); y += 1)
        for (let x = bounds?.left ?? 0; x <= (bounds?.right ?? -1); x += 1) {
          const at = (y * info.width + x) * info.channels;
          if (data[at] < 60 && data[at + 1] < 60 && data[at + 2] < 60) darkPixels += 1;
        }
      return { width: (bounds?.right ?? 0) - (bounds?.left ?? 0) + 1, darkPixels };
    };
    const long = badge("uncensored", "topLeft", { text: "UNCENSORED" });

    expect((await drawn("arrow", badge("subtitle"))).width).toBe(64);
    expect((await drawn("arrow", long)).width).toBeGreaterThan(64);
    for (const look of ["pill", "tag"] as const)
      expect((await drawn(look, long)).width).toBeGreaterThan((await drawn(look, badge("subtitle"))).width);
    expect((await drawn("pill", badge("subtitle"))).darkPixels).toBe(0);
    expect((await drawn("pill", badge("subtitle", "topLeft", { color: "#FACC15" }))).darkPixels).toBeGreaterThan(20);
    // Invisible text and very narrow posters still render valid SVGs without failing the poster.
    const tiny = await setup(12, 12);
    await tiny.service.applyTagBadges(tiny.posterPath, [badge("subtitle", "topLeft", { text: "\u200B" })], settings());
  });

  it.each([
    ["poster", { width: 800, height: 1200 }],
    ["landscape", { width: 1280, height: 720 }],
  ] as const)("previews every row with text on a sample %s", async (image, size) => {
    const { service } = await setup();
    const preview = async (tagBadgeItems: PosterBadgeItem[]) =>
      await service.renderPreview(image, { ...settings(), tagBadgeItems });

    const withBadges = await preview([badge("subtitle")]);
    expect(await sharp(withBadges).metadata()).toMatchObject({ format: "png", ...size });
    expect(withBadges.equals(await preview([]))).toBe(false);
    expect((await preview([{ condition: "tag", corner: "topLeft", words: [] }])).equals(await preview([]))).toBe(true);
  });

  it("uses images named after a badge's text only in the image look, and draws one that can't be read with a warning", async () => {
    const { dataDir, posterPath, service } = await setup();
    await writeCustomImage(dataDir, "vr.png", 120, 60);
    await mkdir(join(dataDir, "watermark", "中字.png"), { recursive: true });
    const vr: PosterBadgeItem[] = [{ condition: "tag", corner: "topLeft", words: ["VR"] }];
    const onWarn = vi.fn();
    const blueAtInset = async () => {
      const { data, info } = await sharp(posterPath).raw().toBuffer({ resolveWithObject: true });
      return data[(12 * info.width + 12) * info.channels + 2];
    };

    await service.applyTagBadges(posterPath, vr, settings(), onWarn);
    expect(await blueAtInset()).not.toBe(30);
    await service.applyTagBadges(
      posterPath,
      [...vr, badge("subtitle", "bottomLeft")],
      settings({ tagBadgeLook: "image" }),
      onWarn,
    );
    expect(await blueAtInset()).toBe(30);
    expect(onWarn).not.toHaveBeenCalled();

    await writeFile(join(dataDir, "watermark", "vr.png"), "invalid image");
    await service.applyTagBadges(posterPath, vr, settings({ tagBadgeLook: "image" }), onWarn);
    expect(onWarn).toHaveBeenCalledWith(expect.stringContaining("Failed to apply custom poster badge image for VR"));
  });
});
