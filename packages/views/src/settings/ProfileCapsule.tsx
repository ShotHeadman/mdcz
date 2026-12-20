import { cn, Popover, PopoverContent, PopoverTrigger } from "@mdcz/ui";
import {
  Check,
  ChevronDown,
  Download,
  type LucideIcon,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useT } from "../i18n";
import { useSettingsInFlightSaves } from "./SettingsServices";

interface ProfileCapsuleProps {
  profiles: string[];
  activeProfile: string | null;
  isLoading?: boolean;
  isBusy?: boolean;
  onSwitchProfile: (name: string) => void;
  onCreateProfile: () => void;
  onDeleteProfile: (name: string) => void;
  onResetConfig: () => void;
  onExportProfile: (options?: { redactSecrets?: boolean }) => void;
  onImportProfile: () => void;
  className?: string;
}

export function ProfileCapsule({
  profiles,
  activeProfile,
  isLoading = false,
  isBusy = false,
  onSwitchProfile,
  onCreateProfile,
  onDeleteProfile,
  onResetConfig,
  onExportProfile,
  onImportProfile,
  className,
}: ProfileCapsuleProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const visibleProfiles = useMemo(() => profiles.filter((profile) => profile.length > 0), [profiles]);
  const resolvedActiveProfile = activeProfile?.trim() || visibleProfiles[0] || "default";
  // Profile actions read or replace the whole config file, so a field auto-save still in flight would be lost or
  // exported stale.
  const disabled = isBusy || useSettingsInFlightSaves() > 0;

  const runAction = (action: () => void) => {
    setOpen(false);
    action();
  };

  if (isLoading) {
    return (
      <div
        aria-busy="true"
        className={cn(
          "inline-flex h-9 items-center gap-2 rounded-[var(--radius-quiet-capsule)] bg-surface-low px-4 text-sm text-muted-foreground",
          className,
        )}
      >
        <span className="h-3 w-24 animate-pulse rounded-full bg-foreground/10" />
        <ChevronDown className="h-4 w-4 opacity-40" />
      </div>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={disabled}
        aria-busy={disabled}
        className={cn(
          "inline-flex h-9 items-center gap-2 rounded-[var(--radius-quiet-capsule)] bg-surface-low px-4 text-sm",
          "text-foreground outline-none transition-colors enabled:hover:bg-surface-raised disabled:cursor-wait",
          "focus-visible:ring-2 focus-visible:ring-ring/40",
          className,
        )}
      >
        <span className="max-w-[140px] truncate font-medium">{resolvedActiveProfile}</span>
        <ChevronDown className="h-4 w-4 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        className="w-72 rounded-[var(--radius-quiet-lg)] border border-border/40 bg-surface-floating p-2 shadow-[0_24px_70px_-32px_rgba(15,23,42,0.45)]"
      >
        {/* A menu opened before a save started must not stay actionable while it runs. */}
        <fieldset disabled={disabled}>
          {visibleProfiles.length > 0 && (
            <div className="space-y-0.5 pb-2">
              <div className="px-2 pb-1 text-[10px] font-medium uppercase tracking-[0.22em] text-muted-foreground">
                {t.settings.profiles.menuTitle}
              </div>
              {visibleProfiles.map((profile) => {
                const isActive = profile === resolvedActiveProfile;
                return (
                  <div key={profile} className="group flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => runAction(() => onSwitchProfile(profile))}
                      className={cn(
                        "flex min-w-0 flex-1 items-center justify-between rounded-[var(--radius-quiet-sm)] px-2 py-1.5 text-left text-sm outline-none",
                        "transition-colors hover:bg-surface-low focus-visible:bg-surface-low",
                        "disabled:pointer-events-none disabled:opacity-50",
                        isActive && "bg-surface-low",
                      )}
                    >
                      <span className="truncate">{profile}</span>
                      {isActive && <Check className="h-3.5 w-3.5 shrink-0 text-foreground" />}
                    </button>
                    {!isActive && (
                      <button
                        type="button"
                        aria-label={t.settings.profiles.deleteProfileAction(profile)}
                        onClick={() => runAction(() => onDeleteProfile(profile))}
                        className={cn(
                          "inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-quiet-sm)] text-muted-foreground outline-none",
                          "opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100",
                          "hover:bg-destructive/10 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring/40",
                          "disabled:pointer-events-none disabled:opacity-50",
                        )}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <div className="h-px bg-border/50" />
          <div className="space-y-0.5 pt-2">
            <MenuAction icon={Plus} label={t.settings.profiles.create} onClick={() => runAction(onCreateProfile)} />
            <MenuAction
              icon={Upload}
              label={t.settings.profiles.importMenu}
              onClick={() => runAction(onImportProfile)}
            />
            <MenuAction
              icon={Download}
              label={t.settings.profiles.exportMenu}
              onClick={() => runAction(() => onExportProfile())}
            />
            <MenuAction
              icon={ShieldCheck}
              label={t.settings.profiles.exportRedactedMenu}
              onClick={() => runAction(() => onExportProfile({ redactSecrets: true }))}
            />
            <MenuAction
              icon={RotateCcw}
              label={t.settings.profiles.resetDefaults}
              onClick={() => runAction(onResetConfig)}
            />
          </div>
        </fieldset>
      </PopoverContent>
    </Popover>
  );
}

interface MenuActionProps {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
}

function MenuAction({ icon: Icon, label, onClick }: MenuActionProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2 rounded-[var(--radius-quiet-sm)] px-2 py-1.5 text-left text-sm outline-none",
        "transition-colors hover:bg-surface-low focus-visible:bg-surface-low",
        "disabled:pointer-events-none disabled:opacity-50",
      )}
    >
      <Icon className="h-3.5 w-3.5 text-muted-foreground" />
      <span>{label}</span>
    </button>
  );
}
