import { ACTOR_IMAGE_SOURCE_OPTIONS, ACTOR_OVERVIEW_SOURCE_OPTIONS } from "@mdcz/shared/actorSource";
import { UI_LOCALES } from "@mdcz/shared/enums";
import { useWatch } from "react-hook-form";
import {
  CheckboxField,
  OrderedListFieldWrapper,
  PathFieldWrapper,
  SecretField,
  SegmentedField,
  TextField,
  UrlField,
} from "../../config-form/FieldRenderer";
import { useT } from "../../i18n";
import { useOptionalSettingsSearch } from "../SettingsSearchContext";
import { SettingHint, SettingTopic, SettingValues } from "../SettingTopic";
import type { FieldKey } from "../settingsRegistry";

const SERVERS = [
  {
    title: "Jellyfin",
    connection: ["jellyfin.url", "jellyfin.apiKey", "jellyfin.userId"],
    options: ["jellyfin.useProxy", "jellyfin.lockOverviewAfterSync", "jellyfin.notifyAfterPublish"],
  },
  {
    title: "Emby",
    connection: ["emby.url", "emby.apiKey", "emby.userId"],
    options: ["emby.useProxy", "emby.notifyAfterPublish"],
  },
] as const satisfies ReadonlyArray<{
  title: string;
  connection: readonly [FieldKey, FieldKey, FieldKey];
  options: readonly FieldKey[];
}>;

const PERSON_FIELDS = [
  "personSync.personOverviewSources",
  "personSync.personImageSources",
  "paths.actorPhotoFolder",
  "personSync.downloadActorPhotos",
  "personSync.syncAfterPublish",
  "personSync.bioLabelLanguage",
] as const;

export function MediaServerSection() {
  const t = useT();
  const text = t.settings.mediaServerTopics;
  const captions = t.settings.captions;
  const fields = t.settingsFields.fields;
  const searching = useOptionalSettingsSearch()?.hasActiveFilters;
  const imageSources = useWatch({ name: "personSync.personImageSources" }) as string[] | undefined;

  return (
    <div className="space-y-9">
      {SERVERS.map(({ title, connection: [url, apiKey, userId], options }) => (
        <SettingTopic key={title} title={title} fields={[url, apiKey, userId, ...options]}>
          <SettingValues>
            <UrlField name={url} caption={text.serverAddress} />
            <SecretField name={apiKey} caption={captions.apiKey} />
          </SettingValues>
          <SettingValues hint={fields[userId].description}>
            <TextField name={userId} caption={captions.userId} description={null} />
          </SettingValues>
          {options.map((option) => (
            <CheckboxField key={option} name={option} />
          ))}
        </SettingTopic>
      ))}

      <SettingTopic title={text.persons} fields={PERSON_FIELDS}>
        <SettingValues>
          <OrderedListFieldWrapper
            name="personSync.personOverviewSources"
            caption={fields["personSync.personOverviewSources"].label}
            options={ACTOR_OVERVIEW_SOURCE_OPTIONS.map((value) => ({
              value,
              label: t.settings.options.actorSource[value],
            }))}
          />
          <OrderedListFieldWrapper
            name="personSync.personImageSources"
            caption={fields["personSync.personImageSources"].label}
            options={ACTOR_IMAGE_SOURCE_OPTIONS.map((value) => ({
              value,
              label: t.settings.options.actorSource[value],
            }))}
          />
        </SettingValues>
        {(imageSources?.includes("local") || searching) && (
          <PathFieldWrapper
            name="paths.actorPhotoFolder"
            caption={fields["paths.actorPhotoFolder"].label}
            isDirectory
          />
        )}
        <CheckboxField name="personSync.downloadActorPhotos" />
        <CheckboxField name="personSync.syncAfterPublish" />
        <SegmentedField
          name="personSync.bioLabelLanguage"
          caption={fields["personSync.bioLabelLanguage"].label}
          options={UI_LOCALES.map((value) => ({ value, label: t.settings.options.bioLabelLanguage[value] }))}
        />
        <SettingHint>{text.personsHint}</SettingHint>
      </SettingTopic>
    </div>
  );
}
