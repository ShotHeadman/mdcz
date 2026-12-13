import { toErrorMessage } from "@mdcz/shared/error";
import type { LibrarySortField, LibrarySortOrder } from "@mdcz/shared/libraryPagination";
import type { LibraryHealthIssue, LibrarySummaryResponse } from "@mdcz/shared/serverDtos";
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger, cn } from "@mdcz/ui";
import { ChevronDown, EyeOff, Layers, LoaderCircle, Pencil, RotateCcw, Wrench, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DisabledReason } from "../common";
import { useT } from "../i18n";
import { HEALTH_FIX_PRESETS, type LibraryFacetSelection } from "./healthIssues";

import { ResourceRings } from "./ResourceRings";

const FACET_KINDS = [
  { kind: "actor", key: "actors" },
  { kind: "studio", key: "studios" },
  { kind: "tag", key: "tags" },
] as const;

export interface LibraryBrowseControls {
  libraries: Array<{ id: string; name: string }>;
  libraryId?: string;
  summary?: LibrarySummaryResponse;
  health?: LibraryHealthIssue;
  multiVersion?: boolean;
  onMultiVersionChange: (active: boolean) => void;
  /** Lists the ignored movies in place of one issue. */
  ignored: boolean;
  facet?: LibraryFacetSelection;
  view: "list" | "wall";
  sortBy: LibrarySortField;
  sortOrder: LibrarySortOrder;
  onLibraryChange: (libraryId: string | undefined) => void;
  onHealthChange: (issue: LibraryHealthIssue | undefined) => void;
  onIgnoredChange: (ignored: boolean) => void;
  onFacetChange: (facet: LibraryFacetSelection | undefined) => void;
  onClear: () => void;
  onViewChange: (view: "list" | "wall") => void;
  onSortByChange: (sortBy: LibrarySortField) => void;
  onSortOrderChange: (sortOrder: LibrarySortOrder) => void;
  /** Why the repair cannot start now, such as a running scrape. */
  fixBlockedReason?: string;
  /** Starts a preview that repairs the movies matching `health`. */
  onFix: (issue: LibraryHealthIssue) => Promise<void>;
  /** Stops counting `health` for the movies the list shows. */
  onIgnore: (issue: LibraryHealthIssue) => Promise<void>;
  /** Counts every issue again for the ignored movies the list shows. */
  onRestore: () => Promise<void>;
}

export function LibraryBrowsePanel({
  browse,
  matchCount,
  summaryText,
  onEditAll,
}: {
  browse: LibraryBrowseControls;
  matchCount: number;
  summaryText?: string;
  onEditAll?: () => Promise<void>;
}) {
  const t = useT();
  const [facetsOpen, setFacetsOpen] = useState(false);
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [running, setRunning] = useState<"fix" | "ignore" | "restore" | "edit">();
  const { summary, health, ignored, facet, multiVersion = false } = browse;
  const showVersions = multiVersion || (summary?.multiVersion ?? 0) > 0;
  const duplicate = summary?.issues.duplicate ?? 0;
  const showDuplicate = duplicate > 0 || health === "duplicate";
  const ignoredCount = summary?.ignored ?? 0;
  const showIgnored = ignoredCount > 0 || ignored;
  const fixable = health !== undefined && HEALTH_FIX_PRESETS[health] !== undefined;
  const filtered = health !== undefined || ignored || facet !== undefined || multiVersion;
  const hasChips = showVersions || showDuplicate || showIgnored || facet;
  const run = async (action: NonNullable<typeof running>, task: () => Promise<void>) => {
    setRunning(action);
    try {
      await task();
    } catch (error) {
      toast.error(toErrorMessage(error), { id: action === "fix" ? "maintenance" : "library-health" });
    } finally {
      setRunning(undefined);
    }
  };
  const actionIcon = (action: NonNullable<typeof running>, Icon: typeof Wrench) =>
    running === action ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />;

  return (
    <Collapsible open={resourcesOpen} onOpenChange={setResourcesOpen} className="@container flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {summary && summary.resourceTotal > 0 && (
            <CollapsibleTrigger asChild>
              <Button className="h-7 gap-1 px-2 text-xs" size="sm" type="button" variant="ghost">
                {t.library.health.resources}
                <ChevronDown
                  aria-hidden
                  className={cn("size-3.5 motion-safe:transition-transform", resourcesOpen && "rotate-180")}
                />
              </Button>
            </CollapsibleTrigger>
          )}
          {health && health !== "duplicate" && !resourcesOpen && (
            <Button
              className="h-7 rounded-full border-primary px-3 text-xs"
              size="sm"
              type="button"
              variant="outline"
              onClick={() => browse.onHealthChange(undefined)}
            >
              {t.library.health.issues[health]} <X className="size-3" />
            </Button>
          )}
          {(showVersions || showDuplicate) && (
            <span className="text-xs font-semibold text-muted-foreground">{t.library.health.organize}</span>
          )}
          {showVersions && (
            <Button
              aria-pressed={multiVersion}
              className={cn(
                "h-7 rounded-full px-3 text-xs font-semibold",
                multiVersion && "border-primary text-primary",
              )}
              onClick={() => browse.onMultiVersionChange(!multiVersion)}
              size="sm"
              type="button"
              variant="outline"
            >
              <Layers className="size-3.5" />
              {t.library.multiVersion}
              <span className="font-numeric">{summary?.multiVersion ?? 0}</span>
            </Button>
          )}
          {showDuplicate && (
            <Button
              aria-pressed={health === "duplicate"}
              className={cn(
                "h-7 rounded-full px-3 text-xs font-semibold",
                health === "duplicate" && "border-primary text-primary",
              )}
              onClick={() => browse.onHealthChange(health === "duplicate" ? undefined : "duplicate")}
              size="sm"
              type="button"
              variant="outline"
            >
              {t.library.health.issues.duplicate}
              <span className="font-numeric">{duplicate}</span>
            </Button>
          )}
          {showIgnored ? (
            <Button
              aria-pressed={ignored}
              className={cn(
                "h-7 rounded-full border-dashed px-3 text-xs font-semibold text-muted-foreground",
                ignored && "border-primary text-primary",
              )}
              onClick={() => browse.onIgnoredChange(!ignored)}
              size="sm"
              type="button"
              variant="outline"
            >
              {t.library.health.ignored}
              <span className="font-numeric">{ignoredCount}</span>
            </Button>
          ) : null}
          {facet ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/5 px-2.5 py-0.5 text-xs text-foreground">
              <span className="text-muted-foreground">
                {t.library.facets[FACET_KINDS.find(({ kind }) => kind === facet.kind)?.key ?? "actors"]}:
              </span>
              <strong>{facet.name}</strong>
            </span>
          ) : null}
          {filtered ? (
            <Button
              className="h-7 gap-1 px-2.5 text-xs text-muted-foreground hover:text-foreground"
              onClick={browse.onClear}
              size="sm"
              type="button"
              variant="ghost"
            >
              <X className="h-3.5 w-3.5" />
              {t.library.health.clear}
            </Button>
          ) : null}
          {!hasChips && summaryText ? (
            <span className="font-numeric text-xs text-muted-foreground">{summaryText}</span>
          ) : null}
        </div>

        <div className="ml-auto flex items-center gap-3">
          {onEditAll && (
            <Button
              disabled={running !== undefined || matchCount === 0}
              size="sm"
              variant="outline"
              onClick={() => run("edit", onEditAll)}
            >
              {actionIcon("edit", Pencil)}
              {t.library.edit.all(matchCount)}
            </Button>
          )}
          {hasChips && summaryText ? (
            <span className="hidden font-numeric text-xs text-muted-foreground sm:inline">{summaryText}</span>
          ) : null}
          <Button
            aria-expanded={facetsOpen}
            className="h-7 gap-1 px-3 text-xs"
            onClick={() => setFacetsOpen((open) => !open)}
            size="sm"
            type="button"
            variant="ghost"
          >
            {t.library.facets.title}
            <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", facetsOpen && "rotate-180")} />
          </Button>
        </div>
      </div>

      {summary && summary.resourceTotal > 0 && (
        <CollapsibleContent>
          <ResourceRings
            compact
            summary={summary}
            active={health}
            onSelect={(issue) => browse.onHealthChange(health === issue ? undefined : issue)}
          />
        </CollapsibleContent>
      )}
      {facetsOpen && summary ? (
        <div className="grid gap-4 rounded-quiet-lg border border-border/40 bg-surface p-4 md:grid-cols-3">
          {FACET_KINDS.map(({ kind, key }) => (
            <div className="min-w-0" key={kind}>
              <h3 className="mb-2 text-xs font-bold tracking-wide text-muted-foreground uppercase">
                {t.library.facets[key]}
              </h3>
              {summary.facets[key].length === 0 ? (
                <p className="text-xs text-muted-foreground">{t.library.facets.none}</p>
              ) : (
                <div className="flex max-h-48 flex-wrap gap-1.5 overflow-y-auto">
                  {summary.facets[key].map(({ name, count }) => {
                    const active = facet?.kind === kind && facet.name === name;
                    return (
                      <Button
                        aria-pressed={active}
                        className={cn(
                          "h-6 max-w-full rounded-full px-2.5 text-[11px]",
                          active && "border-primary text-primary",
                        )}
                        key={name}
                        onClick={() => browse.onFacetChange(active ? undefined : { kind, name })}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        <span className="truncate">{name}</span>
                        <span className="font-numeric text-muted-foreground">{count}</span>
                      </Button>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      ) : null}

      {(health !== undefined || ignored) && matchCount > 0 ? (
        <div className="flex flex-wrap items-center gap-3 rounded-quiet-lg border border-border/40 bg-surface-low/60 px-4 py-3">
          {health !== undefined && fixable ? (
            <DisabledReason reason={browse.fixBlockedReason}>
              <Button
                disabled={running !== undefined || browse.fixBlockedReason !== undefined}
                onClick={() => run("fix", () => browse.onFix(health))}
                size="sm"
                type="button"
              >
                {actionIcon("fix", Wrench)}
                {t.library.health.fix(matchCount)}
              </Button>
            </DisabledReason>
          ) : null}
          {health !== undefined ? (
            <Button
              disabled={running !== undefined}
              onClick={() => run("ignore", () => browse.onIgnore(health))}
              size="sm"
              type="button"
              variant={fixable ? "secondary" : "default"}
            >
              {actionIcon("ignore", EyeOff)}
              {t.library.health.ignore(matchCount)}
            </Button>
          ) : (
            <Button
              disabled={running !== undefined}
              onClick={() => run("restore", browse.onRestore)}
              size="sm"
              type="button"
            >
              {actionIcon("restore", RotateCcw)}
              {t.library.health.restore(matchCount)}
            </Button>
          )}
          {health !== undefined ? (
            <span className="flex flex-col text-xs text-muted-foreground">
              {fixable ? <span>{t.library.health.fixHint}</span> : null}
              <span>{t.library.health.ignoreHint}</span>
            </span>
          ) : (
            <span className="flex flex-col text-xs text-muted-foreground">
              <span>{t.library.health.restoreHint}</span>
            </span>
          )}
        </div>
      ) : null}
    </Collapsible>
  );
}
