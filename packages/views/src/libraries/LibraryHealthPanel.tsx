import { toErrorMessage } from "@mdcz/shared/error";
import type { LibraryFileCheck, LibraryHealthIssue, LibrarySummaryResponse } from "@mdcz/shared/serverDtos";
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger, cn } from "@mdcz/ui";
import {
  Activity,
  ChevronRight,
  Copy,
  Download,
  Inbox,
  Layers,
  LoaderCircle,
  RefreshCw,
  ScanLine,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatDateTime, useT } from "../i18n";
import { ResourceRings } from "../library/ResourceRings";

export interface LibraryHealthPanelProps {
  summary: LibrarySummaryResponse | undefined;
  pendingCount: number;
  result?: LibraryFileCheck | null;
  onCheckFiles: (cancel: boolean) => Promise<void>;
  onViewFile: (fileId: string) => void;
  onRebuildLink: (fileId: string, linkId: string) => Promise<void>;
  onImport: () => void;
  onViewIssue: (issue: LibraryHealthIssue) => void;
  onViewVersions: () => void;
  onViewPending: () => void;
}

export function LibraryHealthPanel({
  summary,
  pendingCount,
  result,
  onCheckFiles,
  onViewFile,
  onRebuildLink,
  onImport,
  onViewIssue,
  onViewVersions,
  onViewPending,
}: LibraryHealthPanelProps) {
  const t = useT();
  const h = t.libraries.health;
  const [open, setOpen] = useState(false);
  const checking = result?.status === "running";
  const [busy, setBusy] = useState<string>();
  const [actionError, setError] = useState<string>();
  const error = actionError ?? result?.error;
  const wasChecking = useRef(false);
  useEffect(() => {
    if (wasChecking.current && (result?.problems.length || result?.error)) setOpen(true);
    wasChecking.current = checking;
  }, [checking, result]);
  if (!summary) return null;
  const problems = result?.problems ?? [];
  const affected = new Set(
    problems
      .filter(({ reason }) => reason !== "customTarget" && reason !== "inaccessible" && reason !== "unregistered")
      .map(({ movieId }) => movieId),
  ).size;
  const healthy = !!result?.checkedAt && !problems.length;
  const Status = healthy ? ShieldCheck : affected ? ShieldAlert : Activity;
  let status = result || error ? h.incomplete : h.unchecked;
  if (checking) status = `${h.checking} ${result.current} / ${result.total}`;
  else if (result?.status === "cancelled" && !result.checkedAt) status = h.cancelled;
  else if (affected) status = h.affected(affected);
  else if (healthy) status = h.healthy;
  const act = async (action: string, run: () => Promise<void>) => {
    setBusy(action);
    setError(undefined);
    try {
      await run();
    } catch (cause) {
      setError(toErrorMessage(cause));
      setOpen(true);
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <Collapsible
      open={summary.total === 0 || open}
      onOpenChange={setOpen}
      className="@container mt-4 border-t border-border/60 pt-3"
    >
      {summary.total === 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm text-muted-foreground">{h.notImported}</span>
          <Button onClick={onImport} size="sm" type="button" variant="secondary">
            <Download className="size-3.5" />
            {h.import}
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <CollapsibleTrigger className="group flex min-h-7 flex-1 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 rounded-md text-left hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
            <span className="inline-flex items-center gap-1 font-semibold text-foreground">
              <ChevronRight
                aria-hidden
                className="size-3.5 motion-safe:transition-transform group-data-[state=open]:rotate-90"
              />
              {h.title}
            </span>
            <span
              role="status"
              className={cn(
                "flex items-center gap-1.5 font-semibold",
                healthy && "text-emerald-700 dark:text-emerald-400",
                affected > 0 && "text-destructive",
              )}
            >
              <Status className="size-4" />
              {status}
            </span>
            {result?.status === "cancelled" && result.checkedAt && <span>{h.cancelled}</span>}
            <span className="hidden @md:inline">{h.movies(summary.total)}</span>
            {result?.checkedAt && (
              <span className="font-numeric">
                {h.lastCheck}{" "}
                {formatDateTime(result.checkedAt, {
                  year: "numeric",
                  month: "2-digit",
                  day: "2-digit",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            )}
          </CollapsibleTrigger>
          <Button
            className="h-7 shrink-0 px-2 text-xs"
            variant="ghost"
            size="sm"
            onClick={() => act(checking ? "cancel" : "check", () => onCheckFiles(checking))}
            disabled={!!busy}
          >
            {checking ? (
              <LoaderCircle className="size-3.5 animate-spin" />
            ) : result ? (
              <RefreshCw className="size-3.5" />
            ) : (
              <ScanLine className="size-3.5" />
            )}
            {checking ? t.common.cancel : result ? h.recheck : h.check}
          </Button>
        </div>
      )}
      <CollapsibleContent className="space-y-3 [&:not(:empty)]:pt-3">
        {error && (
          <p role="alert" className="break-words text-xs text-destructive">
            {error}
          </p>
        )}
        {problems.length > 0 && (
          <ul className="max-h-40 divide-y divide-border/50 overflow-auto text-xs">
            {problems.map(({ fileId, path, reason, repairableLinkId }) => (
              <li key={JSON.stringify([fileId, path, reason])} className="flex flex-wrap items-center gap-x-3 py-1.5">
                <div className="grid min-w-0 flex-1 basis-48 gap-1">
                  <span className="font-semibold">{h.reasons[reason]}</span>
                  <span className="break-all font-mono text-muted-foreground">{path}</span>
                </div>
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => onViewFile(fileId)}>
                    {h.viewFile}
                  </Button>
                  {repairableLinkId && (
                    <Button
                      variant="secondary"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      disabled={!!busy}
                      onClick={() => act(repairableLinkId, () => onRebuildLink(fileId, repairableLinkId))}
                    >
                      {busy === repairableLinkId && <LoaderCircle className="size-3.5 animate-spin" />}
                      {h.rebuildLink}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <ResourceRings summary={summary} onSelect={onViewIssue} />
        {summary.multiVersion > 0 || summary.issues.duplicate > 0 || pendingCount > 0 ? (
          <div className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
            <span className="font-semibold">{t.library.health.organize}</span>
            {summary.multiVersion > 0 && (
              <Button className="h-7 gap-1.5 px-2 text-xs" variant="ghost" size="sm" onClick={onViewVersions}>
                <Layers className="size-3.5" />
                {t.library.multiVersion}
                <span className="font-numeric font-bold text-foreground">{summary.multiVersion}</span>
                <ChevronRight className="size-3" />
              </Button>
            )}
            {summary.issues.duplicate > 0 && (
              <Button
                className="h-7 gap-1.5 px-2 text-xs"
                variant="ghost"
                size="sm"
                onClick={() => onViewIssue("duplicate")}
              >
                <Copy className="size-3.5" />
                {t.library.health.issues.duplicate}
                <span className="font-numeric font-bold text-foreground">{summary.issues.duplicate}</span>
                <ChevronRight className="size-3" />
              </Button>
            )}
            {pendingCount > 0 && (
              <Button className="h-7 gap-1.5 px-2 text-xs" variant="ghost" size="sm" onClick={onViewPending}>
                <Inbox className="size-3.5" />
                {h.pending(pendingCount)}
                <ChevronRight className="size-3" />
              </Button>
            )}
          </div>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}
