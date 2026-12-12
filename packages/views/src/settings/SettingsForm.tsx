import { Search } from "lucide-react";
import { type ReactNode, useEffect, useMemo } from "react";
import { useLoad } from "../common/useLoad";
import { useT } from "../i18n";
import { AdvancedSettingsFooterContent } from "./SettingsFooter";
import { useSettingsSearch } from "./SettingsSearchContext";
import { useSettingsServices } from "./SettingsServices";
import { type FieldAnchor, isRecord } from "./settingsRegistry";
import { useToc } from "./TocContext";
import {
  AdvancedTopLevelSection,
  AutomationTopLevelSection,
  DownloadTopLevelSection,
  LanguageTopLevelSection,
  LlmTopLevelSection,
  MediaServerTopLevelSection,
  NamingTopLevelSection,
  NetworkTopLevelSection,
  ScrapeTopLevelSection,
  SystemTopLevelSection,
  TranslateTopLevelSection,
} from "./TopLevelSections";

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string");
}

function toSiteOptions(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const outputs: string[] = [];
  for (const item of value) {
    if (typeof item === "string") {
      outputs.push(item);
      continue;
    }
    if (isRecord(item) && typeof item.site === "string") {
      outputs.push(item.site);
    }
  }
  return outputs;
}

function useCrawlerSiteOptions(flatDefaults: Record<string, unknown>): string[] {
  const services = useSettingsServices();
  const { data } = useLoad(() => services.listCrawlerSites(), "sites");

  return useMemo(() => {
    const fromConfig = toStringArray(flatDefaults["scrape.sites"]);
    return Array.from(new Set([...toSiteOptions(data?.sites), ...fromConfig]));
  }, [data, flatDefaults]);
}

interface SettingsFormProps {
  extraContent?: ReactNode;
  flatDefaults: Record<string, unknown>;
  initialUseCustomTitleBar: boolean;
  initialSection?: FieldAnchor;
}

export function SettingsForm({
  extraContent,
  flatDefaults,
  initialUseCustomTitleBar,
  initialSection,
}: SettingsFormProps) {
  const siteOptions = useCrawlerSiteOptions(flatDefaults);
  const search = useSettingsSearch();
  const { scrollToSection } = useToc();

  useEffect(() => {
    if (initialSection) scrollToSection(initialSection, "instant");
  }, [initialSection, scrollToSection]);

  return (
    <div className="space-y-12">
      {search.hasActiveFilters && search.resultCount === 0 ? (
        <SettingsEmptyState />
      ) : (
        <>
          <ScrapeTopLevelSection siteOptions={siteOptions} />
          <NetworkTopLevelSection />
          <TranslateTopLevelSection />
          <LlmTopLevelSection />
          <NamingTopLevelSection />
          <DownloadTopLevelSection />
          <MediaServerTopLevelSection />
          <AutomationTopLevelSection />
          <SystemTopLevelSection initialUseCustomTitleBar={initialUseCustomTitleBar} />
          <LanguageTopLevelSection />
          <AdvancedTopLevelSection siteOptions={siteOptions} />
        </>
      )}

      {extraContent}
      <AdvancedSettingsFooter />
    </div>
  );
}

function SettingsEmptyState() {
  const t = useT();
  return (
    <div className="rounded-[var(--radius-quiet-xl)] border border-border/40 bg-surface px-6 py-8 text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-low text-muted-foreground">
        <Search className="h-5 w-5" />
      </div>
      <div className="mt-4 space-y-1">
        <p className="text-sm font-medium text-foreground">{t.settings.layout.noMatches}</p>
      </div>
    </div>
  );
}

function AdvancedSettingsFooter() {
  const search = useSettingsSearch();

  return (
    <AdvancedSettingsFooterContent
      hasActiveFilters={search.hasActiveFilters}
      isAdvancedVisible={search.isAdvancedVisible}
      onToggleShowAdvanced={search.toggleShowAdvanced}
    />
  );
}
