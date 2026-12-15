import type { Messages } from "@mdcz/views/i18n/en";
import { en } from "@mdcz/views/i18n/en";
import { zh } from "@mdcz/views/i18n/zh";
import type { Page, Request } from "playwright";

export const LOCALES = { zh: { code: "zh-CN", t: zh }, en: { code: "en-US", t: en } } as const;
export type Lang = keyof typeof LOCALES;

export const DETAIL_TITLE = "インターステラー";

// The trailer and the NFO load only when asked for, so the scene asks: the demo then has them for every film.
const openFilm = async (page: Page, t: Messages, title: string) => {
  await page.getByText(title, { exact: true }).first().click();
  const trailer = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/trailer.mp4"));
  await page.getByRole("button", { name: t.detail.playTrailer }).click();
  await trailer;
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: t.detail.editNfo }).click();
  await page.getByRole("dialog", { name: t.nfo.editor.title }).waitFor();
};
export const openNameMappings = (page: Page, t: Messages) =>
  page.getByText(t.toolCatalog["name-mappings"].title, { exact: true }).first().click();

/** Every screen the demo can show. The film titles are the sample library's; a renamed film fails the click loudly. */
export const SCENES: { name: string; route: string; act?: (page: Page, t: Messages) => Promise<void> }[] = [
  { name: "overview", route: "/overview" },
  { name: "library", route: "/library" },
  { name: "wall", route: "/library", act: (page, t) => page.getByText(t.library.view.wall, { exact: true }).click() },
  ...["オデュッセイア", "オッペンハイマー", "インセプション", "ダークナイト", DETAIL_TITLE].map((title) => ({
    name: title === DETAIL_TITLE ? "detail" : `film-${title}`,
    route: "/library",
    act: (page: Page, t: Messages) => openFilm(page, t, title),
  })),
  { name: "names", route: "/tools", act: (page, t) => openNameMappings(page, t) },
  { name: "tools", route: "/tools" },
  { name: "workbench", route: "/workbench" },
  { name: "pending", route: "/pending" },
  { name: "libraries", route: "/libraries" },
  { name: "settings", route: "/settings" },
  { name: "logs", route: "/logs" },
  { name: "about", route: "/about" },
];

const activity = new WeakMap<Page, { pending: Set<Request>; changed: number }>();

/** Counts a page's requests for `settle`. The task event stream never ends, so it doesn't count. */
export const track = (page: Page) => {
  const state = { pending: new Set<Request>(), changed: Date.now() };
  activity.set(page, state);
  const counts = (request: Request) => !new URL(request.url()).pathname.startsWith("/events/");
  const change = (request: Request, open: boolean) => {
    if (!counts(request)) return;
    if (open) state.pending.add(request);
    else state.pending.delete(request);
    state.changed = Date.now();
  };
  page.on("request", (request) => change(request, true));
  page.on("requestfinished", (request) => change(request, false));
  page.on("requestfailed", (request) => change(request, false));
  // Leaving a page sends a last poll that the navigation drops without a finished or failed event.
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame()) return;
    state.pending.clear();
    state.changed = Date.now();
  });
};

/** Waits until the screen stops loading. The app polls, so a quiet 600 ms between polls is enough. */
export const settle = async (page: Page) => {
  const state = activity.get(page);
  if (!state) throw new Error("settle needs track(page) first");
  await page.waitForLoadState("load");
  for (const started = Date.now(); state.pending.size > 0 || Date.now() - state.changed < 600; ) {
    if (Date.now() - started > 30_000) {
      throw new Error(`${page.url()} kept loading: ${[...state.pending].map((request) => request.url()).join(", ")}`);
    }
    await page.waitForTimeout(100);
  }
};
