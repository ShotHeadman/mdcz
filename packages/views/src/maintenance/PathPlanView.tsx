import type { MaintenanceFileOutcome, PathDiff } from "@mdcz/shared/types";
import { ArrowRight, CheckCircle2, Route } from "lucide-react";
import { useT } from "../i18n";

export interface PathPlanViewProps {
  pathDiff?: PathDiff | null;
  affectedFiles?: MaintenanceFileOutcome["affectedFiles"];
}

export function PathPlanView({ pathDiff, affectedFiles }: PathPlanViewProps) {
  const t = useT();
  const movedFiles = (affectedFiles ?? []).filter((file) => file.targetPath !== file.currentPath);
  const entries =
    movedFiles.length > 0
      ? movedFiles
      : pathDiff?.changed
        ? [{ fileId: pathDiff.fileId, currentPath: pathDiff.currentVideoPath, targetPath: pathDiff.targetVideoPath }]
        : [];

  if (entries.length === 0 && !pathDiff) return null;

  return (
    <section className="rounded-quiet-lg bg-surface-low/75 p-5">
      <div className="mb-4 flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground">
        <Route className="h-4 w-4 text-primary" />
        {t.maintenance.pathChange}
      </div>
      <div className="space-y-3">
        {entries.length > 0 ? (
          entries.map((file) => (
            <div
              key={file.fileId}
              className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-start"
            >
              <div className="rounded-quiet bg-surface-floating p-3">
                <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
                  {t.maintenance.currentPath}
                </div>
                <div className="wrap-anywhere font-mono text-[11px] leading-relaxed">{file.currentPath}</div>
              </div>
              <div className="flex items-center justify-center py-4 text-muted-foreground">
                <ArrowRight className="h-4 w-4" />
              </div>
              <div className="rounded-quiet bg-surface-floating p-3 ring-1 ring-primary/10">
                <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
                  {t.maintenance.targetPath}
                </div>
                <div className="wrap-anywhere font-mono text-[11px] leading-relaxed">{file.targetPath}</div>
              </div>
            </div>
          ))
        ) : (
          <div className="flex items-center gap-2 rounded-quiet bg-emerald-50/90 px-3 py-2 text-sm text-emerald-700">
            <CheckCircle2 className="h-4 w-4" />
            {t.maintenance.pathAlreadyCompliant}
          </div>
        )}
      </div>
    </section>
  );
}
