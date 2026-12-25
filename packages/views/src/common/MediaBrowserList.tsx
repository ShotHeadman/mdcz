import { ContextMenu, ContextMenuContent, ContextMenuTrigger, cn } from "@mdcz/ui";
import { useVirtualizer } from "@tanstack/react-virtual";
import { CheckCircle2, CircleMinus, Clock, LoaderCircle, PauseCircle, XCircle } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { useT } from "../i18n";

export type MediaBrowserFilter = "all" | "success" | "failed";
export type MediaBrowserItemStatus = "success" | "failed" | "processing" | "queued" | "paused" | "skipped" | "idle";

export interface MediaBrowserItem {
  id: string;
  active: boolean;
  title: string;
  subtitle?: string;
  notice?: string;
  errorText?: string;
  status?: MediaBrowserItemStatus;
  selectionControl?: ReactNode;
  menuContent: ReactNode;
  onClick: () => void;
}

interface MediaBrowserStat {
  label: string;
  value: string;
  tone?: "default" | "positive" | "negative";
}

interface MediaBrowserListProps {
  items: MediaBrowserItem[];
  filter: MediaBrowserFilter;
  onFilterChange: (filter: MediaBrowserFilter) => void;
  emptyMessage?: string;
  emptyContent?: ReactNode;
  headerLeading?: ReactNode;
  headerTrailing?: ReactNode;
  title?: string;
  stats?: MediaBrowserStat[];
}

function StatusIcon({ status }: { status?: MediaBrowserItemStatus }) {
  const t = useT();
  if (status === "success") {
    return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />;
  }

  if (status === "failed") {
    return <XCircle className="h-4 w-4 shrink-0 text-destructive" />;
  }

  if (status === "processing") {
    return <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-primary" />;
  }

  if (status === "queued") {
    return <Clock aria-label={t.media.browser.queued} className="h-4 w-4 shrink-0 text-muted-foreground/60" />;
  }

  if (status === "skipped") {
    return <CircleMinus aria-label={t.media.browser.skipped} className="h-4 w-4 shrink-0 text-muted-foreground/60" />;
  }

  if (status === "paused") {
    return <PauseCircle aria-label={t.media.browser.paused} className="h-4 w-4 shrink-0 text-muted-foreground" />;
  }

  return null;
}

function MediaBrowserListItem({ item }: { item: MediaBrowserItem }) {
  return (
    // The menu's actions work on the selected movie, so opening it selects the row first.
    <ContextMenu
      onOpenChange={(open) => {
        if (open) item.onClick();
      }}
    >
      <ContextMenuTrigger asChild>
        <div
          className={cn(
            "group flex w-full items-stretch rounded-quiet transition-all select-none",
            item.active
              ? "bg-surface-floating shadow-[0_18px_36px_rgba(0,0,0,0.08)] ring-1 ring-foreground/10"
              : "bg-transparent hover:bg-surface-floating/78",
          )}
        >
          {item.selectionControl ? (
            <div className="flex shrink-0 items-center px-4 py-4">{item.selectionControl}</div>
          ) : null}
          <button
            type="button"
            onClick={item.onClick}
            className={cn(
              "flex min-w-0 flex-1 items-center justify-between gap-3 border-0 bg-transparent text-left outline-none",
              item.selectionControl ? "py-4 pr-4" : "px-4 py-4",
            )}
          >
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold tracking-tight text-foreground">{item.title}</div>
              {item.notice && (
                <div className="mt-1 text-xs font-medium text-sky-700 dark:text-sky-300">{item.notice}</div>
              )}
              {item.subtitle ? (
                <div className="mt-1 truncate text-[13px] text-muted-foreground">{item.subtitle}</div>
              ) : null}
              {item.errorText ? (
                <div
                  className={cn(
                    "mt-1.5 truncate text-xs",
                    item.status === "skipped" ? "text-muted-foreground" : "text-destructive",
                  )}
                >
                  {item.errorText}
                </div>
              ) : null}
            </div>
            <StatusIcon status={item.status} />
          </button>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>{item.menuContent}</ContextMenuContent>
    </ContextMenu>
  );
}

export function MediaBrowserList({
  items,
  filter,
  onFilterChange,
  emptyMessage,
  emptyContent,
  headerLeading,
  headerTrailing,
  title,
  stats = [],
}: MediaBrowserListProps) {
  const t = useT();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const filterOptions: Array<{ id: MediaBrowserFilter; label: string }> = [
    { id: "all", label: t.media.browser.filters.all },
    { id: "success", label: t.media.browser.filters.success },
    { id: "failed", label: t.media.browser.filters.failed },
  ];

  const visibleItems = items.filter((item) => {
    if (filter === "all") {
      return true;
    }

    return item.status === filter;
  });

  const rowVirtualizer = useVirtualizer({
    count: visibleItems.length,
    estimateSize: () => 80,
    gap: 8,
    getItemKey: (index) => visibleItems[index]?.id ?? index,
    getScrollElement: () => scrollRef.current,
    overscan: 8,
    initialRect: { width: 320, height: 600 },
  });

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 px-6 pt-6 pb-4">
        {title ? (
          <div className="mb-5">
            <h2 className="text-2xl font-extrabold tracking-tight text-foreground">{title}</h2>
            {stats.length > 0 ? (
              <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                {stats.map((stat) => (
                  <div key={`${stat.label}-${stat.value}`} className="flex items-center gap-2">
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full bg-muted-foreground/30",
                        stat.tone === "positive" && "bg-emerald-500",
                        stat.tone === "negative" && "bg-destructive",
                      )}
                    />
                    <span>
                      {stat.label}: <strong className="font-numeric font-bold text-foreground">{stat.value}</strong>
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className={cn("flex items-center gap-3", headerLeading ? "justify-between" : "justify-end")}>
          {headerLeading ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">{headerLeading}</div>
          ) : null}
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-quiet-sm bg-surface-low p-1">
              {filterOptions.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={cn(
                    "rounded-quiet-sm px-2.5 py-1 text-xs transition-colors",
                    filter === option.id
                      ? "bg-surface-floating text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => onFilterChange(option.id)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            {headerTrailing}
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-hidden">
        <div ref={scrollRef} className="h-full overflow-y-auto px-4 pb-28" style={{ overflowAnchor: "none" }}>
          {visibleItems.length === 0 ? (
            <div className="flex min-h-40 flex-col items-center justify-center px-4 text-center">
              {emptyContent || <span className="text-xs text-muted-foreground opacity-70">{emptyMessage}</span>}
            </div>
          ) : (
            <div className="relative w-full" style={{ height: rowVirtualizer.getTotalSize() }}>
              {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const item = visibleItems[virtualRow.index];
                if (!item) return null;
                return (
                  <div
                    key={virtualRow.key}
                    ref={rowVirtualizer.measureElement}
                    data-index={virtualRow.index}
                    className="absolute left-0 top-0 w-full"
                    style={{ transform: `translateY(${virtualRow.start}px)` }}
                  >
                    <MediaBrowserListItem item={item} />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
