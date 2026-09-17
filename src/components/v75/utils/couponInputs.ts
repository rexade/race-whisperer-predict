/** Accept Swedish decimals without accepting partial numbers or exponents. */
export function parseCouponBudget(value: string): number {
  const text = value.trim();
  return /^\d+(?:[.,]\d{1,2})?$/.test(text) ? Number(text.replace(',', '.')) : NaN;
}

export function isEditingControl(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest(
    'input, textarea, select, button, [role="button"], [role="tab"], [role="slider"], [role="radio"], [role="switch"], [role="combobox"], [role="listbox"], [role="menu"], [role="dialog"], [contenteditable="true"]',
  );
}
