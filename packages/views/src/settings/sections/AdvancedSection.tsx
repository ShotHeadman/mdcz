import { NumberField, TextField } from "../../config-form/FieldRenderer";
import { useT } from "../../i18n";
import { AggregationPriorityEditorField } from "../AggregationPriorityEditorField";
import { SettingTopic, SettingValues } from "../SettingTopic";
import { AGGREGATION_PRIORITY_KEYS } from "../settingsRegistry";

/** Settings most people never need; shown on request and rendered in advanced mode. */
export function AdvancedSection({ siteOptions }: { siteOptions: string[] }) {
  const t = useT();
  const text = t.settings.advancedTopics;
  const scrapeText = t.settings.scrapeTopics;
  const namingText = t.settings.namingTopics;
  const fields = t.settingsFields.fields;
  const units = t.settings.units;

  return (
    <div className="space-y-9">
      <SettingTopic title={text.sources} fields={AGGREGATION_PRIORITY_KEYS}>
        <SettingValues>
          {AGGREGATION_PRIORITY_KEYS.map((key) => (
            <AggregationPriorityEditorField
              key={key}
              name={key}
              options={siteOptions}
              caption={
                text.sourceNames[key.slice("aggregation.fieldPriorities.".length) as keyof typeof text.sourceNames]
              }
            />
          ))}
        </SettingValues>
      </SettingTopic>

      <SettingTopic
        title={text.aggregation}
        fields={["aggregation.maxParallelCrawlers", "aggregation.perCrawlerTimeoutMs", "aggregation.globalTimeoutMs"]}
      >
        <SettingValues hint={fields["aggregation.globalTimeoutMs"].description}>
          <NumberField
            name="aggregation.maxParallelCrawlers"
            min={1}
            max={10}
            caption={text.parallel}
            description={null}
          />
          <NumberField
            name="aggregation.perCrawlerTimeoutMs"
            min={5}
            max={120}
            step={1}
            scale={1000}
            caption={text.perSiteTimeout}
            unit={units.seconds}
            description={null}
          />
          <NumberField
            name="aggregation.globalTimeoutMs"
            min={10}
            max={300}
            step={1}
            scale={1000}
            caption={text.globalTimeout}
            unit={units.seconds}
            description={null}
          />
        </SettingValues>
      </SettingTopic>

      <SettingTopic
        title={text.pacing}
        fields={["scrape.javdbDelaySeconds", "scrape.restAfterCount", "scrape.restDuration"]}
      >
        <SettingValues>
          <NumberField
            name="scrape.javdbDelaySeconds"
            min={0}
            max={120}
            caption={scrapeText.javdbDelay}
            unit={units.seconds}
          />
          <NumberField
            name="scrape.restAfterCount"
            min={1}
            max={500}
            caption={scrapeText.restAfter}
            unit={units.items}
          />
          <NumberField name="scrape.restDuration" min={0} caption={scrapeText.restDuration} unit={units.seconds} />
        </SettingValues>
      </SettingTopic>

      <SettingTopic title={text.naming} fields={["naming.releaseRule", "naming.censoredStyle"]}>
        <SettingValues hint={fields["naming.releaseRule"].description}>
          <TextField name="naming.releaseRule" caption={namingText.releaseDate} description={null} />
          <TextField
            name="naming.censoredStyle"
            caption={t.domain.posterBadgeConditions.censored}
            placeholder={namingText.suffixPlaceholder}
            description={null}
          />
        </SettingValues>
      </SettingTopic>

      <SettingTopic
        title={text.limits}
        fields={[
          "aggregation.behavior.maxSceneImages",
          "aggregation.behavior.maxActors",
          "aggregation.behavior.maxGenres",
        ]}
      >
        <SettingValues>
          <NumberField
            name="aggregation.behavior.maxSceneImages"
            min={0}
            max={100}
            caption={text.sceneImages}
            description={null}
          />
          <NumberField
            name="aggregation.behavior.maxActors"
            min={1}
            max={100}
            caption={text.actors}
            description={null}
          />
          <NumberField
            name="aggregation.behavior.maxGenres"
            min={1}
            max={100}
            caption={text.genres}
            description={null}
          />
        </SettingValues>
      </SettingTopic>
    </div>
  );
}
