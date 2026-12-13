import { defaultConfiguration } from "@mdcz/shared/config";
import type { DesktopBridge } from "@mdcz/shared/desktopBridge";
import type { MediaLibraryDto } from "@mdcz/shared/mediaLibrary";
import type { MediaCandidate } from "@mdcz/shared/types";
import {
  type CandidateScanResult,
  WorkbenchSetupAdapter,
  type WorkbenchSetupPort,
} from "@mdcz/views/adapters/WorkbenchSetupAdapter";
import { MediaBrowserList } from "@mdcz/views/common";
import { ScrapeStartErrorDialog } from "@mdcz/views/scrape";
import { useScrapeStore } from "@mdcz/views/state/scrapeStore";
import { useUIStore } from "@mdcz/views/state/uiStore";
import { useWorkbenchSetupStore } from "@mdcz/views/state/workbenchSetupStore";
import { WorkbenchSetupView } from "@mdcz/views/workbench";
import { expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { DesktopChrome } from "../../../apps/web/src/components/DesktopChrome";

const shortcutRoute = vi.hoisted(() => ({ pathname: "/workbench" }));
vi.mock("@tanstack/react-router", () => ({
  useLocation: () => shortcutRoute,
}));
const desktop = { on: vi.fn(() => vi.fn()) } as unknown as DesktopBridge;

const rootDir = "/media";
const library: MediaLibraryDto = {
  id: "library-1",
  name: "影片",
  sourcePath: rootDir,
  outputPath: "/output",
  folderTemplate: "{actor}/{number}",
  fileTemplate: "{number}",
  placement: "move",
  assetNaming: "fixed",
  nfoNaming: "both",
  automation: "off",
  discovery: "events",
  cloudPath: "",
  scanIntervalMinutes: 15,
  directWrite: false,
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
};

test("submits directories without scanning and keeps explicit previews cancellable and scoped", async () => {
  useWorkbenchSetupStore.setState(useWorkbenchSetupStore.getInitialState(), true);
  useScrapeStore.setState(useScrapeStore.getInitialState(), true);
  useUIStore.setState(useUIStore.getInitialState(), true);
  const shortcuts = await render(<DesktopChrome desktop={desktop} />);
  const triggerStart = () =>
    (vi.mocked(desktop.on).mock.calls.findLast(([event]) => event === "shortcut")?.[1] as (action: string) => void)(
      "start-or-stop-scrape",
    );
  const config = { ...defaultConfiguration, paths: { ...defaultConfiguration.paths, defaultScanExcludeDirs: [] } };
  const requests: Array<{ resolve: (result: CandidateScanResult) => void; reject: (error: Error) => void }> = [];
  const scanCandidates = vi.fn(
    () => new Promise<CandidateScanResult>((resolve, reject) => requests.push({ resolve, reject })),
  );
  const cancelCandidates = vi.fn(async () => {
    requests.at(-1)?.reject(new Error("cancelled"));
  });
  const port: WorkbenchSetupPort = {
    scanCandidates,
    cancelCandidates,
  };
  const onStart = vi.fn(async () => undefined);
  const onStartDirectory = vi.fn(async (): Promise<void> => undefined);
  const props = {
    config,
    libraries: [library],
    port,
    onManageLibraries: vi.fn(),
    onStartDirectory,
    onStartScrape: onStart,
    onStartMaintenance: onStart,
  };
  const screen = await render(<WorkbenchSetupAdapter {...props} mode="scrape" configLoading />);
  await screen.rerender(<WorkbenchSetupAdapter {...props} mode="scrape" />);
  const start = screen.getByRole("button", { name: "开始刮削", exact: true });
  await expect.element(start).toBeEnabled();
  expect(scanCandidates).not.toHaveBeenCalled();
  const startWholeDirectory = async () => {
    await start.click();
    await expect.element(screen.getByRole("dialog", { name: "处理目录内全部视频？" })).toBeVisible();
    await screen.getByRole("dialog").getByRole("button", { name: "开始刮削" }).click();
  };
  await startWholeDirectory();
  expect(onStartDirectory).toHaveBeenCalledWith(
    { kind: "directory", scanDir: rootDir, recursive: true },
    library.id,
    "import_local",
  );
  let finishStart!: () => void;
  const pendingStart = new Promise<void>((resolve) => {
    finishStart = resolve;
  });
  onStartDirectory.mockReturnValueOnce(pendingStart);
  triggerStart();
  triggerStart();
  await expect.poll(() => onStartDirectory.mock.calls.length).toBe(2);
  await expect.element(screen.getByLabelText("扫描目录", { exact: true })).toBeDisabled();
  await expect.element(screen.getByLabelText("媒体库", { exact: true })).toBeDisabled();
  finishStart();
  await expect.element(start).toBeEnabled();
  expect(onStart).not.toHaveBeenCalled();
  shortcutRoute.pathname = "/overview";
  await shortcuts.rerender(<DesktopChrome desktop={desktop} />);
  triggerStart();
  expect(onStartDirectory).toHaveBeenCalledTimes(2);
  shortcutRoute.pathname = "/workbench";
  await shortcuts.rerender(<DesktopChrome desktop={desktop} />);
  onStartDirectory.mockRejectedValueOnce(new Error("目录不存在或无法访问"));
  await startWholeDirectory();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("目录不存在或无法访问");
  const input = screen.getByPlaceholder("请选择需要扫描的媒体目录");
  await input.fill("/next");
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  await expect.element(start).toBeDisabled();
  triggerStart();
  await useWorkbenchSetupStore.getState().startTask?.();
  expect(onStartDirectory).toHaveBeenCalledTimes(3);
  await userEvent.keyboard("{Enter}");
  await screen.getByRole("checkbox", { name: "包含子目录" }).click();
  expect(scanCandidates).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "预览文件" }).click();
  await expect.poll(() => requests.length).toBe(1);
  expect(scanCandidates).toHaveBeenLastCalledWith({
    scanDir: "/next",
    recursive: false,
    excludeDirPaths: [],
    scanId: expect.any(String),
    libraryId: library.id,
  });
  await expect.element(input).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "01 配置目录" }).click();
  await expect.element(input).toBeVisible();
  await input.fill("/changed");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => useWorkbenchSetupStore.getState().scanDir).toBe("/changed");
  await expect.poll(() => cancelCandidates.mock.calls.length).toBe(1);
  expect(requests).toHaveLength(1);
  await screen.getByRole("button", { name: "预览文件" }).click();
  await expect.poll(() => requests.length).toBe(2);
  expect(scanCandidates).toHaveBeenLastCalledWith(
    expect.objectContaining({ scanDir: "/changed", libraryId: library.id }),
  );
  const candidate = (name: string): MediaCandidate => ({
    path: `/changed/${name}.mp4`,
    name: `${name}.mp4`,
    size: 10,
    extension: "mp4",
    lastModified: null,
    ref: { rootId: "changed", relativePath: `${name}.mp4` },
    inLibrary: false,
  });
  const first = { ...candidate("ONE-001"), existingVersions: 2 };
  const second = candidate("TWO-002");
  const added = candidate("NEW-003");
  requests[1].resolve({
    candidates: [first, second],
    supportedExtensions: ["mp4"],
    warnings: { count: 30, paths: ["/restricted/private"] },
  });
  await expect.element(screen.getByText("已选 2 / 2 个文件")).toBeVisible();
  await expect.element(screen.getByText("同番号已有 2 个版本")).toBeVisible();
  await expect.element(screen.getByText("/restricted/private")).not.toBeVisible();
  await screen.getByText("部分路径无法访问，已跳过 30 项").click();
  await expect.element(screen.getByText("/restricted/private")).toBeVisible();
  const search = screen.getByRole("textbox", { name: "搜索文件" });
  const visibleSelection = screen.getByRole("checkbox", { name: "选择当前可见文件" });
  await search.fill("TWO");
  await expect.element(visibleSelection).toBeChecked();
  await visibleSelection.click();
  expect(useWorkbenchSetupStore.getState().selectedPaths).toEqual([first.path]);
  await visibleSelection.click();
  expect(useWorkbenchSetupStore.getState().selectedPaths).toEqual([first.path, second.path]);
  await search.fill("not-found");
  await expect.element(visibleSelection).toBeDisabled();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");
  await expect.element(screen.getByText("已选 2 / 2 个文件")).toBeVisible();
  screen
    .getByRole("checkbox", { name: /TWO-002/ })
    .element()
    .closest("label")
    ?.click();
  await expect.element(screen.getByText("已选 1 / 2 个文件")).toBeVisible();
  await screen.getByRole("button", { name: "刷新文件" }).click();
  await expect.poll(() => requests.length).toBe(3);
  requests[2].resolve({ candidates: [first, second, added], supportedExtensions: ["mp4"] });
  await expect.element(screen.getByText("已选 1 / 3 个文件")).toBeVisible();
  await start.click();
  expect(onStart).toHaveBeenCalledWith([first], library.id);
  triggerStart();
  await expect.poll(() => onStart.mock.calls.length).toBe(2);
  await screen.getByRole("button", { name: "刷新文件" }).click();
  await expect.poll(() => requests.length).toBe(4);
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("button", { name: "预览文件" })).toBeVisible();
  await screen.rerender(<WorkbenchSetupAdapter {...props} mode="maintenance" />);
  expect(requests).toHaveLength(4);
  await screen.getByRole("button", { name: "开始维护" }).click();
  expect(onStartDirectory).toHaveBeenLastCalledWith(
    { kind: "directory", scanDir: "/changed", recursive: false },
    library.id,
    "import_local",
  );
  await screen.getByRole("button", { name: "预览文件" }).click();
  await expect.poll(() => requests.length).toBe(5);
  expect(useWorkbenchSetupStore.getState().activePreview).not.toBeNull();
  await screen.unmount();
  expect(useWorkbenchSetupStore.getState().startTask).toBeNull();
  await expect.poll(() => cancelCandidates.mock.calls.length).toBe(3);
  await expect.poll(() => useWorkbenchSetupStore.getState().activePreview).toBeNull();
  const remounted = await render(<WorkbenchSetupAdapter {...props} mode="maintenance" />);
  expect(requests).toHaveLength(5);
  await expect.element(remounted.getByRole("button", { name: "开始维护", exact: true })).toBeDisabled();
  await expect.element(remounted.getByText("设置已变更，请刷新文件列表后再开始。")).toBeVisible();
  await remounted.unmount();
  useWorkbenchSetupStore.setState({ activePreview: { id: "reset-preview", stop: async () => undefined } });
  useWorkbenchSetupStore.setState(useWorkbenchSetupStore.getInitialState(), true);
  expect(useWorkbenchSetupStore.getState().activePreview).toBeNull();
  await shortcuts.unmount();
});

test("start error dialog lists every conflict without clearing the selected result", async () => {
  useUIStore.getState().setSelectedResultId("successful-item");
  const onClose = vi.fn();
  const error =
    "目标目录已存在同名影片\n待处理：/output/ABF-981-source.mp4\n目标路径：/output/ABF-981.mp4\n\n" +
    "多部影片目标文件名重复\n待处理：/output/ABC-123-source.mp4\n目标路径：/output/ABC-123.mp4";
  const screen = await render(<ScrapeStartErrorDialog error={error} onClose={onClose} />);
  await expect.element(screen.getByRole("dialog", { name: "刮削任务未能完成" })).toBeVisible();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("/output/ABF-981.mp4");
  await expect.element(screen.getByRole("alert")).toHaveTextContent("/output/ABC-123.mp4");
  await expect.element(screen.getByRole("alert")).toHaveTextContent("目标目录已存在同名影片");
  await expect.element(screen.getByRole("alert")).toHaveTextContent("多部影片目标文件名重复");
  await expect.element(screen.getByRole("button", { name: "保留两份" })).not.toBeInTheDocument();
  expect(useUIStore.getState().selectedResultId).toBe("successful-item");
  await screen.getByRole("button", { name: "我知道了" }).click();
  expect(onClose).toHaveBeenCalledOnce();
  await screen.unmount();
  useUIStore.getState().setSelectedResultId(null);
});

test("server workbench setup hides browse buttons and keeps path autocomplete", async () => {
  const screen = await render(
    <WorkbenchSetupView
      mode="scrape"
      scanDir=""
      candidates={[]}
      selectedPaths={[]}
      selectedSize={0}
      totalSize={0}
      scanStatus="idle"
      startPending={false}
      supportedExtensions={[".mp4"]}
      presetId="import_local"
      primaryDisabled
      formatBytes={() => "0 B"}
      onRefreshScan={() => undefined}
      onPresetChange={() => undefined}
      onStart={() => undefined}
      onToggleCandidate={() => undefined}
      onSelectCandidates={() => undefined}
      onScanDirChange={() => undefined}
      onSuggestScanDir={async () => ({ accessible: true, entries: [] })}
    />,
  );

  await expect.element(screen.getByRole("button", { name: "浏览" })).not.toBeInTheDocument();
  expect(screen.container.querySelector("datalist")).toBeNull();
  expect(screen.container.querySelectorAll('input[aria-autocomplete="list"]').length).toBe(1);
});

test.each([
  { mode: "scrape", listed: ["NEW-002.mp4", "NEW-003.mp4", "OLD-001.mp4"] },
  { mode: "maintenance", listed: ["OLD-001.mp4", "NEW-002.mp4", "NEW-003.mp4"] },
] as const)("lists files still to scrape first only in a scrape: $mode", async ({ mode, listed }) => {
  const candidate = (name: string, inLibrary: boolean): MediaCandidate => ({
    path: `/media/${name}`,
    name,
    size: 1,
    extension: "mp4",
    lastModified: null,
    ref: { rootId: "root", relativePath: name },
    inLibrary,
  });
  const screen = await render(
    <WorkbenchSetupView
      mode={mode}
      previewMode
      scanDir="/media"
      candidates={[candidate("OLD-001.mp4", true), candidate("NEW-002.mp4", false), candidate("NEW-003.mp4", false)]}
      selectedPaths={[]}
      selectedSize={0}
      totalSize={3}
      scanStatus="success"
      startPending={false}
      supportedExtensions={[".mp4"]}
      presetId="import_local"
      primaryDisabled
      formatBytes={() => "1 B"}
      onRefreshScan={() => undefined}
      onPresetChange={() => undefined}
      onStart={() => undefined}
      onToggleCandidate={() => undefined}
      onSelectCandidates={() => undefined}
    />,
  );

  await expect.element(screen.getByRole("checkbox", { name: "OLD-001.mp4" })).toBeVisible();
  expect(
    screen
      .getByRole("checkbox", { name: /\.mp4$/u })
      .elements()
      .map((element) => element.getAttribute("aria-label")),
  ).toEqual(listed);
});

test("media browser list distinguishes processing and paused queue states", async () => {
  const processing = await render(
    <MediaBrowserList
      items={[
        {
          id: "ABC-123",
          title: "ABC-123",
          subtitle: "ABC-123.mp4",
          status: "processing",
          active: false,
          menuContent: null,
          onClick: () => undefined,
        },
      ]}
      filter="all"
      onFilterChange={() => undefined}
      stats={[{ label: "总计", value: "1" }]}
    />,
  );

  await expect.element(processing.getByText("ABC-123", { exact: true })).toBeVisible();
  expect(processing.container.querySelector(".animate-spin")).not.toBeNull();
  processing.unmount();

  const paused = await render(
    <MediaBrowserList
      items={[
        {
          id: "ABC-123",
          title: "ABC-123",
          subtitle: "ABC-123.mp4",
          status: "paused",
          active: false,
          menuContent: null,
          onClick: () => undefined,
        },
      ]}
      filter="all"
      onFilterChange={() => undefined}
      stats={[{ label: "总计", value: "1" }]}
    />,
  );

  await expect.element(paused.getByLabelText("已暂停")).toBeVisible();
  expect(paused.container.querySelector(".animate-spin")).toBeNull();
});
