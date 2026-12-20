import { toErrorMessage } from "@mdcz/shared/error";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useT } from "../i18n";
import { toConfigErrorMessage } from "./autoSaveUtils";
import { SettingsEditor } from "./SettingsEditor";
import { SettingsLayout } from "./SettingsLayout";
import { SettingsProfileDialogs, type SettingsProfileImportMode } from "./SettingsProfileDialogs";
import { type SettingsServices, SettingsServicesProvider } from "./SettingsServices";
import type { FieldAnchor } from "./settingsRegistry";

export interface SettingsProfileActions {
  reset: () => Promise<unknown>;
  create: (name: string, options?: { copyFromActive?: boolean }) => Promise<unknown>;
  switch: (name: string) => Promise<unknown>;
  delete: (name: string) => Promise<unknown>;
  /** Resolves to null when the user cancels the save dialog. */
  export: (name: string, options?: { redactSecrets?: boolean }) => Promise<{ profileName: string } | null>;
  /** Resolves to null when the user cancels the file picker. */
  pickImportFile: () => Promise<{ path: string; label: string } | null>;
  import: (input: {
    path: string;
    name: string;
    overwrite: boolean;
  }) => Promise<{ profileName: string; overwritten: boolean }>;
  invalidate: () => void;
}

interface SettingsPageProps {
  config: Record<string, unknown> | undefined;
  configError: Error | null;
  defaultConfig: Record<string, unknown> | undefined;
  profiles: { profiles: string[]; active: string } | undefined;
  profilesLoading: boolean;
  services: SettingsServices;
  profileActions: SettingsProfileActions;
  initialSection?: FieldAnchor;
}

function suggestImportProfileName(fileLabel: string, existingProfiles: readonly string[]): string {
  const baseName = (fileLabel.split(/[\\/]+/u).at(-1) ?? "").replace(/\.(json|toml)$/iu, "");
  const normalized =
    baseName
      .trim()
      .replace(/[^\p{L}\p{N}_-]+/gu, "-")
      .replace(/^-+|-+$/gu, "") || "imported-profile";

  let candidate = normalized;
  for (let index = 2; existingProfiles.includes(candidate); index += 1) {
    candidate = `${normalized}-${index}`;
  }
  return candidate;
}

export function SettingsPage({
  config,
  configError,
  defaultConfig,
  profiles: profilesData,
  profilesLoading,
  services,
  profileActions,
  initialSection,
}: SettingsPageProps) {
  const t = useT();
  const text = t.settings.profiles;
  const [profileBusy, setProfileBusy] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [newProfileName, setNewProfileName] = useState("");
  const [newProfileCopyFromActive, setNewProfileCopyFromActive] = useState(true);
  const [newProfileDialogOpen, setNewProfileDialogOpen] = useState(false);
  const [deleteProfileDialogOpen, setDeleteProfileDialogOpen] = useState(false);
  const [deleteProfileName, setDeleteProfileName] = useState("");
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [importMode, setImportMode] = useState<SettingsProfileImportMode>("new");
  const [importFile, setImportFile] = useState<{ path: string; label: string } | null>(null);
  const [importProfileName, setImportProfileName] = useState("");
  const [overwriteProfileName, setOverwriteProfileName] = useState("");

  const profiles = profilesData?.profiles ?? [];
  const activeProfile = profilesData?.active ?? null;
  const importTargetName = importMode === "overwrite" ? overwriteProfileName : importProfileName.trim();

  const resetImportState = () => {
    setImportMode("new");
    setImportFile(null);
    setImportProfileName("");
    setOverwriteProfileName(activeProfile ?? profiles[0] ?? "default");
  };

  useEffect(() => {
    if (importDialogOpen && importMode === "overwrite" && !profiles.includes(overwriteProfileName)) {
      setOverwriteProfileName(activeProfile ?? profiles[0] ?? "default");
    }
  }, [activeProfile, importDialogOpen, importMode, overwriteProfileName, profiles]);

  // The profile controls disable while a field auto-save is in flight; actions that read or replace the active config
  // re-check the live count, since a control rendered before the save started can still fire.
  const saveInFlight = () => services.getInFlightSaves() > 0;

  const runProfileAction = async (failedLabel: string, action: () => Promise<void>) => {
    if (profileBusy) return;
    setProfileBusy(true);
    try {
      await action();
    } catch (error) {
      toast.error(`${failedLabel}: ${toConfigErrorMessage(error)}`, { id: "profile" });
    } finally {
      setProfileBusy(false);
    }
  };

  const handleReset = () => {
    if (saveInFlight()) return;
    void runProfileAction(text.failed.reset, async () => {
      await profileActions.reset();
      profileActions.invalidate();
      toast.success(text.resetSucceeded(activeProfile ?? "default"), { id: "profile" });
      setResetDialogOpen(false);
    });
  };

  const handleCreateProfile = () => {
    const name = newProfileName.trim();
    if (!name || (newProfileCopyFromActive && saveInFlight())) return;
    void runProfileAction(text.failed.create, async () => {
      await profileActions.create(name, { copyFromActive: newProfileCopyFromActive });
      await profileActions.switch(name);
      profileActions.invalidate();
      toast.success(text.created(name), { id: "profile" });
      setNewProfileName("");
      setNewProfileCopyFromActive(true);
      setNewProfileDialogOpen(false);
    });
  };

  const handleSwitchProfile = (name: string) => {
    if (!name || name === activeProfile || saveInFlight()) return;
    void runProfileAction(text.failed.switch, async () => {
      await profileActions.switch(name);
      profileActions.invalidate();
      toast.success(text.switched(name), { id: "profile" });
    });
  };

  const handleDeleteProfile = () => {
    const target = deleteProfileName;
    if (!target) return;
    void runProfileAction(text.failed.delete, async () => {
      await profileActions.delete(target);
      profileActions.invalidate();
      toast.success(text.deleted(target), { id: "profile" });
      setDeleteProfileDialogOpen(false);
      setDeleteProfileName("");
    });
  };

  const handleExportProfile = (options?: { redactSecrets?: boolean }) => {
    if (!activeProfile || saveInFlight()) return;
    void runProfileAction(text.failed.export, async () => {
      const result = await profileActions.export(activeProfile, options);
      if (result) {
        toast.success(
          options?.redactSecrets ? text.exportedRedacted(result.profileName) : text.exported(result.profileName),
          { id: "profile" },
        );
      }
    });
  };

  const handleOpenImportDialog = () => {
    resetImportState();
    setImportDialogOpen(true);
  };

  const handleBrowseImportFile = async () => {
    try {
      const file = await profileActions.pickImportFile();
      if (!file) return;
      setImportFile(file);
      setImportProfileName(suggestImportProfileName(file.label, profiles));
    } catch (error) {
      toast.error(`${text.failed.selectFile}: ${toErrorMessage(error)}`, { id: "profile" });
    }
  };

  const handleImportProfile = () => {
    if (!importFile || !importTargetName || saveInFlight()) return;
    void runProfileAction(text.failed.import, async () => {
      const result = await profileActions.import({
        path: importFile.path,
        name: importTargetName,
        overwrite: importMode === "overwrite",
      });
      profileActions.invalidate();
      toast.success(result.overwritten ? text.overwritten(result.profileName) : text.imported(result.profileName), {
        id: "profile",
      });
      setImportDialogOpen(false);
      resetImportState();
    });
  };

  if (configError) {
    return <div className="p-4 text-destructive">{text.loadFailed(toErrorMessage(configError))}</div>;
  }

  const profileProps = {
    profiles,
    activeProfile,
    profileLoading: profilesLoading,
    profileBusy,
    onSwitchProfile: handleSwitchProfile,
    onCreateProfile: () => {
      setNewProfileCopyFromActive(true);
      setNewProfileDialogOpen(true);
    },
    onDeleteProfile: (name: string) => {
      setDeleteProfileName(name);
      setDeleteProfileDialogOpen(true);
    },
    onResetConfig: () => setResetDialogOpen(true),
    onExportProfile: handleExportProfile,
    onImportProfile: handleOpenImportDialog,
  };

  return (
    <SettingsServicesProvider services={services}>
      <div className="flex h-full flex-col overflow-hidden">
        <div className="flex-1 overflow-hidden">
          {config ? (
            <SettingsEditor
              key={activeProfile ?? "default"}
              data={config}
              defaultConfig={defaultConfig}
              defaultConfigReady={Boolean(defaultConfig)}
              initialSection={initialSection}
              {...profileProps}
            />
          ) : (
            <SettingsLayout searchDisabled {...profileProps}>
              <SettingsSkeleton />
            </SettingsLayout>
          )}
        </div>

        <SettingsProfileDialogs
          activeProfile={activeProfile}
          busy={profileBusy}
          deleteProfileDialogOpen={deleteProfileDialogOpen}
          deleteProfileName={deleteProfileName}
          importDialogOpen={importDialogOpen}
          importFileLabel={importFile?.label ?? ""}
          importFilePath={importFile?.path ?? ""}
          importMode={importMode}
          importProfileName={importProfileName}
          importTargetName={importTargetName}
          newProfileCopyFromActive={newProfileCopyFromActive}
          newProfileDialogOpen={newProfileDialogOpen}
          newProfileName={newProfileName}
          overwriteProfileName={overwriteProfileName}
          profiles={profiles}
          resetDialogOpen={resetDialogOpen}
          onBrowseImportFile={handleBrowseImportFile}
          onCreateProfile={handleCreateProfile}
          onDeleteProfile={handleDeleteProfile}
          onDeleteProfileDialogOpenChange={(open) => {
            setDeleteProfileDialogOpen(open);
            if (!open) setDeleteProfileName("");
          }}
          onImportDialogOpenChange={(open) => {
            setImportDialogOpen(open);
            if (!open) resetImportState();
          }}
          onImportModeChange={setImportMode}
          onImportProfile={handleImportProfile}
          onImportProfileNameChange={setImportProfileName}
          onNewProfileCopyFromActiveChange={setNewProfileCopyFromActive}
          onNewProfileDialogOpenChange={setNewProfileDialogOpen}
          onNewProfileNameChange={setNewProfileName}
          onOverwriteProfileNameChange={setOverwriteProfileName}
          onReset={handleReset}
          onResetDialogOpenChange={setResetDialogOpen}
        />
      </div>
    </SettingsServicesProvider>
  );
}

const SKELETON_SECTION_KEYS = ["section-a", "section-b", "section-c", "section-d"];
const SKELETON_ROW_KEYS = ["row-a", "row-b", "row-c", "row-d"];

function SettingsSkeleton() {
  return (
    <div className="space-y-10">
      {SKELETON_SECTION_KEYS.map((sectionKey) => (
        <section key={sectionKey} className="space-y-4">
          <div className="space-y-2">
            <div className="h-7 w-40 animate-pulse rounded-full bg-foreground/8" />
            <div className="h-4 w-72 animate-pulse rounded-full bg-foreground/6" />
          </div>
          <div className="space-y-3 rounded-[var(--radius-quiet-xl)] border border-border/30 bg-surface px-5 py-5">
            {SKELETON_ROW_KEYS.map((rowKey) => (
              <div
                key={`${sectionKey}-${rowKey}`}
                className="flex flex-col gap-2 py-2 md:flex-row md:items-center md:justify-between"
              >
                <div className="space-y-2">
                  <div className="h-4 w-36 animate-pulse rounded-full bg-foreground/8" />
                  <div className="h-3 w-56 animate-pulse rounded-full bg-foreground/6" />
                </div>
                <div className="h-8 w-48 animate-pulse rounded-[var(--radius-quiet)] bg-surface-low" />
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
