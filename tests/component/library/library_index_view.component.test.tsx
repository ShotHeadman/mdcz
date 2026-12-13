import type { LibraryEntryDto } from "@mdcz/shared/serverDtos";
import { type LibraryBrowseControls, LibraryDeleteDialog, LibraryIndexView } from "@mdcz/views/library";
import { expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

const createEntry = (id: string, available: LibraryEntryDto["available"]): LibraryEntryDto => ({
  actors: [],
  assets: [],
  available,
  crawlerData: null,
  createdAt: "2026-08-17T00:00:00.000Z",
  displayFileId: `file-${id}`,
  fileRefs: [],
  hiddenFromRecentAt: null,
  id,
  lastRefreshedAt: null,
  mediaIdentity: id,
  number: id,
  size: 10,
  thumbnailPath: null,
  title: `${id} title`,
});

const baseProps = {
  entries: [
    createEntry("AVAILABLE", "available"),
    createEntry("UNKNOWN", "unchecked"),
    createEntry("UNAVAILABLE", "unavailable"),
  ],
  onAvailabilityFilterChange: vi.fn(),
  onDeleteEntries: vi.fn(),
  onQueryChange: vi.fn(),
  onRefresh: vi.fn(),
  query: "",
  total: 3,
};

test("available filtering excludes entries whose availability has not loaded", async () => {
  const screen = await render(<LibraryIndexView {...baseProps} availabilityFilter="available" />);

  await expect.element(screen.getByText("AVAILABLE title")).toBeVisible();
  await expect.element(screen.getByText("UNKNOWN title")).not.toBeInTheDocument();
  await expect.element(screen.getByText("UNAVAILABLE title")).not.toBeInTheDocument();
});

test("load more remains an explicit bounded action", async () => {
  const onLoadMore = vi.fn();
  const screen = await render(
    <LibraryIndexView {...baseProps} availabilityFilter="all" hasMore onLoadMore={onLoadMore} />,
  );

  await screen.getByRole("button", { name: "加载更多" }).click();
  expect(onLoadMore).toHaveBeenCalledOnce();
});

test("returning to the list restores its scroll position and draws the rows found there", async () => {
  const entries = Array.from({ length: 60 }, (_, index) =>
    createEntry(`E${String(index).padStart(2, "0")}`, "available"),
  );
  const screen = await render(
    <>
      {/* Component tests load no stylesheet, so the list's scroller gets its bounded height here. */}
      <style>{'[data-scroll-restoration-id="library"] { height: 600px; overflow-y: auto; }'}</style>
      <LibraryIndexView {...baseProps} availabilityFilter="all" entries={entries} restoredScrollTop={2000} total={60} />
    </>,
  );

  const scroller = screen.container.querySelector<HTMLElement>('[data-scroll-restoration-id="library"]');
  if (!scroller) throw new Error("Library scroller not rendered");
  // Unstyled rows measure taller than the virtualizer's estimate, and it shifts the position to keep them in place.
  await expect.poll(() => scroller.scrollTop).toBeGreaterThan(1500);
  const box = scroller.getBoundingClientRect();
  const titlesInView = screen
    .getByText(/^E\d{2} title$/u)
    .elements()
    .filter((title) => {
      const rect = title.getBoundingClientRect();
      return rect.bottom > box.top && rect.top < box.bottom;
    });
  expect(titlesInView.length).toBeGreaterThan(0);
  await expect.element(screen.getByText("E00 title")).not.toBeInTheDocument();
});

test("site refresh and removal act on one movie or on the selected movies the list still shows", async () => {
  const onDeleteEntries = vi.fn();
  const onRefreshFromSites = vi.fn(async () => {});
  const props = { ...baseProps, hasMore: true, onDeleteEntries, onRefreshFromSites, total: 100 };
  const screen = await render(<LibraryIndexView {...props} availabilityFilter="all" />);
  await screen.getByRole("button", { name: "影片操作" }).first().click();
  await screen.getByRole("button", { name: "从站点刷新" }).click();
  expect(onRefreshFromSites).toHaveBeenLastCalledWith([expect.objectContaining({ id: "AVAILABLE" })]);
  const multiSelect = screen.getByRole("button", { name: "多选" });
  const selectAll = screen.getByRole("checkbox", { name: /^全选（\d+ 部）$/u });
  const selectAvailable = screen.getByRole("checkbox", { name: "选择 AVAILABLE" });
  const batchActions = screen.getByRole("region", { name: "多选", exact: true });
  const removeSelected = batchActions.getByRole("button", { name: "从媒体库移除", exact: true });
  const refreshSelected = batchActions.getByRole("button", { name: "从站点刷新" });

  await expect.element(selectAvailable).not.toBeInTheDocument();
  await expect.element(selectAll).not.toBeInTheDocument();
  await multiSelect.click();
  await expect.element(selectAll).toHaveAccessibleName("全选（3 部）");
  await expect.element(screen.getByText("已选 0 部影片")).toBeVisible();
  await expect.element(removeSelected).toBeDisabled();
  await expect.element(refreshSelected).toBeDisabled();
  await selectAvailable.click();
  await screen.getByRole("checkbox", { name: "选择 UNKNOWN" }).click();
  await expect.element(selectAll).toHaveAttribute("data-state", "indeterminate");
  await expect.element(screen.getByText("已选 2 部影片")).toBeVisible();
  await expect.element(removeSelected).toBeEnabled();

  await screen.rerender(<LibraryIndexView {...props} availabilityFilter="available" />);
  await expect.element(selectAll).toHaveAccessibleName("全选（1 部）");
  await expect.element(screen.getByText("已选 1 部影片")).toBeVisible();
  await removeSelected.click();
  expect(onDeleteEntries).toHaveBeenLastCalledWith([expect.objectContaining({ id: "AVAILABLE" })]);
  await refreshSelected.click();
  expect(onRefreshFromSites).toHaveBeenLastCalledWith([expect.objectContaining({ id: "AVAILABLE" })]);

  await screen.rerender(<LibraryIndexView {...props} availabilityFilter="all" />);
  await selectAll.click();
  await expect.element(screen.getByText("已选 3 部影片")).toBeVisible();
  await removeSelected.click();
  expect(onDeleteEntries.mock.lastCall?.[0]).toHaveLength(3);

  await batchActions.getByRole("button", { name: "退出多选" }).click();
  await expect.element(selectAvailable).not.toBeInTheDocument();
  await expect.element(screen.getByText(/^已选/u)).not.toBeInTheDocument();
  await multiSelect.click();
  await expect.element(selectAvailable).not.toBeChecked();
  await expect.element(screen.getByText("已选 0 部影片")).toBeVisible();
  await expect.element(removeSelected).toBeDisabled();
});

test("a health filter offers to ignore its movies, and the ignored view only restores them", async () => {
  const browse = {
    libraries: [],
    summary: {
      total: 3,
      resourceTotal: 3,
      multiVersion: 1,
      missing: { missingPoster: 1, missingSynopsis: 3, noNfo: 0 },
      issues: { missingPoster: 0, missingBackdrop: 0, missingSynopsis: 3, noNfo: 0, duplicate: 3 },
      ignored: 1,
      facets: { actors: [], studios: [], tags: [] },
    },
    ignored: false,
    view: "list",
    sortBy: "createdAt",
    sortOrder: "desc",
    onLibraryChange: vi.fn(),
    onHealthChange: vi.fn(),
    onMultiVersionChange: vi.fn(),
    onIgnoredChange: vi.fn(),
    onFacetChange: vi.fn(),
    onClear: vi.fn(),
    onViewChange: vi.fn(),
    onSortByChange: vi.fn(),
    onSortOrderChange: vi.fn(),
    onFix: vi.fn(async () => undefined),
    onIgnore: vi.fn(async () => undefined),
    onRestore: vi.fn(async () => undefined),
  } satisfies LibraryBrowseControls;
  const view = (controls: Partial<LibraryBrowseControls>) => (
    <LibraryIndexView {...baseProps} availabilityFilter="all" browse={{ ...browse, ...controls }} />
  );
  const screen = await render(view({ health: "missingSynopsis" }));
  const refresh = screen.getByRole("button", { name: "从站点刷新 3 部" });
  const ignore = screen.getByRole("button", { name: "忽略 3 部", exact: true });
  const restore = screen.getByRole("button", { name: "取消忽略 3 部", exact: true });

  await expect.element(refresh).toBeVisible();
  const resources = screen.getByRole("button", { name: "资源完整度" });
  await expect.element(resources).toHaveAttribute("aria-expanded", "false");
  await expect.element(screen.getByRole("button", { name: "缺少简介" })).toBeVisible();
  await resources.click();
  await expect.element(screen.getByRole("button", { name: /海报.*66.7%.*已忽略/u })).toBeDisabled();
  await expect.element(screen.getByText("背景图")).not.toBeInTheDocument();
  await screen.getByRole("button", { name: /简介.*0%.*待补/u }).click();
  expect(browse.onHealthChange).toHaveBeenCalledWith(undefined);
  await resources.click();
  await expect.element(screen.getByText("66.7%")).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "降序" }).click();
  expect(browse.onSortOrderChange).toHaveBeenCalledWith("asc");
  await ignore.click();
  expect(browse.onIgnore).toHaveBeenCalledWith("missingSynopsis");

  await screen.rerender(view({ health: "duplicate" }));
  await expect.element(refresh).not.toBeInTheDocument();
  await expect.element(ignore).toBeVisible();
  const versions = screen.getByRole("button", { name: /多版本\s*1/u });
  await versions.click();
  expect(browse.onMultiVersionChange).toHaveBeenCalledWith(true);
  await screen.rerender(view({ multiVersion: true }));
  await expect.element(versions).toHaveAttribute("aria-pressed", "true");
  await expect.element(ignore).not.toBeInTheDocument();
  await expect.element(refresh).not.toBeInTheDocument();

  await screen.rerender(view({ ignored: true }));
  await expect.element(screen.getByRole("button", { name: /^已忽略\s*1$/u })).toHaveAttribute("aria-pressed", "true");
  await expect.element(ignore).not.toBeInTheDocument();
  await restore.click();
  expect(browse.onRestore).toHaveBeenCalledOnce();
});

test("the removal dialog totals the selection and says files stay on disk", async () => {
  const entry = { ...createEntry("ONE", "available"), fileRefs: [{}, {}], assets: [{}] } as unknown as LibraryEntryDto;
  const screen = await render(<LibraryDeleteDialog entries={[entry, entry]} onCancel={vi.fn()} onConfirm={vi.fn()} />);

  await expect
    .element(screen.getByText("将移除 2 部影片的 4 个视频文件记录和 2 个资源记录，磁盘上的文件不会被删除。"))
    .toBeVisible();
});
