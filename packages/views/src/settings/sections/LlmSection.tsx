import type { LlmConnectionSettings, LlmSettings } from "@mdcz/shared/config";
import { fitLlmChoices, llmServiceChoices, missingLlmSettings } from "@mdcz/shared/llm";
import { AlertCircle } from "lucide-react";
import { useEffect } from "react";
import { type FieldValues, useFormContext, useWatch } from "react-hook-form";
import { BoolField, EnumField, NumberField, SecretField, TextField, UrlField } from "../../config-form/FieldRenderer";
import { useT } from "../../i18n";
import { BriefModelField } from "../BriefModelField";
import { useOptionalSettingsSearch } from "../SettingsSearchContext";
import { SettingTopic, SettingValues } from "../SettingTopic";

const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));

/** The default connection, shared by translation and AI number fallback, and the Brief that may use its own. */
export function LlmSection() {
  const t = useT();
  const text = t.settings.llmTopics;
  const fields = t.settingsFields.fields;
  const label = (key: keyof typeof fields) => fields[key].label;
  const search = useOptionalSettingsSearch();
  const searching = search?.hasActiveFilters;
  const form = useFormContext<FieldValues>();
  const [serviceType, brief, briefModel, modelName, baseUrl, apiKey] = useWatch({
    control: form.control,
    name: ["llm.serviceType", "llm.brief", "llm.briefModel", "llm.modelName", "llm.baseUrl", "llm.apiKey"],
  }) as [
    LlmSettings["serviceType"],
    boolean | undefined,
    LlmConnectionSettings | null | undefined,
    string | undefined,
    string | undefined,
    string | undefined,
  ];
  const missingBriefItems =
    brief === true
      ? missingLlmSettings(briefModel ?? { modelName: modelName ?? "", baseUrl: baseUrl ?? "", apiKey: apiKey ?? "" })
      : [];
  const choices = llmServiceChoices(serviceType);
  const reasoningLabels: Partial<Record<LlmSettings["reasoning"], string>> =
    serviceType === "deepseek" ? t.settings.options.llmReasoningDeepseek : t.settings.options.llmReasoning;
  // A switch of service keeps only the choices the new service accepts.
  useEffect(() => {
    const reasoning = form.getValues("llm.reasoning") as LlmSettings["reasoning"];
    const outputFormat = form.getValues("llm.outputFormat") as LlmSettings["outputFormat"];
    const fitted = fitLlmChoices({ serviceType, reasoning, outputFormat });
    if (fitted.reasoning !== reasoning) form.setValue("llm.reasoning", fitted.reasoning, { shouldDirty: true });
    if (fitted.outputFormat !== outputFormat)
      form.setValue("llm.outputFormat", fitted.outputFormat, { shouldDirty: true });
  }, [form, serviceType]);

  return (
    <div className="space-y-9">
      <SettingTopic
        title={text.connection}
        fields={["llm.serviceType", "llm.apiFormat", "llm.modelName", "llm.baseUrl", "llm.apiKey"]}
      >
        <SettingValues hint={fields["llm.serviceType"].description}>
          <EnumField
            name="llm.serviceType"
            caption={label("llm.serviceType")}
            description={null}
            options={options(t.settings.options.llmServiceType)}
          />
          {(serviceType === "openai-compatible" || searching) && (
            <EnumField
              name="llm.apiFormat"
              caption={label("llm.apiFormat")}
              options={options(t.settings.options.llmApiFormat)}
            />
          )}
          <TextField
            name="llm.modelName"
            caption={label("llm.modelName")}
            placeholder={t.settings.briefModel.modelPlaceholder}
          />
        </SettingValues>
        <UrlField name="llm.baseUrl" caption={label("llm.baseUrl")} />
        <SecretField name="llm.apiKey" caption={label("llm.apiKey")} />
      </SettingTopic>

      <SettingTopic title={text.generation} fields={["llm.temperature", "llm.reasoning", "llm.outputFormat"]}>
        <SettingValues hint={fields["llm.temperature"].description}>
          <NumberField
            name="llm.temperature"
            min={0}
            max={2}
            step={0.1}
            optional
            caption={label("llm.temperature")}
            description={null}
          />
        </SettingValues>
        <SettingValues
          hint={
            t.settingsFields.llmReasoningDescription[
              serviceType === "google" || serviceType === "deepseek" ? serviceType : "default"
            ]
          }
        >
          <EnumField
            name="llm.reasoning"
            caption={label("llm.reasoning")}
            description={null}
            options={choices.reasoning.map((value) => ({ value, label: reasoningLabels[value] ?? value }))}
          />
        </SettingValues>
        <SettingValues hint={fields["llm.outputFormat"].description}>
          <EnumField
            name="llm.outputFormat"
            caption={label("llm.outputFormat")}
            description={null}
            options={choices.outputFormat.map((value) => ({ value, label: t.settings.options.llmOutputFormat[value] }))}
          />
        </SettingValues>
      </SettingTopic>

      <SettingTopic title={text.requests} fields={["llm.timeout", "llm.maxRetries", "llm.maxRequestsPerSecond"]}>
        <SettingValues>
          <NumberField name="llm.timeout" min={1} max={300} caption={text.timeout} unit={t.settings.units.seconds} />
          <NumberField name="llm.maxRetries" min={1} max={20} caption={label("llm.maxRetries")} />
          <NumberField name="llm.maxRequestsPerSecond" min={1} max={100} caption={label("llm.maxRequestsPerSecond")} />
        </SettingValues>
      </SettingTopic>

      <SettingTopic title={text.brief} fields={["llm.brief", "llm.briefModel", "llm.briefSendKey"]}>
        <BoolField name="llm.brief" />
        {missingBriefItems.length > 0 && !searching && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-quiet border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{t.brief.setup.missingNotice(missingBriefItems.map((item) => t.brief.missingItems[item]))}</span>
          </div>
        )}
        {(brief || searching) && (
          <SettingValues>
            <BriefModelField caption={label("llm.briefModel")} />
            <EnumField
              name="llm.briefSendKey"
              caption={label("llm.briefSendKey")}
              options={options(t.settings.options.briefSendKey)}
            />
          </SettingValues>
        )}
      </SettingTopic>
    </div>
  );
}
