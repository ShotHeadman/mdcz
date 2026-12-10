import {
  Badge,
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  cn,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@mdcz/ui";
import { Check, ChevronsUpDown, X } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";
import { useT } from "../i18n";

export type ChipArrayOption = string | { value: string; label: string };

// A wrapping FormControl passes these; the focusable control takes them so the field label and error point at it.
type ControlProps = Pick<ComponentProps<"input">, "id" | "aria-describedby" | "aria-invalid" | "aria-label">;

interface ChipArrayFieldProps extends ControlProps {
  values: string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
  options?: ChipArrayOption[]; // If provided, use a multi-select dropdown instead of free-form input
  showBulkActions?: boolean;
  defaultOpen?: boolean;
  /** Values may contain spaces (romanized actor names), so only commas and line breaks separate them. */
  allowSpaces?: boolean;
  /** Shown under a free-form field with no values; null shows nothing. */
  emptyText?: ReactNode;
}

export function ChipArrayField({
  values,
  onChange,
  placeholder,
  options,
  showBulkActions = false,
  defaultOpen = false,
  allowSpaces = false,
  emptyText,
  ...control
}: ChipArrayFieldProps) {
  const t = useT();
  const [inputValue, setInputValue] = useState("");
  const [open, setOpen] = useState(defaultOpen);
  const separators = allowSpaces ? /[,，\r\n]+/u : /[,，\s]+/u;
  const resolvedOptions = Array.isArray(options)
    ? options.map((option) => (typeof option === "string" ? { value: option, label: option } : option))
    : [];
  const hasOptions = resolvedOptions.length > 0;
  const labelByValue = new Map(resolvedOptions.map((option) => [option.value, option.label]));
  const allOptionsSelected =
    hasOptions &&
    values.length === resolvedOptions.length &&
    resolvedOptions.every((option) => values.includes(option.value));

  const addValues = (newValues: string[]) => {
    const next = [...values];
    let changed = false;
    for (const raw of newValues) {
      const trimmed = raw.trim();
      if (trimmed && !next.includes(trimmed)) {
        next.push(trimmed);
        changed = true;
      }
    }
    if (changed) {
      onChange(next);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === "," || e.key === "，") {
      e.preventDefault();
      if (inputValue.trim()) {
        addValues(inputValue.split(separators));
        setInputValue("");
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text");
    if (pasted.split(separators).length > 1) {
      e.preventDefault();
      addValues(pasted.split(separators));
      setInputValue("");
    }
  };

  const removeValue = (valueToRemove: string) => {
    onChange(values.filter((v: string) => v !== valueToRemove));
  };

  const toggleOption = (opt: string) => {
    if (values.includes(opt)) {
      removeValue(opt);
    } else {
      onChange([...values, opt]);
    }
  };

  return (
    <div className="w-full flex justify-end min-h-0">
      {options ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              {...control}
              type="button"
              role="combobox"
              aria-expanded={open}
              className="min-h-8 h-auto py-1.5 px-2.5 w-full bg-background/50 hover:bg-background focus:outline-none focus:ring-1 focus:ring-primary/20 border border-input rounded-md transition-all flex flex-wrap gap-1.5 items-center justify-start text-left overflow-hidden cursor-pointer"
            >
              <div className="flex flex-wrap gap-1.5 items-center flex-1 min-w-0">
                {values.length === 0 ? (
                  <span className="text-xs text-muted-foreground">
                    {placeholder || t.configForm.chipArray.noneSelected}
                  </span>
                ) : allOptionsSelected ? (
                  <span className="text-xs font-medium text-foreground">
                    {t.configForm.chipArray.allSelected(resolvedOptions.length)}
                  </span>
                ) : values.length > 3 ? (
                  <span className="text-xs font-medium text-foreground">
                    {t.configForm.chipArray.someSelected(
                      values.length,
                      values
                        .slice(0, 2)
                        .map((v) => labelByValue.get(v) ?? v)
                        .join(", "),
                    )}
                  </span>
                ) : (
                  values.map((value: string) => (
                    <Badge
                      key={value}
                      variant="secondary"
                      className="pl-1.5 pr-1 py-0 h-5 text-[10px] font-medium bg-muted hover:bg-muted/80 border-none gap-1 shrink-0"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeValue(value);
                      }}
                    >
                      {labelByValue.get(value) ?? value}
                      <X className="h-2.5 w-2.5 opacity-60 hover:opacity-100 transition-opacity" />
                    </Badge>
                  ))
                )}
              </div>
              <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 opacity-40 ml-1" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-[320px] p-0" align="end" disablePortal={defaultOpen}>
            <Command>
              <CommandInput placeholder={t.configForm.chipArray.searchPlaceholder} className="h-8 text-xs" />
              {showBulkActions && hasOptions && (
                <div className="flex items-center gap-2 border-b px-3 py-1.5 text-xs bg-background">
                  <span className="mr-auto text-[11px] text-muted-foreground">
                    {t.configForm.chipArray.selectedCount(values.length, resolvedOptions.length)}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => onChange(resolvedOptions.map((option) => option.value))}
                    disabled={allOptionsSelected}
                  >
                    {t.configForm.selectAll}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => onChange([])}
                    disabled={values.length === 0}
                  >
                    {t.configForm.selectNone}
                  </Button>
                </div>
              )}
              <CommandList className="max-h-60 overflow-y-auto">
                <CommandEmpty className="text-xs py-3">{t.configForm.chipArray.noMatches}</CommandEmpty>
                <CommandGroup>
                  {resolvedOptions.map((option) => {
                    const isSelected = values.includes(option.value);
                    return (
                      <CommandItem
                        key={option.value}
                        value={`${option.label} ${option.value}`}
                        onSelect={() => toggleOption(option.value)}
                        className="text-xs cursor-pointer"
                      >
                        <Check className={cn("h-3.5 w-3.5 shrink-0", isSelected ? "opacity-100" : "opacity-0")} />
                        {option.label}
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      ) : (
        // Free-form tag mode
        <div className="flex flex-col gap-2 w-full">
          <div className="flex gap-2">
            <Input
              {...control}
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={placeholder || t.configForm.chipArray.inputPlaceholder}
              className="h-8 flex-1 text-sm bg-background/50 focus:bg-background transition-all"
            />
            <Button
              type="button"
              onClick={() => {
                if (inputValue.trim()) {
                  addValues(inputValue.split(separators));
                  setInputValue("");
                }
              }}
              variant="outline"
              size="sm"
              className="h-8 px-3 text-xs shrink-0"
            >
              {t.common.add}
            </Button>
          </div>

          {values.length > 0 ? (
            <div className="flex flex-wrap gap-1.5 p-2 rounded-md bg-muted/20 border border-dashed border-border/50">
              {values.map((value: string) => (
                <Badge
                  key={value}
                  variant="secondary"
                  className="pl-2 pr-1 py-0.5 h-6 text-xs font-medium bg-background border shadow-xs gap-1.5 shrink-0 group"
                >
                  <span>{value}</span>
                  <X
                    className="h-3 w-3 opacity-50 hover:opacity-100 rounded-xs hover:bg-destructive/20 hover:text-destructive transition-all cursor-pointer"
                    onClick={() => removeValue(value)}
                  />
                </Badge>
              ))}
            </div>
          ) : emptyText === null ? null : (
            <div className="text-[11px] text-muted-foreground/60 italic px-1">
              {emptyText ?? t.configForm.chipArray.empty}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
