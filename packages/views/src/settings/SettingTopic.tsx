import type { ReactNode } from "react";
import { useId } from "react";
import { ResetToDefaultButton } from "./ResetToDefaultButton";
import { useOptionalSettingsSearch } from "./SettingsSearchContext";
import { useHasRenderableFields } from "./sectionVisibility";
import type { FieldKey } from "./settingsRegistry";
import { useResetToDefault } from "./useAutoSaveField";

interface SettingTopicProps {
  title: string;
  /**
   * Every setting shown here. A search keeps the whole topic while one of them matches; a topic without settings, such
   * as an action, has nothing to match and leaves a search.
   */
  fields?: readonly FieldKey[];
  children: ReactNode;
}

/** One subject of the settings page: its name on the left, everything that answers it on the right. */
export function SettingTopic({ title, fields, children }: SettingTopicProps) {
  const titleId = useId();
  const search = useOptionalSettingsSearch();
  const resetToDefault = useResetToDefault();
  const hasFields = useHasRenderableFields(fields ?? []);
  if (fields ? !hasFields : search?.hasActiveFilters) return null;
  const modified = (fields ?? []).filter((field) => search?.isFieldModified(field));

  return (
    <fieldset
      aria-labelledby={titleId}
      className="group/setting-row grid min-w-0 gap-x-8 gap-y-1 md:grid-cols-[9rem_minmax(0,1fr)] md:[&:lang(zh)]:grid-cols-[8rem_minmax(0,1fr)]"
    >
      {/* A topic that opens with a captioned box lines its name up with the caption rather than with the box. */}
      <div className="flex min-h-8 items-center gap-1 self-start group-has-[[data-topic-body]>[data-captions]:first-child]/setting-row:min-h-0 group-has-[[data-topic-body]>:first-child>:first-child>[data-captions]:first-child]/setting-row:min-h-0">
        <h3 id={titleId} className="font-numeric text-sm font-bold tracking-tight text-foreground">
          {title}
        </h3>
        {modified.length > 0 && <ResetToDefaultButton label={title} onClick={() => resetToDefault(modified, title)} />}
      </div>
      <div data-topic-body className="min-w-0 space-y-3">
        {children}
      </div>
    </fieldset>
  );
}

/**
 * Values set two to a row, each named above its box, so that boxes line up from one topic to the next. A hint that
 * would wrap under half a row goes in `hint`, under the whole grid.
 */
export function SettingValues({ hint, children }: { hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-2 items-start gap-x-4 gap-y-3">{children}</div>
      {hint && <SettingHint>{hint}</SettingHint>}
    </div>
  );
}

export function SettingHint({ children }: { children: ReactNode }) {
  return <p className="max-w-xl text-xs leading-relaxed text-pretty text-muted-foreground">{children}</p>;
}
