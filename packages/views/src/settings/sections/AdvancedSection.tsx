import { NumberField } from "../../config-form/FieldRenderer";
import { useT } from "../../i18n";
import { AggregationPriorityEditorField } from "../AggregationPriorityEditorField";
import { SettingTopic, SettingValues } from "../SettingTopic";
import { AGGREGATION_PRIORITY_KEYS } from "../settingsRegistry";

/** Settings most people never need; shown on request and rendered in advanced mode. */
export function AdvancedSection({ siteOptions }: { siteOptions: string[] }) {
  const t = useT();
  const text = t.settings.advancedTopics;
  const fields = t.settingsFields.fields;
  const milliseconds = t.settings.units.milliseconds;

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
            min={5000}
            max={120000}
            step={1000}
            caption={text.perSiteTimeout}
            unit={milliseconds}
            description={null}
          />
          <NumberField
            name="aggregation.globalTimeoutMs"
            min={10000}
            max={300000}
            step={1000}
            caption={text.globalTimeout}
            unit={milliseconds}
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

      <SettingTopic title={text.sceneDownload} fields={["download.sceneImageConcurrency"]}>
        <SettingValues hint={fields["download.sceneImageConcurrency"].description}>
          <NumberField
            name="download.sceneImageConcurrency"
            min={1}
            max={20}
            caption={text.concurrency}
            description={null}
          />
        </SettingValues>
      </SettingTopic>
    </div>
  );
}
