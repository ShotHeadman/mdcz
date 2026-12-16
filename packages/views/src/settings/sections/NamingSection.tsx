import { CheckboxField, EnumField, NumberField, TextField } from "../../config-form/FieldRenderer";
import { useT } from "../../i18n";
import { NamingTemplateHelp } from "../NamingTemplateHelp";
import { SettingHint, SettingTopic, SettingValues } from "../SettingTopic";

const VERSION_SUFFIX_KEYS = {
  subtitle: "naming.cnwordStyle",
  umr: "naming.umrStyle",
  leak: "naming.leakStyle",
  uncensored: "naming.uncensoredStyle",
  censored: "naming.censoredStyle",
} as const;

export function NamingSection() {
  const t = useT();
  const text = t.settings.namingTopics;

  return (
    <div className="space-y-9">
      <SettingTopic
        title={text.title}
        fields={["naming.nfoTitleTemplate", "titleRepair.enabled", "titleRepair.stripTrailingActors"]}
      >
        <TextField
          name="naming.nfoTitleTemplate"
          labelAddon={<NamingTemplateHelp kind="nfoTitle" />}
          className="w-auto min-w-0 flex-1"
        />
        <CheckboxField name="titleRepair.enabled" />
        <CheckboxField name="titleRepair.stripTrailingActors" />
      </SettingTopic>

      <SettingTopic
        title={text.actors}
        fields={["naming.actorNameMax", "naming.actorNameMore", "naming.actorFallbackToStudio"]}
      >
        <div className="space-y-1">
          <div className="flex flex-wrap gap-x-2.5">
            <NumberField
              name="naming.actorNameMax"
              min={1}
              max={20}
              description={null}
              before={text.actorMax.before}
              after={text.actorMax.after}
            />
            <TextField name="naming.actorNameMore" description={null} before={text.actorMore} className="w-28" />
          </div>
          <SettingHint>{text.actorHint}</SettingHint>
        </div>
        <CheckboxField name="naming.actorFallbackToStudio" />
      </SettingTopic>

      <SettingTopic title={text.releaseDate} fields={["naming.releaseRule"]}>
        <SettingValues hint={t.settingsFields.fields["naming.releaseRule"].description}>
          <TextField name="naming.releaseRule" description={null} />
        </SettingValues>
      </SettingTopic>

      <SettingTopic title={text.parts} fields={["naming.partStyle"]}>
        <SettingValues hint={t.settingsFields.fields["naming.partStyle"].description}>
          <EnumField
            name="naming.partStyle"
            options={Object.entries(t.settings.options.partStyle).map(([value, label]) => ({ value, label }))}
            description={null}
          />
        </SettingValues>
      </SettingTopic>

      <SettingTopic title={text.length} fields={["naming.folderNameMax", "naming.fileNameMax"]}>
        <SettingValues hint={text.lengthHint}>
          <NumberField
            name="naming.folderNameMax"
            min={10}
            max={255}
            description={null}
            caption={text.folderLength}
            unit={t.settings.units.characters}
          />
          <NumberField
            name="naming.fileNameMax"
            min={10}
            max={255}
            description={null}
            caption={text.fileLength}
            unit={t.settings.units.characters}
          />
        </SettingValues>
      </SettingTopic>

      <SettingTopic title={text.versionSuffix} fields={Object.values(VERSION_SUFFIX_KEYS)}>
        <SettingValues hint={text.versionSuffixHint}>
          {(Object.keys(VERSION_SUFFIX_KEYS) as Array<keyof typeof VERSION_SUFFIX_KEYS>).map((version) => (
            <TextField
              key={version}
              name={VERSION_SUFFIX_KEYS[version]}
              description={null}
              caption={t.domain.posterBadgeConditions[version]}
              placeholder={text.suffixPlaceholder}
            />
          ))}
        </SettingValues>
      </SettingTopic>
    </div>
  );
}
