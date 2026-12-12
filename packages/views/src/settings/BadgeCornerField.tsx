import {
  POSTER_TAG_BADGE_COLORS,
  POSTER_TAG_BADGE_CORNERS,
  type PosterTagBadgeCorner,
  type PosterTagBadgeType,
} from "@mdcz/shared/posterBadges";
import { cn } from "@mdcz/ui";
import { useController } from "react-hook-form";
import { useT } from "../i18n";
import { badgeCornerKey } from "./settingsRegistry";
import { useAutoSaveField } from "./useAutoSaveField";

const CORNER_ALIGNMENT: Record<PosterTagBadgeCorner, string> = {
  topLeft: "items-start justify-start",
  topRight: "items-start justify-end",
  bottomLeft: "items-end justify-start",
  bottomRight: "items-end justify-end",
};

/** A small poster whose four corners place one badge; clicking the corner it is in takes the badge off. */
export function BadgeCornerField({ type }: { type: PosterTagBadgeType }) {
  const t = useT();
  const name = badgeCornerKey(type);
  const { field } = useController({ name });
  useAutoSaveField(name);
  const { colorStart, colorEnd } = POSTER_TAG_BADGE_COLORS[type];

  return (
    <fieldset data-field-name={name} className="flex w-14 min-w-0 flex-col items-center gap-2">
      <legend className="sr-only">{t.settingsFields.fields[name].label}</legend>
      <div className="grid h-20 w-14 grid-cols-2 grid-rows-2 rounded-lg border border-border bg-surface-low">
        {POSTER_TAG_BADGE_CORNERS.map((corner) => {
          const placed = field.value === corner;
          return (
            <label
              key={corner}
              title={t.domain.posterBadgePlacements[corner]}
              className={cn("group/corner relative flex cursor-pointer p-1", CORNER_ALIGNMENT[corner])}
            >
              <input
                type="radio"
                name={name}
                className="peer sr-only"
                aria-label={t.domain.posterBadgePlacements[corner]}
                checked={placed}
                onChange={() => field.onChange(corner)}
                onClick={() => placed && field.onChange("off")}
              />
              <span
                className="h-2.5 w-5 rounded-[3px] bg-foreground/10 transition-colors group-hover/corner:bg-foreground/25 peer-focus-visible:ring-2 peer-focus-visible:ring-ring/40"
                style={placed ? { background: `linear-gradient(90deg, ${colorStart}, ${colorEnd})` } : undefined}
              />
            </label>
          );
        })}
      </div>
      <span
        className={cn(
          "text-center text-xs leading-4 font-medium",
          field.value === "off" ? "text-muted-foreground" : "text-foreground",
        )}
      >
        {t.domain.posterBadgeTypes[type]}
      </span>
    </fieldset>
  );
}
