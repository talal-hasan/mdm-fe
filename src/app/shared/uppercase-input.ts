/**
 * Uppercases a text input's value in place, preserving the caret position —
 * without this, resetting `el.value` on every keystroke throws the cursor to
 * the end, which makes editing anywhere but the end of the string unusable.
 * Returns the (possibly unchanged) uppercased value, for the caller to store.
 *
 * Same pattern master-data.ts's setDraftText already uses for LOV creation;
 * pulled out here so the item wizard's free-text fields (PREFIX, POSTFIX,
 * Additional Info, etc.) can uppercase-as-you-type the same way.
 */
export function uppercaseInPlace(el: HTMLInputElement | HTMLTextAreaElement): string {
  const upper = el.value.toUpperCase();
  if (el.value !== upper) {
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const sameLength = upper.length === el.value.length;
    el.value = upper;
    // A handful of characters grow when uppercased (ß -> SS); there is no
    // honest caret position for those, so it stays at the end.
    if (sameLength && start !== null && end !== null) el.setSelectionRange(start, end);
  }
  return upper;
}

/** Input types whose text is left exactly as typed. */
const KEEP_CASE_TYPES = new Set([
  'password', 'email', 'url', 'number', 'date', 'datetime-local', 'time', 'month', 'week',
  'color', 'range', 'file', 'checkbox', 'radio', 'hidden', 'tel',
]);

/**
 * Makes every free-text field in the app uppercase as it is typed — item
 * forms, Master Data, dialogs, comments — without each component wiring it
 * up. One `input` listener in the capture phase runs before any field's own
 * (input) handler, so the value a component reads is already uppercase.
 *
 * Left alone: password/email/number/date-style inputs, anything inside the
 * login page (usernames are case-sensitive), fields marked `data-keep-case`
 * (or inside such an element), and IME composition in progress.
 */
export function installUppercaseInputs(doc: Document): void {
  doc.addEventListener(
    'input',
    (e: Event) => {
      if ((e as InputEvent).isComposing) return;
      const el = e.target;
      const isText =
        (el instanceof HTMLInputElement && !KEEP_CASE_TYPES.has((el.type || 'text').toLowerCase())) ||
        el instanceof HTMLTextAreaElement;
      if (!isText) return;
      if ((el as HTMLElement).closest('[data-keep-case], app-login')) return;
      uppercaseInPlace(el as HTMLInputElement | HTMLTextAreaElement);
    },
    true,
  );
}
