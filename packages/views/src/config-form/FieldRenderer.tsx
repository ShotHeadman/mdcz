import { mirrorUrlSchema } from "@mdcz/shared/config";
import {
  Button,
  Checkbox,
  cn,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  Input,
  PasswordInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  ShortcutInput,
  Switch,
  Textarea,
} from "@mdcz/ui";
import { Loader2 } from "lucide-react";
import { type ReactNode, useCallback, useState } from "react";
import type { ControllerRenderProps, FieldValues } from "react-hook-form";
import { useFormContext } from "react-hook-form";
import { toast } from "sonner";
import { useT } from "../i18n";
import { SegmentedChoice } from "../settings/SegmentedChoice";
import { shouldRenderFieldInSectionMode, useSettingsSectionMode } from "../settings/SettingsSectionModeContext";
import { useSettingsInFlightSaves, useSettingsServices } from "../settings/SettingsServices";
import { SettingHint } from "../settings/SettingTopic";
import type { FieldKey } from "../settings/settingsRegistry";
import { useAutoSaveField } from "../settings/useAutoSaveField";
import {
  BufferedFieldControl,
  parseBufferedNumberValue,
  parseBufferedOptionalNumberValue,
} from "./BufferedFieldControls";
import { ChipArrayField, type ChipArrayOption } from "./ChipArrayField";
import { type OrderedFieldOption, OrderedSiteFieldEditor } from "./OrderedSiteField";
import { PathArrayField } from "./PathArrayField";
import { ServerPathField } from "./ServerPathField";

type CommitMode = "debounce" | "immediate";

/** Words around the control, so that fields on one line read as a sentence, or a short name above it. */
interface TopicText {
  before?: ReactNode;
  after?: ReactNode;
  /** A short name above the control, as in `SettingValues`. */
  caption?: string;
}

interface FieldProps extends TopicText {
  name: FieldKey;
  /** Overrides the dictionary description for text that depends on other form values; null shows none. */
  description?: string | null;
  /** Classes for the control; it fills the width it is given unless these say otherwise. */
  className?: string;
}

interface BaseFieldProps extends Omit<FieldProps, "className"> {
  labelAddon?: ReactNode;
  children: (field: ControllerRenderProps<FieldValues, string>) => ReactNode;
  /** Free text saves after a pause; discrete controls such as switches and pickers save at once. */
  commitMode?: CommitMode;
}

const BOX_CLASS = "h-8 w-full bg-background/50 text-sm transition-all focus:bg-background";

export function BaseField({ name, labelAddon, children, before, after, ...item }: BaseFieldProps) {
  const sectionMode = useSettingsSectionMode();
  if (!shouldRenderFieldInSectionMode(name, sectionMode)) return null;

  return (
    <FieldItem name={name} {...item}>
      {(field) => (
        <>
          <FieldLabel name={name} className="sr-only" />
          {before}
          {children(field)}
          {after}
          {labelAddon}
        </>
      )}
    </FieldItem>
  );
}

function FieldLabel({ name, className }: { name: FieldKey; className?: string }) {
  const t = useT();
  return <FormLabel className={className}>{t.settingsFields.fields[name].label}</FormLabel>;
}

function FieldItem({
  name,
  description,
  children,
  commitMode = "immediate",
  caption,
  hintClassName,
}: Omit<BaseFieldProps, "labelAddon" | "before" | "after"> & { hintClassName?: string }) {
  const t = useT();
  const form = useFormContext();
  useAutoSaveField(name, commitMode);
  const hint = description === undefined ? t.settingsFields.fields[name].description : description;

  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field, fieldState }) => (
        <FormItem data-field-name={name} data-captions={caption ? "" : undefined} className="block min-w-0 space-y-1">
          {caption && (
            <p aria-hidden="true" className="text-xs text-muted-foreground">
              {caption}
            </p>
          )}
          <div className="flex min-h-8 flex-wrap items-center gap-2.5 text-sm">{children(field)}</div>
          {(hint || fieldState.error?.message) && (
            <div className={hintClassName}>
              {hint && <SettingHint>{hint}</SettingHint>}
              {fieldState.error?.message && <p className="text-xs text-destructive">{fieldState.error.message}</p>}
            </div>
          )}
        </FormItem>
      )}
    />
  );
}

/** Turns its topic on or off. */
export function BoolField({ name, description }: { name: FieldKey; description?: string }) {
  return (
    <BaseField name={name} description={description}>
      {(field) => (
        <FormControl>
          <Switch checked={Boolean(field.value)} onCheckedChange={field.onChange} />
        </FormControl>
      )}
    </BaseField>
  );
}

/** An option of a topic, ticked next to its own label. */
export function CheckboxField({ name, onEnable }: { name: FieldKey; onEnable?: () => void }) {
  return (
    <FieldItem name={name} hintClassName="pl-7">
      {(field) => (
        <>
          <FormControl>
            <Checkbox
              className="rounded-[0.3rem] border-foreground/30"
              checked={Boolean(field.value)}
              onCheckedChange={(checked) => {
                field.onChange(checked === true);
                if (checked === true) onEnable?.();
              }}
            />
          </FormControl>
          <FieldLabel name={name} className="cursor-pointer font-normal" />
        </>
      )}
    </FieldItem>
  );
}

export function TextField({
  name,
  description,
  labelAddon,
  placeholder,
  className,
  ...topicText
}: FieldProps & { labelAddon?: ReactNode; placeholder?: string }) {
  return (
    <BaseField name={name} description={description} labelAddon={labelAddon} commitMode="debounce" {...topicText}>
      {(field) => (
        <BufferedFieldControl field={field}>
          {(control) => (
            <FormControl>
              <Input
                name={control.name}
                ref={control.ref}
                value={control.value}
                placeholder={placeholder}
                onFocus={control.handleFocus}
                onChange={(event) => control.handleChangeValue(event.target.value)}
                onBlur={control.handleBlur}
                onKeyDown={control.handleCommitKey}
                className={cn(BOX_CLASS, className)}
              />
            </FormControl>
          )}
        </BufferedFieldControl>
      )}
    </BaseField>
  );
}

export function SecretField({ name, description, className, ...topicText }: FieldProps) {
  const t = useT();
  return (
    <BaseField name={name} description={description} commitMode="debounce" {...topicText}>
      {(field) => (
        <BufferedFieldControl field={field}>
          {(control) => (
            <div className={cn("w-full", className)}>
              <FormControl>
                <PasswordInput
                  visibilityLabels={{ show: t.common.showPassword, hide: t.common.hidePassword }}
                  name={control.name}
                  ref={control.ref}
                  value={control.value}
                  autoComplete="off"
                  onFocus={control.handleFocus}
                  onChange={(event) => control.handleChangeValue(event.target.value)}
                  onBlur={control.handleBlur}
                  onKeyDown={control.handleCommitKey}
                  className={BOX_CLASS}
                />
              </FormControl>
            </div>
          )}
        </BufferedFieldControl>
      )}
    </BaseField>
  );
}

export function UrlField({
  name,
  description,
  placeholder = "https://...",
  labelAddon,
  className,
  ...topicText
}: FieldProps & { placeholder?: string; labelAddon?: ReactNode }) {
  return (
    <BaseField name={name} description={description} labelAddon={labelAddon} commitMode="debounce" {...topicText}>
      {(field) => (
        <BufferedFieldControl field={field}>
          {(control) => (
            <FormControl>
              <Input
                type="url"
                name={control.name}
                ref={control.ref}
                value={control.value}
                placeholder={placeholder}
                onFocus={control.handleFocus}
                onChange={(event) => control.handleChangeValue(event.target.value)}
                onBlur={control.handleBlur}
                onKeyDown={control.handleCommitKey}
                className={cn(BOX_CLASS, className)}
              />
            </FormControl>
          )}
        </BufferedFieldControl>
      )}
    </BaseField>
  );
}

/** A captioned box fills its column; without a caption it is a small box inside a sentence. */
export function NumberField({
  name,
  description,
  min,
  max,
  step,
  scale = 1,
  optional,
  unit,
  ...topicText
}: Omit<FieldProps, "className"> & {
  min?: number;
  max?: number;
  step?: number;
  /** Factor between stored and displayed units (e.g. 1000 displays milliseconds in seconds). */
  scale?: number;
  optional?: boolean;
  /** Shown inside the box, at its end. */
  unit?: string;
}) {
  const format = useCallback(
    (value: unknown) => {
      if (value == null) return "";
      if (scale === 1) return String(value);
      const numeric = Number(value);
      return Number.isFinite(numeric) ? String(numeric / scale) : "";
    },
    [scale],
  );
  const parse = useCallback(
    (draft: string, currentValue: unknown) => {
      if (scale === 1) {
        return optional
          ? parseBufferedOptionalNumberValue(draft, currentValue)
          : parseBufferedNumberValue(draft, currentValue);
      }
      const scaledCurrent =
        typeof currentValue === "number" && Number.isFinite(currentValue) ? currentValue / scale : currentValue;
      const parsed = optional
        ? parseBufferedOptionalNumberValue(draft, scaledCurrent)
        : parseBufferedNumberValue(draft, scaledCurrent);
      return parsed === null ? null : Math.round(parsed * scale);
    },
    [optional, scale],
  );

  return (
    <BaseField name={name} description={description} commitMode="debounce" {...topicText}>
      {(field) => (
        <BufferedFieldControl field={field} format={format} parse={parse}>
          {(control) => {
            const input = (
              <FormControl>
                <Input
                  type="number"
                  name={control.name}
                  ref={control.ref}
                  value={control.value}
                  min={min}
                  max={max}
                  step={step ?? 1}
                  onFocus={control.handleFocus}
                  onChange={(event) => control.handleChangeValue(event.target.value)}
                  onBlur={control.handleBlur}
                  onKeyDown={control.handleCommitKey}
                  className={cn(
                    BOX_CLASS,
                    "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none",
                    !topicText.caption && "w-16 px-2 text-center",
                    unit && "pr-12",
                  )}
                />
              </FormControl>
            );
            if (!unit) return input;
            return (
              <div className={cn("relative", topicText.caption && "w-full")}>
                {input}
                <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
                  {unit}
                </span>
              </div>
            );
          }}
        </BufferedFieldControl>
      )}
    </BaseField>
  );
}

export type EnumOption = string | { value: string; label: string };

/** A list to pick one from; `SegmentedField` suits a few short choices better. */
export function EnumField({
  name,
  description,
  options,
  className,
  ...topicText
}: FieldProps & { options: EnumOption[] }) {
  const t = useT();
  return (
    <BaseField name={name} description={description} {...topicText}>
      {(field) => (
        <Select value={(field.value as string) ?? ""} onValueChange={field.onChange}>
          <FormControl>
            <SelectTrigger className={cn(BOX_CLASS, "data-[size=default]:h-8", className)}>
              <SelectValue placeholder={t.configForm.selectOption} />
            </SelectTrigger>
          </FormControl>
          <SelectContent>
            {options.map((option) => {
              const value = typeof option === "string" ? option : option.value;
              const display = typeof option === "string" ? option : option.label;
              return (
                <SelectItem key={value} value={value}>
                  {display}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      )}
    </BaseField>
  );
}

export function SegmentedField({
  name,
  description,
  options,
  ...topicText
}: Omit<FieldProps, "className"> & { options: ReadonlyArray<{ value: string; label: string }> }) {
  return (
    <BaseField name={name} description={description} {...topicText}>
      {(field) => <SegmentedChoice value={String(field.value ?? "")} options={options} onChange={field.onChange} />}
    </BaseField>
  );
}

function CookieValidateButton({ fieldKey }: { fieldKey: FieldKey }) {
  const t = useT();
  const form = useFormContext<FieldValues>();
  const services = useSettingsServices();
  const inFlightSaves = useSettingsInFlightSaves();
  const [checking, setChecking] = useState(false);
  const siteName = fieldKey.includes("javdb") ? "JavDB" : fieldKey.includes("javbus") ? "JavBus" : "Fantia";

  const handleCheck = async () => {
    const id = `cookie-check-${siteName}`;
    const javdbUrl = mirrorUrlSchema.safeParse(form.getValues("network.javdbUrl")).data;
    const javbusUrl = mirrorUrlSchema.safeParse(form.getValues("network.javbusUrl")).data;
    setChecking(true);
    try {
      const response = await services.checkCookies({
        ...(javdbUrl !== undefined ? { javdbUrl } : {}),
        ...(javbusUrl !== undefined ? { javbusUrl } : {}),
        javdbCookie: String(form.getValues("network.javdbCookie") ?? ""),
        javbusCookie: String(form.getValues("network.javbusCookie") ?? ""),
        fantiaCookie: String(form.getValues("network.fantiaCookie") ?? ""),
      });
      const entry = response.results.find((r) => r.site === siteName);
      if (!entry) {
        toast.error(t.configForm.cookieCheckFailed(siteName, t.configForm.cookieCheckNoResult), { id });
        return;
      }
      const message = t.configForm.cookieCheckStatus[entry.status](entry.site);
      if (entry.valid) {
        toast.success(message, { id });
      } else {
        toast.error(entry.error ? `${message}: ${entry.error}` : message, { id });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : t.configForm.cookieCheckRequestFailed;
      toast.error(t.configForm.cookieCheckFailed(siteName, msg), { id });
    } finally {
      setChecking(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-7 text-xs"
      onClick={handleCheck}
      disabled={checking || inFlightSaves > 0}
    >
      {checking ? (
        <>
          <Loader2 className="mr-1 h-3 w-3 animate-spin" /> {t.configForm.verifying}
        </>
      ) : (
        t.configForm.verifyCookie
      )}
    </Button>
  );
}

/** A site's cookie, pasted whole, with a check against the site under it. */
export function CookieFieldWrapper({ name, description, ...topicText }: Omit<FieldProps, "className">) {
  return (
    <BaseField name={name} description={description} commitMode="debounce" {...topicText}>
      {(field) => (
        <BufferedFieldControl field={field} commitOnEnter={false}>
          {(control) => (
            <div className="w-full space-y-2">
              <FormControl>
                <Textarea
                  autoSize={false}
                  name={control.name}
                  ref={control.ref}
                  value={control.value}
                  onFocus={control.handleFocus}
                  onChange={(event) => control.handleChangeValue(event.target.value)}
                  onBlur={control.handleBlur}
                  className="min-h-20 w-full resize-none border-input/50 bg-background/50 font-mono text-xs transition-all focus:bg-background"
                />
              </FormControl>
              <CookieValidateButton fieldKey={name} />
            </div>
          )}
        </BufferedFieldControl>
      )}
    </BaseField>
  );
}

export function PromptFieldWrapper({ name, description, ...topicText }: Omit<FieldProps, "className">) {
  return (
    <BaseField name={name} description={description} commitMode="debounce" {...topicText}>
      {(field) => (
        <BufferedFieldControl field={field} commitOnEnter={false}>
          {(control) => (
            <FormControl>
              <Textarea
                name={control.name}
                ref={control.ref}
                value={control.value}
                onFocus={control.handleFocus}
                onChange={(event) => control.handleChangeValue(event.target.value)}
                onBlur={control.handleBlur}
                className="min-h-30 w-full border-input/50 bg-background/50 text-sm transition-all focus:bg-background"
              />
            </FormControl>
          )}
        </BufferedFieldControl>
      )}
    </BaseField>
  );
}

export function PathFieldWrapper({
  name,
  description,
  isDirectory,
  ...topicText
}: Omit<FieldProps, "className"> & { isDirectory?: boolean }) {
  return (
    <BaseField name={name} description={description} {...topicText}>
      {(field) => (
        <div className="w-full">
          <ServerPathField field={field} isDirectory={isDirectory} />
        </div>
      )}
    </BaseField>
  );
}

export function PathArrayFieldWrapper({ name, description, ...topicText }: Omit<FieldProps, "className">) {
  return (
    <BaseField name={name} description={description} {...topicText}>
      {(field) => <PathArrayField field={field} />}
    </BaseField>
  );
}

export function ChipArrayFieldWrapper({
  name,
  description,
  options,
  showBulkActions,
  className,
  ...topicText
}: FieldProps & { options?: ChipArrayOption[]; showBulkActions?: boolean }) {
  return (
    <BaseField name={name} description={description} {...topicText}>
      {(field) => (
        <div className={cn("w-full", className)}>
          <FormControl>
            <ChipArrayField
              values={Array.isArray(field.value) ? field.value : []}
              onChange={field.onChange}
              options={options}
              showBulkActions={showBulkActions}
            />
          </FormControl>
        </div>
      )}
    </BaseField>
  );
}

export function OrderedListFieldWrapper({
  name,
  description,
  options,
  showHeader = false,
  showRank = true,
  compact = true,
  className,
  ...topicText
}: FieldProps & {
  options: readonly OrderedFieldOption[];
  showHeader?: boolean;
  showRank?: boolean;
  compact?: boolean;
}) {
  return (
    <BaseField name={name} description={description} {...topicText}>
      {(field) => (
        <div className={cn("w-full", className)}>
          <OrderedSiteFieldEditor
            value={Array.isArray(field.value) ? field.value : []}
            options={options}
            onChange={field.onChange}
            showHeader={showHeader}
            showRank={showRank}
            compact={compact}
          />
        </div>
      )}
    </BaseField>
  );
}

export function ShortcutField({ name, description, ...topicText }: Omit<FieldProps, "className">) {
  const t = useT();
  return (
    <BaseField name={name} description={description} {...topicText}>
      {(field) => (
        <FormControl>
          <ShortcutInput
            value={field.value as string}
            onChange={field.onChange}
            className="w-full"
            labels={{
              recording: t.common.shortcutRecording,
              unset: t.common.shortcutUnset,
              change: t.common.shortcutChange,
              clear: t.common.clear,
            }}
          />
        </FormControl>
      )}
    </BaseField>
  );
}
