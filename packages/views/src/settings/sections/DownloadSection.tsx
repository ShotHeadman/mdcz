import { NFO_FIELD_OPTIONS } from "@mdcz/shared/config";
import {
  POSTER_TAG_BADGE_ASPECT_HEIGHT,
  POSTER_TAG_BADGE_ASPECT_WIDTH,
  POSTER_TAG_BADGE_IMAGE_EXTENSIONS,
  POSTER_TAG_BADGE_IMAGE_FILENAMES,
  POSTER_TAG_BADGE_TYPE_OPTIONS,
} from "@mdcz/shared/posterBadges";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@mdcz/ui";
import { FolderOpen, Loader2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { toast } from "sonner";
import {
  BoolField,
  CheckboxField,
  ChipArrayFieldWrapper,
  NumberField,
  TextField,
} from "../../config-form/FieldRenderer";
import { useT } from "../../i18n";
import { BadgeCornerField } from "../BadgeCornerField";
import { POSTER_BADGE_LOOK_KEYS, PosterBadgePreview } from "../PosterBadgePreview";
import { SegmentedChoice } from "../SegmentedChoice";
import { useOptionalSettingsSearch } from "../SettingsSearchContext";
import { useSettingsServices } from "../SettingsServices";
import { SettingHint, SettingTopic } from "../SettingTopic";
import type { FieldKey } from "../settingsRegistry";
import { useAutoSaveField } from "../useAutoSaveField";

type Asset = "Thumb" | "Poster" | "Fanart" | "SceneImages" | "Trailer";

const TAG_BADGE_IMAGE_EXTENSION_LABEL = POSTER_TAG_BADGE_IMAGE_EXTENSIONS.map((extension) => `.${extension}`).join(
  " / ",
);
const TAG_BADGE_IMAGE_RATIO_LABEL = `${POSTER_TAG_BADGE_ASPECT_WIDTH}:${POSTER_TAG_BADGE_ASPECT_HEIGHT}`;

export function DownloadSection() {
  const t = useT();
  const text = t.settings.downloadTopics;
  const searching = useOptionalSettingsSearch()?.hasActiveFilters;
  const [downloadPoster, downloadSceneImages, tagBadges, generateNfo] = useWatch({
    name: ["download.downloadPoster", "download.downloadSceneImages", "download.tagBadges", "download.generateNfo"],
  }) as Array<boolean | undefined>;

  return (
    <div className="space-y-9">
      <div className="space-y-2">
        <AssetTopic asset="Thumb" title={text.thumb} />
        <AssetTopic asset="Poster" title={text.poster} />
        <AssetTopic asset="Fanart" title={text.fanart} />
        <AssetTopic asset="Trailer" title={text.trailer} />
        <AssetTopic asset="SceneImages" title={text.sceneImages} fields={["paths.sceneImagesFolder"]}>
          {(downloadSceneImages || searching) && (
            <TextField
              name="paths.sceneImagesFolder"
              description={t.settingsFields.fields["download.downloadSceneImages"].description}
              before={text.sceneFolder.before}
              after={text.sceneFolder.after}
              className="w-36"
            />
          )}
        </AssetTopic>
      </div>

      {(downloadPoster || searching) && (
        <SettingTopic title={text.badges} fields={["download.tagBadges", ...POSTER_BADGE_LOOK_KEYS]}>
          <BoolField name="download.tagBadges" />
          {(tagBadges || searching) && <BadgeLook showPreview={Boolean(downloadPoster && tagBadges)} />}
        </SettingTopic>
      )}

      <SettingTopic title="NFO" fields={["download.generateNfo", "download.nfoIgnoreFields"]}>
        <BoolField name="download.generateNfo" />
        {(generateNfo || searching) && (
          <ChipArrayFieldWrapper
            name="download.nfoIgnoreFields"
            options={NFO_FIELD_OPTIONS.map((value) => ({
              value,
              label: t.settings.nfoFieldOption(value, t.settings.nfoFields[value]),
            }))}
            showBulkActions
            before={text.nfoIgnore}
            className="w-auto min-w-0 flex-1"
          />
        )}
      </SettingTopic>
    </div>
  );
}

/** Whether to download an asset and whether to keep the file already there are one choice of three. */
function AssetTopic({
  asset,
  title,
  fields = [],
  children,
}: {
  asset: Asset;
  title: string;
  /** Settings shown under the choice, so that a search for them finds the topic. */
  fields?: FieldKey[];
  children?: ReactNode;
}) {
  const t = useT();
  const form = useFormContext();
  const downloadKey = `download.download${asset}` as const;
  const keepKey = `download.keep${asset}` as const;
  const [download, keep] = useWatch({ name: [downloadKey, keepKey] }) as Array<boolean | undefined>;
  useAutoSaveField(downloadKey);
  useAutoSaveField(keepKey);

  const choose = (choice: "off" | "missing" | "replace") => {
    if (choice !== "off") form.setValue(keepKey, choice === "missing", { shouldDirty: true, shouldTouch: true });
    form.setValue(downloadKey, choice !== "off", { shouldDirty: true, shouldTouch: true });
  };

  return (
    <SettingTopic title={title} fields={[downloadKey, keepKey, ...fields]}>
      <div data-field-name={downloadKey}>
        <div data-field-name={keepKey}>
          <SegmentedChoice
            value={download ? (keep ? "missing" : "replace") : "off"}
            options={(["off", "missing", "replace"] as const).map((value) => ({
              value,
              label: t.settings.downloadTopics.assetChoices[value],
            }))}
            onChange={choose}
          />
        </div>
      </div>
      {children}
    </SettingTopic>
  );
}

function BadgeLook({ showPreview }: { showPreview: boolean }) {
  const text = useT().settings.downloadTopics;
  return (
    <div className="@container">
      <div className="grid gap-x-10 gap-y-5 pt-2 @lg:grid-cols-[minmax(0,1fr)_13rem]">
        <div className="space-y-5">
          <SettingHint>{text.badgeHint}</SettingHint>
          <div className="grid grid-cols-[repeat(4,3.5rem)] max-w-sm justify-between gap-y-5">
            {POSTER_TAG_BADGE_TYPE_OPTIONS.map((type) => (
              <BadgeCornerField key={type} type={type} />
            ))}
          </div>
        </div>
        {showPreview && (
          <div className="@lg:col-start-2 @lg:row-span-2 @lg:row-start-1">
            <PosterBadgePreview />
          </div>
        )}
        <div className="space-y-3">
          <NumberField
            name="download.tagBadgeSizePercent"
            min={25}
            max={300}
            before={<span className="w-16">{text.badgeSize}</span>}
            after="%"
          />
          <NumberField
            name="download.tagBadgeOpacity"
            min={10}
            max={100}
            before={<span className="w-16">{text.badgeOpacity}</span>}
            after="%"
          />
          <NumberField
            name="download.tagBadgeInsetPercent"
            min={0}
            max={20}
            before={<span className="w-16">{text.badgeInset}</span>}
            after="%"
          />
          <PosterBadgeImageOverridesField />
        </div>
      </div>
    </div>
  );
}

function PosterBadgeImageOverridesField() {
  const t = useT();
  const services = useSettingsServices();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [watermarkDirectoryPath, setWatermarkDirectoryPath] = useState("");
  const [openingDirectory, setOpeningDirectory] = useState(false);
  const directoryActionLabel = services.watermarkDirectoryActionLabel ?? t.settings.badgeOverrides.openFolder;

  const handleEnable = async () => {
    try {
      const result = await services.ensureWatermarkDirectory();
      setWatermarkDirectoryPath(result.path);
      setDialogOpen(true);
    } catch (error) {
      toast.error(
        t.settings.badgeOverrides.createDirFailed(error instanceof Error ? error.message : t.common.unknownError),
        { id: "watermark" },
      );
    }
  };

  const handleOpenDirectory = async () => {
    setOpeningDirectory(true);
    try {
      const result = await services.openWatermarkDirectory();
      if (result?.message) {
        if (result.unsupported) {
          toast.info(result.message, { id: "watermark" });
        } else {
          toast.success(result.message, { id: "watermark" });
        }
      }
    } catch (error) {
      toast.error(
        t.settings.badgeOverrides.openDirFailed(error instanceof Error ? error.message : t.common.unknownError),
        { id: "watermark" },
      );
    } finally {
      setOpeningDirectory(false);
    }
  };

  return (
    <>
      <CheckboxField name="download.tagBadgeImageOverrides" onEnable={() => void handleEnable()} />
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-2xl gap-5 rounded-[var(--radius-quiet-xl)] border border-border/50 bg-surface-floating p-6">
          <DialogHeader className="gap-2 text-left">
            <DialogTitle>{t.settings.badgeOverrides.title}</DialogTitle>
            <DialogDescription className="text-sm leading-6">{t.settings.badgeOverrides.description}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 text-sm">
            <div className="rounded-xl border border-border/50 bg-surface-low px-3 py-2">
              <div className="text-xs text-muted-foreground">{t.settings.badgeOverrides.directory}</div>
              <div className="mt-1 wrap-anywhere font-mono text-xs">
                {watermarkDirectoryPath || "userdata/watermark"}
              </div>
            </div>
            <div className="overflow-hidden rounded-xl border border-border/50">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-low text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">{t.settings.badgeOverrides.badge}</th>
                    <th className="px-3 py-2 font-medium">{t.settings.badgeOverrides.fileNames}</th>
                  </tr>
                </thead>
                <tbody>
                  {POSTER_TAG_BADGE_TYPE_OPTIONS.map((type) => (
                    <tr key={type} className="border-t border-border/40">
                      <td className="px-3 py-2">{t.domain.posterBadgeTypes[type]}</td>
                      <td className="px-3 py-2 font-mono">{POSTER_TAG_BADGE_IMAGE_FILENAMES[type].join(" / ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="space-y-1 text-xs leading-5 text-muted-foreground">
              <p>{t.settings.badgeOverrides.formats(TAG_BADGE_IMAGE_EXTENSION_LABEL)}</p>
              <p>{t.settings.badgeOverrides.ratio(TAG_BADGE_IMAGE_RATIO_LABEL)}</p>
              <p>{t.settings.badgeOverrides.scaling}</p>
              <p>{t.settings.badgeOverrides.advice}</p>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={handleOpenDirectory} disabled={openingDirectory}>
              {openingDirectory ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FolderOpen className="h-3.5 w-3.5" />
              )}
              {directoryActionLabel}
            </Button>
            <DialogClose asChild>
              <Button type="button">{t.settings.gotIt}</Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
