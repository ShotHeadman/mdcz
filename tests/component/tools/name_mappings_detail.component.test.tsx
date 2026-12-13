import type { LibraryEditJobDto } from "@mdcz/shared/libraryEdit";
import type { NameMappingSourcesResponse, NameMappings, StageNamesResponse } from "@mdcz/shared/nameMappings";
import { NameMappingsDetail } from "@mdcz/views/tools";
import { expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

const sources: NameMappingSourcesResponse = {
  library: {
    actors: [
      { name: "橋本ありな", count: 14 },
      { name: "新ありな", count: 5 },
      { name: "浅野こころ", count: 9 },
      { name: "歌野こころ", count: 2 },
    ],
    genres: [
      { name: "中出し", count: 4 },
      { name: "単体作品", count: 9 },
    ],
    studio: [{ name: "エスワン", count: 3 }],
    publisher: [],
    director: [],
    series: [],
  },
  builtIn: {
    genres: [{ name: "中出", aliases: ["中出し"] }],
    removedGenres: ["中文字幕"],
  },
};

const emptyMappings: NameMappings = {
  actors: [{ name: "浅野こころ", aliases: ["歌野こころ"] }],
  genres: [],
  studio: [],
  publisher: [],
  director: [],
  series: [],
};

const stageNames: StageNamesResponse = {
  checked: 3,
  total: 4,
  splits: [["橋本ありな", "新ありな", "Arina Hashimoto"]],
  run: { running: false, checked: 3, failed: 0, pending: 0, error: null },
};

const baseProps = {
  sources,
  mappings: emptyMappings,
  translationEnabled: false,
  job: null as LibraryEditJobDto | null,
  error: null,
  onSave: vi.fn(async () => {}),
  onApply: vi.fn(async () => null),
  stageNames,
  onCheckStageNames: vi.fn(async () => {}),
  onCancelStageNameCheck: vi.fn(async () => {}),
};

test("selects multiple library names to merge into the chosen main name", async () => {
  const onSave = vi.fn(async () => {});
  const onApply = vi.fn(async () => null);
  const screen = await render(<NameMappingsDetail {...baseProps} onSave={onSave} onApply={onApply} />);

  await screen.getByLabelText(/橋本ありな/).click();
  await screen.getByLabelText(/新ありな/).click();
  await screen.getByRole("button", { name: "新ありな" }).click();
  await screen.getByRole("button", { name: "合并 2 项" }).click();

  expect(onSave).toHaveBeenCalledWith(
    "actors",
    expect.arrayContaining([
      { name: "浅野こころ", aliases: ["歌野こころ"] },
      { name: "新ありな", aliases: ["橋本ありな"] },
    ]),
  );
  expect(onApply).toHaveBeenCalledWith({
    field: "actors",
    name: "新ありな",
    aliases: ["橋本ありな"],
  });
});

test("maps a single library name using the single-selection bar", async () => {
  const onSave = vi.fn(async () => {});
  const screen = await render(<NameMappingsDetail {...baseProps} onSave={onSave} />);

  await screen.getByRole("button", { name: /片商/ }).click();
  await screen.getByLabelText(/エスワン/).click();
  await screen.getByLabelText("映射为").fill("S1 NO.1 STYLE");
  await screen.getByRole("button", { name: "保存映射" }).click();

  expect(onSave).toHaveBeenCalledWith("studio", [{ name: "S1 NO.1 STYLE", aliases: ["エスワン"] }]);
});

test("edits a custom rule inline and triggers library rewrite when rewritable spellings exist", async () => {
  const onSave = vi.fn(async () => {});
  const onApply = vi.fn(async () => null);
  const screen = await render(<NameMappingsDetail {...baseProps} onSave={onSave} onApply={onApply} />);

  await screen.getByRole("button", { name: /映射规则/ }).click();
  await expect.element(screen.getByText("浅野こころ")).toBeVisible();

  await screen.getByRole("button", { name: "应用到媒体库 (1)" }).click();
  expect(onApply).toHaveBeenCalledWith({
    field: "actors",
    name: "浅野こころ",
    aliases: ["歌野こころ"],
  });

  await screen.getByRole("button", { name: "编辑" }).click();
  const aliases = screen.getByLabelText("别名");
  await aliases.fill("Kokoro Asano，暂用名");
  await screen.getByRole("button", { name: "添加", exact: true }).click();
  await screen.getByRole("button", { name: "移除 暂用名" }).click();
  await aliases.fill("浅野心");
  await screen.getByRole("button", { name: "完成" }).click();

  expect(onSave).toHaveBeenCalledWith("actors", [
    { name: "浅野こころ", aliases: ["歌野こころ", "Kokoro Asano", "浅野心"] },
  ]);
});

test("stage names tab selects main name and merges only in-library spellings", async () => {
  const onSave = vi.fn(async () => {});
  const screen = await render(<NameMappingsDetail {...baseProps} onSave={onSave} />);

  await screen.getByRole("button", { name: /其他艺名/ }).click();
  await expect.element(screen.getByText("其他已知艺名：Arina Hashimoto")).toBeVisible();

  await screen.getByRole("combobox", { name: "保留为主名称" }).click();
  await screen.getByRole("option", { name: /新ありな/ }).click();
  await screen.getByRole("button", { name: "合并为 新ありな" }).click();

  expect(onSave).toHaveBeenCalledWith(
    "actors",
    expect.arrayContaining([{ name: "新ありな", aliases: ["橋本ありな"] }]),
  );
});

test("rewrite banner stays scoped to its field and can be dismissed", async () => {
  const completedJob: LibraryEditJobDto = {
    id: "job-1",
    edit: { field: "actors", operation: "map", from: ["歌野こころ"], to: "浅野こころ" },
    status: "completed",
    current: 2,
    total: 2,
    startedAt: "2026-12-10T00:00:00.000Z",
    finishedAt: "2026-12-10T00:00:01.000Z",
    changed: 2,
    unchanged: 0,
    skipped: 0,
    failures: [],
    error: null,
  };
  const screen = await render(<NameMappingsDetail {...baseProps} job={completedJob} />);

  await expect.element(screen.getByText(/媒体库更新完成 · 浅野こころ/)).toBeVisible();

  await screen.getByRole("button", { name: /标签/ }).click();
  await expect.element(screen.getByText(/媒体库更新完成 · 浅野こころ/)).not.toBeInTheDocument();

  await screen.getByRole("button", { name: /演员/ }).click();
  await expect.element(screen.getByText(/媒体库更新完成 · 浅野こころ/)).toBeVisible();
  await screen.getByRole("button", { name: "关闭" }).click();
  await expect.element(screen.getByText(/媒体库更新完成 · 浅野こころ/)).not.toBeInTheDocument();
});
