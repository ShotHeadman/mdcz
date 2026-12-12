import { toErrorMessage } from "@mdcz/shared/error";
import type { SubtitleMatchResult } from "@mdcz/shared/toolTypes";
import { Button } from "@mdcz/ui";
import { Captions, CircleAlert, CircleCheck, FolderOpen, LoaderCircle } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { confirmDialog } from "../../common";
import { useT } from "../../i18n";
import { PathAutocompleteInput, type PathAutocompleteResult } from "../../path";
import { ToolField } from "../ToolScaffold";

export interface SubtitleMatcherDetailProps {
  loadDirectorySuggestions?: (path: string) => Promise<PathAutocompleteResult>;
  onBrowseDirectory?: () => Promise<string | null>;
  onMatch: (input: { directory: string; dryRun: boolean }) => Promise<SubtitleMatchResult>;
}

export function SubtitleMatcherDetail({
  loadDirectorySuggestions,
  onBrowseDirectory,
  onMatch,
}: SubtitleMatcherDetailProps) {
  const t = useT();
  const text = t.tools.subtitleMatcher;
  const inputId = useId();
  const [directory, setDirectory] = useState("");
  const [phase, setPhase] = useState<"matching" | "copying" | null>(null);
  const [result, setResult] = useState<SubtitleMatchResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (event: FormEvent) => {
    event.preventDefault();
    const input = { directory: directory.trim() };
    setResult(null);
    setError(null);
    setPhase("matching");
    try {
      const plan = await onMatch({ ...input, dryRun: true });
      if (!plan.copied) return setResult(plan);
      setPhase(null);
      const confirmed = await confirmDialog({
        title: text.confirmTitle(plan.copied),
        description: text.confirmDescription(plan.movies, text.skipped(plan)),
        confirmLabel: text.confirmCopy,
      });
      if (!confirmed) return;
      setPhase("copying");
      setResult(await onMatch({ ...input, dryRun: false }));
    } catch (cause) {
      setError(toErrorMessage(cause));
    } finally {
      setPhase(null);
    }
  };

  const headline =
    result &&
    (result.copied
      ? text.done(result.copied, result.movies)
      : result.failed
        ? text.copyFailed
        : result.existing + result.unmatched
          ? text.nothingToCopy
          : text.noSubtitles);

  return (
    <div className="space-y-5">
      <form className="rounded-quiet-lg bg-surface-low/90 p-4 md:p-5" onSubmit={(event) => void run(event)}>
        <ToolField label={text.directory} htmlFor={inputId}>
          <div className="flex flex-col gap-3 sm:flex-row">
            <PathAutocompleteInput
              id={inputId}
              value={directory}
              onChange={setDirectory}
              disabled={phase !== null}
              loadSuggestions={loadDirectorySuggestions}
              placeholder={text.directoryPlaceholder}
              inputClassName="h-11 rounded-quiet-sm border-none bg-surface-floating px-4 shadow-none focus-visible:ring-2 focus-visible:ring-ring/30"
            />
            {onBrowseDirectory && (
              <Button
                type="button"
                variant="secondary"
                className="h-11 rounded-quiet-capsule bg-surface-floating px-5 text-sm font-semibold hover:bg-surface-raised/75"
                disabled={phase !== null}
                onClick={async () => {
                  const selected = await onBrowseDirectory();
                  if (selected) setDirectory(selected);
                }}
              >
                <FolderOpen className="h-4 w-4" />
                {t.tools.browseDirectory}
              </Button>
            )}
            <Button
              type="submit"
              className="h-11 min-w-32 rounded-quiet-capsule px-6 text-sm font-semibold"
              disabled={phase !== null || !directory.trim()}
            >
              {phase && <LoaderCircle className="h-4 w-4 animate-spin" />}
              {phase ? text[phase] : text.match}
            </Button>
          </div>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{text.hint}</p>
        </ToolField>
      </form>

      {error && (
        <div role="alert" className="flex items-start gap-3 rounded-quiet-lg bg-destructive/8 p-4 md:px-5">
          <CircleAlert className="h-5 w-5 shrink-0 text-destructive" />
          <p className="min-w-0 text-sm leading-5 text-destructive wrap-anywhere">{error}</p>
        </div>
      )}

      {result && (
        <div role="status" className="flex items-start gap-3 rounded-quiet-lg bg-surface-low/90 p-4 md:px-5">
          {result.failed ? (
            <CircleAlert className="h-5 w-5 shrink-0 text-destructive" />
          ) : result.copied ? (
            <CircleCheck className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <Captions className="h-5 w-5 shrink-0 text-muted-foreground" />
          )}
          <div className="space-y-1">
            <p className="text-sm font-semibold leading-5 text-foreground">{headline}</p>
            <p className="text-xs leading-5 text-muted-foreground empty:hidden">{text.skipped(result)}</p>
          </div>
        </div>
      )}
    </div>
  );
}
