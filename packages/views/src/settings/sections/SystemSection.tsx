import { Button } from "@mdcz/ui";
import { Loader2, RotateCcw } from "lucide-react";
import { useState } from "react";
import { useWatch } from "react-hook-form";
import { toast } from "sonner";
import { CheckboxField, ShortcutField } from "../../config-form/FieldRenderer";
import { useT } from "../../i18n";
import { useSettingsInFlightSaves, useSettingsServices } from "../SettingsServices";
import { SettingTopic, SettingValues } from "../SettingTopic";

const WINDOW_FIELDS = [
  "ui.showLogsPanel",
  "ui.useCustomTitleBar",
  "ui.hideMenu",
  "ui.hideWindowButtons",
  "ui.hideDock",
] as const;

const SHORTCUT_FIELDS = [
  "shortcuts.startOrStopScrape",
  "shortcuts.retryScrape",
  "shortcuts.openFolder",
  "shortcuts.editNfo",
  "shortcuts.playVideo",
] as const;

/** The desktop window and its shortcuts. */
export function SystemSection({ initialUseCustomTitleBar }: { initialUseCustomTitleBar: boolean }) {
  const t = useT();
  const text = t.settings.systemTopics;
  const fields = t.settingsFields.fields;
  const useCustomTitleBar = useWatch({ name: "ui.useCustomTitleBar" }) as boolean | undefined;

  return (
    <div className="space-y-9">
      <SettingTopic title={text.window} fields={WINDOW_FIELDS}>
        <CheckboxField name="ui.showLogsPanel" />
        <CheckboxField name="ui.useCustomTitleBar" />
        {Boolean(useCustomTitleBar ?? true) !== initialUseCustomTitleBar && <RelaunchButton />}
        <CheckboxField name="ui.hideMenu" />
        <CheckboxField name="ui.hideWindowButtons" />
        <CheckboxField name="ui.hideDock" />
      </SettingTopic>

      <SettingTopic title={text.tray} fields={["ui.closeToTray", "ui.startMinimizedToTray"]}>
        <CheckboxField name="ui.closeToTray" />
        <CheckboxField name="ui.startMinimizedToTray" />
      </SettingTopic>

      <SettingTopic title={text.shortcuts} fields={SHORTCUT_FIELDS}>
        <SettingValues>
          {SHORTCUT_FIELDS.map((name) => (
            <ShortcutField key={name} name={name} caption={fields[name].label} description={null} />
          ))}
        </SettingValues>
      </SettingTopic>
    </div>
  );
}

/** The title bar only changes when the window is created again; it waits for the switch to be saved. */
function RelaunchButton() {
  const t = useT();
  const services = useSettingsServices();
  const inFlightSaves = useSettingsInFlightSaves();
  const [relaunching, setRelaunching] = useState(false);

  const handleRelaunch = async () => {
    setRelaunching(true);
    try {
      await services.relaunchApp();
    } catch (error) {
      setRelaunching(false);
      toast.error(t.settings.relaunchFailed(error instanceof Error ? error.message : t.common.unknownError), {
        id: "relaunch",
      });
    }
  };

  return (
    <div className="pl-7">
      <Button
        type="button"
        size="sm"
        className="h-7 text-xs"
        disabled={inFlightSaves > 0 || relaunching}
        onClick={handleRelaunch}
      >
        {relaunching ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />}
        {t.settings.relaunchApp}
      </Button>
    </div>
  );
}
