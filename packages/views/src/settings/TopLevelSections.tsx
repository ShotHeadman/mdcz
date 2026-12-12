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
  forceOpen?: boolean;
}

export function ScrapeTopLevelSection({ siteOptions, forceOpen = false }: SiteOptionsProps) {
  const t = useT();
  const { label } = t.settingsFields.sections.scrape;
  return (
    <SectionAnchor id="scrape" label={label} title={label} forceOpen={forceOpen}>
      <ScrapeSection siteOptions={siteOptions} />
    </SectionAnchor>
  );
}

export function NetworkTopLevelSection({ forceOpen = false }: { forceOpen?: boolean }) {
  const t = useT();
  const { label } = t.settingsFields.sections.network;
  return (
    <SectionAnchor id="network" label={label} title={label} forceOpen={forceOpen}>
      <NetworkSection />
    </SectionAnchor>
  );
}

export function TranslateTopLevelSection({ forceOpen = false }: { forceOpen?: boolean }) {
  const t = useT();
  const { label } = t.settingsFields.sections.translate;
  return (
    <SectionAnchor id="translate" label={label} title={label} forceOpen={forceOpen}>
      <TranslateSection />
    </SectionAnchor>
  );
}

export function LlmTopLevelSection({ forceOpen = false }: { forceOpen?: boolean }) {
  const t = useT();
  const { label } = t.settingsFields.sections.llm;
  return (
    <SectionAnchor id="llm" label={label} title={label} forceOpen={forceOpen}>
      <LlmSection />
    </SectionAnchor>
  );
}

export function NamingTopLevelSection({ forceOpen = false }: { forceOpen?: boolean }) {
  const t = useT();
  const { label } = t.settingsFields.sections.naming;
  return (
    <SectionAnchor
      id="naming"
      label={label}
      title={label}
      description={t.settings.namingTopics.description}
      forceOpen={forceOpen}
    >
      <NamingSection />
    </SectionAnchor>
  );
}

export function DownloadTopLevelSection({ forceOpen = false }: { forceOpen?: boolean }) {
  const t = useT();
  const { label } = t.settingsFields.sections.download;
  return (
    <SectionAnchor
      id="download"
      label={label}
      title={label}
      description={t.settings.downloadTopics.description}
      forceOpen={forceOpen}
    >
      <DownloadSection />
    </SectionAnchor>
  );
}

export function MediaServerTopLevelSection({ forceOpen = false }: { forceOpen?: boolean }) {
  const t = useT();
  const { label } = t.settingsFields.sections.mediaServer;
  return (
    <SectionAnchor id="mediaServer" label={label} title={label} forceOpen={forceOpen}>
      <MediaServerSection />
    </SectionAnchor>
  );
}

/** Only the server receives downloader callbacks and sends notifications. */
export function AutomationTopLevelSection({ forceOpen = false }: { forceOpen?: boolean }) {
  const t = useT();
  const services = useSettingsServices();
  if (services.settingsTarget !== "server") return null;
  const { label } = t.settingsFields.sections.automation;
  return (
    <SectionAnchor id="automation" label={label} title={label} forceOpen={forceOpen}>
      <AutomationSection />
    </SectionAnchor>
  );
}

/** The window and its shortcuts exist on the desktop only. */
export function SystemTopLevelSection({
  initialUseCustomTitleBar,
  forceOpen = false,
}: {
  initialUseCustomTitleBar: boolean;
  forceOpen?: boolean;
}) {
  const t = useT();
  const services = useSettingsServices();
  if (services.settingsTarget === "server") return null;
  const { label } = t.settingsFields.sections.system;
  return (
    <SectionAnchor id="system" label={label} title={label} forceOpen={forceOpen}>
      <SystemSection initialUseCustomTitleBar={initialUseCustomTitleBar} />
    </SectionAnchor>
  );
}

/** The language belongs to the device, not the profile; a settings search matches only profile fields. */
export function LanguageTopLevelSection({ forceOpen = false }: { forceOpen?: boolean }) {
  const t = useT();
  const search = useSettingsSearch();
  if (search.hasActiveFilters) return null;
  return (
    <SectionAnchor
      id="language"
      label={t.settings.language.title}
      title={t.settings.language.title}
      forceOpen={forceOpen}
    >
      <LanguageSection />
    </SectionAnchor>
  );
}

export function AdvancedTopLevelSection({ siteOptions, forceOpen = false }: SiteOptionsProps) {
  const t = useT();
  const search = useSettingsSearch();
  if (!search.hasVisibleAdvancedEntries) return null;
  return (
    <SectionAnchor
      id="advancedSettings"
      label={t.settings.subsections.advanced}
      title={t.settings.subsections.advanced}
      forceOpen={forceOpen}
    >
      <SettingsSectionModeProvider mode="advanced">
        <AdvancedSection siteOptions={siteOptions} />
      </SettingsSectionModeProvider>
    </SectionAnchor>
  );
}
