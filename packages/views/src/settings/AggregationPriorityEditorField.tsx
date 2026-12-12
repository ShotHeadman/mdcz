import {
  Button,
  cn,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@mdcz/ui";
import { useEffect, useMemo, useState } from "react";
import type { FieldValues } from "react-hook-form";
import { useFormContext, useWatch } from "react-hook-form";
import { BaseField } from "../config-form/FieldRenderer";
import { OrderedSiteFieldEditor } from "../config-form/OrderedSiteField";
import { useT } from "../i18n";
import { normalizeEnabledSites } from "./orderedSite";
import { buildOrderedSiteSummary } from "./orderedSiteSummary";
import type { AggregationPriorityKey } from "./settingsRegistry";

interface AggregationPriorityEditorFieldProps {
  options: string[];
  name: AggregationPriorityKey;
  caption: string;
}

function valuesEqual(a: string[], b: string[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

const EDITOR_DIALOG_CLASS_NAME =
  "flex w-[94vw] max-w-[94vw] flex-col gap-0 overflow-hidden rounded-[var(--radius-quiet-xl)] border border-border/50 bg-surface-floating p-0 shadow-[0_32px_90px_-40px_rgba(15,23,42,0.45)] sm:w-[90vw] sm:max-w-[90vw] xl:w-[72vw] xl:max-w-[72vw]";

export function AggregationPriorityEditorField({ options, name, caption }: AggregationPriorityEditorFieldProps) {
  const t = useT();
  const { label, description } = t.settingsFields.fields[name];
  const form = useFormContext<FieldValues>();
  const value = (useWatch({ control: form.control, name }) as string[] | undefined) ?? [];
  const normalizedValue = useMemo(() => normalizeEnabledSites(value), [value]);
  const availableOptions = useMemo(
    () => normalizeEnabledSites([...options, ...normalizedValue]),
    [normalizedValue, options],
  );
  const summary = useMemo(
    () => buildOrderedSiteSummary(normalizedValue, availableOptions),
    [availableOptions, normalizedValue],
  );
  const [open, setOpen] = useState(false);
  const [draftValue, setDraftValue] = useState<string[]>(normalizedValue);

  useEffect(() => {
    if (!open) {
      setDraftValue(normalizedValue);
    }
  }, [normalizedValue, open]);

  const hasChanges = !valuesEqual(normalizeEnabledSites(draftValue), normalizedValue);
  const applyDraft = () => {
    form.setValue(name, normalizeEnabledSites(draftValue), {
      shouldDirty: true,
      shouldTouch: true,
    });
    setOpen(false);
  };

  return (
    <>
      <BaseField name={name} caption={caption} description={null}>
        {() => (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="rounded-[var(--radius-quiet-capsule)] border border-border/50 bg-surface-low px-2.5 py-1">
              {t.settings.aggregationPriority.candidatesSummary(summary.enabledCount, summary.totalCount)}
            </span>
            {summary.preview.map((site) => (
              <span
                key={site}
                className="rounded-[var(--radius-quiet-capsule)] border border-border/40 bg-surface px-2.5 py-1 font-mono text-[11px] text-foreground/80"
              >
                {site}
              </span>
            ))}
            {summary.remainingCount > 0 && (
              <span className="rounded-[var(--radius-quiet-capsule)] bg-surface-low px-2.5 py-1">
                +{summary.remainingCount}
              </span>
            )}
            <Button type="button" variant="secondary" size="sm" className="ml-1" onClick={() => setOpen(true)}>
              {t.settings.editorDialog.edit}
            </Button>
          </div>
        )}
      </BaseField>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className={EDITOR_DIALOG_CLASS_NAME}>
          <DialogHeader className="gap-3 px-7 pt-7 text-left">
            <p className="text-[10px] font-medium uppercase tracking-[0.22em] text-muted-foreground">
              {t.settings.aggregationPriority.eyebrow}
            </p>
            <DialogTitle className="text-2xl font-semibold tracking-tight">{label}</DialogTitle>
            <DialogDescription className="max-w-2xl text-sm leading-6">{description}</DialogDescription>
          </DialogHeader>
          <div className="max-h-[min(74vh,880px)] overflow-y-auto border-y border-border/50 px-6 py-6">
            <section className="space-y-4">
              <header className="space-y-1">
                <h3 className="font-numeric text-lg font-semibold tracking-[-0.02em] text-foreground">{label}</h3>
                <p className="text-sm leading-6 text-muted-foreground">{t.settings.aggregationPriority.hint}</p>
              </header>
              <OrderedSiteFieldEditor value={draftValue} options={availableOptions} onChange={setDraftValue} />
            </section>
          </div>
          <DialogFooter className="gap-2 px-6 pb-6">
            <DialogClose asChild>
              <Button variant="outline" className="rounded-[var(--radius-quiet-capsule)] px-5">
                {t.settings.editorDialog.close}
              </Button>
            </DialogClose>
            <Button
              className={cn("rounded-[var(--radius-quiet-capsule)] px-5")}
              onClick={hasChanges ? applyDraft : () => setOpen(false)}
            >
              {hasChanges ? t.settings.editorDialog.applyOrder : t.settings.editorDialog.done}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
