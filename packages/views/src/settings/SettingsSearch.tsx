import { cn } from "@mdcz/ui";
import { Search, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { useT } from "../i18n";
import { useOptionalSettingsSearch } from "./SettingsSearchContext";

interface SettingsSearchProps {
  disabled?: boolean;
  className?: string;
}

export function SettingsSearch({ disabled = false, className }: SettingsSearchProps) {
  const t = useT();
  const search = useOptionalSettingsSearch();
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (disabled) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [disabled]);

  if (!search) {
    return (
      <div className={cn("relative w-full max-w-[320px] md:max-w-[380px]", className)}>
        <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <input
          ref={inputRef}
          type="text"
          disabled={disabled}
          placeholder={t.settings.layout.searchPlaceholder}
          className={cn(
            "h-9 w-full rounded-[var(--radius-quiet)] border border-border/40 bg-surface-low/80 pl-9 pr-9 text-sm text-foreground",
            "placeholder:text-muted-foreground outline-none transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-60",
            "hover:bg-surface-low focus:border-border focus:bg-surface focus-visible:ring-2 focus-visible:ring-ring/30",
          )}
        />
      </div>
    );
  }

  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div className="relative w-full max-w-[260px] md:max-w-[320px]">
        <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <input
          ref={inputRef}
          type="text"
          value={search.query}
          disabled={disabled}
          onChange={(event) => search.setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (disabled) return;

            if (event.key === "Escape") {
              event.preventDefault();
              if (search.query) {
                search.setQuery("");
              } else {
                inputRef.current?.blur();
              }
              return;
            }

            if (event.key === "Enter") {
              event.preventDefault();
              search.focusFirstMatch();
            }
          }}
          placeholder={t.settings.layout.searchPlaceholder}
          className={cn(
            "h-9 w-full rounded-[var(--radius-quiet)] border border-border/40 bg-surface-low/80 pl-9 pr-14 text-sm text-foreground",
            "placeholder:text-muted-foreground outline-none transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-60",
            "hover:bg-surface-low focus:border-border focus:bg-surface focus-visible:ring-2 focus-visible:ring-ring/30",
          )}
        />

        {search.query && !disabled ? (
          <button
            type="button"
            aria-label={t.settings.layout.clearSearch}
            onClick={() => {
              search.setQuery("");
              inputRef.current?.focus();
            }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground hover:bg-surface-low hover:text-foreground transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : !disabled ? (
          <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 hidden select-none rounded border border-border/60 bg-surface/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground/80 shadow-2xs sm:inline-block">
            Ctrl K
          </kbd>
        ) : null}
      </div>

      <button
        type="button"
        disabled={disabled}
        aria-pressed={search.onlyModified}
        onClick={search.toggleOnlyModified}
        className={cn(
          "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[var(--radius-quiet)] border px-3 text-xs font-medium transition-colors outline-none",
          "focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-60",
          search.onlyModified
            ? "border-foreground/20 bg-foreground text-background"
            : "border-border/40 bg-surface-low/80 text-muted-foreground hover:bg-surface-low hover:text-foreground",
        )}
      >
        <span>{t.settings.layout.modifiedOnly}</span>
        {search.modifiedCount > 0 && (
          <span
            className={cn(
              "font-numeric rounded-full px-1.5 py-0.25 text-[10px] leading-4",
              search.onlyModified ? "bg-background/20 text-background" : "bg-foreground/10 text-foreground/80",
            )}
          >
            {search.modifiedCount}
          </span>
        )}
      </button>
    </div>
  );
}
