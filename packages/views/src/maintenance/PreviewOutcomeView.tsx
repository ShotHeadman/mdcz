import type { MaintenancePreviewItem } from "@mdcz/shared/types";
import { ArrowRight } from "lucide-react";
import { useT } from "../i18n";

/** What applying a preview does to the movie besides its field and path changes. */
export function PreviewOutcomeView({ preview }: { preview?: MaintenancePreviewItem }) {
  const t = useT();
  if (!preview) return null;

  const { additions, poster, landscape, nfoTitle, translationError } = preview;
  const notices = [
    additions?.length && t.maintenance.willAdd(additions.map((kind) => t.maintenance.additions[kind])),
    poster && (poster === "redraw" ? t.maintenance.posterRedrawNotice : t.maintenance.posterKeptNotice),
    landscape && (landscape === "draw" ? t.maintenance.landscapeDrawNotice : t.maintenance.landscapeRemoveNotice),
    nfoTitle?.status === "kept" ? t.maintenance.nfoTitleKeptNotice : undefined,
  ].filter((notice) => typeof notice === "string" && notice);

  return (
    <>
      {(notices.length > 0 || translationError) && (
        <section className="space-y-2 rounded-quiet-lg bg-surface-low/75 p-4 text-sm text-foreground md:p-5">
          {translationError && (
            <p className="wrap-anywhere text-amber-600 dark:text-amber-400">
              {t.maintenance.translationFailed(translationError)}
            </p>
          )}
          {notices.map((notice) => (
            <p key={notice}>{notice}</p>
          ))}
        </section>
      )}
      {nfoTitle?.status === "update" && (
        <section className="rounded-quiet-lg bg-surface-low/75 p-4 text-sm text-foreground md:p-5">
          <div className="mb-3 font-semibold tracking-tight">{t.maintenance.nfoTitle}</div>
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-center">
            <p className="wrap-anywhere text-muted-foreground">{nfoTitle.current}</p>
            <ArrowRight className="h-4 w-4 text-muted-foreground" />
            <p className="wrap-anywhere">{nfoTitle.next}</p>
          </div>
        </section>
      )}
    </>
  );
}
