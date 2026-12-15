import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Locator, type Page, type Response } from "playwright";
import sharp from "sharp";
import { type DemoRecording, demoAssetPath, demoCallKey } from "../../apps/web/src/demo";
import { DETAIL_TITLE, type Lang, LOCALES, openNameMappings, SCENES, settle, track } from "./scenes";

// usage: tsx scripts/site/record.ts <library dir> <web build dir> <out dir>
// Runs the real server and WebUI on the sample library. Writes out/demo (what the demo answers with) and out/shots.

const [library, webBuild, out] = process.argv.slice(2).map((arg) => path.resolve(arg));
if (!library || !webBuild || !out) throw new Error("usage: record.ts <library dir> <web build dir> <out dir>");

const port = 39_380;
const origin = `http://127.0.0.1:${port}`;
const repoRoot = path.resolve(import.meta.dirname, "../..");
const state = mkdtempSync(path.join(tmpdir(), "mdcz-site-"));
rmSync(out, { recursive: true, force: true });
mkdirSync(path.join(out, "shots"), { recursive: true });

const log = openSync(path.join(out, "server.log"), "w");
const server = spawn(process.execPath, ["--import", "tsx", "src/devEntry.ts"], {
  cwd: path.join(repoRoot, "apps/server"),
  // Replay mode never goes online: a page that needs the network fails the recording instead of leaking requests.
  env: {
    ...process.env,
    MDCZ_CONFIG_DIR: path.join(state, "config"),
    MDCZ_DATA_DIR: path.join(state, "data"),
    MDCZ_NETWORK: "replay",
    MDCZ_WEB_DIST_DIR: webBuild,
    PORT: String(port),
  },
  stdio: ["ignore", log, log],
});

let token = "";
const call = async <T>(procedure: string, input?: unknown): Promise<T> => {
  const response = await fetch(`${origin}/trpc/${procedure}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: input === undefined ? undefined : JSON.stringify(input),
  });
  const body = (await response.json()) as { result: { data: T }; error?: { message?: string } };
  if (!response.ok) throw new Error(`${procedure}: ${JSON.stringify(body.error?.message ?? body)}`);
  return body.result.data;
};

const waitFor = async <T>(label: string, read: () => Promise<T | undefined>): Promise<T> => {
  for (const started = Date.now(); Date.now() - started < 120_000; await new Promise((r) => setTimeout(r, 500))) {
    const value = await read().catch(() => undefined);
    if (value !== undefined) return value;
  }
  throw new Error(`${label} timed out; see ${path.join(out, "server.log")}`);
};

type Session = { id: string; phase: "apply" | "preview"; status: string };
const finished = async (phase: Session["phase"]): Promise<Session> => {
  const session = await waitFor(`maintenance ${phase}`, async () => {
    const active = await call<Session | null>("maintenance.getActiveSession");
    return active?.phase === phase && ["completed", "failed", "stopped", "interrupted"].includes(active.status)
      ? active
      : undefined;
  });
  if (session.status !== "completed") throw new Error(`maintenance ${phase} ended ${session.status}`);
  return session;
};

const recording: DemoRecording = {};
const problems: string[] = [];
const browser = await chromium.launch();

const openPage = async (theme: "dark" | "light", lang: Lang): Promise<Page> => {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
    colorScheme: theme,
  });
  await context.addInitScript(
    ([adminToken, locale]) => {
      localStorage.setItem("mdcz-admin-token", adminToken);
      localStorage.setItem("mdcz-locale", locale);
    },
    [token, LOCALES[lang].code],
  );
  const page = await context.newPage();
  track(page);
  page.on("pageerror", (error) => problems.push(`${theme}/${lang} page error: ${error.message}`));
  page.on("requestfailed", (request) => {
    // The page cancels some requests itself: each navigation closes the task event stream, and closing the player
    // stops the trailer. A missing file still answers 404.
    const reason = request.failure()?.errorText;
    if (reason !== "net::ERR_ABORTED") problems.push(`${theme}/${lang} ${reason}: ${request.url()}`);
  });
  page.on(
    "response",
    (response) => void capture(response).catch((error) => problems.push(`${response.url()}: ${error}`)),
  );
  return page;
};

const capture = async (response: Response) => {
  const url = new URL(response.url());
  if (url.pathname.startsWith("/trpc/")) {
    const procedure = url.pathname.slice("/trpc/".length);
    if (!response.ok()) return problems.push(`${procedure} answered ${response.status()}`);
    const body = response.request().postData();
    recording[demoCallKey(procedure, body ? JSON.parse(body) : undefined)] = (await response.json()).result.data;
    return;
  }
  if (url.pathname.startsWith("/api/library/assets/")) {
    // A revalidated image was saved when it first loaded.
    if (response.status() === 304) return;
    if (!response.ok()) return problems.push(`${url.pathname} answered ${response.status()}`);
    const [rootId, ...segments] = url.pathname.slice("/api/library/assets/".length).split("/").map(decodeURIComponent);
    const format = url.searchParams.get("format") as "avif" | "source" | "webp" | null;
    const width = Number(url.searchParams.get("w")) || undefined;
    const file = path.join(
      out,
      "demo",
      demoAssetPath({ format: format ?? undefined, path: segments.join("/"), rootId, width }),
    );
    mkdirSync(path.dirname(file), { recursive: true });
    // A video arrives in byte ranges; the demo serves the whole file.
    if (response.status() === 206) return copyFileSync(path.join(library, ...segments), file);
    writeFileSync(file, await response.body());
  }
};

type Box = { x: number; y: number; width: number; height: number };
const shoot = async (page: Page, file: string, width: number, clip?: Box) => {
  // The pointer stays where the last click landed and would leave a hover state in the shot.
  await page.mouse.move(0, 0);
  const png = await page.screenshot({ animations: "disabled", clip });
  await sharp(png)
    .resize({ width })
    .webp({ quality: 80 })
    .toFile(path.join(out, "shots", `${file}.webp`));
};
const boxOf = async (locator: Locator): Promise<Box> => {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${locator} is not on screen`);
  return box;
};
const visible = (box: Box, pad: number): Box => {
  const y = Math.max(0, box.y - pad);
  return { x: box.x - pad, y, width: box.width + pad * 2, height: Math.min(800, box.y + box.height + pad) - y };
};

const variants = (["light", "dark"] as const).flatMap((theme) =>
  (["zh", "en"] as const).map((lang) => ({ theme, lang })),
);

try {
  await waitFor("server start", () => call("auth.setup"));
  const password = "sample-library-demo";
  await call("setup.complete", { password });
  token = (await call<{ token: string }>("auth.login", { password })).token;
  const { id: libraryId } = await call<{ id: string }>("libraries.create", {
    name: "Movies",
    sourcePath: library,
    placement: "inPlace",
  });
  await call("maintenance.start", {
    source: { kind: "directory", scanDir: library, recursive: true },
    libraryId,
    presetId: "import_local",
  });
  const preview = await finished("preview");

  // The import preview looks like a finished scrape: the queue beside the selected film's result.
  for (const { theme, lang } of variants) {
    const page = await openPage(theme, lang);
    await page.goto(`${origin}/workbench`);
    await settle(page);
    await shoot(page, `workbench-${theme}-${lang}`, 1600, visible(await boxOf(page.locator("main").first()), 0));
    await page.context().close();
  }

  await call("maintenance.execute", { sessionId: preview.id });
  await finished("apply");

  // Every scene once for the demo's answers, then the screenshots in each theme and language.
  const page = await openPage("light", "zh");
  for (const scene of SCENES) {
    await page.goto(`${origin}${scene.route}`);
    await settle(page);
    await scene.act?.(page, LOCALES.zh.t);
    await settle(page);
  }
  await page.context().close();

  for (const { theme, lang } of variants) {
    const { t } = LOCALES[lang];
    const shot = await openPage(theme, lang);
    await shot.goto(`${origin}/overview`);
    await settle(shot);
    await shoot(shot, `overview-${theme}-${lang}`, 2000);

    await shot.goto(`${origin}/library`);
    await settle(shot);
    await shot.getByText(DETAIL_TITLE, { exact: true }).first().click();
    await settle(shot);
    await shoot(shot, `detail-${theme}-${lang}`, 2000);

    const fanart = shot.locator("section", { has: shot.getByText(t.detail.sections.poster, { exact: true }) });
    const stills = shot.locator("section", {
      has: shot.getByText(t.detail.sections.trailerAndStills, { exact: true }),
    });
    await fanart.evaluate((element) => element.scrollIntoView({ block: "start" }));
    await settle(shot);
    const top = await boxOf(fanart);
    const bottom = await boxOf(stills);
    await shoot(
      shot,
      `stills-${theme}-${lang}`,
      1600,
      visible({ ...top, height: bottom.y + bottom.height - top.y }, 24),
    );

    await shot.goto(`${origin}/tools`);
    await settle(shot);
    await openNameMappings(shot, t);
    await settle(shot);
    await shoot(shot, `names-${theme}-${lang}`, 1600, visible(await boxOf(shot.locator("main section").first()), 0));
    await shot.context().close();
  }

  if (problems.length > 0) throw new Error(`the WebUI misbehaved while recording:\n${problems.join("\n")}`);
  writeFileSync(path.join(out, "demo", "demo-data.json"), JSON.stringify(recording));
  console.log(`recorded ${Object.keys(recording).length} answers into ${out}`);
} finally {
  await browser.close();
  server.kill();
  rmSync(state, { recursive: true, force: true });
}
