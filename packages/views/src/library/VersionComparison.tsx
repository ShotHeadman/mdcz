import { toErrorMessage } from "@mdcz/shared/error";
import { formatBytes } from "@mdcz/shared/format";
import type { ServerApiContract } from "@mdcz/shared/serverApi";
import type { LibraryEntryDto, LibraryFileDetails } from "@mdcz/shared/serverDtos";
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@mdcz/ui";
import { Columns2, LoaderCircle } from "lucide-react";
import { useRef, useState } from "react";
import { formatBitrate, formatDuration } from "../detail/detailViewAdapters";
import { useT } from "../i18n";

export function VersionComparison({
  entry,
  compare,
}: {
  entry: LibraryEntryDto;
  compare: ServerApiContract["library"]["compare"];
}) {
  const t = useT();
  const labels = t.library.comparison;
  const [results, setResults] = useState<LibraryFileDetails[]>();
  const [error, setError] = useState<string>();
  const request = useRef(0);
  const load = async (open: boolean) => {
    const id = ++request.current;
    if (!open) return;
    setResults(undefined);
    setError(undefined);
    try {
      const details = await compare({ id: entry.id });
      if (id === request.current) setResults(details);
    } catch (cause) {
      if (id === request.current) setError(toErrorMessage(cause));
    }
  };

  const formatTracks = <T,>(tracks: T[] | undefined, format: (track: T) => Array<string | number | undefined>) =>
    tracks
      ? tracks.length
        ? tracks.map((track) => format(track).filter(Boolean).join(" · ") || "—").join("\n")
        : labels.none
      : undefined;

  const columns = results
    ? entry.fileRefs.map((file) => {
        const result = results.find(({ fileId }) => fileId === file.id);
        const video = result?.video;
        return {
          file,
          warning: result?.error ?? (video ? undefined : labels.unavailable),
          values: [
            formatBytes(result?.size ?? file.size, { fractionDigits: 2 }),
            video?.width && video.height
              ? `${video.width} × ${video.height}`
              : video?.height
                ? `${video.height}p`
                : file.resolution,
            [video?.codec, video?.bitDepth && `${video.bitDepth}-bit`].filter(Boolean).join(" · "),
            formatBitrate(video?.bitrate),
            video?.frameRate && `${video.frameRate} fps`,
            formatDuration(video?.durationSeconds),
            formatTracks(video?.audio, ({ codec, language, channels }) => [
              language,
              codec,
              channels && `${channels} ch`,
            ]),
            formatTracks(video?.subtitles, ({ codec, language }) => [language, codec]),
          ],
        };
      })
    : [];
  const fields = t.detail.fields;
  const rows = [
    labels.size,
    fields.resolution,
    labels.codec,
    fields.bitrate,
    labels.frameRate,
    fields.duration,
    labels.audio,
    labels.subtitles,
  ];

  return (
    <Dialog onOpenChange={load}>
      <DialogTrigger asChild>
        <Button variant="secondary" size="sm" className="mt-1 h-7 self-start text-xs">
          <Columns2 className="size-3.5" />
          {labels.title}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-3xl grid-cols-[minmax(0,1fr)] p-4 sm:p-6">
        <DialogHeader className="min-w-0 pr-10 text-left">
          <DialogTitle>{labels.title}</DialogTitle>
          <DialogDescription className="truncate">
            {[entry.number, entry.title].filter(Boolean).join(" · ")}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="wrap-anywhere text-sm text-destructive">
            {error}
          </p>
        ) : !results ? (
          <div role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            {labels.reading}
          </div>
        ) : (
          <div className="overflow-auto rounded-xl border border-border/60">
            <table
              className="w-full table-fixed text-left text-xs sm:text-sm"
              style={{ minWidth: `${5 + columns.length * 7.25}rem` }}
            >
              <thead className="bg-surface-low">
                <tr>
                  <th scope="col" className="sticky left-0 w-20 bg-surface-low p-2 sm:w-28 sm:p-3">
                    {labels.file}
                  </th>
                  {columns.map(({ file, warning }) => (
                    <th key={file.id} scope="col" className="border-l border-border/50 p-2 align-top sm:p-3">
                      <div className="wrap-anywhere">{file.fileName}</div>
                      <div className="mt-1 wrap-anywhere text-[11px] font-normal text-muted-foreground">
                        {[file.rootDisplayName, file.directory].filter(Boolean).join(" / ")}
                      </div>
                      {warning && (
                        <div className="mt-1 wrap-anywhere text-xs font-normal text-amber-700 dark:text-amber-400">
                          {warning}
                        </div>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((label, i) => (
                  <tr key={label} className="border-t border-border/50 hover:bg-surface-low/60">
                    <th scope="row" className="sticky left-0 bg-surface p-2 font-medium text-muted-foreground sm:p-3">
                      {label}
                    </th>
                    {columns.map(({ file, values }) => (
                      <td
                        key={file.id}
                        className="border-l border-border/50 p-2 whitespace-pre-line wrap-anywhere tabular-nums sm:p-3"
                      >
                        {values[i] || "—"}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
