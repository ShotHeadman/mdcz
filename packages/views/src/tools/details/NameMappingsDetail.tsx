import type { ConfigIssueCode } from "@mdcz/shared/config";
import { toErrorMessage } from "@mdcz/shared/error";
import type { LibraryEditJobDto } from "@mdcz/shared/libraryEdit";
import {
  BRAND_MAPPINGS,
  createNameResolver,
  mergeNameMappings,
  NAME_MAPPING_FIELDS,
  type NameMapping,
  type NameMappingApplyInput,
  type NameMappingField,
  type NameMappingSourcesResponse,
  type NameMappings,
  nameMappingKey,
  nameMappingListSchema,
  type StageNamesResponse,
} from "@mdcz/shared/nameMappings";
import {
  Button,
  Checkbox,
  cn,
  Input,
  Progress,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@mdcz/ui";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Check, HelpCircle, Pencil, Plus, RotateCcw, Search, Trash2, X } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { useT } from "../../i18n";

// Thousands of rules would mount too many rows at once; search narrows longer lists instead.
const RULE_LIMIT = 100;
const ALIAS_SEPARATORS = /[,，\r\n]+/u;
const ROW_HEIGHT = 46;

type ViewTab = "all" | "rules" | "stageNames" | "builtIn";

export interface NameMappingsDetailProps {
  sources?: NameMappingSourcesResponse;
  mappings?: NameMappings;
  translationEnabled: boolean;
  /** The library edit running or last run; a mapping's rewrite reports its progress here. */
  job: LibraryEditJobDto | null;
  /** Why the names or rules could not be loaded. */
  error: string | null;
  onSave: (field: NameMappingField, mappings: NameMapping[]) => Promise<void>;
  /** Resolves to null when no movie holds a spelling the mapping rewrites. */
  onApply: (input: NameMappingApplyInput) => Promise<LibraryEditJobDto | null>;
  stageNames?: StageNamesResponse;
  /** Starts checking the library's actors not checked recently. */
  onCheckStageNames: () => Promise<void>;
  onCancelStageNameCheck: () => Promise<void>;
}

export function NameMappingsDetail({
  sources,
  mappings,
  translationEnabled,
  job,
  error,
  onSave,
  onApply,
  stageNames,
  onCheckStageNames,
  onCancelStageNameCheck,
}: NameMappingsDetailProps) {
  const t = useT();
  const text = t.tools.nameMappings;
  const [field, setField] = useState<NameMappingField>("actors");
  const [tab, setTab] = useState<ViewTab>("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [target, setTarget] = useState<string>("");
  const [customTargetMode, setCustomTargetMode] = useState(false);
  const [rewrite, setRewrite] = useState(true);
  const [draft, setDraft] = useState<NameMapping | null>(null);
  const [editingRuleName, setEditingRuleName] = useState<string | null>(null);
  const [inline, setInline] = useState<{ name: string; action: "edit" | "restore" } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dismissedJobId, setDismissedJobId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const targetInputRef = useRef<HTMLInputElement>(null);
  const idPrefix = useId();

  const own = useMemo(() => mappings?.[field] ?? [], [mappings, field]);
  const resolve = useMemo(() => createNameResolver(own), [own]);
  const library = sources?.library[field] ?? [];
  const needle = nameMappingKey(query);
  const matches = (names: readonly string[]) => !needle || names.some((name) => nameMappingKey(name).includes(needle));
  const libraryNames = library.filter((value) => matches([value.name]));
  const rules = own.filter((mapping) => matches([mapping.name, ...mapping.aliases]));
  const builtIn =
    field === "genres"
      ? (sources?.builtIn.genres ?? [])
      : field === "studio" || field === "publisher"
        ? BRAND_MAPPINGS
        : [];
  const builtInRules = builtIn.filter(({ name, aliases }) => {
    const custom = resolve(name);
    return matches([name, ...aliases]) || (custom && matches([custom.name, ...custom.aliases]));
  });
  const removedGenres =
    field === "genres" ? (sources?.builtIn.removedGenres ?? []).filter((name) => matches([name])) : [];
  const picked = library.filter((value) => selected.has(value.name));
  const defaultMergeTarget = picked.map((value) => resolve(value.name)).find(Boolean)?.name ?? picked[0]?.name ?? "";
  const effectiveTarget = picked.length === 1 ? target : customTargetMode ? target : target || defaultMergeTarget;
  const mergeName = effectiveTarget.trim();
  const counts = new Map(library.map((value) => [nameMappingKey(value.name), value.count]));
  const rewritable = (mapping: NameMapping) =>
    library.filter((value) => value.name !== mapping.name && resolve(value.name) === mapping).length;

  const activeTab: ViewTab =
    tab === "stageNames" && field !== "actors" ? "all" : tab === "builtIn" && !builtIn.length ? "all" : tab;

  const virtualizer = useVirtualizer({
    count: activeTab === "all" ? libraryNames.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
  });

  if (!sources || !mappings) return <p className="text-sm text-muted-foreground">{text.loading}</p>;

  const switchField = (next: NameMappingField) => {
    setField(next);
    setInline(null);
    if (tab === "stageNames" && next !== "actors") setTab("all");
    if (tab === "builtIn") setTab("all");
    setSelected(new Set());
    setTarget("");
    setCustomTargetMode(false);
    setDraft(null);
    setEditingRuleName(null);
    setNotice(null);
  };

  /** Checks the rules as the config would and saves them; null when they don't pass. */
  const save = async (next: NameMapping[]): Promise<NameMapping[] | null> => {
    const parsed = nameMappingListSchema.safeParse(next);
    if (!parsed.success) {
      const code = parsed.error.issues[0]?.message as ConfigIssueCode;
      setNotice(t.settings.configValidation.issues[code] ?? code);
      return null;
    }
    try {
      await onSave(field, parsed.data);
    } catch (saveError) {
      setNotice(toErrorMessage(saveError));
      return null;
    }
    setNotice(null);
    return parsed.data;
  };

  const replaceRule = (mapping: NameMapping, next: NameMapping | null) =>
    save(own.flatMap((rule) => (rule === mapping ? (next ? [next] : []) : [rule])));

  const apply = async (mapping: NameMapping) => {
    try {
      const started = await onApply({ field, name: mapping.name, aliases: mapping.aliases });
      setNotice(started ? null : text.nothingToRewrite);
    } catch (applyError) {
      setNotice(toErrorMessage(applyError));
    }
  };

  const mergeInto = async (names: readonly string[], name: string): Promise<boolean> => {
    const next = await save(mergeNameMappings(own, names, name));
    if (!next) return false;
    const merged = next.find((mapping) => mapping.name === name.trim());
    if (rewrite && merged?.aliases.length) await apply(merged);
    return true;
  };

  const mergeSelected = async () => {
    if (!mergeName) return;
    if (!(await mergeInto([...selected], mergeName))) return;
    setSelected(new Set());
    setTarget("");
    setCustomTargetMode(false);
  };

  const runStageNames = async (action: () => Promise<void>) => {
    try {
      await action();
      setNotice(null);
    } catch (stageError) {
      setNotice(toErrorMessage(stageError));
    }
  };

  const toggleSelected = (name: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(name)) next.add(name);
      setCustomTargetMode(false);
      if (next.size <= 1) {
        setTarget("");
      } else {
        setTarget((prev) => (prev && next.has(prev) ? prev : ""));
      }
      return next;
    });
  };

  const startQuickMap = (name: string) => {
    setSelected(new Set([name]));
    setTarget("");
    setCustomTargetMode(false);
    requestAnimationFrame(() => targetInputRef.current?.focus());
  };

  const clearSelection = () => {
    setSelected(new Set());
    setTarget("");
    setCustomTargetMode(false);
  };

  // A performer stays listed while their names in the library still resolve to more than one name.
  const splits = (stageNames?.splits ?? []).filter(
    (names) =>
      matches(names) &&
      new Set(names.filter((name) => counts.has(nameMappingKey(name))).map((name) => resolve(name) ?? name)).size > 1,
  );
  const stageRun = stageNames?.run;
  const unchecked = stageNames ? stageNames.total - stageNames.checked : 0;

  const mapJob = job?.edit.operation === "map" ? { ...job, edit: job.edit } : null;
  const showMapJob =
    mapJob !== null && (mapJob.status === "running" || (mapJob.edit.field === field && dismissedJobId !== mapJob.id));

  const rewriteSwitch = (id: string) => (
    <label
      htmlFor={id}
      className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground select-none"
    >
      <Switch id={id} size="sm" checked={rewrite} onCheckedChange={(checked) => setRewrite(checked === true)} />
      <span>{text.rewriteLibrary}</span>
    </label>
  );

  return (
    <TooltipProvider>
      <div className="space-y-5">
        {showMapJob && mapJob && (
          <div className="flex flex-col gap-2 rounded-quiet-sm bg-surface-low px-4 py-3 text-xs" aria-live="polite">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="font-medium text-foreground">
                {mapJob.status === "running"
                  ? text.rewriting(mapJob.current, mapJob.total)
                  : mapJob.status === "failed"
                    ? text.rewriteFailed
                    : text.rewriteDone}
                {" · "}
                {mapJob.edit.to}
              </span>
              <span className="text-muted-foreground">
                {t.library.edit.result(mapJob.changed, mapJob.unchanged, mapJob.skipped, mapJob.failures.length)}
              </span>
              {mapJob.status !== "running" && (
                <button
                  type="button"
                  aria-label={text.dismiss}
                  onClick={() => setDismissedJobId(mapJob.id)}
                  className="ml-auto flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-surface-raised hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            {mapJob.status === "running" && <Progress value={(mapJob.current / Math.max(1, mapJob.total)) * 100} />}
            {mapJob.error && <p className="text-destructive">{mapJob.error}</p>}
          </div>
        )}

        {(error || notice) && (
          <p role="alert" className="text-sm text-destructive">
            {error ?? notice}
          </p>
        )}

        {/* Top Field Navigation & Quiet Search */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-4">
          <div className="flex flex-wrap items-center gap-1">
            {NAME_MAPPING_FIELDS.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={field === option}
                onClick={() => switchField(option)}
                className={cn(
                  "flex h-9 cursor-pointer items-center gap-1.5 rounded-quiet-capsule px-3.5 text-[13px] font-medium transition-colors",
                  field === option
                    ? "bg-primary font-semibold text-primary-foreground"
                    : "text-muted-foreground hover:bg-surface-low hover:text-foreground",
                )}
              >
                <span>{text.fields[option]}</span>
                <span className="text-[11px] tabular-nums opacity-65">{sources.library[option].length}</span>
              </button>
            ))}
          </div>

          <div className="relative w-full min-w-[14rem] sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/75" />
            <Input
              aria-label={text.search}
              placeholder={text.search}
              className="h-9 rounded-quiet-capsule border-none bg-surface-low pr-8 pl-9 text-[13px] shadow-none focus-visible:bg-surface-floating"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {query && (
              <button
                type="button"
                aria-label={text.clearSearch}
                onClick={() => setQuery("")}
                className="absolute top-1/2 right-2 flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-surface-raised text-muted-foreground hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        {/* Sub-view Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-quiet-capsule bg-surface-low p-1">
            <SubTabButton
              active={activeTab === "all"}
              label={text.tabs.all}
              count={libraryNames.length}
              onClick={() => setTab("all")}
            />
            <SubTabButton
              active={activeTab === "rules"}
              label={text.tabs.rules}
              count={own.length}
              onClick={() => setTab("rules")}
            />
            {field === "actors" && (
              <SubTabButton
                active={activeTab === "stageNames"}
                label={text.tabs.stageNames}
                count={splits.length}
                highlightCount={splits.length > 0}
                onClick={() => setTab("stageNames")}
              />
            )}
            {builtIn.length > 0 && (
              <SubTabButton
                active={activeTab === "builtIn"}
                label={text.tabs.builtIn}
                count={builtIn.length}
                onClick={() => setTab("builtIn")}
              />
            )}
          </div>

          {activeTab === "rules" && (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              className="h-8 px-3 text-xs"
              disabled={Boolean(draft)}
              onClick={() => {
                setEditingRuleName(null);
                setDraft({ name: "", aliases: [] });
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              {text.addRule}
            </Button>
          )}
        </div>

        {/* TAB 1: All Library Names */}
        {activeTab === "all" && (
          <section aria-label={text.libraryNames} className="space-y-2.5">
            {picked.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-quiet-sm bg-surface-low px-4 py-2.5 text-xs text-muted-foreground">
                <span>{text.libraryNamesHint}</span>
                {rewriteSwitch(`${idPrefix}-rewrite-all`)}
              </div>
            ) : picked.length === 1 ? (
              <form
                className="flex flex-wrap items-center justify-between gap-3 rounded-quiet-sm bg-primary px-4 py-2.5 text-primary-foreground shadow-[0_12px_28px_-14px_rgba(15,23,42,0.45)]"
                onSubmit={(event) => {
                  event.preventDefault();
                  void mergeSelected();
                }}
              >
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5 text-xs">
                  <span className="font-semibold">{text.selectedOne(picked[0].name)}</span>
                  <span className="opacity-65">{text.mapInto}</span>
                  <input
                    ref={targetInputRef}
                    aria-label={text.mapInto}
                    placeholder={text.mapIntoPlaceholder}
                    value={target}
                    onChange={(event) => setTarget(event.target.value)}
                    className="h-7 w-48 max-w-full rounded-quiet-capsule border border-primary-foreground/25 bg-primary-foreground/12 px-3 text-xs text-primary-foreground placeholder:text-primary-foreground/55 outline-none focus:border-primary-foreground"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={clearSelection}
                    className="cursor-pointer px-2 py-1 text-xs text-primary-foreground/75 transition-opacity hover:text-primary-foreground"
                  >
                    {text.clearSelection}
                  </button>
                  <button
                    type="submit"
                    disabled={!mergeName}
                    className="h-7 cursor-pointer rounded-quiet-capsule bg-primary-foreground px-3.5 text-xs font-semibold text-primary transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {text.saveMapping}
                  </button>
                </div>
              </form>
            ) : (
              <form
                className="flex flex-wrap items-center justify-between gap-3 rounded-quiet-sm bg-primary px-4 py-2.5 text-primary-foreground shadow-[0_12px_28px_-14px_rgba(15,23,42,0.45)]"
                onSubmit={(event) => {
                  event.preventDefault();
                  void mergeSelected();
                }}
              >
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold">{text.selectedMany(picked.length)}</span>
                  <span className="opacity-65">{text.mergeInto}</span>
                  {customTargetMode ? (
                    <>
                      <input
                        ref={targetInputRef}
                        aria-label={text.mergeInto}
                        placeholder={text.mergeIntoPlaceholder}
                        value={target}
                        onChange={(event) => setTarget(event.target.value)}
                        className="h-7 w-44 max-w-full rounded-quiet-capsule border border-primary-foreground/25 bg-primary-foreground/12 px-3 text-xs text-primary-foreground placeholder:text-primary-foreground/55 outline-none focus:border-primary-foreground"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setCustomTargetMode(false);
                          setTarget("");
                        }}
                        className="cursor-pointer px-1.5 py-1 text-xs text-primary-foreground/75 hover:text-primary-foreground"
                      >
                        {text.backToChoices}
                      </button>
                    </>
                  ) : (
                    <>
                      {picked.length <= 4 ? (
                        picked.map((item) => {
                          const isChosen = effectiveTarget === item.name;
                          return (
                            <button
                              key={item.name}
                              type="button"
                              aria-pressed={isChosen}
                              onClick={() => setTarget(item.name)}
                              className={cn(
                                "inline-flex h-7 cursor-pointer items-center gap-1 rounded-quiet-capsule px-2.5 text-xs font-medium transition-colors",
                                isChosen
                                  ? "bg-primary-foreground font-semibold text-primary"
                                  : "bg-primary-foreground/12 text-primary-foreground/85 hover:bg-primary-foreground/22",
                              )}
                            >
                              {isChosen && <Check className="h-3 w-3" />}
                              <span className="max-w-[10rem] truncate">{item.name}</span>
                            </button>
                          );
                        })
                      ) : (
                        <Select value={effectiveTarget} onValueChange={setTarget}>
                          <SelectTrigger
                            size="sm"
                            aria-label={text.mergeInto}
                            className="h-7 w-44 rounded-quiet-capsule border border-primary-foreground/25 bg-primary-foreground/12 px-3 text-xs font-medium text-primary-foreground hover:bg-primary-foreground/20 [&_svg]:text-primary-foreground/80"
                          >
                            <span className="truncate">{effectiveTarget}</span>
                          </SelectTrigger>
                          <SelectContent position="popper" align="start">
                            {picked.map((item) => (
                              <SelectItem key={item.name} value={item.name}>
                                <span className="flex w-full items-center justify-between gap-3">
                                  <span>{item.name}</span>
                                  <span className="text-xs tabular-nums text-muted-foreground">
                                    {text.movies(item.count)}
                                  </span>
                                </span>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setTarget(effectiveTarget);
                          setCustomTargetMode(true);
                          requestAnimationFrame(() => targetInputRef.current?.focus());
                        }}
                        className="inline-flex h-7 cursor-pointer items-center rounded-quiet-capsule bg-primary-foreground/12 px-2.5 text-xs font-medium text-primary-foreground/85 transition-colors hover:bg-primary-foreground/22"
                      >
                        {text.customTarget}
                      </button>
                    </>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={clearSelection}
                    className="cursor-pointer px-2 py-1 text-xs text-primary-foreground/75 transition-opacity hover:text-primary-foreground"
                  >
                    {text.clearSelection}
                  </button>
                  <button
                    type="submit"
                    disabled={!mergeName}
                    className="h-7 cursor-pointer rounded-quiet-capsule bg-primary-foreground px-3.5 text-xs font-semibold text-primary transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {text.merge(picked.length)}
                  </button>
                </div>
              </form>
            )}

            {libraryNames.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted-foreground">
                {library.length === 0 ? text.noLibraryNames : text.noMatches}
              </p>
            ) : (
              <div>
                <div className="flex items-center justify-between border-b border-border/50 px-3.5 pb-2 text-[11px] font-medium text-muted-foreground/80">
                  <span>{text.columnName}</span>
                  <span>{text.columnMovies}</span>
                </div>
                <div ref={scrollRef} className="max-h-[32rem] overflow-y-auto">
                  <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
                    {virtualizer.getVirtualItems().map((row) => {
                      const value = libraryNames[row.index];
                      const mapping = resolve(value.name);
                      const isMain = mapping?.name === value.name;
                      const isSelected = selected.has(value.name);
                      return (
                        <div
                          key={value.name}
                          style={{ transform: `translateY(${row.start}px)`, height: `${ROW_HEIGHT}px` }}
                          className={cn(
                            "group absolute top-0 left-0 flex w-full items-center gap-3.5 border-b border-border/40 px-3.5 text-sm transition-colors last:border-b-0 hover:bg-surface-low/80",
                            isSelected && "bg-surface-low/90",
                          )}
                        >
                          <label
                            htmlFor={`${idPrefix}-name-${row.index}`}
                            className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5"
                          >
                            <Checkbox
                              id={`${idPrefix}-name-${row.index}`}
                              checked={isSelected}
                              onCheckedChange={() => toggleSelected(value.name)}
                            />
                            <span className="truncate font-medium text-foreground">{value.name}</span>
                            {isMain && mapping.aliases.length > 0 && (
                              <span className="hidden min-w-0 truncate text-xs text-muted-foreground sm:inline">
                                ← {mapping.aliases.join(" · ")}
                              </span>
                            )}
                            {mapping && !isMain && (
                              <span className="min-w-0 truncate text-xs text-muted-foreground">
                                {text.mappedTo(mapping.name)}
                              </span>
                            )}
                          </label>
                          <div className="flex shrink-0 items-center gap-2">
                            {isMain ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                className="h-7 px-2 text-xs opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                                onClick={() => {
                                  setDraft(null);
                                  setEditingRuleName(mapping.name);
                                  setTab("rules");
                                }}
                              >
                                {text.editRule}
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                className="h-7 px-2 text-xs opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                                onClick={() => startQuickMap(value.name)}
                              >
                                {text.quickMap}
                              </Button>
                            )}
                            <span className="min-w-[3rem] text-right text-xs tabular-nums text-muted-foreground">
                              {text.movies(value.count)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </section>
        )}

        {/* TAB 2: Custom Mapping Rules */}
        {activeTab === "rules" && (
          <section aria-label={text.rules} className="space-y-3">
            <p className="px-1 text-xs text-muted-foreground">{text.rulesHint}</p>

            {draft && (
              <RuleEditor
                initial={draft}
                submitLabel={text.saveRule}
                onCancel={() => setDraft(null)}
                onSubmit={async (nextRule) => {
                  if (await save([...own, nextRule])) setDraft(null);
                }}
              />
            )}

            {own.length === 0 && !draft ? (
              <p className="py-12 text-center text-sm text-muted-foreground">{text.noRules}</p>
            ) : rules.length === 0 && !draft ? (
              <p className="py-12 text-center text-sm text-muted-foreground">{text.noMatches}</p>
            ) : (
              <div className="divide-y divide-border/40">
                {rules.slice(0, RULE_LIMIT).map((mapping) =>
                  editingRuleName === mapping.name ? (
                    <div key={mapping.name} className="py-2">
                      <RuleEditor
                        initial={mapping}
                        submitLabel={text.done}
                        onCancel={() => setEditingRuleName(null)}
                        onSubmit={async (nextRule) => {
                          if (await replaceRule(mapping, nextRule)) setEditingRuleName(null);
                        }}
                      />
                    </div>
                  ) : (
                    <div
                      key={mapping.name}
                      className="group flex items-center justify-between gap-3 rounded-quiet-sm px-3.5 py-3 transition-colors hover:bg-surface-low/80"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-foreground">{mapping.name}</div>
                        <div className="mt-0.5 truncate text-xs text-muted-foreground">
                          {mapping.aliases.length > 0 ? `← ${mapping.aliases.join(" · ")}` : text.keepAsWritten}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {rewritable(mapping) > 0 && mapping.aliases.length > 0 && (
                          <Button
                            type="button"
                            variant="secondary"
                            size="xs"
                            className="h-7 px-2.5 text-xs"
                            title={text.applyToLibraryHint(rewritable(mapping))}
                            onClick={() => void apply(mapping)}
                          >
                            {text.applyToLibraryCount(rewritable(mapping))}
                          </Button>
                        )}
                        <div className="flex items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={text.edit}
                            title={text.edit}
                            onClick={() => {
                              setDraft(null);
                              setEditingRuleName(mapping.name);
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            className="hover:text-destructive"
                            aria-label={text.remove}
                            title={text.remove}
                            onClick={() => void replaceRule(mapping, null)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  ),
                )}
              </div>
            )}

            {rules.length > RULE_LIMIT && (
              <p className="px-1 text-xs text-muted-foreground">{text.shownFirst(RULE_LIMIT, rules.length)}</p>
            )}
          </section>
        )}

        {/* TAB 3: Other Stage Names (Actors only, 3-column aligned) */}
        {activeTab === "stageNames" && field === "actors" && (
          <section aria-label={text.stageNames} className="space-y-3">
            <div className="space-y-2.5 rounded-quiet-sm bg-surface-low px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {stageNames && (
                    <span className="font-medium text-foreground">
                      {text.stageNamesChecked(stageNames.checked, stageNames.total)}
                    </span>
                  )}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={text.stageNamesInfo}
                        className="inline-flex h-5 w-5 cursor-help items-center justify-center rounded-full text-muted-foreground hover:bg-surface-raised hover:text-foreground"
                      >
                        <HelpCircle className="h-3.5 w-3.5" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-xs leading-5">{text.stageNamesHint}</TooltipContent>
                  </Tooltip>
                  {stageRun?.running ? (
                    <>
                      <span>{text.checkingStageNames(stageRun.pending)}</span>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => void runStageNames(onCancelStageNameCheck)}
                      >
                        {text.stopChecking}
                      </Button>
                    </>
                  ) : (
                    unchecked > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => void runStageNames(onCheckStageNames)}
                      >
                        {text.checkStageNames(unchecked, stageNames?.checked ?? 0)}
                      </Button>
                    )
                  )}
                </div>
                {rewriteSwitch(`${idPrefix}-rewrite-stage`)}
              </div>

              {stageRun?.running && (
                <Progress
                  value={
                    ((stageRun.checked + stageRun.failed) /
                      Math.max(1, stageRun.checked + stageRun.failed + stageRun.pending)) *
                    100
                  }
                />
              )}
              {stageRun && stageRun.failed > 0 && (
                <p className="text-xs text-muted-foreground">{text.stageNamesFailed(stageRun.failed)}</p>
              )}
              {stageRun?.error && <p className="text-xs text-destructive">{stageRun.error}</p>}
            </div>

            {splits.length === 0 ? (
              !stageRun?.running && (
                <p className="py-12 text-center text-sm text-muted-foreground">
                  {stageNames && stageNames.checked === 0 ? text.noChecksYet : text.noSplits}
                </p>
              )
            ) : (
              <div>
                <div className="hidden grid-cols-[minmax(0,1fr)_13rem_4.5rem] items-center gap-4 border-b border-border/50 px-3.5 pb-2 text-[11px] font-medium text-muted-foreground/80 sm:grid">
                  <span>{text.stageColumnSpellings}</span>
                  <span>{text.stageColumnKeep}</span>
                  <span className="text-right">{text.stageColumnAction}</span>
                </div>
                <ul className="divide-y divide-border/40">
                  {splits.slice(0, RULE_LIMIT).map((names) => (
                    <StageNameRow
                      key={names.join("\n")}
                      names={names}
                      counts={counts}
                      // A site's wrong link would otherwise rename another performer's movies in later scrapes.
                      onMerge={(name) =>
                        void mergeInto(
                          names.filter((each) => counts.has(nameMappingKey(each))),
                          name,
                        )
                      }
                    />
                  ))}
                </ul>
                {splits.length > RULE_LIMIT && (
                  <p className="mt-2 px-1 text-xs text-muted-foreground">
                    {text.shownFirst(RULE_LIMIT, splits.length)}
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        {activeTab === "builtIn" && (
          <section aria-label={text.builtIn} className="space-y-4">
            <p className="px-1 text-xs text-muted-foreground">
              {field !== "genres" ? text.brandRules : translationEnabled ? text.builtInActive : text.builtInInactive}
            </p>

            {builtInRules.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">{text.noMatches}</p>
            ) : (
              <ul className="divide-y divide-border/40">
                {builtInRules.slice(0, RULE_LIMIT).map((mapping) => {
                  const custom = resolve(mapping.name);
                  const current = custom ?? mapping;
                  const action = inline?.name === mapping.name ? inline.action : null;
                  return (
                    <li key={mapping.name} className="py-1">
                      {action === "edit" ? (
                        <RuleEditor
                          initial={
                            custom ?? {
                              name: mapping.name,
                              aliases: mapping.aliases.filter((alias) => !resolve(alias)),
                            }
                          }
                          submitLabel={text.saveRule}
                          onCancel={() => setInline(null)}
                          onSubmit={async (next) => {
                            const updated = { ...next, aliases: [...next.aliases, mapping.name] };
                            const saved = custom ? await replaceRule(custom, updated) : await save([...own, updated]);
                            if (saved) setInline(null);
                          }}
                        />
                      ) : (
                        <div className="flex flex-wrap items-center gap-2 rounded-quiet-sm px-3.5 py-1.5 text-sm hover:bg-surface-low/80">
                          <div className="min-w-0 flex-1 break-words">
                            <span className="font-semibold">{current.name}</span>
                            {current.aliases.length > 0 && (
                              <span className="text-xs text-muted-foreground"> ← {current.aliases.join(" · ")}</span>
                            )}
                          </div>
                          {action === "restore" && custom ? (
                            <>
                              <span className="text-xs">{text.restorePrompt}</span>
                              <Button type="button" size="xs" variant="ghost" onClick={() => setInline(null)}>
                                {text.cancel}
                              </Button>
                              <Button
                                type="button"
                                size="xs"
                                onClick={async () => {
                                  if (await replaceRule(custom, null)) setInline(null);
                                }}
                              >
                                {text.restoreRule}
                              </Button>
                            </>
                          ) : (
                            <>
                              {custom && <span className="text-xs text-muted-foreground">{text.owned}</span>}
                              <Button
                                type="button"
                                variant="secondary"
                                size="xs"
                                onClick={() => setInline({ name: mapping.name, action: "edit" })}
                              >
                                <Pencil className="size-3" />
                                {custom ? text.edit : text.makeOwn}
                              </Button>
                              {custom && (
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="ghost"
                                  title={text.restoreRule}
                                  aria-label={text.restoreRule}
                                  onClick={() => setInline({ name: mapping.name, action: "restore" })}
                                >
                                  <RotateCcw className="size-3.5" />
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {builtInRules.length > RULE_LIMIT && (
              <p className="px-1 text-xs text-muted-foreground">{text.shownFirst(RULE_LIMIT, builtInRules.length)}</p>
            )}

            {removedGenres.length > 0 && (
              <div className="space-y-2.5 border-t border-border/50 pt-4">
                <h4 className="px-1 text-xs font-medium text-muted-foreground">{text.removedGenres}</h4>
                <div className="flex flex-wrap gap-1.5 px-1">
                  {removedGenres.map((name) =>
                    resolve(name) ? (
                      <span
                        key={name}
                        className="inline-flex h-7 items-center rounded-quiet-capsule bg-surface-low px-3 text-xs text-muted-foreground"
                      >
                        {name}
                      </span>
                    ) : (
                      <Button
                        key={name}
                        type="button"
                        variant="outline"
                        size="xs"
                        aria-label={text.keepGenre(name)}
                        title={text.keepGenre(name)}
                        onClick={() => void save(mergeNameMappings(own, [name], name))}
                      >
                        + {name}
                      </Button>
                    ),
                  )}
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </TooltipProvider>
  );
}

function SubTabButton({
  active,
  label,
  count,
  highlightCount = false,
  onClick,
}: {
  active: boolean;
  label: string;
  count: number;
  highlightCount?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-quiet-capsule px-3 text-xs font-medium transition-all",
        active
          ? "bg-surface-floating font-semibold text-foreground shadow-[0_1px_4px_rgba(15,23,42,0.08)]"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      <span>{label}</span>
      {highlightCount ? (
        <span
          className={cn(
            "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[10.5px] font-semibold tabular-nums",
            active ? "bg-primary text-primary-foreground" : "bg-surface-raised text-foreground",
          )}
        >
          {count}
        </span>
      ) : (
        <span className="text-[11px] tabular-nums opacity-60">{count}</span>
      )}
    </button>
  );
}

/** One performer's stage names: in-library spellings on the left, main-name Select in the middle, Merge on the right. */
function StageNameRow({
  names,
  counts,
  onMerge,
}: {
  names: string[];
  /** Movies per library name, by name key. */
  counts: ReadonlyMap<string, number>;
  onMerge: (name: string) => void;
}) {
  const text = useT().tools.nameMappings;
  const countOf = (name: string) => counts.get(nameMappingKey(name));
  const inLibrary = names.filter((name) => countOf(name) !== undefined);
  const otherAliases = names.filter((name) => countOf(name) === undefined);
  const [kept, setKept] = useState(() =>
    names.reduce((best, name) => ((countOf(name) ?? 0) > (countOf(best) ?? 0) ? name : best)),
  );

  return (
    <li className="grid grid-cols-1 gap-3 rounded-quiet-sm px-3.5 py-3.5 transition-colors hover:bg-surface-low/80 sm:grid-cols-[minmax(0,1fr)_13rem_4.5rem] sm:items-center sm:gap-4">
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm leading-snug">
          {inLibrary.map((name, index) => {
            const isKept = name === kept;
            const count = countOf(name) ?? 0;
            return (
              <span key={name} className="inline-flex items-baseline gap-2">
                {index > 0 && <span className="text-muted-foreground/50">·</span>}
                <button
                  type="button"
                  title={text.keepName(name)}
                  onClick={() => setKept(name)}
                  className={cn(
                    "inline-flex cursor-pointer items-baseline gap-1 transition-colors hover:text-foreground hover:underline hover:underline-offset-4",
                    isKept ? "font-semibold text-foreground" : "font-medium text-foreground/75",
                  )}
                >
                  <span>{name}</span>
                  <span className="text-xs font-normal tabular-nums text-muted-foreground">{text.movies(count)}</span>
                </button>
              </span>
            );
          })}
        </div>
        {otherAliases.length > 0 && (
          <p className="mt-1 truncate text-xs text-muted-foreground/80">
            {text.stageOtherAliasesList(otherAliases.join(" · "))}
          </p>
        )}
      </div>

      <Select value={kept} onValueChange={setKept}>
        <SelectTrigger
          size="sm"
          aria-label={text.stageColumnKeep}
          className="h-9 w-full rounded-quiet-sm border border-border/70 bg-surface-floating px-3 text-[13px] font-medium hover:bg-surface-low"
        >
          <span className="truncate">{kept}</span>
        </SelectTrigger>
        <SelectContent position="popper" align="end">
          <SelectGroup>
            <SelectLabel>{text.stageInLibrary}</SelectLabel>
            {inLibrary.map((name) => (
              <SelectItem key={name} value={name}>
                <span className="flex w-full items-center justify-between gap-3">
                  <span>{name}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">{text.movies(countOf(name) ?? 0)}</span>
                </span>
              </SelectItem>
            ))}
          </SelectGroup>
          {otherAliases.length > 0 && (
            <>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>{text.stageOtherAliases}</SelectLabel>
                {otherAliases.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </>
          )}
        </SelectContent>
      </Select>

      <div className="flex justify-end">
        <Button
          type="button"
          variant="secondary"
          size="xs"
          className="h-8 px-3.5 text-xs"
          aria-label={text.mergeStageNames(kept)}
          onClick={() => onMerge(kept)}
        >
          {text.mergeAction}
        </Button>
      </div>
    </li>
  );
}

/** Compact inline rule editor without heavy bordered sub-cards or dashed boxes. */
function RuleEditor({
  initial,
  submitLabel,
  onCancel,
  onSubmit,
}: {
  initial: NameMapping;
  submitLabel: string;
  onCancel: () => void;
  onSubmit: (next: NameMapping) => Promise<void>;
}) {
  const text = useT().tools.nameMappings;
  const [name, setName] = useState(initial.name);
  const [aliases, setAliases] = useState<string[]>(initial.aliases);
  const [aliasInput, setAliasInput] = useState("");

  const appendAliases = (rawValues: readonly string[]) => {
    setAliases((current) => {
      const next = [...current];
      for (const raw of rawValues) {
        const trimmed = raw.trim();
        if (trimmed && !next.includes(trimmed)) next.push(trimmed);
      }
      return next;
    });
  };

  const commitAliasInput = () => {
    if (!aliasInput.trim()) return;
    appendAliases(aliasInput.split(ALIAS_SEPARATORS));
    setAliasInput("");
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const pendingAliases = aliasInput.trim()
      ? [
          ...aliases,
          ...aliasInput
            .split(ALIAS_SEPARATORS)
            .map((v) => v.trim())
            .filter((v) => v && !aliases.includes(v)),
        ]
      : aliases;
    await onSubmit({ name: name.trim(), aliases: pendingAliases });
  };

  return (
    <form className="space-y-3 rounded-quiet bg-surface-low p-4" onSubmit={(event) => void handleSubmit(event)}>
      <div className="flex items-center gap-3">
        <span className="w-12 shrink-0 text-xs text-muted-foreground">{text.name}</span>
        <Input
          aria-label={text.name}
          placeholder={text.name}
          className="h-9 flex-1 bg-surface-floating text-sm font-medium"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="flex items-center gap-3">
        <span className="w-12 shrink-0 text-xs text-muted-foreground">{text.aliases}</span>
        <div className="flex flex-1 items-center gap-2">
          <Input
            aria-label={text.aliases}
            placeholder={text.aliasesPlaceholder}
            className="h-9 flex-1 bg-surface-floating text-sm"
            value={aliasInput}
            onChange={(event) => setAliasInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === "," || event.key === "，") {
                event.preventDefault();
                commitAliasInput();
              }
            }}
            onPaste={(event) => {
              const pasted = event.clipboardData.getData("text");
              if (pasted.split(ALIAS_SEPARATORS).length > 1) {
                event.preventDefault();
                appendAliases(pasted.split(ALIAS_SEPARATORS));
                setAliasInput("");
              }
            }}
          />
          <Button type="button" variant="secondary" size="sm" className="h-9 px-3 text-xs" onClick={commitAliasInput}>
            {text.addAlias}
          </Button>
        </div>
      </div>
      {aliases.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pl-15">
          {aliases.map((alias) => (
            <span
              key={alias}
              className="inline-flex h-7 items-center gap-1.5 rounded-quiet-capsule bg-surface-floating pr-2 pl-3 text-xs text-foreground shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
            >
              <span>{alias}</span>
              <button
                type="button"
                aria-label={text.removeAlias(alias)}
                onClick={() => setAliases((current) => current.filter((item) => item !== alias))}
                className="flex h-4 w-4 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" size="xs" className="h-8 px-3 text-xs" onClick={onCancel}>
          {text.cancel}
        </Button>
        <Button type="submit" size="xs" className="h-8 px-3.5 text-xs" disabled={!name.trim()}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
