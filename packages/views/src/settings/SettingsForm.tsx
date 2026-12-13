import { Search } from "lucide-react";
import { type ReactNode, useEffect, useMemo } from "react";
import { useLoad } from "../common/useLoad";
import { useT } from "../i18n";
import { SectionAnchor } from "./SectionAnchor";
import { AdvancedSettingsFooterContent } from "./SettingsFooter";
import { useSettingsSearch } from "./SettingsSearchContext";
import { SettingsSectionModeProvider } from "./SettingsSectionModeContext";
import { useSettingsServices } from "./SettingsServices";
import { AdvancedSection } from "./sections/AdvancedSection";
import { AutomationSection } from "./sections/AutomationSection";
import { DownloadSection } from "./sections/DownloadSection";
import { LanguageSection } from "./sections/LanguageSection";
import { LlmSection } from "./sections/LlmSection";
import { MediaServerSection } from "./sections/MediaServerSections";
import { NamingSection } from "./sections/NamingSection";
import { NetworkSection } from "./sections/NetworkSection";
import { ScrapeSection } from "./sections/ScrapeSection";
import { SystemSection } from "./sections/SystemSection";
import { TranslateSection } from "./sections/TranslateSection";
import type { FieldAnchor } from "./settingsRegistry";
import { useToc } from "./TocContext";

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string");
}

function useCrawlerSiteOptions(flatDefaults: Record<string, unknown>): string[] {
  const services = useSettingsServices();
  const { data } = useLoad(() => services.listCrawlerSites(), "sites");

  return useMemo(() => {
    const fromConfig = toStringArray(flatDefaults["scrape.sites"]);
    return Array.from(new Set([...(data?.sites.map(({ site }) => site) ?? []), ...fromConfig]));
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
  const t = useT();
  const sections = t.settingsFields.sections;
  const services = useSettingsServices();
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
          <SectionAnchor id="scrape" title={sections.scrape.label}>
            <ScrapeSection siteOptions={siteOptions} />
          </SectionAnchor>
          <SectionAnchor id="network" title={sections.network.label}>
            <NetworkSection />
          </SectionAnchor>
          <SectionAnchor id="translate" title={sections.translate.label}>
            <TranslateSection />
          </SectionAnchor>
          <SectionAnchor id="llm" title={sections.llm.label}>
            <LlmSection />
          </SectionAnchor>
          <SectionAnchor id="naming" title={sections.naming.label} description={t.settings.namingTopics.description}>
            <NamingSection />
          </SectionAnchor>
          <SectionAnchor
            id="download"
            title={sections.download.label}
            description={t.settings.downloadTopics.description}
          >
            <DownloadSection />
          </SectionAnchor>
          <SectionAnchor id="mediaServer" title={sections.mediaServer.label}>
            <MediaServerSection />
          </SectionAnchor>
          {/* Only the server receives downloader callbacks and sends notifications. */}
          {services.settingsTarget === "server" ? (
            <SectionAnchor id="automation" title={sections.automation.label}>
              <AutomationSection />
            </SectionAnchor>
          ) : (
            /* The window and its shortcuts exist on the desktop only. */
            <SectionAnchor id="system" title={sections.system.label}>
              <SystemSection initialUseCustomTitleBar={initialUseCustomTitleBar} />
            </SectionAnchor>
          )}
          {/* The language belongs to the device, not the profile; a settings search matches only profile fields. */}
          {!search.hasActiveFilters && (
            <SectionAnchor id="language" title={t.settings.language.title}>
              <LanguageSection />
            </SectionAnchor>
          )}
          {search.hasVisibleAdvancedEntries && (
            <SectionAnchor id="advancedSettings" title={t.settings.subsections.advanced}>
              <SettingsSectionModeProvider mode="advanced">
                <AdvancedSection siteOptions={siteOptions} />
              </SettingsSectionModeProvider>
            </SectionAnchor>
          )}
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
