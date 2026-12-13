import { useT } from "../i18n";
import { SectionAnchor } from "./SectionAnchor";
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

interface SiteOptionsProps {
  siteOptions: string[];
}

export function ScrapeTopLevelSection({ siteOptions }: SiteOptionsProps) {
  const t = useT();
  const { label } = t.settingsFields.sections.scrape;
  return (
    <SectionAnchor id="scrape" label={label} title={label}>
      <ScrapeSection siteOptions={siteOptions} />
    </SectionAnchor>
  );
}

export function NetworkTopLevelSection() {
  const t = useT();
  const { label } = t.settingsFields.sections.network;
  return (
    <SectionAnchor id="network" label={label} title={label}>
      <NetworkSection />
    </SectionAnchor>
  );
}

export function TranslateTopLevelSection() {
  const t = useT();
  const { label } = t.settingsFields.sections.translate;
  return (
    <SectionAnchor id="translate" label={label} title={label}>
      <TranslateSection />
    </SectionAnchor>
  );
}

export function LlmTopLevelSection() {
  const t = useT();
  const { label } = t.settingsFields.sections.llm;
  return (
    <SectionAnchor id="llm" label={label} title={label}>
      <LlmSection />
    </SectionAnchor>
  );
}

export function NamingTopLevelSection() {
  const t = useT();
  const { label } = t.settingsFields.sections.naming;
  return (
    <SectionAnchor id="naming" label={label} title={label} description={t.settings.namingTopics.description}>
      <NamingSection />
    </SectionAnchor>
  );
}

export function DownloadTopLevelSection() {
  const t = useT();
  const { label } = t.settingsFields.sections.download;
  return (
    <SectionAnchor id="download" label={label} title={label} description={t.settings.downloadTopics.description}>
      <DownloadSection />
    </SectionAnchor>
  );
}

export function MediaServerTopLevelSection() {
  const t = useT();
  const { label } = t.settingsFields.sections.mediaServer;
  return (
    <SectionAnchor id="mediaServer" label={label} title={label}>
      <MediaServerSection />
    </SectionAnchor>
  );
}

/** Only the server receives downloader callbacks and sends notifications. */
export function AutomationTopLevelSection() {
  const t = useT();
  const services = useSettingsServices();
  if (services.settingsTarget !== "server") return null;
  const { label } = t.settingsFields.sections.automation;
  return (
    <SectionAnchor id="automation" label={label} title={label}>
      <AutomationSection />
    </SectionAnchor>
  );
}

/** The window and its shortcuts exist on the desktop only. */
export function SystemTopLevelSection({ initialUseCustomTitleBar }: { initialUseCustomTitleBar: boolean }) {
  const t = useT();
  const services = useSettingsServices();
  if (services.settingsTarget === "server") return null;
  const { label } = t.settingsFields.sections.system;
  return (
    <SectionAnchor id="system" label={label} title={label}>
      <SystemSection initialUseCustomTitleBar={initialUseCustomTitleBar} />
    </SectionAnchor>
  );
}

/** The language belongs to the device, not the profile; a settings search matches only profile fields. */
export function LanguageTopLevelSection() {
  const t = useT();
  const search = useSettingsSearch();
  if (search.hasActiveFilters) return null;
  return (
    <SectionAnchor id="language" label={t.settings.language.title} title={t.settings.language.title}>
      <LanguageSection />
    </SectionAnchor>
  );
}

export function AdvancedTopLevelSection({ siteOptions }: SiteOptionsProps) {
  const t = useT();
  const search = useSettingsSearch();
  if (!search.hasVisibleAdvancedEntries) return null;
  return (
    <SectionAnchor
      id="advancedSettings"
      label={t.settings.subsections.advanced}
      title={t.settings.subsections.advanced}
    >
      <SettingsSectionModeProvider mode="advanced">
        <AdvancedSection siteOptions={siteOptions} />
      </SettingsSectionModeProvider>
    </SectionAnchor>
  );
}
