import {
  CheckboxField,
  ChipArrayFieldWrapper,
  NumberField,
  PathArrayFieldWrapper,
} from "../../config-form/FieldRenderer";
import { useT } from "../../i18n";
import { SettingTopic, SettingValues } from "../SettingTopic";
import { SitePriorityEditorField } from "../SitePriorityEditorField";

// The same versions, in the same order, as the suffixes under 命名规则.
const MARKER_KEYS = {
  subtitle: "scrape.filenameSubtitleTokens",
  umr: "scrape.filenameUmrTokens",
  leak: "scrape.filenameLeakTokens",
  uncensored: "scrape.filenameUncensoredTokens",
} as const;

export function ScrapeSection({ siteOptions }: { siteOptions: string[] }) {
  const t = useT();
  const text = t.settings.scrapeTopics;
  const units = t.settings.units;

  return (
    <div className="space-y-9">
      <SettingTopic title={text.sites} fields={["scrape.sites"]}>
        <SitePriorityEditorField options={siteOptions} />
      </SettingTopic>

      <SettingTopic
        title={text.pacing}
        fields={["scrape.threadNumber", "scrape.javdbDelaySeconds", "scrape.restAfterCount", "scrape.restDuration"]}
      >
        <SettingValues>
          <NumberField name="scrape.threadNumber" min={1} max={128} caption={text.threads} />
          <NumberField
            name="scrape.javdbDelaySeconds"
            min={0}
            max={120}
            caption={text.javdbDelay}
            unit={units.seconds}
          />
          <NumberField name="scrape.restAfterCount" min={1} max={500} caption={text.restAfter} unit={units.items} />
          <NumberField name="scrape.restDuration" min={0} caption={text.restDuration} unit={units.seconds} />
        </SettingValues>
      </SettingTopic>

      <SettingTopic
        title={text.scanExclusions}
        fields={["paths.defaultScanExcludeDirs", "scrape.filenameBlacklistTokens", "scrape.minVideoSizeMb"]}
      >
        <PathArrayFieldWrapper name="paths.defaultScanExcludeDirs" caption={text.excludeDirs} />
        <ChipArrayFieldWrapper name="scrape.filenameBlacklistTokens" caption={text.blacklist} />
        <SettingValues hint={t.settingsFields.fields["scrape.minVideoSizeMb"].description}>
          <NumberField
            name="scrape.minVideoSizeMb"
            min={0}
            max={10240}
            caption={text.minVideoSize}
            unit="MB"
            description={null}
          />
        </SettingValues>
      </SettingTopic>

      <SettingTopic title={text.numberDetection} fields={["scrape.filenameIgnoreTokens", "scrape.aiNumberFallback"]}>
        <ChipArrayFieldWrapper name="scrape.filenameIgnoreTokens" caption={text.ignoreWords} />
        <CheckboxField name="scrape.aiNumberFallback" />
      </SettingTopic>

      <SettingTopic title={text.markers} fields={Object.values(MARKER_KEYS)}>
        <SettingValues hint={text.markersHint}>
          {(Object.keys(MARKER_KEYS) as Array<keyof typeof MARKER_KEYS>).map((version) => (
            <ChipArrayFieldWrapper
              key={version}
              name={MARKER_KEYS[version]}
              caption={t.domain.posterBadgeConditions[version]}
            />
          ))}
        </SettingValues>
      </SettingTopic>
    </div>
  );
}
