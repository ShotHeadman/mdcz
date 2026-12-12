import { type Configuration, NOTIFICATION_CHANNELS, notificationsSchema } from "@mdcz/shared/config";
import { toErrorMessage } from "@mdcz/shared/error";
import { Button, Input } from "@mdcz/ui";
import { Loader2, X } from "lucide-react";
import { useState } from "react";
import { type FieldValues, useFormContext, useWatch } from "react-hook-form";
import { toast } from "sonner";
import {
  BaseField,
  BoolField,
  ChipArrayFieldWrapper,
  NumberField,
  SecretField,
  TextField,
  UrlField,
} from "../../config-form/FieldRenderer";
import { useT } from "../../i18n";
import { useOptionalSettingsSearch } from "../SettingsSearchContext";
import { type SettingsIntegrationServices, useSettingsServices } from "../SettingsServices";
import { SettingHint, SettingTopic, SettingValues } from "../SettingTopic";
import { IntegrationAccessPanel, QbittorrentStatusLine, useIntegrationStatus } from "./IntegrationAccessPanel";

const QBITTORRENT_FIELDS = [
  "automation.qbittorrent.url",
  "automation.qbittorrent.apiKey",
  "automation.qbittorrent.username",
  "automation.qbittorrent.password",
  "automation.qbittorrent.category",
] as const;

const NOTIFICATION_FIELDS = [
  "notifications.channels",
  "notifications.telegramBotToken",
  "notifications.telegramChatId",
  "notifications.barkUrl",
  "notifications.ntfyUrl",
  "notifications.ntfyToken",
] as const;

/** Downloader access, qBittorrent polling and notifications; only the server receives callbacks and sends messages. */
export function AutomationSection() {
  const t = useT();
  const text = t.settings.automationTopics;
  const integrationsText = t.settings.integrations;
  const captions = t.settings.captions;
  const fields = t.settingsFields.fields;
  const label = (key: keyof typeof fields) => fields[key].label;
  const services = useSettingsServices();
  const searching = useOptionalSettingsSearch()?.hasActiveFilters;
  const status = useIntegrationStatus(services.integrations);
  const [channels, dailyDigest] = useWatch({ name: ["notifications.channels", "notifications.dailyDigest"] }) as [
    string[] | undefined,
    boolean | undefined,
  ];
  const showsChannel = (channel: string) => channels?.includes(channel) || searching;

  return (
    <div className="space-y-9">
      {services.adminPassword && (
        <SettingTopic title={t.web.adminPassword}>
          {services.adminPassword}
          <SettingHint>{t.web.adminPasswordDescription}</SettingHint>
        </SettingTopic>
      )}

      {services.integrations && (
        <SettingTopic title={integrationsText.access}>
          <IntegrationAccessPanel
            integrations={services.integrations}
            cloudDriveLastEventAt={status?.cloudDrive.lastEventAt ?? null}
          />
          <SettingHint>{integrationsText.accessDescription}</SettingHint>
        </SettingTopic>
      )}

      <SettingTopic title={text.pathMappings} fields={["automation.pathMappings"]}>
        <PathMappingsField />
      </SettingTopic>

      <SettingTopic title={integrationsText.qbittorrent} fields={QBITTORRENT_FIELDS}>
        <SettingValues hint={fields["automation.qbittorrent.url"].description}>
          <UrlField
            name="automation.qbittorrent.url"
            caption={text.webUiAddress}
            placeholder="http://qbittorrent:8080"
            description={null}
          />
        </SettingValues>
        <SecretField name="automation.qbittorrent.apiKey" caption={captions.apiKey} />
        <SettingValues hint={fields["automation.qbittorrent.username"].description}>
          <TextField name="automation.qbittorrent.username" caption={captions.username} description={null} />
          <SecretField name="automation.qbittorrent.password" caption={captions.password} />
        </SettingValues>
        <SettingValues hint={fields["automation.qbittorrent.category"].description}>
          <TextField
            name="automation.qbittorrent.category"
            caption={label("automation.qbittorrent.category")}
            description={null}
          />
        </SettingValues>
        <SettingHint>{integrationsText.qbittorrentDescription}</SettingHint>
        {status && !searching && <QbittorrentStatusLine status={status.qbittorrent} />}
      </SettingTopic>

      <SettingTopic title={text.webhook} fields={["notifications.webhookUrl", "notifications.webhookSecret"]}>
        <UrlField name="notifications.webhookUrl" caption={captions.address} />
        <SettingValues hint={fields["notifications.webhookSecret"].description}>
          <SecretField name="notifications.webhookSecret" caption={captions.secret} description={null} />
        </SettingValues>
      </SettingTopic>

      <SettingTopic title={integrationsText.notifications} fields={NOTIFICATION_FIELDS}>
        <SettingValues hint={fields["notifications.channels"].description}>
          <ChipArrayFieldWrapper
            name="notifications.channels"
            caption={label("notifications.channels")}
            description={null}
            options={NOTIFICATION_CHANNELS.map((value) => ({ value, label: t.settings.notificationChannels[value] }))}
          />
        </SettingValues>
        {showsChannel("telegram") && (
          <>
            <SecretField name="notifications.telegramBotToken" caption={label("notifications.telegramBotToken")} />
            <SettingValues>
              <TextField name="notifications.telegramChatId" caption={label("notifications.telegramChatId")} />
            </SettingValues>
          </>
        )}
        {showsChannel("bark") && (
          <UrlField
            name="notifications.barkUrl"
            caption={label("notifications.barkUrl")}
            placeholder="https://api.day.app/..."
          />
        )}
        {showsChannel("ntfy") && (
          <>
            <UrlField
              name="notifications.ntfyUrl"
              caption={label("notifications.ntfyUrl")}
              placeholder="https://ntfy.sh/..."
            />
            <SettingValues>
              <SecretField name="notifications.ntfyToken" caption={label("notifications.ntfyToken")} />
            </SettingValues>
          </>
        )}
        {services.integrations && !searching && <SendTestNotificationButton integrations={services.integrations} />}
      </SettingTopic>

      <SettingTopic
        title={label("notifications.dailyDigest")}
        fields={["notifications.dailyDigest", "notifications.digestHour"]}
      >
        <BoolField name="notifications.dailyDigest" />
        {(dailyDigest || searching) && (
          <NumberField
            name="notifications.digestHour"
            min={0}
            max={23}
            before={text.digestHour.before}
            after={text.digestHour.after}
          />
        )}
      </SettingTopic>
    </div>
  );
}

function SendTestNotificationButton({ integrations }: { integrations: SettingsIntegrationServices }) {
  const t = useT();
  const form = useFormContext<FieldValues>();
  const [testing, setTesting] = useState(false);

  const handleTest = async () => {
    const settings = Object.fromEntries(
      Object.keys(notificationsSchema.shape).map((key) => [key, form.getValues(`notifications.${key}`)]),
    ) as Configuration["notifications"];
    setTesting(true);
    try {
      await integrations.testNotification(settings);
      toast.success(t.settings.integrations.testSent, { id: "notification-test" });
    } catch (error) {
      toast.error(t.settings.testFailed(toErrorMessage(error)), { id: "notification-test" });
    } finally {
      setTesting(false);
    }
  };

  return (
    <Button type="button" variant="outline" size="sm" className="h-7 text-xs" disabled={testing} onClick={handleTest}>
      {testing ? (
        <>
          <Loader2 className="mr-1 h-3 w-3 animate-spin" /> {t.settings.integrations.sendingTest}
        </>
      ) : (
        t.settings.integrations.sendTest
      )}
    </Button>
  );
}

function PathMappingsField() {
  const t = useT();
  return (
    <BaseField name="automation.pathMappings" commitMode="debounce">
      {(field) => {
        const mappings = Array.isArray(field.value) ? (field.value as Array<{ from: string; to: string }>) : [];
        const update = (next: Array<{ from: string; to: string }>) => field.onChange(next);
        return (
          <div className="w-full space-y-2">
            {mappings.map((mapping, index) => (
              <div key={index} className="flex items-center gap-2">
                <Input
                  className="h-8 bg-background/50 text-sm"
                  aria-label={t.settings.pathMappings.from}
                  placeholder={t.settings.pathMappings.fromPlaceholder}
                  value={mapping.from}
                  onChange={(event) =>
                    update(mappings.map((row, at) => (at === index ? { ...row, from: event.target.value } : row)))
                  }
                />
                <span className="text-muted-foreground">→</span>
                <Input
                  className="h-8 bg-background/50 text-sm"
                  aria-label={t.settings.pathMappings.to}
                  placeholder={t.settings.pathMappings.toPlaceholder}
                  value={mapping.to}
                  onChange={(event) =>
                    update(mappings.map((row, at) => (at === index ? { ...row, to: event.target.value } : row)))
                  }
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t.settings.pathMappings.remove}
                  onClick={() => update(mappings.filter((_row, at) => at !== index))}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => update([...mappings, { from: "", to: "" }])}
            >
              {t.settings.pathMappings.add}
            </Button>
          </div>
        );
      }}
    </BaseField>
  );
}
