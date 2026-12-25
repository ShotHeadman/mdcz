import { type LlmSettings, TRANSLATION_FIELD_OPTIONS } from "@mdcz/shared/config";
import { TRANSLATION_TARGET_OPTIONS } from "@mdcz/shared/enums";
import { Button } from "@mdcz/ui";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { type FieldValues, useFormContext, useWatch } from "react-hook-form";
import { toast } from "sonner";
import {
  BoolField,
  ChipArrayFieldWrapper,
  EnumField,
  PromptFieldWrapper,
  SecretField,
  TextField,
} from "../../config-form/FieldRenderer";
import { useT } from "../../i18n";
import { useOptionalSettingsSearch } from "../SettingsSearchContext";
import { useSettingsServices } from "../SettingsServices";
import { SettingTopic, SettingValues } from "../SettingTopic";

const ENGINE_FIELDS = [
  "translate.engine",
  "translate.deeplApiKey",
  "translate.baiduService",
  "translate.baiduAppId",
  "translate.baiduSecretKey",
  "translate.baiduApiKey",
  "translate.llmInstructions",
] as const;

export function TranslateSection() {
  const t = useT();
  const text = t.settings.translateTopics;
  const captions = t.settings.captions;
  const fields = t.settingsFields.fields;
  const searching = useOptionalSettingsSearch()?.hasActiveFilters;
  const [enabled, engine, baiduService] = useWatch({
    name: ["translate.enableTranslation", "translate.engine", "translate.baiduService"],
  }) as [boolean | undefined, string | undefined, string | undefined];
  const shows = (choice: string) => engine === choice || searching;

  return (
    <div className="space-y-9">
      <SettingTopic title={text.translation} fields={["translate.enableTranslation"]}>
        <BoolField name="translate.enableTranslation" />
      </SettingTopic>

      {(enabled || searching) && (
        <>
          <SettingTopic title={text.engine} fields={ENGINE_FIELDS}>
            <SettingValues>
              <EnumField
                name="translate.engine"
                options={Object.entries(t.settings.options.translateEngine).map(([value, label]) => ({ value, label }))}
              />
            </SettingValues>
            {shows("deepl") && <SecretField name="translate.deeplApiKey" caption={captions.apiKey} />}
            {shows("baidu") && (
              <>
                <SettingValues hint={fields["translate.baiduService"].description}>
                  <EnumField
                    name="translate.baiduService"
                    caption={text.service}
                    description={null}
                    options={Object.entries(t.settings.options.baiduService).map(([value, label]) => ({
                      value,
                      label,
                    }))}
                  />
                </SettingValues>
                <SettingValues hint={text.baiduKeysHint[baiduService === "llm" ? "llm" : "general"]}>
                  <TextField name="translate.baiduAppId" caption={text.appId} description={null} />
                  {(baiduService !== "llm" || searching) && (
                    <SecretField name="translate.baiduSecretKey" caption={captions.secret} description={null} />
                  )}
                  {(baiduService === "llm" || searching) && (
                    <SecretField name="translate.baiduApiKey" caption={captions.apiKey} description={null} />
                  )}
                </SettingValues>
              </>
            )}
            {shows("openai") && <PromptFieldWrapper name="translate.llmInstructions" caption={text.instructions} />}
            <VerifyTranslationButton />
          </SettingTopic>

          <SettingTopic title={text.scope} fields={["translate.fields", "translate.targetLanguage"]}>
            <SettingValues>
              <ChipArrayFieldWrapper
                name="translate.fields"
                caption={fields["translate.fields"].label}
                options={TRANSLATION_FIELD_OPTIONS.map((value) => ({
                  value,
                  label: t.settings.translateFields[value],
                }))}
              />
              <EnumField
                name="translate.targetLanguage"
                caption={fields["translate.targetLanguage"].label}
                options={[...TRANSLATION_TARGET_OPTIONS]}
              />
            </SettingValues>
          </SettingTopic>
        </>
      )}
    </div>
  );
}

/** Translates a sample with the settings as they stand in the form, saved or not. */
function VerifyTranslationButton() {
  const t = useT();
  const services = useSettingsServices();
  const form = useFormContext<FieldValues>();
  const [testing, setTesting] = useState(false);

  const handleTest = async () => {
    const input = {
      engine: form.getValues("translate.engine"),
      targetLanguage: form.getValues("translate.targetLanguage"),
      deeplApiKey: String(form.getValues("translate.deeplApiKey") ?? ""),
      baiduService: form.getValues("translate.baiduService") ?? "general",
      baiduAppId: String(form.getValues("translate.baiduAppId") ?? ""),
      baiduSecretKey: String(form.getValues("translate.baiduSecretKey") ?? ""),
      baiduApiKey: String(form.getValues("translate.baiduApiKey") ?? ""),
      llmInstructions: String(form.getValues("translate.llmInstructions") ?? ""),
      llm: form.getValues("llm") as LlmSettings,
    };

    setTesting(true);
    try {
      const result = await services.testTranslation(input);
      const text = t.settings.translationTest;
      if (result.status === "ok") toast.success(text.ok(result.sample ?? ""), { id: "translation-test" });
      else if (result.status === "failed") toast.error(`${text.failed}: ${result.error}`, { id: "translation-test" });
      else toast.error(text[result.status], { id: "translation-test" });
    } catch (error) {
      toast.error(t.settings.testFailed(error instanceof Error ? error.message : t.common.unknownError), {
        id: "translation-test",
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={handleTest} disabled={testing}>
      {testing ? (
        <>
          <Loader2 className="mr-1 h-3 w-3 animate-spin" /> {t.settings.verifying}
        </>
      ) : (
        t.settings.verifyTranslation
      )}
    </Button>
  );
}
