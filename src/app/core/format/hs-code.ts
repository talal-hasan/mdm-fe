/**
 * Renders an HS code in the 8-digit `0000.0000` form the business
 * standardised on at UAT (5205.2300, not 5205.23.00 / 5205230 0).
 *
 * DISPLAY ONLY. Callers keep passing the raw value around and submitting it
 * unchanged — the codes come from the ERP, so normalising what we store
 * would put MDM and the ERP out of step on the same field. This exists so
 * the same code always *reads* the same way wherever it's shown.
 *
 * Anything that isn't exactly 8 digits is returned untouched rather than
 * padded or truncated: a 6- or 10-digit value is a data problem to see, not
 * one to disguise. (The business already noted the imported list can contain
 * wrong codes — those must stay visibly wrong.)
 */
export function formatHsCode(code: string | null | undefined): string {
  if (code == null) return '';
  const digits = String(code).replace(/\D/g, '');
  if (digits.length !== 8) return String(code);
  return `${digits.slice(0, 4)}.${digits.slice(4)}`;
}

/**
 * The format a hand-typed HS code must take: two blocks of four digits
 * separated by a dot (5205.2300) -- numbers only, eight digits in all.
 * Catalog codes are not held to this; they come from the ERP as they are.
 */
export function isValidHsCode(code: string | null | undefined): boolean {
  return /^\d{4}\.\d{4}$/.test(String(code ?? '').trim());
}
