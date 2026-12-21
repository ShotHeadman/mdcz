import { type AppPreviewPosterBadgesResponse, appPreviewPosterBadgesInputSchema } from "@mdcz/shared/serverDtos";
import { Label, Switch } from "@mdcz/ui";
import { useId, useState } from "react";
import { useWatch } from "react-hook-form";
import { useLoad } from "../common/useLoad";
import { useT } from "../i18n";
import { useSettingsServices } from "./SettingsServices";
import { FIELD_KEYS, unflattenConfig } from "./settingsRegistry";

const PREVIEW_DEBOUNCE_MS = 300;
/** Which images get badges, and every setting that decides how a badge is drawn. */
export const BADGE_KEYS = FIELD_KEYS.filter(
  (key) => key.startsWith("download.tagBadge") || key === "download.landscapeBadges",
);
const PREVIEW_KEYS = [...BADGE_KEYS, "download.downloadPoster"];

export function BadgePreviewImages({
  images,
  className,
}: {
  images: AppPreviewPosterBadgesResponse;
  className: string;
}) {
  const { fields } = useT().settingsFields;
  return (
    <>
      {images.poster && <img src={images.poster} alt={fields["download.tagBadges"].label} className={className} />}
      {images.landscape && (
        <img src={images.landscape} alt={fields["download.landscapeBadges"].label} className={className} />
      )}
    </>
  );
}

export function PosterBadgePreview() {
  const t = useT();
  const services = useSettingsServices();
  const values = useWatch({ name: PREVIEW_KEYS });
  const [roundedCorners, setRoundedCorners] = useState(true);
  const roundedCornersId = useId();
  const { data: request } = appPreviewPosterBadgesInputSchema.safeParse(
    unflattenConfig(Object.fromEntries(PREVIEW_KEYS.map((key, index) => [key, values[index]]))).download,
  );
  // Mid-edit values (an emptied number input, 5 in a 25-300 range) stay on the last good preview.
  const preview = useLoad(
    async () => request && (await services.previewPosterBadges(request)),
    request ? JSON.stringify(request) : null,
    PREVIEW_DEBOUNCE_MS,
  );
  const error = preview.error;

  return (
    <div className="flex max-w-52 flex-col gap-3 self-start">
      {error ? (
        <p className="text-xs text-destructive">{t.settings.badgePreview.failed(error)}</p>
      ) : preview.latest ? (
        <BadgePreviewImages
          images={preview.latest}
          className={`w-full border border-border/50 ${roundedCorners ? "rounded-xl" : ""}`}
        />
      ) : null}
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={roundedCornersId} className="text-xs font-normal text-muted-foreground">
          {t.settings.badgePreview.roundedCorners}
        </Label>
        <Switch id={roundedCornersId} size="sm" checked={roundedCorners} onCheckedChange={setRoundedCorners} />
      </div>
    </div>
  );
}
