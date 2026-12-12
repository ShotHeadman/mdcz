import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@mdcz/ui";
import { LOCALE_NAMES, LOCALES, type Locale, useLocaleStore, useT } from "../../i18n";
import { SettingTopic, SettingValues } from "../SettingTopic";

/** The language belongs to the device rather than the profile, so it is no form field. */
export function LanguageSection() {
  const t = useT();
  const { locale, setLocale } = useLocaleStore();

  return (
    <SettingTopic title={t.settings.language.label}>
      <SettingValues hint={t.settings.language.description}>
        <Select value={locale} onValueChange={(next) => setLocale(next as Locale)}>
          <SelectTrigger
            aria-label={t.settings.language.label}
            className="h-8 w-full bg-background/50 text-sm data-[size=default]:h-8"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LOCALES.map((value) => (
              <SelectItem key={value} value={value}>
                {LOCALE_NAMES[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingValues>
    </SettingTopic>
  );
}
