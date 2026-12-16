import { useId } from "react";

interface SegmentedChoiceProps<T extends string> {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
}

export function SegmentedChoice<T extends string>({ value, options, onChange }: SegmentedChoiceProps<T>) {
  const name = useId();
  return (
    <div
      className="grid auto-cols-fr grid-flow-col rounded-[var(--radius-quiet-sm)] bg-surface-low p-0.5 sm:w-fit"
      // 7rem a choice where there is room; a longer label widens every choice alike, so none wraps.
      style={{ minWidth: `min(100%, calc(${options.length * 7}rem + 0.25rem))` }}
    >
      {options.map((option) => (
        <label key={option.value} className="relative cursor-pointer">
          <input
            type="radio"
            name={name}
            className="peer sr-only"
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          {/* The hidden semibold copy keeps a choice as wide unselected as selected, so picking one moves nothing. */}
          <span
            data-label={option.label}
            className="flex h-7 flex-col items-center justify-center rounded-[calc(var(--radius-quiet-sm)-2px)] px-2 text-[13px] whitespace-nowrap after:invisible after:h-0 after:overflow-hidden after:font-semibold after:content-[attr(data-label)] text-muted-foreground transition-colors hover:text-foreground peer-checked:bg-surface-floating peer-checked:font-semibold peer-checked:text-foreground peer-checked:shadow-sm peer-focus-visible:ring-2 peer-focus-visible:ring-ring/40 dark:peer-checked:bg-surface-raised"
          >
            {option.label}
          </span>
        </label>
      ))}
    </div>
  );
}
