import { LIBRARY_HEALTH_ISSUES, type LibraryEntryDto, type LibraryHealthIssue } from "@mdcz/shared/serverDtos";
import { useLoad } from "../common/useLoad";
import { useT } from "../i18n";
import { HEALTH_FIX_PRESETS } from "../library/healthIssues";
import {
  type BriefCardProps,
  CardRow,
  CardShell,
  findDrop,
  LibrarySelect,
  OptionSelect,
  useConfirm,
} from "./cardParts";

const LISTED_MOVIES = 6;

/** A repair of the movies one library health issue lists: the refresh the library page's Fix starts. */
export function HealthRepairCard({ cell, libraries, port, onChange, onConfirmed }: BriefCardProps) {
  const t = useT();
  const issue = cell.params.issue as LibraryHealthIssue | undefined;
  const libraryId = typeof cell.params.libraryId === "string" ? cell.params.libraryId : undefined;
  const movies = useLoad(
    async () =>
      issue
        ? await port.moviePage({ libraryId, health: issue }, LISTED_MOVIES)
        : { entries: [] as LibraryEntryDto[], total: 0 },
    JSON.stringify([issue, libraryId]),
  );
  const { entries, total } = movies.data ?? { entries: null, total: 0 };
  const { confirming, error, run } = useConfirm();

  const presetId = issue ? HEALTH_FIX_PRESETS[issue] : undefined;

  return (
    <CardShell
      confirmLabel={t.brief.card.confirm.repairIssue(total)}
      confirmDisabled={!presetId || total === 0}
      confirming={confirming}
      error={error ?? movies.error ?? (issue && !presetId ? t.brief.card.noRepair : null)}
      onConfirm={() => {
        if (!presetId || !issue) return;
        void run(async () =>
          onConfirmed({
            kind: "maintenance",
            sessionId: await port.startMaintenance({ libraryFilter: { libraryId, health: issue }, presetId }),
          }),
        );
      }}
    >
      <CardRow label={t.brief.params.issue} dropped={findDrop(cell, "issue")}>
        {(id) => (
          <OptionSelect
            id={id}
            value={issue}
            placeholder={t.brief.card.chooseIssue}
            options={LIBRARY_HEALTH_ISSUES.map((value) => ({ value, label: t.library.health.issues[value] }))}
            onChange={(value) => onChange({ issue: value })}
          />
        )}
      </CardRow>
      <CardRow label={t.brief.params.libraryId} dropped={findDrop(cell, "libraryId")}>
        {(id) => (
          <LibrarySelect
            id={id}
            libraries={libraries}
            value={libraryId}
            placeholder={t.brief.card.chooseLibrary}
            emptyLabel={t.brief.card.allLibraries}
            onChange={(next) => onChange({ libraryId: next })}
          />
        )}
      </CardRow>
      <CardRow label={t.brief.card.moviesLabel}>
        {() => (
          <p className="text-sm leading-5 sm:pt-2.5">
            {entries === null
              ? t.brief.card.loading
              : entries.length === 0
                ? t.brief.card.noMovies
                : entries.map((entry) => entry.number || entry.title || entry.id).join(" · ") +
                  (total > entries.length ? ` · +${total - entries.length}` : "")}
          </p>
        )}
      </CardRow>
    </CardShell>
  );
}
