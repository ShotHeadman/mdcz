import { Collapsible, CollapsibleContent, CollapsibleTrigger, cn } from "@mdcz/ui";
import { ChevronDown } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { CrossFieldBanner } from "./CrossFieldBanner";
import { useOptionalSettingsSearch } from "./SettingsSearchContext";
import { type FieldEntry, isFieldAnchor } from "./settingsRegistry";
import { useOptionalToc } from "./TocContext";
import { useCrossFieldErrors } from "./useCrossFieldErrors";

interface SectionAnchorProps {
  id: string;
  title: string;
  description?: string;
  children: ReactNode;
}

export function SectionAnchor({ id, title, description, children }: SectionAnchorProps) {
  const toc = useOptionalToc();
  const search = useOptionalSettingsSearch();
  const [open, setOpen] = useState(true);
  const resolvedOpen = search?.hasActiveFilters || open;
  const hiddenBySearch = isFieldAnchor(id) && search ? !search.isAnchorVisible(id) : false;
  const registerSection = toc?.register;

  useEffect(() => {
    if (hiddenBySearch || !registerSection) {
      return;
    }
    return registerSection({ id, label: title });
  }, [hiddenBySearch, id, registerSection, title]);

  if (hiddenBySearch) {
    return null;
  }

  return (
    <section data-toc-id={id} id={`settings-${id}`} className="scroll-mt-28">
      <Collapsible open={resolvedOpen} onOpenChange={setOpen}>
        <header className="mb-4 flex items-start gap-4 py-1">
          <div className="min-w-0 flex-1">
            <h2 className="font-numeric text-[1.5rem] font-bold tracking-[-0.03em] text-foreground md:text-[1.75rem]">
              {title}
            </h2>
            {description && <p className="mt-1.5 max-w-xl text-sm leading-6 text-muted-foreground">{description}</p>}
          </div>
          <CollapsibleTrigger
            aria-label={title}
            className="mt-1 inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border/50 bg-surface-low text-muted-foreground outline-none transition-colors hover:bg-surface-raised hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/20"
          >
            <ChevronDown
              className={cn("size-4 transition-transform duration-200", resolvedOpen ? "rotate-0" : "-rotate-90")}
            />
          </CollapsibleTrigger>
        </header>
        {isFieldAnchor(id) && <SectionBanner sectionKey={id} />}
        <CollapsibleContent className="data-[state=closed]:animate-none data-[state=open]:animate-none">
          <div className="space-y-1">{children}</div>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}

function SectionBanner({ sectionKey }: { sectionKey: FieldEntry["anchor"] }) {
  const errors = useCrossFieldErrors(sectionKey);
  return <CrossFieldBanner errors={errors} />;
}
