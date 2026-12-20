import { type ReactNode, useRef } from "react";
import { useT } from "../i18n";
import { FloatingToc } from "./FloatingToc";
import { ProfileCapsule } from "./ProfileCapsule";
import { SettingsSearch } from "./SettingsSearch";
import { useOptionalSettingsSearch } from "./SettingsSearchContext";
import { TocProvider } from "./TocContext";

interface SettingsLayoutProps {
  searchDisabled?: boolean;
  profiles: string[];
  activeProfile: string | null;
  profileLoading?: boolean;
  profileBusy?: boolean;
  onSwitchProfile: (name: string) => void;
  onCreateProfile: () => void;
  onDeleteProfile: (name: string) => void;
  onResetConfig: () => void;
  onExportProfile: (options?: { redactSecrets?: boolean }) => void;
  onImportProfile: () => void;
  children: ReactNode;
}

export function SettingsLayout({
  searchDisabled = false,
  profiles,
  activeProfile,
  profileLoading = false,
  profileBusy = false,
  onSwitchProfile,
  onCreateProfile,
  onDeleteProfile,
  onResetConfig,
  onExportProfile,
  onImportProfile,
  children,
}: SettingsLayoutProps) {
  const t = useT();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const search = useOptionalSettingsSearch();
  const hasFilterBadge = search?.hasActiveFilters || search?.isAdvancedVisible;
  const headerMetaContent = (() => {
    if (search?.hasActiveFilters) {
      return t.settings.layout.matchCount(search.resultCount);
    }
    if (search?.isAdvancedVisible) {
      return t.settings.layout.showingAdvanced;
    }
    return null;
  })();

  return (
    <TocProvider scrollContainerRef={scrollContainerRef}>
      <div className="flex h-full flex-col bg-surface-canvas overflow-hidden">
        <header className="sticky top-0 z-30 shrink-0 border-b border-border/40 bg-surface-canvas/85 backdrop-blur-md">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-3 md:px-10">
            <div className="flex items-center gap-3 min-w-0">
              <h1 className="font-numeric text-base font-bold tracking-tight text-foreground select-none">
                {t.settings.layout.title}
              </h1>
              {hasFilterBadge && headerMetaContent && (
                <span className="inline-flex items-center rounded-full bg-surface-low border border-border/50 px-2.5 py-0.5 text-xs font-medium text-muted-foreground animate-in fade-in duration-200">
                  {headerMetaContent}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <SettingsSearch disabled={searchDisabled} />
              <ProfileCapsule
                profiles={profiles}
                activeProfile={activeProfile}
                isLoading={profileLoading}
                isBusy={profileBusy}
                onSwitchProfile={onSwitchProfile}
                onCreateProfile={onCreateProfile}
                onDeleteProfile={onDeleteProfile}
                onResetConfig={onResetConfig}
                onExportProfile={onExportProfile}
                onImportProfile={onImportProfile}
              />
            </div>
          </div>
        </header>

        <div ref={scrollContainerRef} className="flex-1 overflow-y-auto scroll-smooth">
          <div className="mx-auto flex max-w-6xl gap-6 px-6 pb-24 pt-8 md:px-10">
            <div className="min-w-0 flex-1">{children}</div>
            <FloatingToc />
          </div>
        </div>
      </div>
    </TocProvider>
  );
}
