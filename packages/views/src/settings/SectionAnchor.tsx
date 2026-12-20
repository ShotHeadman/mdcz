import { type ReactNode, useEffect } from "react";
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
      <header className="mb-4 py-1">
        <h2 className="font-numeric text-[1.5rem] font-bold tracking-[-0.03em] text-foreground md:text-[1.75rem]">
          {title}
        </h2>
        {description && <p className="mt-1.5 max-w-xl text-sm leading-6 text-muted-foreground">{description}</p>}
      </header>
      {isFieldAnchor(id) && <SectionBanner sectionKey={id} />}
      <div className="space-y-1">{children}</div>
    </section>
  );
}

function SectionBanner({ sectionKey }: { sectionKey: FieldEntry["anchor"] }) {
  const errors = useCrossFieldErrors(sectionKey);
  return <CrossFieldBanner errors={errors} />;
}
