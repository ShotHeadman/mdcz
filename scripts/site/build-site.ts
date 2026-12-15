import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { chromium } from "playwright";
import sharp from "sharp";
import { LOCALES, SCENES, settle, track } from "./scenes";

// usage: tsx scripts/site/build-site.ts <recording dir> <demo build dir> <release.json> <site dir>
// release.json is `gh release view <tag> --json tagName,assets`. Assembles the Pages site, then checks it.

const [recording, demoBuild, releaseFile, site] = process.argv.slice(2).map((arg) => path.resolve(arg));
if (!recording || !demoBuild || !releaseFile || !site) {
  throw new Error("usage: build-site.ts <recording dir> <demo build dir> <release.json> <site dir>");
}
const repoRoot = path.resolve(import.meta.dirname, "../..");
const release: { tagName: string; assets: { name: string; size: number }[] } = JSON.parse(
  readFileSync(releaseFile, "utf8"),
);

// The READMEs load their screenshots from this site, so each must show exactly the recorded ones in its language.
const shots = readdirSync(path.join(recording, "shots"));
for (const [readme, lang] of [
  ["README.md", "zh"],
  ["README_EN.md", "en"],
]) {
  const shown = [
    ...new Set(readFileSync(path.join(repoRoot, readme), "utf8").match(/(?<=\/mdcz\/shots\/)[\w-]+\.webp/gu)),
  ];
  const recorded = shots.filter((file) => file.endsWith(`-${lang}.webp`));
  if (shown.sort().join() !== recorded.sort().join()) {
    throw new Error(`${readme} shows [${shown.join(", ")}] but the recording made [${recorded.join(", ")}]`);
  }
}

rmSync(site, { recursive: true, force: true });
mkdirSync(site, { recursive: true });
cpSync(demoBuild, path.join(site, "demo"), { recursive: true });
cpSync(path.join(recording, "demo"), path.join(site, "demo"), { recursive: true });
cpSync(path.join(recording, "shots"), path.join(site, "shots"), { recursive: true });
await sharp(path.join(repoRoot, "apps/desktop/build/icon.png")).resize(128).png().toFile(path.join(site, "icon.png"));

const sizeText = (bytes: number) => {
  const mib = bytes / 1024 ** 2;
  return `${mib >= 10 ? Math.round(mib) : mib.toFixed(1)} MB`;
};
const html = readFileSync(path.join(repoRoot, "site/index.html"), "utf8")
  .replaceAll("%VERSION%", release.tagName.replace(/^v/u, ""))
  .replace(/data-size="([^"]+)"><\/small>/gu, (_match, suffix: string) => {
    const asset = release.assets.find((candidate) => candidate.name.endsWith(suffix));
    if (!asset) throw new Error(`${release.tagName} has no asset ending in ${suffix}`);
    return `data-size="${suffix}">${sizeText(asset.size)}</small>`;
  });
writeFileSync(path.join(site, "index.html"), html);

const types: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html; charset=utf-8",
  ".jpg": "image/jpeg",
  ".js": "text/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};
const server = createServer((request, response) => {
  const pathname = decodeURIComponent(new URL(request.url ?? "/", "http://site").pathname);
  const candidate = path.join(site, pathname);
  const file =
    existsSync(candidate) && statSync(candidate).isDirectory() ? path.join(candidate, "index.html") : candidate;
  if (!file.startsWith(site) || !existsSync(file)) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" });
  response.end(readFileSync(file));
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const problems: string[] = [];
const browser = await chromium.launch();
try {
  // The landing page must stay light until the demo is asked for.
  const landing = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  track(landing);
  let landingBytes = 0;
  landing.on("requestfinished", async (request) => {
    if (request.url().startsWith(origin)) landingBytes += (await request.sizes()).responseBodySize;
  });
  landing.on("pageerror", (error) => problems.push(`landing: ${error.message}`));
  await landing.goto(origin);
  await settle(landing);
  if (landingBytes > 1024 ** 2)
    problems.push(`the landing page loads ${sizeText(landingBytes)} before the demo starts`);
  await landing.close();

  // Every scene the recording covered must open in the demo without an error or a missing answer.
  for (const lang of ["zh", "en"] as const) {
    const { code, t } = LOCALES[lang];
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.addInitScript((locale) => localStorage.setItem("mdcz-locale", locale), code);
    const demo = await context.newPage();
    track(demo);
    demo.on("pageerror", (error) => problems.push(`demo ${lang}: ${error.message}`));
    // Closing the player cancels the trailer; a missing file still answers 404.
    demo.on("requestfailed", (request) => {
      const reason = request.failure()?.errorText;
      if (reason !== "net::ERR_ABORTED") problems.push(`demo ${lang} ${reason}: ${request.url()}`);
    });
    demo.on("response", (response) => {
      if (!response.ok()) problems.push(`demo ${lang}: ${response.url()} answered ${response.status()}`);
    });
    for (const scene of SCENES) {
      await demo.goto(`${origin}/demo/#${scene.route}`);
      await settle(demo);
      await scene.act?.(demo, t);
      await settle(demo);
      if (await demo.getByText(t.web.demoUnavailable).count())
        problems.push(`demo ${lang} ${scene.name}: missing answer`);
    }
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}
if (problems.length > 0) throw new Error(`the site failed its checks:\n${problems.join("\n")}`);
console.log(`site ready in ${site}`);
