import { NFO_FIELD_OPTIONS } from "@mdcz/shared/config";
import { POSTER_BADGE_IMAGE_EXTENSIONS, POSTER_BADGE_LOOKS } from "@mdcz/shared/posterBadges";
import { Button } from "@mdcz/ui";
import { FolderOpen, Loader2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { useLoad } from "../../common/useLoad";
import {
  BaseField,
  BoolField,
  CheckboxField,
  ChipArrayFieldWrapper,
  NumberField,
  TextField,
} from "../../config-form/FieldRenderer";
import { useT } from "../../i18n";
import { BADGE_LABEL_CLASS, PosterBadgeItemsField } from "../PosterBadgeItemsField";
import { BADGE_KEYS, PosterBadgePreview } from "../PosterBadgePreview";
import { SegmentedChoice } from "../SegmentedChoice";
import { useOptionalSettingsSearch } from "../SettingsSearchContext";
import { useSettingsServices } from "../SettingsServices";
import { SettingHint, SettingTopic } from "../SettingTopic";
import type { FieldKey } from "../settingsRegistry";
import { useAutoSaveField } from "../useAutoSaveField";

type Asset = "Thumb" | "Poster" | "Fanart" | "SceneImages" | "Trailer";

const BADGE_IMAGE_EXTENSION_LABEL = POSTER_BADGE_IMAGE_EXTENSIONS.map((extension) => `.${extension}`).join(" / ");

export function DownloadSection() {
  const t = useT();
  const text = t.settings.downloadTopics;
  const searching = useOptionalSettingsSearch()?.hasActiveFilters;
  const [downloadPoster, downloadSceneImages, tagBadges, landscapeBadges, generateNfo] = useWatch({
    name: [
      "download.downloadPoster",
      "download.downloadSceneImages",
      "download.tagBadges",
      "download.landscapeBadges",
      "download.generateNfo",
    ],
  }) as Array<boolean | undefined>;
  const drawsBadges = Boolean((downloadPoster && tagBadges) || landscapeBadges);

  return (
    <div className="space-y-9">
      <div className="space-y-5">
        <div className="space-y-2">
          <AssetTopic asset="Thumb" title={text.thumb} />
          <AssetTopic asset="Poster" title={text.poster} />
          <AssetTopic asset="Fanart" title={text.fanart} />
          <AssetTopic asset="Trailer" title={text.trailer} />
        </div>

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

      <SettingTopic title={text.badges} fields={BADGE_KEYS}>
        {(downloadPoster || searching) && <CheckboxField name="download.tagBadges" />}
        <CheckboxField name="download.landscapeBadges" />
        {(drawsBadges || searching) && (
          <>
            <SettingHint>{text.badgesHint}</SettingHint>
            <BadgeLook showPreview={drawsBadges} />
          </>
        )}
      </SettingTopic>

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
  const look = useWatch({ name: "download.tagBadgeLook" });
  return (
    <div className="@container">
      <div className="grid gap-x-10 gap-y-5 pt-2 @lg:grid-cols-[minmax(0,1fr)_13rem]">
        <div className="@container min-w-0 space-y-5">
          <div className="space-y-3">
            <BaseField
              name="download.tagBadgeLook"
              before={<span className={BADGE_LABEL_CLASS}>{text.badgeLook}</span>}
            >
              {(field) => (
                <div className="min-w-0 flex-1">
                  <SegmentedChoice
                    value={field.value}
                    options={POSTER_BADGE_LOOKS.map((value) => ({ value, label: text.badgeLooks[value] }))}
                    onChange={field.onChange}
                  />
                </div>
              )}
            </BaseField>
            {look === "image" && <BadgeImageFolder />}
          </div>
          <div className="space-y-2">
            <SettingHint>{text.badgeRows.hint}</SettingHint>
            <PosterBadgeItemsField />
          </div>
        </div>
        {showPreview && (
          <div className="@lg:col-start-2 @lg:row-span-2 @lg:row-start-1">
            <PosterBadgePreview />
          </div>
        )}
        <div className="@container space-y-3">
          <NumberField
            name="download.tagBadgeSizePercent"
            min={25}
            max={300}
            before={<span className={BADGE_LABEL_CLASS}>{text.badgeSize}</span>}
            after="%"
          />
          <NumberField
            name="download.tagBadgeOpacity"
            min={10}
            max={100}
            before={<span className={BADGE_LABEL_CLASS}>{text.badgeOpacity}</span>}
            after="%"
          />
          <NumberField
            name="download.tagBadgeInsetPercent"
            min={0}
            max={20}
            before={<span className={BADGE_LABEL_CLASS}>{text.badgeInset}</span>}
            after="%"
          />
        </div>
      </div>
    </div>
  );
}

/** Where 图片 takes badge images from, shown while that look is chosen. */
function BadgeImageFolder() {
  const t = useT();
  const text = t.settings.badgeImages;
  const services = useSettingsServices();
  const [opening, setOpening] = useState(false);
  const folder = useLoad(async () => await services.ensureWatermarkDirectory(), "watermark");
  if (folder.error) return <p className="text-xs text-destructive">{text.createDirFailed(folder.error)}</p>;

  const openFolder = async () => {
    setOpening(true);
    try {
      const result = await services.openWatermarkDirectory();
      if (result?.message) {
        if (result.unsupported) toast.info(result.message, { id: "watermark" });
        else toast.success(result.message, { id: "watermark" });
      }
    } catch (error) {
      toast.error(text.openDirFailed(error instanceof Error ? error.message : t.common.unknownError), {
        id: "watermark",
      });
    } finally {
      setOpening(false);
    }
  };

  return (
    <div className="space-y-2 rounded-[var(--radius-quiet)] border border-border/60 bg-surface-low px-3.5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">{text.directory}</div>
          <div className="mt-0.5 wrap-anywhere font-mono text-xs">{folder.data?.path ?? "…"}</div>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={openFolder} disabled={opening}>
          {opening ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderOpen className="h-3.5 w-3.5" />}
          {services.settingsTarget === "desktop" ? text.openFolder : text.copyServerPath}
        </Button>
      </div>
      <SettingHint>{text.naming(BADGE_IMAGE_EXTENSION_LABEL)}</SettingHint>
      <SettingHint>{text.advice}</SettingHint>
    </div>
  );
}
