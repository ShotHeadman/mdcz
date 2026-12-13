import type { LibraryHealthIssue, LibrarySummaryResponse } from "@mdcz/shared/serverDtos";
import { cn } from "@mdcz/ui";
import { Check, ChevronRight, EyeOff, FileCode2, GalleryVerticalEnd, Image, TextAlignStart } from "lucide-react";
import { useT } from "../i18n";

const resources = [
  { issue: "noNfo", icon: FileCode2, color: "text-sky-600 dark:text-sky-400" },
  { issue: "missingPoster", icon: GalleryVerticalEnd, color: "text-teal-600 dark:text-teal-400" },
  { issue: "missingBackdrop", icon: Image, color: "text-indigo-500 dark:text-indigo-400" },
  { issue: "missingSynopsis", icon: TextAlignStart, color: "text-amber-600 dark:text-amber-400" },
] as const;

export function ResourceRings({
  summary,
  active,
  onSelect,
  compact = false,
}: {
  summary: LibrarySummaryResponse;
  active?: LibraryHealthIssue;
  onSelect: (issue: LibraryHealthIssue) => void;
  compact?: boolean;
}) {
  const t = useT().library.health;
  const { resourceTotal: total, missing, issues } = summary;
  if (!total) return null;
  return (
    <div className={cn("flex flex-col @2xl:flex-row @2xl:items-center", compact ? "gap-1" : "gap-x-3 gap-y-2")}>
      {!compact && <span className="text-xs font-semibold text-muted-foreground">{t.resources}</span>}
      <div
        className={cn(
          "grid grow grid-cols-1 @[260px]:grid-cols-2",
          compact ? "gap-1 @2xl:flex @2xl:flex-wrap" : "gap-2 @2xl:grid-cols-[repeat(auto-fit,minmax(140px,1fr))]",
        )}
      >
        {resources.map(({ issue, icon: Icon, color }) => {
          const absent = missing[issue];
          if (absent === undefined) return null;
          const count = issues[issue];
          const selected = active === issue;
          const percent = ((total - absent) / total) * 100;
          const label =
            percent > 99.9 && absent ? ">99.9" : percent > 0 && percent < 0.1 ? "<0.1" : Number(percent.toFixed(1));
          const Status = count ? ChevronRight : absent ? EyeOff : Check;
          return (
            <button
              key={issue}
              type="button"
              aria-pressed={compact ? selected : undefined}
              disabled={!count && !selected}
              title={t.coverage(total - absent, total)}
              onClick={() => onSelect(issue)}
              className={cn(
                "group flex items-center rounded-quiet-sm text-left transition-colors enabled:cursor-pointer enabled:hover:bg-surface-raised/70 focus-visible:outline-2 focus-visible:outline-ring",
                compact ? "gap-1.5 px-1 py-1 @lg:px-2" : "gap-1.5 px-1 py-2 @lg:gap-2.5 @lg:px-2",
                selected && "bg-surface-raised ring-1 ring-foreground/30",
              )}
            >
              <span
                className={cn(
                  "relative grid shrink-0 place-items-center",
                  color,
                  compact ? "size-7" : "size-9 @lg:size-11",
                )}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 40 40"
                  className="absolute inset-0 -rotate-90"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={compact ? 4 : 3.3}
                >
                  <circle cx="20" cy="20" r="17.5" className="opacity-15" />
                  <circle cx="20" cy="20" r="17.5" pathLength="100" strokeDasharray={`${percent} 100`} />
                </svg>
                <Icon aria-hidden className={compact ? "size-3.5" : "size-4 @lg:size-[18px]"} />
              </span>
              <span className="flex min-w-0 flex-col gap-0.5 text-xs">
                <span className="flex flex-wrap items-baseline gap-x-1.5 font-semibold">
                  {t.labels[issue]}
                  <span className={cn("font-numeric tabular-nums", !compact && "font-bold @lg:text-sm")}>{label}%</span>
                </span>
                <span className="flex items-center gap-0.5 text-[11px] text-muted-foreground">
                  {count ? t.remaining(count) : absent ? t.ignored : t.complete}
                  <Status aria-hidden className="size-3 shrink-0" />
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
