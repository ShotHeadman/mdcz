import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@mdcz/ui";
import { CircleHelp } from "lucide-react";
import { useT } from "../i18n";

type NamingTemplateHelpKind = "folder" | "file" | "nfoTitle";

export function NamingTemplateHelp({ kind }: { kind: NamingTemplateHelpKind }) {
  const t = useT();
  const help = t.settings.namingTemplateHelp;
  const label = help[kind];
  // The NFO title has no file placeholders and its {number} is already raw.
  const placeholders =
    kind === "nfoTitle"
      ? Object.entries({ ...help.placeholders, "{number}": help.nfoTitleNumber }).filter(
          ([placeholder]) => placeholder !== "{rawNumber}",
        )
      : Object.entries({ ...help.placeholders, ...help.filePlaceholders });

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="text-muted-foreground hover:text-foreground"
          aria-label={help.viewPlaceholders(label)}
        >
          <CircleHelp className="size-4.5" />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-3xl gap-5 rounded-[var(--radius-quiet-xl)] border border-border/50 bg-surface-floating p-6">
        <DialogHeader className="gap-2 text-left">
          <DialogTitle>{help.placeholdersTitle(label)}</DialogTitle>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-4 overflow-y-auto pr-1 text-sm">
          <div className="overflow-hidden rounded-xl border border-border/50">
            <table className="w-full text-left text-xs">
              <thead className="bg-surface-low text-muted-foreground">
                <tr>
                  <th className="w-[220px] px-3 py-2 font-medium">{help.placeholder}</th>
                  <th className="px-3 py-2 font-medium">{help.description}</th>
                </tr>
              </thead>
              <tbody>
                {placeholders.map(([placeholder, description]) => (
                  <tr key={placeholder} className="border-t border-border/40">
                    <td className="px-3 py-2 align-top font-mono text-[11px] text-foreground">{placeholder}</td>
                    <td className="px-3 py-2 align-top leading-5 text-muted-foreground">{description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="rounded-xl border border-border/50 bg-surface-low px-3 py-2.5">
            <div className="font-numeric text-xs font-bold text-foreground">{help.notesTitle(label)}</div>
            <ul className="mt-2 space-y-1.5 text-xs leading-5 text-muted-foreground">
              {help.notes[kind].map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>
        </div>
        <DialogFooter className="gap-2">
          <DialogClose asChild>
            <Button type="button">{t.settings.gotIt}</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
