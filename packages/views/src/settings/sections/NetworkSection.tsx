import { OFFICIAL_SITE_URLS } from "@mdcz/shared/config";
import { Website } from "@mdcz/shared/enums";
import { useWatch } from "react-hook-form";
import { CookieFieldWrapper, NumberField, SegmentedField, TextField, UrlField } from "../../config-form/FieldRenderer";
import { useT } from "../../i18n";
import { useOptionalSettingsSearch } from "../SettingsSearchContext";
import { SettingTopic, SettingValues } from "../SettingTopic";
import { SiteConnectivityPill } from "../SiteConnectivityPill";

const MIRRORED_SITES = [
  { site: Website.JAVDB, title: "JavDB", url: "network.javdbUrl", cookie: "network.javdbCookie" },
  { site: Website.JAVBUS, title: "JavBus", url: "network.javbusUrl", cookie: "network.javbusCookie" },
] as const;

export function NetworkSection() {
  const t = useT();
  const text = t.settings.networkTopics;
  const captions = t.settings.captions;
  const fields = t.settingsFields.fields;
  const searching = useOptionalSettingsSearch()?.hasActiveFilters;
  const proxyType = useWatch({ name: "network.proxyType" });

  return (
    <div className="space-y-9">
      <SettingTopic title={text.proxy} fields={["network.proxyType", "network.proxy"]}>
        <SegmentedField
          name="network.proxyType"
          options={Object.entries(t.settings.options.proxyType).map(([value, label]) => ({ value, label }))}
        />
        {(proxyType !== "none" || searching) && (
          <SettingValues>
            <TextField name="network.proxy" caption={fields["network.proxy"].label} />
          </SettingValues>
        )}
      </SettingTopic>

      <SettingTopic title={text.requests} fields={["network.timeout", "network.retryCount"]}>
        <SettingValues>
          <NumberField
            name="network.timeout"
            min={1}
            max={300}
            caption={text.timeout}
            unit={t.settings.units.seconds}
          />
          <NumberField
            name="network.retryCount"
            min={0}
            max={10}
            caption={fields["network.retryCount"].label}
            unit={t.settings.units.times}
          />
        </SettingValues>
      </SettingTopic>

      {MIRRORED_SITES.map(({ site, title, url, cookie }) => (
        <SettingTopic key={site} title={title} fields={[url, cookie]}>
          <SettingValues hint={fields[url].description}>
            <UrlField
              name={url}
              caption={captions.address}
              placeholder={OFFICIAL_SITE_URLS[site]}
              description={null}
              labelAddon={<SiteConnectivityPill site={site} />}
              className="w-auto min-w-0 flex-1"
            />
          </SettingValues>
          <CookieFieldWrapper name={cookie} caption={captions.cookie} />
        </SettingTopic>
      ))}

      <SettingTopic title="Fantia" fields={["network.fantiaCookie"]}>
        <CookieFieldWrapper name="network.fantiaCookie" caption={captions.cookie} />
      </SettingTopic>
    </div>
  );
}
