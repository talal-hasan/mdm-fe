import { ComponentRow, FormSnapshot, YarnTypeConfig } from './wizard.types';

function describe(v: FormSnapshot): string {
  const parts: string[] = [];
  if (v['color']) parts.push(String(v['color']));
  if (v['shade']) parts.push(String(v['shade']));
  if (v['recipeCode']) parts.push(String(v['recipeCode']));
  return parts.join(' ').toUpperCase();
}

export const DYED_CONFIG: YarnTypeConfig = {
  id: 'DYED_YARN',
  label: 'Dyed',
  // No Components step: the sub-assembly is already chosen on Select Yarn,
  // and re-showing it as a single locked component row was the duplication
  // the business flagged at UAT. componentTable below is deliberately kept —
  // the seeded row is what carries sourceInventoryItemOid into the
  // preview/create payloads (see ItemWizard.buildPreviewBody).
  steps: [
    { id: 'selectYarn', title: 'Select Yarn' },
    { id: 'details', title: 'Details' },
  ],
  describe,
  componentTable: {
    columns: ['description'],
    maxRows: 1,
    editable: false,
  },
  fields: [
    {
      // The only way to start a Dyed item — search existing inventory
      // (/dyed-base-items, unscoped by formType) and pick a base yarn. Selecting
      // this seeds the single locked component row AND auto-fills every
      // copyable field below, in one step. There's no "create new" or
      // "existing vs. copy" choice anymore — every Dyed item must start
      // from a real inventory item. See ItemWizard.applySourceYarn().
      key: 'sourceYarn',
      label: 'Select source yarn',
      control: 'yarnSearch',
      step: 'selectYarn',
      required: true,
      placeholder: 'Search by description or item code…',
    },

    { key: 'color', label: 'Color', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'color', strategy: 'static' } },
    {
      key: 'colorCode',
      label: 'Color code',
      control: 'text',
      step: 'details',
      visibleWhen: () => false,
    },
    {
      key: 'shade',
      label: 'Shade',
      control: 'typeahead',
      step: 'details',
      required: true,
      placeholder: 'Type 2+ chars to search shade…',
      lov: { key: 'shade', strategy: 'searchable', dependsOn: ['colorCode'] },
    },
    { key: 'uom', label: 'UOM', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'uom', strategy: 'static' }, defaultValue: 'KG' },

    { key: 'buyer', label: 'Buyer', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'buyer', strategy: 'static' } },
    // A Dyed item is one existing yarn, which has exactly one Nature, so once
    // that yarn supplies it the field is fixed (applySourceYarn sets
    // natureFromSource). Unlocks if the yarn is cleared, and stays editable
    // when the yarn has no Nature of its own.
    {
      key: 'nature', label: 'Nature', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'nature', strategy: 'static' },
      derive: (v) => (v['natureFromSource'] && v['sourceYarnOid'] && v['nature'] ? { value: v['nature'], lock: true } : null),
    },
    { key: 'shadeTag', label: 'Shade tag', control: 'select', step: 'details', width: 'half', required: true, lov: { key: 'shadeTag', strategy: 'static' } },
    { key: 'specialTreatment', label: 'Special treatment', control: 'select', step: 'details', width: 'half', lov: { key: 'specialTreatment', strategy: 'static' } },
    { key: 'strength', label: 'Strength', control: 'select', step: 'details', width: 'half', lov: { key: 'strength', strategy: 'static' } },
    { key: 'claim', label: 'Claim', control: 'select', step: 'details', width: 'half', lov: { key: 'claim', strategy: 'static' } },
    { key: 'isTraceable', label: 'Is traceable', control: 'toggle', step: 'details', width: 'half' },

    // Source is always Local on this form. The business asked for it to be
    // set rather than chosen ("auto-update Source as LC"), so it is derived
    // and locked rather than offered. Hidden because there is no decision
    // to present -- it still reaches both the preview and the create call
    // through effective(), which is what puts LC in the generated
    // description and the ERP payload.
    //
    // 'Local' is the InventoryItemOpenRequest.yarnSource enum member; LC is
    // the business's name for the same thing.
    {
      key: 'source',
      label: 'Source',
      control: 'text',
      step: 'details',
      visibleWhen: () => false,
      derive: () => ({ value: 'Local', lock: true }),
    },

    { key: 'recipeType', label: 'Recipe type', control: 'select', step: 'details', width: 'half', lov: { key: 'recipeType', strategy: 'static' } },
    { key: 'recipeCode', label: 'Recipe code', control: 'recipecode', step: 'details' },

    // Always Browse (never the rule-engine Apply flow): every Dyed item
    // starts from an existing base yarn, and the Apply match frequently
    // found nothing for Dyed's attribute combination — forcing Browse
    // means the full code list is always loaded, so the source yarn's own
    // HS code (copied in by applySourceYarn()) can always be found/selected
    // in it rather than depending on a match that may not come.
    // lockedValue: the business does not want this changed once copied in —
    // it renders as plain read-only text, not a select.
    { key: 'hsCode', label: 'HS Code', control: 'hscode', step: 'details', browseOnly: true, lockedValue: true },
  ],
};

// NOTE: the field-copy + hidden-derivation logic for the source yarn lives in
// ItemWizard.applySourceYarn() — it reads the picked item's detail `metadata`
// (color/shade/count/countType/process/etc.) plus a few top-level fields
// (uom, isTraceable, recipeSeries). Count, count type, process, and content
// are captured into hidden companion fields (never shown — user can't change
// them once a yarn is picked) purely so the live-description preview and
// final submission have what they need; Color, Recipe code, and HS code stay
// fully independent of the source pick.

export function sourceYarnToComponent(description: string, oid: number): ComponentRow {
  return { description, oid, locked: true };
}
