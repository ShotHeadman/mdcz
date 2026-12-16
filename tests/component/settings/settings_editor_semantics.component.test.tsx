import { type Configuration, defaultConfiguration, NOTIFICATION_CHANNELS } from "@mdcz/shared/config";
import { ProxyType } from "@mdcz/shared/enums";
import { FIELD_REGISTRY } from "@mdcz/shared/settingsRegistry";
import { Toaster } from "@mdcz/ui";
import { OrderedSiteFieldEditor, ServerPathField } from "@mdcz/views/config-form";
import {
  AdvancedSettingsFooterContent,
  DownloadSection,
  flattenConfig,
  LlmSection,
  ProfileCapsule,
  ScrapeSection,
  SettingsEditor,
  SettingsEditorAutosaveProvider,
  type SettingsServices,
  SettingsServicesProvider,
  TranslateSection,
} from "@mdcz/views/settings";
import { type ComponentProps, type ReactNode, useMemo } from "react";
import { type FieldValues, FormProvider, useForm } from "react-hook-form";
import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";

const noop = vi.fn();

const baseSettingsServices = {
  browsePath: vi.fn(async () => null),
  checkBrief: vi.fn(async () => ({ status: "ok" as const })),
  checkCookies: vi.fn(async () => ({ results: [] })),
  decrementInFlightSaves: vi.fn(),
  ensureWatermarkDirectory: vi.fn(async () => ({ path: "" })),
  getInFlightSaves: vi.fn(() => 0),
  incrementInFlightSaves: vi.fn(),
  listCrawlerSites: vi.fn(async () => ({ sites: [] })),
  openWatermarkDirectory: vi.fn(async () => undefined),
  probeSiteConnectivity: vi.fn(async () => ({ ok: true, latencyMs: 0, status: 200 })),
  previewPosterBadges: vi.fn(async () => "data:image/png;base64,"),
  relaunchApp: vi.fn(async () => undefined),
  resetConfig: vi.fn(async () => undefined),
  saveConfig: vi.fn(async () => undefined),
  settingsTarget: "desktop",
  testTranslation: vi.fn(async () => ({ status: "ok" as const, sample: "" })),
} satisfies SettingsServices;

const createSettingsServices = (overrides: Partial<SettingsServices> = {}): SettingsServices => ({
  ...baseSettingsServices,
  ...overrides,
});

function FormHarness({
  children,
  services = baseSettingsServices,
  values = {},
}: {
  children?: ReactNode;
  services?: SettingsServices;
  values?: Record<string, unknown>;
}) {
  const flatValues = useMemo(() => flattenConfig(values), [values]);
  const form = useForm<FieldValues>({ defaultValues: flatValues });

  return (
    <SettingsServicesProvider services={services}>
      <FormProvider {...(form as ComponentProps<typeof FormProvider>)}>
        <SettingsEditorAutosaveProvider savedValues={flatValues} defaultValues={flatValues} defaultValuesReady>
          {children}
        </SettingsEditorAutosaveProvider>
      </FormProvider>
    </SettingsServicesProvider>
  );
}

function SettingsSurfaceHarness({
  engine = "openai",
  baiduService = "general",
  isServer = false,
  tagBadges = true,
  data,
  defaultConfig,
  services = baseSettingsServices,
}: {
  engine?: "openai" | "deepl" | "baidu";
  baiduService?: "general" | "llm";
  isServer?: boolean;
  tagBadges?: boolean;
  data?: Configuration;
  defaultConfig?: Configuration;
  services?: SettingsServices;
}) {
  const configuration = useMemo(
    () =>
      data ?? {
        ...defaultConfiguration,
        translate: { ...defaultConfiguration.translate, enableTranslation: true, engine, baiduService },
        download: {
          ...defaultConfiguration.download,
          downloadPoster: true,
          generateNfo: true,
          tagBadges,
        },
        network: { ...defaultConfiguration.network, proxyType: "http" },
        notifications: {
          ...defaultConfiguration.notifications,
          channels: [...NOTIFICATION_CHANNELS],
          dailyDigest: true,
        },
        titleRepair: {
          ...defaultConfiguration.titleRepair,
          enabled: true,
        },
        llm: { ...defaultConfiguration.llm, brief: true },
      },
    [data, engine, baiduService, tagBadges],
  );

  return (
    <SettingsServicesProvider services={{ ...services, settingsTarget: isServer ? "server" : "desktop" }}>
      <SettingsEditor
        data={configuration}
        defaultConfig={defaultConfig ?? configuration}
        defaultConfigReady
        profiles={["default"]}
        activeProfile="default"
        onSwitchProfile={noop}
        onCreateProfile={noop}
        onDeleteProfile={noop}
        onResetConfig={noop}
        onExportProfile={noop}
        onImportProfile={noop}
      />
    </SettingsServicesProvider>
  );
}

test("settings editor renders registry fields and preserves section order through filtering", async () => {
  const screen = await render(<SettingsSurfaceHarness />);
  await screen.getByRole("button", { name: "显示高级设置" }).click();

  const expectedFields = FIELD_REGISTRY.filter((entry) => entry.visibility !== "hidden").map((entry) => entry.key);
  const renderedFields = new Set(
    Array.from(
      screen.container.querySelectorAll<HTMLElement>("[data-field-name]"),
      (element) => element.dataset.fieldName,
    ).filter((key): key is string => Boolean(key)),
  );

  const readSectionLabels = () =>
    Array.from(screen.container.querySelectorAll("[data-toc-id] h2"), (element) => element.textContent);
  const readNavigationLabels = () =>
    Array.from(
      screen.container.querySelectorAll('nav[aria-label="Settings sections"] button'),
      (element) => element.textContent,
    );
  const initialSectionLabels = readSectionLabels();
  expect(initialSectionLabels.length).toBeGreaterThan(1);
  await expect.poll(readNavigationLabels).toEqual(initialSectionLabels);

  for (const [query, labels] of [
    ["proxy", ["网络连接", "媒体服务器"]],
    ["@group:translate", ["翻译服务"]],
    ["mdcz-no-matching-setting", []],
  ] as const) {
    await screen.getByPlaceholder("搜索设置").fill(query);
    await expect.poll(readSectionLabels).toEqual(labels);
    await expect.poll(readNavigationLabels).toEqual(labels);
    await screen.getByRole("button", { name: "清空搜索" }).click();
    await expect.poll(readSectionLabels).toEqual(initialSectionLabels);
    await expect.poll(readNavigationLabels).toEqual(initialSectionLabels);
  }

  for (const [javdbUrl, javbusUrl, javdbHost, javbusHost] of [
    ["localhost:8080", "ftp://example.com", "javdb.com", "www.javbus.com"],
    ["http://localhost:8082", "http://localhost:8081", "localhost:8082", "localhost:8081"],
  ]) {
    await screen.getByPlaceholder("https://javdb.com", { exact: true }).fill(javdbUrl);
    await screen.getByPlaceholder("https://www.javbus.com", { exact: true }).fill(javbusUrl);
    const siteField = screen.container.querySelector('[data-field-name="scrape.sites"]');
    if (!siteField) throw new Error("Site priority field is missing");
    await page.elementLocator(siteField).getByRole("button", { name: "编辑", exact: true }).click();
    const dialog = screen.getByRole("dialog");
    await expect.element(dialog.getByText(`javdb · ${javdbHost}`, { exact: true })).toBeVisible();
    await expect.element(dialog.getByText(`javbus · ${javbusHost}`, { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "完成", exact: true }).click();
  }
  await screen.unmount();
  for (const [engine, baiduService] of [
    ["deepl", "general"],
    ["baidu", "general"],
    ["baidu", "llm"],
  ] as const) {
    const variant = await render(<SettingsSurfaceHarness engine={engine} baiduService={baiduService} isServer />);
    await variant.getByRole("button", { name: "显示高级设置" }).click();
    for (const element of variant.container.querySelectorAll<HTMLElement>("[data-field-name]")) {
      if (element.dataset.fieldName) renderedFields.add(element.dataset.fieldName);
    }
    await variant.unmount();
  }
  expect(renderedFields).toEqual(new Set(expectedFields));
});

test("ordered site field exposes grouped priority and compact ordered-option semantics", async () => {
  const screen = await render(
    <FormHarness>
      <OrderedSiteFieldEditor
        value={["dmm"]}
        options={["dmm", "dmm_tv", "javdb"]}
        onChange={noop}
        rows={[
          {
            id: "dmm_family",
            label: "DMM/FANZA 系",
            description: "官方售卖与配信源",
            checkboxState: "indeterminate",
            trailingControl: <span>日文</span>,
            chips: [
              { label: "dmm / dmm_tv", monospace: true, variant: "outline" },
              { label: "已启用 1/2", variant: "soft" },
            ],
          },
        ]}
        selectedCount={1}
        totalCount={1}
        onToggleRow={noop}
        onMoveRow={noop}
        onSelectAll={noop}
        onClearAll={noop}
      />
    </FormHarness>,
  );

  await expect.element(screen.getByText("DMM/FANZA 系")).toBeVisible();
  await expect.element(screen.getByText("官方售卖与配信源")).toBeVisible();
  await expect.element(screen.getByText("日文")).toBeVisible();
  await expect.element(screen.getByText("dmm / dmm_tv")).toBeVisible();
  await expect.element(screen.getByText("已启用 1/2")).toBeVisible();
  await expect.element(screen.getByRole("checkbox")).toHaveAttribute("aria-checked", "mixed");
  await screen.unmount();

  const changes: string[][] = [];
  const compact = await render(
    <FormHarness>
      <OrderedSiteFieldEditor
        value={["official", "avbase"]}
        options={[
          { value: "local", label: "本地" },
          { value: "official", label: "官方" },
          { value: "avbase", label: "avbase" },
        ]}
        onChange={(next) => changes.push(next)}
        showHeader={false}
        showRank
        compact
      />
    </FormHarness>,
  );

  await expect.element(compact.getByRole("button", { name: "全选" })).not.toBeInTheDocument();
  await expect.element(compact.getByText("1", { exact: true })).toBeVisible();
  await expect.element(compact.getByText("2", { exact: true })).toBeVisible();
  await expect.element(compact.getByRole("checkbox", { name: "本地" })).toHaveAttribute("aria-checked", "false");
  await compact.getByRole("button", { name: "上移 avbase" }).click();
  expect(changes).toEqual([["avbase", "official"]]);
  await compact.getByRole("checkbox", { name: "本地" }).click();
  expect(changes).toEqual([
    ["avbase", "official"],
    ["official", "avbase", "local"],
  ]);
});

test("profile capsule is inert while loading or while an auto-save is in flight", async () => {
  const capsuleProps = {
    profiles: ["default", "alt"],
    activeProfile: "default",
    onSwitchProfile: noop,
    onCreateProfile: noop,
    onDeleteProfile: noop,
    onResetConfig: noop,
    onExportProfile: noop,
    onImportProfile: noop,
  };
  const loading = await render(
    <SettingsServicesProvider services={baseSettingsServices}>
      <ProfileCapsule {...capsuleProps} isLoading />
    </SettingsServicesProvider>,
  );
  expect(loading.container.querySelector('[aria-busy="true"]')).not.toBeNull();

  let inFlight = 0;
  const listeners = new Set<() => void>();
  const services = createSettingsServices({
    getInFlightSaves: () => inFlight,
    subscribeInFlightSaves: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  const screen = await render(
    <SettingsServicesProvider services={services}>
      <ProfileCapsule {...capsuleProps} />
    </SettingsServicesProvider>,
  );
  await screen.getByRole("button", { name: "default" }).click();
  const exportAction = page.getByRole("button", { name: "导出当前档案..." });
  await expect.element(exportAction).toBeEnabled();

  inFlight = 1;
  for (const listener of listeners) listener();
  await expect.element(exportAction).toBeDisabled();
  await expect.element(page.getByRole("button", { name: "alt" })).toBeDisabled();
});

test("advanced settings footer hides while search filters are active", async () => {
  const filtered = await render(
    <AdvancedSettingsFooterContent hasActiveFilters isAdvancedVisible={false} onToggleShowAdvanced={noop} />,
  );
  await expect.element(filtered.getByRole("button", { name: "显示高级设置" })).not.toBeInTheDocument();

  const browse = await render(
    <AdvancedSettingsFooterContent hasActiveFilters={false} isAdvancedVisible={false} onToggleShowAdvanced={noop} />,
  );
  await expect.element(browse.getByRole("button", { name: "显示高级设置" })).toBeVisible();
});

test("server path fields keep autocomplete suggestions without browse buttons", async () => {
  const services = createSettingsServices({
    browsePath: undefined,
    settingsTarget: "server",
    suggestDirectoryPath: async () => ({ entries: [{ label: "Movies", path: "E:/Movies" }] }),
  });

  const screen = await render(
    <FormHarness services={services} values={{ paths: { mediaPath: "" } }}>
      <ServerPathField
        field={{
          name: "paths.mediaPath",
          onBlur: noop,
          onChange: noop,
          ref: noop,
          value: "",
        }}
      />
    </FormHarness>,
  );

  expect(screen.container.querySelector('input[aria-autocomplete="list"]')).not.toBeNull();
  expect(screen.container.querySelector("button")).toBeNull();
  expect(screen.container.querySelector("datalist")).toBeNull();
});

test("scrape section surfaces scan exclusions", async () => {
  const screen = await render(
    <FormHarness
      values={{
        ...defaultConfiguration,
        paths: { ...defaultConfiguration.paths, defaultScanExcludeDirs: ["E:/Output", "failed_22"] },
      }}
    >
      <ScrapeSection siteOptions={[]} />
    </FormHarness>,
  );

  await expect.element(screen.getByRole("group", { name: "扫描排除" })).toBeVisible();
  const pathInputs = Array.from(
    screen.container.querySelectorAll('input[aria-autocomplete="list"]'),
  ) as HTMLInputElement[];
  expect(pathInputs.some((input) => input.value === "E:/Output")).toBe(true);
  expect(pathInputs.some((input) => input.value === "failed_22")).toBe(true);
  expect(pathInputs.length).toBeGreaterThanOrEqual(2);
});

test.each(["deepl", "baidu"] as const)("translation verification sends edited %s credentials", async (engine) => {
  const testTranslation = vi.fn(async () => ({ status: "ok" as const, sample: "测试译文" }));
  const screen = await render(
    <FormHarness
      values={{
        ...defaultConfiguration,
        translate: { ...defaultConfiguration.translate, enableTranslation: true, engine },
      }}
      services={createSettingsServices({ testTranslation })}
    >
      <TranslateSection />
    </FormHarness>,
  );
  const credentials =
    engine === "deepl" ? { deeplApiKey: "edited-key" } : { baiduAppId: "edited-app", baiduSecretKey: "edited-secret" };
  const labels: Record<string, string> = {
    deeplApiKey: "DeepL API Key",
    baiduAppId: "百度翻译 APPID",
    baiduSecretKey: "百度翻译密钥",
  };
  for (const [key, value] of Object.entries(credentials)) {
    await screen.getByLabelText(labels[key], { exact: true }).fill(value);
  }
  await expect.element(screen.getByRole("switch", { name: "启用内容翻译" })).toBeVisible();
  expect(screen.container.querySelector('[data-field-name="translate.llmPrompt"]')).toBeNull();
  await screen.getByRole("button", { name: "验证元数据翻译" }).click();
  expect(testTranslation).toHaveBeenCalledWith(
    expect.objectContaining({ engine, targetLanguage: "zh-CN", ...credentials }),
  );
});

test("settings sections expose public labels and the library template notice", async () => {
  const configuration: Configuration = {
    ...defaultConfiguration,
    network: { ...defaultConfiguration.network, proxyType: ProxyType.NONE },
    translate: { ...defaultConfiguration.translate, enableTranslation: false },
    naming: { ...defaultConfiguration.naming, nfoTitleTemplate: "{title}" },
  };
  const screen = await render(<SettingsSurfaceHarness data={configuration} />);

  await expect.element(screen.getByRole("heading", { name: "网络连接" })).toBeVisible();
  await expect.element(screen.getByRole("group", { name: "代理" })).toBeVisible();
  await expect.element(screen.getByRole("textbox", { name: "代理地址" })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("group", { name: "JavDB" })).toBeVisible();

  await expect.element(screen.getByRole("heading", { name: "翻译服务" })).toBeVisible();
  await expect.element(screen.getByRole("switch", { name: "启用内容翻译" })).toBeVisible();
  await expect.element(screen.getByRole("group", { name: "翻译引擎" })).not.toBeInTheDocument();
  await screen.getByRole("switch", { name: "启用内容翻译" }).click();
  await expect.element(screen.getByRole("group", { name: "翻译引擎" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "验证元数据翻译" })).toBeVisible();

  // Templates and file naming are per library now, so the naming section points there instead.
  await expect.element(screen.getByText("文件夹与文件名的模板在「库配置」中按库设置", { exact: false })).toBeVisible();
  await expect.element(screen.getByText("附属文件命名")).not.toBeInTheDocument();
});

test("NFO settings render the configured enum list only while NFO generation is enabled", async () => {
  const disabled = await render(
    <FormHarness values={{ download: { generateNfo: false, nfoIgnoreFields: ["director", "trailer"] } }}>
      <DownloadSection />
    </FormHarness>,
  );
  await expect.element(disabled.getByText("NFO 忽略字段")).not.toBeInTheDocument();

  const enabled = await render(
    <FormHarness
      values={{
        download: {
          generateNfo: true,
          nfoIgnoreFields: ["num", "director", "trailer"],
        },
      }}
    >
      <DownloadSection />
    </FormHarness>,
  );

  await expect.element(enabled.getByText("NFO 忽略字段")).toBeVisible();
  await expect.element(enabled.getByText("num（番号兼容字段）")).toBeVisible();
  await expect.element(enabled.getByText("director（导演）")).toBeVisible();
  await expect.element(enabled.getByText("trailer（预告片）")).toBeVisible();
  await expect
    .element(enabled.getByText("选择不写入 NFO 的可选字段；标题、番号、演员等核心字段始终保留。"))
    .toBeVisible();
});

test("poster badge controls follow the download and badge switches", async () => {
  const posterDisabled = await render(
    <FormHarness values={{ download: { downloadPoster: false, tagBadges: true } }}>
      <DownloadSection />
    </FormHarness>,
  );
  await expect.element(posterDisabled.getByRole("group", { name: "海报角标" })).not.toBeInTheDocument();
  await posterDisabled.unmount();

  const badgeOff = await render(
    <FormHarness values={{ download: { downloadPoster: true, tagBadges: false } }}>
      <DownloadSection />
    </FormHarness>,
  );
  await expect.element(badgeOff.getByRole("switch", { name: "海报角标" })).toBeVisible();
  await expect.element(badgeOff.getByRole("radiogroup", { name: "中字的位置" })).not.toBeInTheDocument();
  await expect.element(badgeOff.getByAltText("角标预览")).not.toBeInTheDocument();
  await badgeOff.unmount();

  const searchWithBadgesOff = await render(<SettingsSurfaceHarness tagBadges={false} />);
  await searchWithBadgesOff.getByPlaceholder("搜索设置").fill("角标文字");
  await expect.element(searchWithBadgesOff.getByRole("radiogroup", { name: "中字的位置" })).toBeVisible();
  await expect.element(searchWithBadgesOff.getByAltText("角标预览")).not.toBeInTheDocument();
  await searchWithBadgesOff.getByPlaceholder("搜索设置").fill("下载剧照");
  await expect.element(searchWithBadgesOff.getByRole("group", { name: "剧照" })).toBeVisible();
  await expect.element(searchWithBadgesOff.getByRole("group", { name: "海报角标" })).not.toBeInTheDocument();
});

test("download choices and badge rows save each change, and a topic resets with one undo", async () => {
  const saveConfig = vi.fn(async (_config?: unknown) => undefined);
  const resetConfig = vi.fn(async (_path?: string) => undefined);
  const screen = await render(
    <>
      <SettingsSurfaceHarness
        defaultConfig={defaultConfiguration}
        services={createSettingsServices({ saveConfig, resetConfig })}
      />
      <Toaster />
    </>,
  );
  const saved = () =>
    Object.fromEntries(
      saveConfig.mock.calls
        .flatMap(([config]) => Object.entries(flattenConfig(config as Record<string, unknown>)))
        .filter(([, value]) => value !== undefined),
    );

  const trailer = screen.getByRole("group", { name: "预告片" });
  await trailer.getByText("总是替换").click();
  await expect.poll(saved).toEqual({ "download.keepTrailer": false });
  await trailer.getByText("不下载").click();
  await expect.poll(saved).toMatchObject({ "download.downloadTrailer": false });

  const [subtitle, ...others] = defaultConfiguration.download.tagBadgeItems;
  await screen.getByRole("radiogroup", { name: "中字的位置" }).getByTitle("左下").click();
  await expect
    .poll(saved)
    .toMatchObject({ "download.tagBadgeItems": [{ ...subtitle, corner: "bottomLeft" }, ...others] });
  await screen.getByRole("button", { name: "移除中字" }).click();
  await expect.poll(saved).toMatchObject({ "download.tagBadgeItems": others });

  saveConfig.mockClear();
  await screen.getByRole("button", { name: "将 海报角标 恢复为默认值" }).click();
  await expect
    .poll(() => resetConfig.mock.calls.map(([path]) => path))
    .toEqual(["download.tagBadges", "download.tagBadgeItems"]);
  expect(saveConfig).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "撤销" }).click();
  await expect.poll(saved).toEqual({ "download.tagBadges": true, "download.tagBadgeItems": others });
});

test("brief model dialog configures a dedicated connection, verifies on demand, and saves without blocking", async () => {
  const checkBrief = vi.fn(async () => ({ status: "ok" as const }));
  const saveConfig = vi.fn(async () => undefined);
  const screen = await render(
    <FormHarness
      services={createSettingsServices({ checkBrief, saveConfig })}
      values={{
        llm: {
          ...defaultConfiguration.llm,
          modelName: "gpt-4o-mini",
          brief: true,
          briefModel: null,
        },
      }}
    >
      <LlmSection />
    </FormHarness>,
  );

  await screen.getByRole("button", { name: "配置" }).click();

  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("关闭时沿用通用 AI 模型配置。")).toBeVisible();
  await dialog.getByRole("switch", { name: "使用独立配置" }).click();
  await dialog.getByLabelText("模型名称").fill("claude-sonnet-4");
  await dialog.getByLabelText("API 密钥").fill("sk-brief-only");
  await expect.element(dialog.getByLabelText("请求超时(秒)")).not.toBeInTheDocument();
  await dialog.getByRole("button", { name: "高级参数" }).click();
  await expect.element(dialog.getByLabelText("请求超时(秒)")).toBeVisible();
  await dialog.getByRole("button", { name: "校验模型" }).click();

  await expect.poll(() => checkBrief.mock.calls.length).toBe(1);
  expect(checkBrief).toHaveBeenCalledWith(
    expect.objectContaining({ modelName: "claude-sonnet-4", apiKey: "sk-brief-only" }),
  );
  await expect.element(dialog.getByText("模型校验通过。")).toBeVisible();

  await dialog.getByRole("button", { name: "保存" }).click();
  await expect.poll(() => saveConfig.mock.calls.length).toBe(1);
  expect(saveConfig).toHaveBeenCalledWith(
    expect.objectContaining({
      llm: expect.objectContaining({
        briefModel: expect.objectContaining({ modelName: "claude-sonnet-4", apiKey: "sk-brief-only" }),
      }),
    }),
  );
  await expect.element(screen.getByText("claude-sonnet-4")).toBeVisible();
});
