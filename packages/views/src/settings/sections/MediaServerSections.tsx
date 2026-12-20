import { ACTOR_IMAGE_SOURCE_OPTIONS, ACTOR_OVERVIEW_SOURCE_OPTIONS } from "@mdcz/shared/actorSource";
import { UI_LOCALES } from "@mdcz/shared/enums";
import { toErrorMessage } from "@mdcz/shared/error";
import { Button } from "@mdcz/ui";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { type FieldValues, useFormContext, useWatch } from "react-hook-form";
import { toast } from "sonner";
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
import { useSettingsServices } from "../SettingsServices";
import { SettingHint, SettingTopic, SettingValues } from "../SettingTopic";
import type { FieldKey } from "../settingsRegistry";

const SERVERS = [
  {
    key: "jellyfin",
    title: "Jellyfin",
    connection: ["jellyfin.url", "jellyfin.apiKey", "jellyfin.userId"],
    useProxy: "jellyfin.useProxy",
    options: ["jellyfin.useProxy", "jellyfin.lockOverviewAfterSync", "jellyfin.notifyAfterPublish"],
  },
  {
    key: "emby",
    title: "Emby",
    connection: ["emby.url", "emby.apiKey", "emby.userId"],
    useProxy: "emby.useProxy",
    options: ["emby.useProxy", "emby.notifyAfterPublish"],
  },
] as const satisfies ReadonlyArray<{
  key: "jellyfin" | "emby";
  title: string;
  connection: readonly [FieldKey, FieldKey, FieldKey];
  useProxy: FieldKey;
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
  const fields = t.settingsFields.fields;
  const searching = useOptionalSettingsSearch()?.hasActiveFilters;
  const imageSources = useWatch({ name: "personSync.personImageSources" }) as string[] | undefined;

  return (
    <div className="space-y-9">
      {SERVERS.map((server) => (
        <MediaServerTopic key={server.key} server={server} />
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

function MediaServerTopic({ server }: { server: (typeof SERVERS)[number] }) {
  const t = useT();
  const text = t.settings.mediaServerTopics;
  const captions = t.settings.captions;
  const fields = t.settingsFields.fields;
  const searching = useOptionalSettingsSearch()?.hasActiveFilters;
  const [urlKey, apiKeyKey, userIdKey] = server.connection;
  const [url, apiKey] = useWatch({ name: [urlKey, apiKeyKey] }) as [string | undefined, string | undefined];
  const configured = Boolean(url?.trim() && apiKey?.trim());

  return (
    <SettingTopic title={server.title} fields={[urlKey, apiKeyKey, userIdKey, ...server.options]}>
      <SettingValues>
        <UrlField name={urlKey} caption={text.serverAddress} />
        <SecretField name={apiKeyKey} caption={captions.apiKey} />
      </SettingValues>
      {(configured || searching) && (
        <>
          <SettingValues hint={fields[userIdKey].description}>
            <TextField name={userIdKey} caption={captions.userId} description={null} />
          </SettingValues>
          {server.options.map((option) => (
            <CheckboxField key={option} name={option} />
          ))}
          {!searching && <TestMediaServerButton server={server} />}
        </>
      )}
    </SettingTopic>
  );
}

/** Tests Jellyfin or Emby connectivity using the form's current values, saved or not. */
function TestMediaServerButton({ server }: { server: (typeof SERVERS)[number] }) {
  const t = useT();
  const services = useSettingsServices();
  const form = useFormContext<FieldValues>();
  const [testing, setTesting] = useState(false);

  if (!services.testMediaServer) return null;

  const [urlKey, apiKeyKey, userIdKey] = server.connection;
  const handleTest = async () => {
    const id = `media-server-test-${server.key}`;
    setTesting(true);
    try {
      const result = await services.testMediaServer?.({
        server: server.key,
        url: String(form.getValues(urlKey) ?? "").trim(),
        apiKey: String(form.getValues(apiKeyKey) ?? "").trim(),
        userId: String(form.getValues(userIdKey) ?? "").trim(),
        useProxy: Boolean(form.getValues(server.useProxy)),
      });
      if (!result) return;
      if (result.ok) {
        toast.success(t.settings.mediaServerTest.ok(result.serverName, result.version), { id });
      } else {
        toast.error(
          result.error ? `${t.settings.mediaServerTest.failed}: ${result.error}` : t.settings.mediaServerTest.failed,
          { id },
        );
      }
    } catch (error) {
      toast.error(t.settings.testFailed(toErrorMessage(error, t.common.unknownError)), { id });
    } finally {
      setTesting(false);
    }
  };

  return (
    <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={handleTest} disabled={testing}>
      {testing ? (
        <>
          <Loader2 className="mr-1 h-3 w-3 animate-spin" /> {t.settings.testingConnection}
        </>
      ) : (
        t.settings.testConnection
      )}
    </Button>
  );
}
