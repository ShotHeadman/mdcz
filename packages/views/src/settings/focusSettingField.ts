const PRIMARY_FOCUSABLE_SELECTOR =
  "input:not([type=hidden]), textarea, select, [role='combobox'], [data-slot='switch'], [data-slot='select-trigger']";
const SECONDARY_FOCUSABLE_SELECTOR = "button, [role='button'], [tabindex]:not([tabindex='-1'])";

export function focusSettingField(field: string): boolean {
  const element = document.querySelector<HTMLElement>(`[data-field-name="${CSS.escape(field)}"]`);
  if (!element) return false;
  element.scrollIntoView({ behavior: "smooth", block: "center" });
  const focusable =
    element.querySelector<HTMLElement>(PRIMARY_FOCUSABLE_SELECTOR) ??
    element.querySelector<HTMLElement>(SECONDARY_FOCUSABLE_SELECTOR);
  focusable?.focus();
  return true;
}
