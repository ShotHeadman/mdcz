import type { LibraryHealthIssue, LibrarySummaryResponse } from "@mdcz/shared/serverDtos";
import { cn } from "@mdcz/ui";
import { Check, ChevronRight, EyeOff, FileCode2, GalleryVerticalEnd, Image, TextAlignStart } from "lucide-react";
import { useT } from "../i18n";

const resources = [
  { issue: "noNfo", icon: FileCode2 },
  { issue: "missingPoster", icon: GalleryVerticalEnd },
  { issue: "missingBackdrop", icon: Image },
  { issue: "missingSynopsis", icon: TextAlignStart },
] as const;

const ringTone = (percent: number, count: number, absent: number) => {
  if (!absent) return "text-emerald-600 dark:text-emerald-400";
  if (!count) return "text-muted-foreground/60";
  if (percent >= 90) return "text-sky-600 dark:text-sky-400";
  return "text-amber-600 dark:text-amber-400";
};

export function ResourceRings({
  summary,
  onSelect,
}: {
  summary: LibrarySummaryResponse;
  onSelect: (issue: LibraryHealthIssue) => void;
}) {
  const t = useT().library.health;
  const { resourceTotal: total, missing, issues } = summary;
  if (!total) return null;

  return (
    <div className="space-y-2">
      <div className="text-[11px] font-semibold tracking-wide text-muted-foreground">{t.resources}</div>
      <div className="grid grid-cols-1 gap-2.5 @[320px]:grid-cols-2 @2xl:grid-cols-4">
        {resources.map(({ issue, icon: Icon }) => {
          const absent = missing[issue];
          if (absent === undefined) return null;
          const count = issues[issue];
          const percent = ((total - absent) / total) * 100;
          const label =
            percent > 99.9 && absent ? ">99.9" : percent > 0 && percent < 0.1 ? "<0.1" : Number(percent.toFixed(1));
          const Status = count ? ChevronRight : absent ? EyeOff : Check;
          const tone = ringTone(percent, count, absent);
          const complete = !absent;

          return (
            <button
              key={issue}
              type="button"
              disabled={!count}
              title={t.coverage(total - absent, total)}
              onClick={() => onSelect(issue)}
              className={cn(
                "group flex items-center gap-3 rounded-quiet-md border border-border/50 bg-surface-low/50 px-3 py-2.5 text-left transition-colors",
                "enabled:cursor-pointer enabled:hover:border-border enabled:hover:bg-surface-raised/70 focus-visible:outline-2 focus-visible:outline-ring",
              )}
            >
              <span className={cn("relative grid size-10 shrink-0 place-items-center", tone)}>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 40 40"
                  className="absolute inset-0 -rotate-90"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2.6}
                >
                  <circle cx="20" cy="20" r="17" className="opacity-15" />
                  {percent > 0 && (
                    <circle
                      cx="20"
                      cy="20"
                      r="17"
                      pathLength="100"
                      strokeDasharray={`${percent} 100`}
                      strokeLinecap="round"
                    />
                  )}
                </svg>
                {complete ? (
                  <Check aria-hidden className="size-4 stroke-[2.4]" />
                ) : (
                  <Icon
                    aria-hidden
                    className="size-4 text-muted-foreground transition-colors group-enabled:group-hover:text-foreground"
                  />
                )}
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="flex items-baseline gap-1.5 text-xs font-semibold text-foreground">
                  <span className="truncate">{t.labels[issue]}</span>
                  <span className="font-numeric text-sm font-bold tabular-nums">{label}%</span>
                </span>
                <span className="flex items-center gap-0.5 text-[11px] text-muted-foreground">
                  <span className="truncate">{count ? t.remaining(count) : absent ? t.ignored : t.complete}</span>
                  <Status
                    aria-hidden
                    className={cn(
                      "size-3 shrink-0 transition-transform",
                      count > 0 && "group-hover:translate-x-0.5",
                      complete && "text-emerald-600 dark:text-emerald-400",
                    )}
                  />
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
