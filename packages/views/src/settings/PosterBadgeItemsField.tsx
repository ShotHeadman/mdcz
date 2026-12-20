import {
  newPosterBadgeItem,
  POSTER_BADGE_CORNERS,
  POSTER_BADGE_DEFAULTS,
  type PosterBadgeCondition,
  type PosterBadgeCorner,
  type PosterBadgeItem,
  posterBadgeColor,
  posterBadgeLabel,
} from "@mdcz/shared/posterBadges";
import { Button, cn, Input, Popover, PopoverContent, PopoverTrigger } from "@mdcz/ui";
import { Plus, X } from "lucide-react";
import { useId, useState } from "react";
import { BaseField } from "../config-form/FieldRenderer";
import { useT } from "../i18n";

const CORNER_ALIGNMENT: Record<PosterBadgeCorner, string> = {
  topLeft: "items-start justify-start",
  topRight: "items-start justify-end",
  bottomLeft: "items-end justify-start",
  bottomRight: "items-end justify-end",
};

const MENU_GROUPS = [
  { group: "subtitle", hint: "subtitleHint", conditions: ["subtitle"] },
  { group: "classification", conditions: ["censored", "umr", "leak", "uncensored"] },
  { group: "quality", hint: "qualityHint", conditions: ["fullHd", "fourK", "eightK", "lowQuality"] },
  { group: "other", conditions: ["duration", "rating", "part", "tag"] },
] as const satisfies ReadonlyArray<{
  group: string;
  hint?: "subtitleHint" | "qualityHint";
  conditions: readonly PosterBadgeCondition[];
}>;

/**
 * The badge section's label column, shared by its fields and these rows so every control starts on one line. 8rem fits
 * the widest row, 时长至少 [4] 小时; a section too narrow for two columns puts each label above its control.
 */
export const BADGE_LABEL_CLASS = "w-full @min-[23rem]:w-32";

const VALUE_INPUT_CLASS =
  "h-7 w-9 bg-background/50 px-0.5 text-center text-sm [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none";

/** Badge rows: a condition each, with its corner, text and colour. A corner stacks its badges in list order. */
export function PosterBadgeItemsField() {
  return (
    <BaseField name="download.tagBadgeItems" commitMode="debounce">
      {(field) => {
        const items = (field.value ?? []) as PosterBadgeItem[];
        return (
          <div className="w-full space-y-3.5 @min-[23rem]:space-y-2">
            {items.map((item, index) => (
              <BadgeRow
                key={index}
                item={item}
                onChange={(next) => field.onChange(items.map((row, at) => (at === index ? next : row)))}
                onRemove={() => field.onChange(items.filter((_row, at) => at !== index))}
              />
            ))}
            <AddBadgeMenu onAdd={(condition) => field.onChange([...items, newPosterBadgeItem(condition, "topLeft")])} />
          </div>
        );
      }}
    </BaseField>
  );
}

function BadgeRow({
  item,
  onChange,
  onRemove,
}: {
  item: PosterBadgeItem;
  onChange: (item: PosterBadgeItem) => void;
  onRemove: () => void;
}) {
  const t = useT();
  const text = t.settings.downloadTopics.badgeRows;
  const conditionName = t.domain.posterBadgeConditions[item.condition];
  const name = posterBadgeLabel(item) || conditionName;
  const color = posterBadgeColor(item);
  const defaultLabel = posterBadgeLabel({ ...item, text: undefined });

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <div className={cn("flex min-w-0 flex-wrap items-center gap-1 text-sm", BADGE_LABEL_CLASS)}>
          {item.condition === "duration" ? (
            <>
              <span>{text.duration.before}</span>
              <ValueInput
                label={conditionName}
                value={item.hours}
                min={0.5}
                max={12}
                step={0.5}
                onCommit={(hours) => onChange({ ...item, hours })}
              />
              <span className="text-muted-foreground">{text.duration.after}</span>
            </>
          ) : item.condition === "rating" ? (
            <>
              <span>{text.rating.before}</span>
              <ValueInput
                label={conditionName}
                value={item.rating}
                min={0.1}
                max={5}
                step={0.1}
                onCommit={(rating) => onChange({ ...item, rating })}
              />
              <span className="text-muted-foreground">{text.rating.after}</span>
            </>
          ) : (
            <span>{conditionName}</span>
          )}
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <CornerPicker
            label={text.corner(name)}
            value={item.corner}
            color={color}
            onChange={(corner) => onChange({ ...item, corner })}
          />
          <Input
            className="h-8 min-w-0 flex-1 bg-background/50 px-2.5 text-sm"
            aria-label={text.text}
            placeholder={defaultLabel}
            maxLength={12}
            value={item.text ?? ""}
            onChange={(event) => onChange({ ...item, text: event.target.value || undefined })}
            onBlur={() => {
              const trimmed = item.text?.trim() || undefined;
              if (trimmed !== item.text) onChange({ ...item, text: trimmed });
            }}
          />
          <input
            type="color"
            aria-label={text.color}
            title={text.color}
            value={color.toLowerCase()}
            onChange={(event) => {
              const picked = event.target.value.toUpperCase();
              onChange({ ...item, color: picked === POSTER_BADGE_DEFAULTS[item.condition].color ? undefined : picked });
            }}
            className="size-6 shrink-0 cursor-pointer appearance-none rounded-full border border-border bg-transparent p-0 [&::-moz-color-swatch]:rounded-full [&::-moz-color-swatch]:border-none [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-none"
          />
          <Button type="button" variant="ghost" size="icon-xs" aria-label={text.remove(name)} onClick={onRemove}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      {item.condition === "tag" && (
        <div className="flex flex-wrap items-center gap-1.5">
          {item.words.map((word) => (
            <span
              key={word}
              className="inline-flex h-6 items-center gap-0.5 rounded-full border border-border/60 bg-surface-floating pr-0.5 pl-2.5 text-xs"
            >
              {word}
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="size-5 rounded-full"
                aria-label={text.removeWord(word)}
                onClick={() => onChange({ ...item, words: item.words.filter((other) => other !== word) })}
              >
                <X className="h-3 w-3" />
              </Button>
            </span>
          ))}
          <Input
            className="h-6 w-40 rounded-full bg-background/50 px-2.5 text-xs"
            aria-label={text.addWord}
            placeholder={text.addWord}
            maxLength={40}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              const word = event.currentTarget.value.trim().slice(0, 40);
              event.currentTarget.value = "";
              if (word && !item.words.includes(word)) onChange({ ...item, words: [...item.words, word] });
            }}
          />
        </div>
      )}
    </div>
  );
}

/** A number kept as typed until Enter or leaving the box, so clearing it to type another doesn't save an empty value. */
function ValueInput({
  label,
  value,
  min,
  max,
  step,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const typed = Number(draft);
    if (draft?.trim() && Number.isFinite(typed)) onCommit(Math.min(max, Math.max(min, typed)));
    setDraft(null);
  };
  return (
    <Input
      type="number"
      aria-label={label}
      className={VALUE_INPUT_CLASS}
      min={min}
      max={max}
      step={step}
      value={draft ?? String(value)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => event.key === "Enter" && commit()}
    />
  );
}

function CornerPicker({
  label,
  value,
  color,
  onChange,
}: {
  label: string;
  value: PosterBadgeCorner;
  color: string;
  onChange: (corner: PosterBadgeCorner) => void;
}) {
  const t = useT();
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="grid h-10 w-7 shrink-0 grid-cols-2 grid-rows-2 rounded-md border border-border bg-surface-low"
    >
      {POSTER_BADGE_CORNERS.map((corner) => (
        <label
          key={corner}
          title={t.domain.posterBadgeCorners[corner]}
          className={cn("group/corner flex cursor-pointer p-[3px]", CORNER_ALIGNMENT[corner])}
        >
          <input
            type="radio"
            name={name}
            className="peer sr-only"
            aria-label={t.domain.posterBadgeCorners[corner]}
            checked={value === corner}
            onChange={() => onChange(corner)}
          />
          <span
            className="h-1.5 w-2.5 rounded-[2px] bg-foreground/15 transition-colors group-hover/corner:bg-foreground/35 peer-focus-visible:ring-2 peer-focus-visible:ring-ring/40"
            style={value === corner ? { background: color } : undefined}
          />
        </label>
      ))}
    </div>
  );
}

function AddBadgeMenu({ onAdd }: { onAdd: (condition: PosterBadgeCondition) => void }) {
  const t = useT();
  const text = t.settings.downloadTopics.badgeRows;
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <Plus className="h-3.5 w-3.5" />
          {text.add}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[28rem] max-w-[calc(100vw-2rem)] space-y-3 rounded-[var(--radius-quiet-lg)] border border-border/40 bg-surface-floating p-3.5 shadow-[0_24px_70px_-32px_rgba(15,23,42,0.45)]"
      >
        {MENU_GROUPS.map((entry) => (
          <div key={entry.group} className="space-y-1.5">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-xs font-semibold">{text.groups[entry.group]}</span>
              {"hint" in entry && <span className="text-[11px] text-muted-foreground">{text[entry.hint]}</span>}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {entry.conditions.map((condition) => (
                <button
                  key={condition}
                  type="button"
                  className="h-7 rounded-full border border-border/60 px-3 text-[13px] outline-none transition-colors hover:bg-surface-low focus-visible:ring-2 focus-visible:ring-ring/40"
                  onClick={() => {
                    onAdd(condition);
                    setOpen(false);
                  }}
                >
                  {t.domain.posterBadgeConditions[condition]}
                </button>
              ))}
            </div>
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}
